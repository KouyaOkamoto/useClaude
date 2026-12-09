// アバターのパーツと色パレット。すべてこのリポジトリ用に作った、単純な図形の組み合わせ。
//
// ★ パーツを足すときは、各配列の「末尾に」追記する（配列の位置がそのまま保存データの ID になる）。
//   途中に挟んだり並べ替えたり消したりすると、保存済みのアバターの見た目が変わってしまう。
//   使わなくなったパーツは hidden: true にして、選択肢から隠すだけにする。
//
// 座標は viewBox 0 0 100 100。頭の中心はおよそ (50, 46)、目は y=48（x=40 と 60）、眉は y=39、口は y=62。

export type Expression = "normal" | "joy" | "sad" | "surprised";
export const EXPRESSIONS: readonly Expression[] = ["normal", "joy", "sad", "surprised"];
export const EXPRESSION_LABELS: Record<Expression, string> = { normal: "ふつう", joy: "よろこび", sad: "かなしみ", surprised: "おどろき" };

/** 描くときに渡される色などの情報 */
export interface DrawCtx {
  skin: string;
  skinShade: string;
  hair: string;
  hairShade: string;
  acc: string;
  accShade: string;
  /** 線（目・口など） */
  ink: string;
  expr: Expression;
}

interface Part {
  label: string;
  /** 選択肢に出さない（古いデータの表示のためだけに残す） */
  hidden?: boolean;
}

export interface FacePart extends Part {
  /** 輪郭（skin で塗る） */
  shape: string;
  /** 耳の中心の x（左。右は 100 - earX） */
  earX: number;
}
export interface HairPart extends Part {
  /** 顔より後ろ（長い髪・おだんごなど） */
  back?: (c: DrawCtx) => string;
  /** 顔より前（前髪） */
  front?: (c: DrawCtx) => string;
}
export interface EyePart extends Part {
  /** 片目を描く。side は左目 -1・右目 +1（外側の向き） */
  draw: (cx: number, cy: number, side: -1 | 1, c: DrawCtx) => string;
}
export interface BrowPart extends Part {
  draw: (cx: number, cy: number, side: -1 | 1, c: DrawCtx) => string;
}
export interface MouthPart extends Part {
  /** ふつうの表情の口（ほかの表情では共通の口に置き換わる） */
  draw: (c: DrawCtx) => string;
}
export interface AccPart extends Part {
  /** いちばん手前に描く */
  draw?: (c: DrawCtx) => string;
  /** 顔に貼る小物（メガネなど）。3D では顔の絵に含め、ほかの小物は立体で作る */
  onFace?: boolean;
}

// ---------------------------------------------------------------- 色

export const SKIN_COLORS: readonly string[] = ["#fde4d0", "#f7d0ae", "#ebb68c", "#d49b6b", "#b07a4f", "#8a5a3b", "#664029", "#f2d7c9"];
export const HAIR_COLORS: readonly string[] = ["#2b2220", "#4b3122", "#7a4b2a", "#b37c46", "#e3c46f", "#c9562e", "#8f8f8f", "#eeeeee", "#3f6fd8", "#e070a8"];
export const ACC_COLORS: readonly string[] = ["#e5484d", "#3e8ef7", "#30a46c", "#f5a524", "#8e4ec6", "#2b2b2b", "#f4f4f4", "#e93d82"];

// ---------------------------------------------------------------- 小道具

const f = (n: number) => String(Math.round(n * 10) / 10);
const stroke = (color: string, w: number) => `fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`;
const pathS = (d: string, color: string, w: number) => `<path d="${d}" ${stroke(color, w)}/>`;
const pathF = (d: string, fill: string, extra = "") => `<path d="${d}" fill="${fill}"${extra ? " " + extra : ""}/>`;
const circle = (cx: number, cy: number, r: number, fill: string, extra = "") => `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${fill}"${extra ? " " + extra : ""}/>`;
const ellipse = (cx: number, cy: number, rx: number, ry: number, fill: string, extra = "") => `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}" fill="${fill}"${extra ? " " + extra : ""}/>`;

// ---------------------------------------------------------------- 輪郭

