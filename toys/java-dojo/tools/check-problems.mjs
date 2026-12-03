#!/usr/bin/env node
// 問題データの検証。手元の JDK（21 以降）で、ブラウザと同じ dojo.jar の判定を通す。
//   node tools/check-problems.mjs            すべての問題
//   node tools/check-problems.mjs n1-05      id を指定
// 確かめること:
//   実装・バグ修正 … 模範解答はテストとルールをすべて通り、初期コードは通らない
//   リファクタ     … 模範解答は通る。初期コードはテストは通るがルールを破っている
//   出力予測       … コードを実行した出力が answer と一致する
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { text, buildJob, bundle, checkRules, verdict, checkPrediction, forbidden, TYPES } from '../js/judge-core.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const jar = join(root, 'runner', 'dojo.jar');
const only = process.argv[2];
const work = mkdtempSync(join(tmpdir(), 'dojo-check-'));
const REQUIRED = ['id', 'level', 'type', 'title', 'statement', 'starter', 'hints'];

function judge(problem, code, mode) {
  const job = buildJob(problem, code, mode);
  const file = join(work, 'files.bin');
  writeFileSync(file, bundle(job.files));
  const out = execFileSync('java', ['-Dfile.encoding=UTF-8', '-cp', jar, 'dojo.Runner', file, job.mainClass],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return JSON.parse(out.trim().split('\n').at(-1));
}

function describe(r) {
  if (r.phase === 'compile') return 'コンパイルエラー: ' + r.diagnostics.map((d) => `${d.file}:${d.line} ${d.message}`).join(' / ');
  if (r.phase !== 'run') return r.error;
  const bad = (r.tests ?? []).filter((t) => !t.pass).map((t) => `${t.name}（期待 ${t.expected} / 実際 ${t.actual} ${t.detail}）`);
  return [r.status !== 'ok' ? r.status + ' ' + r.error : '', ...bad].filter(Boolean).join('\n    ');
}

let failures = 0;
const ids = new Set();
const course = JSON.parse(readFileSync(join(root, 'data/normal/course.json'), 'utf8'));
for (const lv of course.levels.filter((l) => l.file)) {
  const data = JSON.parse(readFileSync(join(root, 'data/normal', lv.file), 'utf8'));
  for (const p of data.problems) {
    if (only && p.id !== only) continue;
    const errs = [];
    for (const k of REQUIRED) if (p[k] == null) errs.push(`${k} がない`);
    if (!TYPES[p.type]) errs.push(`type が不明: ${p.type}`);
    if (ids.has(p.id)) errs.push('id が重複');
    ids.add(p.id);
    if (p.level !== lv.level) errs.push(`level が ${lv.level} ではない`);
    try {
      if (p.type === 'predict') {
        if (p.answer == null) errs.push('answer がない');
        const r = judge(p, text(p.starter), 'main');
        if (r.status !== 'ok') errs.push('実行に失敗: ' + describe(r));
        else if (!checkPrediction(p, r.stdout).pass) errs.push(`answer が実際の出力と違う:\n${r.stdout}`);
      } else {
        if (!p.tests?.length) errs.push('tests がない');
        if (p.solution == null) errs.push('solution がない');
        for (const [label, code] of [['模範解答', text(p.solution)], ['初期コード', text(p.starter)]]) {
          if (forbidden(code)) errs.push(`${label}: ${forbidden(code)}`);
        }
        const sol = judge(p, text(p.solution), 'judge');
        if (!verdict(p, sol, checkRules(p, text(p.solution)))) {
          errs.push('模範解答が通らない: ' + describe(sol) + ' ' + JSON.stringify(checkRules(p, text(p.solution)).filter((x) => !x.pass)));
        }
        const st = judge(p, text(p.starter), 'judge');
        const stRules = checkRules(p, text(p.starter));
        if (p.type === 'refactor') {
          if (st.phase !== 'run' || !st.tests.every((t) => t.pass)) errs.push('リファクタの初期コードがテストを通らない: ' + describe(st));
          if (stRules.every((x) => x.pass)) errs.push('リファクタの初期コードがルールを守ってしまっている');
        } else if (verdict(p, st, stRules)) {
          errs.push('初期コードのままで通ってしまう');
        } else if (st.phase !== 'run') {
          errs.push('初期コードがコンパイルできない: ' + describe(st));
        }
      }
    } catch (e) {
      errs.push(String(e));
    }
    console.log(`${errs.length ? 'NG' : 'OK'}  ${p.id}  [${TYPES[p.type]?.label}] ${p.title}`);
    for (const e of errs) console.log('    ' + e);
    failures += errs.length ? 1 : 0;
  }
}
rmSync(work, { recursive: true, force: true });
console.log(failures ? `\n${failures} 問に問題があります` : '\nすべて OK');
process.exit(failures ? 1 : 0);
