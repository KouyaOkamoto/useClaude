// カートの設定（親機の localStorage に保存）
import type { CpuLevel } from "./cpu";
import { COURSES } from "./courses";

export interface KartSettings {
  course: string;
  laps: number;
  /** CPU で 8 台までうめるか・強さ（1 人のときは "off" でも入れる） */
  cpu: "off" | CpuLevel;
}

/** いっしょに走る台数（人 + CPU） */
export const GRID = 8;

const KEY = "asobi.kart.settings";
const DEFAULTS: KartSettings = { course: COURSES[0].id, laps: 3, cpu: "normal" };
const CPU_VALUES = ["off", "easy", "normal", "hard", "oni"] as const;

export function normalizeSettings(v: Partial<KartSettings> | null | undefined): KartSettings {
  return {
    course: COURSES.some((c) => c.id === v?.course) ? v!.course! : DEFAULTS.course,
    laps: typeof v?.laps === "number" && [1, 2, 3, 5].includes(v.laps) ? v.laps : DEFAULTS.laps,
    cpu: CPU_VALUES.includes(v?.cpu as never) ? v!.cpu! : DEFAULTS.cpu,
  };
}

export function loadSettings(): KartSettings {
  try {
    return normalizeSettings(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return normalizeSettings(null);
  }
}

export function saveSettings(s: KartSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* 保存できなくても遊べる */
  }
}
