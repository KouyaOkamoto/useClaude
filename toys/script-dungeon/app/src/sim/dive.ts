// 1回の潜行のシミュレーション。決定論的：同じ「シード＋スクリプト＋ロードアウト」なら同じイベントログを返す。
import * as D from "./data";
import { generateFloor, isWalkable } from "./mapgen";
import { clarity, levelGap } from "./perception";
import { Rng } from "./rng";
import type {
  Action, Dir, DiveEvent, DiveOutcome, DiveResult, EquipId, FloorMap, FloorReport, GroundItem, InvItem, ItemKind,
  Pos, Unit, UnitSnapshot,
} from "./types";
import { HeroApi } from "./api";

export interface Loadout {
  level: number;
  statBonus: { hp: number; atk: number; spd: number };
  appraise: number; // 転生で振った鑑定（0..3）
  memoryBonus: number; // 転生で振った記憶の追加枠
  early: string[]; // 先読みで早期解放した API グループ id
  equips: EquipId[]; // 装備中（最大3）
  inventory: ItemKind[]; // 持ち込む消耗品
  owned: EquipId[]; // 所持している装備（宝箱から未所持の装備が出る）
}

export interface DiveOptions { seed: number; loadout: Loadout; practice?: boolean; floors?: number }

// スクリプト実行層が実装する。null を返したら待機。
export interface Brain {
  onTurn(api: HeroApi): Action | null;
}

export const DIRS: Record<Dir, Pos> = { N: { x: 0, y: -1 }, E: { x: 1, y: 0 }, S: { x: 0, y: 1 }, W: { x: -1, y: 0 } };
export const DIR_LIST: Dir[] = ["N", "E", "S", "W"];
export const manhattan = (a: Pos, b: Pos) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const HERO_TURN_CAP = 8000;

// 他のファイル（api.ts）から状態を読むため、フィールドは公開している
export class Dive {
  readonly rng: Rng;
  readonly lo: Loadout;
  readonly practice: boolean;
  readonly floors: number;
  readonly unlocked: Set<string>;
  readonly memorySlots: number;
  events: DiveEvent[] = [];
  floor = 0;
  map!: FloorMap;
  units: Unit[] = [];
  items: GroundItem[] = [];
  seen!: Uint8Array; // 探索者が一度でも見たマス
  visited!: Uint8Array; // 探索者が踏んだマス
  traps = new Map<number, { found: boolean }>();
  walkableCount = 0;
  seenCount = 0;
  hero!: Unit;
  heroView = new Set<number>();
  inventory: InvItem[] = [];
  charges: Partial<Record<EquipId, number>> = {};
  gold = 0;
  xp = 0;
  kills = 0;
  foundEquip: EquipId[] = [];
  reports: FloorReport[] = [];
  cur!: FloorReport;
  bonusRate = 1;
  channel = 0; // 帰還の詠唱の残り手番
  heroTurns = 0;
  time = 0;
  private nextId = 1;
  private outcome: DiveOutcome | null = null;

  constructor(opts: DiveOptions) {
    this.rng = new Rng(opts.seed);
    this.lo = opts.loadout;
    this.practice = !!opts.practice;
    this.floors = opts.practice ? 1 : (opts.floors ?? D.FLOORS);
    this.unlocked = D.unlockedApis(this.lo.level, this.lo.early);
    this.memorySlots = D.memorySlotsFor(this.lo.level, this.lo.memoryBonus);
    for (const e of this.lo.equips) { const c = D.EQUIPS[e].charges; if (c !== null) this.charges[e] = c; }
    for (const k of this.lo.inventory.slice(0, D.INVENTORY_MAX)) this.inventory.push({ id: this.nextId++, kind: k });
  }

  has(e: EquipId) { return this.lo.equips.includes(e); }
  appraisal() { return this.lo.appraise + (this.has("monocle") ? D.MONOCLE_APPRAISE : 0); }
  heroAtk() { return this.hero.stats.atk + (this.has("cursedSword") ? D.CURSED_ATK : 0); }
  idx(p: Pos) { return p.y * this.map.width + p.x; }
  unitAt(p: Pos) { return this.units.find((u) => u.alive && u.pos.x === p.x && u.pos.y === p.y); }
  monsters() { return this.units.filter((u) => u.alive && u.faction === "monster"); }
  emit(e: DiveEvent) { this.events.push(e); }

