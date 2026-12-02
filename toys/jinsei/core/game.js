// ゲームの中核。reduce(state, action) → { state, events } は純粋関数。
// state はプレーンな JSON だけで、乱数の内部状態（rng）も中に持つ。
// 盤面は state に入れず、seed と length から getBoard で毎回同じものを得る。
//
// action:
//   { type: 'ROLL', playerId }            サイコロをふって進む（phase が 'roll' のとき）
//   { type: 'CHOOSE', playerId, option }  選択肢を選ぶ（phase が 'decide' のとき。option は pending.options の id）
//
// events（演出用の差分。UI はこれを順に見せるだけで、state は巻き戻さない）:
//   dice / move / pass / square / money / payday / job / route / stock / insurance / gamble / market /
//   marry / child / rest / skip / decision / goal / turn / gameOver / error

import { getBoard, JOBS, TUITION } from './board.js';
import { hashSeed, rngStep } from './rng.js';

export const MAX_PLAYERS = 6;
export const NAME_MAX = 12;
export const START_MONEY = 30;
export const MARRY_GIFT = 5; // 結婚のご祝儀（1人あたり）
export const CHILD_GIFT = 3; // 出産のお祝い（1人あたり）
export const KID_BONUS = 15; // ゴール時、子ども1人あたり
export const GOAL_BONUS = [50, 30, 20, 10, 5, 0]; // ゴール順
export const STOCK_START = 20;
export const STOCK_MIN = 5;
export const INSURANCE_COST = 10;
export const GAMBLE_COST = 10;
export const GAMBLE_WIN = 30;
export const PENSION_NO_JOB = 5;
export const COLORS = ['#e8915f', '#4a90d9', '#4caf6a', '#a66bd6', '#d9534f', '#c9a21f'];

// 名前を整える（前後の空白を除き、文字数の上限で切る）
export function cleanName(name, fallback) {
  const s = Array.from(String(name ?? '').trim()).slice(0, NAME_MAX).join('');
  return s || fallback;
}

// config: { seed, length, players: [{ name, cpu }] }
export function createGame(config) {
  const { seed, length } = config;
  const players = config.players ?? [];
  if (players.length < 1 || players.length > MAX_PLAYERS) throw new Error(`players must be 1..${MAX_PLAYERS}`);
  getBoard(String(seed), length); // 長さの検証も兼ねる
  return {
    v: 1,
    seed: String(seed),
    length,
    rng: hashSeed(`${seed}|game`),
    players: players.map((p, i) => ({
      id: `p${i}`,
      name: cleanName(p.name, `プレイヤー${i + 1}`),
      kind: p.cpu ? 'cpu' : 'human',
      color: COLORS[i % COLORS.length],
      pos: 0,
      money: START_MONEY,
      job: null,
      degree: false,
      married: false,
      kids: 0,
      stocks: 0,
      insured: false,
      skip: 0,
      choices: {},
      finished: false,
      goalOrder: 0,
      final: null,
    })),
    turn: 0,
    phase: 'roll',
    pending: null,
    stockPrice: STOCK_START,
    goals: 0,
    actions: 0,
    ranking: null,
  };
}

export function currentPlayer(state) {
  return state.players[state.turn];
}

export function boardOf(state) {
  return getBoard(state.seed, state.length);
}

// 操作の検証。問題があれば { code, message } を返す
export function validate(state, action) {
  if (!action || typeof action !== 'object' || typeof action.type !== 'string') {
    return { code: 'bad_action', message: '操作の形が正しくありません' };
  }
  if (action.type !== 'ROLL' && action.type !== 'CHOOSE') {
    return { code: 'unknown_action', message: `知らない操作です: ${action.type}` };
  }
  if (state.phase === 'over') return { code: 'game_over', message: 'ゲームは終わっています' };
  const p = currentPlayer(state);
  if (action.playerId !== p.id) return { code: 'not_your_turn', message: `${p.name} の番です` };
  if (action.type === 'ROLL' && state.phase !== 'roll') {
    return { code: 'wrong_phase', message: '先に選択肢を選んでください' };
  }
  if (action.type === 'CHOOSE') {
    if (state.phase !== 'decide') return { code: 'wrong_phase', message: '今は選ぶものがありません' };
    if (!state.pending.options.some((o) => o.id === action.option)) {
      return { code: 'bad_option', message: 'その選択肢はありません' };
    }
  }
  return null;
}

export function reduce(state, action) {
  const err = validate(state, action);
  if (err) {
    return { state, events: [{ type: 'error', playerId: action?.playerId ?? null, code: err.code, message: err.message }] };
  }
  const s = structuredClone(state);
  const ev = [];
  if (action.type === 'ROLL') roll(s, ev);
  else choose(s, action.option, ev);
  s.actions += 1;
  return { state: s, events: ev };
}

// ------------------------------------------------------------------ 乱数（state.rng を進める）

