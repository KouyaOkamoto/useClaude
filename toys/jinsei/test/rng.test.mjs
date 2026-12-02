import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, hashSeed, rngInt, rngStep } from '../core/rng.js';

test('同じシードなら同じ列、違うシードなら違う列', () => {
  const seq = (seed) => { const r = createRng(seed); return Array.from({ length: 20 }, () => r.next()); };
  assert.deepEqual(seq('abc'), seq('abc'));
  assert.notDeepEqual(seq('abc'), seq('abd'));
});

test('rngStep は純粋で、状態は 32 ビットの整数', () => {
  const a = rngStep(12345);
  const b = rngStep(12345);
  assert.deepEqual(a, b);
  assert.ok(Number.isInteger(a.state) && a.state >= 0 && a.state < 2 ** 32);
  assert.ok(a.value >= 0 && a.value < 1);
});

test('rngInt は 0..n-1 をまんべんなく返す', () => {
  let s = hashSeed('dice');
  const counts = new Array(6).fill(0);
  for (let i = 0; i < 6000; i++) {
    const r = rngInt(s, 6);
    s = r.state;
    counts[r.value]++;
  }
  for (const c of counts) assert.ok(c > 850 && c < 1150, `偏り: ${counts}`);
});
