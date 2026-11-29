// シミュレーション層の型。Phaser にも DOM にも依存しない。
// イベントログ（DiveEvent）はシミュレーション層と描画層の契約。

export type Dir = "N" | "E" | "S" | "W";
export interface Pos { x: number; y: number }

export type TileKind = "wall" | "floor" | "corridor";

export interface Room { id: number; x: number; y: number; w: number; h: number }

export interface FloorMap {
  width: number;
  height: number;
  tiles: TileKind[]; // index = y * width + x
  roomAt: number[]; // 部屋の id。通路と壁は -1
  rooms: Room[];
  edges: [number, number][]; // 通路でつながった部屋の組
  exit: Pos; // 帰還地点（その階に降り立った場所）
  stairs: Pos; // 次の階層への階段（最終階は null 扱いでボス部屋）
  hasStairs: boolean;
}

export type StatusKind = "poison" | "stun";
export interface Status { kind: StatusKind; turns: number }

export interface Stats { maxHp: number; atk: number; def: number; spd: number }

export type Faction = "hero" | "monster";
export type Role = "一般" | "ボス";

export interface MonsterTraits {
  race: string; // 種族名（"スライム" など）
  role: Role;
  hide: number; // 隠蔽。精度判定のレベル差に加算
  aggro: number; // この距離以内で見えたら追う
  fleeBelow: number; // HP 割合がこれを下回ると逃げる
  poison: number; // 攻撃時に毒を与える確率
  stun: number; // 攻撃時にスタンさせる確率
  sprite: string;
}

export interface Unit {
  id: number;
  faction: Faction;
  name: string;
  level: number;
  pos: Pos;
  hp: number;
  stats: Stats;
  statuses: Status[];
  nextAt: number; // タイムライン上の次の手番の時刻
  traits?: MonsterTraits;
  alive: boolean;
  lure?: { target: Pos; turns: number };
  hunter?: boolean; // 徘徊モンスター：探索者の居場所を知っていて、経路をたどって追ってくる
}

export type ItemKind = "gold" | "potion" | "antidote" | "firebomb" | "chest";
export interface ItemDef { kind: ItemKind; name: string; consumable: boolean }
export interface GroundItem { id: number; kind: ItemKind; pos: Pos; amount: number }
export interface InvItem { id: number; kind: ItemKind }

export type EquipId = "monocle" | "boots" | "cursedSword" | "gloves" | "pouch" | "whistle" | "ring" | "tome";

// スクリプトが返す行動。act.* と equip.*.xxx() が作る。
export type Action =
  | { type: "wait" }
  | { type: "move"; dir: Dir }
  | { type: "moveToward"; to: Pos | { id: number } }
  | { type: "moveTo"; to: Pos }
  | { type: "attack"; target: { id: number } }
  | { type: "retreat" }
  | { type: "descend" }
  | { type: "pickUp" }
  | { type: "useItem"; item: { id: number }; target?: { id: number } }
  | { type: "disarm"; tile: Pos }
  | { type: "throw"; target: { id: number } }
  | { type: "lure"; dir: Dir }
  | { type: "blink"; tile: Pos };

export interface FloorReport {
  floor: number;
  turns: number; // その階で探索者が使った手番
  exploredAtLeave: number; // 0..1
  damageTaken: number;
  wastedMoves: number; // 既に踏んだマスへの移動と、失敗した移動
  fullyExplored: boolean;
}

export type DiveOutcome = "cleared" | "retreated" | "dead" | "timeout" | "practiceDone";

export interface DiveResult {
  outcome: DiveOutcome;
  floorsReached: number;
  gold: number; // 精算前の取得額
  bonusRate: number; // 100% 探索ボーナスによる倍率
  xp: number;
  kills: number;
  foundEquip: EquipId[];
  floors: FloorReport[];
  leftoverItems: ItemKind[];
}

// ---- イベントログ（描画層への契約） ----
export interface UnitSnapshot { id: number; faction: Faction; name: string; sprite: string; pos: Pos; hp: number; maxHp: number; level: number }

export type DiveEvent =
  | { t: "floor"; floor: number; map: FloorMap; units: UnitSnapshot[]; items: GroundItem[] }
  | { t: "turn"; id: number; time: number }
  | { t: "see"; tiles: number[] } // 新たに見えたマスの index
  | { t: "view"; tiles: number[] } // 今見えているマス（探索者の位置が変わったときだけ）
  | { t: "move"; id: number; from: Pos; to: Pos }
  | { t: "blink"; id: number; from: Pos; to: Pos }
  | { t: "bump"; id: number; dir: Dir }
  | { t: "attack"; id: number; target: number; dmg: number; hp: number }
  | { t: "throw"; id: number; target: number; dmg: number; hp: number }
  | { t: "die"; id: number }
  | { t: "spawn"; unit: UnitSnapshot }
  | { t: "item"; item: GroundItem } // 床に出現（隠し宝箱など）
  | { t: "pickup"; id: number; item: number; kind: ItemKind; amount: number }
  | { t: "use"; id: number; kind: ItemKind; target?: number; amount: number }
  | { t: "status"; id: number; kind: StatusKind; on: boolean }
  | { t: "dot"; id: number; dmg: number; hp: number }
  | { t: "trap"; id: number; pos: Pos; dmg: number; hp: number; found: boolean }
  | { t: "traps"; tiles: Pos[] }
  | { t: "disarm"; pos: Pos }
  | { t: "lure"; id: number; target: Pos }
  | { t: "cast"; id: number; left: number }
  | { t: "interrupt"; id: number }
  | { t: "bonus"; floor: number }
  | { t: "log"; text: string }
  | { t: "error"; text: string }
  | { t: "end"; result: DiveResult };
