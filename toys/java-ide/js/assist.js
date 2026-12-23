// コード補完・インポートの編成・整形・クイック・フィックス。型の情報はすべて javac（java/src/ide/Assist.java）から得る。
import * as CM from '../vendor/codemirror.js';
import { java } from './java.js';
import { workspace, baseName } from './workspace.js';
import { h, dialog, toast } from './ui.js';
import * as editor from './editor.js';

const KEYWORDS = 'abstract assert boolean break byte case catch char class continue default do double else enum extends final finally float for if implements import instanceof int interface long new null package private protected public record return short static super switch synchronized this throw throws true false try var void volatile while'.split(' ');
const TEMPLATES = [
  ['sysout', '標準出力に表示', 'System.out.println(${});'], ['syso', '標準出力に表示', 'System.out.println(${});'], ['syserr', '標準エラーに表示', 'System.err.println(${});'],
  ['main', 'main メソッド', 'public static void main(String[] args) {\n\t${}\n}'], ['for', '配列・回数の繰り返し', 'for (int ${i} = 0; ${i} < ${n}; ${i}++) {\n\t${}\n}'], ['foreach', '拡張 for 文', 'for (${String} ${item} : ${list}) {\n\t${}\n}'],
  ['if', 'if 文', 'if (${condition}) {\n\t${}\n}'], ['ifelse', 'if else 文', 'if (${condition}) {\n\t${}\n} else {\n\t\n}'], ['while', 'while 文', 'while (${condition}) {\n\t${}\n}'], ['switch', 'switch 文', 'switch (${key}) {\ncase ${value}:\n\t${}\n\tbreak;\n\ndefault:\n\tbreak;\n}'],
  ['try', 'try catch ブロック', 'try {\n\t${}\n} catch (${Exception} e) {\n\te.printStackTrace();\n}'], ['trywith', 'try-with-resources', 'try (${resource}) {\n\t${}\n} catch (${Exception} e) {\n\te.printStackTrace();\n}'],
];

// JUnit 5 の Assertions のメソッド。static インポートで使う
const ASSERTIONS = 'assertAll assertArrayEquals assertDoesNotThrow assertEquals assertFalse assertInstanceOf assertIterableEquals assertLinesMatch assertNotEquals assertNotNull assertNotSame assertNull assertSame assertThrows assertThrowsExactly assertTimeout assertTimeoutPreemptively assertTrue fail'.split(' ');
const ASSERTION_CLASS = 'org.junit.jupiter.api.Assertions';
const JUNIT_TEMPLATES = [['test', 'テスト・メソッド (JUnit 5)', '@Test\nvoid ${name}() {\n\t${}\n}']];
const usesJUnit = (project) => workspace.project(project).junit;

/** JUnit を使うかどうか → 表 */
const typeTables = new Map();
/** 単純名 → [完全修飾名]。JDK とサーブレットの分は一度だけ取る */
async function typeNames(project) {
  const junit = usesJUnit(project);
  if (!typeTables.has(junit)) typeTables.set(junit, await java.types(junit).then((m) => {
    const out = new Map();
    for (const [p, names] of Object.entries(m)) if (Array.isArray(names)) for (const n of names) (out.get(n) ?? out.set(n, []).get(n)).push(`${p}.${n}`);
    return out;
  }));
  const typeTable = typeTables.get(junit);
  const all = new Map(typeTable);
  for (const [name, full] of projectTypes(project)) all.set(name, [full, ...(typeTable.get(name) ?? [])]);
  return all;
}

export const packageOf = (path) => {
  const s = workspace.sourceOf(path);
  return s ? path.slice(s.length + 1).split('/').slice(0, -1).join('.') : '';
};
export const projectTypes = (project) => workspace.javaFiles(project).filter((f) => !/(package|module)-info\.java$/.test(f)).map((f) => {
  const name = baseName(f).slice(0, -5);
  const p = packageOf(f);
  return [name, p ? `${p}.${name}` : name];
});

