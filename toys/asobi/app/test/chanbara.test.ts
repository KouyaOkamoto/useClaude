import { describe, expect, it } from "vitest";
import { Fight, GAP, SWING_ARC_DEG, KNOCK, KNOCK_STAGGER, STAGGER_S, SWING_MIN, bladeDir, blockAngle, segSeg, type FightEvent, type Side, type Vec3 } from "../src/games/chanbara/fight";
import { shortestArc, type Quat } from "../src/core/util/motion";
import { Tournament } from "../src/core/game/tournament";
import { normalizeSettings } from "../src/games/chanbara/settings";
import { Cpu, type CpuLevel } from "../src/games/chanbara/cpu";

const D = Math.PI / 180;
/** 刀の先を d に向けるスマホの向き（基底から） */
const toward = (d: Vec3): Quat => shortestArc([0, 1, 0], d);
/** 前に θ 度倒した向き（自分の座標：-z が前） */
const forward = (deg: number): Vec3 => [0, Math.cos(deg * D), -Math.sin(deg * D)];
/** 横に倒した向き（+ が右） */
const side = (deg: number): Vec3 => [Math.sin(deg * D), Math.cos(deg * D), 0];

class Sim {
  f = new Fight({ halfLength: 6, timeLimit: 60 });
  t = 1000;
  phone: [number, number] = [5000, 9000];
  events: FightEvent[] = [];
  constructor() {
    this.f.active = true;
  }
  aim(s: Side, d: Vec3): void {
    this.phone[s] += 15;
    this.f.setMotion(s, toward(d), this.phone[s], this.t);
  }
  step(n = 1, dt = 0.015): void {
    for (let i = 0; i < n; i++) {
      this.t += dt * 1000;
      this.events.push(...this.f.step(dt, this.t));
    }
  }
  /** 上から振り下ろす（0°→90° を 150ms で。約 600°/秒） */
  strike(s: Side, path: (k: number) => Vec3 = (k) => forward(k * 90)): void {
    for (let i = 0; i <= 10; i++) {
      this.aim(s, path(i / 10));
      this.step();
    }
  }
  wait(sec: number): void {
    this.step(Math.round(sec / 0.015));
  }
  of<T extends FightEvent["type"]>(type: T): Extract<FightEvent, { type: T }>[] {
    return this.events.filter((e): e is Extract<FightEvent, { type: T }> => e.type === type);
  }
}

describe("チャンバラ：竹刀の向き", () => {
  it("縦に立てた基底では真上、前に倒すと前（-z）", () => {
    expect(bladeDir([0, 0, 0, 1], false, null)).toEqual([0, 1, 0]);
    const d = bladeDir(toward(forward(90)), false, null);
    expect(d[2]).toBeCloseTo(-1);
  });
  it("受けのときは前後に倒せない（前後の成分を捨てる）", () => {
    const d = bladeDir(toward([0.5, 0.5, -0.7]), true, null);
    expect(d[2]).toBe(0);
    expect(d[0]).toBeCloseTo(Math.SQRT1_2);
    // ほぼ真正面を指したときは、前の向きのまま
    expect(bladeDir(toward([0.05, 0.05, -1]), true, [1, 0, 0])).toEqual([1, 0, 0]);
  });
  it("受けの角度：縦の振り（面の法線は x）を横の竹刀で 90°、縦の竹刀で 0°。回っていなければ決めない", () => {
    expect(blockAngle([1, 0, 0], [1, 0, 0])).toBeCloseTo(90);
    expect(blockAngle([0.3, 0, 0], [0, 1, 0])).toBeCloseTo(0);
    expect(blockAngle([1, 0, 0], [Math.sin(40 * D), Math.cos(40 * D), 0])).toBeCloseTo(40);
    expect(blockAngle([0, 0, 0], [1, 0, 0])).toBeNull();
  });
  it("線分どうしの距離", () => {
    expect(segSeg([0, 0, 0], [2, 0, 0], [1, -1, 1], [1, 1, 1]).dist).toBeCloseTo(1);
    expect(segSeg([0, 0, 0], [1, 0, 0], [3, 0, 0], [4, 0, 0]).dist).toBeCloseTo(2);
  });
});

