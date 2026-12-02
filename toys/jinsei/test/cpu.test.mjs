import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LENGTHS } from '../core/board.js';
import { createGame, validate } from '../core/game.js';
import { decide } from '../core/cpu.js';
import { createRng } from '../core/rng.js';
import { cpuPlayers, playOut } from './helpers.mjs';

// 1人あたりの手数の上限：マスは1手で1つ以上進み、休みと選択肢は合わせてもマス数を超えない
const limitFor = (length, players) => players * LENGTHS[length].squares * 1.5 * 3;

test('CPU だけで6人のゲームを100局：全局が規定の手数以内に終わり、decide の action は一度も弾かれない', () => {
  const lens = Object.keys(LENGTHS);
  for (let g = 0; g < 100; g++) {
    const length = lens[g % lens.length];
    const limit = limitFor(length, 6);
    const { state, actions } = playOut({
      seed: `cpu-${g}`, length, players: cpuPlayers(6), cpuSeed: `brain-${g}`, maxActions: limit,
      onStep(prev, action, next, events) {
        assert.equal(validate(prev, action), null);
        assert.notEqual(events[0]?.type, 'error', JSON.stringify(events[0]));
      },
    });
    assert.equal(state.phase, 'over');
    assert.ok(actions.length <= limit);
  }
});

test('人数 1〜6 人、全長さで最後まで進む', () => {
  for (const length of Object.keys(LENGTHS)) {
    for (let n = 1; n <= 6; n++) {
      const { state } = playOut({ seed: `n${n}`, length, players: cpuPlayers(n), maxActions: limitFor(length, n) });
      assert.equal(state.ranking.length, n);
    }
  }
});

test('decide は state を変えず、手番でなければ null', () => {
  const s = createGame({ seed: 'd', length: 'short', players: cpuPlayers(2) });
  const before = JSON.stringify(s);
  const rng = createRng(1);
  assert.deepEqual(decide(s, 'p0', rng), { type: 'ROLL', playerId: 'p0' });
  assert.equal(decide(s, 'p1', rng), null);
  assert.equal(JSON.stringify(s), before);
});
