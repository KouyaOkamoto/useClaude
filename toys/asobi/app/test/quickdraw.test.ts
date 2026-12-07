import { describe, expect, it } from "vitest";
import { Round, graceFor } from "../src/games/quickdraw/round";
import { FreeForAll } from "../src/games/quickdraw/free-for-all";
import { Tournament, bracketSize, randomSlots, seedOrder, slotsFromSeeds, validSlots } from "../src/games/quickdraw/tournament";
import { DEFAULT_SETTINGS, normalizeSettings } from "../src/games/quickdraw/settings";

const OPTS = { graceMs: 100, suspectTimeoutMs: 3000 };

/** 人影 1000ms に出現 → 3000ms に解禁（不審者） */
function suspectRound(players = ["a", "b", "c"]) {
  const r = new Round(players, OPTS, 0);
  r.appear("suspect", 1000);
  r.reveal(3000);
  return r;
}

describe("1 回の勝負の判定", () => {
  it("不審者を最初に撃った人が +1。押した時刻で比べる（届いた順ではない）", () => {
    const r = suspectRound();
    expect(r.shoot("b", 3300, 3400)?.kind).toBe("hit");
    expect(r.closed).toBe(true);
    // 後から届いたが、押したのは早い
    expect(r.shoot("a", 3250, 3450)?.kind).toBe("hit");
    expect(r.update(3499)).toBeNull();
    const res = r.update(3500)!;
    expect(res.end).toBe("hit");
    expect(res.winners).toEqual(["a"]);
    expect(res.points).toEqual({ a: 1, b: 0, c: 0 });
    expect(res.shots.find((s) => s.player === "b")!.kind).toBe("slow");
    expect(res.shots.find((s) => s.player === "a")!.reaction).toBe(250);
  });

  it("締め切り（最初の命中 + 猶予）を過ぎて届いた分は数えない", () => {
    const r = suspectRound();
    r.shoot("a", 3300, 3350);
    expect(r.shoot("b", 3200, 3451)).toBeNull();
    expect(r.update(3450)!.winners).toEqual(["a"]);
  });

  it("同時刻（1ms 未満の差）は同着で、両方 +1", () => {
    const r = suspectRound();
    r.shoot("a", 3300.2, 3350);
    r.shoot("b", 3300.9, 3360);
    r.shoot("c", 3301.5, 3370);
    const res = r.update(3450)!;
    expect(res.winners.sort()).toEqual(["a", "b"]);
    expect(res.points).toEqual({ a: 1, b: 1, c: 0 });
  });

  it("解禁前に撃つとフライング（-1）、その回はもう撃てない（2 発目は無視）", () => {
    const r = suspectRound();
    const s = r.shoot("a", 2999, 3010)!;
    expect(s.kind).toBe("flying");
    expect(s.reaction).toBeNull();
    expect(r.canShoot("a")).toBe(false);
    expect(r.shoot("a", 3200, 3250)).toBeNull();
    r.shoot("b", 3400, 3450);
    const res = r.update(3550)!;
    expect(res.points).toEqual({ a: -1, b: 1, c: 0 });
  });

  it("人影が出る前・人影のない間もフライング。回の開始前に押したものは数えない", () => {
    const r = new Round(["a", "b"], OPTS, 500);
    r.appear("suspect", 1000);
    expect(r.shoot("a", 400, 600)).toBeNull();
    expect(r.shoot("a", 800, 900)?.kind).toBe("flying");
  });

  it("一般人を撃つと誤射（-1）。ほかの人にとっては回が続く", () => {
    const r = new Round(["a", "b"], OPTS, 0);
    r.appear("civilian", 1000);
    r.reveal(2000);
    const s = r.shoot("a", 2300, 2350)!;
    expect(s.kind).toBe("misfire");
    expect(s.reaction).toBe(300);
    expect(r.update(2400)).toBeNull();
    expect(r.canShoot("b")).toBe(true);
    r.exit(3500);
    // 一般人が退場した後・次の人影の解禁前はフライング
    r.appear("suspect", 4000);
    r.reveal(6000);
    expect(r.shoot("a", 6100, 6150)).toBeNull(); // 誤射した人の 2 発目
    expect(r.shoot("b", 6200, 6250)?.kind).toBe("hit");
    expect(r.update(6350)!.points).toEqual({ a: -1, b: 1 });
  });

  it("一般人の退場直前に押した分は、次の人影が出た後に届いても誤射", () => {
    const r = new Round(["a", "b"], OPTS, 0);
    r.appear("civilian", 1000);
    r.reveal(2000);
    r.exit(3500);
    r.appear("suspect", 4000);
    expect(r.shoot("a", 3499, 4100)?.kind).toBe("misfire");
    expect(r.shoot("b", 3501, 4100)?.kind).toBe("flying");
  });

  it("撃てる人が全員いなくなったら（誤射・フライング）その時点で終わる。得点は減点だけ", () => {
    const r = new Round(["a", "b"], OPTS, 0);
    r.appear("civilian", 1000);
    r.reveal(2000);
    r.shoot("a", 2100, 2150);
    expect(r.result).toBeNull();
    r.shoot("b", 1900, 2200);
    const res = r.result!;
    expect(res.end).toBe("allout");
    expect(res.points).toEqual({ a: -1, b: -1 });
    expect(r.update(99999)).toBe(res);
  });

  it("切断した人は撃てない人として扱い、残りが全員撃てなくなれば終わる", () => {
    const r = suspectRound(["a", "b"]);
    r.shoot("a", 2000, 2010);
    expect(r.result).toBeNull();
    r.setInactive("b");
    expect(r.result!.end).toBe("allout");
    expect(r.result!.points).toEqual({ a: -1, b: 0 });
  });

  it("不審者が時間内に撃たれなければ、誰も得点なし（逃げる直前の分は猶予の間に届けば数える）", () => {
    const r = suspectRound(["a", "b"]);
    expect(r.update(6000)).toBeNull();
    expect(r.shoot("a", 6000, 6050)?.kind).toBe("late");
    expect(r.update(6099)).toBeNull();
    expect(r.update(6100)!.end).toBe("timeout");
    expect(r.result!.points).toEqual({ a: 0, b: 0 });

    const r2 = suspectRound(["a"]);
    expect(r2.shoot("a", 5999, 6080)?.kind).toBe("hit");
    expect(r2.update(6180)!.winners).toEqual(["a"]);
  });

  it("撃てない人（参加していない人）の入力は無視する", () => {
    const r = suspectRound(["a"]);
    expect(r.shoot("z", 3100, 3150)).toBeNull();
  });

  it("猶予は RTT の最大 + 50ms（100〜300ms）", () => {
    expect(graceFor([10, 20])).toBe(100);
    expect(graceFor([120, null])).toBe(170);
    expect(graceFor([900])).toBe(300);
    expect(graceFor([])).toBe(100);
  });
});

