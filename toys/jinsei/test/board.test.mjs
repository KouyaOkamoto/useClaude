import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateBoard, getBoard, LENGTHS } from '../core/board.js';

const LENS = Object.keys(LENGTHS);

test('同じシードと長さなら同じ盤面、違うシードなら違う盤面', () => {
  for (const L of LENS) {
    assert.deepEqual(generateBoard('hello', L), generateBoard('hello', L));
    const base = JSON.stringify(generateBoard('seed-0', L).squares);
    for (let i = 1; i <= 20; i++) {
      assert.notEqual(JSON.stringify(generateBoard(`seed-${i}`, L).squares), base, `${L} seed-${i}`);
    }
  }
});

test('盤面はプレーンな JSON', () => {
  for (const L of LENS) {
    const b = generateBoard(7, L);
    assert.deepEqual(JSON.parse(JSON.stringify(b)), b);
  }
});

test('知らない長さはエラー', () => {
  assert.throws(() => generateBoard('x', 'huge'));
});

// 全長さ × シード100個：スタートから全マスへ行けて、全マスからゴールへ行けて、輪にならない
test('全長さ × シード100個で、ゴールまで到達できる', () => {
  for (const L of LENS) {
    for (let i = 0; i < 100; i++) {
      const b = generateBoard(`reach-${i}`, L);
      const { squares, start, goal } = b;
      assert.equal(squares[start].type, 'start');
      assert.equal(squares[goal].type, 'goal');
      assert.equal(squares[goal].next.length, 0);
      squares.forEach((sq, id) => {
        assert.equal(sq.id, id);
        if (id !== goal) assert.ok(sq.next.length >= 1, `${L} ${i} #${id} 行き止まり`);
        for (const n of sq.next) assert.ok(n >= 0 && n < squares.length);
        if (sq.type === 'branch') {
          assert.equal(sq.next.length, 2);
          assert.ok(sq.stop);
          assert.deepEqual(sq.params.options.map((o) => o.next), sq.next);
        } else if (id !== goal) assert.equal(sq.next.length, 1, `${L} ${i} #${id}`);
      });

      // 輪がない（トポロジカル順に並べられる）
      const indeg = squares.map(() => 0);
      for (const sq of squares) for (const n of sq.next) indeg[n]++;
      const queue = squares.filter((_, id) => indeg[id] === 0).map((sq) => sq.id);
      assert.deepEqual(queue, [start], '入口はスタートだけ');
      let seen = 0;
      while (queue.length) {
        const id = queue.shift();
        seen++;
        for (const n of squares[id].next) if (--indeg[n] === 0) queue.push(n);
      }
      assert.equal(seen, squares.length, `${L} ${i}: 輪がある`);

      // 全マスからゴールへ
      const canReach = new Set([goal]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const sq of squares) {
          if (!canReach.has(sq.id) && sq.next.some((n) => canReach.has(n))) {
            canReach.add(sq.id);
            changed = true;
          }
        }
      }
      assert.equal(canReach.size, squares.length, `${L} ${i}: ゴールへ行けないマスがある`);

      // 区間に全マスがちょうど1回ずつ出てくる
      const ids = b.segments.flatMap((s) => (s.kind === 'line' ? s.ids : s.lanes.flatMap((l) => l.ids)));
      assert.deepEqual(ids.slice().sort((x, y) => x - y), squares.map((s) => s.id));
    }
  }
});

test('長さの目安：短い方の道で 30 / 60 / 100 マス前後、分岐は 1〜2 か所', () => {
  for (const L of LENS) {
    for (let i = 0; i < 20; i++) {
      const b = generateBoard(`len-${i}`, L);
      // 最短経路のマス数（スタートとゴールを含む）
      const dist = new Map([[b.start, 1]]);
      const order = [b.start];
      for (const id of order) for (const n of b.squares[id].next) if (!dist.has(n)) { dist.set(n, dist.get(id) + 1); order.push(n); }
      const n = dist.get(b.goal);
      const target = LENGTHS[L].squares;
      assert.ok(Math.abs(n - target) <= target * 0.15, `${L}: ${n} マス`);
      const branches = b.squares.filter((s) => s.type === 'branch').length;
      assert.ok(branches >= 1 && branches <= 2);
      for (const t of ['payday', 'job', 'marry', 'child', 'choice', 'money']) {
        assert.ok(b.squares.some((s) => s.type === t), `${L} に ${t} がない`);
      }
    }
  }
});

test('getBoard は同じものを返し、凍結されている', () => {
  const a = getBoard('cache', 'normal');
  assert.equal(getBoard('cache', 'normal'), a);
  assert.ok(Object.isFrozen(a.squares[0].next));
});
