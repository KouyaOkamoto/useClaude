// 描画層：イベントログを受け取り、アニメーションで再生するだけ。ゲームのルールは持たない。
import * as Phaser from "phaser";
import type { DiveEvent, DiveResult, FloorMap, GroundItem, Pos, UnitSnapshot } from "../sim/types";
import { makeSpriteCanvas, makeTileCanvas, SPRITE_KEYS, TILE } from "./sprites";

export interface HudState { floor: number; hp: number; maxHp: number; explored: number; turn: number; casting: number | null; statuses: string[] }
export interface ReplayHooks {
  onLog(text: string, kind: "log" | "error" | "info" | "good" | "bad"): void;
  onHud(h: HudState): void;
  onEnd(r: DiveResult): void;
}

interface UnitView { snap: UnitSnapshot; sprite: Phaser.GameObjects.Image; bar: Phaser.GameObjects.Rectangle; barBg: Phaser.GameObjects.Rectangle; pos: Pos; alive: boolean }

const DIM = 0.4;

export class ReplayScene extends Phaser.Scene {
  private hooks!: ReplayHooks;
  private log: DiveEvent[] = [];
  private cursor = 0;
  private map: FloorMap | null = null;
  private tiles: Phaser.GameObjects.Image[] = [];
  private seen = new Uint8Array(0);
  private view = new Set<number>();
  private units = new Map<number, UnitView>();
  private items = new Map<number, { item: GroundItem; img: Phaser.GameObjects.Image }>();
  private trapMarks = new Map<number, Phaser.GameObjects.Image>();
  private heroId = -1;
  private hud: HudState = { floor: 1, hp: 0, maxHp: 0, explored: 0, turn: 0, casting: null, statuses: [] };
  private walkable = 0;
  private seenWalkable = 0;
  private wait = 0;
  speed = 1;
  private layerTiles!: Phaser.GameObjects.Container;
  private layerItems!: Phaser.GameObjects.Container;
  private layerUnits!: Phaser.GameObjects.Container;
  private layerFx!: Phaser.GameObjects.Container;
  private playing = false;

  constructor() { super("replay"); }

  create() {
    for (const k of SPRITE_KEYS) if (!this.textures.exists(k)) this.textures.addCanvas(k, makeSpriteCanvas(k));
    for (const k of ["wall", "floor", "corridor"] as const) if (!this.textures.exists("t-" + k)) this.textures.addCanvas("t-" + k, makeTileCanvas(k));
    this.layerTiles = this.add.container();
    this.layerItems = this.add.container();
    this.layerUnits = this.add.container();
    this.layerFx = this.add.container();
    this.cameras.main.setBackgroundColor("#121016");
    this.game.events.emit("scene-ready");
  }

  start(events: DiveEvent[], hooks: ReplayHooks) {
    this.hooks = hooks;
    this.log = events;
    this.cursor = 0;
    this.wait = 0;
    this.playing = true;
    this.hud = { floor: 1, hp: 0, maxHp: 0, explored: 0, turn: 0, casting: null, statuses: [] };
    this.tweens.killAll();
  }

  // 残りを一気に処理する
  skip() {
    if (!this.playing) return;
    this.tweens.killAll();
    while (this.playing) this.stepFrame(true);
  }

  update(_t: number, dt: number) {
    if (!this.playing) return;
    this.wait -= dt * this.speed;
    // 速度が高いときは1フレームで複数手番を進める
    let guard = 0;
    while (this.playing && this.wait <= 0 && guard++ < 64) {
      this.stepFrame(false);
      this.wait += 140;
    }
  }

  // 探索者の次の手番の直前までイベントを処理する
  private stepFrame(instant: boolean) {
    let first = true;
    while (this.cursor < this.log.length) {
      const e = this.log[this.cursor];
      if (e.t === "turn" && e.id === this.heroId && !first) break;
      first = false;
      this.cursor++;
      this.apply(e, instant || this.speed > 4);
      if (e.t === "end") { this.playing = false; this.hooks.onEnd(e.result); return; }
    }
    this.hooks.onHud({ ...this.hud });
  }

