// コントローラアプリの枠組み：接続 → ロビー（アバターと名前の編集）→ 親機から送られた画面。切断されたら再接続へ。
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
import { AvatarEditor } from "./avatar-editor";
import { randomAvatar, renderAvatar } from "../core/avatar";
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
  /** ロビーでアバターを編集中 */
  private editor: AvatarEditor | null = null;
  /** 初めての人：アバターを自動で作ったので、参加したら編集画面を開く */
  private wantEditor = false;

  constructor(readonly cfg: AsobiConfig) {
    this.store = createTokenStore(cfg.transport === "bc" ? "session" : "local", cfg.transport === "bc" ? cfg.room : "rtc");
    this.el.append(this.bar, this.banner, this.main);
    if (!this.store.avatar) {
      this.store.avatar = randomAvatar();
      this.wantEditor = true;
    }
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
      avatar: () => this.store.avatar,
      onEditAvatar: () => this.openPrejoinEditor(),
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
    this.main.append(
      h("section", { class: "connect" }, h("h2", null, "親機（タブ）を探しています…"), h("div", { class: "spinner" }), h("button", { onclick: () => this.openPrejoinEditor() }, "アバターを作る")),
    );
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
    this.editor = null;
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
      // ゲームが始まったら編集はおしまい（ゲーム中は編集できない）
      if (screen) this.editor = null;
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
      this.editor = null;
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
      h("span", { class: "me", "data-testid": "me" }, renderAvatar(me.avatar, { size: 30, color: me.color }), h("span", null, me.name)),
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
    if (this.editor) {
      this.editor.setColor(me.color);
      return;
    }
    if (this.wantEditor) {
      this.wantEditor = false;
      return this.openLobbyEditor();
    }
    this.gc?.dispose();
    this.gc = null;
    clear(this.main);
    const roster = h("div", { class: "mini-roster" });
    for (const p of s.players) roster.append(h("span", { class: p.status, style: `--c:${p.color}` }, renderAvatar(p.avatar, { size: 28, color: p.color }), p.name));
    this.main.append(
      h(
        "section",
        { class: "ctl-lobby", "data-testid": "lobby" },
        h("div", { class: "lobby-avatar" }, renderAvatar(me.avatar, { size: 168, color: me.color, title: me.name })),
        h("div", { class: "lobby-name" }, me.name),
        h("div", null, h("b", null, `${me.order} 番`), " で参加中"),
        h("button", { class: "big", "data-testid": "edit-avatar", onclick: () => this.openLobbyEditor() }, "アバターと名前を変える"),
        h("p", { class: "muted" }, "親機の画面でゲームが始まるのを待っています"),
        roster,
      ),
    );
  }

  /** ロビーでの編集：変えるたびに親機へ送る（親機の一覧にすぐ出る） */
  private openLobbyEditor(): void {
    const s = this.session;
    const me = s?.me;
    if (!s || !me || this.screen) return;
    this.gc?.dispose();
    this.gc = null;
    const ed = new AvatarEditor({
      avatar: this.store.avatar ?? me.avatar,
      name: me.name,
      color: me.color,
      title: "アバターと名前",
      onChange: (a) => s.setAvatar(a),
      onName: (n) => n !== me.name && s.setName(n),
      onDone: () => {
        this.editor = null;
        this.renderLobby();
      },
    });
    this.editor = ed;
    clear(this.main);
    this.main.append(ed.el);
  }

  /** 参加前の編集：保存だけする（参加するときに hello で送る） */
  private openPrejoinEditor(): void {
    this.wantEditor = false;
    const overlay = h("div", { class: "av-overlay" });
    const ed = new AvatarEditor({
      avatar: this.store.avatar ?? randomAvatar(),
      name: this.store.name,
      title: "アバターを作る",
      onChange: (a) => (this.store.avatar = a),
      onName: (n) => (this.store.name = n),
      onDone: () => {
        overlay.remove();
        this.connectView?.refreshAvatar();
      },
    });
    overlay.append(ed.el);
    document.body.append(overlay);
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
        this.session && !this.screen ? h("button", { onclick: () => (close(), this.openLobbyEditor()) }, "アバターと名前を変える") : null,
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