export const FACES: readonly FacePart[] = [
  { label: "まる", shape: `<ellipse cx="50" cy="47" rx="25" ry="27"/>`, earX: 25.5 },
  { label: "たまご", shape: `<path d="M50 20C66 20 75 32 75 46C75 62 64 75 50 75C36 75 25 62 25 46C25 32 34 20 50 20Z"/>`, earX: 25.5 },
  { label: "しかく", shape: `<rect x="25" y="20" width="50" height="54" rx="15"/>`, earX: 25.5 },
  { label: "ほそなが", shape: `<ellipse cx="50" cy="47" rx="22" ry="29"/>`, earX: 28.5 },
  { label: "ふっくら", shape: `<ellipse cx="50" cy="48" rx="28" ry="26"/>`, earX: 22.5 },
  { label: "とがりあご", shape: `<path d="M50 20C67 20 75 31 75 45C75 58 62 76 50 76C38 76 25 58 25 45C25 31 33 20 50 20Z"/>`, earX: 25.5 },
  { label: "えら", shape: `<path d="M27 31Q27 20 50 20Q73 20 73 31L75 57Q73 74 50 75Q27 74 25 57Z"/>`, earX: 25.5 },
  { label: "しもぶくれ", shape: `<path d="M50 21C62 21 70 30 72 42C76 56 70 74 50 74C30 74 24 56 28 42C30 30 38 21 50 21Z"/>`, earX: 26.5 },
];

// ---------------------------------------------------------------- 髪型

export const HAIRS: readonly HairPart[] = [
  { label: "なし" },
  {
    label: "みじかい",
    front: (c) => pathF("M24 46C22 26 34 16 50 16C66 16 78 26 76 46C72 36 66 30 58 29C52 34 40 35 30 34C27 38 26 42 24 46Z", c.hair),
  },
  {
    label: "ぼうず",
    front: (c) => pathF("M26 38C27 25 37 19 50 19C63 19 73 25 74 38C66 31 58 28 50 28C42 28 34 31 26 38Z", c.hair, `opacity="0.85"`),
  },
  {
    label: "ボブ",
    back: (c) => pathF("M19 66C14 34 29 14 50 14C71 14 86 34 81 66Z", c.hairShade),
    front: (c) => pathF("M25 46C24 26 36 17 50 17C64 17 76 26 75 46C70 37 64 32 56 31L50 37L44 31C36 32 30 37 25 46Z", c.hair),
  },
  {
    label: "ロング",
    back: (c) => pathF("M20 84C11 40 26 14 50 14C74 14 89 40 80 84Z", c.hairShade),
    front: (c) => pathF("M25 50C23 27 36 16 52 17C66 18 77 28 75 48C70 35 60 28 46 30C38 32 30 39 25 50Z", c.hair),
  },
  {
    label: "ツンツン",
    front: (c) => pathF("M24 42L21 25L32 29L33 14L42 23L50 9L58 23L67 14L68 29L79 25L76 42C70 34 60 31 50 31C40 31 30 34 24 42Z", c.hair),
  },
  {
    label: "おだんご",
    back: (c) => circle(50, 13, 10, c.hairShade),
    front: (c) => pathF("M25 42C24 25 36 18 50 18C64 18 76 25 75 42C68 32 58 29 50 29C42 29 32 32 25 42Z", c.hair),
  },
  {
    label: "ふたつむすび",
    back: (c) => ellipse(17, 54, 8, 16, c.hairShade) + ellipse(83, 54, 8, 16, c.hairShade),
    front: (c) => pathF("M25 45C24 26 36 17 50 17C64 17 76 26 75 45C71 36 63 31 50 31C37 31 29 36 25 45Z", c.hair) + circle(24, 38, 3.2, c.hairShade) + circle(76, 38, 3.2, c.hairShade),
  },
  {
    label: "もじゃもじゃ",
    back: (c) => circle(22, 48, 8, c.hairShade) + circle(78, 48, 8, c.hairShade),
    front: (c) => [[28, 33, 10], [37, 21, 11], [50, 16, 12], [63, 21, 11], [72, 33, 10]].map(([x, y, r]) => circle(x, y, r, c.hair)).join(""),
  },
  {
    label: "よこわけ",
    front: (c) => pathF("M24 47C22 24 40 14 56 17C70 19 78 30 76 45C74 37 70 32 65 30C55 35 38 33 28 39C26 41 25 44 24 47Z", c.hair) + pathS("M56 18C52 22 46 26 40 28", c.hairShade, 1.4),
  },
];

