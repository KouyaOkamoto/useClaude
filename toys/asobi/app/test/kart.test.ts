import { describe, expect, it } from "vitest";
import { Track } from "../src/games/kart/track";
import { COURSES, findCourse } from "../src/games/kart/courses";
import { DRIFT_LEVELS, FUEL_GAIN, FUEL_RESPAWN, FUEL_START, NITRO_BURN, NITRO_SPEED, Race, VMAX, autoSteer, driftLevel, type Kart, type RaceEvent } from "../src/games/kart/race";
import { KartCpu, CPU_LEVELS, type CpuLevel } from "../src/games/kart/cpu";
import { GRID, normalizeSettings } from "../src/games/kart/settings";

const track = new Track(COURSES[0]);
const DT = 1 / 60;

/** 1 台だけ（ほかの台は遠くに置いて動かさない）のレース */
function solo(laps = 3): Race {
  const r = new Race(track, { laps }, 1);
  r.active = true;
  return r;
}

/** k を中心線に沿って自動で走らせながら n 秒すすめる */
function run(r: Race, sec: number, each?: (k: Kart, ev: RaceEvent[]) => void): RaceEvent[] {
  const all: RaceEvent[] = [];
  for (let t = 0; t < sec; t += DT) {
    for (const k of r.karts) if (k.finishedAt == null) k.input.steer = autoSteer(r.track, k);
    const ev = r.step(DT);
    all.push(...ev);
    if (each) for (const k of r.karts) each(k, ev);
  }
  return all;
}

describe("コース", () => {
  it("一周がつながっていて、点はほぼ 1m おき", () => {
    expect(track.length).toBeGreaterThan(900);
    expect(track.length).toBeLessThan(1200);
    for (let i = 0; i < track.pts.length; i++) {
      const a = track.pts[i].p, b = track.pts[(i + 1) % track.pts.length].p;
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      expect(d).toBeGreaterThan(0.8);
      expect(d).toBeLessThan(1.2);
    }
  });

  it("locate は中心線の上の点と横のずれを返す", () => {
    const s = 300;
    const p = track.pos(s, 3);
    const loc = track.locate(p, null);
    expect(Math.abs(loc.s - s)).toBeLessThan(1.5);
    expect(loc.d).toBeCloseTo(3, 0);
    // 手がかりつきでも同じ
    const near = track.locate(p, loc.i);
    expect(near.i).toBe(loc.i);
  });

  it("燃料タンクは指定の場所に 4 本ずつ、道の上に並ぶ", () => {
    expect(track.fuel.length).toBe(COURSES[0].fuel.length * 4);
    for (const f of track.fuel) expect(Math.abs(track.locate(f.p, null).d)).toBeLessThan(track.width / 2);
  });

  it("findCourse は知らない id なら最初のコース", () => {
    expect(findCourse("nope").id).toBe(COURSES[0].id);
  });
});

describe("走る", () => {
  it("カウントダウン中は動かない", () => {
    const r = new Race(track, { laps: 1 }, 2);
    r.karts[0].input.steer = 0;
    const p = [...r.karts[0].p];
    r.step(0.05);
    expect(r.karts[0].p).toEqual(p);
  });

  it("スタートの並びは 2 列で、みんな線の後ろ", () => {
    const r = new Race(track, { laps: 3 }, GRID);
    for (const k of r.karts) expect(k.progress).toBeLessThan(0);
    // 前の台ほど順位が上
    expect(r.karts[0].place).toBe(1);
    expect(r.karts[GRID - 1].place).toBe(GRID);
  });

  it("中心線をなぞると周回してゴールする", () => {
    const r = solo(2);
    const ev = run(r, 120);
    const laps = ev.filter((e) => e.type === "lap");
    const fin = ev.find((e) => e.type === "finish");
    expect(laps.length).toBeGreaterThanOrEqual(1);
    expect(fin).toBeTruthy();
    const k = r.karts[0];
    expect(k.finishedAt).not.toBeNull();
    // 1 周 1000m ほどを最高速 26m/s 前後で走る
    // 内側を回るぶん、中心線の長さよりは少し短く走れる
    expect(k.finishedAt!).toBeGreaterThan((track.length * 2) / (VMAX * 1.1));
    expect(k.finishedAt!).toBeLessThan(110);
    expect(r.allFinished).toBe(true);
  });

  it("芝に出ると遅くなり、壁より外には出ない", () => {
    const r = solo();
    const k = r.karts[0];
    // まっすぐ右へ切り続ける
    let maxD = 0;
    let offroad = false;
    for (let t = 0; t < 8; t += DT) {
      k.input.steer = 1;
      r.step(DT);
      maxD = Math.max(maxD, Math.abs(k.d));
      offroad ||= k.offroad;
    }
    expect(maxD).toBeLessThan(track.wall + 0.01);
    // 芝の上では最高速の半分あたりまで
    k.heading = Math.atan2(track.at(k.progress).t[1], track.at(k.progress).t[0]);
    k.p = track.pos(((k.progress % track.length) + track.length) % track.length, track.width / 2 + 3);
    k.input.steer = 0;
    for (let t = 0; t < 1.5; t += DT) r.step(DT);
    expect(k.offroad).toBe(true);
    expect(k.speed).toBeLessThan(VMAX * 0.6);
  });
});