const round = (points: Record<string, number>) => ({ end: "hit" as const, winners: [], points, shots: [], target: null });

describe("全員一緒モード", () => {
  it("本戦の合計で 1 位が 1 人なら勝者", () => {
    const f = new FreeForAll(["a", "b", "c"], 3);
    f.apply(round({ a: 1, b: 0, c: 0 }));
    f.apply(round({ a: 0, b: 1, c: -1 }));
    expect(f.phase).toBe("main");
    f.apply(round({ a: 1, b: 0, c: 0 }));
    expect(f.phase).toBe("done");
    expect(f.winner).toBe("a");
    expect(f.standings().map((s) => [s.player, s.rank])).toEqual([["a", 1], ["b", 2], ["c", 3]]);
  });

  it("2 人が並んだら、その 2 人だけで再戦（再戦の点だけで比べる）", () => {
    const f = new FreeForAll(["a", "b", "c"], 2);
    f.apply(round({ a: 1, b: 0, c: 0 }));
    f.apply(round({ a: 0, b: 1, c: 0 }));
    expect(f.phase).toBe("rematch");
    expect(f.contenders).toEqual(["a", "b"]);
    expect(f.shooters).toEqual(["a", "b"]);
    f.apply(round({ a: -1, b: 1 }));
    expect(f.winner).toBe("b");
    // 本戦の合計は変わらない
    expect(f.totals.get("a")).toBe(1);
    const st = f.standings();
    expect(st[0]).toMatchObject({ player: "b", rank: 1 });
    expect(st[1]).toMatchObject({ player: "a", rank: 2 });
    expect(st[2]).toMatchObject({ player: "c", rank: 3 });
  });

  it("3 人以上が並ぶ → 再戦でまた 2 人が並ぶ → その 2 人でさらに再戦", () => {
    const f = new FreeForAll(["a", "b", "c", "d"], 1);
    f.apply(round({ a: 0, b: 0, c: 0, d: -1 }));
    expect(f.contenders).toEqual(["a", "b", "c"]);
    f.apply(round({ a: 0, b: 0, c: -1 }));
    expect(f.phase).toBe("rematch");
    expect(f.contenders).toEqual(["a", "b"]);
    f.apply(round({ a: 0, b: 0 })); // 誰も撃てず → また並ぶ
    expect(f.contenders).toEqual(["a", "b"]);
    f.apply(round({ a: 1, b: 0 }));
    expect(f.winner).toBe("a");
    const st = f.standings();
    expect(st.map((s) => s.player)).toEqual(["a", "b", "c", "d"]);
    expect(st.map((s) => s.rank)).toEqual([1, 2, 2, 4]);
  });

  it("打ち切ると勝者なしで終わる", () => {
    const f = new FreeForAll(["a", "b"], 1);
    f.apply(round({ a: 0, b: 0 }));
    f.abort();
    expect(f.phase).toBe("done");
    expect(f.winner).toBeNull();
  });
});