describe("チャンバラ：攻めと受け", () => {
  it("振り下ろして頭に当てると、相手が下がり、自分はその分前へ出る（間合いは同じ）", () => {
    const s = new Sim();
    s.strike(0);
    const hits = s.of("hit");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ by: 0, to: 1, part: "head", staggered: false });
    const [a, b] = s.f.fighters;
    expect(b.target).toBeCloseTo(GAP / 2 + KNOCK);
    expect(a.target).toBeCloseTo(GAP / 2 - KNOCK);
    s.wait(0.5);
    expect(a.pos + b.pos).toBeCloseTo(GAP, 1);
  });

  it("ゆっくり倒しても攻撃にならない", () => {
    const s = new Sim();
    for (let i = 0; i <= 60; i++) {
      s.aim(0, forward((i / 60) * 90));
      s.step();
    }
    expect(s.of("hit")).toHaveLength(0);
  });

  it("1 回の振りで当たるのは 1 回", () => {
    const s = new Sim();
    s.strike(0);
    s.strike(0, (k) => forward(90 - k * 90));
    expect(s.of("hit").length).toBeLessThanOrEqual(2);
    expect(s.of("hit").length).toBeGreaterThanOrEqual(1);
  });

  it("縦の振りを横に寝かせた竹刀で受けると完璧な受け：攻めた側がよろめく", () => {
    const s = new Sim();
    s.f.setGuard(1, true);
    s.aim(1, side(90));
    s.wait(0.3);
    s.strike(0);
    expect(s.of("hit")).toHaveLength(0);
    const blocks = s.of("block");
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ by: 1, from: 0, perfect: true });
    expect(s.f.fighters[0].stagger).toBeGreaterThan(STAGGER_S - 0.3);
  });

  it("よろめいている間は攻撃できない。打たれると大きくのけぞる", () => {
    const s = new Sim();
    s.f.setGuard(1, true);
    s.aim(1, side(90));
    s.wait(0.3);
    s.strike(0);
    s.f.setGuard(1, false);
    s.aim(1, [0, 1, 0]);
    s.wait(0.6);
    // よろめき中の攻撃は出ない
    s.strike(0, (k) => forward(90 - k * 90));
    s.strike(0);
    expect(s.of("hit").filter((e) => e.by === 0)).toHaveLength(0);
    // 受けた側が打つ
    const before = s.f.fighters[0].target;
    s.strike(1);
    const hit = s.of("hit").find((e) => e.by === 1)!;
    expect(hit.staggered).toBe(true);
    expect(s.f.fighters[0].target - before).toBeCloseTo(KNOCK_STAGGER);
    expect(s.f.fighters[0].stagger).toBe(0);
  });

  it("振りと平行に構えた受けは通される（縦の振りを縦の竹刀で受けた）", () => {
    const s = new Sim();
    s.f.setGuard(1, true);
    s.aim(1, [0, 1, 0]);
    s.wait(0.3);
    s.strike(0);
    const hits = s.of("hit");
    expect(hits).toHaveLength(1);
    expect(hits[0].through).toBe(true);
  });

  it("斜めに受けると、ふつうの受け（よろめかない）", () => {
    const s = new Sim();
    s.f.setGuard(1, true);
    s.aim(1, side(40));
    s.wait(0.3);
    s.strike(0);
    expect(s.of("hit")).toHaveLength(0);
    expect(s.of("block")[0]?.perfect).toBe(false);
    expect(s.f.fighters[0].stagger).toBe(0);
  });

  it("横に振ると、縦の受けで完璧に受けられる", () => {
    const s = new Sim();
    s.f.setGuard(1, true);
    s.aim(1, [0, 1, 0]);
    s.wait(0.3);
    // 右から左へ、胴の高さで横に払う（前に 90° 倒したまま、横へ）
    s.strike(0, (k) => {
      const a = (60 - k * 120) * D;
      return [Math.sin(a), 0.15, -Math.cos(a)];
    });
    const b = s.of("block");
    expect(b).toHaveLength(1);
    expect(b[0].perfect).toBe(true);
  });

  it("足場の端まで押し出すと落ちて、相手の勝ち", () => {
    const s = new Sim();
    for (let i = 0; i < 12 && s.f.winner == null; i++) {
      s.strike(0);
      s.strike(0, (k) => forward(90 - k * 90));
      s.wait(0.2);
    }
    expect(s.f.winner).toBe(0);
    expect(s.f.reason).toBe("fall");
    expect(s.of("fall")[0]?.who).toBe(1);
    s.wait(1.2);
    expect(s.of("splash")).toHaveLength(1);
  });

  it("時間切れなら前に出ている方の勝ち", () => {
    const s = new Sim();
    s.f.opts.timeLimit = 2;
    s.strike(0);
    s.wait(2.2);
    expect(s.f.winner).toBe(0);
    expect(s.f.reason).toBe("time");
  });

  it("古い（順序が入れ替わった）向きは捨てる", () => {
    const f = new Fight({ halfLength: 6, timeLimit: 60 });
    f.setMotion(0, toward(forward(30)), 100, 0);
    f.setMotion(0, toward(forward(80)), 90, 0);
    expect(bladeDir(f.fighters[0].q, false, null)[2]).toBeCloseTo(-Math.sin(30 * D));
  });
});

