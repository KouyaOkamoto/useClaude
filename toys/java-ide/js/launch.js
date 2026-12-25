// 実行・デバッグと、デバッグ用のビュー（スタック・変数・ブレークポイント）
import { h, icon, alertBox, confirmBox, formDialog, toast, showMenu } from './ui.js';
import { java } from './java.js';
import { workspace, baseName } from './workspace.js';
import { workbench, Tree } from './workbench.js';
import { openFile, textEditors, hooks } from './editor.js';
import { builder } from './problems.js';
import { ConsolePage } from './console.js';
import { choose, blank, packageOf } from './assist.js';
import { prefs } from './prefs.js';
import { front } from './front.js';

const hasMain = (code) => /\bstatic\s+(?:final\s+)?void\s+main\s*\(\s*(?:final\s+)?String\s*(?:\[\s*\]|\.\.\.)/.test(blank(code)) || /\bstatic\s+(?:final\s+)?void\s+main\s*\(\s*String\s+\w+\s*\[\s*\]/.test(blank(code));
export const className = (path) => { const p = packageOf(path); return (p ? p + '.' : '') + baseName(path).slice(0, -5); };
export const mainFiles = (project) => workspace.javaFiles(project).filter((f) => hasMain(workspace.read(f)));
export const isWebFile = (path) => {
  if (!path) return false;
  const p = workspace.project(path.split('/')[0]);
  if (!p.web) return false;
  if (path.endsWith('.java')) return /@WebServlet\b|extends\s+HttpServlet\b|^\s*@(Rest)?Controller\b|extends\s+SpringBootServletInitializer\b/m.test(workspace.read(path) ?? '') && !hasMain(workspace.read(path));
  if (front.owns(path)) return true;
  return path.startsWith(p.webapp + '/') && /\.(jsp|html?)$/i.test(path);
};

const stamp = () => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };

/** path（ファイル・フォルダー・プロジェクト）を Java アプリケーションとして実行する */
export async function launch(path, debug = false) {
  await hooks.saveAll();
  const project = path.split('/')[0];
  let file = path;
  if (!path.endsWith('.java') || !hasMain(workspace.read(path) ?? '')) {
    const list = (path.endsWith('.java') ? [] : mainFiles(project).filter((f) => f.startsWith(path + '/'))).concat(path.endsWith('.java') ? mainFiles(project) : []);
    if (!list.length) {
      await alertBox('エラー', path.endsWith('.java') ? '選択には main 型が含まれていません。' : '選択範囲に main メソッドのあるクラスがありません。', 'error');
      return;
    }
    file = list.length === 1 ? list[0] : (await choose('Java アプリケーションの選択', '一致する項目(M):', list.map((f) => ({ label: `${baseName(f).slice(0, -5)} - ${packageOf(f) || '(デフォルト・パッケージ)'}`, f }))))?.f;
    if (!file) return;
  }
  await start(file, debug);
}

export async function start(file, debug) {
  const project = file.split('/')[0];
  if (java.state !== 'ready') toast('Java の準備ができしだい実行します…');
  await java.start();
  const errors = (await builder.build(project)).filter((p) => p.error);
  if (errors.length && !await confirmBox('起動のエラー', `必要なプロジェクトにエラーがあります。起動を続行しますか？\n\n${project}（エラー ${errors.length} 個）`, '続行(P)', 'warning')) { workbench.show('problems'); return; }
  prefs.set('lastLaunch', { type: 'java', file, debug });
  await begin(file, debug, splitArgs(prefs.get('launches')[file]?.args ?? ''));
}

/** コンソールを出して動かす。done は、終わると終了コードになる。tests（{ project, title, selection, take }）があれば、main の代わりに JUnit のテストを動かす */
export async function begin(file, debug, args, tests = null, record = false) {
  const project = tests?.project ?? file.split('/')[0];
  let finished;
  const done = new Promise((r) => { finished = r; });
  const page = new ConsolePage(`${tests?.title ?? baseName(file).slice(0, -5)} [${tests ? 'JUnit' : 'Java アプリケーション'}] ${debug ? 'デバッグ ' : ''}(${stamp()})`, { stop: () => stop(page) });
  page.project = project;
  page.debug = debug;
  page.file = file;
  running.add(page);
  changed();
  try {
    const target = {
      out: (err, b) => page.out(err, b), wait: (on) => page.wait(on),
      exit: (status) => { page.status = status; page.finish(); running.delete(page); if (suspended?.console === page.id) resume('r'); changed(); finished(status); },
      test: tests?.take,
    };
    // "-" は、行と変数を記録するためだけのコンパイル（js/trace.js）。"+" はカバレッジ（js/coverage.js）
    const points = debug ? breakpointText(project) : record === 'cover' ? '+' : record ? '-' : null;
    page.id = await (tests ? java.test(project, tests.selection, target, points) : java.run(project, className(file), args.map((a) => a + '\0').join(''), target, points));
    if (page.stopping) await java.stop(page.id);
  } catch (e) {
    page.write(String(e.message ?? e) + '\n', 'err');
    page.finish();
    running.delete(page);
    changed();
    finished(1);
  }
  return { page, done };
}

export const running = new Set();
const changed = () => { workbench.refresh('console'); workbench.refresh('debug'); renderDebug(); hooks.refresh?.(); };

export async function stop(page) {
  page.stopping = true;
  if (page.id) await java.stop(page.id);
}

/** コマンドラインと同じ規則で引数を分ける（"…" でまとめる） */
export function splitArgs(s) {
  return [...s.matchAll(/(?:"([^"]*)"|[^\s"])+/g)].map((m) => m[0].replace(/"/g, ''));
}

export async function runConfiguration(path) {
  const project = path?.split('/')[0];
  const files = workspace.projects().flatMap((p) => mainFiles(p));
  if (!files.length) { await alertBox('実行構成', 'main メソッドのあるクラスがありません。', 'info'); return; }
  const file = files.includes(path) ? path : files.find((f) => f.startsWith(project + '/')) ?? files[0];
  const configs = prefs.get('launches');
  const v = await formDialog({
    title: '実行構成', header: { title: '構成の作成、管理、および実行', message: 'Java アプリケーションを実行します' }, ok: '実行(R)',
    fields: [{ name: 'file', label: 'メイン・クラス(M):', type: 'select', value: file, options: files.map((f) => ({ value: f, label: `${className(f)}（${f.split('/')[0]}）` })) },
      { name: 'args', label: 'プログラムの引数(A):', type: 'textarea', value: configs[file]?.args ?? '' }],
    check: (x, inputs) => { if (inputs.last !== x.file) { if (inputs.last) inputs.args.value = prefs.get('launches')[x.file]?.args ?? ''; Object.defineProperty(inputs, 'last', { value: x.file, configurable: true, enumerable: false }); } return null; },
  });
  if (!v) return;
  prefs.set('launches', { ...configs, [v.file]: { args: v.args } });
  await hooks.saveAll();
  await start(v.file, false);
}

// ------------------------------------------------------------------ ブレークポイント

export function breakpointText(project) {
  return Object.entries(prefs.get('breakpoints')).filter(([f]) => f.startsWith(project + '/')).flatMap(([f, lines]) => lines.map((n) => `${f}:${n}`)).join('\n');
}
prefs.addEventListener('change', ({ name }) => {
  if (name !== 'breakpoints') return;
  renderBreakpoints();
  const p = [...running].find((x) => x.debug)?.project ?? hooks.debugProject?.();
  if (p) java.breakpoints(breakpointText(p));
});

const breakpointTree = new Tree({ label: 'ブレークポイント', onopen: (n) => openFile(n.file)?.reveal(n.line), onmenu: (n, x, y) => n && showMenu([{ label: 'ファイルに移動(G)', run: () => openFile(n.file)?.reveal(n.line) }, { label: '除去(O)', run: () => removeBreakpoint(n) }, { label: 'すべて除去(L)', run: removeAllBreakpoints }], x, y) });
function removeBreakpoint(n) {
  const e = textEditors().find((x) => x.path === n.file);
  if (e) { e.toggleBreakpointLine(n.line); return; }
  const all = { ...prefs.get('breakpoints') };
  all[n.file] = all[n.file].filter((l) => l !== n.line);
  if (!all[n.file].length) delete all[n.file];
  prefs.set('breakpoints', all);
}
function removeAllBreakpoints() {
  for (const [file, lines] of Object.entries(prefs.get('breakpoints'))) for (const line of lines) removeBreakpoint({ file, line });
}
function renderBreakpoints() {
  breakpointTree.set(Object.entries(prefs.get('breakpoints')).flatMap(([file, lines]) => lines.map((line) => ({ id: `${file}:${line}`, icon: 'breakpoint', label: `${baseName(file).replace(/\.java$/, '')} [行: ${line}]`, extra: file.split('/')[0], file, line, openable: true }))));
}
renderBreakpoints();
let skipping = false;
export const breakpointsView = { id: 'breakpoints', title: 'ブレークポイント', icon: 'breakpoints', element: h('div.view', {}, breakpointTree.element), tools: () => [
  h('button.tool', { title: '選択したブレークポイントの除去', onclick: () => breakpointTree.selected && removeBreakpoint(breakpointTree.selected) }, icon('remove')), h('button.tool', { title: 'すべてのブレークポイントを除去', onclick: removeAllBreakpoints }, icon('removeAll')),
  h('button.tool', { title: 'すべてのブレークポイントをスキップ', 'aria-pressed': String(skipping), onclick: () => { skipping = !skipping; java.skipBreakpoints(skipping); workbench.refresh('breakpoints'); } }, icon('skip')),
] };

// ------------------------------------------------------------------ デバッガ

export let suspended = null; // { console, thread, frames }
let answer = null;
let children = null;
let frame = 0;
let marked = null;

java.onSuspend = (m) => new Promise((resolve) => {
  answer = resolve;
  if (m.children) { children?.(m.children); children = null; return; }
  suspended = m;
  frame = 0;
  if (workbench.perspective !== 'debug') workbench.setPerspective('debug');
  showFrame();
  changed();
});
java.addEventListener('stop', ({ console: id }) => { if (suspended?.console === id) resume('r'); });

export function resume(command) {
  if (!answer || !suspended) return;
  suspended = null;
  marked?.setRunning?.(null);
  marked = null;
  children?.([]);
  children = null;
  const a = answer;
  answer = null;
  a(command);
  // 1文進むだけのときに画面がちらつかないよう、少し待ってから消す
  setTimeout(() => { if (!suspended) changed(); }, 120);
}

let asking = Promise.resolve();
const expand = (id) => (asking = asking.then(() => new Promise((resolve) => {
  if (!answer || !suspended) { resolve([]); return; }
  children = resolve;
  const a = answer;
  answer = null;
  a('x' + id);
})));

function showFrame() {
  const f = suspended?.frames[frame];
  marked?.setRunning?.(null);
  marked = null;
  if (f?.file) {
    const e = openFile(f.file);
    if (e?.setRunning) { e.setRunning(f.line); marked = e; }
  }
}

const debugTree = new Tree({ label: 'デバッグ', expanded: new Set(), onselect: (n) => { if (n?.frame !== undefined && suspended) { frame = n.frame; showFrame(); renderVariables(); } }, onmenu: (n, x, y) => n?.page && showMenu([{ label: '終了(T)', key: 'Ctrl+F2', run: () => stop(n.page) }], x, y) });
const variableTree = new Tree({ label: '変数' });

function renderDebug() {
  const list = [...running].map((p) => ({ p, id: p.id, label: p.title }));
  const s = hooks.debugServer?.();
  if (s) list.push(s);
  const nodes = list.map(({ p, id, label }) => {
    const node = { id: 'launch' + id, icon: 'debug', label, page: p };
    if (suspended?.console === id) {
      debugTree.expanded.add(node.id).add(`thread${id}`);
      node.children = [{ id: `thread${id}`, icon: 'thread', label: `スレッド [${suspended.thread}] (中断)`, children: suspended.frames.map((f, i) => ({ id: `frame${i}`, icon: 'frame', label: `${f.method} 行: ${f.line}`, frame: i })) }];
    } else if (p?.debug) node.extra = '実行中';
    return node;
  });
  debugTree.selected = suspended ? { id: `frame${frame}` } : null;
  debugTree.set(nodes);
  renderVariables();
}
function renderVariables() {
  const f = suspended?.frames[frame];
  const node = (v, path) => ({ id: `${path}/${v.name}`, icon: path === 'v' ? 'variable' : 'field', label: v.name, extra: v.value, title: v.value, class: 'var', children: v.id === undefined ? undefined : () => expand(v.id).then((list) => list.map((c) => node(c, `${path}/${v.name}`))) });
  variableTree.set((f?.vars ?? []).map((v) => node(v, 'v')));
}

const step = (name, title, command) => h('button.tool', { title, disabled: !suspended, onclick: () => resume(command) }, icon(name));
export const debugView = { id: 'debug', title: 'デバッグ', icon: 'debug', element: h('div.view', {}, debugTree.element), tools: () => [step('resume', '再開 (F8)', 'r'), step('into', 'ステップイン (F5)', 'i'), step('over', 'ステップオーバー (F6)', 'o'), step('out', 'ステップリターン (F7)', 'u'),
  h('button.tool', { title: '終了 (Ctrl+F2)', disabled: !running.size, onclick: () => stopLatest() }, icon('stop'))] };
export const variablesView = { id: 'variables', title: '変数', icon: 'variables', element: h('div.view.vars', {}, variableTree.element) };
export function stopLatest() { const p = [...running].find((x) => x.id === suspended?.console) ?? [...running].pop(); if (p) stop(p); }
export const refreshDebug = renderDebug;
