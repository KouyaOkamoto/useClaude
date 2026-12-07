// コントローラアプリの枠組み：接続 → ロビー（名前の変更など）→ 親機から送られた画面。切断されたら再接続へ。
import { BUILD_ID, type AsobiConfig } from "../core/config";
import { ControllerSession } from "../core/session/controller-session";
import { createTokenStore, type TokenStore } from "../core/session/token-store";
import { connectBroadcast } from "../core/transport/broadcast";
import type { Transport } from "../core/transport/types";
import type { UiScreen } from "../core/ui/types";
import { clear, h } from "../core/ui/dom";
import { sound } from "../core/util/sound";
import { wakeLock } from "../core/util/wakelock";
import { toggleFullscreen, vibrate } from "../core/util/device";
import { ConnectView, takeOfferFromUrl } from "./connect-view";
import { GenericController } from "./generic-controller";
import { openControllerDiagnostics } from "./diagnostics";

export class ControllerApp {
  readonly el = h("div", { class: "ctl-shell" });
  private readonly bar = h("header", { class: "ctl-bar hidden" });
  private readonly banner = h("div", { class: "ctl-banner hidden" });
  private readonly main = h("main", { class: "ctl-main" });
  readonly store: TokenStore;
  session: ControllerSession | null = null;
  private connectView: ConnectView | null = null;
  private screen: UiScreen | null = null;
  private netTimer: ReturnType<typeof setInterval> | null = null;
  private gc: GenericController | null = null;

  constructor(readonly cfg: AsobiConfig) {
    this.store = createTokenStore(cfg.transport === "bc" ? "session" : "local", cfg.transport === "bc" ? cfg.room : "rtc");
    this.el.append(this.bar, this.banner, this.main);
    sound.unlockOnFirstGesture();
    document.addEventListener("visibilitychange", () => {
      // 戻ってきたとき、黙って死んでいる通信路をすぐ見つける
      if (document.visibilityState === "visible") this.session?.check();
    });
  }

  start(): void {
    if (this.cfg.transport === "bc") void this.connectBc();
    else this.showConnect(takeOfferFromUrl(), false);
  }

  // ---------------------------------------------------------------- 接続

  private showConnect(offer: string | null, reconnect: boolean): void {
    this.bar.classList.add("hidden");
    this.connectView?.dispose();
    const hasToken = !!this.store.token;
    const view = new ConnectView(this.cfg, {
      title: reconnect ? "接続が切れました" : hasToken ? "遊び大全に再接続" : "遊び大全に参加",
      note: reconnect || hasToken ? "親機の QR をもう一度読むと、同じプレイヤーとして戻れます" : undefined,
      onConnected: (t) => {
        view.releaseCamera();
        this.connectView = null;
        this.onTransport(t);
      },
    });
    this.connectView = view;
    clear(this.main);
    this.main.append(view.el);
    view.start(offer);
  }

  private async connectBc(): Promise<void> {
    clear(this.main);
    this.main.append(h("section", { class: "connect" }, h("h2", null, "親機（タブ）を探しています…"), h("div", { class: "spinner" })));
    for (;;) {
      try {
        this.onTransport(await connectBroadcast(this.cfg.room, { timeoutMs: 10_000 }));
        return;
      } catch {
        /* 親機が開くまで待ち続ける */
      }
    }
  }

  private onTransport(t: Transport): void {
    this.gc?.dispose();
    this.gc = null;
    const s = new ControllerSession(t, { build: BUILD_ID, store: this.store, timeoutMs: this.cfg.heartbeatTimeoutMs });
    this.session = s;
    s.welcomed.on((w) => {
      this.screen = null;
      this.updateBar();
      this.banner.classList.toggle("hidden", !s.buildMismatch);
      this.banner.textContent = "親機と版が違います。両方のページを再読み込みすると確実です";
      if (w.resumed) vibrate(50);
      void wakeLock.enable();
    });
    s.roster.on(() => {
      this.updateBar();
      if (!this.screen) this.renderLobby();
    });
    s.ui.on((screen) => {
      this.screen = screen;
      this.render();
    });
    s.vibrate.on((p) => vibrate(p));
    s.sound.on((n) => sound.play(n));
    let rejected = false;
    s.rejected.on((r) => {
      rejected = true;
      this.showRejected(r.message, r.reason);
    });
    s.lost.on((reason) => {
      if (this.session !== s) return;
      this.session = null;
      this.gc?.dispose();
      this.gc = null;
      if (this.netTimer) clearInterval(this.netTimer);
      // 断られたときは「参加できませんでした」の表示を残す
      if (reason === "left" || rejected) return;
      if (this.cfg.transport === "bc") void this.connectBc();
      else this.showConnect(null, true);
    });
    addEventListener("pagehide", () => t.close("pagehide"), { once: true });
    if (this.netTimer) clearInterval(this.netTimer);
    this.netTimer = setInterval(() => this.updateNet(), 1000);
    s.start();
    clear(this.main);
    this.main.append(h("section", { class: "connect" }, h("h2", null, "親機とやりとり中…"), h("div", { class: "spinner" })));
  }

