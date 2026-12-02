// 画面の操作。言語ごとの中身は langs.js、サンプルは samples.js。
import { runners } from './langs.js';
import { samples } from './samples.js';

// 言語ごとの説明。flow の wasm: true が「Wasm でできている部分」
const LANGS = {
  c: {
    label: 'C', way: '①',
    opt: { name: '最適化', items: [['-O0', '-O0（なし）'], ['-O1', '-O1'], ['-O2', '-O2'], ['-Os', '-Os（サイズ優先）']], def: '-O1' },
    ir: 'Wasm アセンブリ',
    flow: [
      { b: 'main.c', s: 'あなたのソース' },
      { b: 'clang + wasm-ld', s: 'LLVM のコンパイラとリンカ。それ自体が Wasm（約 100MB）で、Worker の中で動く', wasm: true },
      { b: 'main.wasm', s: 'Wasm の機械語。printf などの C 標準ライブラリ（wasi-libc）も入っている', wasm: true },
      { b: 'ブラウザの Wasm エンジン', s: 'V8 などがネイティブの機械語にしてそのまま実行。入出力は WASI 経由で JS が受け持つ' },
    ],
    desc: '<strong>コードそのものが Wasm になる</strong>いちばん素直な方式。「中間表現」は clang -S の出力で、Wasm のテキスト形式のアセンブリです。Wasm は<strong>スタックマシン</strong>なので、local.get で値を積み、i32.add で 2 つ取り出して足した結果を積む、という形で計算が進みます。',
  },
  cpp: {
    label: 'C++', way: '①',
    opt: { name: '最適化', items: [['-O0', '-O0（なし）'], ['-O1', '-O1'], ['-O2', '-O2'], ['-Os', '-Os（サイズ優先）']], def: '-O1' },
    ir: 'Wasm アセンブリ',
    flow: [
      { b: 'main.cpp', s: 'あなたのソース' },
      { b: 'clang++ + wasm-ld', s: 'C と同じ LLVM。それ自体が Wasm', wasm: true },
      { b: 'main.wasm', s: 'Wasm の機械語。libc++（STL）も一緒にリンクされるので C より大きい', wasm: true },
      { b: 'ブラウザの Wasm エンジン', s: 'ネイティブの機械語にしてそのまま実行' },
    ],
    desc: 'C と同じく<strong>コードが Wasm になる</strong>方式。クラスの仮想関数は関数テーブルを使った call_indirect に、テンプレートは使う型ごとに別の関数になります。C++ の名前はマングリング（_ZN... のような名前）された形で見えます。',
  },
  java: {
    label: 'Java', way: '②',
    opt: { name: 'javap', items: [['c', '-c（命令）'], ['verbose', '-v（定数プールも）']], def: 'c' },
    ir: 'JVM バイトコード',
    flow: [
      { b: 'Main.java', s: 'あなたのソース' },
      { b: 'javac', s: 'Java で書かれたコンパイラ（OpenJDK 8）。下の JVM の上で動く' },
      { b: 'Main.class', s: 'JVM バイトコード。Wasm ではない' },
      { b: 'CheerpJ（JVM）', s: 'JVM を Wasm と JavaScript で作ったもの。バイトコードを JS などに変換（JIT）しながら実行', wasm: true },
    ],
    desc: '<strong>JVM のほうが Wasm でできている</strong>方式。コンパイラの javac も Java のプログラムなので、同じ JVM の上で動きます。「中間表現」は javap -c の出力で、iload / iadd / invokevirtual などの JVM 命令。JVM も Wasm と同じスタックマシンです。',
  },
  csharp: {
    label: 'C#', way: '②',
    opt: { name: '構成', items: [['debug', 'Debug'], ['release', 'Release（最適化）']], def: 'debug' },
    ir: 'IL',
    flow: [
      { b: 'Program.cs', s: 'あなたのソース（トップレベルのコード可）' },
      { b: 'Roslyn', s: 'C# で書かれたコンパイラ。下の .NET の上で動く' },
      { b: 'Program.dll', s: 'IL（共通中間言語）。Wasm ではない' },
      { b: '.NET ランタイム', s: 'Mono を Wasm にしたもの（dotnet.native.wasm）。IL をインタプリタで実行（よく通る所は Wasm に変換）', wasm: true },
    ],
    desc: '<strong>.NET ランタイムのほうが Wasm</strong>の方式で、Blazor WebAssembly と同じ仕組みです。「中間表現」は IL（ildasm 風の簡易表示）。ldloc / add / call などの命令で、これもスタックマシンです。',
  },
  python: {
    label: 'Python', way: '③',
    opt: null,
    ir: 'Python バイトコード',
    flow: [
      { b: 'main.py', s: 'あなたのソース' },
      { b: 'CPython のコンパイラ', s: '実行の直前にソースをバイトコードに変換', wasm: true },
      { b: 'コードオブジェクト', s: 'Python のバイトコード。Wasm ではない' },
      { b: 'CPython の評価ループ', s: 'C で書かれた Python 本体を Wasm にしたもの（Pyodide）。命令を 1 つずつ実行', wasm: true },
    ],
    desc: '<strong>インタプリタ（CPython）が Wasm</strong>の方式。「中間表現」は dis モジュールで見たバイトコードで、LOAD_FAST / BINARY_OP / RETURN_VALUE などの命令。Python の仮想マシンもスタックマシンです。',
  },
};