function randInt(s, n) {
  const r = rngStep(s.rng);
  s.rng = r.state;
  return Math.floor(r.value * n);
}

function pickDistinct(s, arr, k) {
  const pool = arr.slice();
  const out = [];
  while (out.length < k && pool.length) out.push(pool.splice(randInt(s, pool.length), 1)[0]);
  return out;
}

// ------------------------------------------------------------------ お金

function addMoney(s, ev, p, delta, reason) {
  if (delta === 0) return;
  p.money += delta;
  ev.push({ type: 'money', playerId: p.id, delta, reason, money: p.money });
}

// 他の（まだゴールしていない）全員から amount ずつもらう
function collectFromOthers(s, ev, p, amount, reason) {
  for (const o of s.players) {
    if (o.id === p.id || o.finished) continue;
    addMoney(s, ev, o, -amount, reason);
    addMoney(s, ev, p, amount, reason);
  }
}

function payday(s, ev, p, sq, passing) {
  let amount;
  if (sq.params.kind === 'pension') amount = p.job ? Math.floor(p.job.salary / 2) : PENSION_NO_JOB;
  else amount = p.job ? p.job.salary : 0;
  ev.push({ type: 'payday', playerId: p.id, squareId: sq.id, amount, passing, pension: sq.params.kind === 'pension' });
  addMoney(s, ev, p, amount, sq.params.kind === 'pension' ? '年金' : '給料');
}

// ------------------------------------------------------------------ 手番

function roll(s, ev) {
  const board = boardOf(s);
  const p = currentPlayer(s);
  const value = 1 + randInt(s, 6);
  ev.push({ type: 'dice', playerId: p.id, value });

  const path = [];
  const passed = [];
  for (let i = 0; i < value; i++) {
    const sq = board.squares[p.pos];
    if (sq.type === 'goal') break;
    const nextId = sq.next.length === 1 ? sq.next[0] : (p.choices[sq.id] ?? sq.next[0]);
    p.pos = nextId;
    path.push(nextId);
    const ns = board.squares[nextId];
    if (ns.stop) break;
    if (i < value - 1 && ns.type === 'payday') passed.push(ns);
  }
  ev.push({ type: 'move', playerId: p.id, path });
  for (const sq of passed) payday(s, ev, p, sq, true);

  land(s, ev, p, board.squares[p.pos]);
  if (s.phase === 'roll') endTurn(s, ev);
}

function setPending(s, ev, p, sq, kind, options) {
  s.phase = 'decide';
  s.pending = { kind, squareId: sq.id, options };
  ev.push({ type: 'decision', playerId: p.id, kind, squareId: sq.id, options });
}

function land(s, ev, p, sq) {
  ev.push({ type: 'square', playerId: p.id, squareId: sq.id, squareType: sq.type, text: sq.text });
  const pr = sq.params;
  switch (sq.type) {
    case 'money': {
      if (pr.insurable && p.insured) {
        ev.push({ type: 'insurance', playerId: p.id, used: true });
      } else {
        addMoney(s, ev, p, pr.amount, sq.text);
      }
      break;
    }
    case 'payday':
      payday(s, ev, p, sq, false);
      break;
    case 'rest':
      p.skip += 1;
      ev.push({ type: 'rest', playerId: p.id });
      break;
    case 'market': {
      const before = s.stockPrice;
      s.stockPrice = Math.max(STOCK_MIN, s.stockPrice + pr.delta);
      ev.push({ type: 'market', playerId: p.id, delta: s.stockPrice - before, price: s.stockPrice });
      break;
    }
    case 'marry':
      if (!p.married) {
        p.married = true;
        ev.push({ type: 'marry', playerId: p.id });
        collectFromOthers(s, ev, p, MARRY_GIFT, 'ご祝儀');
      }
      break;
    case 'child':
      p.kids += pr.count;
      ev.push({ type: 'child', playerId: p.id, count: pr.count, kids: p.kids });
      collectFromOthers(s, ev, p, CHILD_GIFT * pr.count, '出産祝い');
      break;
    case 'job': {
      const pool = p.degree ? JOBS.degree : JOBS.basic;
      const offers = pickDistinct(s, pool, 3).map((j) => ({ id: j.id, label: `${j.name}（給料${j.salary}万円）`, job: j }));
      if (p.job) offers.push({ id: 'keep', label: `今の仕事を続ける（${p.job.name}）`, job: null });
      setPending(s, ev, p, sq, 'job', offers);
      break;
    }
    case 'branch':
      setPending(s, ev, p, sq, 'branch', pr.options.map((o) => ({ ...o })));
      break;
    case 'choice': {
      if (pr.kind === 'stock') {
        if (p.money >= s.stockPrice) {
          setPending(s, ev, p, sq, 'stock', [
            { id: 'buy', label: `1株買う（${s.stockPrice}万円）`, price: s.stockPrice },
            { id: 'skip', label: '買わない' },
          ]);
        } else ev.push({ type: 'stock', playerId: p.id, bought: false, reason: 'お金が足りない' });
      } else if (pr.kind === 'insurance') {
        if (p.insured) ev.push({ type: 'insurance', playerId: p.id, already: true });
        else if (p.money >= INSURANCE_COST) {
          setPending(s, ev, p, sq, 'insurance', [
            { id: 'buy', label: `保険に入る（${INSURANCE_COST}万円）`, price: INSURANCE_COST },
            { id: 'skip', label: '入らない' },
          ]);
        } else ev.push({ type: 'insurance', playerId: p.id, bought: false, reason: 'お金が足りない' });
      } else if (pr.kind === 'gamble') {
        if (p.money >= GAMBLE_COST) {
          setPending(s, ev, p, sq, 'gamble', [
            { id: 'play', label: `賭ける（${GAMBLE_COST}万円、4以上で${GAMBLE_WIN}万円）`, price: GAMBLE_COST },
            { id: 'skip', label: 'やめておく' },
          ]);
        } else ev.push({ type: 'gamble', playerId: p.id, played: false, reason: 'お金が足りない' });
      }
      break;
    }
    case 'goal':
      reachGoal(s, ev, p);
      break;
    default:
      break;
  }
}

