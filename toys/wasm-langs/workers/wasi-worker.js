// clang が作った .wasm を実行する（Web Worker）。止めるときは Worker ごと terminate する。
// 受け取るもの: { wasm: ArrayBuffer, stdin: string }
// 返すもの:     { type: 'out' | 'err', text } … 少しずつ / { type: 'exit', code, ms } / { type: 'trap', message, ms }
import { CDN } from '../cdn.js';
import { makeOutput } from './output.js';

const { WASI, File, OpenFile, ConsoleStdout } = await import(CDN.wasiShim);

const output = makeOutput();
const stream = (type) => {
  const dec = new TextDecoder();
  return new ConsoleStdout((bytes) => output.write(type, dec.decode(bytes, { stream: true })));
};

onmessage = async ({ data }) => {
  const t0 = performance.now();
  const fds = [
    new OpenFile(new File(new TextEncoder().encode(data.stdin))), // 0: 標準入力
    stream('out'),                                                 // 1: 標準出力
    stream('err'),                                                 // 2: 標準エラー
  ];
  const wasi = new WASI(['main.wasm'], ['LANG=ja_JP.UTF-8'], fds);
  try {
    const module = await WebAssembly.compile(data.wasm);
    const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.wasiImport });
    const code = wasi.start(instance);
    output.flush();
    postMessage({ type: 'exit', code, ms: performance.now() - t0 });
  } catch (e) {
    output.flush();
    // unreachable（abort など）や範囲外のメモリアクセスは「トラップ」として止まる
    postMessage({ type: 'trap', message: String(e?.message || e), ms: performance.now() - t0 });
  }
};
postMessage({ type: 'ready' });
