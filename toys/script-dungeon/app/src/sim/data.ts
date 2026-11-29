// ゲームデータとバランス値。数値はすべて仮（設計ドキュメントの「未決事項」）。
import type { EquipId, ItemDef, ItemKind, MonsterTraits, Stats } from "./types";

// ---- API とレベル解放テーブル ----
// group は「先読み」で早期解放する単位（ドキュメントの表の1行）
export interface ApiGroup { id: string; level: number; apis: string[]; perceived: boolean; desc: string }

export const API_GROUPS: ApiGroup[] = [
  { id: "me", level: 1, apis: ["me.hp", "me.maxHp", "me.pos", "me.level", "me.distanceTo"], perceived: false, desc: "自分の基本情報" },
  { id: "enemies", level: 1, apis: ["world.nearestEnemy", "world.enemiesInView"], perceived: false, desc: "視界内の敵" },
  { id: "landmarks", level: 1, apis: ["world.exit", "world.stairs"], perceived: false, desc: "帰還地点と階段（発見済みの場合）" },
  { id: "explored", level: 1, apis: ["world.exploredRatio"], perceived: false, desc: "現在のフロアの探索率（0.0〜1.0）" },
  { id: "unknownNeighbors", level: 1, apis: ["world.unknownNeighbors"], perceived: false, desc: "隣接マスのうち、まだ踏んでいない通れる方向（例：[\"N\", \"E\"]）" },
  { id: "targetPos", level: 1, apis: ["target.pos", "target.distance"], perceived: false, desc: "位置と距離" },
  { id: "basicAct", level: 1, apis: ["act.move", "act.moveToward", "act.attack", "act.wait"], perceived: false, desc: "基本行動" },
  { id: "travel", level: 1, apis: ["act.retreat", "act.descend"], perceived: false, desc: "帰還（詠唱3手番、被弾で中断）と次の階層へ" },
  { id: "log", level: 1, apis: ["log"], perceived: false, desc: "デバッグ出力。ステップ数を消費しない" },
  { id: "targetHp", level: 3, apis: ["target.hp"], perceived: true, desc: "敵のHP" },
  { id: "items", level: 3, apis: ["world.itemsInView", "act.pickUp"], perceived: false, desc: "落ちているアイテム" },
  { id: "inventory", level: 5, apis: ["me.inventory", "act.useItem"], perceived: false, desc: "消耗品を使う" },
  { id: "targetLevel", level: 5, apis: ["target.level"], perceived: true, desc: "敵のLv" },
  { id: "isUnknown", level: 5, apis: ["world.isUnknown"], perceived: false, desc: "任意の座標が未知（霧の中）かどうか" },
  { id: "path", level: 8, apis: ["world.path"], perceived: false, desc: "既知のマス上の最短経路（罠は考慮しない）" },
  { id: "tileAt", level: 8, apis: ["world.tileAt"], perceived: false, desc: "地形情報" },
  { id: "targetRole", level: 8, apis: ["target.role"], perceived: true, desc: "種族とロール" },
  { id: "targetStatuses", level: 12, apis: ["target.statuses"], perceived: true, desc: "毒・スタンなどの状態異常" },
  { id: "moveTo", level: 12, apis: ["act.moveTo"], perceived: false, desc: "経路に沿った自動移動（1手番に1マス）" },
  { id: "targetIntent", level: 16, apis: ["target.intent"], perceived: true, desc: "次の行動の予測（attack・approach・flee・wander）" },
  { id: "threatMap", level: 16, apis: ["world.threatMap"], perceived: false, desc: "各マスの危険度" },
  { id: "roomGraph", level: 20, apis: ["world.roomGraph"], perceived: false, desc: "既知の部屋の接続構造" },
  { id: "targetStats", level: 20, apis: ["target.stats"], perceived: true, desc: "攻撃力・防御力・素早さ" },
];