describe("チャンバラ：設定とトーナメント", () => {
  it("設定は範囲に収める", () => {
    const s = normalizeSettings({ wins: 99, timeLimit: -3, stage: "huge" } as never);
    expect(s.wins).toBe(3);
    expect(s.timeLimit).toBeGreaterThanOrEqual(30);
    expect(s.stage).toBe("normal");
  });
  it("N 本先取で試合が決まる", () => {
    const t = new Tournament(["a", "b", "c", null], 2);
    t.start();
    const m = t.current()!;
    expect(t.takePoint(m, m.a!)).toBeNull();
    expect(t.takePoint(m, m.b!)).toBeNull();
    expect(t.takePoint(m, m.b!)).toBe(m.b);
    expect(m.decidedBy).toBe("play");
    expect([m.scoreA, m.scoreB]).toEqual([1, 2]);
  });
});

describe("チャンバラ：構え直し", () => {
  it("基底を取り直した前後の向きの飛びは、振りとみなさない", () => {
    const f = new Fight({ halfLength: 6, timeLimit: 60 });
    f.active = true;
    const q = (deg: number) => shortestArc([0, 1, 0], [0, Math.cos(deg * D), -Math.sin(deg * D)]);
    f.setMotion(0, q(40), 100, 0, 1);
    f.setMotion(0, q(0), 116, 0, 2); // 40° を 16ms（構え直し）
    expect(f.fighters[0].swing).toBe(0);
    f.setMotion(0, q(40), 132, 0, 2); // 同じ基底のまま 40° を 16ms → 振り
    expect(f.fighters[0].swing).toBeGreaterThan(30);
  });
});

describe("チャンバラ：CPU", () => {
  /** 1 の人が CPU。0 の人は Sim で動かす（strike など） */
  const withCpu = (level: CpuLevel, rand: () => number) => {
    const s = new Sim();
    const cpu = new Cpu(1, level, rand);
    const step = s.step.bind(s);
    s.step = (n = 1, dt = 0.015) => {
      for (let i = 0; i < n; i++) {
        cpu.update(s.f, dt, s.t + dt * 1000);
        step(1, dt);
      }
    };
    return { s, cpu };
  };
  const seeded = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

  it("構えたまま動かない相手に、CPU が振って当てる（振りかぶりの間は当たらない）", () => {
    const { s, cpu } = withCpu("normal", seeded(7));
    let windupHit = false;
    for (let i = 0; i < 700 && s.f.winner == null; i++) {
      const before = s.of("hit").length;
      const kind = cpu.action.kind;
      s.step();
      if (s.of("hit").length > before && kind === "windup") windupHit = true;
    }
    expect(s.of("hit").filter((e) => e.by === 1).length).toBeGreaterThan(0);
    expect(windupHit).toBe(false);
  });

  it("つよい CPU は、縦の振り下ろしを横の受けで受けてよろめかせる", () => {
    const { s } = withCpu("hard", () => 0.5);
    s.wait(0.2);
    s.strike(0);
    expect(s.of("hit").filter((e) => e.by === 0)).toHaveLength(0);
    const b = s.of("block");
    expect(b[0]).toMatchObject({ by: 1, from: 0, perfect: true });
  });

  it("つよい CPU は、横の払いを縦の受けで受ける", () => {
    const { s } = withCpu("hard", () => 0.5);
    s.wait(0.2);
    s.strike(0, (k) => {
      const a = (60 - k * 120) * D;
      return [Math.sin(a), 0.15, -Math.cos(a)];
    });
    expect(s.of("block")[0]?.perfect).toBe(true);
  });

  it("よわい CPU は反応しないこともある（当たる）", () => {
    const { s } = withCpu("easy", () => 0.9);
    s.wait(0.2);
    s.strike(0);
    expect(s.of("hit").filter((e) => e.by === 0)).toHaveLength(1);
  });

  it("CPU どうしで戦わせても、いずれ決着がつく", () => {
    const f = new Fight({ halfLength: 4.5, timeLimit: 120 });
    f.active = true;
    const a = new Cpu(0, "normal", seeded(1)), b = new Cpu(1, "normal", seeded(2));
    let t = 0;
    for (let i = 0; i < 120 * 60 && f.winner == null; i++) {
      t += 1000 / 60;
      a.update(f, 1 / 60, t);
      b.update(f, 1 / 60, t);
      f.step(1 / 60, t);
    }
    expect(f.winner).not.toBeNull();
  });
});