function choose(s, optionId, ev) {
  const p = currentPlayer(s);
  const { kind, squareId, options } = s.pending;
  const opt = options.find((o) => o.id === optionId);
  s.pending = null;
  s.phase = 'roll';
  switch (kind) {
    case 'job':
      if (opt.job) p.job = { ...opt.job };
      ev.push({ type: 'job', playerId: p.id, job: p.job, kept: !opt.job });
      break;
    case 'branch':
      p.choices[squareId] = opt.next;
      ev.push({ type: 'route', playerId: p.id, squareId, option: opt.id, label: opt.label });
      if (opt.degree) p.degree = true;
      if (opt.cost) addMoney(s, ev, p, -opt.cost, '学費');
      break;
    case 'stock':
      if (opt.id === 'buy') {
        p.stocks += 1;
        ev.push({ type: 'stock', playerId: p.id, bought: true, price: s.stockPrice, stocks: p.stocks });
        addMoney(s, ev, p, -s.stockPrice, '株を買った');
      } else ev.push({ type: 'stock', playerId: p.id, bought: false });
      break;
    case 'insurance':
      if (opt.id === 'buy') {
        p.insured = true;
        ev.push({ type: 'insurance', playerId: p.id, bought: true });
        addMoney(s, ev, p, -INSURANCE_COST, '保険料');
      } else ev.push({ type: 'insurance', playerId: p.id, bought: false });
      break;
    case 'gamble':
      if (opt.id === 'play') {
        const value = 1 + randInt(s, 6);
        const win = value >= 4;
        ev.push({ type: 'gamble', playerId: p.id, played: true, value, win });
        addMoney(s, ev, p, -GAMBLE_COST, '賭け');
        if (win) addMoney(s, ev, p, GAMBLE_WIN, '賭けに勝った');
      } else ev.push({ type: 'gamble', playerId: p.id, played: false });
      break;
    default:
      break;
  }
  endTurn(s, ev);
}

function reachGoal(s, ev, p) {
  p.finished = true;
  s.goals += 1;
  p.goalOrder = s.goals;
  const stocks = p.stocks * s.stockPrice;
  const kids = p.kids * KID_BONUS;
  const bonus = GOAL_BONUS[p.goalOrder - 1] ?? 0;
  p.final = { money: p.money, stocks, kids, bonus, total: p.money + stocks + kids + bonus };
  ev.push({ type: 'goal', playerId: p.id, order: p.goalOrder, final: p.final });
  if (s.players.every((x) => x.finished)) {
    s.phase = 'over';
    s.ranking = s.players
      .slice()
      .sort((a, b) => b.final.total - a.final.total || a.goalOrder - b.goalOrder)
      .map((x, i) => ({ playerId: x.id, rank: i + 1, total: x.final.total }));
    ev.push({ type: 'gameOver', ranking: s.ranking });
  }
}

// 次の手番へ。ゴール済みは飛ばし、休みの人は休みを1つ減らして飛ばす
function endTurn(s, ev) {
  if (s.phase === 'over') return;
  const n = s.players.length;
  let i = s.turn;
  for (;;) {
    i = (i + 1) % n;
    const p = s.players[i];
    if (p.finished) continue;
    if (p.skip > 0) {
      p.skip -= 1;
      ev.push({ type: 'skip', playerId: p.id });
      continue;
    }
    break;
  }
  s.turn = i;
  s.phase = 'roll';
  ev.push({ type: 'turn', playerId: s.players[i].id });
}

// 表示用：今の資産の目安（所持金 + 株の時価 + 子どものボーナス）
export function netWorth(state, p) {
  if (p.final) return p.final.total;
  return p.money + p.stocks * state.stockPrice + p.kids * KID_BONUS;
}

export { TUITION };