export const MEMORY_SLOTS: [number, number][] = [[1, 2], [5, 4], [12, 8], [20, 16]];
export function memorySlotsFor(level: number, bonus: number): number {
  let n = 0;
  for (const [lv, slots] of MEMORY_SLOTS) if (level >= lv) n = slots;
  return n + bonus;
}

export function unlockedApis(level: number, earlyGroups: readonly string[]): Set<string> {
  const s = new Set<string>();
  for (const g of API_GROUPS) if (level >= g.level || earlyGroups.includes(g.id)) g.apis.forEach((a) => s.add(a));
  return s;
}

// ---- 技術上限（固定値。成長要素にはしない） ----
export const STEP_LIMIT = 10_000;
export const AST_NODE_LIMIT = 2_000;

// ---- 装備 ----
export interface EquipDef { id: EquipId; name: string; desc: string; charges: number | null; perFloor: boolean }
export const EQUIPS: Record<EquipId, EquipDef> = {
  monocle: { id: "monocle", name: "鑑定のモノクル", desc: "精度判定のレベル差を−3", charges: null, perFloor: false },
  boots: { id: "boots", name: "斥候のブーツ", desc: "通路での視界+3マス", charges: null, perFloor: false },
  cursedSword: { id: "cursedSword", name: "呪いの剣", desc: "攻撃力+6。敵のHPが常に null", charges: null, perFloor: false },
  gloves: { id: "gloves", name: "盗賊の手袋", desc: "equip.gloves.detectTraps() / .disarm(tile)（1階層あたり5回）", charges: 5, perFloor: true },
  pouch: { id: "pouch", name: "投擲用のポーチ", desc: "equip.pouch.throw(t)：4マス以内の敵に投擲（3回）", charges: 3, perFloor: false },
  whistle: { id: "whistle", name: "囮の笛", desc: "equip.whistle.lure(dir)：視界内の敵をその方向へ誘う（2回）", charges: 2, perFloor: false },
  ring: { id: "ring", name: "転移の指輪", desc: "equip.ring.blink(tile)：6マス以内の既知のマスへ転移（1回）", charges: 1, perFloor: false },
  tome: { id: "tome", name: "賢者の書", desc: "equip.tome.analyze(t)：敵のスクリプトの傾向を取得（1階層あたり1回）", charges: 1, perFloor: true },
};
export const EQUIP_SLOTS = 3;
export const STARTING_EQUIPS: EquipId[] = ["monocle", "boots", "pouch"];
export const MONOCLE_APPRAISE = 3;
export const BOOTS_VISION = 3;
export const CURSED_ATK = 6;

// ---- アイテム ----
export const ITEMS: Record<ItemKind, ItemDef & { price: number }> = {
  gold: { kind: "gold", name: "金貨", consumable: false, price: 0 },
  potion: { kind: "potion", name: "回復薬", consumable: true, price: 30 },
  antidote: { kind: "antidote", name: "解毒薬", consumable: true, price: 20 },
  firebomb: { kind: "firebomb", name: "火炎瓶", consumable: true, price: 40 },
  chest: { kind: "chest", name: "隠し宝箱", consumable: false, price: 0 },
};
export const INVENTORY_MAX = 6;
export const POTION_HEAL = 0.5; // 最大HPに対する割合
export const FIREBOMB_DMG = 12;

// ---- ステータス・成長 ----
export function heroStats(level: number, bonus: { hp: number; atk: number; spd: number }): Stats {
  return {
    maxHp: 24 + level * 6 + bonus.hp * 5,
    atk: 5 + level * 2 + bonus.atk,
    def: 2 + level,
    spd: 10 + Math.floor(level / 4) + bonus.spd,
  };
}
export function xpToNext(level: number): number { return Math.round(6 * Math.pow(level, 1.6)); }
export const REBIRTH_MIN_LEVEL = 10;
export function rebirthPointsFor(level: number, everCleared: boolean): number { return Math.floor(level / 5) + (everCleared ? 1 : 0); }
export const APPRAISE_MAX = 3;
export const MEMORY_PER_POINT = 2;