  // ---------------------------------------------------------------- 表示

  private readonly netEl = h("span", { class: "net" });
  private updateBar(): void {
    const me = this.session?.me;
    if (!me) return;
    clear(this.bar);
    this.bar.classList.remove("hidden");
    this.el.style.setProperty("--pc", me.color);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", me.color);
    this.bar.append(
      h("span", { class: "me", "data-testid": "me" }, h("span", null, me.icon), h("span", null, me.name)),
      h("span", { class: "spacer" }),
      this.netEl,
      h("button", { onclick: () => this.openMenu(), "aria-label": "メニュー" }, "☰"),
    );
    this.updateNet();
  }

  private updateNet(): void {
    const r = this.session?.rtt;
    this.netEl.textContent = r == null ? "" : `${Math.round(r)}ms`;
  }

  private render(): void {
    if (!this.screen) return this.renderLobby();
    if (!this.session) return;
    if (!this.gc) this.gc = new GenericController(this.session, this.main);
    this.gc.render(this.screen);
  }

  private renderLobby(): void {
    const s = this.session;
    const me = s?.me;
    if (!s || !me) return;
    this.gc?.dispose();
    clear(this.main);
    const input = h("input", { value: me.name, maxLength: 12, enterKeyHint: "done", "aria-label": "名前" });
    const save = () => input.value.trim() && input.value.trim() !== me.name && s.setName(input.value.trim());
    input.addEventListener("change", save);
    const roster = h("div", { class: "mini-roster" });
    for (const p of s.players) roster.append(h("span", { class: p.status, style: `--c:${p.color}` }, `${p.icon} ${p.name}`));
    this.main.append(
      h(
        "section",
        { class: "ctl-lobby", "data-testid": "lobby" },
        h("div", { class: "big-icon" }, me.icon),
        h("div", null, h("b", null, `${me.order} 番`), " で参加中"),
        h("div", { class: "name-row" }, input, h("button", { onclick: save }, "変更")),
        h("p", { class: "muted" }, "親機の画面でゲームが始まるのを待っています"),
        roster,
      ),
    );
  }

  private showRejected(message: string, reason: string): void {
    this.bar.classList.add("hidden");
    clear(this.main);
    this.main.append(
      h(
        "section",
        { class: "connect" },
        h("h2", null, "参加できませんでした"),
        h("p", null, message),
        reason === "version" ? h("button", { class: "primary big", onclick: () => location.reload() }, "再読み込み") : h("button", { class: "big", onclick: () => this.showConnect(null, false) }, "もう一度 QR を読む"),
      ),
    );
  }

  private openMenu(): void {
    const close = () => menu.remove();
    const menu = h(
      "div",
      { class: "ctl-menu", onclick: (e: Event) => e.target === menu && close() },
      h(
        "div",
        { class: "sheet" },
        h("button", { onclick: () => (close(), toggleFullscreen()) }, "全画面 切り替え"),
        h("button", { onclick: () => (close(), this.renderLobby()) }, "名前を変える（ロビー画面）"),
        h("button", { onclick: () => (close(), openControllerDiagnostics(this.session)) }, "診断"),
        h(
          "button",
          {
            onclick: () => {
              close();
              if (!confirm("退出しますか？（枠を空けます）")) return;
              this.session?.leave();
              this.session = null;
              this.store.clear();
              this.showConnect(null, false);
            },
          },
          "退出する",
        ),
        h("button", { onclick: close }, "閉じる"),
      ),
    );
    document.body.append(menu);
  }
}