/** 文字列とコメントを空白にする（長さは変えない） */
export const blank = (code) => code.replace(/"""[\s\S]*?"""|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, ' '));

let cache = null;
export async function complete(ed, context) {
  const word = context.matchBefore(/[\w$]*/);
  const before = context.state.sliceDoc(Math.max(0, word.from - 1), word.from);
  const member = before === '.';
  if (!context.explicit && !member && word.to - word.from < 1) return null;
  if (!context.explicit && /^\d/.test(word.text)) return null;
  const code = context.state.doc.toString();
  if (blank(code.slice(0, context.pos) + 'x').slice(-1) !== 'x') return null; // 文字列・コメントの中
  const line = context.state.doc.lineAt(context.pos).text;
  if (/^\s*package\b/.test(line)) return null;
  if (java.state !== 'ready') return context.explicit ? { from: word.from, options: [{ label: 'Java を準備中です…', apply: () => {} }] } : null;
  // 続けて打っている間、候補の絞り込みはエディタ側でやる
  if (!context.explicit) {
    await new Promise((r) => setTimeout(r, 120));
    if (context.aborted) return null;
  }
  const options = [];
  const key = ed.path + '\0' + code.slice(0, word.from) + '\0' + code.slice(word.to);
  try {
    const items = cache?.key === key ? cache.items : await java.complete(ed.path.split('/')[0], new Map([...editor.overrides(), [ed.path, code.slice(0, word.from) + code.slice(word.to)]]), ed.path, word.from);
    cache = { key, items };
    items.forEach((it, i) => options.push(option(it, code[context.pos] === '(', i)));
  } catch (e) {
    console.warn(e);
  }
  if (!member && !/^\s*import\b/.test(line)) {
    for (const k of KEYWORDS) options.push({ label: k, type: 'keyword', boost: -20 });
    const junit = usesJUnit(ed.path.split('/')[0]);
    if (junit && /^[af]/.test(word.text) && !options.some((o) => o.label === 'assertEquals')) for (const name of ASSERTIONS) options.push({ label: name, type: 'method', detail: ` - ${ASSERTION_CLASS}`, apply: (view, c, from, to) => {
      CM.snippet(`${name}(\${})`)(view, c, from, to);
      addAssertions(ed);
    } });
    for (const [name, info, text] of junit ? [...TEMPLATES, ...JUNIT_TEMPLATES] : TEMPLATES) options.push(CM.snippetCompletion(text, { label: name, detail: ' - ' + info, type: 'template', boost: name === word.text ? 60 : -10 }));
    if (/^[A-Z]/.test(word.text)) {
      const names = await typeNames(ed.path.split('/')[0]);
      const pkg = packageOf(ed.path);
      for (const [name, list] of names) {
        if (!name.toLowerCase().startsWith(word.text.toLowerCase()[0])) continue;
        for (const full of list) options.push({ label: name, type: 'class', detail: ' - ' + full.replace(/\.?\w+$/, ''), boost: (full.startsWith('java.lang.') || full.startsWith('java.util.') ? 0 : -5) + (projectBoost(full) ? 3 : 0), apply: (view, c, from, to) => {
          view.dispatch({ changes: { from, to, insert: name }, selection: { anchor: from + name.length } });
          addImport(ed, full, pkg);
        } });
      }
    }
  }
  return options.length ? { from: word.from, options, validFor: /^[\w$]*$/ } : null;
}
const projectBoost = (full) => !/^(java|javax|jakarta|org)\./.test(full);

function option(it, hasParen, index) {
  // JDK のクラスには引数の名前が入っていない（arg0 …）ので、型だけを見せる
  const unnamed = it.args?.some((a) => /^arg\d+$/.test(a));
  if (unnamed) it = { ...it, detail: it.detail.replace(/ arg\d+/g, '') };
  const o = { label: it.label, detail: (it.detail ?? '') + (it.type ? (it.kind === 'method' ? ' : ' : ' - ') + it.type : ''), type: it.kind, boost: Math.max(-9, 10 - index / 20) };
  if (it.kind !== 'method' || hasParen) return o;
  const args = it.args ?? [];
  if (unnamed) return { ...o, apply: CM.snippet(`${it.label}(\${})`) };
  return { ...o, apply: CM.snippet(`${it.label}(${args.map((a) => '${' + a + '}').join(', ')})` + (args.length ? '${}' : '')) };
}

