// JUnit 5 の実行と「JUnit」ビュー。テストを動かすのは java/src/ide/junit/Tests.java で、経過が1件ずつ届く。
import { h, icon, alertBox, confirmBox, showMenu, toast } from './ui.js';
import { java } from './java.js';
import { workspace, baseName } from './workspace.js';
import { workbench, Tree } from './workbench.js';
import { openFile, hooks } from './editor.js';
import { builder } from './problems.js';
import { begin, className, stop } from './launch.js';
import { blank } from './assist.js';
import { sourceFile } from './console.js';
import { prefs } from './prefs.js';

export const isTest = (path) => Boolean(path?.endsWith('.java')) && /@(Test|ParameterizedTest|RepeatedTest|TestFactory|TestTemplate|Nested)\b/.test(blank(workspace.read(path) ?? ''));
export const testFiles = (project) => workspace.javaFiles(project).filter(isTest);

/** JUnit 5 をビルド・パスに足す。足したときだけ true。書き方は Eclipse と同じなので、書き出しても使える */
export async function addJUnit(project) {
  const path = `${project}/.classpath`;
  const text = workspace.read(path);
  if (workspace.project(project).junit || typeof text !== 'string') return false;
  const entry = '\t<classpathentry kind="con" path="org.eclipse.jdt.junit.JUNIT_CONTAINER/5"/>\n';
  const at = text.search(/[ \t]*<classpathentry\s+kind="output"/);
  await workspace.write(path, at >= 0 ? text.slice(0, at) + entry + text.slice(at) : text.replace(/[ \t]*<\/classpath>/, entry + '</classpath>'));
  return true;
}

/** テスト用のソース・フォルダーを .classpath に足す */
export async function addTestSource(project, dir) {
  const path = `${project}/.classpath`;
  const text = workspace.read(path);
  if (typeof text !== 'string') return;
  const entry = `\t<classpathentry kind="src" output="${workspace.project(project).web ? 'build/test-classes' : 'bin-test'}" path="${dir}">\n\t\t<attributes>\n\t\t\t<attribute name="test" value="true"/>\n\t\t</attributes>\n\t</classpathentry>\n`;
  const at = text.search(/[ \t]*<classpathentry\s+kind="con"/);
  await workspace.write(path, at >= 0 ? text.slice(0, at) + entry + text.slice(at) : text.replace(/[ \t]*<\/classpath>/, entry + '</classpath>'));
}

/** 動かす前の用意。test フォルダーを作っただけで登録していないときも、動かせるようにする。足したものを返す */
export async function prepareTests(project) {
  const added = [];
  const { sources } = workspace.project(project);
  for (const dir of ['test', 'src/test/java']) {
    const path = `${project}/${dir}/`;
    if (typeof workspace.read(`${project}/.classpath`) !== 'string' || sources.some((s) => path.startsWith(s + '/')) || !workspace.under(project).some((k) => k.startsWith(path) && isTest(k))) continue;
    await addTestSource(project, dir);
    added.push(`ソース・フォルダー ${dir}`);
  }
  if (testFiles(project).length && await addJUnit(project)) added.push('JUnit 5');
  return added;
}

/** 1回分のテスト */
class Session {
  /** 番号 → { id, name, test, cls, method, parent, children, status, ms, message, trace } */
  nodes = new Map();
  roots = [];
  running = true;
  started = performance.now();

  constructor({ project, title, selection, debug }) { Object.assign(this, { project, title, selection, debug }); }

  take(e) {
    if (e.kind === 'plan' || e.kind === 'add') {
      for (const t of e.tests) {
        const node = { ...t, children: [], status: '' };
        this.nodes.set(t.id, node);
        const parent = this.nodes.get(t.parent);
        node.parent = parent;
        (parent?.children ?? this.roots).push(node);
      }
    } else {
      const node = this.nodes.get(e.id);
      if (!node) return;
      if (e.kind === 'start') { node.status = 'running'; return; }
      Object.assign(node, { status: e.status, ms: e.ms, message: e.message, trace: e.trace });
      // クラスごと無効なときは、中のテストも飛ばされている
      if (e.status === 'skipped') { const walk = (n) => { for (const c of n.children) { c.status = 'skipped'; walk(c); } }; walk(node); }
    }
  }

  get tests() { return [...this.nodes.values()].filter((n) => n.test); }
  /** 失敗したもの。@BeforeAll などで落ちたクラスも入る */
  get bad() { return [...this.nodes.values()].filter((n) => n.status === 'failed' || n.status === 'error'); }
  get counts() {
    const c = { total: this.tests.length, run: 0, passed: 0, skipped: 0, failed: 0, error: 0 };
    for (const n of this.nodes.values()) {
      if (n.status === 'failed' || n.status === 'error') c[n.status]++;
      else if (n.test && n.status in c) c[n.status]++;
      if (n.test && ['passed', 'failed', 'error', 'skipped'].includes(n.status)) c.run++;
    }
    return c;
  }
}