  run(brain: Brain): DiveEvent[] {
    const stats = D.heroStats(this.lo.level, this.lo.statBonus);
    this.hero = { id: this.nextId++, faction: "hero", name: "探索者", level: this.lo.level, pos: { x: 0, y: 0 }, hp: stats.maxHp, stats, statuses: [], nextAt: 0, alive: true };
    this.enterFloor(1);
    while (!this.outcome) {
      let u = this.units[0];
      for (const v of this.units) if (v.alive && (!u.alive || v.nextAt < u.nextAt || (v.nextAt === u.nextAt && v.id < u.id))) u = v;
      this.time = u.nextAt;
      u.nextAt += 100 / u.stats.spd;
      if (u.faction === "hero") this.heroTurn(brain);
      else this.monsterTurn(u);
      this.units = this.units.filter((v) => v.alive || v === this.hero);
    }
    this.finishFloorReport();
    const result: DiveResult = {
      outcome: this.outcome,
      floorsReached: this.floor,
      gold: this.gold,
      bonusRate: this.bonusRate,
      xp: this.xp,
      kills: this.kills,
      foundEquip: this.foundEquip,
      floors: this.reports,
      leftoverItems: this.inventory.map((i) => i.kind),
    };
    this.emit({ t: "end", result });
    return this.events;
  }

  // ---------- フロア ----------
  private enterFloor(n: number) {
    if (this.cur) this.finishFloorReport();
    this.floor = n;
    const last = n === this.floors;
    const seed = this.practice ? D.PRACTICE_SEED : this.rng.int(1, 2 ** 31);
    this.map = generateFloor(new Rng(seed), D.MAP_W, D.MAP_H, { stairs: !last });
    this.seen = new Uint8Array(this.map.tiles.length);
    this.visited = new Uint8Array(this.map.tiles.length);
    this.walkableCount = this.map.tiles.filter((t) => t !== "wall").length;
    this.seenCount = 0;
    this.traps.clear();
    this.items = [];
    this.channel = 0;
    this.hero.pos = { ...this.map.exit };
    this.hero.lure = undefined;
    this.units = [this.hero];
    for (const e of this.lo.equips) if (D.EQUIPS[e].perFloor) this.charges[e] = D.EQUIPS[e].charges!;
    this.cur = { floor: n, turns: 0, exploredAtLeave: 0, damageTaken: 0, wastedMoves: 0, fullyExplored: false };

    if (!this.practice) this.populate(n, last);
    this.emit({ t: "floor", floor: n, map: this.map, units: this.units.map(snap), items: this.items.map((i) => ({ ...i })) });
    this.visited[this.idx(this.hero.pos)] = 1;
    this.updateVision();
  }

  private randomRoomTile(minRoom: number, avoid: (p: Pos) => boolean): Pos | null {
    const rooms = this.map.rooms.filter((r) => r.id >= minRoom);
    for (let i = 0; i < 60; i++) {
      const r = this.rng.pick(rooms.length ? rooms : this.map.rooms);
      const p = { x: this.rng.int(r.x, r.x + r.w - 1), y: this.rng.int(r.y, r.y + r.h - 1) };
      if (!avoid(p)) return p;
    }
    return null;
  }

  private occupied = (p: Pos) => !!this.unitAt(p) || (p.x === this.map.stairs.x && p.y === this.map.stairs.y) || manhattan(p, this.map.exit) < 3;

  private populate(n: number, last: boolean) {
    const pool = D.MONSTERS.filter((m) => m.minFloor <= n);
    const count = 3 + n;
    for (let i = 0; i < count; i++) {
      const p = this.randomRoomTile(1, this.occupied);
      if (p) this.spawnMonster(this.rng.pick(pool), D.monsterLevel(n, this.rng.next()), p, false);
    }
    if (last) this.spawnMonster(D.BOSS, n * 2 + 1, { ...this.map.stairs }, false);
    const itemCount = this.rng.int(3, 5);
    const kinds: ItemKind[] = ["gold", "gold", "gold", "potion", "antidote", "firebomb"];
    for (let i = 0; i < itemCount; i++) {
      const p = this.randomRoomTile(0, (q) => this.items.some((it) => it.pos.x === q.x && it.pos.y === q.y));
      if (!p) continue;
      const kind = this.rng.pick(kinds);
      this.items.push({ id: this.nextId++, kind, pos: p, amount: kind === "gold" ? this.rng.int(5, 12) * n : 1 });
    }
    // 罠は通路と部屋にランダム（見えない）
    for (let i = 0; i < 2 + n; i++) {
      const j = this.rng.int(0, this.map.tiles.length - 1);
      if (this.map.tiles[j] === "wall" || j === this.idx(this.map.exit) || j === this.idx(this.map.stairs)) continue;
      this.traps.set(j, { found: false });
    }
  }

