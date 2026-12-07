// 問題データの検証ロジック。手元の JDK（check-problems.mjs）とブラウザの CheerpJ（check.html）の両方から使う。
// judge(problem, code, mode) は Runner.judge の結果（オブジェクト）を返す関数。mode は 'judge' | 'main' | 'compile'。
//
// 確かめること:
//   共通         … 必須項目、ヒント2段以上（1段目は方針・2段目は使う API）、解説
//   実装・バグ修正 … 模範解答はテストとルールをすべて通り、初期コードと wrong（誤答例）は通らない
//   リファクタ     … 模範解答は通る。初期コードはテストは通るが決まりを破っている。wrong は通らない
//   出力予測       … コードを実行した出力が answer と一致する
//   コンパイル可否 … 各コードのコンパイル結果が compiles と一致し、通らないものはエラー文に errorIncludes を含む
//   HTTP予測       … 各問の答えを期待値にしたリクエストのテストを、コードがすべて通る。答えを少し変えると不正解になる
//   Web コース     … app（Handler を返す式）があれば、模範解答に HTTP クライアントパネルからリクエストを送れる
//   SQL            … 模範解答はすべてのテスト（データ）で期待する表を返し、初期コードと wrong は通らない。ordered なら ORDER BY がある
//   SQL結果予測     … 各問の answer が、SQL を実際に流した結果と一致する。答えを少し変えると不正解になる
//   DB コース      … DB を確かめるテストの SQL は、2行以上を期待するなら ORDER BY を付ける（順番が決まるように）
// wrong の expect が "timeout" なら、不合格の理由が時間切れであることも確かめる（計算量の悪い解）
import {
  TYPES, text, checkRules, verdict, checkPrediction, forbidden, compileMatches,
  checkHttpAnswers, httpAnswerOf, usesHttp, judgeSql, hasOrderBy, sqlPredictActual, canonExpectedCell, checkSqlAnswers,
} from '../js/judge-core.js';

const COMMON = ['id', 'level', 'type', 'title', 'statement', 'hints', 'explanation'];

export function describeResult(r) {
  if (!r) return '結果なし';
  if (r.phase === 'compile') {
    return r.ok ? 'コンパイル OK' : 'コンパイルエラー: ' + ((r.diagnostics ?? []).filter((d) => d.kind === 'ERROR').map((d) => `${d.file}:${d.line} ${d.message}`).join(' / ') || JSON.stringify(r).slice(0, 600));
  }
  if (r.phase !== 'run') return String(r.error ?? r.phase);
  const bad = (r.tests ?? []).filter((t) => !t.pass).map((t) => `${t.name}（期待 ${t.expected} / 実際 ${t.actual}${t.detail ? ' ' + t.detail : ''}）`);
  return [r.status !== 'ok' ? `${r.status} ${r.error}` : '', ...bad].filter(Boolean).join('\n      ') || 'すべて合格';
}

const timedOut = (r) => r?.phase === 'run' && (r.status === 'timeout' || (r.tests ?? []).some((t) => t.actual === '(時間切れ)' || t.actual === '(止まらない)'));

/**
 * 1問を検証する。戻り値は { errors: [...], notes: [...] }。
 * @param {object} p 問題
 * @param {(p, code, mode) => Promise<object>} judge
 */
