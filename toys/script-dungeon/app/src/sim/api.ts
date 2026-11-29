// スクリプトから呼べる取得系 API のホスト側実装。
// 値はすべて JSON にできる形で返す（サンドボックスとの境界を越えるため）。
// 解放されていない API はホスト側でも拒否する（プレリュードを迂回されても破れないように）。
import * as D from "./data";
import { DIR_LIST, DIRS, manhattan, type Dive } from "./dive";
import { isWalkable } from "./mapgen";
import { clarity, compareBand, levelBand, levelGap, perceiveNumber, ratioBand, type Clarity } from "./perception";
import type { EquipId, Pos, Unit } from "./types";

export type EntityRef = { id: number; kind: "enemy" };

export class HeroApi {
  constructor(private dv: Dive) {}

  get level() { return this.dv.lo.level; }
  get unlocked(): ReadonlySet<string> { return this.dv.unlocked; }
  get memorySlots() { return this.dv.memorySlots; }
  equipState(): Record<string, { charges: number | null }> {
    const o: Record<string, { charges: number | null }> = {};
    for (const e of this.dv.lo.equips) o[EQUIP_KEY[e]] = { charges: this.dv.charges[e] ?? null };
    return o;
  }
  // world.tileAt / world.isUnknown 用：既知の地形を1文字ずつ並べた文字列（手番の中では変わらない）
  grid(): { w: number; h: number; s: string } {
    if (!this.dv.unlocked.has("world.tileAt") && !this.dv.unlocked.has("world.isUnknown")) throw new Error("world.tileAt / world.isUnknown はまだ解放されていない");
    const dv = this.dv, m = dv.map;
    let s = "";
    for (let i = 0; i < m.tiles.length; i++) s += GRID_CHAR[OPS["world.tileAt"](dv, [{ x: i % m.width, y: (i / m.width) | 0 }]) as string];
    return { w: m.width, h: m.height, s };
  }
  log(text: string) { this.dv.emit({ t: "log", text: text.slice(0, 300) }); }

  // op 名（"world.nearestEnemy" など）と引数で呼ぶ
  call(op: string, args: unknown[]): unknown {
    const fn = OPS[op];
    if (!fn) throw new Error(`${op} という関数はない`);
    if (op.startsWith("equip.")) {
      const e = EQUIP_BY_KEY[op.split(".")[1]];
      if (!e || !this.dv.has(e)) throw new Error(`${op}: 装備していない`);
    } else if (!this.dv.unlocked.has(op)) throw new Error(`${op} はまだ解放されていない（${unlockLevel(op)}）`);
    return fn(this.dv, args);
  }
}

export const GRID_CHAR: Record<string, string> = { unknown: "?", wall: "#", floor: ".", corridor: ",", trap: "^", stairs: ">", exit: "<" };

export const EQUIP_KEY: Record<EquipId, string> = {
  monocle: "monocle", boots: "boots", cursedSword: "sword", gloves: "gloves", pouch: "pouch", whistle: "whistle", ring: "ring", tome: "tome",
};
const EQUIP_BY_KEY = Object.fromEntries(Object.entries(EQUIP_KEY).map(([k, v]) => [v, k as EquipId])) as Record<string, EquipId>;

function unlockLevel(op: string) {
  const g = D.API_GROUPS.find((x) => x.apis.includes(op));
  return g ? `Lv${g.level}で解放` : "不明";
}

const ent = (u: Unit): EntityRef => ({ id: u.id, kind: "enemy" });
const pos = (p: Pos): Pos => ({ x: p.x, y: p.y });

function visibleEnemies(dv: Dive): Unit[] {
  return dv.monsters().filter((m) => dv.canSee(m))
    .sort((a, b) => manhattan(a.pos, dv.hero.pos) - manhattan(b.pos, dv.hero.pos) || a.id - b.id);
}

function asPos(dv: Dive, t: unknown): Pos | null {
  return dv.resolveTarget(t as Pos | { id: number });
}

