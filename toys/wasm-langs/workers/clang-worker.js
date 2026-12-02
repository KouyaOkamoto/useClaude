// C/C++ のコンパイル担当（Web Worker）。clang 自体が Wasm（YoWASP）で、この Worker の中で動く。
// 受け取るもの: { id, type: 'compile', lang: 'c' | 'cpp', source, opt }
// 返すもの:     { id, type: 'progress' | 'result' | 'asm' | 'error', ... }
import { CDN } from '../cdn.js';

let clang = null;      // { runClang }
let cdnIndex = 0;

async function loadClang() {
  if (clang) return clang;
  clang = await import(CDN.clang[cdnIndex]);
  return clang;
}

const dec = new TextDecoder();
const asText = (v) => (v == null ? '' : typeof v === 'string' ? v : dec.decode(v));

// clang を 1 回動かす。stderr（エラーや警告）を集めて返す
async function run(args, files, id) {
  const { runClang } = await loadClang();
  let stderr = '';
  const opts = {
    stdout: (b) => { if (b) stderr += dec.decode(b, { stream: true }); },
    stderr: (b) => { if (b) stderr += dec.decode(b, { stream: true }); },
    fetchProgress: ({ totalLength, doneLength }) =>
      postMessage({ id, type: 'progress', done: doneLength, total: totalLength }),
  };
  try {
    const out = await runClang(args, files, opts);
    return { ok: true, files: out, log: stderr };
  } catch (e) {
    if (e && typeof e.code === 'number') return { ok: false, files: e.files, log: stderr };
    throw e;
  }
}

// 1つ目の CDN から取れなかったら 2つ目を試す
async function runWithFallback(args, files, id) {
  try {
    return await run(args, files, id);
  } catch (e) {
    if (cdnIndex + 1 >= CDN.clang.length) throw e;
    console.warn('clang の読み込みに失敗。別の CDN を試します', e);
    cdnIndex++;
    clang = null;
    postMessage({ id, type: 'progress', note: '別の CDN から読み込み直しています…' });
    return await run(args, files, id);
  }
}

// 1つずつ順に処理する（clang は同時に2つ動かさない）
let queue = Promise.resolve();
onmessage = ({ data }) => { queue = queue.then(() => handle(data)); };

async function handle(data) {
  const { id, lang, source, opt } = data;
  const isCpp = lang === 'cpp';
  const name = isCpp ? 'main.cpp' : 'main.c';
  const cc = isCpp ? 'clang++' : 'clang';
  const common = isCpp
    ? ['-std=c++20', opt, '-Wall', '-fno-exceptions']
    : ['-std=c17', opt, '-Wall'];
  try {
    const t0 = performance.now();
    const r = await runWithFallback([cc, ...common, name, '-o', 'main.wasm'], { [name]: source }, id);
    const ms = performance.now() - t0;
    const wasm = r.ok ? r.files?.['main.wasm'] : null;
    if (wasm && typeof wasm !== 'string') {
      const buf = wasm.slice().buffer;
      postMessage({ id, type: 'result', ok: true, log: r.log, ms, wasm: buf }, [buf]);
    } else {
      postMessage({ id, type: 'result', ok: false, log: r.log || 'コンパイルに失敗しました', ms });
      return;
    }
    // 中間表現: 同じオプションで Wasm のテキスト形式アセンブリを出す（-S）
    const s = await runWithFallback([cc, ...common, '-S', name, '-o', 'main.s'], { [name]: source }, id);
    postMessage({ id, type: 'asm', text: s.ok ? asText(s.files?.['main.s']) : s.log });
  } catch (e) {
    postMessage({ id, type: 'error', message: String(e?.stack || e) });
  }
}
