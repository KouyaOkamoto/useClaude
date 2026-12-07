// CodeMirror 6 のエディタ。「AI断ち」モードでは補完を外し、貼り付けとドロップを止める。
// 括弧の自動補完（closeBrackets）はどちらのモードでも有効。
import {
  EditorView, EditorState, Compartment, StateEffect, StateField, Decoration, keymap,
  lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection,
  defaultKeymap, history, historyKeymap, indentWithTab,
  indentOnInput, bracketMatching, syntaxHighlighting, defaultHighlightStyle, indentUnit,
  autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap, completeAnyWord,
  searchKeymap, highlightSelectionMatches, java, sql, PostgreSQL, oneDark,
} from '../vendor/codemirror.js';

// ふだんのモードの補完候補（キーワードとよく使う API）。文書中の単語も候補に出す
const WORDS = [
  'abstract', 'boolean', 'break', 'case', 'catch', 'char', 'class', 'continue', 'default', 'double', 'else', 'enum',
  'extends', 'final', 'finally', 'float', 'for', 'if', 'implements', 'import', 'instanceof', 'int', 'interface', 'long',
  'new', 'null', 'private', 'protected', 'public', 'record', 'return', 'sealed', 'permits', 'static', 'super', 'switch',
  'this', 'throw', 'throws', 'try', 'var', 'void', 'while', 'yield', 'true', 'false',
  'String', 'StringBuilder', 'Integer', 'Long', 'Double', 'Character', 'Boolean', 'Math', 'Object', 'System',
  'List', 'ArrayList', 'LinkedList', 'Map', 'HashMap', 'TreeMap', 'LinkedHashMap', 'Set', 'HashSet', 'TreeSet',
  'LinkedHashSet', 'Deque', 'ArrayDeque', 'Queue', 'Collections', 'Arrays', 'Objects', 'Optional',
  'IllegalArgumentException', 'IllegalStateException', 'RuntimeException', 'Exception',
  'length', 'charAt', 'substring', 'indexOf', 'equals', 'toLowerCase', 'toUpperCase', 'trim', 'split', 'append',
  'toString', 'valueOf', 'parseInt', 'size', 'isEmpty', 'contains', 'containsKey', 'getOrDefault', 'merge',
  'computeIfAbsent', 'entrySet', 'keySet', 'values', 'getKey', 'getValue', 'push', 'pop', 'peek', 'offer', 'poll',
  'println', 'print', 'printf',
];
const keywordSource = (ctx) => {
  const w = ctx.matchBefore(/[A-Za-z_]\w*/);
  if (!w || (w.from === w.to && !ctx.explicit)) return null;
  return { from: w.from, options: WORDS.map((label) => ({ label, type: /^[A-Z]/.test(label) ? 'class' : 'keyword' })), validFor: /^\w*$/ };
};

// エラー行の印
const setErrorLines = StateEffect.define();
const errorLines = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(setErrorLines)) {
        const marks = [];
        for (const n of [...new Set(e.value)].sort((a, b) => a - b)) {
          if (n >= 1 && n <= tr.state.doc.lines) marks.push(Decoration.line({ class: 'cm-error-line' }).range(tr.state.doc.line(n).from));
        }
        deco = Decoration.set(marks);
      }
    }
    // 書き換えたら印を消す
    return tr.docChanged ? Decoration.none : deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function aiFreeExtensions(onBlocked) {
  return [
    // 貼り付け・ドロップの入力を、どの経路から来ても止める（右クリックの貼り付け、Ctrl+V、ドラッグ）
    EditorState.transactionFilter.of((tr) => {
      if (tr.isUserEvent('input.paste') || tr.isUserEvent('input.drop')) {
        onBlocked?.();
        return [];
      }
      return tr;
    }),
    EditorView.domEventHandlers({
      paste(e) { e.preventDefault(); onBlocked?.(); return true; },
      drop(e) { e.preventDefault(); onBlocked?.(); return true; },
    }),
  ];
}

// SQL の補完候補（PostgreSQL のキーワードは lang-sql が出す。ここでは文書中の単語を足す）
const normalExtensions = (language) => [
  language === 'sql'
    ? autocompletion({ activateOnTyping: true })
    : autocompletion({ override: [keywordSource, completeAnyWord], activateOnTyping: true }),
  keymap.of(completionKeymap),
];

/** language: 'java'（既定）| 'sql'（PostgreSQL の方言）。schema（{テーブル名: [列名…]}）を渡すと SQL の補完に出る */
export function createEditor(parent, { doc, readOnly = false, aiFree = false, onChange, onBlocked, onRun, language = 'java', schema }) {
  const mode = new Compartment();
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        drawSelection(),
        indentOnInput(),
        indentUnit.of('    '),
        bracketMatching(),
        closeBrackets(),
        highlightSelectionMatches(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        language === 'sql' ? sql({ dialect: PostgreSQL, schema, upperCaseKeywords: true }) : java(),
        language === 'sql' ? PostgreSQL.language.data.of({ autocomplete: completeAnyWord }) : [],
        errorLines,
        keymap.of([
          { key: 'Mod-Enter', run: () => { onRun?.(); return true; } },
          ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab,
        ]),
        mode.of(readOnly ? [] : aiFree ? aiFreeExtensions(onBlocked) : normalExtensions(language)),
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
        EditorView.updateListener.of((u) => { if (u.docChanged) onChange?.(u.state.doc.toString()); }),
        EditorView.contentAttributes.of({ spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off', 'aria-label': language === 'sql' ? 'SQL' : 'Java のコード' }),
        dark ? oneDark : [],
      ],
    }),
  });

  return {
    view,
    get code() { return view.state.doc.toString(); },
    setCode(code) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: code } });
    },
    setAiFree(on) {
      if (readOnly) return;
      view.dispatch({ effects: mode.reconfigure(on ? aiFreeExtensions(onBlocked) : normalExtensions(language)) });
    },
    markErrors(lines) {
      view.dispatch({ effects: setErrorLines.of(lines) });
    },
    goto(line, col = 1) {
      if (line < 1 || line > view.state.doc.lines) return;
      const l = view.state.doc.line(line);
      const pos = Math.min(l.from + Math.max(0, col - 1), l.to);
      view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
      view.focus();
    },
    lineText(line) {
      return line >= 1 && line <= view.state.doc.lines ? view.state.doc.line(line).text : '';
    },
    focus() { view.focus(); },
    destroy() { view.destroy(); },
  };
}
