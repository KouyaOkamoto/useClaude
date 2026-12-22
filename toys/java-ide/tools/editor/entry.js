// vendor/codemirror.js の元。使う部品だけを1ファイルにまとめる（build.sh）
export { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, Decoration, gutter, GutterMarker, highlightSpecialChars, rectangularSelection } from '@codemirror/view';
export { EditorState, Compartment, StateEffect, StateField, RangeSet, EditorSelection } from '@codemirror/state';
export { defaultKeymap, history, historyKeymap, indentWithTab, toggleComment, deleteLine, undo, redo, selectAll, undoDepth } from '@codemirror/commands';
export { indentOnInput, bracketMatching, syntaxHighlighting, HighlightStyle, indentUnit, foldGutter, foldKeymap, syntaxTree, ensureSyntaxTree, indentRange } from '@codemirror/language';
export { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap, completeAnyWord, startCompletion, snippetCompletion, snippet } from '@codemirror/autocomplete';
export { searchKeymap, highlightSelectionMatches, openSearchPanel, search } from '@codemirror/search';
export { linter, setDiagnostics, lintGutter } from '@codemirror/lint';
export { java } from '@codemirror/lang-java';
export { html } from '@codemirror/lang-html';
export { css } from '@codemirror/lang-css';
export { xml } from '@codemirror/lang-xml';
export { javascript } from '@codemirror/lang-javascript';
export { sql, MySQL } from '@codemirror/lang-sql';
export { tags } from '@lezer/highlight';