const $ = (id) => document.getElementById(id);
const store = {
  get(k) { try { return localStorage.getItem('wasm-langs:' + k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem('wasm-langs:' + k, v); } catch { /* 保存できなくても動く */ } },
};

let lang = location.hash.slice(1) in LANGS ? location.hash.slice(1) : store.get('lang') in LANGS ? store.get('lang') : 'c';
let busy = false;
let outLength = 0;
const OUT_LIMIT = 400_000; // Worker 側の上限（30 万文字）より少し大きく。Java（CheerpJ）用の安全策

// ---------------------------------------------------------------------------
// 表示
// ---------------------------------------------------------------------------
function renderTabs() {
  $('langTabs').innerHTML = '';
  for (const [id, l] of Object.entries(LANGS)) {
    const b = document.createElement('button');
    b.innerHTML = `${l.label}<small>${l.way}</small>`;
    b.className = id === lang ? 'on' : '';
    b.onclick = () => !busy && selectLang(id);
    $('langTabs').appendChild(b);
  }
}

function renderHow() {
  const l = LANGS[lang];
  const steps = l.flow.map((f) =>
    `<div class="step${f.wasm ? ' wasm' : ''}">${f.wasm ? '<span class="tag">Wasm</span>' : ''}<b>${f.b}</b><small>${f.s}</small></div>`
  ).join('<span class="arrow">→</span>');
  $('how').innerHTML = `<h2>${l.label} のしくみ（${l.way}）</h2><div class="flow">${steps}</div><p class="desc">${l.desc}</p>`;
}

function renderSamples() {
  const sel = $('sample');
  sel.innerHTML = '';
  samples[lang].forEach((s, i) => sel.add(new Option(s.title, i)));
  sel.value = store.get('sample:' + lang) ?? 0;
  $('hint').textContent = samples[lang][sel.value]?.hint ?? '';
}

function renderOpt() {
  const o = LANGS[lang].opt;
  $('optLabel').hidden = !o;
  if (!o) return;
  $('optName').textContent = o.name;
  $('opt').innerHTML = '';
  for (const [v, t] of o.items) $('opt').add(new Option(t, v));
  $('opt').value = store.get('opt:' + lang) ?? o.def;
}

let ready = false;

function selectLang(id) {
  if (ready) saveSource();
  lang = id;
  store.set('lang', id);
  history.replaceState(null, '', '#' + id);
  renderTabs();
  renderHow();
  renderSamples();
  renderOpt();
  const saved = store.get('src:' + lang);
  const s = samples[lang][$('sample').value] ?? samples[lang][0];
  $('code').value = saved ?? s.code;
  $('stdin').value = store.get('stdin:' + lang) ?? s.stdin;
  $('irTab').textContent = '中間表現（' + LANGS[lang].ir + '）';
  clearOutputs();
  setStatus('「コンパイルして実行」を押すと、初回は環境の読み込みから始まります。');
}

function loadSample(i) {
  const s = samples[lang][i];
  store.set('sample:' + lang, i);
  $('code').value = s.code;
  $('stdin').value = s.stdin;
  $('hint').textContent = s.hint;
  saveSource();
}

function saveSource() {
  store.set('src:' + lang, $('code').value);
  store.set('stdin:' + lang, $('stdin').value);
}

function clearOutputs() {
  for (const k of ['run', 'compiler', 'ir']) $('out-' + k).textContent = '';
  $('out-info').innerHTML = '';
  outLength = 0;
  document.querySelector('[data-out="compiler"]').classList.remove('badge');
}

function selectOut(name) {
  for (const b of document.querySelectorAll('.out-tabs button')) b.classList.toggle('on', b.dataset.out === name);
  for (const k of ['run', 'compiler', 'ir', 'info']) $('out-' + k).hidden = k !== name;
}

function setStatus(text, cls = '', progress = null) {
  $('status').textContent = text;
  $('status').className = cls;
  $('progress').hidden = progress == null;
  if (progress != null) $('progress').value = progress;
}

function append(text, cls = '') {
  if (outLength > OUT_LIMIT) return;
  outLength += text.length;
  const el = $('out-run');
  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  if (cls) {
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = text;
    el.appendChild(span);
  } else {
    el.appendChild(document.createTextNode(text));
  }
  if (nearBottom) el.scrollTop = el.scrollHeight;
  if (outLength > OUT_LIMIT) {
    const stopped = runners[lang].stop();
    const msg = stopped ? '\n…出力が多すぎるので止めました\n' : '\n…出力が多すぎるので、ここから先は表示しません\n';
    const span = document.createElement('span');
    span.className = 'sys';
    span.textContent = msg;
    el.appendChild(span);
  }
}

function showInfo(rows, download) {
  const dl = document.createElement('dl');
  for (const [k, v] of rows) {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    dl.append(dt, dd);
  }
  $('out-info').replaceChildren(dl);
  if (download) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([download.data], { type: 'application/wasm' }));
    a.download = download.name;
    a.textContent = download.name + ' をダウンロード';
    const p = document.createElement('p');
    p.appendChild(a);
    $('out-info').appendChild(p);
  }
}