describe("チャンバラ：CPU 鬼つよ", () => {
  const seeded = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

  /**
   * 人のような受け手（攻めない）：CPU の振りかぶりを 0.25 秒で見て、その振りに直角の受けを構える。
   * フェイントで振りかぶりの向きが変わったら、また 0.25 秒で受けを合わせ直す。位置は動かさない
   */
  const vsReader = (level: CpuLevel, seed: number) => {
    const f = new Fight({ halfLength: 30, timeLimit: 120 });
    f.active = true;
    const cpu = new Cpu(1, level, seeded(seed));
    const ev = { hit: 0, perfect: 0 };
    let t = 0, at = 0, seen: string | null = null, seenAt = 0, guardFor: string | null = null;
    for (let i = 0; i < 60 * 60; i++) {
      t += 1000 / 60;
      const a = cpu.action;
      const target = a.kind === "windup" ? a.swing : null;
      if (target !== seen) (seen = target), (seenAt = t);
      if (target && t - seenAt >= 250) guardFor = target;
      if (a.kind === "idle") guardFor = null;
      f.setGuard(0, guardFor != null);
      f.setMotion(0, shortestArc([0, 1, 0], guardFor === "down" ? [1, 0, 0] : [0, 1, 0]), (at += 16), t);
      cpu.update(f, 1 / 60, t);
      for (const e of f.step(1 / 60, t)) {
        if (e.type === "hit") ev.hit++;
        if (e.type === "block" && e.perfect) ev.perfect++;
      }
      for (const x of f.fighters) x.pos = x.target = GAP / 2;
    }
    return ev;
  };

  it("最初の振りかぶりは、攻撃になる速さを超えない（見て受けられる）", () => {
    const f = new Fight({ halfLength: 30, timeLimit: 120 });
    f.active = true;
    const cpu = new Cpu(1, "oni", seeded(5));
    let t = 0, fast = 0, feints = 0, prev = false;
    for (let i = 0; i < 40 * 60; i++) {
      t += 1000 / 60;
      cpu.update(f, 1 / 60, t);
      f.step(1 / 60, t);
      const a = cpu.action;
      const feinted = a.kind === "windup" && a.feinted;
      if (feinted && !prev) feints++;
      prev = feinted;
      if (a.kind === "windup" && !a.feinted && a.t > 0.02 && f.fighters[1].swing >= SWING_MIN) fast++;
    }
    expect(fast).toBe(0);
    expect(feints).toBeGreaterThan(2);
  });

  it("振りかぶりを見て受けを合わせる相手に、鬼つよだけは打ち込める（ほかの強さは全部受けられる）", () => {
    const total = (lv: CpuLevel) => [1, 2, 3, 4].map((sd) => vsReader(lv, sd)).reduce((a, b) => ({ hit: a.hit + b.hit, perfect: a.perfect + b.perfect }));
    const hard = total("hard"), oni = total("oni");
    expect(hard.hit).toBe(0);
    expect(oni.hit).toBeGreaterThan(40);
    // それでも完璧に受けられることはある（勝ち目は残す）
    expect(oni.perfect).toBeGreaterThan(10);
  });

  it("鬼つよの受け：ほぼ必ず直角に受ける", () => {
    let perfect = 0;
    for (let sd = 1; sd <= 20; sd++) {
      const s = new Sim();
      const cpu = new Cpu(1, "oni", seeded(sd));
      const step = s.step.bind(s);
      s.step = (n = 1, dt = 0.015) => {
        for (let i = 0; i < n; i++) {
          cpu.update(s.f, dt, s.t + dt * 1000);
          step(1, dt);
        }
      };
      (cpu as unknown as { nextAttack: number }).nextAttack = 99; // 攻めさせない
      s.wait(0.2);
      s.strike(0, sd % 2 ? undefined : (k) => {
        const a = (60 - k * 120) * D;
        return [Math.sin(a), 0.15, -Math.cos(a)];
      });
      if (s.of("block")[0]?.perfect) perfect++;
    }
    expect(perfect).toBeGreaterThanOrEqual(18);
  });
});

