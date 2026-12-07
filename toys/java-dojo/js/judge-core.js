// 判定まわりの純粋なロジック。ブラウザ（app.js）と、手元での問題チェック（tools/check-problems.mjs）の両方から使う。
// DOM にも CheerpJ にも依存しない。
import { expectedTable, resultTable, sameTable, canonExpectedCell, canonCell, canonNumber, stripSql } from './pg.js';

/** 問題の形式。データの "type" で区別する */
export const TYPES = {
  implement: { label: '実装', runnable: true, desc: '仕様を読んで実装し、隠しテストで判定' },
  predict: { label: '出力予測', runnable: false, desc: 'コードを読んで実行結果を答える' },
  bugfix: { label: 'バグ修正', runnable: true, desc: '壊れたコードを直してテストを通す' },
  refactor: { label: 'リファクタ', runnable: true, desc: 'テストを通したまま、決まりに沿って書き直す' },
  compile: { label: 'コンパイル可否', runnable: false, desc: 'コンパイルが通るかを当て、通らないなら理由を選ぶ' },
  httpPredict: { label: 'HTTP予測', runnable: false, desc: 'リクエストとコードから、返るレスポンス（ステータス・ヘッダー・本文）を当てる' },
  sql: { label: 'SQL', runnable: false, sql: true, desc: 'SQL を書き、返る結果（表）で判定' },
  sqlPredict: { label: 'SQL結果予測', runnable: false, desc: 'SQL とテーブルの中身を読み、結果（件数や値）を当てる' },
};

/** ヒントの段階の名前（1段目は方針、2段目は使う API、3段目以降はもう一歩） */
export function hintLabel(i) {
  return i === 0 ? '方針' : i === 1 ? '使う API' : 'もう一歩';
}

/** テスト1件の制限時間の既定値（ミリ秒）。計算量を問う問題は timeLimitMs で延ばす */
export const DEFAULT_TIME_LIMIT_MS = 1000;

/** 問題の制限時間: テスト1件と全体 */
export function timeLimits(problem) {
  const perTestMs = problem.timeLimitMs ?? DEFAULT_TIME_LIMIT_MS;
  return { perTestMs, totalMs: Math.max(6000, perTestMs * 3) };
}

/**
 * 自動 import。ユーザーのコードをコンパイルするとき、1行目の前に（改行せずに）付ける。エディタには出さない。
 * 行番号が変わらないよう1行にまとめ、1行目のエラーの文字位置は fixDiagnosticCol で戻す。
 * どれも「パッケージ.*」なので、ユーザーが同じ名前のクラスを作ったり import したりすれば、そちらが優先される。
 * 公開クラスの名前がぶつかるパッケージの組（java.awt と java.util の List など）は入れない。
 */
export const AUTO_IMPORT_PACKAGES = [
  'java.util', 'java.util.function', 'java.util.stream', 'java.util.concurrent', 'java.util.concurrent.atomic',
  'java.util.concurrent.locks', 'java.util.regex', 'java.time', 'java.time.format', 'java.time.temporal',
  'java.math', 'java.io', 'java.nio.file', 'java.nio.charset', 'java.lang.reflect', 'java.lang.annotation',
];
export const AUTO_IMPORTS = AUTO_IMPORT_PACKAGES.map((p) => `import ${p}.*;`).join(' ') + ' ';

/**
 * 問題ごとの自動 import。コースの "autoImports"（DB コースは java.sql）を足す。
 * java.sql は java.util と Date が、java.lang.reflect と Array がぶつかるので、DB コースだけに付ける（使うときは java.util.Date のように書く）。
 */
export function autoImports(problem = {}) {
  if (!problem.autoImports?.length) return AUTO_IMPORTS;
  return [...AUTO_IMPORT_PACKAGES, ...problem.autoImports].map((p) => `import ${p}.*;`).join(' ') + ' ';
}

/** ユーザーのコードに自動 import を付ける（コンパイル用。行番号は変わらない） */
export function withAutoImports(code, problem) {
  return autoImports(problem) + code;
}

/** 自動 import でずれた、ユーザーのファイル1行目の文字位置を戻す */
export function fixDiagnosticCol(d, userFile, problem) {
  if (d.file !== userFile || d.line !== 1 || !(d.col > 0)) return d.col;
  return Math.max(1, d.col - autoImports(problem).length);
}

