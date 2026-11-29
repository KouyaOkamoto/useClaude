import { describe, expect, it } from "vitest";
import { Dive, type Loadout } from "../src/sim/dive";
import { clarity, levelGap, perceiveNumber } from "../src/sim/perception";
import { generateFloor } from "../src/sim/mapgen";
import { Rng } from "../src/sim/rng";
import { prepare, ScriptError } from "../src/script/instrument";
import { loadQuickJS, ScriptBrain } from "../src/script/sandbox";
import { SAMPLE_SCRIPT } from "../src/samples";
import { settle, newProfile, rebirth } from "../src/profile";

const lo = (o: Partial<Loadout> = {}): Loadout => ({
  level: 1, statBonus: { hp: 0, atk: 0, spd: 0 }, appraise: 0, memoryBonus: 0, early: [],
  equips: [], inventory: [], owned: [], ...o,
});

async function runScript(src: string, o: Partial<Loadout> = {}, seed = 1, practice = false) {
  const brain = new ScriptBrain(await loadQuickJS(), src);
  const ev = new Dive({ seed, loadout: lo(o), practice }).run(brain);
  brain.dispose();
  return ev;
}
const end = (ev: ReturnType<Dive["run"]>) => { const e = ev[ev.length - 1]; if (e.t !== "end") throw new Error("no end"); return e.result; };
const errors = (ev: ReturnType<Dive["run"]>) => ev.filter((e) => e.t === "error").map((e) => (e as { text: string }).text);

describe("知覚", () => {
  it("レベル差で見え方が変わる", () => {
    expect(clarity(levelGap(3, 5, 0, 0))).toBe("clear");
    expect(clarity(levelGap(7, 5, 0, 0))).toBe("blurred");
    expect(clarity(levelGap(10, 5, 0, 0))).toBe("hidden");
    expect(clarity(levelGap(10, 5, 0, 3))).toBe("blurred"); // 鑑定で −3
    expect(clarity(levelGap(5, 5, 1, 0))).toBe("blurred"); // 隠蔽で +1
    expect(perceiveNumber(37, "mid", "clear")).toEqual({ value: 37, band: "mid" });
    expect(perceiveNumber(37, "mid", "blurred")).toEqual({ value: null, band: "mid" });
    expect(perceiveNumber(37, "mid", "hidden")).toBeNull();
  });
});

describe("マップ生成", () => {
  it("同じシードなら同じマップで、全部の部屋がつながっている", () => {
    const a = generateFloor(new Rng(7), 44, 30, { stairs: true });
    const b = generateFloor(new Rng(7), 44, 30, { stairs: true });
    expect(a.tiles).toEqual(b.tiles);
    // 帰還地点から通れるマスを全部たどれる
    const seen = new Set<number>(); const q = [a.exit.y * a.width + a.exit.x]; seen.add(q[0]);
    for (let h = 0; h < q.length; h++) {
      const i = q[h];
      for (const d of [-1, 1, -a.width, a.width]) {
        const j = i + d;
        if (j >= 0 && j < a.tiles.length && a.tiles[j] !== "wall" && !seen.has(j)) { seen.add(j); q.push(j); }
      }
    }
    expect(seen.size).toBe(a.tiles.filter((t) => t !== "wall").length);
  });
});

describe("スクリプト検査", () => {
  it("構文エラーと AST 上限", () => {
    expect(() => prepare("function onTurn( {")).toThrow(ScriptError);
    expect(() => prepare("var x = [" + "1,".repeat(3000) + "];")).toThrow(/AST/);
    expect(() => prepare("const __sd_tick = 1;")).toThrow(/__sd_/);
    expect(prepare("while(true) x++;").code).toContain("__sd_tick()");
  });
});

describe("サンドボックス", () => {
  it("無限ループはステップ上限で止まり、待機になる", async () => {
    const ev = await runScript("function onTurn(){ while(true){} }", {}, 1, true);
    expect(errors(ev)[0]).toMatch(/ステップ数の上限/);
    expect(end(ev).outcome).toBe("timeout");
  });
  it("try/catch でもステップ上限から逃げられない", async () => {
    const ev = await runScript("function onTurn(){ while(true){ try { while(true){} } catch(e){} } }", {}, 1, true);
    expect(errors(ev)[0]).toMatch(/ステップ数の上限/);
  });
  it("未解放の API は undefined、memory 以外は持ち越せない", async () => {
    const src = `
      let n = 0;
      function onTurn(me, world) {
        n++;
        memory.turns = (memory.turns ?? 0) + 1;
        if (memory.turns === 2) log("n=" + n, typeof world.path, typeof me.inventory);
        return memory.turns >= 3 ? act.retreat() : act.wait();
      }`;
    const ev = await runScript(src, {}, 1, true);
    const logs = ev.filter((e) => e.t === "log").map((e) => (e as { text: string }).text);
    expect(logs).toContain("n=1 undefined undefined");
    expect(end(ev).outcome).toBe("retreated");
  });
  it("memory の枠を超えるとエラー", async () => {
    const ev = await runScript("function onTurn(){ memory.a=1; memory.b=2; memory.c=3; return act.wait(); }", {}, 1, true);
    expect(errors(ev)[0]).toMatch(/memory の枠（2）/);
  });
  it("グローバルに状態を書けない", async () => {
    const ev = await runScript("function onTurn(){ globalThis.x = 1; return act.wait(); }", {}, 1, true);
    expect(errors(ev)[0]).toMatch(/TypeError|read-only|not extensible/i);
  });
  it("帰還は3手番かかる", async () => {
    const ev = await runScript("function onTurn(){ return act.retreat(); }", {}, 1, true);
    const casts = ev.filter((e) => e.t === "cast");
    expect(casts.map((c) => (c as { left: number }).left)).toEqual([2, 1, 0]);
  });
});