/** 子の結果もまとめた、表示用の状態 */
function look(n) {
  if (n.status === 'failed' || n.status === 'error' || n.test) return n.status;
  const c = n.children.map(look);
  return ['running', 'error', 'failed'].find((s) => c.includes(s)) ?? (n.status === 'running' ? 'running' : c.length && c.every((s) => s === 'skipped') ? 'skipped' : n.status);
}

export let session = null;

/** テストを動かす。戻り値は { session, page, done } */
export async function runTests(project, title, selection, debug = false, record = false) {
  const s = new Session({ project, title, selection, debug });
  session = s;
  onlyBad = false;
  tree.selected = null;
  tree.expanded.clear();
  workbench.show('junit');
  render();
  const { page, done } = await begin(null, debug, null, { project, title, selection, take: (e) => { s.take(e); schedule(); } }, record);
  s.page = page;
  return { session: s, page, done: done.then((status) => {
    s.running = false;
    s.ms = performance.now() - s.started;
    for (const n of s.nodes.values()) if (n.status === 'running') n.status = '';
    if (s === session) {
      const first = s.bad.find((n) => n.test) ?? s.bad[0];
      if (first) tree.selected = { id: first.id, test: first };
      // デバッグで画面が切り替わっていても、結果は見せる
      if (!workbench.isVisible('junit')) workbench.show('junit');
      render();
    }
    return status;
  }) };
}

const title = (path) => (path.endsWith('.java') ? baseName(path).slice(0, -5) : baseName(path));
/** path（ファイル・フォルダー・プロジェクト）の下のテスト → 実行するクラス名 */
export function selectTests(path) {
  const project = path.split('/')[0];
  return (path.endsWith('.java') ? [path] : testFiles(project).filter((f) => path === project || f.startsWith(path + '/'))).map(className);
}

export async function launchTests(path, debug = false) {
  await hooks.saveAll();
  const added = await prepareTests(path.split('/')[0]);
  if (added.length) toast(`ビルド・パスに追加しました: ${added.join('、')}`);
  const selection = selectTests(path);
  if (!selection.length) { await alertBox('JUnit の起動', '選択範囲に JUnit 5 のテストがありません。「新規 → JUnit テスト・ケース」で作れます。', 'info'); return; }
  prefs.set('lastLaunch', { type: 'junit', file: path, debug });
  await start(path.split('/')[0], title(path), selection, debug);
}

async function start(project, name, selection, debug) {
  if (java.state !== 'ready') toast('Java の準備ができしだい実行します…');
  await java.start();
  const errors = (await builder.build(project)).filter((p) => p.error);
  if (errors.length && !await confirmBox('起動のエラー', `必要なプロジェクトにエラーがあります。起動を続行しますか？\n\n${project}（エラー ${errors.length} 個）`, '続行(P)', 'warning')) { workbench.show('problems'); return; }
  const { done, session: s } = await runTests(project, name, selection, debug);
  await done;
  if (!s.nodes.size || !s.tests.length && !s.bad.length) toast('動かせるテストが見つかりませんでした', 'warning');
}

const again = async (selection = session.selection, debug = session.debug) => { await hooks.saveAll(); await start(session.project, session.title, selection, debug); };

// ------------------------------------------------------------------ ビュー

let onlyBad = false;
const ICONS = { passed: 'testOk', failed: 'testFail', error: 'testError', skipped: 'testSkip', running: 'testRun', '': 'testNone' };
const summary = h('div.junit-counts');
const bar = h('div.junit-bar', { role: 'progressbar', 'aria-label': 'テストの進み具合' }, h('div'));
const trace = h('div.junit-trace', { tabindex: '0', 'aria-label': '障害トレース' });
const tree = new Tree({
  label: 'テスト', onopen: (n) => reveal(n.test), onselect: () => renderTrace(),
  onmenu: (n, x, y) => n && showMenu([{ label: 'ファイルに移動(G)', run: () => reveal(n.test), enabled: Boolean(n.test.cls) }, '-',
    { label: '実行(R)', icon: 'run', run: () => again(['@' + n.id], false), enabled: !session.running }, { label: 'デバッグ(D)', icon: 'debug', run: () => again(['@' + n.id], true), enabled: !session.running }], x, y),
});

const fileOf = (cls) => cls && workspace.javaFiles(session.project).find((f) => className(f) === cls.replace(/\$.*/, ''));
function reveal(n) {
  const file = fileOf(n.cls);
  if (!file) return;
  const e = openFile(file);
  const code = blank(e.text);
  const word = n.method ? new RegExp(`[\\w>\\]]\\s+(${n.method.replace(/\$/g, '\\$')})\\s*\\(`) : new RegExp(`\\bclass\\s+(${n.cls.split(/[.$]/).pop()})\\b`);
  const m = word.exec(code);
  if (m) { const from = m.index + m[0].indexOf(m[1], 1); e.revealOffset(from, from + m[1].length); }
}

let waiting = false;
function schedule() {
  if (waiting) return;
  waiting = true;
  setTimeout(() => { waiting = false; render(); }, 60);
}

