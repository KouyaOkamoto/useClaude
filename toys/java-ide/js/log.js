// 動きの記録。固まったときに、どこで止まったかを後から調べられるように、連携中のフォルダーの .java-ide/log.txt に書き出す（js/claude.js）。
// SQL や入力した値は書かない。
const KEY = 'java-ide-log';
const MAX = 400;
const two = (n) => String(n).padStart(2, '0');
const time = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
/** 動いている処理。{ label, start } */
const jobs = new Set();
let lines = [];
// 読み込み直す前の記録を引き継ぐ。固まった原因は、そちらにある
try { lines = JSON.parse(sessionStorage.getItem(KEY) ?? '[]'); } catch { /* 壊れていれば、なかったことにする */ }
const kept = lines.length > 0;
let changed = false;
const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(lines)); } catch { /* 容量がないとき */ } };
window.addEventListener('pagehide', save);

// ページごと固まると、ここからは何も書けない。Worker が返事のないことに気づいて、連携中のフォルダーの .java-ide/frozen.txt に書く（ide.sh が読む）。
const watch = () => {
  const LATE = 30000;
  const jobs = new Map();
  let dir = null;
  let beat = Date.now();
  let turn = Date.now();
  let frozen = false;
  let busy = false;
  const remove = () => dir.removeEntry('frozen.txt').catch(() => {});
  onmessage = async ({ data }) => {
    beat = Date.now();
    if (data.job) jobs.set(data.job, data.label);
    if (data.done) jobs.delete(data.done);
    if ('dir' in data) { dir = data.dir; if (dir) await remove(); }
  };
  setInterval(async () => {
    const now = Date.now();
    // PC が眠っていたあいだは数えない
    if (now - turn > 10000) beat = now;
    turn = now;
    postMessage(0);
    if (!dir || busy) return;
    busy = true;
    try {
      if (!frozen && now - beat > LATE) {
        frozen = true;
        const w = await (await dir.getFileHandle('frozen.txt', { create: true })).createWritable();
        await w.write(`IDE の画面が ${new Date(beat).toLocaleTimeString('ja-JP')} から固まっています。\nそのとき動いていた処理: ${[...jobs.values()].join('、') || 'なし'}\n`);
        await w.close();
      } else if (frozen && now - beat < LATE) { frozen = false; await remove(); }
    } catch { /* 許可がなくなったなど */ } finally { busy = false; }
  }, 2000);
};
const url = URL.createObjectURL(new Blob([`(${watch})()`], { type: 'text/javascript' }));
const watcher = new Worker(url);
URL.revokeObjectURL(url);
watcher.onmessage = () => watcher.postMessage({});
/** 見張りの書き出し先。dir は .java-ide のハンドル */
export const watchIn = (dir) => watcher.postMessage({ dir });
let sequence = 0;

export function note(text) {
  lines.push(`${time()}  ${String(text).replace(/\s+/g, ' ').slice(0, 400)}`);
  if (lines.length > MAX) lines.splice(0, lines.length - MAX);
  changed = true;
}

/** promise が終わるまで、動いている処理として覚えておく。1 秒以上かかったものと失敗は記録に残す */
export async function track(label, promise) {
  const job = { label, start: performance.now() };
  const id = ++sequence;
  jobs.add(job);
  watcher.postMessage({ job: id, label });
  try {
    const value = await promise;
    const s = (performance.now() - job.start) / 1000;
    if (s >= 1) note(`${label}: ${s.toFixed(1)} 秒`);
    return value;
  } catch (e) {
    note(`${label}: 失敗 ${String(e?.message ?? e).split('\n')[0]}`);
    throw e;
  } finally { jobs.delete(job); watcher.postMessage({ done: id }); }
}

/** min 秒以上続いている処理。古い順 */
export const running = (min = 0) => [...jobs].map((j) => ({ label: j.label, s: Math.round((performance.now() - j.start) / 1000) })).filter((j) => j.s >= min).map((j) => `${j.label}（${j.s} 秒）`);

/** 前に呼んだあとで変わっていれば、書き出す文章。続いている処理は、長引いているものだけ */
let last = '';
export function text() {
  const slow = running(10).map((s) => s.replace(/（\d+ 秒）$/, ''));
  if (!changed && slow.join() === last) return null;
  changed = false;
  last = slow.join();
  save();
  return `書き出した時刻: ${time()}\n終わっていない処理（10 秒以上）: ${slow.join('、') || 'なし'}\n\n${lines.join('\n')}\n`;
}

/** タブを閉じて開き直したとき、前に書き出した記録の続きにする */
let restored = kept;
export function restore(old) {
  if (restored) return;
  restored = true;
  lines.unshift(...old.split('\n').filter((l) => /^\d{4}-\d\d-\d\d /.test(l)).slice(lines.length - MAX));
  changed = true;
}

note('===== IDE のページを読み込みました =====');
window.addEventListener('error', (e) => note(`エラー: ${e.message ?? ''} ${e.filename ? `${e.filename.split('/').pop()}:${e.lineno}` : ''}`));
window.addEventListener('unhandledrejection', (e) => note(`エラー: ${e.reason?.message ?? e.reason}`));
/** console.error の文を受け取るもの（js/java.js が、部品を読めなかったことを知る） */
export const listeners = new Set();
for (const k of ['error', 'warn']) {
  const old = console[k].bind(console);
  console[k] = (...a) => { old(...a); try { const s = a.map((x) => x?.message ?? x).join(' '); note(`console.${k}: ${s}`); if (k === 'error') for (const f of listeners) f(s); } catch { /* 文字にできないもの */ } };
}
