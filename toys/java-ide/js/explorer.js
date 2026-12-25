// 「パッケージ・エクスプローラー」と「アウトライン」
import { h, icon, fileIcon, showMenu } from './ui.js';
import { workspace, parentOf, baseName } from './workspace.js';
import { workbench, Tree } from './workbench.js';
import { maven } from './maven.js';
import { npm } from './npm.js';
import { openFile, hooks, textEditors } from './editor.js';
import { structure } from './assist.js';
import { builder } from './problems.js';
import { prefs } from './prefs.js';

const tree = new Tree({
  label: 'パッケージ・エクスプローラー', expanded: new Set(prefs.get('expanded') ?? []),
  onopen: (n) => n.path && workspace.isFile(n.path) && openFile(n.path), onmenu: (n, x, y) => showMenu(hooks.explorerMenu(n?.path ?? null), x, y),
  onselect: () => hooks.refresh?.(),
});
tree.ontoggle = () => prefs.set('expanded', [...tree.expanded]);
let linked = false;

const HIDDEN = /^\.|^(bin|bin-test|build)$/;
const SERVER_LIBS = ['mysql-connector-j-9.7.0.jar', 'jsp-api.jar', 'servlet-api.jar', 'el-api.jar', 'annotations-api.jar'];
const node = (path, props) => ({ id: path, path, marker: builder.marker(path), ...props });
const files = (dir) => workspace.list(dir).filter((x) => !HIDDEN.test(x.name));

function folder(x, project) {
  if (!x.folder) return node(x.path, { icon: fileIcon(x.name), label: x.name });
  return node(x.path, { icon: 'folder', label: x.name, children: () => files(x.path).filter((c) => !project.sources.some((s) => s === c.path)).map((c) => folder(c, project)) });
}

/** ソースフォルダーの下は、パッケージごとに平らに並べる */
function packages(source) {
  const out = [];
  const own = workspace.list(source).filter((x) => !x.folder && !HIDDEN.test(x.name));
  if (own.some((x) => x.name.endsWith('.java'))) out.push(node(source + '/', { id: source + '/(default)', path: source, icon: 'package', label: '(デフォルト・パッケージ)', children: own.filter((x) => x.name.endsWith('.java')).map((x) => node(x.path, { icon: 'java', label: x.name })) }));
  const walk = (dir, name) => {
    const all = workspace.list(dir);
    const inside = all.filter((x) => !x.folder && !HIDDEN.test(x.name));
    const sub = all.filter((x) => x.folder);
    if (inside.length || !sub.length) out.push(node(dir, { icon: inside.length ? 'package' : 'packageEmpty', label: name, marker: inside.map((x) => builder.marker(x.path)).sort().find(Boolean) ?? '', children: inside.length ? inside.map((x) => node(x.path, { icon: fileIcon(x.name), label: x.name })) : undefined }));
    for (const s of sub) walk(s.path, `${name}.${s.name}`);
  };
  for (const x of workspace.list(source)) if (x.folder) walk(x.path, x.name);
  return [...out.sort((a, b) => (a.label < b.label ? -1 : 1)), ...own.filter((x) => !x.name.endsWith('.java')).map((x) => node(x.path, { icon: fileIcon(x.name), label: x.name }))];
}

function render() {
  tree.set(workspace.projects().map((name) => {
    const p = workspace.project(name);
    return node(name, { icon: p.web ? 'webproject' : 'project', label: name, children: () => {
      const jar = (n) => ({ id: `${name}:${n}`, icon: 'jar', label: n });
      const jars = p.libs.map((l) => jar(baseName(l)));
      return [...p.sources.map((s) => node(s, { icon: 'source', label: s.slice(name.length + 1), children: () => packages(s) })),
        { id: name + ':jre', icon: 'library', label: 'JRE システム・ライブラリー', extra: '[JavaSE-17]', children: [jar('java.base'), jar('java.sql')] },
        p.web && { id: name + ':tomcat', icon: 'library', label: 'サーバー・ランタイム', extra: '[Apache Tomcat v11.0]', children: SERVER_LIBS.map(jar) },
        p.junit && { id: name + ':junit', icon: 'library', label: 'JUnit 5', children: ['junit-jupiter-api-5.14.5.jar', 'junit-jupiter-params-5.14.5.jar', 'junit-jupiter-engine-5.14.5.jar'].map(jar) },
        { id: name + ':libs', icon: 'library', label: '参照ライブラリー', children: [...(p.web ? [] : [jar(SERVER_LIBS[0])]), ...jars] },
        maven.now(name) && { id: name + ':maven', icon: 'library', label: 'Maven の依存関係', extra: maven.now(name).message && `[${maven.now(name).message}]`, children: maven.now(name).jars.map((x) => jar(x.jar.name)) },
        npm.now(name) && { id: name + ':npm', icon: 'library', label: 'npm の依存関係', extra: npm.now(name).message && `[${npm.now(name).message}]`, children: npm.now(name).names.map(jar) },
        ...files(name).filter((x) => !p.sources.includes(x.path)).map((x) => folder(x, p))].filter(Boolean);
    } });
  }));
  empty.hidden = workspace.projects().length > 0;
}

