// C++ のコンパイル担当（Web Worker）。clang 自体が Wasm（YoWASP）で、この Worker の中で動く。
// あなたのコード（main.cpp）と、ゲームの API（cpp/game.h・cpp/game.cpp）を一緒にコンパイルして .wasm を作る。
// 受け取るもの: { id, source }
// 返すもの:     { id, type: 'progress', done, total } / { id, type: 'result', ok, log, ms, wasm? } / { id, type: 'error', message }
import { CDN } from '../cdn.js';

let clang = null;
let cdnIndex = 0;
let apiFiles = null;

async function loadClang() {
  if (!clang) clang = await import(CDN.clang[cdnIndex]);
  return clang;
}

async function loadApi() {
  if (apiFiles) return apiFiles;
  const get = async (name) => {
    const res = await fetch(new URL(`../cpp/${name}`, import.meta.url));
    if (!res.ok) throw new Error(`${name} を読み込めませんでした（${res.status}）`);
    return res.text();
  };
  apiFiles = { 'game.h': await get('game.h'), 'game.cpp': await get('game.cpp') };
  return apiFiles;
}

const dec = new TextDecoder();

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

let queue = Promise.resolve();
onmessage = ({ data }) => { queue = queue.then(() => handle(data)); };

async function handle({ id, source }) {
  try {
    const files = { ...(await loadApi()), 'main.cpp': source };
    const t0 = performance.now();
    // -mexec-model=reactor: main を持たず、JS から関数（gd_frame など）を何度も呼べる形にする
    const args = ['clang++', '-std=c++20', '-O2', '-Wall', '-fno-exceptions', '-mexec-model=reactor',
      'main.cpp', 'game.cpp', '-o', 'game.wasm'];
    const r = await runWithFallback(args, files, id);
    const ms = performance.now() - t0;
    const wasm = r.ok ? r.files?.['game.wasm'] : null;
    if (wasm && typeof wasm !== 'string') {
      const buf = wasm.slice().buffer;
      postMessage({ id, type: 'result', ok: true, log: r.log, ms, wasm: buf }, [buf]);
    } else {
      postMessage({ id, type: 'result', ok: false, log: r.log || 'コンパイルに失敗しました', ms });
    }
  } catch (e) {
    postMessage({ id, type: 'error', message: String(e?.message || e) });
  }
}