  private spawnMonster(def: D.MonsterDef, level: number, pos: Pos, announce: boolean) {
    const stats = D.scaleStats(def.base, level);
    const u: Unit = {
      id: this.nextId++, faction: "monster", name: def.traits.race, level, pos, hp: stats.maxHp, stats, statuses: [],
      nextAt: this.time + 100 / stats.spd, traits: def.traits, alive: true,
    };
    this.units.push(u);
    if (announce) this.emit({ t: "spawn", unit: snap(u) });
    return u;
  }

  private finishFloorReport() {
    this.cur.exploredAtLeave = this.exploredRatio();
    if (!this.reports.includes(this.cur)) this.reports.push(this.cur);
  }

  exploredRatio() { return this.walkableCount ? this.seenCount / this.walkableCount : 0; }

  // ---------- 視界 ----------
  // 同じ部屋の中は（壁を含めて）全部見える。通路では、通れるマスをたどって数マス先まで（壁の向こうは見えない）。
  visibleFrom(p: Pos, corridorRadius: number): Set<number> {
    const m = this.map, out = new Set<number>();
    const room = m.roomAt[this.idx(p)];
    const add = (x: number, y: number) => { if (x >= 0 && y >= 0 && x < m.width && y < m.height) out.add(y * m.width + x); };
    if (room >= 0) {
      const r = m.rooms[room];
      for (let y = r.y - 1; y <= r.y + r.h; y++) for (let x = r.x - 1; x <= r.x + r.w; x++) add(x, y);
    } else {
      const dist = new Map<number, number>([[this.idx(p), 0]]);
      const q = [p];
      for (let h = 0; h < q.length; h++) {
        const c = q[h], d = dist.get(this.idx(c))!;
        add(c.x, c.y);
        for (const k of DIR_LIST) {
          const nx = c.x + DIRS[k].x, ny = c.y + DIRS[k].y;
          add(nx, ny); // 隣の壁も見える
          const j = ny * m.width + nx;
          if (d < corridorRadius && isWalkable(m, nx, ny) && !dist.has(j)) { dist.set(j, d + 1); q.push({ x: nx, y: ny }); }
        }
      }
    }
    return out;
  }

  heroVisionRadius() { return D.CORRIDOR_VISION + (this.has("boots") ? D.BOOTS_VISION : 0); }

  private lastViewAt = -1;
  updateVision() {
    this.heroView = this.visibleFrom(this.hero.pos, this.heroVisionRadius());
    const at = this.idx(this.hero.pos) + this.floor * 1e6;
    if (at !== this.lastViewAt) { this.lastViewAt = at; this.emit({ t: "view", tiles: [...this.heroView] }); }
    const fresh: number[] = [];
    for (const i of this.heroView) if (!this.seen[i]) {
      this.seen[i] = 1; fresh.push(i);
      if (this.map.tiles[i] !== "wall") this.seenCount++;
    }
    if (fresh.length) this.emit({ t: "see", tiles: fresh });
    if (!this.cur.fullyExplored && this.seenCount >= this.walkableCount) {
      this.cur.fullyExplored = true;
      if (this.practice) { this.outcome = "practiceDone"; return; }
      this.bonusRate += D.BONUS_PER_FULL_FLOOR;
      const p = this.randomRoomTile(0, (q) => !!this.unitAt(q) || this.items.some((it) => it.pos.x === q.x && it.pos.y === q.y));
      if (p) {
        const chest: GroundItem = { id: this.nextId++, kind: "chest", pos: p, amount: 30 * this.floor };
        this.items.push(chest);
        this.emit({ t: "item", item: { ...chest } });
      }
      this.emit({ t: "bonus", floor: this.floor });
    }
  }

  canSee(u: Unit) { return u.alive && this.heroView.has(this.idx(u.pos)); }

