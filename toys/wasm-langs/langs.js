// 言語ごとの「コンパイル・実行環境」。どれも同じ形で使えるようにそろえてある:
//   prepare(ui)                 … 初回だけ環境を読み込む
//   compile(source, opt, ui)    … { ok, log, ms, info: [[名前, 値]], ir: Promise<string> }
//   run(stdin, ui)              … 出力は ui.out(text, 'out' | 'err') で少しずつ。{ code, ms } を返す
//   stop()                      … 止められるなら止めて true
import { CDN } from './cdn.js';

const LIMIT_MSG = '\n…出力が多すぎるので止めました\n';
const workerUrl = (name) => new URL(`./workers/${name}`, import.meta.url);
const kb = (n) => (n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(1) + ' MB' : (n / 1024).toFixed(1) + ' KB');

// Worker を作って、最初のメッセージ（読み込み完了）を待つ
function startWorker(name, readyTypes = ['loaded', 'ready']) {
  const w = new Worker(workerUrl(name), { type: 'module' });
  const ready = new Promise((resolve, reject) => {
    const onMsg = ({ data }) => {
      if (readyTypes.includes(data.type)) { w.removeEventListener('message', onMsg); resolve(w); }
      if (data.type === 'fatal') { w.removeEventListener('message', onMsg); reject(new Error(data.message)); }
    };
    w.addEventListener('message', onMsg);
    w.addEventListener('error', (e) => reject(new Error(e.message || 'Worker を起動できませんでした（CDN に届かない可能性）')));
  });
  return { worker: w, ready };
}

// id つきの「依頼 → 返事」を Worker とやりとりする
function request(worker, msg, onOther) {
  const id = Math.random().toString(36).slice(2);
  return new Promise((resolve, reject) => {
    const onMsg = ({ data }) => {
      if (data.id !== undefined && data.id !== id) return;
      if (data.type === 'error') { cleanup(); reject(new Error(data.message)); return; }
      if (onOther(data, (v) => { cleanup(); resolve(v); }) === undefined) return;
    };
    const cleanup = () => worker.removeEventListener('message', onMsg);
    worker.addEventListener('message', onMsg);
    worker.postMessage({ ...msg, id });
  });
}

// ---------------------------------------------------------------------------
// C / C++: clang（Wasm）で .wasm を作り、ブラウザの Wasm エンジンでそのまま実行
// ---------------------------------------------------------------------------
class ClangRunner {
  static seq = 0;
  constructor(lang) { this.lang = lang; this.canStop = true; }

  async prepare() {
    if (!ClangRunner.compiler) ClangRunner.compiler = startWorker('clang-worker.js', []).worker;
    // clang 本体はコンパイルのときに読み込まれる（進み具合は compile の中で表示）
  }

  compile(source, opt, ui) {
    const w = ClangRunner.compiler;
    const id = ++ClangRunner.seq;
    return new Promise((resolve, reject) => {
      let asmResolve;
      const ir = new Promise((r) => (asmResolve = r));
      const off = () => w.removeEventListener('message', onMsg);
      const onMsg = ({ data: d }) => {
        if (d.id !== id) return;
        if (d.type === 'progress') {
          if (d.note) ui.status(d.note);
          else ui.status(`clang（Wasm 版）を読み込み中… ${kb(d.done)} / ${kb(d.total)}（初回だけ）`, d.done / d.total);
        } else if (d.type === 'result') {
          if (!d.ok) { off(); asmResolve(''); resolve({ ok: false, log: d.log, ms: d.ms }); return; }
          this.wasm = d.wasm;
          resolve({ ok: true, log: d.log, ms: d.ms, ir, info: wasmInfo(d.wasm), download: { name: 'main.wasm', data: d.wasm } });
        } else if (d.type === 'asm') {
          off(); asmResolve(tidyAsm(d.text));
        } else if (d.type === 'error') {
          off(); asmResolve(''); reject(new Error(d.message));
        }
      };
      w.addEventListener('message', onMsg);
      w.postMessage({ id, type: 'compile', lang: this.lang, source, opt });
    });
  }

