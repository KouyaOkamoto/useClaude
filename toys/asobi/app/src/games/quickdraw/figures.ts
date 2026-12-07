// 早撃ち勝負の人影（SVG の文字列）。画像は使わず、単純な図形だけで描く。
//
// ★ 人影（シルエット）は一般人と不審者で同じ形にする（形から正体が分からないように）。
//   持ち物・フード・マスクなどの見分けるための特徴は、正体が分かったとき（解禁）に初めて描く。
//   ポーズ（腕の位置）は正体と関係なくランダムに選ぶ。
import type { Identity } from "./round";

export const POSES = 3;

/** 肩と手の位置（viewBox 0 0 200 320） */
const ARMS: { l: [number, number]; r: [number, number] }[] = [
  { l: [52, 200], r: [148, 200] }, // 下ろす
  { l: [50, 196], r: [166, 62] }, // 右手を上げる
  { l: [18, 150], r: [182, 150] }, // 広げる
];
const SHOULDER_L: [number, number] = [72, 116];
const SHOULDER_R: [number, number] = [128, 116];

const arm = (s: [number, number], hnd: [number, number], color: string, w = 22) =>
  `<path d="M${s[0]} ${s[1]}L${hnd[0]} ${hnd[1]}" stroke="${color}" stroke-width="${w}" stroke-linecap="round"/>`;

/** 体の形（シルエットと共通） */
function body(pose: number, c: { skin: string; top: string; sleeve: string; legs: string; shoes: string }): string {
  const a = ARMS[pose % POSES];
  return [
    `<rect x="72" y="212" width="24" height="88" rx="10" fill="${c.legs}"/><rect x="104" y="212" width="24" height="88" rx="10" fill="${c.legs}"/>`,
    `<ellipse cx="82" cy="302" rx="18" ry="9" fill="${c.shoes}"/><ellipse cx="118" cy="302" rx="18" ry="9" fill="${c.shoes}"/>`,
    arm(SHOULDER_L, a.l, c.sleeve),
    arm(SHOULDER_R, a.r, c.sleeve),
    `<circle cx="${a.l[0]}" cy="${a.l[1]}" r="11" fill="${c.skin}"/><circle cx="${a.r[0]}" cy="${a.r[1]}" r="11" fill="${c.skin}"/>`,
    `<rect x="62" y="100" width="76" height="124" rx="28" fill="${c.top}"/>`,
    `<circle cx="100" cy="66" r="34" fill="${c.skin}"/>`,
  ].join("");
}

export function silhouetteSvg(pose: number): string {
  const k = "#141826";
  return wrap(body(pose, { skin: k, top: k, sleeve: k, legs: k, shoes: k }), "qd-silhouette");
}

/** 撃たれた後の顔（目を回す） */
const DIZZY_EYES = `<path d="M80 60l10 10M90 60l-10 10M110 60l10 10M120 60l-10 10" stroke="#222" stroke-width="4" stroke-linecap="round"/>`;

export function civilianSvg(pose: number, zapped = false): string {
  const a = ARMS[pose % POSES];
  const skin = "#f6cfae";
  const out = [
    body(pose, { skin, top: "#ffcf3f", sleeve: "#ffcf3f", legs: "#6f9be8", shoes: "#8a5a3b" }),
    // 襟と胸のマーク（明るい服）
    `<path d="M84 102L100 120L116 102Z" fill="#fff"/><circle cx="100" cy="160" r="12" fill="#ff8a3d"/><path d="M95 160h10M100 155v10" stroke="#fff" stroke-width="3" stroke-linecap="round"/>`,
    // 帽子（つばの広い明るい帽子）
    `<ellipse cx="100" cy="40" rx="46" ry="9" fill="#5fc28b"/><path d="M72 40C72 16 128 16 128 40Z" fill="#7ad6a2"/>`,
    // 顔：にっこり・ほっぺ
    zapped ? DIZZY_EYES : `<circle cx="86" cy="64" r="4.5" fill="#222"/><circle cx="114" cy="64" r="4.5" fill="#222"/>`,
    `<circle cx="78" cy="78" r="6" fill="#ff8a9a" opacity=".55"/><circle cx="122" cy="78" r="6" fill="#ff8a9a" opacity=".55"/>`,
    zapped ? `<ellipse cx="100" cy="86" rx="7" ry="8" fill="#8a3434"/>` : `<path d="M86 80Q100 96 114 80Z" fill="#8a3434"/>`,
    // 左手に買い物袋（ネギと花）
    `<path d="M${a.l[0] - 4} ${a.l[1] + 4}l-4 46h40l-4-46Z" fill="#f2f2f2" stroke="#9aa3ad" stroke-width="2"/><path d="M${a.l[0] + 6} ${a.l[1] + 2}l-6 -34" stroke="#3aa05a" stroke-width="6" stroke-linecap="round"/><circle cx="${a.l[0] + 14}" cy="${a.l[1] - 22}" r="7" fill="#ff6fa8"/><circle cx="${a.l[0] + 14}" cy="${a.l[1] - 22}" r="3" fill="#ffe25a"/>`,
  ];
  return wrap(out.join(""), "qd-civilian");
}