  // ---------- 探索者の手番 ----------
  private heroTurn(brain: Brain) {
    const h = this.hero;
    this.heroTurns++;
    this.cur.turns++;
    this.emit({ t: "turn", id: h.id, time: Math.round(this.time * 100) / 100 });
    if (!this.tickStatuses(h)) return;
    if (this.outcome) return;
    if (h.statuses.some((s) => s.kind === "stun")) { this.consumeStun(h); return; }

    if (this.channel > 0) {
      this.channel--;
      this.emit({ t: "cast", id: h.id, left: this.channel });
      if (this.channel === 0) { this.outcome = "retreated"; return; }
    } else {
      let action: Action | null = null;
      try {
        action = brain.onTurn(new HeroApi(this));
      } catch (e) {
        this.emit({ t: "error", text: e instanceof Error ? e.message : String(e) });
      }
      this.applyHero(action ?? { type: "wait" });
    }
    if (this.outcome) return;
    this.updateVision();
    if (this.outcome) return;

    if (this.cur.turns >= D.FLOOR_TURN_LIMIT || this.heroTurns >= HERO_TURN_CAP) {
      this.emit({ t: "log", text: "長居しすぎて力尽きた…（1フロアの手番上限）" });
      this.outcome = "timeout";
      return;
    }
    if (!this.practice && this.rng.chance(D.wandererChance(this.cur.turns))) this.spawnWanderer();
  }

  private spawnWanderer() {
    const pool = D.MONSTERS.filter((m) => m.minFloor <= this.floor);
    const p = this.randomRoomTile(0, (q) => this.occupied(q) || this.heroView.has(this.idx(q)));
    if (!p) return;
    const u = this.spawnMonster(this.rng.pick(pool), D.monsterLevel(this.floor, this.rng.next()) + D.wandererLevelBonus(this.cur.turns), p, true);
    u.hunter = true;
    this.emit({ t: "log", text: "どこかで足音がした…（徘徊モンスター）" });
  }

  private actionApi(a: Action): string | null {
    switch (a.type) {
      case "wait": return "act.wait";
      case "move": return "act.move";
      case "moveToward": return "act.moveToward";
      case "moveTo": return "act.moveTo";
      case "attack": return "act.attack";
      case "retreat": return "act.retreat";
      case "descend": return "act.descend";
      case "pickUp": return "act.pickUp";
      case "useItem": return "act.useItem";
      default: return null; // 装備の行動
    }
  }

  private fail(text: string) { this.emit({ t: "error", text }); }

