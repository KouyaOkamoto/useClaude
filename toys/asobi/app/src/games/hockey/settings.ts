// ホッケーの設定（親機のゲームの最初の画面で変える。端末に保存）

export interface HockeySettings {
  /** 先に何点取ったら勝ちか */
  goalsToWin: number;
  /** 指の動きに対するマレットの動きの大きさ（1 が標準） */
  sensitivity: number;
  /** パックの最高速度（リンクの長さ / 秒） */
  puckSpeed: number;
}

export const DEFAULT_SETTINGS: HockeySettings = { goalsToWin: 7, sensitivity: 1, puckSpeed: 1.6 };

export const SETTING_LIMITS: Record<keyof HockeySettings, { min: number; max: number; step: number; label: string; unit: string }> = {
  goalsToWin: { min: 1, max: 15, step: 1, label: "勝ちになる点数", unit: "点" },
  sensitivity: { min: 0.3, max: 3, step: 0.1, label: "操作の感度（指の動き → マレットの動き）", unit: "倍" },
  puckSpeed: { min: 0.8, max: 3, step: 0.1, label: "パックの最高速度（リンクの長さ / 秒）", unit: "" },
};

export function normalizeSettings(v: unknown): HockeySettings {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_SETTINGS };
  for (const k of Object.keys(SETTING_LIMITS) as (keyof HockeySettings)[]) {
    const n = Number(o[k]);
    if (o[k] == null || !Number.isFinite(n)) continue;
    const lim = SETTING_LIMITS[k];
    out[k] = Math.min(lim.max, Math.max(lim.min, n));
  }
  out.goalsToWin = Math.round(out.goalsToWin);
  out.sensitivity = Math.round(out.sensitivity * 10) / 10;
  out.puckSpeed = Math.round(out.puckSpeed * 10) / 10;
  return out;
}

const KEY = "asobi.hockey.settings";

export function loadSettings(): HockeySettings {
  try {
    return normalizeSettings(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return normalizeSettings(null);
  }
}

export function saveSettings(s: HockeySettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* 保存できなくても遊べる */
  }
}
