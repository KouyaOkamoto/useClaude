// vendor/codemirror.js の元。CodeMirror 6 から使う部品だけを1ファイルにまとめる（tools/editor/build.sh）
export { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection } from '@codemirror/view';
export { EditorState, Compartment } from '@codemirror/state';
export { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
export { indentOnInput, bracketMatching, syntaxHighlighting, defaultHighlightStyle, indentUnit, StreamLanguage } from '@codemirror/language';
export { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap, completeAnyWord } from '@codemirror/autocomplete';
export { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
export { cpp } from '@codemirror/lang-cpp';
export { csharp } from '@codemirror/legacy-modes/mode/clike';
export { oneDark } from '@codemirror/theme-one-dark';
