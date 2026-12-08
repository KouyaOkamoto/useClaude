import { describe, expect, it } from "vitest";
import { PadTracker } from "../src/core/game/pad";
import { LENGTH, MALLET_R, PUCK_R, WIDTH, World, clampToZone, zone, type WorldEvent } from "../src/games/hockey/physics";
import { moveToOther, randomTeams, swapPlayers, validTeams } from "../src/games/hockey/teams";
import { DEFAULT_SETTINGS, normalizeSettings } from "../src/games/hockey/settings";

type PadEv = Parameters<PadTracker["onEvent"]>[0];
const pad = (phase: PadEv["phase"], stroke: number, dx: number, dy: number, at = 0): PadEv => ({ kind: "pad", id: "move", phase, stroke, dx, dy, at });

describe("PadTracker（相対操作）", () => {
  const box = (p: { x: number; y: number }) => ({ x: Math.min(1, Math.max(0, p.x)), y: Math.min(1, Math.max(0, p.y)) });

  it("指を置いた瞬間の位置を起点に、移動量 × gain だけ動く", () => {
    const t = new PadTracker({ gain: 0.01 });
    t.onEvent(pad("start", 1, 0, 0), { x: 0.5, y: 0.5 });
    expect(t.target).toEqual({ x: 0.5, y: 0.5 });
    t.onEvent(pad("move", 1, 10, -20, 1), { x: 0.5, y: 0.5 });
    expect(t.target!.x).toBeCloseTo(0.6);
    expect(t.target!.y).toBeCloseTo(0.3);
  });

  it("指を離して別の場所に置いても飛ばず、その時点の位置から続ける", () => {
    const t = new PadTracker({ gain: 0.01 });
    t.onEvent(pad("start", 1, 0, 0), { x: 0.5, y: 0.5 });
    t.onEvent(pad("end", 1, 20, 0, 2), { x: 0.5, y: 0.5 });
    expect(t.target!.x).toBeCloseTo(0.7);
    // マレットは 0.68 までしか行っていなかった（速さの上限など）→ そこが新しい起点
    t.onEvent(pad("start", 2, 0, 0, 3), { x: 0.68, y: 0.5 });
    expect(t.target).toEqual({ x: 0.68, y: 0.5 });
    t.onEvent(pad("move", 2, -10, 0, 4), { x: 0.68, y: 0.5 });
    expect(t.target!.x).toBeCloseTo(0.58);
  });

  it("範囲の外に出た分は捨てる（戻すとすぐ戻る）", () => {
    const t = new PadTracker({ gain: 0.01, clamp: box });
    t.onEvent(pad("start", 1, 0, 0), { x: 0.9, y: 0.5 });
    t.onEvent(pad("move", 1, 50, 0, 1), { x: 0.9, y: 0.5 }); // 0.9 + 0.5 → 1 で止まる
    expect(t.target!.x).toBe(1);
    t.onEvent(pad("move", 1, 40, 0, 2), { x: 1, y: 0.5 }); // 少し戻すと、すぐ戻る
    expect(t.target!.x).toBeCloseTo(0.9);
  });

  it("move が落ちても、合計の移動量なので次の値で追いつく", () => {
    const t = new PadTracker({ gain: 0.01 });
    t.onEvent(pad("start", 1, 0, 0), { x: 0, y: 0 });
    t.onEvent(pad("move", 1, 5, 0, 1), { x: 0, y: 0 });
    // 10, 15 が落ちた
    t.onEvent(pad("move", 1, 20, 0, 4), { x: 0, y: 0 });
    expect(t.target!.x).toBeCloseTo(0.2);
  });

  it("順序が入れ替わって届いた古い move は捨てる", () => {
    const t = new PadTracker({ gain: 0.01 });
    t.onEvent(pad("start", 1, 0, 0), { x: 0, y: 0 });
    t.onEvent(pad("move", 1, 30, 0, 3), { x: 0, y: 0 });
    expect(t.onEvent(pad("move", 1, 10, 0, 2), { x: 0, y: 0 })).toBe(false);
    expect(t.target!.x).toBeCloseTo(0.3);
  });

  it("離した後に遅れて届いた前の指の move は捨てる", () => {
    const t = new PadTracker({ gain: 0.01 });
    t.onEvent(pad("start", 1, 0, 0), { x: 0, y: 0 });
    t.onEvent(pad("end", 1, 10, 0, 2), { x: 0, y: 0 });
    t.onEvent(pad("start", 2, 0, 0, 3), { x: 0.1, y: 0 });
    expect(t.onEvent(pad("move", 1, 50, 0, 1), { x: 0.1, y: 0 })).toBe(false);
    expect(t.target!.x).toBeCloseTo(0.1);
  });

  it("start より先に move が届いたら、そこで指を置いたことにする（飛ばない）。後から届いた start は無視", () => {
    const t = new PadTracker({ gain: 0.01 });
    t.onEvent(pad("move", 7, 10, 0, 1), { x: 0.4, y: 0.4 });
    expect(t.target).toEqual({ x: 0.4, y: 0.4 });
    expect(t.onEvent(pad("start", 7, 0, 0, 0), { x: 0.4, y: 0.4 })).toBe(false);
    t.onEvent(pad("move", 7, 20, 0, 2), { x: 0.4, y: 0.4 });
    expect(t.target!.x).toBeCloseTo(0.5);
  });

  it("reset：指を置いたまま位置を戻されたら、そこを起点にし直す", () => {
    const t = new PadTracker({ gain: 0.01 });
    t.onEvent(pad("start", 1, 0, 0), { x: 0.5, y: 0.5 });
    t.onEvent(pad("move", 1, 10, 0, 1), { x: 0.5, y: 0.5 });
    t.reset({ x: 0.2, y: 0.5 });
    t.onEvent(pad("move", 1, 15, 0, 2), { x: 0.2, y: 0.5 });
    expect(t.target!.x).toBeCloseTo(0.25);
  });
});