// ------------------------------------------------------------------ インポート

const importRange = (code) => {
  const masked = blank(code);
  const list = [...masked.matchAll(/^[ \t]*import\s+(static\s+)?([\w.]+(?:\.\*)?)\s*;[ \t]*$/gm)].map((m) => ({ from: m.index, to: m.index + m[0].length, static: Boolean(m[1]), name: m[2].replace(/\s/g, '') }));
  const pkg = /^[ \t]*package\s+[\w.]+\s*;[ \t]*$/m.exec(masked);
  return { list, after: pkg ? pkg.index + pkg[0].length : 0, hasPackage: Boolean(pkg), masked };
};

export function addImport(ed, full, pkg = packageOf(ed.path)) {
  const from = full.replace(/\.?\w+$/, '');
  if (from === 'java.lang' || from === pkg || !from) return;
  const code = ed.text;
  const { list, after, hasPackage } = importRange(code);
  if (list.some((i) => !i.static && (i.name === full || i.name === from + '.*'))) return;
  const next = list.find((i) => i.static || order(i.name, full) > 0);
  const last = list[list.length - 1];
  const change = next ? { from: next.from, insert: `import ${full};\n` } : last ? { from: last.to, insert: `\nimport ${full};` } : { from: after, insert: (hasPackage ? '\n\n' : '') + `import ${full};` + (hasPackage ? '' : '\n\n') };
  ed.view.dispatch({ changes: change });
}

function addAssertions(ed) {
  const { list, after, hasPackage } = importRange(ed.text);
  if (list.some((i) => i.static && i.name === ASSERTION_CLASS + '.*')) return;
  const line = `import static ${ASSERTION_CLASS}.*;`;
  ed.view.dispatch({ changes: list.length ? { from: list[0].from, insert: line + (list[0].static ? '\n' : '\n\n') } : { from: after, insert: (hasPackage ? '\n\n' : '') + line + (hasPackage ? '' : '\n\n') } });
}

const GROUPS = ['java', 'javax', 'jakarta', 'org', 'com'];
const group = (n) => { const i = GROUPS.indexOf(n.split('.')[0]); return i < 0 ? 9 : i; };
const order = (a, b) => group(a) - group(b) || (a < b ? -1 : a > b ? 1 : 0);

