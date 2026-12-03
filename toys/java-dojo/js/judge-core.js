// 判定まわりの純粋なロジック。ブラウザ（app.js）と、手元での問題チェック（tools/check-problems.mjs）の両方から使う。
// DOM にも CheerpJ にも依存しない。

/** 問題の形式。データの "type" で区別する */
export const TYPES = {
  implement: { label: '実装', runnable: true, desc: '仕様を読んで実装し、隠しテストで判定' },
  predict: { label: '出力予測', runnable: false, desc: 'コードを読んで実行結果を答える' },
  bugfix: { label: 'バグ修正', runnable: true, desc: '壊れたコードを直してテストを通す' },
  refactor: { label: 'リファクタ', runnable: true, desc: 'テストを通したまま、決まりに沿って書き直す' },
};

export const HARNESS_CLASS = '__DojoTest';
const HARNESS_HEADER = [
  'import java.util.*;',
  'import java.util.function.*;',
  'import java.util.stream.*;',
  `public class ${HARNESS_CLASS} {`,
  '  public static void main(String[] args) {',
];

/** JSON では複数行の文字列を「行の配列」でも書けるようにしている。どちらでも1つの文字列にする */
export function text(v) {
  if (v == null) return '';
  return Array.isArray(v) ? v.join('\n') : String(v);
}

/** Java の文字列リテラルにする */
export function javaString(s) {
  let out = '"';
  for (const ch of String(s)) {
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else out += ch;
  }
  return out + '"';
}

/** コメントと文字列・文字リテラルを空白に置き換える（位置と改行は保つ）。決まりの判定や、クラス名探しに使う */
export function stripCommentsAndStrings(src) {
  let out = '';
  let i = 0;
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '/' && n === '/') {
      const end = src.indexOf('\n', i);
      const stop = end < 0 ? src.length : end;
      out += blank(src.slice(i, stop));
      i = stop;
    } else if (c === '/' && n === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end < 0 ? src.length : end + 2;
      out += blank(src.slice(i, stop));
      i = stop;
    } else if (c === '"' && src.startsWith('"""', i)) {
      const end = src.indexOf('"""', i + 3);
      const stop = end < 0 ? src.length : end + 3;
      out += '"' + blank(src.slice(i + 1, stop - 1)) + '"';
      i = stop;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      const stop = Math.min(j + 1, src.length);
      out += c + blank(src.slice(i + 1, stop - 1)) + (stop - 1 > i ? src[stop - 1] : '');
      i = stop;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** public なクラス名からファイル名を決める（なければ Solution.java） */
export function fileNameFor(code, fallback = 'Solution') {
  const src = stripCommentsAndStrings(code);
  const m = src.match(/\bpublic\s+(?:(?:final|abstract|sealed|non-sealed)\s+)*(?:class|interface|enum|record)\s+([A-Za-z_$][\w$]*)/);
  return (m ? m[1] : fallback) + '.java';
}

/** main を持つクラス名（実行ボタン用）。見つからなければ null */
export function mainClassOf(code) {
  const src = stripCommentsAndStrings(code);
  const idx = src.search(/\bstatic\s+(?:public\s+)?void\s+main\s*\(/);
  if (idx < 0) return null;
  const all = [...src.slice(0, idx).matchAll(/\b(?:class|interface|enum|record)\s+([A-Za-z_$][\w$]*)/g)];
  return all.length ? all.at(-1)[1] : null;
}

/** ブラウザの中では使えない・使わせないもの。見つかったら理由を返す */
export function forbidden(code) {
  const src = stripCommentsAndStrings(code);
  if (/\bSystem\s*\.\s*exit\s*\(/.test(src)) return 'System.exit は使えません（ブラウザの中の Java ごと止まってしまうため）。return で終わらせてください。';
  if (/^\s*package\s+[\w.]+\s*;/m.test(src)) return 'package 宣言は外してください。';
  if (/\bnew\s+Scanner\s*\(\s*System\s*\.\s*in\b/.test(src)) return 'この道場では標準入力は使いません。値はメソッドの引数で受け取ってください。';
  return null;
}

/** 隠しテストの Main を作る。テスト i 件目は (HARNESS_HEADER の行数 + i + 1) 行目に1行で置く */
export function buildHarness(tests) {
  const lines = [...HARNESS_HEADER];
  for (const t of tests) {
    const name = javaString(t.name);
    if (t.run != null) {
      const body = text(t.run).replace(/\s*\n\s*/g, ' ');
      lines.push(`    dojo.T.out(${name}, () -> { ${body} }, ${javaString(text(t.expected))});`);
    } else {
      const expr = text(t.expr).replace(/\s*\n\s*/g, ' ');
      lines.push(`    dojo.T.eq(${name}, () -> ${expr}, ${javaString(text(t.expected))});`);
    }
  }
  lines.push('  }', '}');
  return lines.join('\n');
}

/** 隠しテストのコンパイルエラーの行番号から、どのテストかを返す（なければ -1） */
export function testIndexOfHarnessLine(line) {
  return line - HARNESS_HEADER.length - 1;
}

/**
 * 判定のためにコンパイルするファイルの組。
 * mode: 'judge'（隠しテストを一緒にコンパイルして実行）| 'main'（ユーザーの main を実行）
 */
export function buildJob(problem, code, mode) {
  const files = [[fileNameFor(code), code]];
  if (mode === 'judge') {
    files.push([HARNESS_CLASS + '.java', buildHarness(problem.tests ?? [])]);
    return { files, mainClass: HARNESS_CLASS };
  }
  return { files, mainClass: mainClassOf(code) ?? '' };
}

/** Runner.judge に渡す形（"名前\0ソース\0…"） */
export function bundle(files) {
  return files.map(([name, src]) => name + '\u0000' + src).join('\u0000');
}

/** リファクタなどの「書き方の決まり」を確かめる。コメントと文字列の中は数えない */
export function checkRules(problem, code) {
  const src = stripCommentsAndStrings(code);
  return (problem.rules ?? []).map((r) => {
    const count = (src.match(new RegExp(r.pattern, 'g')) ?? []).length;
    const pass = (r.max == null || count <= r.max) && (r.min == null || count >= r.min);
    return { message: r.message, count, pass };
  });
}

/** 出力の比べ方: 改行コードと行末の空白、最後の改行の有無は問わない */
export function normalizeOutput(s) {
  return String(s).replace(/\r/g, '').split('\n').map((l) => l.trimEnd()).join('\n').trimEnd();
}

/** 出力予測の答え合わせ。行ごとの一致も返す（どこが違うか表示するため） */
export function checkPrediction(problem, input) {
  const want = normalizeOutput(text(problem.answer)).split('\n');
  const got = normalizeOutput(input).split('\n');
  const rows = [];
  for (let i = 0; i < Math.max(want.length, got.length); i++) {
    rows.push({ line: i + 1, expected: want[i] ?? '', actual: got[i] ?? '', pass: (want[i] ?? null) === (got[i] ?? null) });
  }
  return { pass: rows.every((r) => r.pass), rows };
}

/** 実行結果（Runner.judge の JSON）とルールから、クリアかどうかを決める */
export function verdict(problem, result, rules) {
  if (!result || result.phase !== 'run') return false;
  const tests = result.tests ?? [];
  if (tests.length === 0 || tests.length < (problem.tests ?? []).length) return false;
  return tests.every((t) => t.pass) && rules.every((r) => r.pass);
}
