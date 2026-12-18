// 画面の組み立て: エディタ・言語とサンプルの切りかえ・実行ボタン・出力・関数の一覧
import {
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection,
  EditorState, Compartment, defaultKeymap, history, historyKeymap, indentWithTab,
  indentOnInput, bracketMatching, syntaxHighlighting, defaultHighlightStyle, indentUnit, StreamLanguage,
  autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap, completeAnyWord,
  searchKeymap, highlightSelectionMatches, cpp, csharp, oneDark,
} from './vendor/codemirror.js';
import { GameHost, runtimes } from './host.js';
import { SAMPLES } from './samples/index.js';
import { API } from './api.js';

const $ = (id) => document.getElementById(id);
const LANGS = {
  cpp: { ext: 'cpp', name: 'C++', file: 'main.cpp', mode: () => cpp(), indent: '  ' },
  csharp: { ext: 'cs', name: 'C#', file: 'Game.cs', mode: () => StreamLanguage.define(csharp), indent: '    ' },
};
const STORE = 'game-dojo:v1:';

// ---- 状態（言語ごとに、選んでいるサンプルと書きかけのコードを localStorage に残す） ----
let lang = localStorage.getItem(STORE + 'lang') === 'csharp' ? 'csharp' : 'cpp';
let currentSample = SAMPLES[0].id;
const sampleCache = new Map(); // "coin.cpp" → 元のコード

function loadSaved(l) {
  try {
    return JSON.parse(localStorage.getItem(STORE + l) || 'null');
  } catch {
    return null;
  }
}
function save() {
  localStorage.setItem(STORE + 'lang', lang);
  localStorage.setItem(STORE + lang, JSON.stringify({ sample: currentSample, code: view.state.doc.toString() }));
}

async function fetchSample(id, l) {
  const key = `${id}.${LANGS[l].ext}`;
  if (!sampleCache.has(key)) {
    const res = await fetch(`samples/${key}`);
    if (!res.ok) throw new Error(`サンプル ${key} を読み込めませんでした`);
    sampleCache.set(key, await res.text());
  }
  return sampleCache.get(key);
}

// ---- エディタ ----
const langConf = new Compartment();
const indentConf = new Compartment();
let saveTimer = 0;
let settingCode = false; // サンプルの読み込みなど、プログラムから書きかえている間は true
const view = new EditorView({
  parent: $('editor'),
  state: EditorState.create({
    doc: '',
    extensions: [
      lineNumbers(), highlightActiveLineGutter(), highlightActiveLine(), drawSelection(), history(),
      indentOnInput(), bracketMatching(), closeBrackets(), highlightSelectionMatches(),
      autocompletion({ override: [completeAnyWord] }),
      syntaxHighlighting(defaultHighlightStyle, { fallback: true }), oneDark,
      langConf.of(LANGS[lang].mode()), indentConf.of(indentUnit.of(LANGS[lang].indent)),
      keymap.of([
        { key: 'Mod-Enter', run: () => { run(); return true; } },
        ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap, ...historyKeymap, ...completionKeymap, indentWithTab,
      ]),
      EditorView.updateListener.of((u) => {
        if (!u.docChanged || settingCode) return;
        $('saved').textContent = '';
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => { save(); $('saved').textContent = 'このブラウザに保存しました'; }, 600);
      }),
    ],
  }),
});

function setCode(code) {
  clearTimeout(saveTimer);
  settingCode = true;
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: code } });
  settingCode = false;
  $('saved').textContent = '';
}

function jumpTo(line, col) {
  const doc = view.state.doc;
  if (line < 1 || line > doc.lines) return;
  const l = doc.line(line);
  const pos = Math.min(l.from + Math.max(col - 1, 0), l.to);
  view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
  view.focus();
}

// ---- 言語とサンプル ----
function fillSamples(selected) {
  const sel = $('sample');
  sel.replaceChildren(...SAMPLES.map((s) => new Option(s.title, s.id, false, s.id === selected)));
  showSampleNote();
}
function showSampleNote() {
  const s = SAMPLES.find((x) => x.id === $('sample').value);
  $('sampleNote').textContent = s ? `学べること: ${s.note}` : '';
}

async function switchLang(l) {
  if (host.running) stopGame();
  if (view.state.doc.length) save();
  lang = l;
  for (const b of $('langTabs').querySelectorAll('button')) b.classList.toggle('on', b.dataset.lang === l);
  view.dispatch({ effects: [langConf.reconfigure(LANGS[l].mode()), indentConf.reconfigure(indentUnit.of(LANGS[l].indent))] });
  const saved = loadSaved(l);
  const sampleId = SAMPLES.some((s) => s.id === saved?.sample) ? saved.sample : SAMPLES[0].id;
  currentSample = sampleId;
  fillSamples(sampleId);
  setCode(saved?.code ?? (await fetchSample(sampleId, l)));
  $('saved').textContent = '';
  localStorage.setItem(STORE + 'lang', l);
  renderApi();
}

async function changeSample() {
  const id = $('sample').value;
  const original = await fetchSample(currentSample, lang);
  if (original !== view.state.doc.toString() &&
      !confirm('いまのコードは書きかえてあります。サンプルを切りかえると、書きかえた分は消えます。切りかえますか？')) {
    $('sample').value = currentSample;
    return;
  }
  if (host.running) stopGame();
  currentSample = id;
  setCode(await fetchSample(id, lang));
  showSampleNote();
  save();
}

async function revert() {
  const id = currentSample;
  if (!confirm('サンプルの最初のコードに戻します。書きかえた分は消えます。よいですか？')) return;
  setCode(await fetchSample(id, lang));
  save();
}

