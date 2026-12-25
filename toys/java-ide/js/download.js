// 部品（jar と npm の .tgz）を取って、ブラウザーのキャッシュ（Cache Storage）に置く。
const STALL = 20000;

const open = (name) => caches.open(name).catch(() => null);
export const cached = async (store, url) => (await open(store))?.match(url);

/** ネットから取る。途中で切れたものを使わないように、最後まで読んでから返す */
export async function fetchAll(url, missing, headers = {}) {
  let why;
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((r) => { setTimeout(r, 500 * i); });
    // 何も届かないまま 20 秒たったら、あきらめて取り直す
    const stop = new AbortController();
    let timer = 0;
    const wait = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), STALL); };
    wait();
    let r;
    try { r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: stop.signal, headers }); } catch { clearTimeout(timer); why = stop.signal.aborted ? '返事がありません' : 'ネットにつながりません'; continue; }
    if (!r.ok) clearTimeout(timer);
    if (r.status === 404) throw new Error(missing);
    if (!r.ok) { why = `HTTP ${r.status}`; continue; }
    try {
      const parts = [];
      for (const reader = r.body.getReader(); ;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        wait();
      }
      return await new Blob(parts).arrayBuffer();
    } catch { why = '途中で切れました'; } finally { clearTimeout(timer); }
  }
  throw Object.assign(new Error(why), { again: true });
}

/** 取る。キャッシュにあれば、ネットにはつながない。check は、中身を確かめて、違っていたら例外を出す */
export async function download(store, url, missing, check = async () => {}) {
  const hit = await cached(store, url);
  if (hit) return hit;
  const data = await fetchAll(url, missing);
  await check(data);
  await (await open(store))?.put(url, new Response(data)).catch(() => { /* 容量切れ。取り直せばよい */ });
  return new Response(data);
}

/** 同時に n 個まで */
export async function each(list, n, run) {
  const rest = [...list];
  await Promise.all(Array.from({ length: n }, async () => { while (rest.length) await run(rest.shift()); }));
}
