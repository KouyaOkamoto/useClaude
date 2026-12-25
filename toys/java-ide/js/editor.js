// テキストエディタ（CodeMirror 6）。ブレークポイント・エラーの目印・コード補完・実行中の行の表示を足している。
import * as CM from '../vendor/codemirror.js';
import { h, fileIcon, icon, showMenu } from './ui.js';
import { workspace, baseName, toBytes } from './workspace.js';
import { workbench } from './workbench.js';
import { prefs } from './prefs.js';
import { complete } from './assist.js';

const { EditorView, EditorState, StateField, StateEffect, RangeSet, Decoration, GutterMarker, tags: t } = CM;

const LIGHT = CM.HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.self, t.null, t.bool, t.standard(t.typeName)], color: '#7f0055', fontWeight: 'bold' },
  { tag: [t.string, t.character, t.special(t.string)], color: '#2a00ff' }, { tag: [t.lineComment, t.blockComment, t.comment], color: '#3f7f5f' }, { tag: t.docComment, color: '#3f5fbf' },
  { tag: [t.annotation, t.meta], color: '#646464' }, { tag: t.definition(t.variableName), color: '#6a3e3e' }, { tag: t.tagName, color: '#3f7f7f' }, { tag: t.attributeName, color: '#7f007f' }, { tag: t.attributeValue, color: '#2a00ff' },
  { tag: t.propertyName, color: '#0000c0' }, { tag: t.className, color: '#1a1a1a' },
]);
const DARK = CM.HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.self, t.null, t.bool, t.standard(t.typeName)], color: '#e0884a' },
  { tag: [t.string, t.character, t.special(t.string)], color: '#7fc98a' }, { tag: [t.comment, t.lineComment, t.blockComment], color: '#8a8f98' }, { tag: t.docComment, color: '#7f9fbf' }, { tag: t.number, color: '#7db4f0' },
  { tag: [t.annotation, t.meta], color: '#c8c084' }, { tag: [t.typeName, t.className], color: '#5fb3d9' }, { tag: t.definition(t.variableName), color: '#f2d08c' }, { tag: t.propertyName, color: '#8fc1f5' },
  { tag: t.tagName, color: '#e0884a' }, { tag: t.attributeName, color: '#c8c084' }, { tag: t.attributeValue, color: '#7fc98a' },
]);

// ------------------------------------------------------------------ ブレークポイント

const toggleBreakpoint = StateEffect.define({ map: (v, m) => m.mapPos(v) });
class Dot extends GutterMarker { toDOM() { return icon('breakpoint'); } }
const DOT = new Dot();
const breakpointField = StateField.define({
  create: () => RangeSet.empty,
  update(set, tr) {
    set = set.map(tr.changes);
    if (tr.docChanged) {
      // 行の途中に動いてきたものは行頭に直す
      const starts = new Set();
      set.between(0, tr.newDoc.length, (from) => { starts.add(tr.newDoc.lineAt(from).from); });
      set = RangeSet.of([...starts].sort((a, b) => a - b).map((p) => DOT.range(p)));
    }
    for (const e of tr.effects) {
      if (!e.is(toggleBreakpoint)) continue;
      let on = false;
      set.between(e.value, e.value, () => { on = true; });
      set = set.update(on ? { filter: (from) => from !== e.value } : { add: [DOT.range(e.value)] });
    }
    return set;
  },
});

// ------------------------------------------------------------------ 実行中の行・JSP の <% %>

