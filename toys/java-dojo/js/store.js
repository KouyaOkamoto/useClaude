// 保存先は localStorage。使えない環境（プライベートモード・容量オーバーなど）でも動くように、
// 読み書きはすべて try/catch で囲み、失敗したらメモリの中だけで続ける。
const KEY = 'java-dojo:v1';

function fresh() {
  return { settings: { aiFree: false }, progress: {}, drafts: {} };
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fresh();
    const d = JSON.parse(raw);
    if (!d || typeof d !== 'object') return fresh();
    return {
      settings: { aiFree: !!d.settings?.aiFree },
      progress: d.progress && typeof d.progress === 'object' ? d.progress : {},
      drafts: d.drafts && typeof d.drafts === 'object' ? d.drafts : {},
    };
  } catch (e) {
    console.warn('保存データを読めませんでした', e);
    return fresh();
  }
}

const data = load();
let saveFailed = false;

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    saveFailed = false;
  } catch (e) {
    if (!saveFailed) console.warn('保存できませんでした（このタブを閉じると消えます）', e);
    saveFailed = true;
  }
}

export const store = {
  get aiFree() { return data.settings.aiFree; },
  setAiFree(v) { data.settings.aiFree = !!v; save(); },

  /** { cleared, clearedAiFree, bestMs, attempts, clearedAt } */
  progress(id) { return data.progress[id] ?? {}; },

  countAttempt(id) {
    const p = (data.progress[id] ??= {});
    p.attempts = (p.attempts ?? 0) + 1;
    save();
  },

  /** クリアを記録する。AI断ちでのクリアならタイムも。自己ベストを更新したかを返す */
  recordClear(id, { aiFree, ms }) {
    const p = (data.progress[id] ??= {});
    const prevBest = p.bestMs ?? null;
    p.cleared = true;
    p.clearedAt = new Date().toISOString();
    let newBest = false;
    if (aiFree && Number.isFinite(ms)) {
      p.clearedAiFree = true;
      if (prevBest == null || ms < prevBest) {
        p.bestMs = Math.round(ms);
        newBest = true;
      }
    }
    save();
    return { newBest, prevBest };
  },

  draft(id) { return typeof data.drafts[id] === 'string' ? data.drafts[id] : null; },
  setDraft(id, code) { data.drafts[id] = code; save(); },
  clearDraft(id) { delete data.drafts[id]; save(); },

  get saveFailed() { return saveFailed; },
};