// ダメージ計算（仮）：攻撃 − 防御/2 に ±15% の揺れ、最低1
export function damage(atk: number, def: number, roll: number): number {
  const base = Math.max(1, atk - def / 2);
  return Math.max(1, Math.round(base * (0.85 + roll * 0.3)));
}

// 全滅ペナルティ（未決事項。いったん「その潜行の金貨は半減、拾った装備と持ち込んだ消耗品は失う」）
// 1フロアの手番上限（FLOOR_TURN_LIMIT）に達したときも全滅と同じ扱い
export const DEATH_GOLD_RATE = 0.5;

// ---- ダンジョン ----
export const FLOORS = 8; // 最下層にボス
export const MAP_W = 44;
export const MAP_H = 30;
export const CORRIDOR_VISION = 2;
export const FLOOR_TURN_LIMIT = 800; // この手番を超えると強制帰還
export const BONUS_PER_FULL_FLOOR = 0.15;
// 留まる代償：その階での手番数に応じて徘徊モンスターが出やすくなる
export function wandererChance(turnsOnFloor: number): number { return Math.min(0.06, Math.max(0, (turnsOnFloor - 150) / 4000)); }
// 長く留まるほど強い徘徊モンスターが来る
export function wandererLevelBonus(turnsOnFloor: number): number { return 1 + Math.floor(turnsOnFloor / 150); }

export interface MonsterDef { traits: MonsterTraits; base: Stats; minFloor: number }
const t = (race: string, sprite: string, o: Partial<MonsterTraits> = {}): MonsterTraits => ({
  race, sprite, role: "一般", hide: 0, aggro: 6, fleeBelow: 0, poison: 0, stun: 0, ...o,
});
export const MONSTERS: MonsterDef[] = [
  { traits: t("スライム", "slime", { aggro: 4 }), base: { maxHp: 10, atk: 4, def: 1, spd: 8 }, minFloor: 1 },
  { traits: t("コウモリ", "bat", { aggro: 7, fleeBelow: 0.3 }), base: { maxHp: 7, atk: 3, def: 0, spd: 16 }, minFloor: 1 },
  { traits: t("ゴブリン", "goblin", { fleeBelow: 0.25 }), base: { maxHp: 14, atk: 6, def: 2, spd: 11 }, minFloor: 2 },
  { traits: t("毒グモ", "spider", { poison: 0.4, hide: 1 }), base: { maxHp: 12, atk: 5, def: 1, spd: 12 }, minFloor: 3 },
  { traits: t("スケルトン", "skeleton", { aggro: 8 }), base: { maxHp: 20, atk: 7, def: 4, spd: 9 }, minFloor: 4 },
  { traits: t("亡霊", "ghost", { hide: 3, stun: 0.2 }), base: { maxHp: 16, atk: 7, def: 2, spd: 12 }, minFloor: 5 },
  { traits: t("オーク", "orc", { aggro: 7 }), base: { maxHp: 30, atk: 9, def: 5, spd: 9 }, minFloor: 6 },
];
export const BOSS: MonsterDef = {
  traits: t("ミノタウロス", "boss", { role: "ボス", aggro: 99, hide: 2, stun: 0.25 }),
  base: { maxHp: 60, atk: 8, def: 4, spd: 11 },
  minFloor: FLOORS,
};
export function monsterLevel(floor: number, roll: number): number { return Math.max(1, floor * 2 - 1 + Math.floor(roll * 3) - 1); }
export function scaleStats(base: Stats, level: number): Stats {
  const k = 1 + (level - 1) * 0.18;
  return { maxHp: Math.round(base.maxHp * k), atk: Math.round(base.atk * k), def: Math.round(base.def * k), spd: base.spd };
}
export function xpFor(level: number, boss: boolean): number { return level * 3 + (boss ? 60 : 0); }

export const PRACTICE_SEED = 20261127;