const empty = h('p.empty-note', {}, 'ワークスペースにプロジェクトがありません。', h('br'), h('a', { onclick: () => hooks.commands.newJavaProject() }, 'Java プロジェクトの作成…'), h('br'), h('a', { onclick: () => hooks.commands.openProjects() }, 'プロジェクトのインポート…'));
export const explorerView = {
  id: 'explorer', title: 'パッケージ・エクスプローラー', icon: 'explorer', element: h('div.view', {}, empty, tree.element),
  tools: () => [h('button.tool', { title: 'すべて縮小表示', onclick: () => { tree.expanded.clear(); tree.render(); tree.ontoggle(); } }, icon('collapse')),
    h('button.tool', { title: 'エディタとリンク', 'aria-pressed': String(linked), onclick: () => { linked = !linked; workbench.refresh('explorer'); if (linked) follow(); } }, icon('link'))],
};
tree.element.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
tree.element.addEventListener('drop', async (e) => {
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  e.stopPropagation();
  const path = tree.rows.find((r) => r.row === e.target.closest('.row'))?.n.path;
  const { droppedFiles, importFiles, addFiles } = await import('./wizards.js');
  const list = await droppedFiles(e.dataTransfer);
  if (!path || list.every((f) => /\.zip$/i.test(f.name))) await importFiles(list);
  else await addFiles(workspace.isFile(path) ? parentOf(path) : path, list);
});

export const selectedPath = () => tree.selected?.path ?? null;
/** 開いて選ぶ */
export function reveal(path) {
  const parts = path.split('/');
  for (let i = 1; i < parts.length; i++) tree.expanded.add(parts.slice(0, i).join('/'));
  const s = workspace.sourceOf(path);
  if (s && parentOf(path) === s) tree.expanded.add(s + '/(default)');
  tree.expanded.add(parts[0]);
  render();
  tree.ontoggle();
  const n = tree.rows.find((r) => r.n.id === path);
  if (n) tree.select(n.n);
}
hooks.reveal = reveal;
const follow = () => { const p = workbench.active?.path; if (linked && p && workspace.isFile(p) && selectedPath() !== p) reveal(p); };

workspace.addEventListener('change', render);
maven.addEventListener('change', render);
npm.addEventListener('change', render);
builder.addEventListener('change', render);
workbench.addEventListener('editor', follow);
export const initExplorer = render;

// ------------------------------------------------------------------ アウトライン

const outline = new Tree({ label: 'アウトライン', expanded: new Set(), onselect: (n) => { if (n?.from !== undefined) workbench.active?.revealOffset?.(n.from, n.to); } });
const none = h('p.empty-note', {}, 'アウトラインは使用できません。');
export const outlineView = { id: 'outline', title: 'アウトライン', icon: 'outline', element: h('div.view', {}, none, outline.element), shown: () => renderOutline() };
const seen = new Set();
let timer = 0;
export function renderOutline(delay = 0) {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const e = workbench.active;
    const ok = e?.kind === 'text' && e.path.endsWith('.java') && textEditors().includes(e);
    none.hidden = ok;
    outline.element.hidden = !ok;
    if (!ok || !workbench.isVisible('outline')) return;
    const list = structure(e);
    const imports = list.filter((x) => x.kind === 'import');
    const vis = (m) => (/private/.test(m) ? 'Private' : /protected/.test(m) ? 'Protected' : /public/.test(m) ? '' : 'Default');
    const map = (x, path) => {
      const id = `${path}/${x.name}${x.detail ?? ''}`;
      const type = Boolean(x.children);
      if (type && !seen.has(id)) { seen.add(id); outline.expanded.add(id); }
      const ic = x.kind === 'field' ? (/private/.test(x.modifiers) ? 'fieldPrivate' : 'field') : x.kind === 'method' || x.kind === 'constructor' ? 'method' + vis(x.modifiers) : x.kind === 'import' ? 'imports' : x.kind;
      return { id, icon: ic, label: x.name + (x.kind === 'method' || x.kind === 'constructor' ? x.detail.split(' : ')[0] : ''), extra: (x.detail.includes(' : ') ? ': ' + x.detail.split(' : ')[1] : '') + (/static/.test(x.modifiers) ? ' ˢ' : ''), from: x.from, to: x.to, children: x.children?.length ? x.children.map((c) => map(c, id)) : undefined };
    };
    outline.set([...list.filter((x) => x.kind === 'package').map((x) => ({ id: 'package', icon: 'package', label: x.name, from: x.from, to: x.to })),
      imports.length && { id: 'imports', icon: 'imports', label: 'インポート宣言', children: imports.map((x) => ({ id: 'i:' + x.name, icon: 'imports', label: x.name, from: x.from, to: x.to })) },
      ...list.filter((x) => !['package', 'import'].includes(x.kind)).map((x) => map(x, e.path))].filter(Boolean));
  }, delay);
}
workbench.addEventListener('editor', () => renderOutline());
