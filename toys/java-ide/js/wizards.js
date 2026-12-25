// 「新規」「インポート」「エクスポート」「リファクタリング → 名前変更」などのダイアログ
import { h, formDialog, dialog, alertBox, confirmBox, download, pickFiles, toast } from './ui.js';
import { workspace, baseName, parentOf, filesToProjects, isTextPath, decodeText, toBytes } from './workspace.js';
import { readZip, writeZip } from './zip.js';
import { projectFiles, sampleFiles, SAMPLES } from './samples.js';
import { reactFiles } from './template.js';
import { openFile, hooks } from './editor.js';
import { packageOf, blank } from './assist.js';
import { workbench } from './workbench.js';
import { prefs } from './prefs.js';
import { folder } from './folder.js';
import { addJUnit, addTestSource, isTest } from './junit.js';

const NAME = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;
const RESERVED = new Set('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null'.split(' '));
const badPackage = (p) => (p && p.split('.').some((x) => !NAME.test(x) || RESERVED.has(x)) ? `パッケージ名が無効です。'${p}' は有効な Java 識別子ではありません` : null);
const badFile = (n) => (!n ? '名前を入力してください' : /[\\:*?"<>|]/.test(n) || /(^|\/)\.{1,2}(\/|$)|^\/|\/$|\/\//.test(n) ? `'${n}' は無効な名前です` : null);

const sourceFolders = () => workspace.projects().flatMap((p) => workspace.project(p).sources);
/** 選択しているものから、ソースフォルダーとパッケージの初期値を決める */
function place(path) {
  const project = path?.split('/')[0] ?? workspace.projects()[0];
  const source = (path && workspace.sourceOf(path)) ?? workspace.project(project ?? '')?.sources[0] ?? sourceFolders()[0];
  let pkg = '';
  if (path && source && path.startsWith(source + '/')) pkg = (workspace.isFile(path) ? parentOf(path) : path).slice(source.length + 1).replace(/\//g, '.');
  return { source, pkg };
}

export async function newProject(web = false) {
  const v = await formDialog({
    title: web ? '新規動的 Web プロジェクト' : '新規 Java プロジェクト', header: { title: web ? '動的 Web プロジェクト' : 'Java プロジェクトの作成', message: web ? 'スタンドアロン動的 Web プロジェクトを作成します。' : 'ワークスペースに Java プロジェクトを作成します。' },
    fields: [{ name: 'name', label: 'プロジェクト名(P):' }, web && { name: 'context', label: 'コンテキスト・ルート:', hint: '（プロジェクト名と同じ）' }, { name: 'jre', label: web ? 'ターゲット・ランタイム:' : '実行環境 JRE(V):', type: 'select', options: [web ? 'Apache Tomcat v11.0' : 'JavaSE-17'], disabled: true }].filter(Boolean),
    check: (x) => badFile(x.name) ?? (x.name.includes('/') ? 'プロジェクト名に / は使えません' : workspace.exists(x.name) ? 'その名前のプロジェクトは既に存在します。' : null),
  });
  if (!v) return;
  await workspace.apply(projectFiles(v.name, { web, context: v.context || v.name }));
  hooks.reveal?.(v.name);
}

/** React + Spring Boot のひな形。作ったら、画面の App.jsx のパスを返す */
export async function newReactProject() {
  const known = prefs.get('dbPassword');
  let name = 'TaskApp';
  for (let i = 2; workspace.exists(name); i++) name = `TaskApp${i}`;
  const v = await formDialog({
    title: '新規 React + Spring Boot プロジェクト', header: { title: 'React + Spring Boot プロジェクト', message: '画面（React）・API（Spring Boot）・データベース（MySQL）がつながった、小さなアプリを作成します。' },
    fields: [{ name: 'name', label: 'プロジェクト名(P):', value: name }, { name: 'database', label: 'データベース名(D):', value: name.toLowerCase() }, { name: 'password', label: 'root のパスワード(W):', type: 'password', value: known ?? '', autocomplete: 'off' }],
    extra: h('p.note', {}, 'データベースは、最初に動かしたときに作られます。パスワードは application.properties に書き込まれます。', h('br'), 'Spring Boot の jar は Maven Central の写し（Google）から取ります。送るのは部品の名前と版だけです。'),
    check: (x) => badFile(x.name) ?? (!/^[A-Za-z][\w-]*$/.test(x.name) ? 'プロジェクト名は、英字で始まる英数字と - _ で入力してください（URL になります）。' : workspace.exists(x.name) ? 'その名前のプロジェクトは既に存在します。'
      : !/^[A-Za-z]\w{0,63}$/.test(x.database) ? 'データベース名は、英字で始まる英数字と _ で入力してください。' : null),
  });
  if (!v) return null;
  await workspace.apply(reactFiles(v.name, v));
  return `${v.name}/frontend/src/App.jsx`;
}

export async function newPackage(path) {
  const p = place(path);
  if (!p.source) { noSource(); return; }
  const v = await formDialog({ title: '新規 Java パッケージ', header: { title: 'Java パッケージ', message: '新規 Java パッケージを作成します。' }, fields: [{ name: 'source', label: 'ソース・フォルダー(D):', type: 'select', options: sourceFolders(), value: p.source }, { name: 'name', label: '名前(M):', value: p.pkg, autofocus: true }],
    check: (x) => (!x.name ? 'パッケージ名を入力してください。' : badPackage(x.name) ?? (workspace.exists(`${x.source}/${x.name.replace(/\./g, '/')}`) ? 'パッケージは既に存在します。' : null)) });
  if (!v) return;
  const dir = `${v.source}/${v.name.replace(/\./g, '/')}`;
  await workspace.write(dir + '/', '');
  hooks.reveal?.(dir);
}
const noSource = () => alertBox('新規', 'ソース・フォルダーのある Java プロジェクトがありません。先に「新規 → Java プロジェクト」で作成してください。', 'warning');

const KINDS = { class: ['Java クラス', 'クラス'], interface: ['Java インターフェース', 'インターフェース'], enum: ['列挙型', '列挙型'], record: ['レコード', 'レコード'], annotation: ['注釈', '注釈'] };
export async function newType(path, kind = 'class') {
  const p = place(path);
  if (!p.source) { noSource(); return; }
  const cls = kind === 'class';
  const v = await formDialog({
    title: `新規 ${KINDS[kind][0]}`, header: { title: KINDS[kind][0], message: `新規 ${KINDS[kind][0]}を作成します。` },
    fields: [{ name: 'source', label: 'ソース・フォルダー(D):', type: 'select', options: sourceFolders(), value: p.source }, { name: 'pkg', label: 'パッケージ(K):', value: p.pkg, hint: '（デフォルト）' }, { name: 'name', label: '名前(M):', autofocus: true },
      cls && { name: 'superclass', label: 'スーパークラス(S):', value: 'java.lang.Object' }, (cls || kind === 'enum' || kind === 'record') && { name: 'interfaces', label: 'インターフェース(I):', hint: '例: java.lang.Runnable, java.io.Serializable' },
      cls && { name: 'abstract', label: 'abstract(T)', type: 'checkbox' }, cls && { name: 'final', label: 'final(L)', type: 'checkbox' }, cls && { name: 'main', label: 'public static void main(String[] args)(V)', type: 'checkbox' }].filter(Boolean),
    check: (x) => badPackage(x.pkg) ?? (!x.name ? '型の名前が空です。' : !NAME.test(x.name) || RESERVED.has(x.name) ? `型の名前が無効です。'${x.name}' は有効な識別子ではありません` : workspace.exists(`${x.source}/${x.pkg ? x.pkg.replace(/\./g, '/') + '/' : ''}${x.name}.java`) ? '型は既に存在します。' : x.abstract && x.final ? 'abstract と final は同時に指定できません' : null),
  });
  if (!v) return;
  const imports = [];
  const simple = (n) => { n = n.trim(); const s = n.split('.').pop(); if (n.includes('.') && !/^java\.lang\.\w+$/.test(n)) imports.push(n.replace(/<.*/, '')); return s; };
  const base = cls && v.superclass && v.superclass !== 'java.lang.Object' ? ` extends ${simple(v.superclass)}` : '';
  const impl = v.interfaces ? ` implements ${v.interfaces.split(',').filter((x) => x.trim()).map(simple).join(', ')}` : '';
  const body = v.main ? '\n\tpublic static void main(String[] args) {\n\t\t// TODO 自動生成されたメソッド・スタブ\n\t\t\n\t}\n\n' : '\n';
  const head = `public ${v.abstract ? 'abstract ' : ''}${v.final ? 'final ' : ''}${kind === 'annotation' ? '@interface' : kind} ${v.name}${kind === 'record' ? '()' : ''}${base}${impl}`;
  const code = (v.pkg ? `package ${v.pkg};\n\n` : '') + (imports.length ? [...new Set(imports)].sort().map((i) => `import ${i};\n`).join('') + '\n' : '') + `${head} {\n${body}}\n`;
  await create(`${v.source}/${v.pkg ? v.pkg.replace(/\./g, '/') + '/' : ''}${v.name}.java`, code, 'TODO');
}

/** 引数のないテスト用の名前にする: add → testAdd。同じ名前が続くときは番号を付ける */
function stubs(file) {
  const seen = new Map();
  const code = blank(workspace.read(file) ?? '');
  return [...code.matchAll(/\bpublic\s+(?:(?:static|final|synchronized)\s+)*(?:<[^>]*>\s*)?[\w.<>[\], ?]+\s+(\w+)\s*\([^)]*\)[^;{]*\{/g)].map((m) => m[1]).filter((n) => n !== 'main').map((n) => {
    const count = (seen.get(n) ?? 0) + 1;
    seen.set(n, count);
    return `test${n[0].toUpperCase()}${n.slice(1)}${count > 1 ? count : ''}`;
  });
}

export async function newTest(path) {
  const p = place(path);
  if (!p.source) { noSource(); return; }
  // テストは、本体と別のソース・フォルダーに置く（Eclipse の test、Maven の src/test/java）
  const folders = workspace.projects().flatMap((n) => {
    const x = workspace.project(n);
    const own = x.sources.filter((s) => !x.tests.includes(s));
    const tests = x.tests.length || !own.length ? x.tests : [`${n}/${own.some((s) => s.endsWith('/src/main/java')) ? 'src/test/java' : 'test'}`];
    return [...tests, ...own];
  });
  const project = p.source.split('/')[0];
  const types = workspace.projects().flatMap((n) => workspace.javaFiles(n)).filter((f) => !isTest(f) && !/(package|module)-info\.java$/.test(f));
  const qualified = (f) => (packageOf(f) ? packageOf(f) + '.' : '') + baseName(f).slice(0, -5);
  const under = types.includes(path) ? path : '';
  const target = (x) => `${x.source}/${x.pkg ? x.pkg.replace(/\./g, '/') + '/' : ''}${x.name}.java`;
  const v = await formDialog({
    title: '新規 JUnit テスト・ケース', header: { title: 'JUnit テスト・ケース', message: 'JUnit 5 のテストを作成します。JUnit 5 はビルド・パスに自動で追加されます。' },
    fields: [{ name: 'source', label: 'ソース・フォルダー(D):', type: 'select', options: folders, value: folders.find((f) => f.startsWith(project + '/')) }, { name: 'pkg', label: 'パッケージ(K):', value: p.pkg, hint: '（デフォルト）' },
      { name: 'name', label: '名前(M):', value: under ? baseName(under).slice(0, -5) + 'Test' : '', autofocus: true },
      { name: 'under', label: 'テスト元クラス(L):', type: 'select', value: under, options: [{ value: '', label: '（なし）' }, ...types.map((f) => ({ value: f, label: `${qualified(f)}（${f.split('/')[0]}）` }))] },
      { name: 'stubs', label: 'テスト元クラスの public メソッドごとに、テストのひな形を作る', type: 'checkbox', value: true },
      { name: 'before', label: '@BeforeEach setUp()（テストのたびに、前に動く）', type: 'checkbox' }, { name: 'after', label: '@AfterEach tearDown()（テストのたびに、後に動く）', type: 'checkbox' }],
    check: (x) => badPackage(x.pkg) ?? (!x.name ? '型の名前が空です。' : !NAME.test(x.name) || RESERVED.has(x.name) ? `型の名前が無効です。'${x.name}' は有効な識別子ではありません` : workspace.exists(target(x)) ? '型は既に存在します。'
      : x.under && x.under.split('/')[0] !== x.source.split('/')[0] ? 'テスト元クラスは、ソース・フォルダーと同じプロジェクトから選んでください。' : null),
  });
  if (!v) return;
  const name = v.source.split('/')[0];
  if (!workspace.project(name).sources.includes(v.source)) await addTestSource(name, v.source.slice(name.length + 1));
  await addJUnit(name);
  const methods = v.under && v.stubs ? stubs(v.under) : [];
  const jupiter = ['Test', v.before && 'BeforeEach', v.after && 'AfterEach'].filter(Boolean).sort();
  const outer = v.under && packageOf(v.under) && packageOf(v.under) !== v.pkg ? `import ${qualified(v.under)};\n` : '';
  const body = [v.before && '\t@BeforeEach\n\tvoid setUp() throws Exception {\n\t}\n', v.after && '\t@AfterEach\n\tvoid tearDown() throws Exception {\n\t}\n', ...(methods.length ? methods : ['test']).map((m) => `\t@Test\n\tvoid ${m}() {\n\t\tfail("まだ実装されていません");\n\t}\n`)].filter(Boolean).join('\n');
  const code = `${v.pkg ? `package ${v.pkg};\n\n` : ''}import static org.junit.jupiter.api.Assertions.*;\n\n${jupiter.map((n) => `import org.junit.jupiter.api.${n};\n`).join('')}${outer ? '\n' + outer : ''}\nclass ${v.name} {\n\n${body}\n}\n`;
  const e = await create(target(v), code);
  const i = code.indexOf('fail(');
  if (e?.view) e.revealOffset(i, code.indexOf('\n', i));
}

async function create(path, text, mark) {
  await workspace.write(path, text);
  const e = openFile(path);
  if (mark && e?.view) {
    const i = text.indexOf(mark);
    if (i >= 0) { const n = text.indexOf('\n', i) + 1; e.revealOffset(n + /^[ \t]*/.exec(text.slice(n))[0].length); }
  }
  hooks.reveal?.(path);
  return e;
}

const webProjects = () => workspace.projects().filter((p) => workspace.project(p).web);
export async function newServlet(path) {
  if (!webProjects().length) { await alertBox('新規サーブレット', '動的 Web プロジェクトがありません。先に「新規 → 動的 Web プロジェクト」で作成してください。', 'warning'); return; }
  const now = path?.split('/')[0];
  const project = webProjects().includes(now) ? now : webProjects()[0];
  const p = place(path?.startsWith(project + '/') ? path : project);
  const v = await formDialog({
    title: 'サーブレットの作成', header: { title: 'サーブレットの作成', message: 'クラス・ファイルの宛先を指定してください。' },
    fields: [{ name: 'project', label: 'Web プロジェクト(W):', type: 'select', options: webProjects(), value: project }, { name: 'pkg', label: 'Java パッケージ(K):', value: p.pkg }, { name: 'name', label: 'クラス名(M):', autofocus: true }, { name: 'url', label: 'URL マッピング(U):', hint: '（/クラス名）' },
      { name: 'get', label: 'doGet(G)', type: 'checkbox', value: true }, { name: 'post', label: 'doPost(P)', type: 'checkbox', value: true }],
    check: (x) => badPackage(x.pkg) ?? (!x.name ? 'クラス名を入力してください。' : !NAME.test(x.name) ? 'クラス名が無効です。' : workspace.exists(`${workspace.project(x.project).sources[0]}/${x.pkg ? x.pkg.replace(/\./g, '/') + '/' : ''}${x.name}.java`) ? 'クラスは既に存在します。' : null),
  });
  if (!v) return;
  const url = '/' + (v.url || v.name).replace(/^\//, '');
  const method = (n, body) => `\n\t/**\n\t * @see HttpServlet#${n}(HttpServletRequest request, HttpServletResponse response)\n\t */\n\t@Override\n\tprotected void ${n}(HttpServletRequest request, HttpServletResponse response) throws ServletException, IOException {\n${body}\t}\n`;
  const code = `${v.pkg ? `package ${v.pkg};\n\n` : ''}import java.io.IOException;

import jakarta.servlet.ServletException;
import jakarta.servlet.annotation.WebServlet;
import jakarta.servlet.http.HttpServlet;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/**
 * サーブレット実装クラス ${v.name}
 */
@WebServlet("${url}")
public class ${v.name} extends HttpServlet {
	private static final long serialVersionUID = 1L;
${v.get ? method('doGet', '\t\t// TODO 自動生成されたメソッド・スタブ\n\t\tresponse.getWriter().append("Served at: ").append(request.getContextPath());\n') : ''}${v.post ? method('doPost', `\t\t// TODO 自動生成されたメソッド・スタブ\n${v.get ? '\t\tdoGet(request, response);\n' : '\n'}`) : ''}
}
`;
  await create(`${workspace.project(v.project).sources[0]}/${v.pkg ? v.pkg.replace(/\./g, '/') + '/' : ''}${v.name}.java`, code, 'TODO');
}

const html = (jsp) => `${jsp ? '<%@ page language="java" contentType="text/html; charset=UTF-8"\n\tpageEncoding="UTF-8"%>\n' : ''}<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<title>Insert title here</title>
</head>
<body>

</body>
</html>
`;
const FILES = {
  jsp: ['JSP ファイル', 'NewFile.jsp', () => html(true)], html: ['HTML ファイル', 'NewFile.html', () => html(false)], css: ['CSS ファイル', 'NewFile.css', () => '@charset "UTF-8";\n'], sql: ['SQL ファイル', 'NewFile.sql', () => ''], file: ['ファイル', '', () => ''],
  xml: ['web.xml', 'web.xml', () => `<?xml version="1.0" encoding="UTF-8"?>\n<web-app xmlns="https://jakarta.ee/xml/ns/jakartaee"\n\txmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"\n\txsi:schemaLocation="https://jakarta.ee/xml/ns/jakartaee https://jakarta.ee/xml/ns/jakartaee/web-app_6_1.xsd"\n\tversion="6.1">\n\n</web-app>\n`],
};
export async function newFile(path, kind = 'file') {
  const [label, initial, content] = FILES[kind];
  const project = path?.split('/')[0] ?? workspace.projects()[0];
  if (!project) { await alertBox('新規', '先にプロジェクトを作成してください。', 'warning'); return; }
  let dir = path ? (workspace.isFile(path) ? parentOf(path) : path) : project;
  const { webapp } = workspace.project(project);
  if (['jsp', 'html', 'css'].includes(kind) && webapp && !dir.startsWith(webapp)) dir = webapp;
  if (kind === 'xml' && webapp) dir = webapp + '/WEB-INF';
  const v = await formDialog({ title: `新規 ${label}`, header: { title: label, message: '新規ファイルを作成します。' }, fields: [{ name: 'dir', label: '親フォルダーを入力または選択(E):', value: dir }, { name: 'name', label: 'ファイル名(M):', value: initial, autofocus: true }],
    check: (x) => badFile(x.name) ?? (!workspace.exists(x.dir.split('/')[0]) ? 'プロジェクトが存在しません' : workspace.exists(`${x.dir}/${fix(x.name)}`) ? `'${fix(x.name)}' は既に存在します。` : null) });
  if (!v) return;
  function fix(n) { return kind !== 'file' && !n.includes('.') ? `${n}.${kind}` : n; }
  await create(`${v.dir.replace(/\/$/, '')}/${fix(v.name)}`, content());
}

export async function newFolder(path) {
  const dir = path ? (workspace.isFile(path) ? parentOf(path) : path) : workspace.projects()[0];
  if (!dir) { await alertBox('新規', '先にプロジェクトを作成してください。', 'warning'); return; }
  const v = await formDialog({ title: '新規フォルダー', header: { title: 'フォルダー', message: '新規フォルダー・リソースを作成します。' }, fields: [{ name: 'dir', label: '親フォルダーを入力または選択(E):', value: dir }, { name: 'name', label: 'フォルダー名(N):', autofocus: true }], check: (x) => badFile(x.name) ?? (workspace.exists(`${x.dir}/${x.name}`) ? `'${x.name}' は既に存在します。` : null) });
  if (v) { await workspace.write(`${v.dir}/${v.name}/`, ''); hooks.reveal?.(`${v.dir}/${v.name}`); }
}

export async function addSamples() {
  const boxes = Object.entries(SAMPLES).map(([k, s]) => h('label.check', {}, h('input', { type: 'checkbox', value: k, checked: !workspace.exists(k) }), ' ', s.label));
  const v = await dialog({ title: 'サンプル・プロジェクトの追加', content: h('div.fields.one', {}, boxes, h('p.note', {}, '同じ名前のプロジェクトがあれば、最初の状態に戻します。')), buttons: [{ label: '完了(F)', primary: true, value: () => boxes.map((b) => b.querySelector('input')).filter((i) => i.checked).map((i) => i.value) }, { label: 'キャンセル', value: null }] });
  if (!v?.length) return;
  const old = v.filter((k) => workspace.exists(k));
  if (old.length && !await confirmBox('サンプル・プロジェクトの追加', `${old.join('、')} を最初の状態に戻します。中の変更は失われます。`, '戻す', 'warning')) return;
  for (const k of v) await replaceProject(k, sampleFiles(k));
}

async function replaceProject(name, files) {
  for (const e of [...workbench.editors]) if (e.path?.startsWith(name + '/')) workbench.removeEditor(e);
  if (workspace.exists(name)) await workspace.remove(name);
  await workspace.apply(files);
  hooks.reveal?.(name);
}

// ------------------------------------------------------------------ インポート・エクスポート

/** files: File の配列（zip、またはフォルダーの中身）。フォルダーの File には path を付けておく */
export async function importFiles(files) {
  try {
    const jobs = [];
    const loose = new Map();
    for (const f of files) {
      const path = f.path ?? f.webkitRelativePath ?? '';
      if (/\.zip$/i.test(f.name) && !path.includes('/')) jobs.push(...filesToProjects(await readZip(new Uint8Array(await f.arrayBuffer())), f.name.replace(/\.zip$/i, '')));
      else if (!/(^|\/)(\.git|node_modules|__MACOSX)\//.test(path)) loose.set(path || f.name, new Uint8Array(await f.arrayBuffer()));
    }
    if (loose.size) jobs.push(...filesToProjects(loose, 'Imported'));
    if (!jobs.length) return;
    const names = [];
    for (const { name, files: all } of jobs) {
      if (!all.size) continue;
      if (workspace.exists(name) && !await confirmBox('インポート', `プロジェクト ${name} は既に存在します。置き換えますか？`, '置き換え', 'warning')) continue;
      await replaceProject(name, all);
      names.push(name);
    }
    if (names.length) toast(`インポートしました: ${names.join('、')}`);
  } catch (e) {
    alertBox('インポート', 'インポートできませんでした。', 'error', String(e.message ?? e));
  }
}

export async function openProjects() {
  const zone = h('div.dropzone', {}, 'ここに zip かフォルダーをドロップ');
  const content = h('div', {}, h('p', {}, 'Eclipse のプロジェクト（zip またはフォルダー）を取り込みます。ファイルはこのブラウザーの中だけに置かれ、どこにも送信されません。'), zone);
  let chosen = null;
  const done = (v) => { chosen = v; content.closest('dialog').closeWith(true); };
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', async (e) => { e.preventDefault(); e.stopPropagation(); done(await droppedFiles(e.dataTransfer)); });
  await dialog({ title: 'ファイル・システムまたはアーカイブからプロジェクトをインポート', width: 620, header: { title: 'ファイル・システムまたはアーカイブからプロジェクトをインポート', message: 'フォルダーまたはアーカイブ・ファイルの内容を解析してプロジェクトを見つけ、インポートします。' }, content,
    buttons: [{ label: 'アーカイブ(A)…', primary: true, value: async () => { const f = await pickFiles({ accept: '.zip', multiple: true }); if (!f.length) return undefined; chosen = f; return true; } }, { label: 'ディレクトリー(R)…', value: async () => { const f = await pickFiles({ folder: true }); if (!f.length) return undefined; chosen = f; return true; } }, { label: 'キャンセル', value: null }] });
  if (chosen?.length) await importFiles(chosen);
}

/** ドロップされたもの（フォルダーも中まで）を File の配列にする */
export async function droppedFiles(transfer) {
  const entries = [...transfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  const out = [];
  const walk = async (e, prefix) => {
    if (e.isFile) { const f = await new Promise((a, b) => { e.file(a, b); }); if (prefix) f.path = prefix + e.name; out.push(f); return; }
    const reader = e.createReader();
    for (;;) {
      const list = await new Promise((a, b) => { reader.readEntries(a, b); });
      if (!list.length) break;
      for (const c of list) await walk(c, prefix + e.name + '/');
    }
  };
  for (const e of entries) await walk(e, '');
  return out;
}

/** フォルダーに、ファイルをそのまま追加する（エクスプローラーへのドロップ・ファイルのインポート） */
export async function addFiles(dir, files) {
  const changes = new Map();
  for (const f of files) {
    const path = `${dir}/${f.path ?? f.name}`;
    if (workspace.isFile(path) && !await confirmBox('ファイルの追加', `${path} は既に存在します。上書きしますか？`, '上書き', 'warning')) continue;
    const b = new Uint8Array(await f.arrayBuffer());
    changes.set(path, isTextPath(path) ? decodeText(b) : b);
  }
  if (changes.size) await workspace.apply(changes);
}

export async function exportProjects(selected) {
  await hooks.saveAll();
  const all = workspace.projects();
  if (!all.length) return;
  const boxes = all.map((p) => h('label.check', {}, h('input', { type: 'checkbox', value: p, checked: !selected || p === selected }), ' ', p));
  const v = await dialog({ title: 'エクスポート', header: { title: 'アーカイブ・ファイル', message: '選んだプロジェクトを zip に書き出します。Eclipse の「ファイル・システムからプロジェクトを開く」で開けます。' }, content: h('div.fields.one', {}, boxes), buttons: [{ label: '完了(F)', primary: true, value: () => boxes.map((b) => b.querySelector('input')).filter((i) => i.checked).map((i) => i.value) }, { label: 'キャンセル', value: null }] });
  if (!v?.length) return;
  const files = new Map();
  for (const p of v) for (const k of workspace.under(p)) files.set(k, toBytes(workspace.read(k)));
  download(await writeZip(files), v.length === 1 ? `${v[0]}.zip` : 'workspace.zip');
}

// ------------------------------------------------------------------ 名前変更・削除

const word = (n) => new RegExp(`(?<![\\w$])${n.replace(/[.$]/g, '\\$&')}(?![\\w$])`, 'g');
/** コメントと文字列の外だけを置き換える */
function replaceCode(code, re, to) {
  const masked = blank(code);
  let out = '';
  let at = 0;
  for (const m of masked.matchAll(re)) { out += code.slice(at, m.index) + to; at = m.index + m[0].length; }
  return out + code.slice(at);
}

export async function rename(path) {
  if (!path) return;
  await hooks.saveAll();
  const old = baseName(path);
  const isJava = path.endsWith('.java');
  const source = workspace.sourceOf(path);
  const isPackage = source && path !== source && !workspace.isFile(path);
  const now = isPackage ? path.slice(source.length + 1).replace(/\//g, '.') : isJava ? old.slice(0, -5) : old;
  const target = (n) => (isPackage ? `${source}/${n.replace(/\./g, '/')}` : (parentOf(path) ? parentOf(path) + '/' : '') + n + (isJava ? '.java' : ''));
  const kind = isPackage ? 'パッケージ' : isJava ? 'コンパイル単位' : !path.includes('/') ? 'Java プロジェクト' : 'リソース';
  const v = await formDialog({ title: `${kind}の名前変更`, ok: 'OK', width: 440, fields: [{ name: 'name', label: '新しい名前(M):', value: now }, (isJava || isPackage) && { name: 'refs', label: '参照を更新(U)', type: 'checkbox', value: true }].filter(Boolean),
    check: (x) => (isPackage ? badPackage(x.name) || (!x.name && '名前を入力してください') : isJava ? (NAME.test(x.name) ? null : '有効な識別子ではありません') : badFile(x.name)) || (x.name === now ? '新しい名前を入力してください' : workspace.exists(target(x.name)) ? 'その名前は既に使われています' : null) });
  if (!v) return;
  const project = path.split('/')[0];
  const to = target(v.name);
  const changes = new Map();
  if (v.refs) {
    const pkg = isJava ? packageOf(path) : now;
    for (const f of workspace.javaFiles(project)) {
      const code = workspace.read(f);
      let next = code;
      if (isJava) {
        // 同じ名前を別のパッケージから使っているファイルには触らない
        const visible = f === path || packageOf(f) === pkg || new RegExp(`import\\s+(static\\s+)?${(pkg ? pkg + '.' : '').replace(/\./g, '\\.')}(${now}\\b|\\*)`).test(code) || code.includes(`${pkg}.${now}`);
        if (visible) next = replaceCode(code, word(now), v.name);
      } else next = replaceCode(code, new RegExp(`(?<=(?:^|\\n)\\s*(?:package|import(?:\\s+static)?)\\s+)${now.replace(/\./g, '\\.')}(?=\\s*;|\\.[A-Z*])`, 'g'), v.name);
      if (next !== code) changes.set(f, next);
    }
    if (changes.size) await workspace.apply(changes);
  } else if (isJava) await workspace.write(path, replaceCode(workspace.read(path), new RegExp(`(?<=\\b(?:class|interface|enum|record)\\s+)${now}\\b`, 'g'), v.name));
  if (isPackage) {
    // 下のパッケージ（a.b に対する a.b.c）は別のパッケージなので、そのまま残す
    const moves = new Map();
    const own = workspace.list(path).filter((x) => !x.folder);
    if (!own.length) moves.set(path + '/', undefined).set(to + '/', '');
    for (const x of own) moves.set(x.path, undefined).set(`${to}/${x.name}`, workspace.read(x.path));
    moveEditors(new Map(own.map((x) => [x.path, `${to}/${x.name}`])));
    await workspace.apply(moves, { whole: true });
  } else {
    const all = workspace.isFile(path) ? [path] : workspace.under(path);
    moveEditors(new Map(all.map((k) => [k, to + k.slice(path.length)])));
    await workspace.rename(path, to);
    if (!path.includes('/')) {
      const dot = workspace.read(`${to}/.project`);
      const extra = new Map();
      if (typeof dot === 'string') extra.set(`${to}/.project`, dot.replace(/<name>[^<]*<\/name>/, `<name>${v.name}</name>`));
      if (extra.size) await workspace.apply(extra);
      prefs.set('deployed', prefs.get('deployed').map((p) => (p === path ? v.name : p)));
    }
  }
  hooks.reveal?.(to);
}

/** 名前の変わったファイルを開いているエディタを開き直し、ブレークポイントも移す */
function moveEditors(map) {
  const points = { ...prefs.get('breakpoints') };
  for (const [a, b] of map) if (points[a]) { points[b] = points[a]; delete points[a]; }
  const open = workbench.editors.filter((e) => map.has(e.path));
  const active = workbench.active?.path;
  const ids = new Map([...map].map(([a, b]) => ['file:' + a, 'file:' + b]));
  // 開き直しても、同じグループの同じ場所に戻す
  const saved = JSON.parse(JSON.stringify(workbench.arrangement()), (k, v) => (typeof v === 'string' ? ids.get(v) ?? v : v));
  for (const e of open) workbench.removeEditor(e);
  prefs.set('breakpoints', points);
  if (!open.length) return;
  workspace.addEventListener('change', () => setTimeout(() => {
    for (const e of open) if (workspace.isFile(map.get(e.path))) openFile(map.get(e.path));
    workbench.arrange(saved);
    if (active) openFile(map.get(active) ?? active);
  }, 0), { once: true });
}

export async function remove(path) {
  if (!path) return;
  const project = !path.includes('/');
  const source = workspace.sourceOf(path);
  const isPackage = source && path !== source && !workspace.isFile(path);
  const name = isPackage ? path.slice(source.length + 1).replace(/\//g, '.') : baseName(path);
  const linked = folder.state !== 'none' && folder.includes(path) ? `\n\n連携しているフォルダー「${folder.name}」からも削除されます。` : '';
  if (!await confirmBox(project ? 'リソースの削除' : '削除', project ? `ワークスペースからプロジェクト '${name}' を削除しますか？\n\nこのブラウザーの中のファイルが消え、元に戻せません。必要なら先に「エクスポート」で zip に書き出してください。${linked}` : `'${name}' を削除してもよろしいですか？${linked}`, '削除', 'warning')) return;
  const gone = isPackage ? workspace.list(path).filter((x) => !x.folder).map((x) => x.path) : null;
  const hit = (p) => (gone ? gone.includes(p) : p === path || p?.startsWith(path + '/'));
  for (const e of [...workbench.editors]) if (e.path && hit(e.path)) workbench.removeEditor(e);
  prefs.set('breakpoints', Object.fromEntries(Object.entries(prefs.get('breakpoints')).filter(([f]) => !hit(f))));
  if (gone) await workspace.apply(new Map([...gone, path + '/'].map((k) => [k, undefined])), { whole: true });
  else await workspace.remove(path);
}