  private apply(e: DiveEvent, instant: boolean) {
    const dur = instant ? 0 : Math.max(30, 110 / this.speed);
    switch (e.t) {
      case "floor": this.buildFloor(e.map, e.units, e.items, e.floor); break;
      case "turn": if (e.id === this.heroId) this.hud.turn++; break;
      case "see":
        for (const i of e.tiles) {
          if (!this.seen[i]) { this.seen[i] = 1; if (this.map!.tiles[i] !== "wall") this.seenWalkable++; }
        }
        this.hud.explored = this.walkable ? this.seenWalkable / this.walkable : 0;
        this.refreshFog();
        break;
      case "view": this.view = new Set(e.tiles); this.refreshFog(); break;
      case "move": case "blink": {
        const u = this.units.get(e.id);
        if (!u) break;
        u.pos = { ...e.to };
        this.placeUnit(u, e.t === "blink" ? 0 : dur);
        if (e.id === this.heroId) this.follow(dur);
        this.refreshUnitVisibility();
        break;
      }
      case "bump": break;
      case "attack": case "throw": {
        const a = this.units.get(e.id), t = this.units.get(e.target);
        if (t) {
          t.snap.hp = e.hp;
          this.updateBar(t);
          this.floatText(t.pos, `-${e.dmg}`, e.target === this.heroId ? "#ff7b6b" : "#ffffff", dur);
          if (!instant) this.flash(t.sprite);
          if (e.target === this.heroId) this.hud.hp = e.hp;
        }
        if (a && t && !instant && e.t === "attack") this.lunge(a, t.pos, dur);
        if (e.t === "throw" && a && t && !instant) this.projectile(a.pos, t.pos, dur);
        break;
      }
      case "dot": case "trap": {
        const u = this.units.get(e.id);
        if (u) { u.snap.hp = e.hp; this.updateBar(u); this.floatText(u.pos, `-${e.dmg}`, "#b47bff", dur); }
        if (e.id === this.heroId) this.hud.hp = e.hp;
        if (e.t === "trap") this.hooks.onLog(`罠を踏んだ！ ${e.dmg} ダメージ`, "bad");
        break;
      }
      case "die": {
        const u = this.units.get(e.id);
        if (!u) break;
        u.alive = false;
        if (instant) { u.sprite.setVisible(false); u.bar.setVisible(false); u.barBg.setVisible(false); }
        else this.tweens.add({ targets: [u.sprite, u.bar, u.barBg], alpha: 0, duration: dur * 2, onComplete: () => u.sprite.setVisible(false) });
        this.hooks.onLog(e.id === this.heroId ? "探索者は倒れた…" : `${u.snap.name}（Lv${u.snap.level}）を倒した`, e.id === this.heroId ? "bad" : "info");
        break;
      }
      case "spawn": this.addUnit(e.unit); this.refreshUnitVisibility(); break;
      case "item": this.addItem(e.item); this.refreshFog(); break;
      case "pickup": {
        const it = this.items.get(e.item);
        if (it) { it.img.destroy(); this.items.delete(e.item); }
        const label = e.kind === "gold" ? `金貨 ${e.amount}` : e.kind === "chest" ? `隠し宝箱（金貨 ${e.amount}）` : itemName(e.kind);
        this.hooks.onLog(`${label} を拾った`, "good");
        break;
      }
      case "use": {
        const u = this.units.get(e.id);
        if (e.kind === "potion" && u) { u.snap.hp += e.amount; this.hud.hp = u.snap.hp; this.updateBar(u); this.floatText(u.pos, `+${e.amount}`, "#7dff8a", dur); }
        this.hooks.onLog(`${itemName(e.kind)} を使った`, "info");
        break;
      }
      case "status": {
        if (e.id === this.heroId) {
          this.hud.statuses = e.on ? [...new Set([...this.hud.statuses, e.kind])] : this.hud.statuses.filter((s) => s !== e.kind);
          if (e.on) this.hooks.onLog(e.kind === "poison" ? "毒を受けた" : "スタンした", "bad");
        }
        const u = this.units.get(e.id);
        if (u) u.sprite.setTint(e.on ? (e.kind === "poison" ? 0xb47bff : 0xffe066) : 0xffffff);
        break;
      }
      case "traps": for (const p of e.tiles) this.markTrap(p); this.hooks.onLog(`罠を ${e.tiles.length} 個見つけた`, "info"); break;
      case "disarm": { const i = this.idx(e.pos); this.trapMarks.get(i)?.destroy(); this.trapMarks.delete(i); this.hooks.onLog("罠を解除した", "info"); break; }
      case "lure": this.hooks.onLog("囮の笛を吹いた", "info"); break;
      case "cast": this.hud.casting = e.left; if (e.left === 2) this.hooks.onLog("帰還の詠唱を始めた", "info"); if (e.left === 0) this.hud.casting = null; break;
      case "interrupt": this.hud.casting = null; this.hooks.onLog("攻撃されて詠唱が中断した！", "bad"); break;
      case "bonus": this.hooks.onLog(`${e.floor}階を探索率100%にした！ 隠し宝箱が出現、報酬倍率アップ`, "good"); break;
      case "log": this.hooks.onLog(e.text, "log"); break;
      case "error": this.hooks.onLog(e.text, "error"); break;
      case "end": break;
    }
  }