// ---------------------------------------------------------------- 目

export const EYES: readonly EyePart[] = [
  { label: "てん", draw: (x, y, _s, c) => circle(x, y, 3.2, c.ink) },
  { label: "まる", draw: (x, y, _s, c) => circle(x, y, 4.6, c.ink) + circle(x + 1.4, y - 1.5, 1.5, "#fff") },
  { label: "たれめ", draw: (x, y, s, c) => ellipse(x, y + 0.5, 3.2, 3.8, c.ink) + pathS(`M${f(x + s * 1.5)} ${f(y - 4.5)}L${f(x + s * 5.5)} ${f(y - 1.5)}`, c.ink, 1.6) },
  { label: "つりめ", draw: (x, y, s, c) => pathF(`M${f(x - s * 4.5)} ${f(y + 1.5)}Q${f(x)} ${f(y - 4)} ${f(x + s * 5)} ${f(y - 2.5)}Q${f(x + s * 1)} ${f(y + 3.5)} ${f(x - s * 4.5)} ${f(y + 1.5)}Z`, c.ink) },
  { label: "ほそめ", draw: (x, y, _s, c) => pathS(`M${f(x - 4.5)} ${f(y)}Q${f(x)} ${f(y - 2.5)} ${f(x + 4.5)} ${f(y)}`, c.ink, 2.2) },
  { label: "しろめ", draw: (x, y, _s, c) => ellipse(x, y, 5, 4.2, "#fff", `stroke="${c.ink}" stroke-width="1.2"`) + circle(x, y + 0.3, 2.5, c.ink) },
  { label: "まつげ", draw: (x, y, s, c) => circle(x, y, 3.4, c.ink) + pathS(`M${f(x + s * 2.6)} ${f(y - 2.6)}L${f(x + s * 5.4)} ${f(y - 4.6)}M${f(x + s * 3.4)} ${f(y - 0.8)}L${f(x + s * 6.4)} ${f(y - 1.8)}`, c.ink, 1.3) },
  { label: "きらきら", draw: (x, y, _s, c) => ellipse(x, y, 4.2, 5.2, c.ink) + circle(x + 1.4, y - 1.8, 1.7, "#fff") + circle(x - 1.5, y + 2, 0.9, "#fff") },
];

// ---------------------------------------------------------------- 眉（色は髪の濃い色）

export const BROWS: readonly BrowPart[] = [
  { label: "なし", draw: () => "" },
  { label: "まっすぐ", draw: (x, y, _s, c) => pathS(`M${f(x - 5)} ${f(y)}L${f(x + 5)} ${f(y)}`, c.hairShade, 2.2) },
  { label: "アーチ", draw: (x, y, _s, c) => pathS(`M${f(x - 5)} ${f(y + 1)}Q${f(x)} ${f(y - 3)} ${f(x + 5)} ${f(y + 1)}`, c.hairShade, 2) },
  { label: "ふとい", draw: (x, y, _s, c) => pathS(`M${f(x - 4.5)} ${f(y)}L${f(x + 4.5)} ${f(y)}`, c.hairShade, 4) },
  { label: "ほそい", draw: (x, y, _s, c) => pathS(`M${f(x - 5)} ${f(y + 0.5)}Q${f(x)} ${f(y - 2)} ${f(x + 5)} ${f(y + 0.5)}`, c.hairShade, 1.2) },
  { label: "みじかい", draw: (x, y, _s, c) => pathS(`M${f(x - 2.2)} ${f(y)}L${f(x + 2.2)} ${f(y)}`, c.hairShade, 3) },
  { label: "こまり", draw: (x, y, s, c) => pathS(`M${f(x - s * 5)} ${f(y - 1.8)}L${f(x + s * 5)} ${f(y + 1.5)}`, c.hairShade, 2) },
];

// ---------------------------------------------------------------- 口

