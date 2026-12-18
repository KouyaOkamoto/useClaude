// C++ のコンパイル担当（Web Worker）。clang 自体が Wasm（YoWASP）で、この Worker の中で動く。
//   - エンジン（cpp/engine.cpp）は前もってコンパイルした cpp/engine.o を使う（tools/engine/build.mjs で作る）。
//     engine.json の鍵が今の engine.h・engine.cpp と合わないときは、ここで 1 回だけコンパイルしてとっておく（約 10 秒）
//   - スクリプトは Project の並び順に #include した scripts.cpp を 1 回でコンパイルして、engine.o とリンクする
// 受け取るもの: { id, scripts: [{ name: 'Player.cpp', code }] }
// 返すもの:     { id, type: 'progress', done, total } / { id, type: 'note', text }
//               { id, type: 'result', ok, log, ms, wasm? } / { id, type: 'error', message }
import { CDN } from '../cdn.js';
import { ENGINE_FLAGS, engineKey } from '../cpp/engine-key.js';

let clang = null;
let cdnIndex = 0;
let engine = null; // { header, object }

async function loadClang() {
  if (!clang) clang = await import(CDN.clang[cdnIndex]);
  return clang;
}

const dec = new TextDecoder();
const fetchFile = async (name, as = 'text') => {
  const res = await fetch(new URL(`../cpp/${name}`, import.meta.url));
  if (!res.ok) throw new Error(`${name} を読み込めませんでした（${res.status}）`);
  return as === 'text' ? res.text() : new Uint8Array(await res.arrayBuffer());
};
const sha256 = async (s) => {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
};

async function run(args, files, id) {
  const { runClang } = await loadClang();
  let log = '';
  const opts = {
    stdout: (b) => { if (b) log += dec.decode(b, { stream: true }); },
    stderr: (b) => { if (b) log += dec.decode(b, { stream: true }); },
    fetchProgress: ({ totalLength, doneLength }) => postMessage({ id, type: 'progress', done: doneLength, total: totalLength }),
  };
  try {
    return { ok: true, files: await runClang(args, files, opts), log };
  } catch (e) {
    if (e && typeof e.code === 'number') return { ok: false, files: e.files, log };
    throw e;
  }
}

async function runWithFallback(args, files, id) {
  try {
    return await run(args, files, id);
  } catch (e) {
    if (cdnIndex + 1 >= CDN.clang.length) throw e;
    console.warn('clang の読み込みに失敗。別の CDN を試します', e);
    cdnIndex++;
    clang = null;
    return await run(args, files, id);
  }
}

async function loadEngine(id) {
  if (engine) return engine;
  const [header, source, info] = await Promise.all([fetchFile('engine.h'), fetchFile('engine.cpp'), fetchFile('engine.json').then(JSON.parse).catch(() => null)]);
  const key = await engineKey(header, source, sha256);
  if (info?.hash === key) {
    try {
      engine = { header, object: await fetchFile('engine.o', 'bytes') };
      return engine;
    } catch { /* 下でコンパイルする */ }
  }
  postMessage({ id, type: 'note', text: 'エンジン（engine.cpp）をコンパイルしています（最初の 1 回だけ、約 10 秒）…' });
  const r = await runWithFallback(['clang++', ...ENGINE_FLAGS, '-c', 'engine.cpp', '-o', 'engine.o'], { 'engine.h': header, 'engine.cpp': source }, id);
  if (!r.ok) throw new Error(`エンジンのコンパイルに失敗しました\n${r.log}`);
  engine = { header, object: r.files['engine.o'] };
  return engine;
}

let queue = Promise.resolve();
onmessage = ({ data }) => { queue = queue.then(() => handle(data)); };

async function handle({ id, scripts }) {
  try {
    await loadClang();
    const { header, object } = await loadEngine(id);
    const t0 = performance.now();
    const files = { 'engine.h': header };
    for (const s of scripts) files[s.name] = s.code;
    files['scripts.cpp'] = scripts.map((s) => `#include "${s.name}"\n`).join('');
    const c = await runWithFallback(['clang++', ...ENGINE_FLAGS, '-c', 'scripts.cpp', '-o', 'scripts.o'], files, id);
    if (!c.ok) {
      postMessage({ id, type: 'result', ok: false, log: c.log || 'コンパイルに失敗しました', ms: performance.now() - t0 });
      return;
    }
    // -mexec-model=reactor: main を持たず、JS から関数（gd_step など）を何度も呼べる形にする
    const l = await runWithFallback(['clang++', '-O2', '-mexec-model=reactor', 'scripts.o', 'engine.o', '-o', 'game.wasm'],
      { 'scripts.o': c.files['scripts.o'], 'engine.o': object }, id);
    const ms = performance.now() - t0;
    const wasm = l.ok ? l.files?.['game.wasm'] : null;
    if (wasm && typeof wasm !== 'string') {
      const buf = wasm.slice().buffer;
      postMessage({ id, type: 'result', ok: true, log: c.log + l.log, ms, wasm: buf }, [buf]);
    } else {
      postMessage({ id, type: 'result', ok: false, log: c.log + (l.log || 'リンクに失敗しました'), ms });
    }
  } catch (e) {
    postMessage({ id, type: 'error', message: String(e?.message || e) });
  }
}
