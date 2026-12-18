// C++ のゲームを動かす担当（Web Worker）。止めるとき（無限ループなど）は Worker ごと terminate する。
// 受け取るもの: { type: 'start', wasm, seed } / { type: 'frame', dt, down, pressed, mx, my, mflags }
// 返すもの:     { type: 'started', out } / { type: 'frame', cmds: Float32Array, strings, overflow, out } / { type: 'error', message, out }
// 命令の形は README.md の「命令の形」。文字は (位置, 長さ) を strings の番号に置きかえて送る（C# 版と同じ形にそろえる）
import { CDN } from '../cdn.js';

const { WASI, File, OpenFile, ConsoleStdout } = await import(CDN.wasiShim);

const OP_TEXT = 7;
const LEN = { 1: 2, 2: 6, 3: 7, 4: 5, 5: 6, 6: 7, 7: 7, 8: 2, 9: 3 }; // 命令ごとの数値の個数（命令の番号を含む）
const MAX_OUT = 20000; // 1 フレームで送る出力の上限（printf の出しすぎで固まらないように）
const dec = new TextDecoder();
let exports = null;
let out = '';
let outDropped = false;

const stream = () => {
  const d = new TextDecoder();
  return new ConsoleStdout((bytes) => {
    if (out.length < MAX_OUT) out += d.decode(bytes, { stream: true });
    else outDropped = true;
  });
};
const takeOut = () => {
  let s = out;
  if (outDropped) s += '\n（出力が多すぎるので一部を省きました）\n';
  out = '';
  outDropped = false;
  return s;
};

function trapMessage(e) {
  const m = String(e?.message || e);
  if (/unreachable/i.test(m)) return `プログラムが異常終了しました（abort など）: ${m}`;
  if (/out of bounds/i.test(m)) return `配列や配列の外のメモリを読み書きしました: ${m}`;
  if (/call stack/i.test(m)) return `関数の呼び出しが深すぎます（再帰が止まらない？）: ${m}`;
  return m;
}

onmessage = async ({ data }) => {
  try {
    if (data.type === 'start') {
      const wasi = new WASI(['game.wasm'], [], [new OpenFile(new File([])), stream(), stream()]);
      const module = await WebAssembly.compile(data.wasm);
      const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.wasiImport });
      wasi.initialize(instance);
      exports = instance.exports;
      exports.gd_start(data.seed >>> 0);
      postMessage({ type: 'started', out: takeOut() });
    } else if (data.type === 'frame') {
      const e = exports;
      const n = e.gd_frame(data.dt, data.down >>> 0, data.pressed >>> 0, data.mx, data.my, data.mflags);
      const cmds = new Float32Array(e.memory.buffer, e.gd_cmds(), n).slice();
      const textBase = e.gd_texts();
      const strings = [];
      for (let i = 0; i < n; i += LEN[cmds[i]] || n) {
        if (cmds[i] !== OP_TEXT) continue;
        const off = cmds[i + 5], len = cmds[i + 6];
        strings.push(dec.decode(new Uint8Array(e.memory.buffer, textBase + off, len)));
        cmds[i + 5] = strings.length - 1;
        cmds[i + 6] = 0;
      }
      const overflow = e.gd_overflow();
      e.gd_reset();
      postMessage({ type: 'frame', cmds, strings, overflow, out: takeOut() }, [cmds.buffer]);
    }
  } catch (e) {
    postMessage({ type: 'error', message: trapMessage(e), out: takeOut() });
  }
};
postMessage({ type: 'ready' });