const MOUTH_RED = "#8a3434";
export const MOUTHS: readonly MouthPart[] = [
  { label: "にっこり", draw: (c) => pathS("M44 61Q50 66 56 61", c.ink, 2.2) },
  { label: "ちいさい", draw: (c) => pathS("M47.5 62Q50 63.8 52.5 62", c.ink, 2) },
  { label: "おおわらい", draw: (c) => pathF("M43 60Q50 70 57 60Z", MOUTH_RED, `stroke="${c.ink}" stroke-width="1.6" stroke-linejoin="round"`) },
  { label: "まっすぐ", draw: (c) => pathS("M45 62L55 62", c.ink, 2) },
  { label: "おちょぼ", draw: () => ellipse(50, 62, 2, 2.4, MOUTH_RED) },
  { label: "にやり", draw: (c) => pathS("M44 62Q51 64.5 56 59", c.ink, 2.2) },
  { label: "へのじ", draw: (c) => pathS("M44 64Q50 59 56 64", c.ink, 2.2) },
  { label: "べー", draw: (c) => pathF("M47 62.5Q50 69 53 62.5Z", "#e4707a") + pathS("M44 61Q50 65 56 61", c.ink, 2.2) },
];

// ---------------------------------------------------------------- 小物

const lens = (x: number, kind: "round" | "square" | "sun", c: DrawCtx) => {
  const fill = kind === "sun" ? "#2a2a2e" : "rgba(255,255,255,0.18)";
  const sw = `stroke="${c.acc}" stroke-width="${kind === "sun" ? 1.6 : 1.8}"`;
  return kind === "round" ? circle(x, 48, 6.5, fill, sw) : `<rect x="${f(x - 7)}" y="${kind === "sun" ? 43 : 42.5}" width="14" height="${kind === "sun" ? 10 : 11}" rx="${kind === "sun" ? 4 : 2.5}" fill="${fill}" ${sw}/>`;
};
const glasses = (kind: "round" | "square" | "sun") => (c: DrawCtx) =>
  lens(40, kind, c) + lens(60, kind, c) + pathS("M46.5 47Q50 45 53.5 47", c.acc, 1.6) + pathS(`M${kind === "round" ? 33.5 : 33} 47L26 45M${kind === "round" ? 66.5 : 67} 47L74 45`, c.acc, 1.6);

export const ACCESSORIES: readonly AccPart[] = [
  { label: "なし" },
  { label: "まるメガネ", draw: glasses("round"), onFace: true },
  { label: "しかくメガネ", draw: glasses("square"), onFace: true },
  { label: "サングラス", draw: glasses("sun"), onFace: true },
  { label: "キャップ", draw: (c) => pathF("M23 36C23 18 37 11 50 11C63 11 77 18 77 36Z", c.acc) + ellipse(50, 36, 31, 4.6, c.accShade) + circle(50, 11.5, 2.2, c.accShade) },
  { label: "ニット帽", draw: (c) => pathF("M23 38C23 16 36 10 50 10C64 10 77 16 77 38Z", c.acc) + `<rect x="21" y="31" width="58" height="9" rx="4.5" fill="${c.accShade}"/>` + circle(50, 9, 5, c.accShade) },
  { label: "リボン", draw: (c) => pathF("M66 22L56 15L57 29Z", c.acc) + pathF("M66 22L76 15L75 29Z", c.acc) + circle(66, 22, 3.2, c.accShade) },
  { label: "ヘアバンド", draw: (c) => pathF("M24 35C34 25 66 25 76 35L76 40C66 30 34 30 24 40Z", c.acc) },
  { label: "はな", draw: (c) => [0, 72, 144, 216, 288].map((a) => circle(30 + 5 * Math.cos((a - 90) * Math.PI / 180), 25 + 5 * Math.sin((a - 90) * Math.PI / 180), 3.8, c.acc)).join("") + circle(30, 25, 2.8, "#ffd84a") },
  { label: "ヘッドホン", draw: (c) => pathS("M22 50C20 22 34 8 50 8C66 8 80 22 78 50", c.accShade, 3.4) + `<rect x="16" y="42" width="9" height="16" rx="4" fill="${c.acc}"/><rect x="75" y="42" width="9" height="16" rx="4" fill="${c.acc}"/>` },
];