  private applyHero(a: Action) {
    const h = this.hero;
    if (!a || typeof a !== "object" || typeof (a as { type?: unknown }).type !== "string") { this.fail("onTurn の戻り値が行動ではない（act.* の結果を return する）"); return; }
    const api = this.actionApi(a);
    if (api && !this.unlocked.has(api)) { this.fail(`${api} はまだ解放されていない`); return; }
    switch (a.type) {
      case "wait": return;
      case "move": {
        const v = DIRS[a.dir];
        if (!v) { this.fail(`act.move: 方向は "N" "E" "S" "W" のどれか（受け取った値: ${JSON.stringify(a.dir)}）`); return; }
        this.heroStep({ x: h.pos.x + v.x, y: h.pos.y + v.y }, a.dir);
        return;
      }
      case "moveToward": {
        const to = this.resolveTarget(a.to);
        if (!to) { this.fail("act.moveToward: 目標が見えない"); return; }
        const d = greedyStep(this, h, to, (p) => this.seen[this.idx(p)] === 1);
        if (!d) { this.cur.wastedMoves++; this.emit({ t: "bump", id: h.id, dir: "N" }); return; }
        this.heroStep({ x: h.pos.x + DIRS[d].x, y: h.pos.y + DIRS[d].y }, d);
        return;
      }
      case "moveTo": {
        const path = this.findPath(h.pos, a.to);
        if (!path || path.length < 2) { this.fail("act.moveTo: 既知のマスを通る経路がない"); return; }
        const n = path[1];
        const d = DIR_LIST.find((k) => h.pos.x + DIRS[k].x === n.x && h.pos.y + DIRS[k].y === n.y)!;
        this.heroStep(n, d);
        return;
      }
      case "attack": {
        const t = this.units.find((u) => u.id === a.target?.id && u.alive && u.faction === "monster");
        if (!t || !this.canSee(t)) { this.fail("act.attack: その敵は見えない"); return; }
        if (manhattan(t.pos, h.pos) !== 1) { this.fail("act.attack: 隣接していない敵は攻撃できない"); return; }
        this.hit(h, t, this.heroAtk(), "attack");
        return;
      }
      case "retreat":
        this.channel = 3;
        this.channel--;
        this.emit({ t: "cast", id: h.id, left: this.channel });
        return;
      case "descend": {
        if (!this.map.hasStairs || h.pos.x !== this.map.stairs.x || h.pos.y !== this.map.stairs.y) { this.fail("act.descend: 階段の上にいない"); return; }
        this.enterFloor(this.floor + 1);
        return;
      }
      case "pickUp": {
        const it = this.items.find((i) => i.pos.x === h.pos.x && i.pos.y === h.pos.y);
        if (!it) { this.fail("act.pickUp: 足元に何もない"); return; }
        this.pickUp(it);
        return;
      }
      case "useItem": {
        const it = this.inventory.find((i) => i.id === a.item?.id);
        if (!it) { this.fail("act.useItem: そのアイテムを持っていない"); return; }
        this.useItem(it, a.target);
        return;
      }
      case "disarm": {
        if (!this.spendCharge("gloves")) return;
        if (manhattan(a.tile, h.pos) > 1) { this.fail("disarm: 隣接するマスか足元だけ"); return; }
        const j = this.idx(a.tile);
        if (this.traps.delete(j)) this.emit({ t: "disarm", pos: { ...a.tile } });
        else this.emit({ t: "log", text: "そこに罠はなかった" });
        return;
      }
      case "throw": {
        const t = this.units.find((u) => u.id === a.target?.id && u.alive && u.faction === "monster");
        if (!t || !this.canSee(t)) { this.fail("throw: その敵は見えない"); return; }
        if (manhattan(t.pos, h.pos) > 4) { this.fail("throw: 4マスより遠い"); return; }
        if (!this.spendCharge("pouch")) return;
        this.hit(h, t, Math.round(this.heroAtk() * 0.7), "throw");
        return;
      }
      case "lure": {
        const v = DIRS[a.dir];
        if (!v) { this.fail("lure: 方向は N E S W"); return; }
        if (!this.spendCharge("whistle")) return;
        const target = { x: clamp(h.pos.x + v.x * 8, 0, this.map.width - 1), y: clamp(h.pos.y + v.y * 8, 0, this.map.height - 1) };
        for (const m of this.monsters()) if (this.canSee(m)) m.lure = { target, turns: 4 };
        this.emit({ t: "lure", id: h.id, target });
        return;
      }
      case "blink": {
        const p = a.tile;
        if (!p || !isWalkable(this.map, p.x, p.y) || !this.seen[this.idx(p)]) { this.fail("blink: 既知の通れるマスを指定する"); return; }
        if (manhattan(p, h.pos) > 6) { this.fail("blink: 6マスより遠い"); return; }
        if (this.unitAt(p)) { this.fail("blink: そのマスは塞がっている"); return; }
        if (!this.spendCharge("ring")) return;
        const from = { ...h.pos };
        h.pos = { x: p.x, y: p.y };
        this.visited[this.idx(h.pos)] = 1;
        this.emit({ t: "blink", id: h.id, from, to: { ...h.pos } });
        return;
      }
      default:
        this.fail(`未知の行動: ${JSON.stringify(a)}`);
    }
  }

  spendCharge(e: EquipId): boolean {
    if (!this.has(e)) { this.fail(`${D.EQUIPS[e].name} を装備していない`); return false; }
    if ((this.charges[e] ?? 0) <= 0) { this.fail(`${D.EQUIPS[e].name} の残り回数がない`); return false; }
    this.charges[e]!--;
    return true;
  }

  resolveTarget(t: Pos | { id: number } | undefined): Pos | null {
    if (!t || typeof t !== "object") return null;
    if ("id" in t && typeof t.id === "number") {
      const u = this.units.find((v) => v.id === t.id && v.alive);
      if (u && (u === this.hero || this.canSee(u))) return u.pos;
      const it = this.items.find((i) => i.id === t.id);
      if (it && this.seen[this.idx(it.pos)]) return it.pos;
      return null;
    }
    const p = t as Pos;
    if (typeof p.x !== "number" || typeof p.y !== "number") return null;
    return p;
  }

