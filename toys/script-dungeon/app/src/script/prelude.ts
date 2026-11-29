// サンドボックス（QuickJS）の中で最初に評価するコード。
// スクリプトから見える me / world / act / equip / memory / log を、解放済みの API だけで組み立てる。
// 未解放の API と装備していないスロットは undefined（equip.ring?.blink(tile) のように書ける）。
export const PRELUDE = String.raw`
(function (cfg) {
  "use strict";
  const G = globalThis;
  const host = G.__sd_host, hostLog = G.__sd_log;
  delete G.__sd_host; delete G.__sd_log; delete G.__sd_cfg;
  const LIMIT = cfg.stepLimit;
  let steps = 0, over = false;
  Object.defineProperty(G, "__sd_tick", { value: function () {
    if (++steps > LIMIT) { over = true; throw new Error("STEP_LIMIT"); }
  }, writable: false, configurable: false });

  const call = (op, args) => {
    const r = JSON.parse(host(op, JSON.stringify(args)));
    if (r.err !== undefined) throw new Error(r.err);
    return r.ok;
  };
  const has = (name) => cfg.unlocked.indexOf(name) >= 0;
  const def = (obj, name, fn) => { if (has(name)) obj[name.split(".").pop()] = fn; };
  const ref = (t) => (t && typeof t === "object" && typeof t.id === "number") ? { id: t.id } : t;
  const posOf = (t) => (t && typeof t === "object" && typeof t.x === "number") ? { x: t.x, y: t.y } : t;

  // 敵オブジェクト（target.*）
  const TARGET = ["pos", "distance", "hp", "level", "role", "statuses", "intent", "stats"];
  const enemy = (raw) => {
    if (!raw) return raw;
    const e = { id: raw.id, kind: raw.kind };
    for (const m of TARGET) def(e, "target." + m, () => call("target." + m, [{ id: raw.id }]));
    return Object.freeze(e);
  };
  const wrapPos = (p) => p && Object.freeze(p);

  const me = {};
  def(me, "me.hp", () => call("me.hp", []));
  def(me, "me.maxHp", () => call("me.maxHp", []));
  def(me, "me.pos", () => wrapPos(call("me.pos", [])));
  def(me, "me.level", () => call("me.level", []));
  def(me, "me.distanceTo", (t) => call("me.distanceTo", [ref(posOf(t))]));
  def(me, "me.inventory", () => call("me.inventory", []).map(Object.freeze));

  const world = {};
  def(world, "world.nearestEnemy", () => enemy(call("world.nearestEnemy", [])));
  def(world, "world.enemiesInView", () => call("world.enemiesInView", []).map(enemy));
  def(world, "world.exit", () => wrapPos(call("world.exit", [])));
  def(world, "world.stairs", () => wrapPos(call("world.stairs", [])));
  def(world, "world.exploredRatio", () => call("world.exploredRatio", []));
  def(world, "world.unknownNeighbors", () => call("world.unknownNeighbors", []));
  def(world, "world.itemsInView", () => call("world.itemsInView", []).map(Object.freeze));
  // tileAt / isUnknown は手番ごとに一度だけ地形をまとめて取り、中で答える（呼び出しが速い）
  let grid = null;
  const GRID = { "?": "unknown", "#": "wall", ".": "floor", ",": "corridor", "^": "trap", ">": "stairs", "<": "exit" };
  const gridAt = (p) => {
    if (!p || typeof p.x !== "number" || typeof p.y !== "number") throw new Error("座標は { x, y } で渡す");
    if (!grid) grid = call("__grid", []);
    const x = Math.floor(p.x), y = Math.floor(p.y);
    if (x < 0 || y < 0 || x >= grid.w || y >= grid.h) return null;
    return grid.s[y * grid.w + x];
  };
  def(world, "world.isUnknown", (p) => { const c = gridAt(p); return c === null || c === "?"; });
  def(world, "world.path", (to) => call("world.path", [posOf(to)]));
  def(world, "world.tileAt", (p) => { const c = gridAt(p); return c === null ? "wall" : GRID[c]; });
  def(world, "world.threatMap", () => call("world.threatMap", []));
  def(world, "world.roomGraph", () => call("world.roomGraph", []));

  const A = (o) => Object.freeze(o);
  const act = {};
  def(act, "act.move", (dir) => A({ type: "move", dir }));
  def(act, "act.moveToward", (t) => A({ type: "moveToward", to: ref(posOf(t)) }));
  def(act, "act.moveTo", (t) => A({ type: "moveTo", to: posOf(t) }));
  def(act, "act.attack", (t) => A({ type: "attack", target: ref(t) }));
  def(act, "act.wait", () => A({ type: "wait" }));
  def(act, "act.retreat", () => A({ type: "retreat" }));
  def(act, "act.descend", () => A({ type: "descend" }));
  def(act, "act.pickUp", () => A({ type: "pickUp" }));
  def(act, "act.useItem", (item, t) => A({ type: "useItem", item: ref(item), target: t === undefined ? undefined : ref(t) }));

  const equip = {};
  const slot = (key, methods) => {
    if (!(key in cfg.equips)) return;
    const o = methods;
    Object.defineProperty(o, "charges", { get: () => { const s = JSON.parse(host("__equipState", "[]")).ok; return s[key] ? s[key].charges : null; }, enumerable: true });
    equip[key] = Object.freeze(o);
  };
  slot("monocle", {});
  slot("boots", {});
  slot("sword", {});
  slot("gloves", { detectTraps: () => call("equip.gloves.detectTraps", []), disarm: (tile) => A({ type: "disarm", tile: posOf(tile) }) });
  slot("pouch", { throw: (t) => A({ type: "throw", target: ref(t) }) });
  slot("whistle", { lure: (dir) => A({ type: "lure", dir }) });
  slot("ring", { blink: (tile) => A({ type: "blink", tile: posOf(tile) }) });
  slot("tome", { analyze: (t) => call("equip.tome.analyze", [ref(t)]) });

  // memory：手番をまたいで残る唯一の場所。キー数に上限がある
  const store = {};
  const memory = new Proxy(store, {
    set(o, k, v) {
      if (!(k in o) && Object.keys(o).length >= cfg.memorySlots) throw new Error("memory の枠（" + cfg.memorySlots + "）を超えた。キーを減らすか delete する");
      o[k] = v; return true;
    },
    defineProperty() { throw new Error("memory には代入だけを使う"); },
  });

  const log = (...a) => { hostLog(a.map((x) => typeof x === "string" ? x : JSON.stringify(x)).join(" ")); };

  for (const o of [me, world, act, equip]) Object.freeze(o);
  Object.defineProperty(G, "me", { value: me });
  Object.defineProperty(G, "world", { value: world });
  Object.defineProperty(G, "act", { value: act });
  Object.defineProperty(G, "equip", { value: equip });
  Object.defineProperty(G, "memory", { value: memory });
  Object.defineProperty(G, "log", { value: log });

  const factory = G.__sd_factory;
  delete G.__sd_factory;
  Object.defineProperty(G, "__sd_turn", { value: function () {
    steps = 0; over = false; grid = null;
    let r;
    try {
      const onTurn = factory();
      if (typeof onTurn !== "function") throw new Error("function onTurn(me, world) が定義されていない");
      r = onTurn(me, world);
    } catch (e) {
      if (over) return JSON.stringify({ limit: true });
      throw e;
    }
    if (over) return JSON.stringify({ limit: true });
    return JSON.stringify({ action: r === undefined ? null : r, steps: steps });
  } });

  // 手番をまたいで状態を持ち越せないよう、グローバルと組み込みのプロトタイプを凍らせる
  for (const c of [Object, Array, Function, String, Number, Boolean, Map, Set, Error, RegExp, Date, Promise]) {
    Object.freeze(c.prototype); Object.freeze(c);
  }
  Object.freeze(Math); Object.freeze(JSON); Object.freeze(Reflect);
  Object.freeze(G);
})(globalThis.__sd_cfg);
`;
