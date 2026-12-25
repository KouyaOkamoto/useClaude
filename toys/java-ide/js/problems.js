// 自動ビルドと「問題」ビュー。保存したときだけでなく、打っている途中もコンパイルしてエラーを出す。
import { h, showMenu } from './ui.js';
import { java } from './java.js';
import { track } from './log.js';
import { workspace, baseName, parentOf } from './workspace.js';
import { Tree } from './workbench.js';
import { openFile, textEditors, overrides } from './editor.js';
import { prefs } from './prefs.js';
import { front } from './front.js';
import { maven } from './maven.js';

class Builder extends EventTarget {
  /** プロジェクト → [{ file, error, line, start, end, code, message }] */
  problems = new Map();
  #timers = new Map();
  #running = null;
  #again = new Set();

  /** 少し待ってから調べる */
  schedule(project, delay = 500) {
    if (!project || !workspace.exists(project)) return;
    clearTimeout(this.#timers.get(project));
    this.#timers.set(project, setTimeout(() => { this.build(project).catch((e) => console.warn(e)); }, delay));
  }

  all() { for (const p of workspace.projects()) this.schedule(p, 50); }

  async build(project) {
    clearTimeout(this.#timers.get(project));
    if (this.#running) { this.#again.add(project); return this.#running.then(() => this.build(project)); }
    this.#running = track(`${project} のビルド`, this.#build(project)).finally(() => { this.#running = null; });
    return this.#running;
  }

  async #build(project) {
    if (!workspace.exists(project)) { this.problems.delete(project); this.#show(); return []; }
    let list = [];
    if (workspace.javaFiles(project).length) {
      const r = await java.check(project, overrides());
      if (r.error) throw new Error(r.error);
      list = r.diagnostics.filter((d) => d.file);
    }
    // パッケージ宣言とフォルダーの食い違いは、javac では分からないのでここで見る
    for (const f of workspace.javaFiles(project)) {
      const code = overrides().get(f) ?? workspace.read(f);
      const s = workspace.sourceOf(f);
      const want = parentOf(f.slice(s.length + 1)).replace(/\//g, '.');
      const m = /^\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*package\s+([\w.]+)\s*;/.exec(code);
      if ((m?.[1] ?? '') !== want && !/(package|module)-info/.test(f)) {
        const start = m ? m.index + m[0].lastIndexOf(m[1]) : 0;
        list.push({ file: f, error: true, line: code.slice(0, start).split('\n').length, start, end: start + (m?.[1].length ?? 1), code: 'ide.package', message: `宣言されたパッケージ "${m?.[1] ?? ''}" は、期待されるパッケージ "${want}" と一致しません` });
      }
    }
    list = [...list, ...(await maven.of(project)).problems];
    const edited = new Map([...overrides()].filter(([f]) => front.owns(f)));
    const screen = await front.build(project, edited.size ? edited : null);
    if (screen) list = [...list, ...screen.problems];
    this.problems.set(project, list);
    this.#show();
    return list;
  }

  of(path) { return (this.problems.get(path.split('/')[0]) ?? []).filter((p) => p.file === path); }
  errors(project) { return (this.problems.get(project) ?? []).filter((p) => p.error); }
  /** フォルダー・ファイルに付ける目印 */
  marker(path) {
    const list = (this.problems.get(path.split('/')[0]) ?? []).filter((p) => p.file === path || p.file.startsWith(path + '/'));
    return list.some((p) => p.error) ? 'error' : list.length ? 'warning' : '';
  }

  refreshEditors() { for (const e of textEditors()) if (/\.java$|^[^/]+\/pom\.xml$/.test(e.path) || front.owns(e.path)) e.setProblems(this.of(e.path)); }

  #show() {
    this.refreshEditors();
    render();
    this.dispatchEvent(new Event('change'));
  }

  forget(project) { this.problems.delete(project); this.#show(); }
}

export const builder = new Builder();

const expanded = new Set(['errors']);
const tree = new Tree({ expanded, label: '問題', onopen: (n) => n.problem && go(n.problem), onmenu: (n, x, y) => {
  if (n?.problem) showMenu([{ label: '移動(G)', run: () => go(n.problem) }, { label: 'クイック・フィックス', key: 'Ctrl+1', run: () => { go(n.problem); import('./assist.js').then((m) => m.quickFix(openFile(n.problem.file), builder.of(n.problem.file))); } },
    { label: 'コピー(C)', run: () => navigator.clipboard?.writeText(`${n.problem.message}\t${n.problem.file}\t行 ${n.problem.line}`) }], x, y);
} });
const summary = h('div.summary');
export const problemsView = { id: 'problems', title: '問題', icon: 'problems', element: h('div.view', {}, summary, tree.element) };

export function go(p) {
  const e = openFile(p.file);
  if (!e) return;
  const n = e.view.state.doc.length;
  if (p.end !== undefined && p.end <= n) e.revealOffset(p.start, p.end);
  else e.reveal(p.line);
}

function render() {
  const all = [...builder.problems.values()].flat();
  const errors = all.filter((p) => p.error);
  const warnings = all.filter((p) => !p.error);
  summary.textContent = `エラー ${errors.length} 個、警告 ${warnings.length} 個、その他 0 個`;
  const row = (p, i) => ({ id: `${p.file}:${p.line}:${i}:${p.message}`, label: p.message.split('\n').map((l) => l.trim()).filter(Boolean).join('　'), title: p.message, icon: p.error ? 'error' : 'warning', extra: `${baseName(p.file)}　/${parentOf(p.file)}　行 ${p.line}`, problem: p });
  tree.set([
    errors.length && { id: 'errors', label: `エラー (${errors.length} 項目)`, icon: 'error', children: errors.map(row) },
    warnings.length && { id: 'warnings', label: `警告 (${warnings.length} 項目)`, icon: 'warning', children: warnings.map(row) },
  ].filter(Boolean));
}
render();

workspace.addEventListener('change', ({ paths }) => {
  if (!prefs.get('autoBuild')) return;
  for (const p of new Set(paths.filter((x) => /\.(java|jar)$|\/$|\.classpath$|^[^/]+\/pom\.xml$/.test(x) || front.owns(x)).map((x) => x.split('/')[0]))) builder.schedule(p, 30);
});