describe("チャンバラ：小刻みに揺らす", () => {
  const seeded = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  /** 竹刀を相手の顔へ向けたまま、hz で ±amp 度揺らす（vert は上下、それ以外は左右） */
  const wiggle = (hz: number, amp: number, vert: boolean) => (i: number): Vec3 => {
    const w = Math.sin((2 * Math.PI * hz * i) / 60) * amp * D;
    const p = 75 * D + (vert ? w : 0), y = vert ? 0 : w;
    return [Math.sin(y) * Math.sin(p), Math.cos(p), -Math.cos(y) * Math.sin(p)];
  };

  it("速くても、同じ向きへ大きく回さない揺らしは当たらない", () => {
    for (const vert of [true, false]) {
      for (const amp of [3, 8, 15]) {
        const f = new Fight({ halfLength: 6, timeLimit: 60 });
        f.active = true;
        let hits = 0, at = 0, t = 0;
        for (let i = 0; i < 600; i++) {
          t += 1000 / 60;
          f.setMotion(0, toward(wiggle(8, amp, vert)(i)), (at += 16), t);
          hits += f.step(1 / 60, t).filter((e) => e.type === "hit").length;
        }
        expect(hits, `${vert ? "上下" : "左右"} ±${amp}°`).toBe(0);
      }
    }
    expect(SWING_ARC_DEG).toBeGreaterThan(30);
  });

  it("鬼つよ相手に揺らし続けても勝てない（受けたまま止まらず、攻めてくる）", () => {
    for (const vert of [true, false]) {
      for (const [hz, amp] of [[3, 5], [6, 15], [3, 20], [10, 30]]) {
        const f = new Fight({ halfLength: 6, timeLimit: 60 });
        f.active = true;
        const cpu = new Cpu(1, "oni", seeded(3));
        let at = 0, t = 0;
        for (let i = 0; i < 60 * 60 && f.winner == null; i++) {
          t += 1000 / 60;
          f.setMotion(0, toward(wiggle(hz, amp, vert)(i)), (at += 16), t);
          cpu.update(f, 1 / 60, t);
          f.step(1 / 60, t);
        }
        expect(f.winner, `${vert ? "上下" : "左右"} ${hz}Hz ±${amp}°`).toBe(1);
      }
    }
  });

  it("CPU は、1 フレームの動きが小さい横の払いにも縦で受ける", () => {
    const s = new Sim();
    const cpu = new Cpu(1, "hard", () => 0.5);
    const step = s.step.bind(s);
    s.step = (n = 1, dt = 0.015) => {
      for (let i = 0; i < n; i++) {
        cpu.update(s.f, dt, s.t + dt * 1000);
        step(1, dt);
      }
    };
    s.wait(0.2);
    // 左から右へ 60° を 0.2 秒（1 フレーム 4.5°）
    for (let i = 0; i <= 13; i++) {
      const a = (30 - (i / 13) * 60) * D;
      s.aim(0, [Math.sin(a), 0.26, -Math.cos(a)]);
      s.step();
    }
    expect(Math.abs(cpu.dir[1])).toBeGreaterThan(0.9);
  });
});
