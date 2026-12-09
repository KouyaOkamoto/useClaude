// チャンバラの設定（親機の localStorage に保存）
import type { CpuLevel } from "./cpu";

export type StageSize = "short" | "normal" | "long";

export interface ChanbaraSettings {
  /** 何本先取で試合の勝ち */
  wins: number;
  /** 1 本の制限時間（秒） */
  timeLimit: number;
  /** 足場の長さ */
  stage: StageSize;
  /** CPU を入れるか・強さ（1 人のときは "off" でも入れる） */
  cpu: "off" | CpuLevel;
}

export const STAGE_HALF: Record<StageSize, number> = { short: 4.5, normal: 6, long: 8 };
export const STAGE_LABEL: Record<StageSize, string> = { short: "短い", normal: "ふつう", long: "長い" };

const KEY = "asobi.chanbara.settings";
const DEFAULTS: ChanbaraSettings = { wins: 2, timeLimit: 60, stage: "normal", cpu: "off" };
const CPU_VALUES = ["off", "easy", "normal", "hard", "oni"] as const;

export function normalizeSettings(v: Partial<ChanbaraSettings> | null | undefined): ChanbaraSettings {
  const n = (x: unknown, min: number, max: number, d: number) => (typeof x === "number" && Number.isFinite(x) ? Math.round(Math.min(max, Math.max(min, x))) : d);
  return {
    wins: n(v?.wins, 1, 3, DEFAULTS.wins),
    timeLimit: n(v?.timeLimit, 30, 180, DEFAULTS.timeLimit),
    stage: v?.stage && v.stage in STAGE_HALF ? v.stage : DEFAULTS.stage,
    cpu: CPU_VALUES.includes(v?.cpu as never) ? v!.cpu! : DEFAULTS.cpu,
  };
}

export function loadSettings(): ChanbaraSettings {
  try {
    return normalizeSettings(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return normalizeSettings(null);
  }
}

export function saveSettings(s: ChanbaraSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* 保存できなくても遊べる */
  }
}
