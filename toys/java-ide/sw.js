// このページ専用の Service Worker。役割は2つ。
// 1. MySQL（WebAssembly のスレッド）に必要な COOP / COEP ヘッダーを、GitHub Pages の応答に付け足す
// 2. @http/タブの番号/8080/… へのリクエストを、ページの中の Tomcat へ届ける（js/web.js が答える）
const BASE = new URL('./', self.location.href).pathname;
/** [Tomcat のページの中のパス, IDE のタブの番号]。番号がないのは、この仕組みになる前から開いている IDE */
const inside = (path) => { const m = path.startsWith(BASE) && /^@http\/(?:([\w-]+)\/)?8080(\/.*)?$/.exec(path.slice(BASE.length)); return m ? [m[2] || '/', m[1] ?? null] : null; };

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  const to = inside(url.pathname);
  if (to) {
    e.respondWith(toTomcat(e.request, to[0], url.search, to[1]));
    return;
  }
  e.respondWith((async () => {
    // Tomcat のページからの、/アプリ名/… という絶対パスでの読み込み（画像・CSS・fetch）
    const from = e.request.mode === 'navigate' || !e.clientId ? null : await self.clients.get(e.clientId);
    const page = from && inside(new URL(from.url).pathname);
    if (page) return toTomcat(e.request, url.pathname, url.search, page[1]);
    if (e.request.cache === 'only-if-cached' && e.request.mode !== 'same-origin') return Response.error();
    const r = await (e.request.headers.has('Range') ? ranged(e.request) : fetch(e.request));
    if (r.status === 0 || r.type === 'opaqueredirect') return r;
    return new Response(r.body, { status: r.status, statusText: r.statusText, headers: isolate(new Headers(r.headers)) });
  })());
});

/**
 * Java（CheerpJ）は jar を少しずつ Range で読み、応答が 206 でないと、二度と読み直さずに止まる。
 * サーバーが全体（200）を返したときは切り出して渡し、失敗したときは取り直す
 */
const whole = new Map();
async function ranged(request) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('Range'));
  let r;
  let failed;
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise((done) => { setTimeout(done, 300 * 2 ** i); });
    try { r = await (whole.get(request.url) ?? fetch(request, i ? { cache: 'reload' } : {})); } catch (e) { failed = e; r = null; continue; }
    if (r instanceof ArrayBuffer) break;
    if (r.status === 206 && r.headers.has('Content-Range') && !r.headers.has('Content-Encoding') || r.status === 404 || r.status === 416) return r;
    if (r.status !== 200 || !m || !m[1] && !m[2]) continue;
    const job = r.arrayBuffer();
    whole.set(request.url, job);
    try { r = await job; break; } catch (e) { failed = e; r = null; } finally { setTimeout(() => whole.delete(request.url), 10000); }
  }
  if (!(r instanceof ArrayBuffer)) { if (r) return r; throw failed; }
  const size = r.byteLength;
  const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const to = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (from >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  return new Response(r.slice(from, to + 1), { status: 206, headers: { 'Content-Type': 'application/octet-stream', 'Content-Range': `bytes ${from}-${to}/${size}`, 'Content-Length': String(to - from + 1) } });
}

function isolate(h) {
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Embedder-Policy', 'require-corp');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  return h;
}

async function toTomcat(request, path, search, tab) {
  const body = request.method === 'GET' || request.method === 'HEAD' ? null : await request.arrayBuffer();
  const message = { type: tab ? 'tomcat' : 'http', tab, method: request.method, path, query: search.slice(1), headers: [...request.headers], referrer: request.referrer, destination: request.destination, body };
  const pages = (await self.clients.matchAll({ type: 'window' })).filter((c) => new URL(c.url).pathname.replace(/index\.html$/, '') === BASE);
  const answer = await new Promise((resolve) => {
    let left = pages.length;
    if (!left) resolve(null);
    for (const p of pages) {
      const ch = new MessageChannel();
      ch.port1.onmessage = ({ data }) => {
        if (data) resolve(data);
        else if (--left === 0) resolve(null);
      };
      p.postMessage(message, [ch.port2]);
    }
  });
  if (!answer) {
    return new Response(`<!DOCTYPE html><meta charset="utf-8"><title>localhost</title><body style="font:15px/1.8 sans-serif;margin:3em;color:#444"><h1 style="font-size:1.4em">このサイトにアクセスできません</h1><p><b>localhost</b> で接続が拒否されました。</p><p>「サーバー」ビューで Tomcat を起動してから、読み込み直してください。</p><p style="color:#888">ERR_CONNECTION_REFUSED</p>`,
      { status: 503, headers: isolate(new Headers({ 'Content-Type': 'text/html; charset=utf-8' })) });
  }
  const h = new Headers();
  for (const [k, v] of answer.headers) {
    try { h.append(k, v); } catch { /* ブラウザが受け付けないヘッダー */ }
  }
  isolate(h);
  h.set('Cache-Control', 'no-store');
  const empty = [204, 205, 304].includes(answer.status) || request.method === 'HEAD';
  return new Response(empty ? null : answer.body, { status: answer.status, headers: h });
}