export async function verifyProblem(p, judge, ctx = {}) {
  const errors = [];
  const notes = [];
  for (const k of COMMON) if (p[k] == null) errors.push(`${k} がない`);
  if (!TYPES[p.type]) errors.push(`type が不明: ${p.type}`);
  if ((p.hints ?? []).length < 2) errors.push('ヒントは2段以上（1段目は方針、2段目は使う API）');

  if (p.type === 'predict') {
    if (p.starter == null || p.answer == null) errors.push('starter か answer がない');
    else {
      const r = await judge(p, text(p.starter), 'main');
      if (r.status !== 'ok') errors.push('実行に失敗: ' + describeResult(r));
      else if (!checkPrediction(p, r.stdout).pass) errors.push(`answer が実際の出力と違う。実際の出力:\n${r.stdout}`);
      else if (checkPrediction(p, text(p.answer) + '\nおまけ').pass) errors.push('余分な行があっても正解になってしまう');
    }
    return { errors, notes };
  }

  if (p.type === 'httpPredict') {
    if (p.starter == null || p.app == null) errors.push('starter か app がない');
    if (!p.questions?.length) errors.push('questions がない');
    if (errors.length) return { errors, notes };
    const r = await judge(p, text(p.starter), 'judge');
    if (!verdict(p, r, [])) errors.push('答えが実際のレスポンスと違う: ' + describeResult(r));
    const right = p.questions.map(httpAnswerOf);
    if (!checkHttpAnswers(p, right).pass) errors.push('模範の答えを入れても正解にならない');
    for (const [i] of p.questions.entries()) {
      const bad = right.map((a) => ({ ...a, headers: { ...a.headers } }));
      bad[i].status = String(Number(bad[i].status) + 1);
      if (checkHttpAnswers(p, bad).pass) errors.push(`問${i + 1}: ステータスを変えても正解になってしまう`);
      const body = { ...right[i], body: right[i].body + 'x' };
      if (('json' in p.questions[i].answer || 'body' in p.questions[i].answer) && checkHttpAnswers(p, right.map((a, k) => (k === i ? body : a))).pass) {
        errors.push(`問${i + 1}: 本文を変えても正解になってしまう`);
      }
    }
    return { errors, notes };
  }

  if (p.type === 'sql') return verifySql(p, ctx.bridge, errors, notes);
  if (p.type === 'sqlPredict') return verifySqlPredict(p, ctx.bridge, errors, notes);
  for (const t of p.tests ?? []) {
    for (const c of t.db ?? []) {
      if ((c.rows ?? []).length > 1 && !hasOrderBy(text(c.sql))) errors.push(`${t.name}: DB を確かめる SQL に ORDER BY がない（${text(c.sql)}）`);
    }
  }

  if (p.type === 'compile') {
    if (!p.questions?.length) errors.push('questions がない');
    if (!p.reasons?.length) errors.push('reasons がない');
    for (const [i, q] of (p.questions ?? []).entries()) {
      if (typeof q.compiles !== 'boolean') { errors.push(`問${i + 1}: compiles がない`); continue; }
      if (!q.compiles && !(q.reason >= 0 && q.reason < p.reasons.length)) errors.push(`問${i + 1}: reason が reasons の範囲外`);
      const r = await judge(p, text(q.code), 'compile');
      if (!compileMatches(q, r)) errors.push(`問${i + 1}: 実際は ${describeResult(r)}（データは compiles=${q.compiles}${q.errorIncludes ? `、errorIncludes=${q.errorIncludes}` : ''}）`);
    }
    if ((p.questions ?? []).every((q) => q.compiles) || (p.questions ?? []).every((q) => !q.compiles)) notes.push('通るものと通らないものを混ぜると良い');
    return { errors, notes };
  }

  // 実装・バグ修正・リファクタ
  if (p.starter == null) errors.push('starter がない');
  if (!p.tests?.length) errors.push('tests がない');
  if (p.solution == null) errors.push('solution がない');
  if (errors.length) return { errors, notes };
  for (const [label, code] of [['模範解答', text(p.solution)], ['初期コード', text(p.starter)]]) {
    if (forbidden(code)) errors.push(`${label}: ${forbidden(code)}`);
  }
  const sol = await judge(p, text(p.solution), 'judge');
  const solRules = checkRules(p, text(p.solution));
  if (!verdict(p, sol, solRules)) {
    errors.push('模範解答が通らない: ' + describeResult(sol) + ' ' + JSON.stringify(solRules.filter((x) => !x.pass)));
  } else {
    notes.push(`模範解答 OK（実行 ${sol.runMs}ms）`);
  }
  const st = await judge(p, text(p.starter), 'judge');
  const stRules = checkRules(p, text(p.starter));
  if (p.type === 'refactor') {
    if (st.phase !== 'run' || !st.tests.every((t) => t.pass)) errors.push('リファクタの初期コードがテストを通らない: ' + describeResult(st));
    if (stRules.every((x) => x.pass)) errors.push('リファクタの初期コードが決まりを守ってしまっている');
  } else if (verdict(p, st, stRules)) {
    errors.push('初期コードのままで通ってしまう');
  } else if (st.phase !== 'run') {
    // 初期コード自体はコンパイルできること（シグネチャを自分で書く問題では、隠しテスト側のエラーは許す）
    const own = (st.diagnostics ?? []).filter((d) => d.kind === 'ERROR' && !d.file.startsWith('__'));
    if (st.phase !== 'compile' || own.length) errors.push('初期コードがコンパイルできない（初期コードはコンパイルできる形にしておく）: ' + describeResult(st));
  }
  for (const [i, w] of (p.wrong ?? []).entries()) {
    const code = text(w.code);
    const r = await judge(p, code, 'judge');
    const rules = checkRules(p, code);
    const label = `誤答例${i + 1}（${w.note ?? ''}）`;
    if (verdict(p, r, rules)) errors.push(`${label} が通ってしまう`);
    else if (w.expect === 'timeout' && !timedOut(r)) errors.push(`${label} が時間切れで落ちていない: ${describeResult(r)}`);
    else if (w.expect === 'compile-error' && !(r.phase === 'compile' && !r.ok)) errors.push(`${label} がコンパイルエラーになっていない`);
    else notes.push(`${label} は不合格 OK${timedOut(r) ? '（時間切れ）' : ''}`);
  }
  if (p.app != null) {
    const r = await judge(p, text(p.solution), 'panel');
    if (r.status !== 'ok' || !/^HTTP\/1\.1 \d{3}/.test(r.stdout ?? '')) errors.push('模範解答に HTTP クライアントパネルから送れない: ' + describeResult(r) + ' ' + (r.stdout ?? ''));
  }
  if (usesHttp(p) && !p.libFiles?.length) errors.push('学習用ライブラリが付いていない');
  return { errors, notes };
}