// ---- 関数の一覧 ----
function renderApi() {
  const api = API[lang];
  $('apiLang').textContent = LANGS[lang].name;
  $('apiIntro').textContent = api.intro;
  $('apiList').replaceChildren(...api.groups.map(([title, rows]) => {
    const box = document.createElement('div');
    box.className = 'api-group';
    const h = document.createElement('h3');
    h.textContent = title;
    const dl = document.createElement('dl');
    for (const [sig, desc] of rows) {
      const dt = document.createElement('dt');
      dt.textContent = sig;
      const dd = document.createElement('dd');
      dd.textContent = desc;
      dl.append(dt, dd);
    }
    box.append(h, dl);
    return box;
  }));
}

// ---- 出力 ----
const out = $('out');
const MAX_OUT_CHARS = 60000;
function print(text, cls) {
  if (!text) return;
  const span = document.createElement('span');
  if (cls) span.className = cls;
  span.textContent = text;
  out.append(span);
  // 古いものから消す
  while (out.textContent.length > MAX_OUT_CHARS && out.firstChild) out.firstChild.remove();
  out.scrollTop = out.scrollHeight;
}
// コンパイラのメッセージ。エラーの行はクリックするとその場所へ飛べるようにする
//   C++: main.cpp:12:5: error: ...   C#: Game.cs(12,5): error CS0103: ...
function printCompilerLog(log) {
  const re = lang === 'cpp' ? /^main\.cpp:(\d+):(\d+):\s*(error|warning|note)/ : /^Game\.cs\((\d+),(\d+)\):\s*(error|warning)/;
  for (const line of log.replace(/\s+$/, '').split('\n')) {
    const m = re.exec(line);
    if (!m) { print(line + '\n', 'dim'); continue; }
    const a = document.createElement('a');
    a.href = '#';
    a.className = m[3] === 'error' ? 'err' : 'warn';
    a.textContent = line;
    a.addEventListener('click', (e) => { e.preventDefault(); jumpTo(+m[1], +m[2]); });
    out.append(a, '\n');
  }
  out.scrollTop = out.scrollHeight;
}

function status(text, kind = '') {
  const s = $('status');
  s.replaceChildren();
  const span = document.createElement('span');
  span.textContent = text;
  if (kind) span.className = kind;
  s.append(span);
  return s;
}
function progress(p) {
  if (p.note) { status(p.note); return; }
  if (!p.total) return;
  const s = status(`clang（コンパイラ）を読み込み中 ${Math.round((p.done / p.total) * 100)}%`);
  const bar = document.createElement('progress');
  bar.max = p.total;
  bar.value = p.done;
  s.append(bar);
}

// ---- 実行 ----
const host = new GameHost($('screen'), {
  onStatus: (text, kind) => status(text, kind),
  onOutput: (text) => print(text),
  onStop: ({ error }) => {
    setRunning(false);
    if (error) {
      status('エラーで止まりました', 'err');
      print(`\n${error}\n`, 'err');
    }
  },
});

let busy = false;
function setRunning(on) {
  $('stop').disabled = !on;
  $('run').textContent = on ? '⟳ 作り直して実行' : '▶ 実行';
}

async function run() {
  if (busy) return;
  busy = true;
  $('run').disabled = true;
  host.prepareSound();
  stopGame(true);
  out.replaceChildren();
  const runtime = runtimes[lang];
  status('コンパイル中…');
  try {
    const source = view.state.doc.toString();
    save();
    const r = await runtime.compile(source, progress);
    if (r.log?.trim()) printCompilerLog(r.log);
    if (!r.ok) {
      status('コンパイルエラー（出力の赤い行をクリックすると、その場所へ飛びます）', 'err');
      return;
    }
    status(`コンパイルできました（${(r.ms / 1000).toFixed(1)} 秒）。起動中…`, 'ok');
    await host.start(runtime);
    setRunning(true);
    status('実行中', 'run');
    // 縦に並ぶ画面（スマホなど）では、ゲーム画面がエディタより上にあるので、そこまで戻す
    if (matchMedia('(max-width: 1000px)').matches) document.querySelector('.game-card').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    status('動かせませんでした', 'err');
    print(String(e?.message || e) + '\n', 'err');
  } finally {
    busy = false;
    $('run').disabled = false;
  }
}

function stopGame(quiet = false) {
  if (!host.stop()) return;
  setRunning(false);
  if (!quiet) status('止めました');
}

// ---- タッチ用ボタン（押している間だけキーを押したことにする） ----
for (const b of $('touchpad').querySelectorAll('button[data-key]')) {
  const key = b.dataset.key;
  const up = () => { b.classList.remove('on'); host.virtualKey(key, false); };
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { b.setPointerCapture(e.pointerId); } catch { /* 指が離れたあとなど */ }
    b.classList.add('on');
    host.prepareSound();
    host.virtualKey(key, true);
  });
  b.addEventListener('pointerup', up);
  b.addEventListener('pointercancel', up);
  b.addEventListener('contextmenu', (e) => e.preventDefault());
}

// ---- つなぐ ----
$('run').addEventListener('click', run);
$('stop').addEventListener('click', () => stopGame());
$('revert').addEventListener('click', revert);
$('sample').addEventListener('change', changeSample);
$('clearOut').addEventListener('click', () => out.replaceChildren());
$('mute').addEventListener('change', (e) => host.setMuted(e.target.checked));
for (const b of $('langTabs').querySelectorAll('button')) {
  b.addEventListener('click', () => { if (b.dataset.lang !== lang) switchLang(b.dataset.lang); });
}

switchLang(lang).catch((e) => print(String(e?.message || e) + '\n', 'err'));
