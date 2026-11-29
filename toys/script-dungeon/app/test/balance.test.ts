// BALANCE=1 npx vitest run test/balance.test.ts で、サンプルスクリプトの成績を表にして出す
import { it } from "vitest";
import { Dive } from "../src/sim/dive";
import { loadQuickJS, ScriptBrain } from "../src/script/sandbox";
import { EXAMPLES } from "../src/samples";

it.runIf(!!(globalThis as { process?: { env: Record<string, string> } }).process?.env.BALANCE)("balance", async () => {
  const mod = await loadQuickJS();
  for (const ex of EXAMPLES) for (const level of [1, 5, 10, 16]) {
    const rows: string[] = [];
    const t0 = Date.now();
    for (let seed = 1; seed <= 6; seed++) {
      const b = new ScriptBrain(mod, ex.code);
      const ev = new Dive({ seed, loadout: { level, statBonus: { hp: 0, atk: 0, spd: 0 }, appraise: 0, memoryBonus: 0, early: [], equips: ["boots", "pouch"], inventory: ["potion"], owned: [] } }).run(b);
      b.dispose();
      const r = (ev[ev.length - 1] as any).result;
      const errs = ev.filter((e) => e.t === "error").length;
      rows.push(`${r.outcome[0]}F${r.floorsReached} xp${r.xp} g${r.gold} e${errs} t${r.floors.reduce((a: number, f: any) => a + f.turns, 0)}`);
    }
    console.log(`${ex.name.padEnd(14)} Lv${level}: ${rows.join(" | ")}  (${Date.now() - t0}ms)`);
  }
}, 600000);