  private idx(p: Pos) { return p.y * this.map!.width + p.x; }

  private buildFloor(map: FloorMap, units: UnitSnapshot[], items: GroundItem[], floor: number) {
    this.layerTiles.removeAll(true); this.layerItems.removeAll(true); this.layerUnits.removeAll(true); this.layerFx.removeAll(true);
    this.units.clear(); this.items.clear(); this.trapMarks.clear();
    this.map = map;
    this.seen = new Uint8Array(map.tiles.length);
    this.view = new Set();
    this.walkable = map.tiles.filter((t) => t !== "wall").length;
    this.seenWalkable = 0;
    this.tiles = map.tiles.map((t, i) => {
      const img = this.add.image((i % map.width) * TILE, Math.floor(i / map.width) * TILE, "t-" + t).setOrigin(0).setVisible(false).setData("i", i);
      this.layerTiles.add(img);
      return img;
    });
    const mark = (p: Pos, key: string) => { const img = this.add.image(p.x * TILE, p.y * TILE, key).setOrigin(0).setVisible(false); this.layerTiles.add(img); this.tiles.push(img); img.setData("i", this.idx(p)); };
    if (map.hasStairs) mark(map.stairs, "stairs");
    mark(map.exit, "exit");
    for (const it of items) this.addItem(it);
    for (const u of units) this.addUnit(u);
    const hero = units.find((u) => u.faction === "hero");
    if (hero) { this.heroId = hero.id; this.hud.hp = hero.hp; this.hud.maxHp = hero.maxHp; }
    this.hud.floor = floor;
    this.hud.explored = 0;
    this.cameras.main.setBounds(0, 0, map.width * TILE, map.height * TILE);
    this.follow(0);
    this.hooks.onLog(`── ${floor}階 ──`, "info");
  }

  private addItem(it: GroundItem) {
    const img = this.add.image(it.pos.x * TILE, it.pos.y * TILE, it.kind).setOrigin(0).setVisible(false);
    this.layerItems.add(img);
    this.items.set(it.id, { item: it, img });
  }

  private addUnit(s: UnitSnapshot) {
    const sprite = this.add.image(0, 0, s.sprite).setOrigin(0);
    const barBg = this.add.rectangle(0, 0, TILE - 2, 2, 0x000000).setOrigin(0);
    const bar = this.add.rectangle(0, 0, TILE - 2, 2, s.faction === "hero" ? 0x6be37a : 0xe25b4b).setOrigin(0);
    this.layerUnits.add([sprite, barBg, bar]);
    const u: UnitView = { snap: { ...s }, sprite, bar, barBg, pos: { ...s.pos }, alive: true };
    this.units.set(s.id, u);
    this.placeUnit(u, 0);
    this.updateBar(u);
  }