  private heroStep(to: Pos, dir: Dir) {
    const h = this.hero;
    if (!isWalkable(this.map, to.x, to.y) || this.unitAt(to)) {
      this.cur.wastedMoves++;
      this.emit({ t: "bump", id: h.id, dir });
      return;
    }
    const from = { ...h.pos };
    h.pos = { x: to.x, y: to.y };
    const j = this.idx(to);
    if (this.visited[j]) this.cur.wastedMoves++;
    this.visited[j] = 1;
    this.emit({ t: "move", id: h.id, from, to: { ...to } });
    const trap = this.traps.get(j);
    if (trap) {
      const dmg = 3 + this.floor;
      this.traps.delete(j);
      this.damageUnit(h, dmg);
      this.emit({ t: "trap", id: h.id, pos: { ...to }, dmg, hp: h.hp, found: trap.found });
      if (h.alive && this.rng.chance(0.3)) this.addStatus(h, "poison", 5);
      if (!h.alive) this.outcome = "dead";
    }
  }

  private pickUp(it: GroundItem) {
    if (it.kind === "gold") this.gold += it.amount;
    else if (it.kind === "chest") {
      this.gold += it.amount;
      const missing = (Object.keys(D.EQUIPS) as EquipId[]).filter((e) => !this.lo.owned.includes(e) && !this.foundEquip.includes(e));
      if (missing.length && this.rng.chance(0.5)) {
        const e = this.rng.pick(missing);
        this.foundEquip.push(e);
        this.emit({ t: "log", text: `宝箱から ${D.EQUIPS[e].name} を見つけた！` });
      }
    } else {
      if (this.inventory.length >= D.INVENTORY_MAX) { this.fail("act.pickUp: 持ち物がいっぱい"); return; }
      this.inventory.push({ id: it.id, kind: it.kind });
    }
    this.items = this.items.filter((i) => i !== it);
    this.emit({ t: "pickup", id: this.hero.id, item: it.id, kind: it.kind, amount: it.amount });
  }

  private useItem(it: InvItem, target?: { id: number }) {
    const h = this.hero;
    if (it.kind === "potion") {
      const amount = Math.min(h.stats.maxHp - h.hp, Math.round(h.stats.maxHp * D.POTION_HEAL));
      h.hp += amount;
      this.emit({ t: "use", id: h.id, kind: it.kind, amount });
    } else if (it.kind === "antidote") {
      h.statuses = h.statuses.filter((s) => s.kind !== "poison");
      this.emit({ t: "use", id: h.id, kind: it.kind, amount: 0 });
      this.emit({ t: "status", id: h.id, kind: "poison", on: false });
    } else if (it.kind === "firebomb") {
      const t = this.units.find((u) => u.id === target?.id && u.alive && u.faction === "monster");
      if (!t || !this.canSee(t) || manhattan(t.pos, h.pos) > 4) { this.fail("act.useItem: 火炎瓶は4マス以内の見えている敵に使う"); return; }
      this.emit({ t: "use", id: h.id, kind: it.kind, target: t.id, amount: D.FIREBOMB_DMG });
      this.damageUnit(t, D.FIREBOMB_DMG);
      this.emit({ t: "attack", id: h.id, target: t.id, dmg: D.FIREBOMB_DMG, hp: t.hp });
      if (!t.alive) this.onKill(t);
    } else { this.fail("そのアイテムは使えない"); return; }
    this.inventory = this.inventory.filter((i) => i !== it);
  }

  // ---------- 戦闘 ----------
  private hit(a: Unit, t: Unit, atk: number, kind: "attack" | "throw") {
    const dmg = D.damage(atk, t.stats.def, this.rng.next());
    this.damageUnit(t, dmg);
    this.emit({ t: kind, id: a.id, target: t.id, dmg, hp: t.hp } as DiveEvent);
    if (t === this.hero) {
      if (this.channel > 0) { this.channel = 0; this.emit({ t: "interrupt", id: t.id }); }
      if (t.alive && a.traits && this.rng.chance(a.traits.poison)) this.addStatus(t, "poison", 5);
      if (t.alive && a.traits && this.rng.chance(a.traits.stun)) this.addStatus(t, "stun", 1);
      if (!t.alive) this.outcome = "dead";
    } else if (!t.alive) this.onKill(t);
    else if (a === this.hero && kind === "attack" && this.rng.chance(0.1)) this.addStatus(t, "stun", 1);
  }

