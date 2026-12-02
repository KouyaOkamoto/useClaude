import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, reduce, GOAL_BONUS, KID_BONUS, START_MONEY, NAME_MAX } from '../core/game.js';
import { getBoard, LENGTHS } from '../core/board.js';
import { cpuPlayers, playOut } from './helpers.mjs';

const LENS = Object.keys(LENGTHS);
const roundTrip = (s) => JSON.parse(JSON.stringify(s));

test('createGame：人数の検証と、名前の上限', () => {
  assert.throws(() => createGame({ seed: 1, length: 'short', players: [] }));
  assert.throws(() => createGame({ seed: 1, length: 'short', players: cpuPlayers(7) }));
  assert.throws(() => createGame({ seed: 1, length: 'nope', players: cpuPlayers(1) }));
  const s = createGame({ seed: 1, length: 'short', players: [{ name: 'あ'.repeat(30) }, { name: '  ' }] });
  assert.equal(Array.from(s.players[0].name).length, NAME_MAX);
  assert.equal(s.players[1].name, 'プレイヤー2');
  assert.equal(s.players[0].money, START_MONEY);
  assert.equal(s.phase, 'roll');
  assert.deepEqual(roundTrip(s), s);
});

test('同じシードと同じ action 列なら、最終 state が一致する（リプレイ）', () => {
  for (const L of LENS) {
    for (let g = 0; g < 10; g++) {
      const cfg = { seed: `replay-${g}`, length: L, players: cpuPlayers(1 + (g % 6)) };
      const { state: final, actions } = playOut({ ...cfg, cpuSeed: `c${g}` });
      // リプレイ（CPU は使わず、記録した action をそのまま流す）
      let s = createGame(cfg);
      for (const a of actions) s = reduce(roundTrip(s), roundTrip(a)).state;
      assert.deepEqual(s, final);
      // もう一度、途中で JSON を通しても同じ
      let t = createGame(cfg);
      for (const a of actions) t = roundTrip(reduce(t, a).state);
      assert.deepEqual(t, final);
    }
  }
});

test('各 action の前後で、state は JSON を通しても等価', () => {
  for (const L of LENS) {
    playOut({
      seed: `json-${L}`, length: L, players: cpuPlayers(6),
      onStep(prev, action, next, events) {
        assert.deepEqual(roundTrip(prev), prev);
        assert.deepEqual(roundTrip(next), next);
        assert.deepEqual(roundTrip(events), events);
      },
    });
  }
});

test('reduce は渡された state を書き換えない', () => {
  playOut({
    seed: 'immut', length: 'normal', players: cpuPlayers(3),
    onStep(prev, action) {
      const before = JSON.stringify(prev);
      reduce(prev, action);
      assert.equal(JSON.stringify(prev), before);
    },
  });
});

function expectRejected(state, action, code) {
  const before = structuredClone(state);
  const { state: after, events } = reduce(state, action);
  assert.equal(after, state, 'state は同じもの');
  assert.deepEqual(state, before, 'state は変わらない');
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'error');
  assert.equal(events[0].code, code);
}

// 最初に選択肢が出るところまで進める
function untilDecide(seed) {
  let found = null;
  try {
    playOut({
      seed, length: 'normal', players: cpuPlayers(3),
      onStep(prev, action, next) {
        if (!found && next.phase === 'decide') { found = next; throw new Error('stop'); }
      },
    });
  } catch (e) {
    if (e.message !== 'stop') throw e;
  }
  return found;
}

