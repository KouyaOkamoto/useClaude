// 全体の組み立て: メニュー・ツールバー・ショートカット・設定・起動の順番
import * as coverage from './coverage.js';
import './timers.js';
import { h, icon, showMenu, closeMenus, dialog, alertBox, confirmBox, formDialog, toast } from './ui.js';
import { workspace, baseName, parentOf } from './workspace.js';
import { workbench, PERSPECTIVES, Tree } from './workbench.js';
import * as CM from '../vendor/codemirror.js';
import { openFile, textEditors, hooks } from './editor.js';
import { java } from './java.js';
import { web } from './web.js';
import { builder, problemsView } from './problems.js';
import { consoleView } from './console.js';
import { explorerView, outlineView, renderOutline, selectedPath, initExplorer, reveal } from './explorer.js';
import { launch, start, runConfiguration, stopLatest, resume, debugView, variablesView, breakpointsView, isWebFile, running } from './launch.js';
import * as launchState from './launch.js';
import { launchTests, isTest, testFiles, addJUnit, junitView } from './junit.js';
import { serversView, runOnServer, initServers, openBrowser, Browser } from './servers.js';
import { mysql, startMySQL, askSetup, resetMySQL, databasesView, sqlResultView, execute } from './database.js';
import { terminalView, openMySQLTerminal } from './terminal.js';
import { organizeImports, format, quickFix, openDeclaration } from './assist.js';
import * as wizards from './wizards.js';
import { sampleFiles, SAMPLES } from './samples.js';
import { prefs } from './prefs.js';
import { openClaude, initClaude, claudeBadge } from './claude.js';
import { folder } from './folder.js';
import { front } from './front.js';

const editor = () => workbench.active;
const text = () => (editor()?.kind === 'text' ? editor() : null);
const isJava = () => Boolean(text()?.path.endsWith('.java'));
/** 操作の対象: エクスプローラーで選んだもの、なければ開いているファイル */
const target = () => (document.activeElement?.closest?.('.tree') && selectedPath()) || editor()?.path || selectedPath();
const safe = (f) => async (...a) => { try { await f(...a); } catch (e) { console.error(e); alertBox('エラー', '処理中に問題が起きました。', 'error', String(e?.stack ?? e)); } };

// ------------------------------------------------------------------ 保存

async function save(ed) {
  if (!ed || ed.kind !== 'text') return;
  if (ed.path.endsWith('.java')) {
    if (prefs.get('formatOnSave')) format(ed);
    if (prefs.get('organizeOnSave') && java.state === 'ready') await organizeImports(ed, false);
  }
  const now = ed.text;
  if (now === ed.saved) { ed.markSaved(now); return; }
  ed.saving = true;
  try { await workspace.write(ed.path, now); } finally { ed.saving = false; }
  ed.markSaved(now);
}
async function saveAll() { for (const e of textEditors()) if (e.dirty) await save(e); }
hooks.save = save;
hooks.saveAll = saveAll;
hooks.changed = (ed) => {
  renderOutline(300);
  refresh();
  if ((ed.path.endsWith('.java') || front.owns(ed.path)) && prefs.get('autoBuild')) builder.schedule(ed.path.split('/')[0]);
};
hooks.opened = (ed) => { if (ed.path.endsWith('.java') || front.owns(ed.path)) ed.setProblems(builder.of(ed.path)); };
workspace.addEventListener('change', ({ paths }) => {
  // 実行したプログラムが書き換えたファイルなどを、開いているエディタに反映する
  for (const e of textEditors()) if (paths.includes(e.path) && !e.saving && !e.dirty && typeof workspace.read(e.path) === 'string') e.replace(workspace.read(e.path), true);
});

workbench.requestClose = async (ed) => {
  if (ed.dirty) {
    const v = await dialog({ title: 'リソースの保存', width: 460, className: 'message', content: h('div.message-row', {}, icon('question', 'big'), h('div', {}, h('div.text', {}, `'${ed.title}' は変更されています。変更を保存しますか？`))), buttons: [{ label: '保存(S)', value: 'save', primary: true }, { label: '保存しない(N)', value: 'no' }, { label: 'キャンセル', value: null }] });
    if (!v) return false;
    if (v === 'save') await save(ed);
  }
  workbench.removeEditor(ed);
  return true;
};
window.addEventListener('beforeunload', (e) => { if (textEditors().some((x) => x.dirty)) e.preventDefault(); });

// ------------------------------------------------------------------ 操作の一覧

const onlyTests = (dir) => {
  const inside = (f) => f.startsWith(dir + '/');
  const p = workspace.project(dir.split('/')[0]);
  return testFiles(p.name).some(inside) && !(p.web && dir === p.name) && !launchState.mainFiles(p.name).some(inside);
};
function run(debug = false) {
  const t = target();
  if (text()?.path.endsWith('.sql') && t === text().path) { runSql(); return; }
  if (!t) { runLast(debug); return; }
  // テストと、テストだけのフォルダー
  if (isTest(t) && !launchState.mainFiles(t.split('/')[0]).includes(t) || !workspace.isFile(t) && onlyTests(t)) launchTests(t, debug);
  else if (isWebFile(t) || (!workspace.isFile(t) && workspace.project(t.split('/')[0]).web && !launchState.mainFiles(t.split('/')[0]).some((f) => f.startsWith(t)))) runOnServer(t, debug);
  else if (t.endsWith('.java') || !workspace.isFile(t)) launch(t, debug);
  else runLast(debug);
}
function runLast(debug) {
  const l = prefs.get('lastLaunch');
  if (!l || !workspace.exists(l.file)) { alertBox('実行', '実行する Java ファイルを開くか、エクスプローラーで選んでください。'); return; }
  if (l.type === 'server') runOnServer(l.file, debug); else if (l.type === 'junit') launchTests(l.file, debug); else saveAll().then(() => start(l.file, debug));
}
function runSql() {
  const e = text();
  const s = e.view.state.selection.main;
  execute(s.empty ? e.text : e.view.state.sliceDoc(s.from, s.to));
}

