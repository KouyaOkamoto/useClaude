// 早撃ち勝負の設定値（親機の設定画面で変えられる。親機の localStorage に保存）

export interface QuickdrawSettings {
  /** 人影が出てから正体が分かる（解禁）までの待ち時間の範囲（ms） */
  waitMinMs: number;
  waitMaxMs: number;
  /** 一般人が出る確率（0〜1） */
  civilianRate: number;
  /** 一般人が退場するまでの時間（ms） */
  civilianStayMs: number;
  /** 不審者が撃たれずに終わるまでの時間（ms） */
  suspectTimeoutMs: number;
  /** 本戦の回数（全員一緒）・1 試合の回数（トーナメント） */
  rounds: number;
  /** トーナメントで切断した人の不戦敗までの時間（ms） */
  forfeitMs: number;
}

export const DEFAULT_SETTINGS: Readonly<QuickdrawSettings> = Object.freeze({
  waitMinMs: 1500,
  waitMaxMs: 5000,
  civilianRate: 0.4,
  civilianStayMs: 1500,
  suspectTimeoutMs: 3000,
  rounds: 3,
  forfeitMs: 60_000,
});

/** 設定の範囲（画面の入力と検証で使う） */
export const SETTING_LIMITS: Record<keyof QuickdrawSettings, { min: number; max: number; step: number; label: string; unit: "s" | "%" | "回" }> = {
  waitMinMs: { min: 500, max: 10_000, step: 100, label: "解禁までの待ち時間（最短）", unit: "s" },
  waitMaxMs: { min: 500, max: 15_000, step: 100, label: "解禁までの待ち時間（最長）", unit: "s" },
  civilianRate: { min: 0, max: 0.9, step: 0.05, label: "一般人が出る確率", unit: "%" },
  civilianStayMs: { min: 500, max: 5000, step: 100, label: "一般人が退場するまで", unit: "s" },
  suspectTimeoutMs: { min: 1000, max: 10_000, step: 100, label: "不審者が逃げるまで", unit: "s" },
  rounds: { min: 1, max: 9, step: 1, label: "本戦の回数（トーナメントは 1 試合の回数）", unit: "回" },
  forfeitMs: { min: 10_000, max: 300_000, step: 5000, label: "切断から不戦敗まで（トーナメント）", unit: "s" },
};

/** 範囲外や壊れた値を直す。最短 > 最長なら入れ替える */
export function normalizeSettings(input: unknown): QuickdrawSettings {
  const src = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const out = { ...DEFAULT_SETTINGS } as QuickdrawSettings;
  for (const key of Object.keys(SETTING_LIMITS) as (keyof QuickdrawSettings)[]) {
    const v = src[key];
    const { min, max } = SETTING_LIMITS[key];
    if (typeof v === "number" && Number.isFinite(v)) out[key] = Math.min(max, Math.max(min, v));
  }
  out.rounds = Math.round(out.rounds);
  if (out.waitMinMs > out.waitMaxMs) [out.waitMinMs, out.waitMaxMs] = [out.waitMaxMs, out.waitMinMs];
  return out;
}

const KEY = "asobi.quickdraw.settings";

export function loadSettings(): QuickdrawSettings {
  try {
    return normalizeSettings(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(s: QuickdrawSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* 保存できない環境 */
  }
}