function world(): World {
  return new World({ maxPuckSpeed: 3 });
}

function run(w: World, seconds: number): WorldEvent[] {
  const out: WorldEvent[] = [];
  for (let t = 0; t < seconds; t += 1 / 60) out.push(...w.advance(1 / 60));
  return out;
}

describe("ホッケーの物理", () => {
  it("マレットは自分の陣地（中央線まで）から出ない", () => {
    const w = world();
    w.addMallet("a", 0, { x: 0.3, y: 0.5 });
    w.addMallet("b", 1, { x: 1.5, y: 0.5 });
    w.setTarget("a", { x: 5, y: -5 });
    w.setTarget("b", { x: 0, y: 9 });
    run(w, 1);
    const a = w.mallets.get("a")!, b = w.mallets.get("b")!;
    expect(a.x).toBeCloseTo(LENGTH / 2 - MALLET_R);
    expect(a.y).toBeCloseTo(MALLET_R);
    expect(b.x).toBeCloseTo(LENGTH / 2 + MALLET_R);
    expect(b.y).toBeCloseTo(WIDTH - MALLET_R);
    expect(clampToZone(0, { x: 1, y: 0.5 }).x).toBe(zone(0).x1);
  });

  it("動かしたマレットで打つと、パックが飛ぶ（打った人が記録される）", () => {
    const w = world();
    w.addMallet("a", 0, { x: 0.3, y: 0.5 });
    w.serve(0); // x = LENGTH/4 = 0.45
    w.mallets.get("a")!.x = 0.2;
    w.mallets.get("a")!.tx = 0.2;
    w.setTarget("a", { x: 0.6, y: 0.5 });
    const ev = run(w, 0.2);
    expect(ev.some((e) => e.type === "hit" && e.id === "a")).toBe(true);
    expect(w.puck.vx).toBeGreaterThan(1);
    expect(w.lastTouch).toEqual({ id: "a", team: 0 });
  });

  it("速く動かすほど強く打てる（上限はある）", () => {
    const speedAfter = (to: number) => {
      const w = world();
      w.addMallet("a", 0, { x: 0.2, y: 0.5 });
      w.serve(0);
      w.mallets.get("a")!.x = 0.2;
      w.setTarget("a", { x: to, y: 0.5 });
      run(w, 0.15);
      return Math.hypot(w.puck.vx, w.puck.vy);
    };
    const slow = (() => {
      const w = world();
      w.addMallet("a", 0, { x: 0.2, y: 0.5 });
      w.serve(0);
      // ゆっくり押す
      for (let i = 0; i < 60; i++) {
        w.setTarget("a", { x: 0.2 + (i / 60) * 0.3, y: 0.5 });
        w.advance(1 / 60);
      }
      return Math.hypot(w.puck.vx, w.puck.vy);
    })();
    const fast = speedAfter(0.8);
    expect(fast).toBeGreaterThan(slow);
    expect(fast).toBeLessThanOrEqual(3 + 1e-9);
  });

  it("壁で跳ね返る", () => {
    const w = world();
    w.serve(null);
    w.puck.vx = 0;
    w.puck.vy = -2;
    const ev = run(w, 0.5);
    expect(ev.some((e) => e.type === "wall")).toBe(true);
    expect(w.puck.vy).toBeGreaterThan(0);
    expect(w.puck.y).toBeGreaterThanOrEqual(PUCK_R);
  });

  it("ゴールの口に入ったら、相手チームの点（最後に触った人が得点者）", () => {
    const w = world();
    w.addMallet("b", 1, { x: 1.5, y: 0.5 });
    w.serve(null);
    w.lastTouch = { id: "b", team: 1 };
    w.puck.vx = -2.5;
    w.puck.vy = 0;
    const goal = run(w, 1.5).find((e) => e.type === "goal");
    expect(goal).toEqual({ type: "goal", team: 1, by: "b", own: false });
    expect(w.frozen).toBe(true);
  });

  it("口の外の壁では跳ね返って点にならない", () => {
    const w = world();
    w.serve(null);
    w.puck.y = 0.15;
    w.puck.vx = -2.5;
    w.puck.vy = 0;
    const ev = run(w, 1);
    expect(ev.some((e) => e.type === "goal")).toBe(false);
    expect(w.puck.vx).toBeGreaterThan(0);
  });

  it("自分のゴールに入れたらオウンゴール", () => {
    const w = world();
    w.serve(null);
    w.lastTouch = { id: "a", team: 0 };
    w.puck.vx = -2.5;
    const goal = run(w, 1.5).find((e) => e.type === "goal");
    expect(goal).toEqual({ type: "goal", team: 1, by: "a", own: true });
  });

  it("速いパックもマレットをすり抜けない", () => {
    const w = world();
    w.addMallet("a", 0, { x: 0.3, y: 0.5 });
    w.serve(null);
    w.puck.vx = -3;
    run(w, 0.6);
    expect(w.puck.x).toBeGreaterThan(0.3);
  });

  it("壁際に押し付けても、パックはリンクの外に出ない", () => {
    const w = world();
    w.addMallet("a", 0, { x: 0.4, y: 0.3 });
    w.serve(null);
    w.puck.x = 0.4;
    w.puck.y = PUCK_R + 0.001;
    w.setTarget("a", { x: 0.4, y: 0 });
    run(w, 0.5);
    expect(w.puck.y).toBeGreaterThanOrEqual(PUCK_R - 1e-9);
    const a = w.mallets.get("a")!;
    expect(Math.hypot(a.x - w.puck.x, a.y - w.puck.y)).toBeGreaterThanOrEqual(MALLET_R + PUCK_R - 1e-6);
  });

  it("味方どうしのマレットは重ならない", () => {
    const w = world();
    w.addMallet("a", 0, { x: 0.3, y: 0.3 });
    w.addMallet("b", 0, { x: 0.3, y: 0.7 });
    w.setTarget("a", { x: 0.3, y: 0.5 });
    w.setTarget("b", { x: 0.3, y: 0.5 });
    run(w, 0.5);
    const a = w.mallets.get("a")!, b = w.mallets.get("b")!;
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(MALLET_R * 2 - 1e-6);
  });

  it("サーブ：点を取られた側の陣地に置き、重なるマレットはどける", () => {
    const w = world();
    w.addMallet("a", 0, { x: LENGTH / 4, y: 0.5 });
    w.serve(0);
    expect(w.puck.x).toBeCloseTo(LENGTH / 4);
    const a = w.mallets.get("a")!;
    expect(Math.hypot(a.x - w.puck.x, a.y - w.puck.y)).toBeGreaterThan(MALLET_R + PUCK_R);
    expect(a.x).toBeLessThan(w.puck.x);
  });

  it("止まったパックの時間を数える", () => {
    const w = world();
    w.serve(0);
    run(w, 1);
    expect(w.stillFor).toBeGreaterThan(0.9);
  });
});