  async run(stdin, ui) {
    const { worker, ready } = startWorker('wasi-worker.js', ['ready']);
    this.runner = worker;
    await ready;
    return new Promise((resolve) => {
      this.finish = resolve;
      worker.onmessage = ({ data }) => {
        if (data.type === 'out' || data.type === 'err') ui.out(data.text, data.type);
        else if (data.type === 'limit') { ui.out(LIMIT_MSG, 'sys'); this.stop(); }
        else if (data.type === 'exit') { this.cleanup(); resolve({ code: data.code, ms: data.ms }); }
        else if (data.type === 'trap') {
          ui.out(`\n実行時エラー（Wasm のトラップ）: ${data.message}\n`, 'err');
          this.cleanup(); resolve({ code: 'trap', ms: data.ms });
        }
      };
      worker.postMessage({ wasm: this.wasm, stdin }); // コピーして渡す（もう一度実行できるように）
    });
  }

  cleanup() { this.runner?.terminate(); this.runner = null; }

  stop() {
    if (!this.runner) return false;
    this.cleanup();
    this.finish?.({ code: 'stopped' });
    return true;
  }
}

// clang -S の出力から、読むのに要らない行（デバッグ情報やリンカ向けの指示）を省く
function tidyAsm(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (/^\s*\.section\s+\.custom_section/.test(line)) break; // ここから先はメタデータ
    if (/^\s*\.(file|ident|size|type|hidden|globl|p2align|no_dead_strip)\b/.test(line)) continue;
    if (/^\s*\.section\s+\.text\./.test(line)) continue;
    if (/^\s*#\s*-- End function/.test(line)) continue;
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\s+$/g, '') + '\n';
}

// .wasm の中身（外から借りる関数 = import、外に見せる関数 = export、各セクションの大きさ）
function wasmInfo(buf) {
  const m = new WebAssembly.Module(buf);
  const imports = WebAssembly.Module.imports(m);
  const exports = WebAssembly.Module.exports(m);
  return [
    ['生成物', `main.wasm（${kb(buf.byteLength)}）`],
    ['import（WASI に頼む機能）', imports.map((i) => i.name).join(', ') || 'なし'],
    ['export（外に見せるもの）', exports.map((e) => `${e.name}(${e.kind})`).join(', ')],
    ['セクション', sections(new Uint8Array(buf)).join(', ')],
  ];
}

