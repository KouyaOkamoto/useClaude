// 自動生成（app/sw-plugin.ts）。編集しない
const VERSION = "202612100024";
const CACHE = "asobi-" + VERSION;
const FILES = ["./","avatar.html","avatar3d.html","build/avatar-BUEtyg1l.js","build/avatar-BouMjv93.css","build/avatar-CmSwX2bc.js","build/avatar3d-tRSlisoH.js","build/base-BgWPJUCd.css","build/base-u_2Se0Xm.js","build/controller-CUidyrQ7.css","build/controller-CtPviS54.js","build/controller-MosJo4wQ.js","build/diagnostics-4tcMS42r.js","build/diagnostics-RFK2q4pB.css","build/dom-CEo16kSp.js","build/gyro-Drn4YGQ0.js","build/host-C_d_5201.css","build/host-Z3C5-HiF.js","build/host-session-BHmLOW5R.js","build/index-yeL6T0LQ.js","build/jsQR-OCEC_-ke.js","build/model3d-C9YpK_eP.js","build/motion-DBMVSe5K.js","build/play-D9WXQ6Mx.js","build/render-DmZ0t9_A.js","build/sw-CctjXXjO.js","build/token-store-2ET4ftk0.js","build/view-B7xk920V.js","build/view-DOyiLtS2.js","gyro.html","host.html","index.html","play.html"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  // 直前の版は残す（開いたままの古いページが後から読む部品のため）
  e.waitUntil(
    caches.keys()
      .then((keys) => keys.filter((k) => k.startsWith("asobi-")).sort().reverse())
      .then((keys) => Promise.all(keys.slice(2).filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || !url.href.startsWith(self.registration.scope)) return;
  if (req.mode === "navigate") {
    // ページはネットワーク優先（更新を取り込む）。つながらなければキャッシュ
    e.respondWith(
      Promise.race([
        fetch(req).then((res) => {
          if (res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
          return res;
        }),
        new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 4000)),
      ]).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match("./"))),
    );
    return;
  }
  // build/ の部品は名前にハッシュが付いているのでキャッシュ優先
  e.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
      return res;
    })),
  );
});