  private onKill(t: Unit) {
    this.kills++;
    // 徘徊モンスターは経験値が少ない（長居して稼ぐのを防ぐ）
    this.xp += t.hunter ? 1 : D.xpFor(t.level, t.traits?.role === "ボス");
    if (t.traits?.role === "ボス") {
      this.emit({ t: "log", text: "ボスを倒した！ ダンジョン攻略！" });
      this.gold += 100 * this.floor;
      const missing = (Object.keys(D.EQUIPS) as EquipId[]).filter((e) => !this.lo.owned.includes(e) && !this.foundEquip.includes(e));
      if (missing.length) this.foundEquip.push(this.rng.pick(missing));
      this.outcome = "cleared";
    }
  }

  private damageUnit(u: Unit, dmg: number) {
    u.hp = Math.max(0, u.hp - dmg);
    if (u === this.hero) this.cur.damageTaken += dmg;
    if (u.hp <= 0 && u.alive) { u.alive = false; this.emit({ t: "die", id: u.id }); }
  }

  private addStatus(u: Unit, kind: "poison" | "stun", turns: number) {
    const s = u.statuses.find((x) => x.kind === kind);
    if (s) s.turns = Math.max(s.turns, turns);
    else { u.statuses.push({ kind, turns }); this.emit({ t: "status", id: u.id, kind, on: true }); }
  }

  // 手番の始めの状態異常。死んだら false
  private tickStatuses(u: Unit): boolean {
    const p = u.statuses.find((s) => s.kind === "poison");
    if (p) {
      this.damageUnit(u, 1);
      this.emit({ t: "dot", id: u.id, dmg: 1, hp: u.hp });
      if (--p.turns <= 0) { u.statuses = u.statuses.filter((s) => s !== p); this.emit({ t: "status", id: u.id, kind: "poison", on: false }); }
      if (!u.alive) { if (u === this.hero) this.outcome = "dead"; else this.onKill(u); return false; }
    }
    return true;
  }
  private consumeStun(u: Unit) {
    u.statuses = u.statuses.filter((s) => s.kind !== "stun");
    this.emit({ t: "status", id: u.id, kind: "stun", on: false });
  }

  // ---------- モンスター ----------
  // モンスターも探索者と同じ知覚ルールで探索者を見る（対称）。行動の選び方は intentOf と同じ。
  intentOf(m: Unit): "attack" | "approach" | "flee" | "wander" | "lured" {
    if (m.lure && m.lure.turns > 0) return "lured";
    const view = this.visibleFrom(m.pos, D.CORRIDOR_VISION);
    const h = this.hero;
    const dist = manhattan(m.pos, h.pos);
    if (m.hunter) return dist === 1 ? "attack" : "approach";
    if (!view.has(this.idx(h.pos)) || dist > m.traits!.aggro) return "wander";
    const c = clarity(levelGap(h.level, m.level, 0, 0));
    if (m.hp / m.stats.maxHp < m.traits!.fleeBelow) return "flee";
    if (c === "hidden" && m.traits!.role === "一般" && m.traits!.fleeBelow > 0) return "flee";
    return dist === 1 ? "attack" : "approach";
  }

  private monsterTurn(m: Unit) {
    if (!this.tickStatuses(m)) return;
    if (m.statuses.some((s) => s.kind === "stun")) { this.consumeStun(m); return; }
    const intent = this.intentOf(m);
    const h = this.hero;
    if (intent === "attack") { this.hit(m, h, m.stats.atk, "attack"); return; }
    let d: Dir | null = null;
    if (intent === "lured") { d = greedyStep(this, m, m.lure!.target, () => true); if (--m.lure!.turns <= 0) m.lure = undefined; }
    else if (intent === "approach") d = m.hunter ? this.huntStep(m) : greedyStep(this, m, h.pos, () => true);
    else if (intent === "flee") d = fleeStep(this, m, h.pos);
    else if (this.rng.chance(0.5)) d = this.rng.pick(DIR_LIST);
    if (!d) return;
    const to = { x: m.pos.x + DIRS[d].x, y: m.pos.y + DIRS[d].y };
    if (!isWalkable(this.map, to.x, to.y) || this.unitAt(to)) return;
    const from = { ...m.pos };
    m.pos = to;
    this.emit({ t: "move", id: m.id, from, to: { ...to } });
  }

