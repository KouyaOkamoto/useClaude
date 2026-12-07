// ビルド結果の一覧から Service Worker（sw.js）を作る Vite プラグイン。
// 一度開いた端末では、インターネットのないホットスポットでも親機・コントローラのページを開けるようにする。
import type { Plugin } from "vite";

export function serviceWorker(buildId: string): Plugin {
  return {
    name: "asobi-sw",
    apply: "build",
    enforce: "post",
    generateBundle(_, bundle) {
      const files = [...new Set(["./", "index.html", "host.html", "play.html", "avatar.html", ...Object.keys(bundle).filter((f) => !f.endsWith(".map"))])].sort();
      this.emitFile({ type: "asset", fileName: "sw.js", source: swSource(buildId, files) });
    },
  };
}

function swSource(buildId: string, files: string[]): string {
  return `// 自動生成（app/sw-plugin.ts）。編集しない
const VERSION = ${JSON.stringify(buildId)};
const CACHE = "asobi-" + VERSION;
const FILES = ${JSON.stringify(files)};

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
`;
}