function sections(b) {
  const names = ['custom', 'type', 'import', 'function', 'table', 'memory', 'global', 'export', 'start', 'element', 'code', 'data', 'datacount'];
  const out = [];
  let p = 8;
  const leb = () => { let r = 0, s = 0, x; do { x = b[p++]; r |= (x & 0x7f) << s; s += 7; } while (x & 0x80); return r >>> 0; };
  while (p < b.length) {
    const id = b[p++];
    const size = leb();
    out.push(`${names[id] ?? id} ${kb(size)}`);
    p += size;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Python: CPython（Wasm）の中でバイトコードにして実行
// ---------------------------------------------------------------------------
class PythonRunner {
  canStop = true;

  async prepare(ui) {
    if (this.worker) return;
    ui.status('Python（Pyodide）を読み込み中…（初回は約 10 MB）');
    const { worker, ready } = startWorker('python-worker.js', ['loaded']);
    this.worker = worker;
    try {
      await ready;
      this.version = await request(worker, { type: 'init' }, (d, done) => d.type === 'ready' && done(d) && true);
    } catch (e) {
      this.worker = null;
      throw e;
    }
  }

  compile(source) {
    this.source = source;
    return request(this.worker, { type: 'compile', source }, (d, done) => {
      if (d.type !== 'compiled') return;
      done({
        ok: d.ok, log: d.log, ms: d.ms, ir: Promise.resolve(d.ir),
        info: [['実行環境', this.version.version], ['読み込み時間', (this.version.ms / 1000).toFixed(1) + ' 秒']],
      });
      return true;
    });
  }

  run(stdin, ui) {
    return new Promise((resolve, reject) => {
      this.finish = resolve;
      const w = this.worker;
      const onMsg = ({ data }) => {
        if (data.type === 'out' || data.type === 'err') ui.out(data.text, data.type);
        else if (data.type === 'limit') { ui.out(LIMIT_MSG, 'sys'); this.stop(); }
        else if (data.type === 'exit') { w.removeEventListener('message', onMsg); resolve({ code: data.code, ms: data.ms }); }
        else if (data.type === 'error') { w.removeEventListener('message', onMsg); reject(new Error(data.message)); }
      };
      w.addEventListener('message', onMsg);
      w.postMessage({ type: 'run', source: this.source, stdin, id: 'run' });
    });
  }

  stop() {
    if (!this.worker) return false;
    this.worker.terminate();   // 次の実行で読み込み直す
    this.worker = null;
    this.finish?.({ code: 'stopped' });
    return true;
  }
}

// ---------------------------------------------------------------------------
// C#: Roslyn で IL（.dll）にして、Wasm 版 .NET ランタイムで実行
// ---------------------------------------------------------------------------
class CSharpRunner {
  canStop = true;

  async prepare(ui) {
    if (this.worker) return;
    ui.status('.NET ランタイムと C# コンパイラ（Roslyn）を読み込み中…（初回は数十 MB）');
    const { worker, ready } = startWorker('csharp-worker.js', ['loaded']);
    this.worker = worker;
    try {
      await ready;
      this.version = await request(worker, { type: 'init' }, (d, done) => d.type === 'ready' && done(d) && true);
    } catch (e) {
      this.worker.terminate();
      this.worker = null;
      throw e;
    }
  }

  async compile(source, opt) {
    const r = await request(this.worker, { type: 'compile', source, optimize: opt === 'release' }, (d, done) => {
      if (d.type !== 'compiled') return;
      done(d);
      return true;
    });
    const ir = r.ok
      ? request(this.worker, { type: 'disasm' }, (d, done) => d.type === 'disasm' && done(d.text) && true)
      : Promise.resolve('');
    return {
      ok: r.ok, log: r.log, ms: r.ms, ir,
      info: r.ok ? [['生成物', `Program.dll（IL、${kb(r.size)}）`], ['実行環境', this.version.version], ['読み込み時間', (this.version.ms / 1000).toFixed(1) + ' 秒']] : [],
    };
  }

  run(stdin, ui) {
    return new Promise((resolve, reject) => {
      this.finish = resolve;
      const w = this.worker;
      const onMsg = ({ data }) => {
        if (data.type === 'out') ui.out(data.text, 'out');
        else if (data.type === 'limit') { ui.out(LIMIT_MSG, 'sys'); this.stop(); }
        else if (data.type === 'exit') { w.removeEventListener('message', onMsg); resolve({ code: data.code, ms: data.ms }); }
        else if (data.type === 'error') { w.removeEventListener('message', onMsg); reject(new Error(data.message)); }
      };
      w.addEventListener('message', onMsg);
      w.postMessage({ type: 'run', stdin, id: 'run' });
    });
  }

  stop() {
    if (!this.worker) return false;
    this.worker.terminate();
    this.worker = null;
    this.finish?.({ code: 'stopped' });
    return true;
  }
}

// ---------------------------------------------------------------------------
// Java: CheerpJ（Wasm/JS 製の JVM）の上で javac → javap → 実行。メインスレッドで動く
// ---------------------------------------------------------------------------
class JavaRunner {
  canStop = false;   // CheerpJ の JVM は途中で止められない（止めるときはページを再読み込み）
  build = 0;

  async prepare(ui) {
    if (this.lab) return;
    if (!this.loading) this.loading = this.load(ui);
    try { await this.loading; } catch (e) { this.loading = null; throw e; }
  }

  async load(ui) {
    ui.status('CheerpJ（JVM）を読み込み中…');
    const t0 = performance.now();
    if (!window.cheerpjInit) {
      await new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = CDN.cheerpj;
        s.onload = resolve;
        s.onerror = () => reject(new Error('CheerpJ を読み込めませんでした'));
        document.head.appendChild(s);
      });
    }
    await cheerpjInit({ version: 8, status: 'none' });
    // System.out はページの #console に書かれる。増えた分を出力欄へ流す
    this.console = document.getElementById('console');
    new MutationObserver(() => {
      const text = this.console.textContent;
      if (text.length > this.seen) { this.sink?.(text.slice(this.seen)); this.seen = text.length; }
    }).observe(this.console, { childList: true, subtree: true, characterData: true });
    this.seen = 0;

    ui.status('javac（tools.jar）を読み込み中…');
    const base = '/app' + new URL('./java/', import.meta.url).pathname;
    const lib = await cheerpjRunLibrary(base + 'lab.jar:' + base + 'tools.jar');
    this.lab = await lib.wasmlab.Lab;
    this.loadMs = performance.now() - t0;
  }

  async compile(source, opt) {
    const name = mainClassName(source);
    const outDir = '/files/wasm-langs/b' + (++this.build);
    if (this.outDir) await this.lab.clean(this.outDir);
    this.outDir = outDir;
    this.mainClass = (packageName(source) ? packageName(source) + '.' : '') + name.main;
    cheerpjAddStringFile('/str/' + name.file + '.java', source);
    const t = performance.now();
    const text = String(await this.lab.compile('/str/' + name.file + '.java', outDir));
    const ms = performance.now() - t;
    const ok = text.startsWith('OK');
    const log = text.slice(text.indexOf('\n') + 1);
    if (!ok) return { ok, log, ms };
    const classes = String(await this.lab.classes(outDir)).trim().split('\n').filter(Boolean).map((l) => l.split(' '));
    const ir = (async () => {
      let all = '';
      for (const [cls] of classes) all += String(await this.lab.javap(outDir, cls, opt === 'verbose' ? 'verbose' : 'c')) + '\n';
      return all;
    })();
    return {
      ok, log, ms, ir,
      info: [
        ['生成物', classes.map(([c, size]) => `${c}.class（${kb(+size)}）`).join(', ')],
        ['実行するクラス', this.mainClass],
        ['実行環境', 'CheerpJ 4.3（Java 8）+ OpenJDK 8 の javac'],
        ['読み込み時間', (this.loadMs / 1000).toFixed(1) + ' 秒'],
      ],
    };
  }

  async run(stdin, ui) {
    this.seen = this.console.textContent.length;
    this.sink = (text) => ui.out(text, 'out');
    try {
      const [code, ms] = String(await this.lab.run(this.outDir, this.mainClass, stdin)).split(' ');
      // 最後の出力が observer に届くのを待つ
      await new Promise((r) => setTimeout(r, 50));
      return { code: +code, ms: +ms };
    } finally {
      this.sink = null;
    }
  }

  stop() { return false; }
}

function packageName(src) {
  return src.match(/^\s*package\s+([\w.]+)\s*;/m)?.[1] ?? '';
}

// ファイル名（public なクラス名）と、main を持つクラス名を見つける
function mainClassName(src) {
  const noComments = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const pub = noComments.match(/public\s+(?:(?:final|abstract)\s+)*(?:class|interface|enum)\s+(\w+)/)?.[1];
  let main = pub;
  const idx = noComments.search(/static\s+void\s+main\s*\(/);
  if (idx >= 0) {
    const before = noComments.slice(0, idx);
    const all = [...before.matchAll(/(?:class|interface|enum)\s+(\w+)/g)];
    if (all.length) main = all.at(-1)[1];
  }
  const file = pub ?? main ?? 'Main';
  return { file, main: main ?? file };
}

export const runners = {
  c: new ClangRunner('c'),
  cpp: new ClangRunner('cpp'),
  java: new JavaRunner(),
  csharp: new CSharpRunner(),
  python: new PythonRunner(),
};