function seenEnemy(dv: Dive, t: unknown): Unit | null {
  const id = (t as { id?: unknown })?.id;
  const u = dv.monsters().find((m) => m.id === id);
  return u && dv.canSee(u) ? u : null;
}

// 探索者から見た相手の見え方
function clarityOf(dv: Dive, u: Unit): Clarity {
  return clarity(levelGap(u.level, dv.hero.level, u.traits?.hide ?? 0, dv.appraisal()));
}

function perceived(fn: (dv: Dive, u: Unit, c: Clarity) => unknown) {
  return (dv: Dive, a: unknown[]) => {
    const u = seenEnemy(dv, a[0]);
    if (!u) return null;
    return fn(dv, u, clarityOf(dv, u));
  };
}

function checkPos(p: unknown): Pos {
  const q = p as Pos;
  if (!q || typeof q.x !== "number" || typeof q.y !== "number") throw new Error("座標は { x, y } で渡す");
  return { x: Math.floor(q.x), y: Math.floor(q.y) };
}

type Op = (dv: Dive, args: unknown[]) => unknown;
const OPS: Record<string, Op> = {
  "me.hp": (dv) => dv.hero.hp,
  "me.maxHp": (dv) => dv.hero.stats.maxHp,
  "me.pos": (dv) => pos(dv.hero.pos),
  "me.level": (dv) => dv.hero.level,
  "me.distanceTo": (dv, a) => { const p = asPos(dv, a[0]); return p ? manhattan(p, dv.hero.pos) : null; },
  "me.inventory": (dv) => dv.inventory.map((i) => ({ id: i.id, kind: i.kind, name: D.ITEMS[i.kind].name })),

  "world.nearestEnemy": (dv) => { const e = visibleEnemies(dv)[0]; return e ? ent(e) : null; },
  "world.enemiesInView": (dv) => visibleEnemies(dv).map(ent),
  "world.exit": (dv) => pos(dv.map.exit),
  "world.stairs": (dv) => (dv.map.hasStairs && dv.seen[dv.idx(dv.map.stairs)] ? pos(dv.map.stairs) : null),
  "world.exploredRatio": (dv) => Math.round(dv.exploredRatio() * 1000) / 1000,
  "world.unknownNeighbors": (dv) => DIR_LIST.filter((k) => {
    const x = dv.hero.pos.x + DIRS[k].x, y = dv.hero.pos.y + DIRS[k].y;
    return isWalkable(dv.map, x, y) && !dv.visited[y * dv.map.width + x];
  }),
  "world.itemsInView": (dv) => dv.items.filter((i) => dv.heroView.has(dv.idx(i.pos)))
    .sort((a, b) => manhattan(a.pos, dv.hero.pos) - manhattan(b.pos, dv.hero.pos) || a.id - b.id)
    .map((i) => ({ id: i.id, kind: i.kind, name: D.ITEMS[i.kind].name, pos: pos(i.pos) })),
  "world.isUnknown": (dv, a) => {
    const p = checkPos(a[0]);
    if (p.x < 0 || p.y < 0 || p.x >= dv.map.width || p.y >= dv.map.height) return true;
    return !dv.seen[dv.idx(p)];
  },
  "world.path": (dv, a) => { const p = dv.findPath(dv.hero.pos, checkPos(a[0])); return p ? p.slice(1) : null; },
  "world.tileAt": (dv, a) => {
    const p = checkPos(a[0]);
    if (p.x < 0 || p.y < 0 || p.x >= dv.map.width || p.y >= dv.map.height) return "wall";
    const i = dv.idx(p);
    if (!dv.seen[i]) return "unknown";
    if (dv.traps.get(i)?.found) return "trap";
    if (dv.map.hasStairs && p.x === dv.map.stairs.x && p.y === dv.map.stairs.y) return "stairs";
    if (p.x === dv.map.exit.x && p.y === dv.map.exit.y) return "exit";
    return dv.map.tiles[i];
  },
  "world.threatMap": (dv) => {
    // 見えている敵が次の1〜2手番で攻撃できるマスに、その敵の攻撃力を足す（精度判定で見えない敵は大きめに見積もる）
    const g: number[][] = Array.from({ length: dv.map.height }, () => new Array(dv.map.width).fill(0));
    for (const m of visibleEnemies(dv)) {
      const c = clarityOf(dv, m);
      const atk = c === "clear" ? m.stats.atk : c === "blurred" ? m.stats.atk * 1.5 : 99;
      const reach = m.stats.spd > dv.hero.stats.spd ? 3 : 2;
      for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
        const x = m.pos.x + dx, y = m.pos.y + dy;
        if (Math.abs(dx) + Math.abs(dy) > reach || !isWalkable(dv.map, x, y)) continue;
        g[y][x] += Math.round(atk);
      }
    }
    return g;
  },
  "world.roomGraph": (dv) => {
    const known = dv.map.rooms.filter((r) => dv.seen[dv.idx({ x: r.x, y: r.y })]);
    const ids = new Set(known.map((r) => r.id));
    return {
      rooms: known.map((r) => ({ id: r.id, x: r.x, y: r.y, w: r.w, h: r.h })),
      edges: dv.map.edges.filter(([a, b]) => ids.has(a) && ids.has(b)),
      current: dv.map.roomAt[dv.idx(dv.hero.pos)],
    };
  },

  "target.pos": (dv, a) => { const u = seenEnemy(dv, a[0]); return u ? pos(u.pos) : null; },
  "target.distance": (dv, a) => { const u = seenEnemy(dv, a[0]); return u ? manhattan(u.pos, dv.hero.pos) : null; },
  "target.hp": perceived((dv, u, c) => {
    if (dv.has("cursedSword")) return null;
    return perceiveNumber(u.hp, ratioBand(u.hp / u.stats.maxHp), c);
  }),
  "target.level": perceived((dv, u, c) => perceiveNumber(u.level, levelBand(u.level, dv.hero.level), c)),
  "target.role": perceived((_dv, u, c) => (c === "hidden" ? null : { race: c === "clear" ? u.traits!.race : null, role: u.traits!.role })),
  "target.statuses": perceived((_dv, u, c) => (c === "hidden" ? null : u.statuses.map((s) => (c === "clear" ? s.kind : "?")))),
  "target.intent": perceived((dv, u, c) => {
    if (c === "hidden") return null;
    const i = dv.intentOf(u);
    if (c === "clear") return i;
    return i === "attack" || i === "approach" ? "aggressive" : "passive";
  }),
  "target.stats": perceived((dv, u, c) => {
    if (c === "hidden") return null;
    const me = dv.hero.stats;
    return {
      atk: perceiveNumber(u.stats.atk, compareBand(u.stats.atk, me.atk), c),
      def: perceiveNumber(u.stats.def, compareBand(u.stats.def, me.def), c),
      spd: perceiveNumber(u.stats.spd, compareBand(u.stats.spd, me.spd), c),
    };
  }),

  // 取得系の装備 API（回数を消費する）
  "equip.gloves.detectTraps": (dv) => {
    if (!dv.spendCharge("gloves")) return null;
    const found: Pos[] = [];
    for (const [i, t] of dv.traps) if (dv.heroView.has(i)) { t.found = true; found.push({ x: i % dv.map.width, y: (i / dv.map.width) | 0 }); }
    dv.emit({ t: "traps", tiles: found });
    return found;
  },
  "equip.tome.analyze": (dv, a) => {
    const u = seenEnemy(dv, a[0]);
    if (!u) return null;
    if (!dv.spendCharge("tome")) return null;
    const t = u.traits!;
    return { race: t.race, role: t.role, aggro: t.aggro, fleesBelowHp: t.fleeBelow, poisonChance: t.poison, stunChance: t.stun, hide: t.hide };
  },
};