describe("ドリフトとニトロ", () => {
  it("ドリフトを溜めるほど段が上がり、離すとミニターボ", () => {
    expect(driftLevel(0)).toBe(0);
    expect(driftLevel(DRIFT_LEVELS[0] + 0.01)).toBe(1);
    expect(driftLevel(DRIFT_LEVELS[2] + 0.01)).toBe(3);

    // 右回りの広い円（どこでも右に曲がり続けられる）
    const ring = new Track({ id: "ring", name: "ring", width: 40, startAt: 0, fuel: [], points: Array.from({ length: 16 }, (_, i) => [Math.cos((i / 16) * Math.PI * 2) * 40, Math.sin((i / 16) * Math.PI * 2) * 40] as [number, number]) });
    const r = new Race(ring, { laps: 9 }, 1);
    r.active = true;
    const k = r.karts[0];
    run(r, 3); // 速さをつける
    k.input.drift = true;
    k.input.steer = 0.4;
    const ev: RaceEvent[] = [];
    // 溜まる速さは 0.7 + 0.6 × 内へ切る量（毎秒）
    for (let t = 0; t < DRIFT_LEVELS[1] / (0.7 + 0.6 * 0.4) + 0.1; t += DT) ev.push(...r.step(DT));
    expect(ev.some((e) => e.type === "wall")).toBe(false);
    expect(k.drift).toBe(1);
    expect(ev.some((e) => e.type === "driftLevel" && e.level === 2)).toBe(true);
    k.input.drift = false;
    ev.push(...r.step(DT));
    expect(k.drift).toBe(0);
    expect(k.turbo).toBeGreaterThan(0);
    expect(ev.some((e) => e.type === "turbo" && e.level === 2)).toBe(true);
  });

  it("遅いときや、ハンドルを切っていないとドリフトしない", () => {
    const r = solo();
    const k = r.karts[0];
    k.input.drift = true;
    k.input.steer = 1;
    r.step(DT);
    expect(k.drift).toBe(0);
    run(r, 3);
    k.input.steer = 0;
    k.input.drift = true;
    r.step(DT);
    expect(k.drift).toBe(0);
  });

  it("ニトロは燃料を使って速くなり、燃料が無くなると止まる", () => {
    const r = solo();
    const k = r.karts[0];
    run(r, 4);
    const base = k.speed;
    expect(k.fuel).toBeCloseTo(FUEL_START);
    k.input.nitro = true;
    run(r, 1);
    expect(k.nitroOn).toBe(true);
    expect(k.speed).toBeGreaterThan(base + 2);
    expect(k.speed).toBeLessThanOrEqual(VMAX + NITRO_SPEED + 0.01);
    expect(k.fuel).toBeCloseTo(FUEL_START - NITRO_BURN, 1);
    run(r, FUEL_START / NITRO_BURN);
    expect(k.fuel).toBe(0);
    expect(k.nitroOn).toBe(false);
  });

  it("タンクを取ると燃料が増え、しばらくすると戻る", () => {
    const r = solo();
    const k = r.karts[0];
    const spot = track.fuel[1];
    k.fuel = 0.1;
    k.p = [...spot.p];
    const ev = r.step(DT);
    expect(ev.some((e) => e.type === "fuel" && e.spot === spot.id)).toBe(true);
    expect(k.fuel).toBeCloseTo(0.1 + FUEL_GAIN);
    expect(r.taken.has(spot.id)).toBe(true);
    // 取られている間は取れない
    k.p = [...spot.p];
    expect(r.step(DT).some((e) => e.type === "fuel")).toBe(false);
    // 時間がたつと戻る
    r.time += FUEL_RESPAWN;
    k.p = [...spot.p];
    k.speed = 0;
    expect(r.step(DT).some((e) => e.type === "fuel" && e.spot === spot.id)).toBe(true);
  });

  it("燃料は 1 を超えない", () => {
    const r = solo();
    const k = r.karts[0];
    k.fuel = 0.95;
    k.p = [...track.fuel[0].p];
    r.step(DT);
    expect(k.fuel).toBe(1);
  });
});

describe("CPU", () => {
  function cpuRace(level: CpuLevel, laps = 1): { r: Race; cpus: KartCpu[] } {
    const r = new Race(track, { laps }, GRID);
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const cpus = r.karts.map((k) => new KartCpu(k.id, level, rand));
    r.active = true;
    return { r, cpus };
  }

  it.each(CPU_LEVELS)("%s：8 台そろって 1 周を走りきる", (level) => {
    const { r, cpus } = cpuRace(level);
    let walls = 0;
    for (let t = 0; t < 120 && !r.allFinished; t += DT) {
      for (const c of cpus) c.update(r, DT);
      walls += r.step(DT).filter((e) => e.type === "wall").length;
    }
    expect(r.allFinished).toBe(true);
    // 壁にはほとんど当たらない
    expect(walls).toBeLessThan(GRID * 3);
    const places = r.karts.map((k) => k.place).sort((a, b) => a - b);
    expect(places).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("強い CPU ほど速い", () => {
    const time = (level: CpuLevel) => {
      const { r, cpus } = cpuRace(level);
      for (let t = 0; t < 120 && !r.allFinished; t += DT) {
        for (const c of cpus) c.update(r, DT);
        r.step(DT);
      }
      return Math.min(...r.karts.map((k) => k.finishedAt ?? Infinity));
    };
    expect(time("oni")).toBeLessThan(time("easy"));
  });
});

describe("設定", () => {
  it("おかしな値はふつうに戻す", () => {
    expect(normalizeSettings(null)).toEqual({ course: COURSES[0].id, laps: 3, cpu: "normal" });
    expect(normalizeSettings({ course: "x", laps: 4, cpu: "max" as never })).toEqual({ course: COURSES[0].id, laps: 3, cpu: "normal" });
    expect(normalizeSettings({ laps: 5, cpu: "oni" })).toMatchObject({ laps: 5, cpu: "oni" });
    expect(normalizeSettings({ cpu: "off" }).cpu).toBe("off");
  });
});
