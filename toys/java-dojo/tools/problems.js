// 問題データの読み込み（Node とブラウザで共通）。readJson(パス) / readText(パス) は data/ からの相対パスで中身を返す関数。
// コースの index に "lib"（学習用ライブラリの index.json）があれば、問題ごとに一緒にコンパイルするファイルを付ける。
import { loadLib, prepareProblem } from '../js/judge-core.js';

export async function loadAllProblems(readJson, readText) {
  const { courses } = await readJson('courses.json');
  const out = [];
  for (const c of courses.filter((x) => x.status === 'open')) {
    const index = await readJson(c.index);
    const dir = c.index.replace(/[^/]*$/, '');
    const lib = index.lib ? await loadLib(readJson, readText, dir + index.lib) : null;
    for (const lv of index.levels.filter((l) => l.file)) {
      const data = await readJson(dir + lv.file);
      for (const p of data.problems) out.push({ course: c.id, level: lv, problem: prepareProblem(p, index, lib), fileLevel: data.level });
    }
  }
  return out;
}

/** id の重複と level の食い違いを調べる */
export function structuralErrors(all) {
  const seen = new Set();
  const errs = new Map();
  for (const { level, problem: p, fileLevel } of all) {
    const e = [];
    if (seen.has(p.id)) e.push('id が重複');
    seen.add(p.id);
    if (p.level !== level.level || fileLevel !== level.level) e.push(`level が ${level.level} ではない`);
    errs.set(p.id, e);
  }
  return errs;
}