const view = (e) => e?.view;
async function goToLine() {
  const e = text();
  if (!e) return;
  const n = e.view.state.doc.lines;
  const v = await formDialog({ title: '指定行へジャンプ', ok: 'OK', width: 340, fields: [{ name: 'line', label: `行番号を入力してください (1..${n}):`, value: '' }], check: (x) => (/^\d+$/.test(x.line) && x.line >= 1 && x.line <= n ? null : '行番号が範囲外です') });
  if (v) e.reveal(Number(v.line));
}

async function openResource() {
  const input = h('input', { type: 'text', placeholder: 'ファイル名（一部でもよい。* と ? が使えます）', 'aria-label': 'ファイル名', autofocus: true });
  const list = h('select', { size: 12, class: 'choices', 'aria-label': '一致する項目' });
  const all = [...workspace.files.keys()].filter((k) => !k.endsWith('/') && !/\/\./.test(k));
  const update = () => {
    const re = new RegExp(input.value.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.'), 'i');
    list.replaceChildren(...all.filter((k) => re.test(baseName(k))).slice(0, 100).map((k, i) => h('option', { value: k, selected: i === 0 }, `${baseName(k)} - ${parentOf(k)}`)));
  };
  input.addEventListener('input', update);
  input.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); list.selectedIndex = Math.max(0, Math.min(list.options.length - 1, list.selectedIndex + (e.key === 'ArrowDown' ? 1 : -1))); } });
  list.addEventListener('dblclick', () => list.closest('dialog').closeWith(list.value));
  update();
  const v = await dialog({ title: 'リソースを開く', content: h('div.fields.one', {}, input, list), buttons: [{ label: '開く(O)', primary: true, value: () => list.value || undefined }, { label: 'キャンセル', value: null }] });
  if (v) openFile(v);
}

// ------------------------------------------------------------------ ファイル検索