describe("ホッケーのチーム分け", () => {
  const rnd = (seq: number[]) => () => (seq.length ? seq.shift()! : 0.3);
  it("2 人は 1 対 1、3 人は 2 対 1、4 人は 2 対 2", () => {
    for (const [n, sizes] of [[2, [1, 1]], [3, [1, 2]], [4, [2, 2]]] as const) {
      const t = randomTeams(Array.from({ length: n }, (_, i) => `p${i}`), rnd([0.1, 0.5, 0.9, 0.3, 0.7]));
      expect([t[0].length, t[1].length].sort()).toEqual([...sizes]);
      expect(validTeams(t)).toBe(true);
      expect(new Set([...t[0], ...t[1]]).size).toBe(n);
    }
  });

  it("移す・入れ替える（1 チーム 1〜2 人）", () => {
    const t: [string[], string[]] = [["a", "b"], ["c"]];
    expect(moveToOther(t, "a")).toEqual([["b"], ["c", "a"]]);
    expect(moveToOther(t, "c")).toBeNull(); // 右が 0 人になる
    expect(moveToOther([["a", "b"], ["c", "d"]], "a")).toBeNull(); // 3 人になる
    expect(swapPlayers(t, "a", "c")).toEqual([["c", "b"], ["a"]]);
    expect(swapPlayers(t, "a", "b")).toBeNull();
  });

  it("設定の正規化", () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ goalsToWin: 99.4, sensitivity: 0.01, puckSpeed: "x" })).toEqual({ goalsToWin: 15, sensitivity: 0.3, puckSpeed: DEFAULT_SETTINGS.puckSpeed });
  });
});