describe("トーナメント", () => {
  it("枠の数とシードの並び", () => {
    expect([1, 2, 3, 5, 8, 9].map(bracketSize)).toEqual([2, 2, 4, 8, 8, 16]);
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });

  it("2 の累乗でない人数は、シード（不戦勝）を上位に当てる。シード同士は当たらない", () => {
    for (let n = 2; n <= 8; n++) {
      const ps = Array.from({ length: n }, (_, i) => `p${i + 1}`);
      const slots = slotsFromSeeds(ps);
      expect(validSlots(slots)).toBe(true);
      expect(slots.filter((x) => x == null).length).toBe(bracketSize(n) - n);
      const t = new Tournament(slots, 3);
      t.start();
      const byes = t.rounds[0].filter((m) => m.bye);
      expect(byes.length).toBe(bracketSize(n) - n);
      // 不戦勝は上位シードがもらう
      for (const m of byes) expect(Number(m.winner!.slice(1))).toBeLessThanOrEqual(bracketSize(n) - n);
    }
    // ランダムでも同じ性質
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 50; i++) expect(validSlots(randomSlots(["a", "b", "c", "d", "e"], rand))).toBe(true);
  });

  it("手動の入れ替え：シード同士の試合になる入れ替えはしない。開始後は入れ替えない", () => {
    const t = new Tournament(slotsFromSeeds(["p1", "p2", "p3", "p4", "p5"]), 3);
    expect(t.slots).toEqual(["p1", null, "p4", "p5", "p2", null, "p3", null]);
    expect(t.swap(0, 2)).toBe(true);
    expect(t.slots.slice(0, 4)).toEqual(["p4", null, "p1", "p5"]);
    expect(t.swap(0, 5)).toBe(false); // [null, null] の試合になる
    expect(t.slots.slice(0, 4)).toEqual(["p4", null, "p1", "p5"]);
    t.start();
    expect(t.swap(2, 3)).toBe(false);
  });

  it("3 回勝負でスコアの多いほうの勝ち", () => {
    const t = new Tournament(["a", "b"], 3);
    t.start();
    const m = t.current()!;
    expect(t.apply(m, { a: 1, b: 0 })).toBeNull();
    expect(t.apply(m, { a: -1, b: 0 })).toBeNull();
    expect(t.apply(m, { a: 0, b: 1 })).toBe("b");
    expect(t.champion).toBe("b");
    expect(t.standings()).toEqual([{ player: "b", rank: 1 }, { player: "a", rank: 2 }]);
  });

  it("同点ならサドンデス。サドンデスでも同点なら決着がつくまで繰り返す", () => {
    const t = new Tournament(["a", "b"], 3);
    t.start();
    const m = t.current()!;
    t.apply(m, { a: 1, b: 0 });
    t.apply(m, { a: 0, b: 1 });
    expect(t.apply(m, { a: 0, b: 0 })).toBeNull();
    expect(t.inSudden(m)).toBe(true);
    expect(t.apply(m, { a: 0, b: 0 })).toBeNull(); // 誰も撃てず
    expect(t.apply(m, { a: -1, b: -1 })).toBeNull(); // 両方フライング
    expect(t.apply(m, { a: -1, b: 0 })).toBe("b");
    expect(m.sudden).toEqual([[0, 0], [-1, -1], [-1, 0]]);
    expect(m.scoreA).toBe(1);
  });

  it("勝ち上がりと次の試合・順位（同じ回戦で負けた人は同順位）", () => {
    const t = new Tournament(slotsFromSeeds(["p1", "p2", "p3", "p4", "p5"]), 1); // 8 枠：p1,p2,p3 がシード
    t.start();
    const order: string[] = [];
    for (let m = t.current(); m; m = t.current()) {
      order.push(`${m.a}-${m.b}`);
      t.apply(m, { [m.a!]: 1, [m.b!]: 0 }); // 常に a の勝ち
    }
    expect(order).toEqual(["p4-p5", "p1-p4", "p2-p3", "p1-p2"]);
    expect(t.champion).toBe("p1");
    const st = Object.fromEntries(t.standings().map((x) => [x.player, x.rank]));
    expect(st).toEqual({ p1: 1, p2: 2, p4: 3, p3: 3, p5: 5 });
  });

  it("次の試合までの数（観戦画面）", () => {
    const t = new Tournament(["a", "b", "c", "d"], 1);
    t.start();
    expect(t.nextFor("a")).toMatchObject({ before: 0 });
    expect(t.nextFor("c")).toMatchObject({ before: 1 });
    t.apply(t.current()!, { a: 0, b: 1 });
    expect(t.nextFor("a")).toBeNull();
    expect(t.lostIn("a")?.round).toBe(0);
    expect(t.nextFor("b")).toMatchObject({ before: 1 }); // c-d の後の決勝
  });

  it("不戦敗と手動の判定", () => {
    const t = new Tournament(["a", "b", "c", "d"], 3);
    t.start();
    const m = t.current()!;
    t.forfeit(m, "a");
    expect(m.winner).toBe("b");
    expect(m.decidedBy).toBe("forfeit");
    const m2 = t.current()!;
    t.setWinner(m2, "d");
    expect(t.current()).toMatchObject({ a: "b", b: "d" });
  });
});

describe("設定", () => {
  it("範囲外・壊れた値は直す。最短 > 最長なら入れ替える", () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    const s = normalizeSettings({ waitMinMs: 6000, waitMaxMs: 2000, civilianRate: 5, rounds: 2.6, suspectTimeoutMs: "x" });
    expect(s.waitMinMs).toBe(2000);
    expect(s.waitMaxMs).toBe(6000);
    expect(s.civilianRate).toBe(0.9);
    expect(s.rounds).toBe(3);
    expect(s.suspectTimeoutMs).toBe(DEFAULT_SETTINGS.suspectTimeoutMs);
  });
});