  // 徘徊モンスター用：地図全体で探索者への最短経路の1歩目
  private huntStep(m: Unit): Dir | null {
    const mp = this.map, goal = this.idx(this.hero.pos);
    const first = new Int8Array(mp.tiles.length).fill(-1);
    const q: number[] = [];
    DIR_LIST.forEach((k, di) => {
      const x = m.pos.x + DIRS[k].x, y = m.pos.y + DIRS[k].y, j = y * mp.width + x;
      if (!isWalkable(mp, x, y) || (this.unitAt({ x, y }) && j !== goal) || first[j] >= 0) return;
      first[j] = di; q.push(j);
    });
    for (let h = 0; h < q.length; h++) {
      const i = q[h];
      if (i === goal) return DIR_LIST[first[i]];
      const x = i % mp.width, y = (i / mp.width) | 0;
      for (const k of DIR_LIST) {
        const nx = x + DIRS[k].x, ny = y + DIRS[k].y, j = ny * mp.width + nx;
        if (!isWalkable(mp, nx, ny) || first[j] >= 0 || j === this.idx(m.pos)) continue;
        first[j] = first[i]; q.push(j);
      }
    }
    return null;
  }

  // ---------- 経路 ----------
  // 既知（見たことがある）の通れるマスだけを通る最短経路。罠は考慮しない。
  findPath(from: Pos, to: Pos): Pos[] | null {
    const m = this.map;
    if (!to || !isWalkable(m, to.x, to.y)) return null;
    const goal = this.idx(to);
    const prev = new Int32Array(m.tiles.length).fill(-2);
    const start = this.idx(from);
    prev[start] = -1;
    const q = [start];
    for (let h = 0; h < q.length; h++) {
      const i = q[h];
      if (i === goal) break;
      const x = i % m.width, y = (i / m.width) | 0;
      for (const k of DIR_LIST) {
        const nx = x + DIRS[k].x, ny = y + DIRS[k].y, j = ny * m.width + nx;
        if (!isWalkable(m, nx, ny) || prev[j] !== -2 || !this.seen[j]) continue;
        const occ = this.unitAt({ x: nx, y: ny });
        if (occ && j !== goal) continue;
        prev[j] = i; q.push(j);
      }
    }
    if (prev[goal] === -2) return null;
    const path: Pos[] = [];
    for (let i = goal; i !== -1; i = prev[i]) path.push({ x: i % m.width, y: (i / m.width) | 0 });
    return path.reverse();
  }
}

function clamp(v: number, lo: number, hi: number) { return Math.max(lo, Math.min(hi, v)); }

// 目標へのマンハッタン距離を一番縮める隣のマス（経路探索はしない）
function greedyStep(dv: Dive, u: Unit, to: Pos, allowed: (p: Pos) => boolean): Dir | null {
  let best: Dir | null = null, bd = manhattan(u.pos, to);
  for (const k of DIR_LIST) {
    const p = { x: u.pos.x + DIRS[k].x, y: u.pos.y + DIRS[k].y };
    if (!isWalkable(dv.map, p.x, p.y) || !allowed(p)) continue;
    const occ = dv.unitAt(p);
    if (occ && !(p.x === to.x && p.y === to.y)) continue;
    const d = manhattan(p, to);
    if (d < bd) { bd = d; best = k; }
  }
  return best;
}
function fleeStep(dv: Dive, u: Unit, from: Pos): Dir | null {
  let best: Dir | null = null, bd = manhattan(u.pos, from);
  for (const k of DIR_LIST) {
    const p = { x: u.pos.x + DIRS[k].x, y: u.pos.y + DIRS[k].y };
    if (!isWalkable(dv.map, p.x, p.y) || dv.unitAt(p)) continue;
    const d = manhattan(p, from);
    if (d > bd) { bd = d; best = k; }
  }
  return best;
}

export function snap(u: Unit): UnitSnapshot {
  return { id: u.id, faction: u.faction, name: u.name, sprite: u.traits?.sprite ?? "hero", pos: { ...u.pos }, hp: u.hp, maxHp: u.stats.maxHp, level: u.level };
}