const searchTree = new Tree({ label: '検索結果', expanded: new Set(), onopen: (n) => { if (n.line) openFile(n.file)?.reveal(n.line, n.column, n.length); } });
const searchSummary = h('div.summary', {}, '検索結果はありません。Ctrl+H で検索します。');
const searchView = { id: 'search', title: '検索', icon: 'search', element: h('div.view', {}, searchSummary, searchTree.element) };
async function search() {
  const e = text();
  const s = e && e.view.state.selection.main;
  const v = await formDialog({ title: '検索', ok: '検索(S)', header: { title: 'ファイル検索', message: 'ワークスペースのファイルの中を検索します' }, fields: [{ name: 'q', label: '含まれるテキスト(C):', value: s && !s.empty ? e.view.state.sliceDoc(s.from, s.to).split('\n')[0] : '' }, { name: 'files', label: 'ファイル名パターン:', value: '*' }, { name: 'match', label: '大/小文字を区別(I)', type: 'checkbox' }, { name: 'regex', label: '正規表現(X)', type: 'checkbox' }],
    check: (x) => { if (!x.q) return '検索する文字を入力してください'; if (x.regex) try { RegExp(x.q); } catch { return '正規表現が正しくありません'; } return null; } });
  if (!v) return;
  const re = new RegExp(v.regex ? v.q : v.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), v.match ? 'g' : 'gi');
  const names = v.files.split(',').map((p) => new RegExp('^' + p.trim().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i'));
  let count = 0;
  const nodes = [];
  for (const [k, d] of workspace.files) {
    if (typeof d !== 'string' || k.endsWith('/') || /\/\./.test(k) || !names.some((n) => n.test(baseName(k)))) continue;
    const hits = [];
    d.split('\n').forEach((l, i) => { for (const m of l.matchAll(re)) { if (!m[0]) break; hits.push({ id: `${k}:${i}:${m.index}`, icon: 'frame', label: `${i + 1}: ${l.trim().slice(0, 200)}`, file: k, line: i + 1, column: m.index, length: m[0].length }); } });
    count += hits.length;
    if (hits.length) { nodes.push({ id: k, icon: 'file', label: baseName(k), extra: `${parentOf(k)}（${hits.length} 件の一致）`, children: hits }); searchTree.expanded.add(k); }
  }
  searchSummary.textContent = `'${v.q}' - ワークスペースで ${count} 件の一致`;
  searchTree.set(nodes);
  workbench.show('search');
}

// ------------------------------------------------------------------ 設定・説明

async function preferences(page = 'appearance') {
  const draft = Object.fromEntries(['theme', 'fontSize', 'autoBuild', 'autoActivate', 'formatOnSave', 'organizeOnSave', 'autoStartMySQL'].map((k) => [k, prefs.get(k)]));
  const check = (name, label) => h('label.check', {}, h('input', { type: 'checkbox', checked: draft[name], onchange: (e) => { draft[name] = e.target.checked; } }), ' ', label);
  const PAGES = {
    appearance: ['一般', '外観', () => [h('label', { for: 'p-theme' }, 'テーマ(T):'), h('select', { id: 'p-theme', onchange: (e) => { draft.theme = e.target.value; } }, [['light', 'ライト'], ['dark', 'ダーク']].map(([v, l]) => h('option', { value: v, selected: draft.theme === v }, l)))]],
    fonts: ['一般', '外観 → 色とフォント', () => [h('label', { for: 'p-font' }, 'テキスト・フォントのサイズ:'), h('input', { id: 'p-font', type: 'number', min: 8, max: 40, value: String(draft.fontSize), oninput: (e) => { draft.fontSize = Math.max(8, Math.min(40, Number(e.target.value) || 14)); sample.style.fontSize = draft.fontSize + 'px'; } }), sample]],
    workspace: ['一般', 'ワークスペース → ビルド', () => [check('autoBuild', '自動的にビルド(B)')]],
    assist: ['Java', 'エディター → コンテンツ・アシスト', () => [check('autoActivate', '自動アクティブ化を使用可能にする（打っている間に候補を出す）'), h('p.note', {}, '外しても、Ctrl+Space で候補を出せます。次に開くエディタから変わります。')]],
    save: ['Java', 'エディター → 保存アクション', () => [check('formatOnSave', 'ソース・コードのフォーマット(F)'), check('organizeOnSave', 'インポートの編成(O)')]],
    jre: ['Java', 'インストール済みの JRE', () => [h('p.note', {}, 'JavaSE-17 の文法と API に、ブラウザーの中の Java 21（CheerpJ）で対応しています。変更はできません。')]],
    server: ['サーバー', 'ランタイム環境', () => [h('p.note', {}, 'Apache Tomcat v11.0（Servlet 6.1 / Pages 4.0 / EL 6.0）、ポート 8080。MySQL Connector/J 9.7.0 が lib に入っています。')]],
    mysql: ['データ管理', 'MySQL', () => [check('autoStartMySQL', 'ページを開いたときに MySQL を自動で始める'), h('p.note', {}, 'MySQL 9.7（ポート 3306、強力なパスワード暗号化）。うまく動かなくなったら、下のボタンでインストール直後の状態に戻せます。'), h('button', { type: 'button', onclick: () => { nav.closest('dialog').closeWith(null); resetMySQL(); } }, 'MySQL の再インストール…')]],
  };
  const sample = h('pre.font-sample', { style: { fontSize: draft.fontSize + 'px' } }, 'System.out.println("こんにちは");');
  const body = h('div.pref-body');
  const nav = h('div.pref-nav', { role: 'listbox' });
  const showPage = (k) => {
    body.replaceChildren(h('h3', {}, PAGES[k][1]), h('div.fields.one', {}, PAGES[k][2]()));
    for (const b of nav.querySelectorAll('button')) b.setAttribute('aria-selected', String(b.dataset.page === k));
  };
  let group = '';
  for (const [k, [g, label]] of Object.entries(PAGES)) {
    if (g !== group) nav.append(h('b', {}, (group = g)));
    nav.append(h('button', { type: 'button', role: 'option', 'data-page': k, onclick: () => showPage(k) }, label));
  }
  showPage(page);
  const apply = () => { for (const [k, v] of Object.entries(draft)) if (prefs.get(k) !== v) prefs.set(k, v); };
  await dialog({ title: '設定', width: 760, className: 'prefs', content: h('div.pref', {}, nav, body), buttons: [{ label: '適用して閉じる', primary: true, value: () => { apply(); return true; } }, { label: '適用(A)', value: () => { apply(); return undefined; } }, { label: 'キャンセル', value: null }] });
}

function applyLook() {
  document.documentElement.dataset.theme = prefs.get('theme');
  document.documentElement.style.setProperty('--font', prefs.get('fontSize') + 'px');
  for (const e of textEditors()) e.restyle();
}
prefs.addEventListener('change', ({ name }) => { if (name === 'theme' || name === 'fontSize') applyLook(); });

const KEYS = [['Ctrl+S', '保存'], ['Ctrl+Space', 'コンテンツ・アシスト（sysout・main などのテンプレートも）'], ['Ctrl+1', 'クイック・フィックス'], ['Ctrl+Shift+O', 'インポートの編成'], ['Ctrl+Shift+F', 'フォーマット'], ['Ctrl+/', '行コメントの切り替え'], ['Ctrl+D', '行の削除'], ['Alt+↑ / ↓', '行の移動'], ['F3 / Ctrl+クリック', '宣言を開く'], ['Ctrl+L', '指定行へジャンプ'], ['Ctrl+F / Ctrl+H', '検索 / ファイル検索'], ['Ctrl+Shift+R', 'リソースを開く'],
  ['Ctrl+F11 / F11', '実行 / デバッグ'], ['Ctrl+Shift+B', 'ブレークポイントの切り替え'], ['F5 / F6 / F7 / F8', 'ステップイン / オーバー / リターン / 再開'], ['Ctrl+F2', '終了'], ['Ctrl+Enter', 'SQL の実行（SQL エディタ）'], ['Alt+Shift+R / F2', '名前変更'], ['Ctrl+M', 'エディタ・ビューの最大化'], ['Ctrl+\\ / Ctrl+Shift+\\', 'エディタを右 / 下に分割（タブを端へドラッグしても分割）'], ['Alt+N', '新規'], ['Alt+W', 'エディタを閉じる'], ['Alt+← / →', '前 / 次のエディタ']];
const showKeys = () => dialog({ title: 'キー・アシスト', width: 560, content: h('table.keys', {}, KEYS.map(([k, l]) => h('tr', {}, h('th', {}, k), h('td', {}, l)))), buttons: [{ label: '閉じる', value: true, primary: true }] });
const about = () => dialog({ title: 'この IDE について', width: 640, content: h('div.about', {}, h('p', {}, h('b', {}, 'ブラウザー Java IDE'), ' — インストールなしで、Java・サーブレット/JSP・JDBC・MySQL の学習に使える、Eclipse 風の開発環境です。Eclipse Foundation とは関係ありません。'),
  h('ul', {}, h('li', {}, 'Java: CheerpJ 5.0（Java 21）の上で、JDK の javac をそのまま使用。文法は Java 17 以降'), h('li', {}, 'テスト: JUnit 5.14.5'), h('li', {}, 'サーバー: Apache Tomcat 11.0.30'), h('li', {}, 'データベース: MySQL 9.7.4 Community を WebAssembly にしたもの（benmerckx/mysql-wasm を改変）'), h('li', {}, 'JDBC ドライバー: MySQL Connector/J 9.7.0'), h('li', {}, 'エディタ: CodeMirror 6')),
  h('p', {}, 'プログラムもデータベースも、このブラウザーの中だけで動きます。ファイルはどこにも送信しません。'), h('p', {}, 'ファイルとデータベースは、このブラウザーのサイトデータに保存されます。ブラウザーのデータを消すと失われるので、大事なものは「ファイル → エクスポート」で zip に書き出してください。'),
  h('p', {}, h('a', { href: 'https://github.com/kouyaokamoto/useclaude/tree/main/toys/java-ide', target: '_blank', rel: 'noreferrer' }, 'ソースコードとライセンス'))), buttons: [{ label: '閉じる', value: true, primary: true }] });

function welcome() {
  const card = (ic, title, body, action) => h('button.card', { onclick: action }, icon(ic, 'big'), h('b', {}, title), h('span', {}, body));
  const element = h('div.welcome', {}, h('div.welcome-in', {}, h('h1', {}, 'ようこそ'), h('p', {}, 'Java・Tomcat・MySQL がすべてこのタブの中で動きます。インストールは要りません。'),
    h('div.cards', {}, card('import', 'プロジェクトを取り込む', '配られた zip やフォルダーを、そのまま開きます', () => wizards.openProjects()), card('project', 'Java プロジェクトを作る', '空のプロジェクトから始めます', () => wizards.newProject(false)),
      card('java', 'Java を動かしてみる', 'Hello.java を開いて、上の ▶ を押すと実行できます', () => sample('HelloJava', 'src/intro/Hello.java')), card('debug', 'デバッガを使ってみる', 'Average.java の中の手順どおりに、バグを探します', () => sample('HelloJava', 'src/debug/Average.java')),
      card('junit', 'テストを書いてみる', 'PriceTest.java を ▶ で実行し、失敗を直してバーを緑にします', () => sample('JUnitSample', 'test/shop/PriceTest.java')), card('database', 'データベースを使ってみる', 'setup.sql を実行してから、main/Main.java を動かします', () => sample('JdbcSample', 'sql/setup.sql')), card('webproject', 'Web アプリを動かしてみる', 'サーブレットを開いて ▶ を押すと、Tomcat が始まります', () => sample('WebSample', 'src/main/java/servlet/HelloServlet.java')), card('webproject', 'React + Spring Boot で作る', '画面・API・データベースがつながったアプリから始めます', newReact)),
    h('p.note', {}, 'ファイルとデータベースは、このブラウザーの中だけに保存されます。ブラウザーのデータを消すと失われるので、大事なものは「ファイル → エクスポート」で書き出してください。')));
  workbench.open({ id: 'welcome', title: 'ようこそ', icon: 'welcome', element, dirty: false });
}
async function newReact() {
  const file = await wizards.newReactProject();
  if (!file) return;
  reveal(file);
  openFile(file);
  toast('▶ を押すと、Tomcat に配備してブラウザーに表示します');
}
async function sample(project, file) {
  if (!workspace.exists(project)) await workspace.apply(sampleFiles(project));
  reveal(`${project}/${file}`);
  openFile(`${project}/${file}`);
}

async function clean() {
  await saveAll();
  if (!workspace.projects().length) return;
  const v = await dialog({ title: 'クリーン', header: { title: 'クリーン', message: 'すべてのビルドの問題を破棄し、ゼロから再ビルドします' }, content: h('p', {}, `すべてのプロジェクト（${workspace.projects().join('、')}）をクリーンしてビルドし直します。`), buttons: [{ label: 'クリーン(L)', primary: true, value: true }, { label: 'キャンセル', value: null }] });
  if (!v) return;
  for (const p of workspace.projects()) { builder.forget(p); await builder.build(p); }
  toast('ビルドが終わりました');
}

const fullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());

