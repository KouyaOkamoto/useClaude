// アバターのデータ：パーツの ID と色の番号だけを持つ小さな JSON。画像は持たない。
//   {"v":1,"face":2,"skin":1,"hair":5,"hairColor":3,"eyes":4,"brows":1,"mouth":2,"acc":0,"accColor":0}
// プレイヤー色（ロビーで割り当てる色）はここに入れず、描くときに渡す。
//
// 受け取ったデータは必ず normalizeAvatar を通す。どんな値が来ても、表示できるアバターが返る。
import { ACCESSORIES, ACC_COLORS, BROWS, EYES, FACES, HAIRS, HAIR_COLORS, MOUTHS, SKIN_COLORS } from "./parts";

/** データの形の版。項目の意味を変えたら上げて、MIGRATIONS に古い版からの変換を書く */
export const AVATAR_VERSION = 1;

export interface AvatarData {
  v: typeof AVATAR_VERSION;
  face: number;
  skin: number;
  hair: number;
  hairColor: number;
  eyes: number;
  brows: number;
  mouth: number;
  acc: number;
  accColor: number;
}

export type AvatarField = Exclude<keyof AvatarData, "v">;

/** 項目ごとの選択肢の数・表示名・種類（編集画面と検証で使う） */
export const AVATAR_FIELDS: readonly { key: AvatarField; label: string; kind: "shape" | "color"; options: readonly { label?: string; hidden?: boolean }[] | readonly string[] }[] = [
  { key: "face", label: "輪郭", kind: "shape", options: FACES },
  { key: "skin", label: "肌の色", kind: "color", options: SKIN_COLORS },
  { key: "hair", label: "髪型", kind: "shape", options: HAIRS },
  { key: "hairColor", label: "髪の色", kind: "color", options: HAIR_COLORS },
  { key: "eyes", label: "目", kind: "shape", options: EYES },
  { key: "brows", label: "眉", kind: "shape", options: BROWS },
  { key: "mouth", label: "口", kind: "shape", options: MOUTHS },
  { key: "acc", label: "小物", kind: "shape", options: ACCESSORIES },
  { key: "accColor", label: "小物の色", kind: "color", options: ACC_COLORS },
];

export const DEFAULT_AVATAR: Readonly<AvatarData> = Object.freeze({ v: AVATAR_VERSION, face: 0, skin: 1, hair: 1, hairColor: 1, eyes: 0, brows: 1, mouth: 0, acc: 0, accColor: 0 });

export function optionCount(key: AvatarField): number {
  return AVATAR_FIELDS.find((x) => x.key === key)!.options.length;
}

/** 選べる（隠していない）ID の一覧 */
export function selectableIds(key: AvatarField): number[] {
  const opts = AVATAR_FIELDS.find((x) => x.key === key)!.options;
  return opts.map((o, i) => (typeof o === "object" && o.hidden ? -1 : i)).filter((i) => i >= 0);
}

/**
 * 古い版のデータを1つ新しい版に直す変換。キーは「変換前の版」。
 * 例：版 2 で項目 "nose" を足したなら  1: (d) => ({ ...d, nose: 0 })  を書く
 * （足しただけの項目は、変換を書かなくても既定値で埋まる）
 */
const MIGRATIONS: Record<number, (d: Record<string, unknown>) => Record<string, unknown>> = {};

/**
 * どんな入力からでも、正しいアバターを作る。
 * - オブジェクトでない・壊れた JSON → 既定のアバター
 * - 古い版 → MIGRATIONS で順に変換。版の書いていないものは版 1 とみなす
 * - 新しすぎる版（未来の親機のデータなど）→ 知っている項目だけ使う
 * - 欠けた項目・整数でない値・範囲外の ID → その項目だけ既定値
 * - 知らない項目 → 捨てる
 */
export function normalizeAvatar(input: unknown): AvatarData {
  let src: unknown = input;
  if (typeof src === "string") {
    try {
      src = JSON.parse(src);
    } catch {
      src = null;
    }
  }
  if (!src || typeof src !== "object" || Array.isArray(src)) return { ...DEFAULT_AVATAR };
  let d = { ...(src as Record<string, unknown>) };
  let v = Number.isInteger(d.v) && (d.v as number) >= 1 ? (d.v as number) : 1;
  while (v < AVATAR_VERSION) {
    const m = MIGRATIONS[v];
    if (m) d = m(d);
    v++;
  }
  const out = { ...DEFAULT_AVATAR } as AvatarData;
  for (const { key, options } of AVATAR_FIELDS) {
    const x = d[key];
    if (typeof x === "number" && Number.isInteger(x) && x >= 0 && x < options.length) out[key] = x;
  }
  return out;
}

/** でたらめなアバター（初めて参加した人・「ランダム」ボタン） */
export function randomAvatar(rand: () => number = Math.random): AvatarData {
  const pick = (key: AvatarField) => {
    const ids = selectableIds(key);
    return ids[Math.floor(rand() * ids.length)] ?? 0;
  };
  const a = { v: AVATAR_VERSION } as AvatarData;
  for (const { key } of AVATAR_FIELDS) a[key] = pick(key);
  // 小物はつけない人を多めに
  if (rand() < 0.45) a.acc = 0;
  return a;
}

export function avatarEquals(a: AvatarData | null | undefined, b: AvatarData | null | undefined): boolean {
  if (!a || !b) return a === b;
  return AVATAR_FIELDS.every(({ key }) => a[key] === b[key]);
}

/** キャッシュなどのキー（"1.0.1.1.1.0.1.0.0.0" のような文字列） */
export function avatarKey(a: AvatarData): string {
  return [a.v, ...AVATAR_FIELDS.map(({ key }) => a[key])].join(".");
}