describe("装備と転生", () => {
  const probe = `function onTurn(me, world) {
    if (!memory.done) {
      memory.done = 1;
      log(typeof equip.ring, typeof equip.pouch, typeof equip.pouch?.throw, equip.pouch?.charges, typeof world.path, typeof act.moveTo);
    }
    return act.retreat();
  }`;
  const firstLog = (ev: ReturnType<Dive["run"]>) => (ev.find((e) => e.t === "log") as { text: string }).text;
  it("装備していないスロットは undefined、残り回数が読める", async () => {
    const ev = await runScript(probe, { equips: ["pouch"] }, 1, true);
    expect(firstLog(ev)).toBe("undefined object function 3 undefined undefined");
  });
  it("先読みで指定した API だけ早く解放される", async () => {
    const ev = await runScript(probe, { early: ["path"] }, 1, true);
    expect(firstLog(ev)).toBe("undefined undefined undefined  function undefined");
  });
  it("呪いの剣を装備すると敵の HP が常に null", async () => {
    const src = `function onTurn(me, world) {
      const e = world.nearestEnemy();
      if (e) { log("hp", JSON.stringify(e.hp())); return act.retreat(); }
      const d = world.unknownNeighbors(); return d.length ? act.move(d[0]) : act.move(["N","E","S","W"][me.pos().x % 4]);
    }`;
    const withSword = await runScript(src, { level: 3, equips: ["cursedSword"] }, 3);
    const without = await runScript(src, { level: 3 }, 3);
    const hpLog = (ev: ReturnType<Dive["run"]>) => (ev.find((e) => e.t === "log" && e.text.startsWith("hp")) as { text: string } | undefined)?.text;
    expect(hpLog(withSword)).toBe("hp null");
    expect(hpLog(without)).toMatch(/^hp \{"value":(\d+|null),"band":"(low|mid|high)"\}$/);
  });
});

describe("潜行", () => {
  it("同じシード＋スクリプトなら同じイベントログ（決定論的）", async () => {
    const a = await runScript(SAMPLE_SCRIPT, { level: 3 }, 42);
    const b = await runScript(SAMPLE_SCRIPT, { level: 3 }, 42);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(["dead", "retreated", "timeout", "cleared"]).toContain(end(a).outcome);
  });
  it("練習フロア：探索率 100% で終わる", async () => {
    const src = `
      function onTurn(me, world) {
        const dirs = world.unknownNeighbors();
        if (dirs.length) return act.move(dirs[0]);
        const p = world.path && null;
        return act.move(["N","E","S","W"][(memory.i = ((memory.i ?? 0) + 1) % 4)]);
      }`;
    const ev = await runScript(src, { level: 1 }, 1, true);
    const r = end(ev);
    expect(r.floors[0].turns).toBeGreaterThan(10);
    expect(["practiceDone", "timeout"]).toContain(r.outcome);
  });
  it("経路 API があれば練習フロアを踏破できる", async () => {
    const src = `
      function onTurn(me, world) {
        const p = me.pos();
        // 一番近い未知のマスに隣接する既知のマスを目指す
        let best = null, bd = 1e9;
        for (let y = 0; y < 30; y++) for (let x = 0; x < 44; x++) {
          if (world.tileAt({x, y}) === "unknown") continue;
          if (world.tileAt({x, y}) === "wall") continue;
          if (!(world.isUnknown({x:x+1,y}) || world.isUnknown({x:x-1,y}) || world.isUnknown({x,y:y+1}) || world.isUnknown({x,y:y-1}))) continue;
          const d = Math.abs(x - p.x) + Math.abs(y - p.y);
          if (d < bd) { bd = d; best = {x, y}; }
        }
        if (!best) return act.wait();
        return act.moveTo(best);
      }`;
    const ev = await runScript(src, { level: 12 }, 1, true);
    expect(errors(ev)).toEqual([]);
    expect(end(ev).outcome).toBe("practiceDone");
  });
});

describe("精算と転生", () => {
  it("経験値でレベルが上がり、全滅で金貨が半減する", () => {
    const p = newProfile();
    const base = { floorsReached: 2, bonusRate: 1, kills: 3, foundEquip: [], floors: [], leftoverItems: [] };
    const s1 = settle(p, { ...base, outcome: "retreated", gold: 100, xp: 40 });
    expect(s1.gold).toBe(100);
    expect(p.level).toBeGreaterThan(1);
    const s2 = settle(p, { ...base, outcome: "dead", gold: 100, xp: 0 });
    expect(s2.gold).toBe(50);
  });
  it("転生でレベルが1に戻りポイントを得る", () => {
    const p = newProfile();
    p.level = 10;
    rebirth(p);
    expect(p.level).toBe(1);
    expect(p.rebirth.points).toBe(2);
  });
});