// ------------------------------------------------------------------ コマンド（メニュー・ツールバー・キーで共通）

const has = () => Boolean(target());
const split = (side) => { if (!workbench.splitEditor(side)) toast('分割するには、ファイルをもう 1 つ開いてください'); };
const C = {
  newJavaProject: ['Java プロジェクト', 'project', '', () => wizards.newProject(false)], newWebProject: ['動的 Web プロジェクト', 'webproject', '', () => wizards.newProject(true)], newReactProject: ['React + Spring Boot プロジェクト', 'webproject', '', newReact],
  newPackage: ['パッケージ', 'package', '', () => wizards.newPackage(target())], newClass: ['クラス', 'class', '', () => wizards.newType(target(), 'class')], newInterface: ['インターフェース', 'interface', '', () => wizards.newType(target(), 'interface')], newEnum: ['列挙型', 'enum', '', () => wizards.newType(target(), 'enum')], newRecord: ['レコード', 'record', '', () => wizards.newType(target(), 'record')], newAnnotation: ['注釈', 'annotation', '', () => wizards.newType(target(), 'annotation')],
  newServlet: ['サーブレット', 'servlet', '', () => wizards.newServlet(target())], newJsp: ['JSP ファイル', 'jsp', '', () => wizards.newFile(target(), 'jsp')], newHtml: ['HTML ファイル', 'html', '', () => wizards.newFile(target(), 'html')], newCss: ['CSS ファイル', 'css', '', () => wizards.newFile(target(), 'css')], newWebXml: ['web.xml（デプロイメント記述子）', 'xml', '', () => wizards.newFile(target(), 'xml')], newSql: ['SQL ファイル', 'sql', '', () => wizards.newFile(target(), 'sql')], newFolder: ['フォルダー', 'folder', '', () => wizards.newFolder(target())], newFile: ['ファイル', 'file', '', () => wizards.newFile(target())], samples: ['サンプル・プロジェクト…', 'project', '', () => wizards.addSamples()],
  openProjects: ['ファイル・システムからプロジェクトを開く…', 'import', '', () => wizards.openProjects()], importProjects: ['インポート(I)…', 'import', '', () => wizards.openProjects()], exportProjects: ['エクスポート(O)…', 'export', '', () => wizards.exportProjects(target()?.split('/')[0])],
  save: ['保存(S)', 'save', 'Ctrl+S', () => save(text()), () => Boolean(editor()?.dirty)], saveAll: ['すべて保存(E)', 'saveAll', 'Ctrl+Shift+S', saveAll, () => textEditors().some((e) => e.dirty)], close: ['エディタを閉じる(C)', '', 'Alt+W', () => editor() && workbench.requestClose(editor()), () => Boolean(editor())], closeAll: ['すべてのエディタを閉じる(L)', '', '', async () => { for (const e of [...workbench.editors]) if (await workbench.requestClose(e) === false) break; }, () => workbench.editors.length > 0],
  rename: ['名前変更(N)…', '', 'F2', () => wizards.rename(target()), has], delete: ['削除(D)', 'delete', 'Delete', () => wizards.remove(target()), has], properties: ['プロパティー(R)', '', 'Alt+Enter', properties, has],
  undo: ['元に戻す(U)', '', 'Ctrl+Z', () => view(text()) && CM.undo(text().view), () => Boolean(text())], redo: ['やり直し(R)', '', 'Ctrl+Y', () => view(text()) && CM.redo(text().view), () => Boolean(text())], find: ['検索/置換(F)…', 'search', 'Ctrl+F', () => { text()?.focus(); CM.openSearchPanel(text().view); }, () => Boolean(text())], selectAll: ['すべて選択(A)', '', 'Ctrl+A', () => { text().focus(); CM.selectAll(text().view); }, () => Boolean(text())],
  assist: ['コンテンツ・アシスト(S)', '', 'Ctrl+Space', () => { text().focus(); CM.startCompletion(text().view); }, () => Boolean(text())], quickFix: ['クイック・フィックス(Q)', '', 'Ctrl+1', () => isJava() && quickFix(text(), builder.of(text().path)), isJava], organizeImports: ['インポートの編成(G)', 'imports', 'Ctrl+Shift+O', async () => { if (isJava()) { await organizeImports(text()); text()?.focus(); } }, isJava], format: ['フォーマット(F)', '', 'Ctrl+Shift+F', () => { if (text()) format(text()); }, () => Boolean(text())], comment: ['コメントの切り替え(C)', '', 'Ctrl+/', () => CM.toggleComment(text().view), () => Boolean(text())],
  openDeclaration: ['宣言を開く(O)', '', 'F3', () => text() && openDeclaration(text()), isJava], goToLine: ['指定行へジャンプ(L)…', '', 'Ctrl+L', goToLine, () => Boolean(text())], openResource: ['リソースを開く…', '', 'Ctrl+Shift+R', openResource], back: ['戻る(B)', 'back', 'Alt+←', () => workbench.go(-1)], forward: ['進む(F)', 'forward', 'Alt+→', () => workbench.go(1)], search: ['ファイル(F)…', 'search', 'Ctrl+H', search],
  clean: ['クリーン(N)…', 'clean', '', clean, () => workspace.projects().length > 0], build: ['すべてビルド(A)', '', 'Ctrl+B', async () => { await saveAll(); builder.all(); }],
  run: ['実行(R)', 'run', 'Ctrl+F11', () => run(false)], debug: ['デバッグ(D)', 'debug', 'F11', () => run(true)], runJava: ['Java アプリケーション', 'run', 'Alt+Shift+X, J', () => launch(target(), false), has], debugJava: ['Java アプリケーション', 'debug', 'Alt+Shift+D, J', () => launch(target(), true), has], runServer: ['サーバーで実行', 'serverRun', 'Alt+Shift+X, R', () => runOnServer(target(), false), has], debugServer: ['サーバーでデバッグ', 'debug', '', () => runOnServer(target(), true), has], runConfig: ['実行構成(N)…', '', '', () => runConfiguration(target())], runSql: ['SQL の実行', 'run', 'Ctrl+Enter', runSql, () => Boolean(text()?.path.endsWith('.sql'))],
  runTest: ['JUnit テスト', 'junit', 'Alt+Shift+X, T', () => launchTests(target(), false), has], debugTest: ['JUnit テスト', 'junit', 'Alt+Shift+D, T', () => launchTests(target(), true), has],
  newTest: ['JUnit テスト・ケース', 'junit', '', () => wizards.newTest(target())],
  addJUnit: ['JUnit 5 を追加', 'junit', '', async () => { await addJUnit(target().split('/')[0]); toast('JUnit 5 をビルド・パスに追加しました'); }, () => has() && !workspace.project(target().split('/')[0]).junit],
  splitRight: ['右に分割(R)', 'splitRight', 'Ctrl+\\', () => split('right'), () => Boolean(editor())], splitDown: ['下に分割(D)', 'splitDown', 'Ctrl+Shift+\\', () => split('bottom'), () => Boolean(editor())],
  nextGroup: ['次のグループへ移動(N)', '', '', () => workbench.moveToNextGroup(), () => workbench.groupCount > 1], joinEditors: ['分割をやめる(J)', '', '', () => workbench.joinEditors(), () => workbench.groupCount > 1],
  screenshot: ['ブラウザーのスクリーンショット(H)', 'camera', '', () => editor().shoot(false), () => editor() instanceof Browser],
  stop: ['終了(T)', 'stop', 'Ctrl+F2', stopLatest, () => running.size > 0], resume: ['再開(M)', 'resume', 'F8', () => resume('r'), () => Boolean(launchState.suspended)], into: ['ステップイン(I)', 'into', 'F5', () => resume('i'), () => Boolean(launchState.suspended)], over: ['ステップオーバー(O)', 'over', 'F6', () => resume('o'), () => Boolean(launchState.suspended)], out: ['ステップリターン(U)', 'out', 'F7', () => resume('u'), () => Boolean(launchState.suspended)],
  clearCoverage: ['カバレッジの色を消す(V)', '', '', () => coverage.clear(), () => Boolean(coverage.last)],
  breakpoint: ['ブレークポイントの切り替え(K)', 'breakpoint', 'Ctrl+Shift+B', () => { const e = text(); e.toggleBreakpoint(e.view.state.doc.lineAt(e.view.state.selection.main.head).from); }, isJava],
  mysqlTerminal: ['mysql コマンドライン', 'terminal', '', openMySQLTerminal], startMySQL: ['MySQL の開始', 'run', '', startMySQL, () => mysql.state !== 'running' && mysql.state !== 'starting'], resetMySQL: ['MySQL の再インストール…', '', '', resetMySQL], browser: ['Web ブラウザー', 'web', '', () => openBrowser()],
  preferences: ['設定(P)…', 'settings', '', () => preferences()], resetPerspective: ['パースペクティブのリセット(R)…', '', '', async () => { if (await confirmBox('パースペクティブのリセット', `現在の ${PERSPECTIVES[workbench.perspective].label} パースペクティブをデフォルトにリセットしますか？`, 'はい')) workbench.resetPerspective(); }], maximize: ['エディタの最大化', 'max', 'Ctrl+M', () => workbench.toggleMaximizeEditor()], fullscreen: ['全画面表示', '', '', fullscreen],
  claude: ['Claude Code 連携(L)…', 'claude', '', openClaude],
  welcome: ['ようこそ(W)', 'welcome', '', welcome], keys: ['キー・アシスト(K)', '', 'Ctrl+Shift+L', showKeys], about: ['この IDE について(A)', 'info', '', about], home: ['おもちゃの一覧へ', '', '', () => { location.href = '../../'; }],
};
const item = (name, label) => { const [l, ic, key, f, on] = C[name]; return { label: label ?? l, icon: ic, key: key.includes(',') ? '' : key, run: safe(f), enabled: on ? Boolean(on()) : true }; };
hooks.commands = Object.fromEntries(Object.entries(C).map(([k, v]) => [k, safe(v[3])]));
hooks.commands.ctrlEnter = () => { if (text()?.path.endsWith('.sql')) runSql(); };

