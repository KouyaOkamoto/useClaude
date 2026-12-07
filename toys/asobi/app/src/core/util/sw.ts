// Service Worker の登録（ビルドしたものだけ。開発サーバーでは登録しない）
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch((e) => console.warn("Service Worker を登録できない", e));
  });
}
