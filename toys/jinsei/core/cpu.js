// CPU の思考。decide(state, playerId, rng) → action は純粋関数（state を変えない）。
// rng は CPU 専用の乱数（createRng で作ったもの）。ゲーム本体の state.rng には触れないので、
// CPU が何を考えてもゲームの再現性は崩れない。
// 強さは「ふつう」：選択肢は期待値で判断し、たまに気まぐれを入れる。

import { JOBS, TUITION } from './board.js';
import { boardOf, currentPlayer, GAMBLE_COST, GAMBLE_WIN, INSURANCE_COST, validate } from './game.js';

const avg = (jobs) => jobs.reduce((a, j) => a + j.salary, 0) / jobs.length;
const KEEP_CASH = 15; // 手元に残しておきたいお金

// この先に通る給料日・災難のマスの数の期待値（分岐では両方の道を半々とみなす）。盤面ごとに覚えておく
const aheadCache = new WeakMap();
function lookAhead(board, from) {
  let memo = aheadCache.get(board);
  if (!memo) aheadCache.set(board, (memo = new Map()));
  const walk = (id) => {
    if (memo.has(id)) return memo.get(id);
    const sq = board.squares[id];
    const r = { paydays: 0, disasters: 0 };
    for (const n of sq.next) {
      const c = walk(n);
      r.paydays += c.paydays / sq.next.length;
      r.disasters += c.disasters / sq.next.length;
    }
    if (sq.type === 'payday') r.paydays += 1;
    if (sq.type === 'money' && sq.params.insurable) r.disasters += 1;
    memo.set(id, r);
    return r;
  };
  return walk(from);
}

export function decide(state, playerId, rng) {
  if (state.phase === 'over') return null;
  const p = currentPlayer(state);
  if (p.id !== playerId) return null;
  if (state.phase === 'roll') return { type: 'ROLL', playerId };

  const { kind, options, squareId } = state.pending;
  const board = boardOf(state);
  const ahead = lookAhead(board, squareId);
  const score = (o) => {
    switch (kind) {
      case 'job':
        return o.job ? o.job.salary : p.job.salary + 0.5; // 同じ給料なら今の仕事のまま
      case 'branch':
        if (o.degree) return (avg(JOBS.degree) - avg(JOBS.basic)) * ahead.paydays - TUITION;
        if (o.id === 'risky') return rng.next() * 10 - 5; // 冒険するかは気分しだい
        return 0;
      case 'stock':
        // 株は値上がりも値下がりもあるので期待値は 0。余裕があれば少し買う
        return o.id === 'buy' ? (p.money - o.price >= KEEP_CASH ? 1 : -1) : 0;
      case 'insurance':
        // 災難は平均 23 万円くらい。この先に来そうな回数で判断する
        return o.id === 'buy' ? ahead.disasters * 0.3 * 23 - INSURANCE_COST : 0;
      case 'gamble':
        return o.id === 'play' ? (p.money - GAMBLE_COST >= KEEP_CASH ? GAMBLE_WIN / 2 - GAMBLE_COST : -1) : 0;
      default:
        return 0;
    }
  };
  let best = options[0];
  let bestScore = -Infinity;
  for (const o of options) {
    const v = score(o) + rng.next() * 2; // 少しだけ揺らす
    if (v > bestScore) {
      best = o;
      bestScore = v;
    }
  }
  const action = { type: 'CHOOSE', playerId, option: best.id };
  return validate(state, action) ? null : action;
}
