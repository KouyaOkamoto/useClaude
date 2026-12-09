// 自動生成（app/sw-plugin.ts）。編集しない
const VERSION = "202612091159";
const CACHE = "asobi-" + VERSION;
const FILES = ["./","avatar.html","avatar3d.html","build/avatar-BUEtyg1l.js","build/avatar-BouMjv93.css","build/avatar-CmSwX2bc.js","build/avatar3d-B1gXjUqp.js","build/base-BgWPJUCd.css","build/base-u_2Se0Xm.js","build/controller-CtPviS54.js","build/diagnostics-DJI4_hG-.js","build/diagnostics-RFK2q4pB.css","build/dom-CEo16kSp.js","build/gyro-Cosxeg9a.js","build/host-Ch3T0eL7.js","build/host-YPMBDXwP.css","build/host-session-BHmLOW5R.js","build/index-yeL6T0LQ.js","build/jsQR-3wdSlknq.js","build/model3d-tWtc8jLa.js","build/motion-95trHZ8J.js","build/play-DvVHHNXR.js","build/render-DmZ0t9_A.js","build/sw-CctjXXjO.js","build/token-store-2ET4ftk0.js","build/view-A8tozrag.js","gyro.html","host.html","index.html","play.html"];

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