  private placeUnit(u: UnitView, dur: number) {
    const x = u.pos.x * TILE, y = u.pos.y * TILE;
    if (dur <= 0) { u.sprite.setPosition(x, y); u.barBg.setPosition(x + 1, y - 1); u.bar.setPosition(x + 1, y - 1); return; }
    this.tweens.add({ targets: u.sprite, x, y, duration: dur });
    this.tweens.add({ targets: [u.barBg, u.bar], x: x + 1, y: y - 1, duration: dur });
  }

  private updateBar(u: UnitView) {
    u.bar.width = Math.max(0, (TILE - 2) * (u.snap.hp / u.snap.maxHp));
  }

  private follow(dur: number) {
    const h = this.units.get(this.heroId);
    if (!h) return;
    const cam = this.cameras.main;
    const x = h.pos.x * TILE + TILE / 2, y = h.pos.y * TILE + TILE / 2;
    if (dur <= 0) cam.centerOn(x, y); else cam.pan(x, y, dur * 2, "Sine.easeOut", true);
  }

  private refreshFog() {
    for (const img of this.tiles) {
      const i = img.getData("i") as number;
      if (!this.seen[i]) { img.setVisible(false); continue; }
      img.setVisible(true).setAlpha(this.view.has(i) ? 1 : DIM);
    }
    for (const { item, img } of this.items.values()) {
      const i = this.idx(item.pos);
      img.setVisible(!!this.seen[i]).setAlpha(this.view.has(i) ? 1 : DIM);
    }
    this.refreshUnitVisibility();
  }

  private refreshUnitVisibility() {
    for (const u of this.units.values()) {
      if (!u.alive) continue;
      const v = u.snap.id === this.heroId || this.view.has(this.idx(u.pos));
      u.sprite.setVisible(v); u.bar.setVisible(v); u.barBg.setVisible(v);
    }
  }

  private markTrap(p: Pos) {
    const i = this.idx(p);
    if (this.trapMarks.has(i)) return;
    const img = this.add.image(p.x * TILE, p.y * TILE, "trap").setOrigin(0);
    this.layerItems.add(img);
    this.trapMarks.set(i, img);
  }

  private floatText(p: Pos, text: string, color: string, dur: number) {
    if (dur <= 0) return;
    const t = this.add.text(p.x * TILE + TILE / 2, p.y * TILE, text, { fontFamily: "monospace", fontSize: "10px", color, stroke: "#000", strokeThickness: 2 }).setOrigin(0.5, 1);
    this.layerFx.add(t);
    this.tweens.add({ targets: t, y: t.y - 10, alpha: 0, duration: dur * 5, onComplete: () => t.destroy() });
  }

  private flash(img: Phaser.GameObjects.Image) {
    this.tweens.add({ targets: img, alpha: 0.3, duration: 50, yoyo: true });
  }

  private lunge(a: UnitView, to: Pos, dur: number) {
    const dx = Math.sign(to.x - a.pos.x) * 4, dy = Math.sign(to.y - a.pos.y) * 4;
    this.tweens.add({ targets: a.sprite, x: a.pos.x * TILE + dx, y: a.pos.y * TILE + dy, duration: dur / 2, yoyo: true });
  }

  private projectile(from: Pos, to: Pos, dur: number) {
    const r = this.add.rectangle(from.x * TILE + 8, from.y * TILE + 8, 3, 3, 0xffffff);
    this.layerFx.add(r);
    this.tweens.add({ targets: r, x: to.x * TILE + 8, y: to.y * TILE + 8, duration: dur, onComplete: () => r.destroy() });
  }
}

function itemName(k: string) {
  return ({ potion: "回復薬", antidote: "解毒薬", firebomb: "火炎瓶", gold: "金貨", chest: "隠し宝箱" } as Record<string, string>)[k] ?? k;
}

export function createGame(parent: HTMLElement): Promise<ReplayScene> {
  return new Promise((resolve) => {
    const scene = new ReplayScene();
    const game = new Phaser.Game({
      type: Phaser.AUTO,
      parent,
      width: 22 * TILE,
      height: 15 * TILE,
      pixelArt: true,
      backgroundColor: "#121016",
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
      scene,
      banner: false,
    });
    game.events.once("scene-ready", () => resolve(scene));
  });
}