function render() {
  if (!session) return;
  const c = session.counts;
  const bad = c.failed + c.error;
  summary.replaceChildren(h('div', {}, session.running ? `${session.title} を実行中…` : `${session.title}: ${(session.ms / 1000).toFixed(1)} 秒で終了`),
    h('div', {}, h('span', {}, `実行: ${c.run}/${c.total}${c.skipped ? `（スキップ ${c.skipped}）` : ''}`), h('span', {}, icon('testError'), ` エラー: ${c.error}`), h('span', {}, icon('testFail'), ` 失敗: ${c.failed}`)));
  bar.dataset.state = bad ? 'bad' : session.running || c.run ? 'good' : '';
  bar.firstChild.style.width = `${session.running ? (c.total ? c.run / c.total * 100 : 0) : c.run || bad ? 100 : 0}%`;
  const node = (n) => {
    const state = look(n);
    if (onlyBad && state !== 'failed' && state !== 'error') return null;
    const children = n.children.map(node).filter(Boolean);
    // 失敗のあるところは開き、通ったところはたたんでおく
    if (children.length && !n.touched && (state === 'failed' || state === 'error')) tree.expanded.add(n.id);
    const name = !n.test && !n.method && n.cls?.split(/[.$]/).pop() === n.name && !n.cls.includes('$') ? n.cls : n.name;
    return { id: n.id, test: n, icon: ICONS[state], label: name, title: n.message || name, extra: n.ms === undefined ? '' : `(${(n.ms / 1000).toFixed(3)} 秒)`, children: children.length ? children : undefined, openable: Boolean(n.method) };
  };
  // いちばん上は JUnit のエンジンなので出さない
  const top = session.roots.flatMap((r) => (r.parent === undefined && r.id.lastIndexOf('/') < 0 && !r.cls ? r.children : [r]));
  if (top.length === 1 && !top[0].touched) tree.expanded.add(top[0].id);
  tree.set(top.map(node).filter(Boolean));
  renderTrace();
  workbench.refresh('junit');
}
tree.ontoggle = () => { for (const r of tree.rows) if (r.n.children) r.n.test.touched = true; };

function renderTrace() {
  const n = tree.selected && session?.nodes.get(tree.selected.id);
  const text = n?.trace ?? (n?.status === 'skipped' ? n.message : '') ?? '';
  trace.replaceChildren(...text.split('\n').map((line) => {
    const m = /at (?:[\w.]+\/)?([\w.$]+)\.[\w<>$]+\((\w+\.java):(\d+)\)/.exec(line);
    const file = m && sourceFile(m[1], m[2]);
    if (!file) return h('div', {}, line);
    const at = line.lastIndexOf('(') + 1;
    return h('div', {}, line.slice(0, at), h('a', { onclick: () => openFile(file)?.reveal(Number(m[3])) }, `${m[2]}:${m[3]}`), ')');
  }));
}

export const junitView = {
  id: 'junit', title: 'JUnit', icon: 'junit',
  element: h('div.view.junit', {}, summary, bar, tree.element, h('div.junit-label', {}, '障害トレース'), trace),
  tools: () => [
    h('button.tool', { title: '失敗したものだけ表示', 'aria-pressed': String(onlyBad), disabled: !session, onclick: () => { onlyBad = !onlyBad; render(); } }, icon('testFail')),
    h('button.tool', { title: 'テストを再実行', disabled: !session || session.running, onclick: () => again() }, icon('run')),
    h('button.tool', { title: 'テストを再実行 - 失敗したものだけ', disabled: !session || session.running || !session.bad.length, onclick: () => again(session.bad.map((n) => '@' + n.id)) }, icon('testRerun')),
    h('button.tool', { title: '終了 (Ctrl+F2)', disabled: !session?.running || !session.page, onclick: () => stop(session.page) }, icon('stop')),
  ],
};
summary.append('テストのファイルを開いて ▶ を押すと、結果がここに出ます。');

/** 結果を文字で（PC の AI に返す） */
export function describe(s) {
  const c = s.counts;
  const path = (n) => { const out = []; for (let x = n; x && x.id.includes('/'); x = x.parent) out.unshift(x.cls && !x.method && !x.cls.includes('$') && x.name === x.cls.split('.').pop() ? x.cls : x.name); return out.join(' > '); };
  const lines = [...s.nodes.values()].filter((n) => n.test && n.status || n.status === 'failed' || n.status === 'error').map((n) => {
    const mark = { passed: '成功', failed: '失敗', error: 'エラー', skipped: 'スキップ' }[n.status] ?? '未完了';
    const detail = n.trace && n.status !== 'skipped' ? n.trace.trimEnd() : n.status === 'skipped' ? n.message ?? '' : '';
    return `${mark}  ${path(n)}\n${detail ? detail.split('\n').map((l) => '    ' + l).join('\n') + '\n' : ''}`;
  });
  return `${lines.join('')}\nテスト ${c.total} 件: 成功 ${c.passed}、失敗 ${c.failed}、エラー ${c.error}、スキップ ${c.skipped}${c.run < c.total ? `、未実行 ${c.total - c.run}` : ''}\n`;
}