/** インポートの編成（Ctrl+Shift+O）: 使っていないものを消し、足りないものを足し、並べ直す */
export async function organizeImports(ed, ask = true) {
  const code = ed.text;
  const { list, after, hasPackage, masked } = importRange(code);
  const body = masked.slice(Math.max(after, ...list.map((i) => i.to), 0));
  const used = new Set([...body.matchAll(/(?<![\w.$])[A-Z]\w*/g)].map((m) => m[0]));
  const lower = new Set([...body.matchAll(/(?<![\w.$])[a-z_]\w*/g)].map((m) => m[0]));
  const declared = new Set([...body.matchAll(/\b(?:class|interface|enum|record)\s+(\w+)/g)].map((m) => m[1]));
  for (const m of body.matchAll(/<\s*([A-Z])\s*(?:extends\b[^>]*)?(?:,\s*([A-Z])\s*)?>/g)) { declared.add(m[1]); if (m[2]) declared.add(m[2]); }
  const pkg = packageOf(ed.path);
  const project = ed.path.split('/')[0];
  const keep = new Set();
  const statics = new Set();
  for (const i of list) {
    const simple = i.name.split('.').pop();
    if (i.static) { if (simple === '*' || used.has(simple) || lower.has(simple)) statics.add(i.name); } else if (simple === '*') keep.add(i.name);
    else if (used.has(simple)) { keep.add(i.name); used.delete(simple); }
  }
  const names = await typeNames(project);
  const stars = [...keep].filter((n) => n.endsWith('.*')).map((n) => n.slice(0, -2));
  const samePackage = new Set(projectTypes(project).filter(([n, f]) => f === (pkg ? `${pkg}.${n}` : n)).map(([n]) => n));
  for (const n of used) {
    if (declared.has(n) || samePackage.has(n)) continue;
    let c = (names.get(n) ?? []).filter((f) => f.includes('.'));
    if (!c.length || c.some((f) => f.startsWith('java.lang.') && !f.startsWith('java.lang.reflect')) || c.some((f) => stars.includes(f.replace(/\.\w+$/, '')))) continue;
    if (c.length > 1) {
      if (!ask) continue;
      const choice = await choose('インポートの編成', `${n} をどこからインポートしますか？`, c);
      if (!choice) return false;
      c = [choice];
    }
    keep.add(c[0]);
  }
  // assertEquals などを、インポートせずに使っている
  const calls = new Set([...body.matchAll(/(?<![\w.$])([a-z]\w*)\s*\(/g)].map((m) => m[1]).filter((n) => ASSERTIONS.includes(n)));
  if (usesJUnit(project) && [...calls].some((n) => !statics.has(`${ASSERTION_CLASS}.${n}`) && !new RegExp(`[\\w>\\]]\\s+(?<!\\b(?:return|else|throw)\\s+)${n}\\s*\\(`).test(body))) statics.add(ASSERTION_CLASS + '.*');
  const sorted = [...keep].sort(order);
  const lines = [];
  sorted.forEach((n, i) => { if (i && group(n) !== group(sorted[i - 1])) lines.push(''); lines.push(`import ${n};`); });
  if (statics.size) lines.unshift(...[...statics].sort().map((n) => `import static ${n};`), ...(lines.length ? [''] : []));
  let from = after;
  let to = after;
  if (list.length) { from = list[0].from; to = list[list.length - 1].to; }
  // 間にコメントなどが挟まっていたら、それは消さない
  const between = code.slice(from, to).replace(/^[ \t]*import\s+[^;]+;[ \t]*$/gm, '').trim();
  let block = lines.join('\n');
  if (between) block = between + '\n' + block;
  let next;
  if (list.length) next = code.slice(0, from) + block + (block ? code.slice(to) : code.slice(to).replace(/^\s*\n/, ''));
  else if (!block) return true;
  else next = code.slice(0, after) + (hasPackage ? '\n\n' : '') + block + (hasPackage ? '' : '\n\n') + code.slice(after);
  ed.replace(next);
  return true;
}

export function choose(title, message, options) {
  const s = h('select', { size: Math.min(10, Math.max(3, options.length)), class: 'choices' }, options.map((o, i) => h('option', { value: String(i), selected: i === 0 }, o.label ?? o)));
  const pick = () => options[Number(s.value)] ?? options[0];
  const p = dialog({ title, content: [h('p', {}, message), s], buttons: [{ label: 'OK', primary: true, value: pick }, { label: 'キャンセル', value: null }] });
  s.addEventListener('dblclick', () => s.closest('dialog').closeWith(pick()));
  return p;
}

// ------------------------------------------------------------------ 整形

/** ソースのフォーマット（Ctrl+Shift+F）。字下げ・波かっこ・演算子の前後の空白・行末の空白をそろえる */
export function format(ed) {
  const { view } = ed;
  if (ed.path.endsWith('.java')) ed.replace(spaces(ed.text));
  const doc = view.state.doc;
  CM.ensureSyntaxTree(view.state, doc.length, 1000);
  view.dispatch({ changes: CM.indentRange(view.state, 0, doc.length) });
  const text = ed.text.replace(/[ \t]+$/gm, '');
  if (!/\.(md|jsp)$/.test(ed.path)) ed.replace(text.replace(/\n{3,}/g, '\n\n').replace(/\s*$/, '\n'));
}

function spaces(code) {
  const keep = [];
  const safe = code.replace(/"""[\s\S]*?"""|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (s) => `\u0001${keep.push(s) - 1}\u0002`);
  return safe
    .replace(/[ \t]*\n[ \t]*\{/g, ' {') // 波かっこは行末に
    .replace(/\)[ \t]*\{/g, ') {').replace(/\b(if|for|while|switch|catch|synchronized|try)[ \t]*\(/g, '$1 (').replace(/\}[ \t]*\n?[ \t]*(else|catch|finally)\b/g, '} $1').replace(/\b(else|try|finally|do)[ \t]*\{/g, '$1 {')
    .replace(/[ \t]*,[ \t]*(?=\S)/g, ', ').replace(/[ \t]+;/g, ';').replace(/;[ \t]*(?=[^\s;)\u0001])/g, '; ').replace(/;[ \t]*\}/g, ';\n}')
    .replace(/(\S)[ \t]*(\+=|-=|\*=|\/=|%=|&=|\|=|\^=|==|!=|<=|>=|&&|\|\||->)[ \t]*(?=\S)/g, '$1 $2 ').replace(/([\w)\]"\u0002])[ \t]*(?<![=!<>+\-*/%&|^])=(?!=)[ \t]*(?=\S)/g, '$1 = ')
    .replace(/([\w)\]\u0002])[ \t]*([*/%])[ \t]*(?=[\w(\u0001])/g, '$1 $2 ').replace(/([\w)\]\u0002])[ \t]*(?<!\+)\+(?![+=])[ \t]*(?=[\w("\u0001-])/g, '$1 + ')
    .replace(/(\w)[ \t]*<[ \t]*(\d|[a-z][\w.]*[ \t]*(?:;|&&|\|\||\)))/g, '$1 < $2')
    .replace(/(import[ \t]+[\w.]+)[ \t]*\*[ \t]*/g, '$1*')
    .replace(/\u0001(\d+)\u0002/g, (all, i) => keep[i]);
}

// ------------------------------------------------------------------ クイック・フィックス（Ctrl+1）

export async function quickFix(ed, problems) {
  const pos = ed.view.state.selection.main.head;
  const line = ed.view.state.doc.lineAt(pos);
  const here = problems.filter((p) => p.line === line.number);
  const p = here.find((x) => pos >= x.start && pos <= x.end) ?? here[0];
  const fixes = [];
  if (p) {
    const word = ed.view.state.wordAt(Math.min(p.start, ed.view.state.doc.length));
    const name = word ? ed.view.state.sliceDoc(word.from, word.to) : '';
    const project = ed.path.split('/')[0];
    if (!usesJUnit(project) && (/doesnt\.exist/.test(p.code) && /org\.junit/.test(p.message + line.text) || /cant\.resolve/.test(p.code) && (ASSERTIONS.includes(name) || /^@(Test|BeforeEach|AfterEach|BeforeAll|AfterAll|DisplayName|ParameterizedTest)\b/.test(line.text.trim())))) fixes.push({ label: 'JUnit 5 ライブラリーをビルド・パスに追加します', run: () => editor.hooks.commands.addJUnit() });
    if (usesJUnit(project) && /cant\.resolve/.test(p.code) && ASSERTIONS.includes(name)) fixes.push({ label: `'${ASSERTION_CLASS}.*' の static インポートを追加します`, run: () => addAssertions(ed) });
    if (/cant\.resolve/.test(p.code) && /^[A-Z]/.test(name)) for (const full of (await typeNames(ed.path.split('/')[0])).get(name) ?? []) if (full.includes('.')) fixes.push({ label: `'${name}' をインポートします (${full.replace(/\.\w+$/, '')})`, run: () => addImport(ed, full) });
    if (/cant\.resolve/.test(p.code) && /^[a-z]/.test(name) && !/^\s*\(/.test(ed.text.slice(word.to))) fixes.push({ label: `ローカル変数 '${name}' を作成します`, run: () => {
      const indent = /^\s*/.exec(line.text)[0];
      const value = /^\s*\w+\s*=\s*([^;]+);/.exec(line.text)?.[1] ?? '';
      const type = /^"/.test(value) ? 'String' : /^\d+$/.test(value) ? 'int' : /^\d*\.\d+$/.test(value) ? 'double' : /^(true|false)$/.test(value) ? 'boolean' : 'String';
      if (value) ed.view.dispatch({ changes: { from: line.from + indent.length, insert: type + ' ' } });
      else ed.view.dispatch({ changes: { from: line.from, insert: `${indent}${type} ${name} = ${type === 'String' ? 'null' : 0};\n` } });
    } });
    if (/unreported\.exception/.test(p.code)) {
      const type = /([A-Z][\w.]*(?:Exception|Error))/.exec(p.message)?.[1]?.split('.').pop() ?? 'Exception';
      const add = async () => { for (const full of (await typeNames(ed.path.split('/')[0])).get(type) ?? []) { addImport(ed, full); break; } };
      fixes.push({ label: 'スロー宣言の追加', run: async () => {
        const masked = blank(ed.text);
        let best = null;
        for (const m of masked.matchAll(/\)\s*(throws\s+[\w.,\s]+)?\{/g)) {
          if (m.index > line.from) break;
          const head = masked.slice(masked.lastIndexOf('\n', m.index) + 1, m.index);
          if (/^\s*(?:(?:public|private|protected|static|final|abstract|synchronized)\s+)*[\w<>[\], .?]+\s+\w+\s*\(|^\s*(?:public|private|protected)\s+\w+\s*\(/.test(head) && !/^\s*(if|for|while|switch|catch|return|else|new)\b/.test(head)) best = m;
        }
        if (!best) return;
        ed.view.dispatch({ changes: best[1] ? { from: best.index + best[0].indexOf('throws') + best[1].trimEnd().length, insert: `, ${type}` } : { from: best.index + 1, insert: ` throws ${type}` } });
        await add();
      } }, { label: 'try/catch で囲む', run: async () => {
        const indent = /^\s*/.exec(line.text)[0];
        const inner = line.text.split('\n').map((l) => '\t' + l).join('\n');
        ed.view.dispatch({ changes: { from: line.from, to: line.to, insert: `${indent}try {\n${inner}\n${indent}} catch (${type} e) {\n${indent}\te.printStackTrace();\n${indent}}` } });
        await add();
      } });
    }
    if (/does\.not\.override\.abstract/.test(p.code)) toast('抽象メソッドの実装は、クラスの中で Ctrl+Space を押してメソッド名から選べます');
  }
  if (!fixes.length) { toast('提案はありません'); return; }
  const c = await choose('クイック・フィックス', p.message.split('\n')[0], fixes);
  await c?.run();
  ed.focus();
}

// ------------------------------------------------------------------ アウトラインと宣言

/** ファイルの構造。[{ kind, name, detail, from, to, modifiers, children }] */
export function structure(ed) {
  const { state } = ed.view;
  const tree = CM.ensureSyntaxTree(state, state.doc.length, 300) ?? CM.syntaxTree(state);
  const text = (n) => (n ? state.sliceDoc(n.from, n.to) : '');
  const TYPES = { ClassDeclaration: 'class', InterfaceDeclaration: 'interface', EnumDeclaration: 'enum', RecordDeclaration: 'record', AnnotationTypeDeclaration: 'annotation' };
  const visit = (node) => {
    const out = [];
    for (let n = node.firstChild; n; n = n.nextSibling) {
      const m = text(n.getChild('Modifiers')).replace(/@\w+(\([^)]*\))?/g, ' ').trim();
      const add = (kind, nameNode, detail = '', children) => { if (nameNode) out.push({ kind, name: text(nameNode), detail, from: nameNode.from, to: nameNode.to, modifiers: m, children }); };
      const params = () => {
        const list = [];
        for (let p = n.getChild('FormalParameters')?.firstChild; p; p = p.nextSibling) if (/Parameter$/.test(p.name)) list.push(text(p).replace(/\s+\w+(\s*(?:\[\])*)$/, '$1').replace(/^(final\s+|@\w+\s+)+/, ''));
        return `(${list.join(', ')})`;
      };
      if (n.name === 'ImportDeclaration') out.push({ kind: 'import', name: text(n).replace(/^import\s+|;$/g, ''), from: n.from, to: n.to });
      else if (n.name === 'PackageDeclaration') out.push({ kind: 'package', name: text(n).replace(/^package\s+|;$/g, ''), from: n.from, to: n.to });
      else if (TYPES[n.name]) add(TYPES[n.name], n.getChild('Definition'), '', visit(n.getChild({ ClassDeclaration: 'ClassBody', InterfaceDeclaration: 'InterfaceBody', EnumDeclaration: 'EnumBody', RecordDeclaration: 'ClassBody', AnnotationTypeDeclaration: 'AnnotationTypeBody' }[n.name]) ?? n));
      else if (n.name === 'MethodDeclaration') {
        const def = n.getChild('Definition');
        const type = def ? state.sliceDoc(n.getChild('Modifiers')?.to ?? n.from, def.from).trim() : '';
        add('method', def, params() + (type ? ' : ' + type : ''));
      } else if (n.name === 'ConstructorDeclaration') add('constructor', n.getChild('Definition'), params());
      else if (n.name === 'FieldDeclaration') {
        for (const d of n.getChildren('VariableDeclarator')) {
          const first = n.getChild('VariableDeclarator');
          add('field', d.getChild('Definition'), ' : ' + state.sliceDoc(n.getChild('Modifiers')?.to ?? n.from, first.from).trim());
        }
      } else if (n.name === 'EnumConstant') add('field', n.getChild('Definition') ?? n.firstChild);
      else if (n.name === 'EnumBodyDeclarations') out.push(...visit(n));
    }
    return out;
  };
  return visit(tree.topNode);
}

export function openDeclaration(ed) {
  const { state } = ed.view;
  const word = state.wordAt(state.selection.main.head);
  if (!word) return;
  const name = state.sliceDoc(word.from, word.to);
  const project = ed.path.split('/')[0];
  const file = workspace.javaFiles(project).find((f) => baseName(f) === name + '.java');
  const jump = (e) => {
    const walk = (list) => { for (const n of list) { if (n.name === name && n.kind !== 'import') return n; const c = n.children && walk(n.children); if (c) return c; } return null; };
    const n = walk(structure(e));
    if (n) e.revealOffset(n.from, n.to);
    return Boolean(n);
  };
  if (file) { jump(editor.openFile(file)); return; }
  if (ed.path.endsWith('.java')) {
    // 変数: このファイルの中で、手前にある最も近い宣言
    const isCall = /^\s*\(/.test(ed.text.slice(word.to));
    const member = state.sliceDoc(word.from - 1, word.from) === '.';
    if (!isCall && !member) {
      const masked = blank(ed.text).slice(0, word.to);
      const re = new RegExp(`(?:[\\w>\\]]\\s+)(${name})\\s*(?=[=;,:)]|$)`, 'g');
      const hits = [...masked.matchAll(re)].filter((m) => !/\b(return|new|throw|else)\s+$/.test(masked.slice(0, m.index + m[0].indexOf(name, 1))));
      const last = hits[hits.length - 1];
      if (last) { const from = last.index + last[0].lastIndexOf(name); ed.revealOffset(from, from + name.length); return; }
    }
    if (!member || /this\.$/.test(state.sliceDoc(word.from - 5, word.from))) if (jump(ed)) return;
    // ほかのクラスのメソッド・フィールド
    for (const f of workspace.javaFiles(project)) {
      if (new RegExp(`[\\w>\\]]\\s+${name}\\s*${isCall ? '\\(' : '[=;]'}`).test(blank(workspace.read(f)))) { const e = editor.openFile(f); if (jump(e)) return; }
    }
  }
  toast(`'${name}' の宣言が見つかりません（JDK のソースは入っていません）`);
}
