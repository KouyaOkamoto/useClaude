// アバターの SVG レンダラ（親機とコントローラで共通）。
//
//   renderAvatar(data, { size: 48, expression: "joy", color: player.color })  → <svg> 要素
//   avatarSvg(...)    → SVG の文字列（innerHTML や画像化に）
//   avatarImage(...)  → <img>（canvas の drawImage 用。読み込み済みかは img.complete で分かる）
//
// プレイヤー色は服と背景・枠に使う（データには含めない）。描き方を変えても、データの形はそのまま使える。
import { ACCESSORIES, ACC_COLORS, BROWS, EYES, FACES, HAIRS, HAIR_COLORS, MOUTHS, SKIN_COLORS, type DrawCtx, type Expression } from "./parts";
import { avatarKey, normalizeAvatar, type AvatarData } from "./schema";

export interface AvatarRenderOptions {
  /** 表示の大きさ（px）。既定 64 */
  size?: number;
  expression?: Expression;
  /** プレイヤー色。省くと灰色 */
  color?: string;
  /** 丸い背景と枠（既定）か、なし（透明な背景に顔と肩だけ） */
  frame?: "circle" | "none";
  /** 読み上げ用の名前 */
  title?: string;
  /**
   * "face" は顔の中身だけ（目・眉・口・ほお・涙・メガネ）を透明な背景に描く。3D の頭に貼る絵に使う。
   * 座標は同じ（viewBox 0 0 100 100、頭の中心はおよそ (50, 47)）
   */
  layer?: "full" | "face";
}

const NEUTRAL = "#9aa3ad";
const INK = "#2b2220";
const MOUTH_RED = "#8a3434";

export function avatarSvg(input: AvatarData, opts: AvatarRenderOptions = {}): string {
  const a = normalizeAvatar(input);
  const size = opts.size ?? 64;
  const expr = opts.expression ?? "normal";
  const color = opts.color && /^#[0-9a-fA-F]{6}$/.test(opts.color) ? opts.color : NEUTRAL;
  const faceOnly = opts.layer === "face";
  const frame = faceOnly ? "none" : (opts.frame ?? "circle");
  const skin = SKIN_COLORS[a.skin];
  const hair = HAIR_COLORS[a.hairColor];
  const acc = ACC_COLORS[a.accColor];
  const c: DrawCtx = { skin, skinShade: mix(skin, "#000000", 0.16), hair, hairShade: mix(hair, "#000000", 0.28), acc, accShade: mix(acc, "#000000", 0.25), ink: INK, expr };
  const face = FACES[a.face];
  const hairPart = HAIRS[a.hair];
  const out: string[] = [];

  // 背景と服（プレイヤー色）
  if (faceOnly) {
    // 顔の中身だけ
  } else if (frame === "circle") {
    out.push(`<circle cx="50" cy="50" r="50" fill="${mix(color, "#ffffff", 0.78)}"/>`);
  }
  if (!faceOnly) out.push(hairPart.back?.(c) ?? "");
  if (!faceOnly) out.push(`<rect x="43" y="66" width="14" height="16" fill="${c.skinShade}"/>`);
  if (!faceOnly) out.push(
    frame === "circle"
      ? `<path d="M15.3 86C20 80 32 78 50 78C68 78 80 80 84.7 86A50 50 0 0 1 15.3 86Z" fill="${color}"/>`
      : `<path d="M14 100C14 84 30 79 50 79C70 79 86 84 86 100Z" fill="${color}"/>`,
  );
  if (!faceOnly) out.push(`<path d="M43 78.6L50 86L57 78.6Z" fill="${mix(color, "#ffffff", 0.55)}"/>`);

  // 頭
  const faceStroke = `stroke="${c.skinShade}" stroke-width="1.2"`;
  if (!faceOnly) {
    out.push(`<circle cx="${face.earX}" cy="50" r="5" fill="${skin}" ${faceStroke}/><circle cx="${100 - face.earX}" cy="50" r="5" fill="${skin}" ${faceStroke}/>`);
    out.push(`<g fill="${skin}" ${faceStroke}>${face.shape}</g>`);
  }
  if (expr === "joy") out.push(`<circle cx="35" cy="57" r="4" fill="#ff7a8a" opacity="0.45"/><circle cx="65" cy="57" r="4" fill="#ff7a8a" opacity="0.45"/>`);

  // 目・眉・口（表情で変える）
  for (const side of [-1, 1] as const) {
    const x = 50 + side * 10;
    out.push(drawEye(a.eyes, x, 48, side, c));
    out.push(drawBrow(a.brows, x, 39, side, c));
  }
  out.push(drawMouth(a.mouth, c));
  if (expr === "sad") out.push(`<path d="M61.5 53Q59 57.5 61.5 59Q64 57.5 61.5 53Z" fill="#6cc3ff"/>`);

  // 前髪・小物
  if (!faceOnly) out.push(hairPart.front?.(c) ?? "");
  if (!faceOnly || ACCESSORIES[a.acc].onFace) out.push(ACCESSORIES[a.acc].draw?.(c) ?? "");

  if (frame === "circle") out.push(`<circle cx="50" cy="50" r="48" fill="none" stroke="${color}" stroke-width="4"/>`);

  const title = opts.title ? `<title>${escapeXml(opts.title)}</title>` : "";
  const label = opts.title ? ` role="img" aria-label="${escapeXml(opts.title)}"` : ` aria-hidden="true"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${size}" height="${size}" class="avatar" data-avatar="${avatarKey(a)}" data-expression="${expr}"${label}>${title}${out.join("")}</svg>`;
}

