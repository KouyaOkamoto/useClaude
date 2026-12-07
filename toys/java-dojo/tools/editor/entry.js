// vendor/codemirror.js の元。CodeMirror 6 から使う部品だけを1ファイルにまとめる（tools/editor/build.sh）
export { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, Decoration } from '@codemirror/view';
export { EditorState, Compartment, StateEffect, StateField } from '@codemirror/state';
export { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
export { indentOnInput, bracketMatching, syntaxHighlighting, defaultHighlightStyle, indentUnit } from '@codemirror/language';
export { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap, completeAnyWord } from '@codemirror/autocomplete';
export { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
export { java } from '@codemirror/lang-java';
export { sql, PostgreSQL } from '@codemirror/lang-sql';
export { oneDark } from '@codemirror/theme-one-dark';