export function suspectSvg(pose: number, zapped = false): string {
  const a = ARMS[pose % POSES];
  const skin = "#e0b48c";
  const out = [
    body(pose, { skin, top: "#2b2733", sleeve: "#2b2733", legs: "#1d1b22", shoes: "#111" }),
    // フード（頭の周り）とフードのひも
    `<path d="M60 74C56 26 144 26 140 74L136 104H64Z" fill="#3a3445"/><circle cx="100" cy="68" r="28" fill="${skin}"/>`,
    `<path d="M90 104v26M110 104v26" stroke="#c9c2d6" stroke-width="3" stroke-linecap="round"/>`,
    // 目元のマスク（黒い帯）と、ずるそうな細目
    `<rect x="66" y="52" width="68" height="20" rx="10" fill="#111"/>`,
    zapped ? `<path d="M80 56l10 10M90 56l-10 10M110 56l10 10M120 56l-10 10" stroke="#fff" stroke-width="4" stroke-linecap="round"/>` : `<path d="M78 63q8-5 16 1q-8 4-16-1ZM106 64q8-6 16-1q-8 5-16 1Z" fill="#fff"/><circle cx="91" cy="63" r="2.6" fill="#111"/><circle cx="119" cy="62.5" r="2.6" fill="#111"/><path d="M74 46l20 6M126 46l-20 6" stroke="#2b1d16" stroke-width="5" stroke-linecap="round"/>`,
    // 口：にやり（撃たれたら波線）
    zapped ? `<path d="M86 86q4-5 8 0t8 0t8 0" stroke="#5a2a2a" stroke-width="3.5" fill="none" stroke-linecap="round"/>` : `<path d="M86 84Q102 92 116 80" stroke="#5a2a2a" stroke-width="4" fill="none" stroke-linecap="round"/>`,
    // ひげの剃り残し
    `<path d="M80 88q20 14 40 0" stroke="#8a6a55" stroke-width="2" fill="none" stroke-dasharray="2 4"/>`,
    // 左手に盗んだ袋（¥ マーク）
    `<path d="M${a.l[0] - 22} ${a.l[1] + 40}C${a.l[0] - 26} ${a.l[1] + 8} ${a.l[0] + 26} ${a.l[1] + 8} ${a.l[0] + 22} ${a.l[1] + 40}Q${a.l[0]} ${a.l[1] + 52} ${a.l[0] - 22} ${a.l[1] + 40}Z" fill="#c9a24a"/><path d="M${a.l[0] - 8} ${a.l[1] + 6}h16" stroke="#8a6a2a" stroke-width="5" stroke-linecap="round"/><text x="${a.l[0]}" y="${a.l[1] + 38}" font-size="22" font-weight="900" text-anchor="middle" fill="#6b4f16" font-family="system-ui,sans-serif">¥</text>`,
  ];
  return wrap(out.join(""), "qd-suspect");
}

export function figureSvg(kind: Identity | "silhouette", pose: number, zapped = false): string {
  return kind === "silhouette" ? silhouetteSvg(pose) : kind === "civilian" ? civilianSvg(pose, zapped) : suspectSvg(pose, zapped);
}

/** パルスガンの電撃（人影に重ねる。CSS でちらつかせる） */
export function zapSvg(): string {
  const bolt = (d: string) => `<path d="${d}" fill="none" stroke="#fff36b" stroke-width="7" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="#7fe8ff" stroke-width="3" stroke-linejoin="round"/>`;
  return `<svg class="qd-zap" viewBox="0 0 200 320" aria-hidden="true">${[
    bolt("M20 40L60 80L40 96L86 140"),
    bolt("M186 54L146 92L170 108L120 150"),
    bolt("M10 210L56 196L44 230L96 214"),
    bolt("M192 220L150 206L160 244L108 226"),
    bolt("M100 0L88 24L112 30L96 50"),
  ].join("")}</svg>`;
}

/** 倒れた後の目を回す星 */
export function starsSvg(): string {
  const star = (x: number, y: number) => `<path d="M${x} ${y - 9}L${x + 3} ${y - 3}L${x + 9} ${y - 2}L${x + 4} ${y + 2}L${x + 6} ${y + 9}L${x} ${y + 5}L${x - 6} ${y + 9}L${x - 4} ${y + 2}L${x - 9} ${y - 2}L${x - 3} ${y - 3}Z" fill="#ffd84a"/>`;
  return `<svg class="qd-stars" viewBox="0 0 120 40" aria-hidden="true">${star(20, 20)}${star(60, 14)}${star(100, 20)}</svg>`;
}

function wrap(inner: string, cls: string): string {
  return `<svg class="qd-figure-svg ${cls}" viewBox="0 0 200 320" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${inner}</svg>`;
}
