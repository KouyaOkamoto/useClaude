// C++ のゲームを動かす担当（Web Worker）。再生のたびに新しく作り、止めるとき（無限ループなど）は terminate する。
// やりとりは protocol.js。最初に { type: 'init', wasm } を受け取り、{ type: 'inited', scripts, out } を返す
// （scripts はスクリプトとフィールドの一覧。インスペクター用）
import { CDN } from '../cdn.js';
import { takeStrings, clip } from './protocol.js';

const escape = (s) => String(s).replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\n/g, '\\n');

const { WASI, File, OpenFile, ConsoleStdout } = await import(CDN.wasiShim);

const enc = new TextEncoder();
const dec = new TextDecoder();
let e = null; // wasm の exports
let out = '';

const stream = () => {
  const d = new TextDecoder();
  return new ConsoleStdout((bytes) => { if (out.length < 200000) out += d.decode(bytes, { stream: true }); });
};
const takeOut = () => { const s = clip(out); out = ''; return s; };
const write = (s) => {
  const b = enc.encode(s);
  const p = e.gd_input(b.length);
  new Uint8Array(e.memory.buffer, p, b.length).set(b);
};
const read = () => dec.decode(new Uint8Array(e.memory.buffer, e.gd_output(), e.gd_output_len()).slice());
const snapshot = (id) => { e.gd_snapshot(id | 0); return read(); };

function trapMessage(err) {
  const m = String(err?.message || err);
  let where = '';
  try { e.gd_where(); where = read(); } catch { /* メモリが壊れているときは場所をあきらめる */ }
  const at = where ? `${where} で` : '';
  if (/unreachable/i.test(m)) return `${at}プログラムが止まりました（上のメッセージを見てください）`;
  if (/out of bounds/i.test(m)) return `${at}範囲の外のメモリを読み書きしました（nullptr や消したオブジェクトを使っていませんか？）: ${m}`;
  if (/call stack/i.test(m)) return `${at}関数の呼び出しが深すぎます（再帰が止まらない？）: ${m}`;
  if (/divide by zero|integer overflow/i.test(m)) return `${at}整数を 0 で割りました: ${m}`;
  return at + m;
}

onmessage = async ({ data }) => {
  try {
    switch (data.type) {
      case 'init': {
        const wasi = new WASI(['game.wasm'], [], [new OpenFile(new File([])), stream(), stream()]);
        const module = await WebAssembly.compile(data.wasm);
        const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.wasiImport });
        wasi.initialize(instance); // ここで REGISTER_SCRIPT（グローバル変数の初期化）が動く
        e = instance.exports;
        e.gd_scripts();
        postMessage({ type: 'inited', scripts: read(), out: takeOut() });
        break;
      }
      case 'load': {
        write(data.scene);
        const failed = e.gd_load(data.seed >>> 0);
        if (failed) postMessage({ type: 'error', message: read(), out: takeOut() });
        else postMessage({ type: 'loaded', out: takeOut() });
        break;
      }
      case 'frame': {
        const n = e.gd_step(data.dt, data.down >>> 0, data.pressed >>> 0, data.mx, data.my, data.mflags, data.lx ?? 0, data.ly ?? 0);
        const cmds = new Float32Array(e.memory.buffer, e.gd_cmds(), n).slice();
        const base = e.gd_texts();
        const strings = takeStrings(cmds, n, (off, len) => dec.decode(new Uint8Array(e.memory.buffer, base + off, len)));
        const msg = { type: 'frame', cmds, strings, overflow: e.gd_overflow(), out: takeOut() };
        if (data.snap >= 0) msg.snapshot = snapshot(data.snap);
        if (e.gd_take_save()) msg.save = read();
        postMessage(msg, [cmds.buffer]);
        break;
      }
      case 'snapshot':
        postMessage({ type: 'snapshot', snapshot: snapshot(data.snap) });
        break;
      case 'set':
        write(`${data.id}\t${data.path}\t${data.value}`);
        e.gd_set();
        break;
      case 'save':
        write(`${data.op}\t${escape(data.key ?? '')}\t${escape(data.value ?? '')}`);
        e.gd_set_save();
        break;
    }
  } catch (err) {
    postMessage({ type: 'error', message: trapMessage(err), out: takeOut() });
  }
};
postMessage({ type: 'ready' });