test('不正な action は state を変えずにエラーイベントを返す', () => {
  const s = createGame({ seed: 'bad', length: 'short', players: cpuPlayers(3) });
  expectRejected(s, { type: 'ROLL', playerId: 'p1' }, 'not_your_turn');
  expectRejected(s, { type: 'ROLL', playerId: 'p9' }, 'not_your_turn');
  expectRejected(s, { type: 'CHOOSE', playerId: 'p0', option: 'buy' }, 'wrong_phase');
  expectRejected(s, { type: 'JUMP', playerId: 'p0' }, 'unknown_action');
  expectRejected(s, null, 'bad_action');
  expectRejected(s, { playerId: 'p0' }, 'bad_action');

  const d = untilDecide('bad-decide');
  assert.ok(d, '選択肢の場面が来ない');
  const cur = d.players[d.turn].id;
  const other = d.players[(d.turn + 1) % d.players.length].id;
  expectRejected(d, { type: 'ROLL', playerId: cur }, 'wrong_phase');
  expectRejected(d, { type: 'CHOOSE', playerId: cur, option: 'no-such-option' }, 'bad_option');
  expectRejected(d, { type: 'CHOOSE', playerId: other, option: d.pending.options[0].id }, 'not_your_turn');

  const { state: over } = playOut({ seed: 'bad-over', length: 'short', players: cpuPlayers(2) });
  expectRejected(over, { type: 'ROLL', playerId: over.players[over.turn].id }, 'game_over');
});

// 盤面の中から条件に合うマスを探す
function findSquare(board, pred) {
  return board.squares.find(pred);
}

test('給料日：通過でも止まっても給料をもらう', () => {
  const s0 = createGame({ seed: 'pay', length: 'long', players: [{ name: 'A' }] });
  const board = getBoard(s0.seed, s0.length);
  const pay = findSquare(board, (q) => q.type === 'payday' && q.params.kind === 'salary');
  const before = board.squares.find((q) => q.next.length === 1 && q.next[0] === pay.id);
  let passed = 0;
  let landed = 0;
  for (let k = 0; k < 60; k++) {
    const s = structuredClone(s0);
    s.rng = k * 7919; // サイコロの目を変える
    s.players[0].pos = before.id;
    s.players[0].job = { id: 'x', name: 'テスト', salary: 20 };
    const { events } = reduce(s, { type: 'ROLL', playerId: 'p0' });
    const move = events.find((e) => e.type === 'move');
    if (!move.path.includes(pay.id)) continue;
    const pays = events.filter((e) => e.type === 'payday' && e.squareId === pay.id);
    assert.equal(pays.length, 1, '1回だけもらう');
    assert.equal(pays[0].amount, 20);
    if (pays[0].passing) passed++;
    else landed++;
  }
  assert.ok(passed > 0 && landed > 0, `通過 ${passed} 回、止まる ${landed} 回`);
});

test('1回休み：次の自分の番を飛ばす', () => {
  const s0 = createGame({ seed: 'rest', length: 'normal', players: [{ name: 'A' }, { name: 'B' }] });
  let checked = 0;
  for (let k = 0; k < 30; k++) {
    const s = structuredClone(s0);
    s.rng = k * 104729;
    s.players[0].skip = 1;
    s.turn = 1;
    const { state, events } = reduce(s, { type: 'ROLL', playerId: 'p1' });
    if (state.phase !== 'roll' || events.some((e) => e.type === 'rest')) continue; // 選択肢や、自分も休みになった場合は別
    assert.ok(events.some((e) => e.type === 'skip' && e.playerId === 'p0'));
    assert.equal(state.turn, 1);
    assert.equal(state.players[0].skip, 0);
    checked++;
  }
  assert.ok(checked > 0);
});

test('ゴール：資産 = 所持金 + 株の時価 + 子ども + ゴール順ボーナス、全員そろうと順位が決まる', () => {
  const { state } = playOut({ seed: 'goal', length: 'short', players: cpuPlayers(4) });
  assert.equal(state.phase, 'over');
  const orders = state.players.map((p) => p.goalOrder).sort();
  assert.deepEqual(orders, [1, 2, 3, 4]);
  for (const p of state.players) {
    const f = p.final;
    assert.equal(f.kids, p.kids * KID_BONUS);
    assert.equal(f.bonus, GOAL_BONUS[p.goalOrder - 1]);
    assert.equal(f.total, f.money + f.stocks + f.kids + f.bonus);
    assert.equal(p.pos, getBoard(state.seed, state.length).goal);
  }
  const totals = state.ranking.map((r) => r.total);
  assert.deepEqual(totals, totals.slice().sort((a, b) => b - a));
  assert.deepEqual(state.ranking.map((r) => r.rank), [1, 2, 3, 4]);
});