const setCurrent = StateEffect.define();
const currentLine = StateField.define({
  create: () => Decoration.none,
  update(set, tr) {
    set = set.map(tr.changes);
    for (const e of tr.effects) if (e.is(setCurrent)) set = e.value === null ? Decoration.none : Decoration.set([Decoration.line({ class: 'cm-running' }).range(tr.newDoc.line(Math.min(e.value, tr.newDoc.lines)).from)]);
    return set;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ------------------------------------------------------------------ カバレッジの色

const setCover = StateEffect.define();
const coverLines = StateField.define({
  create: () => Decoration.none,
  update(set, tr) {
    if (tr.docChanged) {
      // 書き換えた行は、もう記録と合わない
      const touched = [];
      tr.changes.iterChanges((a, b) => { touched.push([tr.startState.doc.lineAt(a).from, b]); });
      set = set.update({ filter: (from) => !touched.some(([a, b]) => from >= a && from <= b) }).map(tr.changes);
    }
    for (const e of tr.effects) if (e.is(setCover)) set = e.value ? Decoration.set([...e.value].filter(([n]) => n <= tr.newDoc.lines).map(([n, kind]) => Decoration.line({ class: `cm-cover-${kind}`, attributes: { title: { full: '実行された行', part: '一部だけ実行された行', none: '実行されていない行' }[kind] } }).range(tr.newDoc.line(n).from))) : Decoration.none;
    return set;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const WORDS = /\b(abstract|boolean|break|byte|case|catch|char|class|continue|default|do|double|else|extends|final|finally|float|for|if|implements|import|instanceof|int|interface|long|new|null|page|private|protected|public|return|short|static|super|switch|this|throw|throws|true|false|try|var|void|while)\b|"(?:[^"\\\n]|\\.)*"|\/\/[^\n%]*/g;
function jspDecorations(doc) {
  const text = doc.toString();
  const list = [];
  for (const m of text.matchAll(/<%(--[\s\S]*?--%>|[@=!]?)([\s\S]*?)%>|<%--[\s\S]*?--%>/g)) {
    const end = m.index + m[0].length;
    if (m[0].startsWith('<%--')) { list.push(Decoration.mark({ class: 'jsp-comment' }).range(m.index, end)); continue; }
    const open = m.index + 2 + (m[1]?.length ?? 0);
    list.push(Decoration.mark({ class: 'jsp-delimiter' }).range(m.index, open));
    if (end - 2 > open) {
      list.push(Decoration.mark({ class: 'jsp-code' }).range(open, end - 2));
      for (const w of text.slice(open, end - 2).matchAll(WORDS)) list.push(Decoration.mark({ class: w[0][0] === '"' ? 'jsp-string' : w[0][0] === '/' ? 'jsp-comment' : 'jsp-keyword' }).range(open + w.index, open + w.index + w[0].length));
    }
    list.push(Decoration.mark({ class: 'jsp-delimiter' }).range(end - 2, end));
  }
  return Decoration.set(list, true);
}
const jspField = StateField.define({
  create: (state) => jspDecorations(state.doc),
  update: (set, tr) => (tr.docChanged ? jspDecorations(tr.newDoc) : set),
  provide: (f) => EditorView.decorations.from(f),
});

function language(path) {
  const ext = path.split('.').pop().toLowerCase();
  switch (ext) {
    case 'java': return CM.java();
    case 'jsp': case 'jspf': case 'tag': return [CM.html({ matchClosingTags: false }), jspField];
    case 'html': case 'htm': return CM.html();
    case 'css': return CM.css();
    case 'js': case 'mjs': case 'cjs': case 'jsx': return CM.javascript({ jsx: true });
    case 'ts': case 'mts': case 'cts': return CM.javascript({ typescript: true });
    case 'tsx': return CM.javascript({ jsx: true, typescript: true });
    case 'json': return CM.javascript();
    case 'xml': case 'tld': case 'xsd': case 'svg': case 'project': case 'classpath': case 'component': return CM.xml();
    case 'sql': return CM.sql({ dialect: CM.MySQL, upperCaseKeywords: true });
    default: return [];
  }
}

/** app.js・build.js などが入れる処理 */
export const hooks = { save: async () => {}, changed: () => {}, commands: {}, menu: () => [] };

export class TextEditor {
  kind = 'text';
  #theme = new CM.Compartment();
  #quiet = false;

  constructor(path) {
    this.path = path;
    this.id = 'file:' + path;
    this.saved = workspace.read(path);
    const isJava = path.endsWith('.java');
    const points = (prefs.get('breakpoints')[path] ?? []);
    const command = (name) => () => { hooks.commands[name]?.(); return true; };
    this.element = h('div.editor');
    const extensions = [
      isJava ? [
        breakpointField,
        CM.gutter({
          class: 'cm-breakpoints', markers: (v) => v.state.field(breakpointField), initialSpacer: () => DOT,
          domEventHandlers: {
            dblclick: (view, line) => { this.toggleBreakpoint(line.from); return true; },
            contextmenu: (view, line, e) => {
              e.preventDefault();
              showMenu([{ label: 'ブレークポイントの切り替え(G)', key: 'Ctrl+Shift+B', run: () => this.toggleBreakpoint(line.from) }], e.clientX, e.clientY);
              return true;
            },
          },
        }),
      ] : [],
      CM.lintGutter(), CM.lineNumbers({
        domEventHandlers: { dblclick: (view, line) => { if (isJava) this.toggleBreakpoint(line.from); return isJava; } },
      }), CM.foldGutter(), currentLine, coverLines, CM.highlightSpecialChars(), CM.history(), CM.drawSelection(), EditorState.allowMultipleSelections.of(true), CM.indentOnInput(), CM.bracketMatching(), CM.closeBrackets(), CM.rectangularSelection(), CM.highlightActiveLine(), CM.highlightActiveLineGutter(), CM.highlightSelectionMatches(), CM.search({ top: true }),
      EditorState.tabSize.of(4), CM.indentUnit.of('\t'), EditorState.phrases.of(PHRASES),
      CM.autocompletion({ activateOnTyping: prefs.get('autoActivate'), override: isJava ? [(c) => complete(this, c)] : undefined, maxRenderedOptions: 200, icons: false,
        addToOptions: isJava ? [{ render: (c) => icon({ method: 'method', field: 'field', variable: 'variable', class: 'class', keyword: 'frame', template: 'text' }[c.type] ?? 'text'), position: 20 }] : [] }),
      CM.keymap.of([
        { key: 'Ctrl-Shift-b', run: () => { if (isJava) this.toggleBreakpoint(this.view.state.doc.lineAt(this.view.state.selection.main.head).from); return true; } },
        { key: 'Mod-Shift-f', run: command('format') }, { key: 'Mod-Shift-o', run: command('organizeImports') }, { key: 'Mod-1', run: command('quickFix') }, { key: 'F3', run: command('openDeclaration') },
        { key: 'Mod-d', run: CM.deleteLine }, { key: 'Mod-/', run: CM.toggleComment }, { key: 'Mod-Shift-c', run: CM.toggleComment }, { key: 'Mod-l', run: command('goToLine') }, { key: 'Mod-Enter', run: command('ctrlEnter') }, { key: 'Ctrl-Space', run: CM.startCompletion },
        ...CM.closeBracketsKeymap, ...CM.searchKeymap, ...CM.historyKeymap, ...CM.foldKeymap, ...CM.completionKeymap, CM.indentWithTab, ...CM.defaultKeymap,
      ]),
      // 補完で入った ) に重ねて ) を打ったら、2つにせず通り越す
      EditorView.inputHandler.of((view, from, to, text) => {
        if (text !== ')' || from !== to || view.state.sliceDoc(from, from + 1) !== ')') return false;
        const l = view.state.doc.lineAt(from).text;
        if (l.split('(').length !== l.split(')').length) return false;
        view.dispatch({ selection: { anchor: from + 1 } });
        return true;
      }),
      language(path), this.#theme.of(this.#style()),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) this.#changed();
        if (u.docChanged || u.selectionSet) hooks.cursor?.(this);
        if (isJava && (u.docChanged || u.transactions.some((x) => x.effects.some((e) => e.is(toggleBreakpoint))))) this.#storeBreakpoints();
      }),
      EditorView.domEventHandlers({
        contextmenu: (e, view) => {
          if (e.target.closest('.cm-gutters')) return false;
          e.preventDefault();
          const at = view.posAtCoords({ x: e.clientX, y: e.clientY });
          const s = view.state.selection.main;
          if (at !== null && (at < s.from || at > s.to)) view.dispatch({ selection: { anchor: at } });
          showMenu(hooks.menu(this), e.clientX, e.clientY);
          return true;
        },
        mousedown: (e, view) => {
          if (!(e.ctrlKey || e.metaKey) || e.button) return false;
          const at = view.posAtCoords({ x: e.clientX, y: e.clientY });
          if (at === null) return false;
          view.dispatch({ selection: { anchor: at } });
          hooks.commands.openDeclaration?.();
          return true;
        },
      }),
    ];
    const text = this.saved ?? '';
    this.view = new EditorView({ parent: this.element, state: EditorState.create({ doc: text, extensions }) });
    const lines = points.filter((n) => n <= this.view.state.doc.lines);
    const covered = hooks.coverage?.(path);
    if (covered) this.cover(covered);
    if (isJava && lines.length) this.view.dispatch({ effects: lines.map((n) => toggleBreakpoint.of(this.view.state.doc.line(n).from)) });
  }

  get title() { return baseName(this.path); }
  get icon() { return fileIcon(this.path); }
  get tooltip() { return this.path; }
  /** 行 → full | part | none。null で消す（js/coverage.js） */
  cover(lines) { this.view.dispatch({ effects: setCover.of(lines) }); }

  get text() { return this.view.state.doc.toString(); }
  get dirty() { return this.wasDirty === true; }

  #style() {
    const dark = prefs.get('theme') === 'dark';
    return [EditorView.theme({ '&': { fontSize: prefs.get('fontSize') + 'px' } }, { dark }), CM.syntaxHighlighting(dark ? DARK : LIGHT, { fallback: true })];
  }

  restyle() { this.view.dispatch({ effects: this.#theme.reconfigure(this.#style()) }); }

  #changed() {
    if (this.#quiet) return;
    const dirty = this.text !== this.saved;
    if (dirty !== this.dirty) { this.wasDirty = dirty; workbench.renderEditors(); }
    hooks.changed(this);
  }

  #storeBreakpoints() {
    const lines = this.breakpoints;
    const all = { ...prefs.get('breakpoints') };
    if (String(all[this.path] ?? '') === String(lines)) return;
    if (lines.length) all[this.path] = lines; else delete all[this.path];
    prefs.set('breakpoints', all);
  }

  get breakpoints() {
    const lines = [];
    this.view.state.field(breakpointField, false)?.between(0, this.view.state.doc.length, (from) => { lines.push(this.view.state.doc.lineAt(from).number); });
    return lines;
  }

  toggleBreakpoint(from) { this.view.dispatch({ effects: toggleBreakpoint.of(from) }); }
  toggleBreakpointLine(n) { if (n <= this.view.state.doc.lines) this.toggleBreakpoint(this.view.state.doc.line(n).from); }

  /** 外からの変更（インポートの編成・ファイルの書き換え）。違う部分だけを差し替えて、カーソルを保つ */
  replace(text, saved = false) {
    const old = this.text;
    if (text !== old) {
      let a = 0;
      while (a < old.length && a < text.length && old[a] === text[a]) a++;
      let b = 0;
      while (b < old.length - a && b < text.length - a && old[old.length - 1 - b] === text[text.length - 1 - b]) b++;
      if (saved) this.saved = text;
      this.view.dispatch({ changes: { from: a, to: old.length - b, insert: text.slice(a, text.length - b) } });
    }
    if (saved) this.markSaved(text);
  }

  markSaved(text) {
    this.saved = text;
    this.wasDirty = this.text !== text;
    workbench.renderEditors();
  }

  save() { return hooks.save(this); }
  focus() { this.view.focus(); }
  shown() { this.view.requestMeasure(); hooks.cursor?.(this); }
  closed() { this.view.destroy(); }

  /** 行（1〜）・桁へ移動する */
  reveal(line, column = 0, select = 0) {
    const l = this.view.state.doc.line(Math.max(1, Math.min(line, this.view.state.doc.lines)));
    const at = Math.min(l.from + column, l.to);
    this.view.dispatch({ selection: { anchor: at, head: Math.min(at + select, l.to) }, effects: EditorView.scrollIntoView(at, { y: 'center' }) });
    this.view.focus();
  }

  revealOffset(from, to = from) {
    const n = this.view.state.doc.length;
    this.view.dispatch({ selection: { anchor: Math.min(from, n), head: Math.min(to, n) }, effects: EditorView.scrollIntoView(Math.min(from, n), { y: 'center' }) });
    this.view.focus();
  }

  setRunning(line) {
    this.view.dispatch({ effects: setCurrent.of(line) });
    if (line) this.view.dispatch({ effects: EditorView.scrollIntoView(this.view.state.doc.line(Math.min(line, this.view.state.doc.lines)).from, { y: 'center' }) });
  }

  setProblems(problems) {
    const n = this.view.state.doc.length;
    const list = problems.map((p) => {
      let from = Math.min(p.start ?? 0, n);
      let to = Math.min(Math.max(p.end ?? from, from), n);
      if (from === to) {
        const word = this.view.state.wordAt(from);
        if (word) ({ from, to } = word); else if (from > 0) from--;
      }
      return { from, to, severity: p.error ? 'error' : 'warning', message: p.message };
    });
    this.view.dispatch(CM.setDiagnostics(this.view.state, list));
    const marker = problems.some((p) => p.error) ? 'error' : problems.length ? 'warning' : '';
    if (marker !== (this.marker ?? '')) { this.marker = marker; workbench.renderEditors(); }
  }
}

/** 画像の表示だけ・中身の分からないファイル */
export class BinaryEditor {
  kind = 'binary';
  dirty = false;
  constructor(path) {
    this.path = path;
    this.id = 'file:' + path;
    const data = toBytes(workspace.read(path));
    const type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon' }[path.split('.').pop().toLowerCase()];
    if (type) this.url = URL.createObjectURL(new Blob([data], { type }));
    this.element = h('div.binary', { tabindex: '-1' }, type ? h('img', { src: this.url, alt: baseName(path) }) : h('p', {}, `${baseName(path)}（${data.length.toLocaleString()} バイト）は、このエディタでは開けない種類のファイルです。`));
  }
  get title() { return baseName(this.path); }
  get icon() { return fileIcon(this.path); }
  closed() { if (this.url) URL.revokeObjectURL(this.url); }
}

export function openFile(path) {
  const now = workbench.editors.find((e) => e.path === path);
  if (now) { workbench.activate(now); return now; }
  if (!workspace.isFile(path)) return null;
  const e = typeof workspace.read(path) === 'string' ? new TextEditor(path) : new BinaryEditor(path);
  workbench.open(e);
  if (e.kind === 'text') hooks.opened?.(e);
  return e;
}

export const textEditors = () => workbench.editors.filter((e) => e.kind === 'text');
/** 保存していない内容も含めた、いまの中身 */
export const currentText = (path) => textEditors().find((e) => e.path === path)?.text ?? workspace.read(path);
export const overrides = () => new Map(textEditors().filter((e) => e.dirty).map((e) => [e.path, e.text]));

const PHRASES = { Find: '検索', Replace: '置換', next: '次へ', previous: '前へ', all: 'すべて選択', 'match case': '大/小文字を区別', 'by word': '単語単位', regexp: '正規表現', replace: '置換', 'replace all': 'すべて置換', close: '閉じる', 'No diagnostics': '問題はありません', Diagnostics: '問題', 'Fold line': '折りたたむ', 'Unfold line': '展開する', 'Folded lines': '折りたたまれた行', 'Go to line': '行へ移動', go: '移動' };