async function verifySql(p, bridge, errors, notes) {
  if (!bridge) return { errors: [...errors, 'DB（PGlite）が用意されていない'], notes };
  if (p.setup == null || p.solution == null || p.starter == null) errors.push('setup・solution・starter のどれかがない');
  if (errors.length) return { errors, notes };
  if (p.ordered && !hasOrderBy(text(p.solution))) errors.push('ordered なのに模範解答に ORDER BY がない');
  const sol = await judgeSql(p, text(p.solution), bridge);
  const solRules = checkRules(p, text(p.solution));
  if (!verdict(p, sol, solRules)) errors.push('模範解答が通らない: ' + describeResult(sol) + ' ' + JSON.stringify(solRules.filter((x) => !x.pass)));
  else notes.push('模範解答 OK');
  const st = await judgeSql(p, text(p.starter), bridge);
  if (verdict(p, st, checkRules(p, text(p.starter)))) errors.push('初期コードのままで通ってしまう');
  if (!(p.wrong ?? []).length) errors.push('誤答例（wrong）がない');
  for (const [i, w] of (p.wrong ?? []).entries()) {
    const code = text(w.code);
    const r = await judgeSql(p, code, bridge);
    const label = `誤答例${i + 1}（${w.note ?? ''}）`;
    if (verdict(p, r, checkRules(p, code))) errors.push(`${label} が通ってしまう`);
    else notes.push(`${label} は不合格 OK`);
  }
  return { errors, notes };
}

async function verifySqlPredict(p, bridge, errors, notes) {
  if (!bridge) return { errors: [...errors, 'DB（PGlite）が用意されていない'], notes };
  if (p.setup == null || !p.questions?.length) errors.push('setup か questions がない');
  if (errors.length) return { errors, notes };
  for (const [i, q] of p.questions.entries()) {
    try {
      const actual = await sqlPredictActual(p, q, bridge);
      if (actual !== canonExpectedCell(q.answer)) errors.push(`問${i + 1}: answer が実際と違う（実際 ${actual} / データ ${canonExpectedCell(q.answer)}）`);
    } catch (e) {
      errors.push(`問${i + 1}: SQL を流せない: ${e?.message ?? e}`);
    }
  }
  const right = p.questions.map((q) => (q.answer === null ? 'NULL' : String(q.answer)));
  if (!checkSqlAnswers(p, right).pass) errors.push('模範の答えを入れても正解にならない');
  for (const [i, q] of p.questions.entries()) {
    const bad = [...right];
    bad[i] = q.answer === null ? '0' : typeof q.answer === 'number' ? String(q.answer + 1) : String(q.answer) + 'x';
    if (checkSqlAnswers(p, bad).pass) errors.push(`問${i + 1}: 答えを変えても正解になってしまう`);
  }
  await bridge.reset(text(p.setup));
  return { errors, notes };
}