function properties() {
  const t = target();
  const p = workspace.project(t.split('/')[0]);
  const rows = [['パス:', '/' + t], ['ロケーション:', 'C:\\workspace\\' + t.replace(/\//g, '\\')], workspace.isFile(t) && ['サイズ:', `${new Blob([workspace.read(t)]).size.toLocaleString()} バイト`], ['テキスト・ファイル・エンコード:', 'UTF-8'], ['ソース・フォルダー:', p.sources.join('、') || '（なし）'], p.web && ['コンテキスト・ルート:', p.context], ['ライブラリー:', [...p.libs.map(baseName), 'mysql-connector-j-9.7.0.jar'].join('、')]].filter(Boolean);
  return dialog({ title: `${baseName(t)} のプロパティー`, width: 560, content: h('table.keys', {}, rows.map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', {}, v)))), buttons: [{ label: 'OK', value: true, primary: true }] });
}

const newItems = () => [item('newJavaProject'), item('newWebProject'), item('newReactProject'), '-', item('newPackage'), item('newClass'), item('newInterface'), item('newEnum'), item('newRecord'), item('newAnnotation'), '-', item('newTest'), '-', item('newServlet'), item('newJsp'), item('newHtml'), item('newCss'), item('newWebXml'), item('newSql'), '-', item('newFolder'), item('newFile'), '-', item('samples')];
const runItems = () => [item('runServer'), item('runJava'), item('runTest'), '-', item('runConfig')];
const debugItems = () => [item('debugServer'), item('debugJava'), item('debugTest')];
const perspectiveItems = () => Object.entries(PERSPECTIVES).map(([k, p]) => ({ label: p.label, icon: p.icon, checked: workbench.perspective === k, run: () => workbench.setPerspective(k) }));
const viewItems = () => [...workbench.views.values()].map((v) => ({ label: v.title, icon: v.icon, run: () => workbench.show(v.id) }));
const MENUS = [
  ['ファイル(F)', () => [{ label: '新規(N)', key: 'Alt+N', items: newItems }, item('openProjects'), '-', item('close'), item('closeAll'), '-', item('save'), item('saveAll'), '-', item('rename'), '-', item('importProjects'), item('exportProjects'), item('claude'), '-', item('properties'), '-', item('home')]],
  ['編集(E)', () => [item('undo'), item('redo'), '-', item('delete', '削除(D)'), item('selectAll'), '-', item('find'), '-', item('assist'), item('quickFix')]],
  ['ソース(S)', () => [item('comment'), item('format'), '-', item('organizeImports')]],
  ['リファクタリング(T)', () => [item('rename')]],
  ['ナビゲート(N)', () => [item('openDeclaration'), item('openResource'), '-', item('goToLine'), item('back'), item('forward')]],
  ['検索(A)', () => [item('search')]],
  ['プロジェクト(P)', () => [item('build'), item('clean'), { label: '自動的にビルド(M)', checked: prefs.get('autoBuild'), run: () => { prefs.set('autoBuild', !prefs.get('autoBuild')); if (prefs.get('autoBuild')) builder.all(); } }, '-', item('properties')]],
  ['実行(R)', () => [item('run'), item('debug'), '-', { label: '実行(U)', icon: 'run', items: runItems }, { label: 'デバッグ(G)', icon: 'debug', items: debugItems }, item('runSql'), '-', item('breakpoint'), item('clearCoverage'), '-', item('resume'), item('into'), item('over'), item('out'), item('stop')]],
  ['データベース(B)', () => [item('mysqlTerminal'), { label: 'データベース・ビュー', icon: 'database', run: () => workbench.show('databases') }, item('newSql', '新規 SQL ファイル…'), '-', item('startMySQL'), item('resetMySQL')]],
  ['ウィンドウ(W)', () => [{ label: 'パースペクティブ(R)', icon: 'perspective', items: () => [...perspectiveItems(), '-', item('resetPerspective')] }, { label: 'ビューの表示(V)', items: viewItems }, { label: 'エディター(E)', icon: 'splitRight', items: () => [item('splitRight'), item('splitDown'), '-', item('nextGroup'), item('joinEditors')] }, '-', item('maximize'), item('fullscreen'), item('browser'), item('screenshot'), item('claude'), '-', item('preferences')]],
  ['ヘルプ(H)', () => [item('welcome'), item('keys'), '-', item('about')]],
];

hooks.menu = (ed) => {
  const s = ed.view.state.selection.main;
  const j = ed.path.endsWith('.java');
  const copy = (cut) => { navigator.clipboard?.writeText(ed.view.state.sliceDoc(s.from, s.to)); if (cut) ed.view.dispatch(ed.view.state.replaceSelection('')); };
  return [item('undo'), item('save'), '-', j && item('openDeclaration'), j && item('quickFix'), j && '-', { label: '切り取り(T)', key: 'Ctrl+X', enabled: !s.empty, run: () => copy(true) }, { label: 'コピー(C)', key: 'Ctrl+C', enabled: !s.empty, run: () => copy(false) }, { label: '貼り付け(P)', key: 'Ctrl+V', run: async () => { try { ed.view.dispatch(ed.view.state.replaceSelection(await navigator.clipboard.readText())); } catch { toast('ブラウザーが貼り付けを許可しませんでした。Ctrl+V を使ってください', 'warning'); } } }, '-',
    j && { label: 'ソース(S)', items: () => [item('comment'), item('format'), item('organizeImports')] }, j && { label: 'リファクタリング(T)', items: () => [item('rename')] }, j && '-', ed.path.endsWith('.sql') ? item('runSql') : { label: '実行(R)', icon: 'run', items: runItems }, !ed.path.endsWith('.sql') && { label: 'デバッグ(D)', icon: 'debug', items: debugItems }].filter(Boolean);
};
hooks.explorerMenu = (path) => (path ? [{ label: '新規(W)', items: newItems }, '-', workspace.isFile(path) && { label: '開く(O)', key: 'Enter', run: () => openFile(path) }, { label: 'コピー(C)（パス）', run: () => navigator.clipboard?.writeText('/' + path) }, item('delete'), '-', { label: 'リファクタリング(T)', items: () => [item('rename')] }, item('rename'), '-', item('importProjects'), item('exportProjects'), '-', { label: 'ビルド・パス(B)', items: () => [item('addJUnit')] }, '-', { label: '実行(R)', icon: 'run', items: runItems }, { label: 'デバッグ(D)', icon: 'debug', items: debugItems }, '-', item('properties')].filter(Boolean)
  : [{ label: '新規(W)', items: newItems }, '-', item('importProjects'), item('exportProjects')]);

// ------------------------------------------------------------------ メニューバー・ツールバー・ステータスバー

const menubar = document.querySelector('.menubar');
let openMenu = null;
for (const [label, items] of MENUS) {
  const b = h('button', { 'aria-haspopup': 'menu' }, label);
  const open = () => { const r = b.getBoundingClientRect(); showMenu(items(), r.left, r.bottom); for (const x of menubar.children) x.classList.toggle('open', x === b); openMenu = b; };
  b.addEventListener('pointerdown', (e) => { e.preventDefault(); if (b.classList.contains('open')) closeMenus(); else open(); });
  b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') { e.preventDefault(); open(); } });
  b.addEventListener('pointerenter', () => { if (menubar.querySelector('.open') && openMenu !== b) open(); });
  menubar.append(b);
}
menubar.append(h('span.spacer'), h('a.home', { href: '../../' }, '← 一覧'));

const toolbar = document.querySelector('.toolbar');
const buttons = new Map();
const button = (name) => {
  const [l, ic, key, f] = C[name];
  const b = h('button.tool', { title: l.replace(/\([A-Z]\)|…/g, '') + (key ? ` (${key})` : ''), 'data-command': name }, icon(ic));
  // 押したときにエクスプローラーやエディタの選択（操作の対象）を失わないようにする
  b.addEventListener('pointerdown', (e) => e.preventDefault());
  b.addEventListener('click', safe(f));
  buttons.set(name, b);
  return b;
};
const more = (title, items) => {
  const b = h('button.tool.more', { title }, icon('menu', 'small'));
  b.addEventListener('pointerdown', (e) => e.preventDefault());
  b.addEventListener('click', () => { const r = b.getBoundingClientRect(); showMenu(items(), r.left - 24, r.bottom); });
  return b;
};
const newButton = h('button.tool', { title: '新規 (Alt+N)' }, icon('new'), icon('menu', 'small'));
newButton.addEventListener('pointerdown', (e) => e.preventDefault());
newButton.addEventListener('click', () => { const r = newButton.getBoundingClientRect(); showMenu(newItems(), r.left, r.bottom); });
const sep = () => h('span.sep');
const perspectives = h('div.perspectives');
const claudeButton = button('claude');
claudeButton.classList.add('text', 'claude-button');
claudeButton.append('Claude');
toolbar.append(newButton, button('save'), button('saveAll'), sep(), button('resume'), button('stop'), button('into'), button('over'), button('out'), sep(), button('debug'), more('デバッグ', debugItems), button('run'), more('実行', runItems), sep(), button('newPackage'), button('newClass'), button('newServlet'), sep(), button('search'), button('mysqlTerminal'), button('browser'), sep(), button('back'), button('forward'), h('span.spacer'), perspectives, sep(), claudeButton);

const status = { cursor: h('span.cursor'), java: h('button.chip'), mysql: h('button.chip'), item: h('span.item') };
document.querySelector('.statusbar').append(status.item, h('span.spacer'), status.cursor, status.java, status.mysql);
status.java.addEventListener('click', () => { if (java.state === 'error') alertBox('Java', 'Java を準備できませんでした。ページを読み込み直してください。', 'error', java.message); });
status.mysql.addEventListener('click', () => { workbench.show('databases'); if (mysql.state === 'stopped' || mysql.state === 'error') startMySQL(); });

let queued = false;
function refresh() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    for (const [name, b] of buttons) b.disabled = C[name][4] ? !C[name][4]() : false;
    perspectives.replaceChildren(...Object.entries(PERSPECTIVES).map(([k, p]) => h('button', { 'aria-pressed': String(workbench.perspective === k), title: `${p.label} パースペクティブ`, onclick: () => workbench.setPerspective(k) }, icon(p.icon), h('span', {}, p.label))));
    const j = { idle: '準備中', loading: java.message, ready: '準備完了', error: 'エラー' }[java.state];
    status.java.replaceChildren(icon(java.state === 'error' ? 'error' : 'java'), `Java: ${j}`);
    status.java.classList.toggle('busy', java.state === 'loading' || java.state === 'idle');
    const m = { stopped: '停止', starting: mysql.message || '起動中…', running: '実行中 (3306)', stopping: '停止中…', error: 'エラー' }[mysql.state];
    status.mysql.replaceChildren(icon(mysql.state === 'running' ? 'database' : 'databaseOff'), `MySQL: ${m}`);
    status.mysql.title = mysql.message;
    status.mysql.classList.toggle('busy', mysql.state === 'starting');
    claudeButton.dataset.badge = claudeBadge();
    claudeButton.title = { '': 'PC の Claude Code と連携する', linked: `「${folder.name}」と連携中`, changed: `「${folder.name}」と連携中: ${folder.changes.size} 個のファイルに変更が届いています`, attention: 'Claude Code 連携: 確認が必要です' }[claudeBadge()];
    status.item.textContent = editor()?.path ?? selectedPath() ?? '';
    if (!text()) status.cursor.textContent = '';
    document.title = (editor() ? `${editor().title} - ` : '') + 'ブラウザー Java IDE';
  });
}
hooks.refresh = refresh;
hooks.cursor = (ed) => {
  const { head } = ed.view.state.selection.main;
  const l = ed.view.state.doc.lineAt(head);
  status.cursor.textContent = `書き込み可能　　スマート挿入　　${l.number} : ${head - l.from + 1}`;
};
for (const e of [java, mysql, builder]) e.addEventListener('change', refresh);
workbench.addEventListener('editor', refresh);
workbench.addEventListener('perspective', refresh);

// SQL エディタには、実行ボタンの付いた帯を出す
workbench.addEventListener('editor', () => {
  const sql = text()?.path.endsWith('.sql');
  workbench.editorTools.replaceChildren(...(sql ? [button2('runSql', '実行')] : []));
});
const button2 = (name, label) => h('button.tool.text', { title: `${C[name][0]} (${C[name][2]})`, onclick: safe(C[name][3]) }, icon(C[name][1]), label);

// ------------------------------------------------------------------ キーボード

const keyName = (e) => [e.ctrlKey || e.metaKey ? 'Ctrl' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : '', { ArrowLeft: '←', ArrowRight: '→' }[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key)].filter(Boolean).join('+');
const GLOBAL = { 'Ctrl+S': 'save', 'Ctrl+Shift+S': 'saveAll', 'Ctrl+F11': 'run', F11: 'debug', 'Ctrl+F2': 'stop', 'Ctrl+H': 'search', 'Ctrl+Shift+R': 'openResource', 'Ctrl+B': 'build', 'Ctrl+Shift+L': 'keys', 'Alt+W': 'close', 'Alt+←': 'back', 'Alt+→': 'forward', 'Alt+Enter': 'properties', 'Ctrl+M': 'maximize', 'Ctrl+\\': 'splitRight', 'Ctrl+Shift+\\': 'splitDown', 'Ctrl+Shift+|': 'splitDown', 'Ctrl+Shift+_': 'splitDown' };
const STEPS = { F5: 'into', F6: 'over', F7: 'out', F8: 'resume' };
let chord = null;
window.addEventListener('keydown', (e) => {
  if (e.isComposing || document.querySelector('dialog[open]')) return;
  const k = keyName(e);
  if (chord) {
    const c = chord + k.replace(/^(Alt\+)?(Shift\+)?/, '');
    if (!['Alt', 'Shift', 'Control'].includes(e.key)) chord = null;
    const name = { 'X:J': 'runJava', 'D:J': 'debugJava', 'X:R': 'runServer', 'D:R': 'debugServer', 'X:T': 'runTest', 'D:T': 'debugTest' }[c];
    if (name) { e.preventDefault(); e.stopPropagation(); hooks.commands[name](); return; }
  }
  if (k === 'Alt+Shift+X' || k === 'Alt+Shift+D') { chord = k.slice(-1) + ':'; e.preventDefault(); return; }
  if (STEPS[k]) {
    // 中断していないときの F5 は、ブラウザーの再読み込み（実行中のものが失われる）にしない
    if (launchState.suspended || k !== 'F5' || running.size) { e.preventDefault(); if (launchState.suspended) hooks.commands[STEPS[k]](); }
    return;
  }
  if (k === 'Alt+N') { e.preventDefault(); newButton.click(); return; }
  const inTree = document.activeElement?.closest?.('[data-view=explorer] .tree');
  if (inTree && (k === 'Delete' || k === 'F2')) { e.preventDefault(); hooks.commands[k === 'F2' ? 'rename' : 'delete'](); return; }
  if (k === 'Alt+Shift+R') { e.preventDefault(); hooks.commands.rename(); return; }
  if (GLOBAL[k]) { e.preventDefault(); e.stopPropagation(); hooks.commands[GLOBAL[k]](); }
}, true);

window.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
window.addEventListener('drop', async (e) => {
  if (e.defaultPrevented || !e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  const list = await wizards.droppedFiles(e.dataTransfer);
  if (list.length) await wizards.importFiles(list);
});

// ------------------------------------------------------------------ 起動

async function boot() {
  // MySQL には cross-origin isolation が要る。GitHub Pages はヘッダーを付けられないので Service Worker が付け、最初の一度だけ読み込み直す
  if ('serviceWorker' in navigator) {
    const sw = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
    await navigator.serviceWorker.ready;
    // ページだけが新しくなると Tomcat の URL が通じないので、Service Worker も入れ替わるのを待つ。オフラインなら今のまま
    await Promise.race([new Promise((r) => { setTimeout(r, 5000); }), sw.update().then(() => {
      const next = sw.installing ?? sw.waiting;
      return next && new Promise((r) => { next.addEventListener('statechange', () => { if (next.state === 'activated' || next.state === 'redundant') r(); }); if (next.state === 'activated') r(); });
    }).catch(() => {})]);
    if ((!crossOriginIsolated || !navigator.serviceWorker.controller) && !sessionStorage.getItem('java-ide-reloaded')) {
      sessionStorage.setItem('java-ide-reloaded', '1');
      location.reload();
      return;
    }
    if (crossOriginIsolated && navigator.serviceWorker.controller) sessionStorage.removeItem('java-ide-reloaded');
  }
  web.listen();
  applyLook();
  await workspace.open();
  navigator.storage?.persist?.();
  if (!prefs.get('welcomed') && !workspace.files.size) for (const name of Object.keys(SAMPLES)) await workspace.apply(sampleFiles(name));
  for (const v of [explorerView, outlineView, problemsView, consoleView, serversView, terminalView, databasesView, sqlResultView, debugView, variablesView, breakpointsView, searchView, junitView]) workbench.register(v);
  workbench.mount(document.querySelector('.workbench'));
  initExplorer();
  initServers();
  const active = prefs.get('active');
  const arrangement = prefs.get('editorSplit');
  for (const p of [...prefs.get('open')]) if (workspace.isFile(p)) openFile(p);
  if (arrangement) workbench.arrange(arrangement);
  if (active && workspace.isFile(active)) openFile(active);
  prefs.set('welcomed', true);
  if (!workbench.editors.length) welcome();
  await initClaude().catch((e) => console.warn('フォルダーとの連携を再開できませんでした', e));
  refresh();
  document.body.classList.add('ready');
  if (crossOriginIsolated && prefs.get('dbPassword') === null && prefs.get('autoStartMySQL')) askSetup();
  if (!crossOriginIsolated) toast('この画面では MySQL を使えません（Service Worker が動いていません）。通常のウィンドウで開いてください', 'warning');
  // Java と MySQL を続けて準備する。重いほうの MySQL は Java のあと
  try {
    await java.start();
    if (prefs.get('autoBuild')) builder.all();
  } catch (e) {
    toast('Java を準備できませんでした: ' + String(e.message ?? e).split('\n')[0], 'error');
  }
  if (prefs.get('autoStartMySQL') && crossOriginIsolated) await startMySQL();
}
window.ide = { folder, java, mysql, workspace, workbench, builder, prefs, web, openFile, commands: hooks.commands };
boot().catch((e) => { console.error(e); alertBox('起動エラー', 'IDE を起動できませんでした。', 'error', String(e?.stack ?? e)); });