function drawEye(id: number, x: number, y: number, side: -1 | 1, c: DrawCtx): string {
  if (c.expr === "joy") return `<path d="M${x - 4.5} ${y + 1.5}Q${x} ${y - 4} ${x + 4.5} ${y + 1.5}" fill="none" stroke="${c.ink}" stroke-width="2.3" stroke-linecap="round"/>`;
  const svg = EYES[id].draw(x, y, side, c);
  if (c.expr === "surprised") return `<g transform="translate(${x} ${y - 0.5}) scale(1.3) translate(${-x} ${-y})">${svg}</g>`;
  return svg;
}

function drawBrow(id: number, x: number, y: number, side: -1 | 1, c: DrawCtx): string {
  const svg = BROWS[id].draw(x, y, side, c);
  if (!svg) return "";
  // 悲しみは内側（顔の中心側）の端を上げる。SVG の rotate は正で時計回り（左の端が上がる）
  if (c.expr === "sad") return `<g transform="rotate(${side * 16} ${x} ${y}) translate(0 -0.5)">${svg}</g>`;
  if (c.expr === "joy") return `<g transform="translate(0 -1.5)">${svg}</g>`;
  if (c.expr === "surprised") return `<g transform="translate(0 -3.5)">${svg}</g>`;
  return svg;
}

function drawMouth(id: number, c: DrawCtx): string {
  switch (c.expr) {
    case "joy":
      return `<path d="M42 59Q50 72 58 59Z" fill="${MOUTH_RED}" stroke="${c.ink}" stroke-width="1.6" stroke-linejoin="round"/><path d="M46.5 65.6Q50 63 53.5 65.6Q50 67.6 46.5 65.6Z" fill="#e4707a"/>`;
    case "sad":
      return `<path d="M44 65Q50 59.5 56 65" fill="none" stroke="${c.ink}" stroke-width="2.2" stroke-linecap="round"/>`;
    case "surprised":
      return `<ellipse cx="50" cy="64" rx="3.6" ry="4.8" fill="${MOUTH_RED}" stroke="${c.ink}" stroke-width="1.4"/>`;
    default:
      return MOUTHS[id].draw(c);
  }
}

// ---------------------------------------------------------------- DOM 向け

const svgCache = new Map<string, string>();
function cachedSvg(a: AvatarData, o: AvatarRenderOptions): string {
  const key = `${avatarKey(normalizeAvatar(a))}|${o.size ?? 64}|${o.expression ?? "normal"}|${o.color ?? ""}|${o.frame ?? "circle"}|${o.title ?? ""}|${o.layer ?? "full"}`;
  let s = svgCache.get(key);
  if (s == null) {
    s = avatarSvg(a, o);
    if (svgCache.size > 500) svgCache.clear();
    svgCache.set(key, s);
  }
  return s;
}

/** <svg> 要素を作る */
export function renderAvatar(data: AvatarData, opts: AvatarRenderOptions = {}): SVGSVGElement {
  const t = document.createElement("template");
  t.innerHTML = cachedSvg(data, opts);
  return t.content.firstElementChild as SVGSVGElement;
}

/** data: URL（<img src> や CSS 用） */
export function avatarDataUrl(data: AvatarData, opts: AvatarRenderOptions = {}): string {
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(cachedSvg(data, opts));
}

const imgCache = new Map<string, HTMLImageElement>();
/** canvas に描くための画像。同じ見た目なら同じ <img> を返す（初回は読み込みが終わるまで complete が false） */
export function avatarImage(data: AvatarData, opts: AvatarRenderOptions = {}): HTMLImageElement {
  const url = avatarDataUrl(data, opts);
  let img = imgCache.get(url);
  if (!img) {
    img = new Image();
    img.src = url;
    if (imgCache.size > 200) imgCache.clear();
    imgCache.set(url, img);
  }
  return img;
}

// ---------------------------------------------------------------- 色

function mix(hex: string, to: string, t: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const a = p(hex), b = p(to);
  return "#" + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, "0")).join("");
}

function escapeXml(s: string): string {
  return s.replace(/[<>&"']/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[ch]!);
}
