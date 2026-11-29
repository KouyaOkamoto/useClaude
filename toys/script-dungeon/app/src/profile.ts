// プレイヤーの進行状況（レベル・装備・転生・スクリプト）と精算。localStorage に保存する。
import * as D from "./sim/data";
import type { Loadout } from "./sim/dive";
import type { DiveResult, EquipId, ItemKind } from "./sim/types";
import { SAMPLE_SCRIPT } from "./samples";

export interface Rebirth { count: number; points: number; appraise: number; memory: number; early: string[]; hp: number; atk: number; spd: number }
export interface Profile {
  version: 1;
  level: number;
  xp: number;
  gold: number;
  dives: number;
  everCleared: boolean;
  bestFloor: number;
  owned: EquipId[];
  equipped: EquipId[];
  stash: ItemKind[]; // 次の潜行に持ち込む消耗品
  rebirth: Rebirth;
  script: string;
  practiceBest: number | null;
}

export function newProfile(): Profile {
  return {
    version: 1, level: 1, xp: 0, gold: 50, dives: 0, everCleared: false, bestFloor: 0,
    owned: [...D.STARTING_EQUIPS], equipped: ["boots"], stash: ["potion"],
    rebirth: { count: 0, points: 0, appraise: 0, memory: 0, early: [], hp: 0, atk: 0, spd: 0 },
    script: SAMPLE_SCRIPT, practiceBest: null,
  };
}

const KEY = "script-dungeon/profile";
export function loadProfile(): Profile {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) { const p = JSON.parse(raw) as Profile; if (p.version === 1) return { ...newProfile(), ...p }; }
  } catch { /* 読めなければ新規 */ }
  return newProfile();
}
export function saveProfile(p: Profile) {
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* 保存できない環境 */ }
}

export function loadoutOf(p: Profile): Loadout {
  const r = p.rebirth;
  return {
    level: p.level, statBonus: { hp: r.hp, atk: r.atk, spd: r.spd }, appraise: r.appraise, memoryBonus: r.memory * D.MEMORY_PER_POINT,
    early: [...r.early], equips: p.equipped.slice(0, D.EQUIP_SLOTS), inventory: [...p.stash], owned: [...p.owned],
  };
}

export interface Settlement {
  outcome: DiveResult["outcome"];
  gold: number;
  xp: number;
  levelBefore: number;
  levelAfter: number;
  newEquip: EquipId[];
  lostEquip: EquipId[];
}

// 精算：報酬・経験値を反映する。全滅ならその潜行の金貨は半減、拾った装備と消耗品は失う。
export function settle(p: Profile, r: DiveResult): Settlement {
  const dead = r.outcome === "dead" || r.outcome === "timeout";
  const gold = dead ? Math.floor(r.gold * D.DEATH_GOLD_RATE) : Math.round(r.gold * r.bonusRate);
  const before = p.level;
  p.gold += gold;
  p.xp += r.xp;
  while (p.xp >= D.xpToNext(p.level)) { p.xp -= D.xpToNext(p.level); p.level++; }
  p.dives++;
  p.bestFloor = Math.max(p.bestFloor, r.floorsReached);
  if (r.outcome === "cleared") p.everCleared = true;
  const newEquip = dead ? [] : r.foundEquip.filter((e) => !p.owned.includes(e));
  p.owned.push(...newEquip);
  p.stash = dead ? [] : r.leftoverItems.filter((k) => D.ITEMS[k].consumable);
  if (r.outcome === "practiceDone") {
    const turns = r.floors[0]?.turns ?? 0;
    if (p.practiceBest === null || turns < p.practiceBest) p.practiceBest = turns;
  }
  return { outcome: r.outcome, gold, xp: r.xp, levelBefore: before, levelAfter: p.level, newEquip, lostEquip: dead ? r.foundEquip : [] };
}

export function canRebirth(p: Profile) { return p.level >= D.REBIRTH_MIN_LEVEL; }
export function rebirth(p: Profile): number {
  if (!canRebirth(p)) return 0;
  const pts = D.rebirthPointsFor(p.level, p.everCleared);
  p.rebirth.points += pts;
  p.rebirth.count++;
  p.level = 1;
  p.xp = 0;
  return pts;
}

export type SpendKind = "appraise" | "memory" | "early" | "hp" | "atk" | "spd";
export function canSpend(p: Profile, k: SpendKind, group?: string): boolean {
  const r = p.rebirth;
  if (r.points <= 0) return false;
  if (k === "appraise") return r.appraise < D.APPRAISE_MAX;
  if (k === "early") return !!group && !r.early.includes(group) && D.API_GROUPS.some((g) => g.id === group && g.level > 1);
  return true;
}
export function spend(p: Profile, k: SpendKind, group?: string): boolean {
  if (!canSpend(p, k, group)) return false;
  const r = p.rebirth;
  r.points--;
  if (k === "early") r.early.push(group!);
  else r[k]++;
  return true;
}

export function buy(p: Profile, k: ItemKind): boolean {
  const price = D.ITEMS[k].price;
  if (!D.ITEMS[k].consumable || p.gold < price || p.stash.length >= D.INVENTORY_MAX) return false;
  p.gold -= price;
  p.stash.push(k);
  return true;
}