const sec = (ms) => (ms / 1000).toFixed(ms < 1000 ? 3 : 1) + ' 秒';

// ---------------------------------------------------------------------------
// コンパイルと実行
// ---------------------------------------------------------------------------
async function go(andRun) {
  if (busy) return;
  busy = true;
  saveSource();
  const r = runners[lang];
  const myLang = lang;
  for (const id of ['run', 'compile', 'reset', 'sample', 'opt']) $(id).disabled = true;
  clearOutputs();
  selectOut('run');
  const ui = {
    status: (t, p) => setStatus(t, '', p ?? null),
    out: (t, kind) => append(t, kind === 'err' || kind === 'sys' ? kind : ''),
  };
  try {
    const t0 = performance.now();
    await r.prepare(ui);
    setStatus('コンパイル中…');
    const c = await r.compile($('code').value, $('opt').value, ui);
    $('out-compiler').textContent = c.log?.trim() ? c.log : '（エラーも警告もありません）';
    if (c.log?.trim()) document.querySelector('[data-out="compiler"]').classList.add('badge');
    if (c.info) showInfo(c.info, c.download);
    if (!c.ok) {
      selectOut('compiler');
      setStatus(`コンパイルエラー（${sec(c.ms)}）`, 'err');
      return;
    }
    $('out-ir').textContent = '（生成中…）';
    c.ir?.then((t) => { if (lang === myLang) $('out-ir').textContent = t || '（なし）'; });
    const compileMsg = `コンパイル ${sec(c.ms)}` + (performance.now() - t0 - c.ms > 1500 ? `（環境の準備を含めて ${sec(performance.now() - t0)}）` : '');
    if (!andRun) {
      selectOut('ir');
      setStatus(compileMsg + ' — 中間表現を見てみよう', 'ok');
      return;
    }
    setStatus(compileMsg + ' → 実行中…');
    $('stop').disabled = !r.canStop;
    const e = await r.run($('stdin').value, ui);
    if (e.code === 'stopped') {
      append('\n[停止しました]\n', 'sys');
      setStatus(compileMsg + ' → 停止しました', 'err');
    } else {
      const okRun = e.code === 0;
      append(`\n[終了コード ${e.code}]\n`, 'sys');
      setStatus(`${compileMsg} → 実行 ${sec(e.ms)}（終了コード ${e.code}）`, okRun ? 'ok' : 'err');
    }
  } catch (err) {
    console.error(err);
    append(String(err?.message || err) + '\n', 'err');
    setStatus('うまく動きませんでした（ネットワークや CDN に届かない可能性があります）', 'err');
  } finally {
    busy = false;
    $('stop').disabled = true;
    for (const id of ['run', 'compile', 'reset', 'sample', 'opt']) $(id).disabled = false;
  }
}

// ---------------------------------------------------------------------------
// イベント
// ---------------------------------------------------------------------------
$('run').onclick = () => go(true);
$('compile').onclick = () => go(false);
$('stop').onclick = () => runners[lang].stop();
$('reset').onclick = () => loadSample($('sample').value);
$('sample').onchange = () => loadSample($('sample').value);
$('opt').onchange = () => store.set('opt:' + lang, $('opt').value);
for (const b of document.querySelectorAll('.out-tabs button')) b.onclick = () => selectOut(b.dataset.out);

let saveTimer;
for (const id of ['code', 'stdin']) $(id).addEventListener('input', () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveSource, 500); });

$('code').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); go(true); return; }
  if (e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
    e.preventDefault();
    document.execCommand('insertText', false, '    ');
  }
});

selectLang(lang);
ready = true;
window.addEventListener('hashchange', () => {
  const id = location.hash.slice(1);
  if (id in LANGS && id !== lang && !busy) selectLang(id);
});
