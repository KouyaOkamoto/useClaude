#!/usr/bin/env node
// 問題データの検証（手元の JDK 21 以降）。ブラウザと同じ dojo.jar の判定を通す。検証の中身は tools/verify.js。
//   node tools/check-problems.mjs            すべての問題
//   node tools/check-problems.mjs n1-05 n8   id か id の先頭で絞る
//   VERBOSE=1 node tools/check-problems.mjs  通ったものの内訳も出す
// 計算量の問題（時間切れで落とす誤答）は、実行速度が違うのでブラウザでも確かめる: tools/check-browser.mjs
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { startPgServer } from './pg-server.mjs';

// dojo.Runner は javac の作業場を使い回すために javac の内部 API を使う（ブラウザの CheerpJ では指定不要）
const JAVAC_EXPORTS = ['api', 'code', 'util'].flatMap((p) => ['--add-exports', `jdk.compiler/com.sun.tools.javac.${p}=ALL-UNNAMED`]);
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildJob, bundle, timeLimits, TYPES, usesDb, text } from '../js/judge-core.js';
import { verifyProblem } from './verify.js';
import { loadAllProblems, structuralErrors } from './problems.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const jar = join(root, 'runner', 'dojo.jar');
const filters = process.argv.slice(2);
const work = mkdtempSync(join(tmpdir(), 'dojo-check-'));

// DB コースの問題は、Java（自作の JDBC ドライバ）から HTTP でこの PGlite を使う（ブラウザでは CheerpJ の native メソッド）
const pg = await startPgServer();
const run = promisify(execFile);

async function judge(problem, code, mode) {
  const job = buildJob(problem, code, mode);
  const { perTestMs, totalMs } = timeLimits(problem);
  const file = join(work, 'files.bin');
  writeFileSync(file, bundle(job.files));
  if (usesDb(problem)) await pg.bridge.reset(text(problem.setup));
  const { stdout } = await run('java', ['-Dfile.encoding=UTF-8', `-Ddojo.pg=${pg.url}`, ...JAVAC_EXPORTS, '-cp', jar, 'dojo.Runner', file, job.mainClass, String(perTestMs), String(totalMs)],
    { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return JSON.parse(stdout.trim().split('\n').at(-1));
}

const all = await loadAllProblems(
  async (path) => JSON.parse(readFileSync(join(root, 'data', path), 'utf8')),
  async (path) => readFileSync(join(root, 'data', path), 'utf8'),
);
const structural = structuralErrors(all);
let failures = 0;
let count = 0;
for (const { problem: p } of all) {
  if (filters.length && !filters.some((f) => p.id.startsWith(f))) continue;
  count++;
  let res;
  try {
    res = await verifyProblem(p, judge, { bridge: pg.bridge });
  } catch (e) {
    res = { errors: [String(e)], notes: [] };
  }
  const errors = [...structural.get(p.id), ...res.errors];
  console.log(`${errors.length ? 'NG' : 'OK'}  ${p.id}  [${TYPES[p.type]?.label}] ${p.title}`);
  for (const e of errors) console.log('    ✗ ' + e);
  if (process.env.VERBOSE) for (const n of res.notes) console.log('    - ' + n);
  if (errors.length) failures++;
}
rmSync(work, { recursive: true, force: true });
pg.close();
console.log(failures ? `\n${count} 問中 ${failures} 問に問題があります` : `\n${count} 問すべて OK`);
process.exit(failures ? 1 : 0);
