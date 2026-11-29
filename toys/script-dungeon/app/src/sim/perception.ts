// 知覚の精度判定。レベル差 = 相手のLv − 自分のLv + 相手の隠蔽 − 自分の鑑定。
// モンスターが探索者を見るときも同じ関数を使う（対称）。

export type Band = "low" | "mid" | "high";
export interface Perceived<T> { value: T | null; band: Band }

export type Clarity = "clear" | "blurred" | "hidden";

export function levelGap(targetLevel: number, viewerLevel: number, targetHide: number, viewerAppraise: number): number {
  return targetLevel - viewerLevel + targetHide - viewerAppraise;
}

export function clarity(gap: number): Clarity {
  if (gap <= 0) return "clear";
  if (gap <= 4) return "blurred";
  return "hidden";
}

// 数値系：{ value, band } / { value: null, band } / null
export function perceiveNumber(value: number, band: Band, c: Clarity): Perceived<number> | null {
  if (c === "hidden") return null;
  return { value: c === "clear" ? value : null, band };
}

export function ratioBand(r: number): Band { return r < 0.34 ? "low" : r < 0.67 ? "mid" : "high"; }
export function compareBand(theirs: number, mine: number): Band {
  if (theirs < mine * 0.8) return "low";
  if (theirs > mine * 1.25) return "high";
  return "mid";
}
export function levelBand(theirs: number, mine: number): Band {
  return theirs <= mine - 2 ? "low" : theirs >= mine + 2 ? "high" : "mid";
}