export const HARNESS_CLASS = '__DojoTest';
const harnessHeader = (problem) => [
  autoImports(problem).trim(),
  `public class ${HARNESS_CLASS} {`,
  '  public static void main(String[] args) {',
];
const HARNESS_HEADER = harnessHeader();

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
  const pool = src.match(/\b(newFixedThreadPool|newCachedThreadPool|newSingleThreadExecutor|newScheduledThreadPool|newSingleThreadScheduledExecutor|newWorkStealingPool|ThreadPoolExecutor|ForkJoinPool)\b/);
  if (pool) {
    return `${pool[1]} はこのブラウザ内の Java（CheerpJ）では止められず、ページごと固まってしまうため使えません。`
      + '代わりに Executors.newVirtualThreadPerTaskExecutor()（try-with-resources で閉じる）か CompletableFuture を使ってください。'
      + 'ふつうの JVM ではどちらも使えます。';
  }
  return null;
}

/** 隠しテストの Main を作る。テスト i 件目は (HARNESS_HEADER の行数 + i + 1) 行目に1行で置く */
export function buildHarness(tests, problem = {}) {
  const lines = harnessHeader(problem);
  const db = usesDb(problem);
  for (const t of tests) {
    const name = javaString(t.name);
    // DB コース: テストごとに DB をまっさらにして初期データ（と、テストの追加の準備）を入れる
    const reset = db ? `dojo.Db.reset(${DB_CLASS}.SETUP${t.setup ? ' + ' + javaString('\n' + text(t.setup)) : ''}); ` : '';
    if (t.db != null) {
      const body = t.body != null ? `{ ${text(t.body).replace(/\s*\n\s*/g, ' ')} }`
        : t.expr != null ? text(t.expr).replace(/\s*\n\s*/g, ' ')
          : `{ ${text(t.run ?? '').replace(/\s*\n\s*/g, ' ')} return null; }`;
      lines.push(`    ${reset}dojo.T.db(${name}, () -> ${body}, ${t.expected != null ? javaString(text(t.expected)) : 'null'}, `
        + `${javaStrings(t.db.map((c) => text(c.sql)))}, ${javaString(expectedDb(t))});`);
    } else if (t.request != null) {
      lines.push(`    ${reset}dojo.T.http(${name}, () -> ${httpCheckCall(t, t.app ?? problem.app)}, ${javaString(expectedHttp(t.expect ?? {}))});`);
    } else if (t.body != null) {
      const body = text(t.body).replace(/\s*\n\s*/g, ' ');
      lines.push(`    ${reset}dojo.T.eq(${name}, () -> { ${body} }, ${javaString(text(t.expected))});`);
    } else if (t.run != null) {
      const body = text(t.run).replace(/\s*\n\s*/g, ' ');
      lines.push(`    ${reset}dojo.T.out(${name}, () -> { ${body} }, ${javaString(text(t.expected))});`);
    } else {
      const expr = text(t.expr).replace(/\s*\n\s*/g, ' ');
      lines.push(`    ${reset}dojo.T.eq(${name}, () -> ${expr}, ${javaString(text(t.expected))});`);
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
 * mode: 'judge'（隠しテストを一緒にコンパイルして実行）| 'main'（ユーザーの main を実行）| 'compile'（コンパイルだけ）
 * Web コースの問題は、学習用ライブラリ（problem.libFiles。attachLib が付ける）も一緒にコンパイルする。
 */
export function buildJob(problem, code, mode) {
  const lib = [...(problem.libFiles ?? []), ...(usesDb(problem) ? [dbSetupFile(problem)] : [])];
  const files = [[fileNameFor(code), withAutoImports(code, problem)], ...lib];
  if (mode === 'judge') {
    const tests = problem.type === 'httpPredict' ? httpPredictTests(problem) : problem.tests ?? [];
    files.push([HARNESS_CLASS + '.java', buildHarness(tests, problem)]);
    return { files, mainClass: HARNESS_CLASS };
  }
  if (mode === 'compile') return { files: [[fileNameFor(code, 'Main'), withAutoImports(code, problem)], ...lib], mainClass: '' };
  if (mode === 'panel') return buildPanelJob(problem, code, [sampleRequests(problem)[0]]);
  return { files, mainClass: mainClassOf(code) ?? '' };
}

/** Runner.judge に渡す形（"名前\0ソース\0…"） */
export function bundle(files) {
  return files.map(([name, src]) => name + '\u0000' + src).join('\u0000');
}

/** リファクタなどの「書き方の決まり」を確かめる。コメントと文字列の中は数えない */
export function checkRules(problem, code) {
  // SQL の問題は、文字列とコメントを除いてから、大文字小文字を問わずに数える
  const isSql = TYPES[problem.type]?.sql;
  const src = isSql ? stripSql(code) : stripCommentsAndStrings(code);
  return (problem.rules ?? []).map((r) => {
    const count = (src.match(new RegExp(r.pattern, isSql ? 'gi' : 'g')) ?? []).length;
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

/**
 * コンパイル可否予測の答え合わせ。answers[i] = { compiles: true|false|null, reason: 番号|null }。
 * 「通らない」が正解のときは、理由も合っていて正解。
 */
export function checkCompileAnswers(problem, answers) {
  const rows = problem.questions.map((q, i) => {
    const a = answers[i] ?? {};
    const answered = a.compiles === true || a.compiles === false;
    let pass = answered && a.compiles === q.compiles;
    if (pass && !q.compiles) pass = a.reason === q.reason;
    return { index: i, answered, pass };
  });
  return { pass: rows.every((r) => r.pass), rows };
}

/** コンパイル結果が問題データ（compiles と errorIncludes）と合っているか。問題の検証用 */
export function compileMatches(question, result) {
  const ok = result.phase === 'compile' && result.ok;
  if (ok !== question.compiles) return false;
  if (!question.compiles && question.errorIncludes) {
    const msgs = (result.diagnostics ?? []).filter((d) => d.kind === 'ERROR').map((d) => d.message).join('\n');
    return [question.errorIncludes].flat().some((k) => msgs.includes(k));
  }
  return true;
}

// ------------------------------------------------------------------ Web コース

/**
 * 学習用ライブラリ（data/web/lib）を読み込む。index.json の modules は「モジュール名 → ファイル名の配列」、
 * helper は判定・HTTP クライアントパネル用の隠しファイル（__Web.java）。
 */
export async function loadLib(readJson, readText, indexPath) {
  const dir = indexPath.replace(/[^/]*$/, '');
  const index = await readJson(indexPath);
  const names = [...new Set([...Object.values(index.modules).flat(), index.helper])];
  const sources = new Map(await Promise.all(names.map(async (n) => [n, await readText(dir + n)])));
  return { modules: index.modules, helper: index.helper, sources };
}

/** HTTP のリクエストを扱う問題か（判定の補助 __Web.java が要るか） */
export function usesHttp(problem) {
  return problem.app != null || problem.type === 'httpPredict' || (problem.tests ?? []).some((t) => t.request != null);
}

/** 問題の "lib": ["http", …] に合わせて、一緒にコンパイルするファイルを problem.libFiles に付ける */
export function attachLib(problem, lib) {
  if (!lib || (!problem.lib?.length && !usesHttp(problem))) return problem;
  const names = [];
  for (const m of problem.lib ?? []) {
    if (!lib.modules[m]) throw new Error(`${problem.id}: 学習用ライブラリに ${m} がない`);
    names.push(...lib.modules[m]);
  }
  if (usesHttp(problem)) names.push(lib.helper);
  problem.libFiles = [...new Set(names)].map((n) => [n, lib.sources.get(n)]);
  return problem;
}

/** 画面に見せるライブラリのファイル（判定用の隠しファイルは除く） */
export function visibleLibFiles(problem) {
  return (problem.libFiles ?? []).filter(([n]) => !n.startsWith('__'));
}

/** リクエスト {method, path, headers, body} を Java の String[]{メソッド, パス, 本文, 名前, 値, …} にする */
function javaRequest(r) {
  const parts = [javaString(r.method ?? 'GET'), javaString(r.path ?? '/'), r.body == null ? 'null' : javaString(text(r.body))];
  for (const [k, v] of Object.entries(r.headers ?? {})) parts.push(javaString(k), javaString(v));
  return `new String[]{${parts.join(', ')}}`;
}

const javaStrings = (xs) => `new String[]{${(xs ?? []).map(javaString).join(', ')}}`;

/** 本文の比べ方: 0 = 見ない, 1 = 文字列そのまま, 2 = JSON の構造 */
function bodyMode(expect) {
  return 'json' in expect ? 2 : 'body' in expect ? 1 : 0;
}

function httpCheckCall(t, app) {
  if (!app) throw new Error(`${t.name}: app（Handler を返す式）がない`);
  const e = t.expect ?? {};
  const before = `new String[][]{${(t.before ?? []).map(javaRequest).join(', ')}}`;
  return `__Web.check(${app}, ${before}, ${javaRequest(t.request)}, ${javaStrings(Object.keys(e.headers ?? {}))}, ${bodyMode(e)}, `
    + `${javaStrings(e.contains)}, ${javaStrings(e.notContains)})`;
}

/** 文字列を JSON の正規形の書き方にする（__Web.java と同じ規則） */
function jsonString(s) {
  let out = '"';
  for (const ch of s) {
    const c = ch.charCodeAt(0);
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (ch === '\b') out += '\\b';
    else if (ch === '\f') out += '\\f';
    else if (c < 0x20) out += '\\u' + c.toString(16).padStart(4, '0');
    else out += ch;
  }
  return out + '"';
}

/** JSON の値を比べるための正規形: キーは並べ替え、空白なし（__Web.canonical と同じ結果になる） */
export function canonicalJson(v) {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error('JSON にできない数');
    return String(v);
  }
  if (typeof v === 'string') return jsonString(v);
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(v).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return '{' + keys.map((k) => jsonString(k) + ':' + canonicalJson(v[k])).join(',') + '}';
}

const quoteLine = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"';

/**
 * 期待するレスポンスを、__Web.check と同じ書式の要約にする。
 * expect: { status, headers: { 名前: 値 | null（付いていないこと） }, json | body, contains: [], notContains: [] }
 */
export function expectedHttp(expect) {
  const lines = [`HTTP ${expect.status}`];
  for (const [k, v] of Object.entries(expect.headers ?? {})) lines.push(`${k}: ${v ?? '(なし)'}`);
  if ('json' in expect) lines.push(canonicalJson(expect.json));
  else if ('body' in expect) lines.push(text(expect.body) === '' ? '(本文なし)' : text(expect.body));
  for (const c of expect.contains ?? []) lines.push('含む: ' + quoteLine(c));
  for (const c of expect.notContains ?? []) lines.push('含まない: ' + quoteLine(c));
  return lines.join('\n');
}

/** HTTP予測の問いを、判定用のテスト（模範の答えをそのまま期待値にしたもの）にする。問題の検証に使う */
export function httpPredictTests(problem) {
  return (problem.questions ?? []).map((q, i) => ({ name: `問${i + 1}`, before: q.before, request: q.request, expect: q.answer, app: q.app }));
}

/** リクエストを1行で見せる（例: POST /users?x=1） */
export function requestLine(r) {
  return `${r.method ?? 'GET'} ${r.path ?? '/'}`;
}

/**
 * HTTP予測の答え合わせ。answers[i] = { status: "201", headers: { 名前: "値" }, body: "…" }。
 * ヘッダーは空欄なら「付いていない」。本文は JSON なら構造で、それ以外は前後の空白を除いて比べる。
 */
export function checkHttpAnswers(problem, answers) {
  const rows = problem.questions.map((q, i) => {
    const a = answers[i] ?? {};
    const want = q.answer;
    const parts = [];
    parts.push({ what: 'ステータス', pass: String(a.status ?? '').trim() === String(want.status) });
    for (const [k, v] of Object.entries(want.headers ?? {})) {
      const got = String(a.headers?.[k] ?? '').trim();
      parts.push({ what: k, pass: v == null ? got === '' : got === v });
    }
    if ('json' in want) {
      let pass = false;
      try {
        pass = canonicalJson(JSON.parse(String(a.body ?? ''))) === canonicalJson(want.json);
      } catch {
        pass = false;
      }
      parts.push({ what: '本文', pass });
    } else if ('body' in want) {
      parts.push({ what: '本文', pass: normalizeOutput(a.body ?? '').trim() === normalizeOutput(text(want.body)).trim() });
    }
    return { index: i, pass: parts.every((x) => x.pass), parts };
  });
  return { pass: rows.every((r) => r.pass), rows };
}

/** HTTP予測の模範の答えを、答えの入力欄の形にする（問題の検証用） */
export function httpAnswerOf(q) {
  const w = q.answer;
  return {
    status: String(w.status),
    headers: Object.fromEntries(Object.entries(w.headers ?? {}).map(([k, v]) => [k, v ?? ''])),
    body: 'json' in w ? JSON.stringify(w.json, null, 2) : text(w.body ?? ''),
  };
}

export const PANEL_CLASS = '__DojoHttp';

/** パネルに最初から入れておくリクエストの例（samples、なければテストのリクエスト） */
export function sampleRequests(problem) {
  const list = problem.samples ?? (problem.tests ?? []).filter((t) => t.request).map((t) => t.request);
  return list.length ? list : [{ method: 'GET', path: '/' }];
}

/**
 * HTTP クライアントパネル: 自分のコードにリクエストを送る。requests は今までに送ったものと今回のもの（最後）。
 * 前のリクエストを順に流し直してから最後のリクエストの生のレスポンスを出すので、メモリ上の状態も再現される。
 */
export function buildPanelJob(problem, code, requests) {
  const reqs = requests.map(javaRequest).join(',\n      ');
  const main = [
    `public class ${PANEL_CLASS} {`,
    '  public static void main(String[] args) throws Exception {',
    `    Handler app = ${problem.app};`,
    `    System.out.print(__Web.raw(app, new String[][]{\n      ${reqs}}));`,
    '  }',
    '}',
  ].join('\n');
  return { files: [[fileNameFor(code), withAutoImports(code, problem)], ...(problem.libFiles ?? []), [PANEL_CLASS + '.java', main]], mainClass: PANEL_CLASS };
}

/** パネルのヘッダー欄（"名前: 値" の行）を読む */
export function parseHeaderLines(s) {
  const out = {};
  for (const line of String(s).split('\n')) {
    const i = line.indexOf(':');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

// ------------------------------------------------------------------ DB コース

export const DB_CLASS = '__DojoDb';

/** DB を使う問題か（初期データ setup がある） */
export function usesDb(problem) {
  return problem.setup != null;
}

/** 問題の初期データ（SQL）を持つ隠しファイル。判定ではテストごとに dojo.Db.reset(__DojoDb.SETUP) で入れ直す */
export function dbSetupFile(problem) {
  return [DB_CLASS + '.java', `final class ${DB_CLASS} {\n  static final String SETUP = ${javaString(text(problem.setup))};\n}\n`];
}

/** コースの設定（autoImports など）と学習用ライブラリを問題に付ける */
export function prepareProblem(problem, index, lib) {
  if (index?.autoImports) problem.autoImports = index.autoImports;
  return attachLib(problem, lib);
}

/**
 * DB を確かめるテストの期待値を、dojo.T.db と同じ書式にする。
 *   戻り値: <expected>（expected があるとき）
 *   -- <SQL>
 *   列名 | 列名
 *   値 | 値
 */
export function expectedDb(t) {
  const lines = [];
  if (t.expected != null) lines.push('戻り値: ' + text(t.expected));
  for (const c of t.db ?? []) lines.push('-- ' + text(c.sql), expectedTable(c, true));
  return lines.join('\n');
}

/** SQL を書く問題のテスト（tests がなければ、初期データのまま1件） */
export function sqlTests(problem) {
  return problem.tests?.length ? problem.tests : [{ name: '例のデータ', columns: problem.columns, rows: problem.rows }];
}

/** SQL に ORDER BY があるか（文字列・コメントは除く） */
export function hasOrderBy(sql) {
  return /\border\s+by\b/i.test(stripSql(sql));
}

/**
 * SQL を書く問題の判定。bridge は js/pg.js の PgBridge。結果は Runner.judge と同じ形（phase: 'run', tests）。
 * - 書いた SQL の結果セット（またはテストの check に書いた SQL の結果）を、期待する表と比べる
 * - problem.ordered が true のときだけ行の順番も比べる（ORDER BY の指定がない問題は順番を問わない）
 * - 列名は大文字小文字を問わずに比べる
 */
export async function judgeSql(problem, sql, bridge) {
  const ordered = !!problem.ordered;
  const tests = [];
  const start = Date.now();
  for (const t of sqlTests(problem)) {
    await bridge.reset(text(problem.setup) + '\n' + text(t.setup ?? ''));
    const expected = expectedTable(t, ordered || !!t.check);
    let actual = '';
    let detail = '';
    try {
      const rs = await bridge.exec(sql);
      if (t.check) {
        actual = await bridge.table(text(t.check), true);
      } else {
        const withRows = rs.filter((r) => r.hasRows);
        if (withRows.length === 0) { actual = '(結果セットなし)'; detail = 'SELECT（結果を返す SQL）を書いてください。'; }
        else if (withRows.length > 1) { actual = '(結果セットが複数)'; detail = '結果を返す SQL は1つだけにしてください。'; }
        else actual = resultTable(withRows[0], ordered);
      }
    } catch (e) {
      actual = '(エラー)';
      detail = 'ERROR: ' + (e?.message ?? e) + (e?.position ? `（${e.position} 文字目あたり）` : '');
    }
    tests.push({ name: t.name, pass: !detail && sameTable(expected, actual), expected, actual, detail, kind: 'out' });
  }
  await bridge.reset(text(problem.setup));
  return { phase: 'run', ok: true, status: 'ok', error: '', stdout: '', runMs: Date.now() - start, tests };
}

/** 結果予測の答え（入力欄の文字列）を、期待する値の種類に合わせて比べる */
export function sameAnswer(input, want) {
  const s = String(input ?? '').trim();
  if (want === null) return /^null$/i.test(s);
  if (typeof want === 'number') return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(s) && canonNumber(s) === canonNumber(String(want));
  if (typeof want === 'boolean') return s.toLowerCase() === String(want) || s.toLowerCase() === (want ? 't' : 'f');
  const unq = s.length >= 2 && ((s[0] === "'" && s.at(-1) === "'") || (s[0] === '"' && s.at(-1) === '"')) ? s.slice(1, -1) : s;
  return unq === String(want);
}

/** SQL結果予測の答え合わせ。answers[i] は入力欄の文字列 */
export function checkSqlAnswers(problem, answers) {
  const rows = problem.questions.map((q, i) => ({ index: i, pass: sameAnswer(answers[i], q.answer) }));
  return { pass: rows.every((r) => r.pass), rows };
}

/**
 * SQL結果予測の1問の「実際の答え」を DB で求める（問題の検証用）。
 *   kind "rows"  … 行数
 *   kind "value" … 列 column の値。row（1 から）か where（{列: 値}）で行を決める。省略したら1行目
 * 値は正規形（canonCell）で返す。期待値は canonExpectedCell(q.answer) と比べる
 */
export async function sqlPredictActual(problem, q, bridge) {
  await bridge.reset(text(problem.setup));
  const rs = await bridge.exec(text(q.sql ?? problem.sql ?? problem.starter));
  const r = [...rs].reverse().find((x) => x.hasRows);
  if (!r) throw new Error('結果セットがない');
  if ((q.kind ?? 'value') === 'rows') return canonNumber(String(r.rows.length));
  const ci = r.columns.findIndex((c) => c.name.toLowerCase() === String(q.column).toLowerCase());
  if (ci < 0) throw new Error(`列 ${q.column} がない（${r.columns.map((c) => c.name).join(', ')}）`);
  let row;
  if (q.where) {
    row = r.rows.find((x) => Object.entries(q.where).every(([k, v]) => {
      const k2 = r.columns.findIndex((c) => c.name.toLowerCase() === k.toLowerCase());
      return k2 >= 0 && canonCell(x[k2], r.columns[k2].oid) === canonExpectedCell(v);
    }));
  } else {
    row = r.rows[(q.row ?? 1) - 1];
  }
  if (!row) throw new Error('該当する行がない');
  return canonCell(row[ci], r.columns[ci].oid);
}

/** 正規形どうしを比べる準備: 期待値（JSON の値）の正規形 */
export { canonExpectedCell };
