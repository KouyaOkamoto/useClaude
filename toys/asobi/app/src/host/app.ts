// 親機アプリの枠組み：通信路の受付・セッション・画面（ロビー）
import { BUILD_ID, type AsobiConfig } from "../core/config";
import { HostSession, type HostPlayer } from "../core/session/host-session";
import { BroadcastChannelAcceptor } from "../core/transport/broadcast";
import type { TransportAcceptor } from "../core/transport/types";
import { add, clear, h } from "../core/ui/dom";
import { sound } from "../core/util/sound";
import { wakeLock } from "../core/util/wakelock";
import { toggleFullscreen } from "../core/util/device";
import { JoinPanel } from "./join-panel";
import { playerCard } from "./player-card";

export class HostApp {
  readonly session: HostSession;
  readonly acceptor: TransportAcceptor;
  readonly joinPanel: JoinPanel | null = null;
  readonly el = h("div", { class: "host-shell" });
  private readonly bar = h("header", { class: "host-bar" });
  private readonly main = h("main", { class: "host-main" });
  private readonly count = h("span", { class: "count", "data-testid": "player-count" });
  private readonly playersEl = h("div", { class: "players", "data-testid": "players" });
  private readonly notice = h("div", { class: "notice hidden" });

  constructor(readonly cfg: AsobiConfig) {
    this.session = new HostSession(cfg, { build: BUILD_ID });
    if (cfg.transport === "bc") {
      this.acceptor = new BroadcastChannelAcceptor(cfg.room);
    } else {
      this.joinPanel = new JoinPanel(cfg);
      this.joinPanel.nextNumber = () => this.session.occupied + this.joinPanel!.acceptor.pendingJoins.filter((p) => p.state === "connecting").length + 1;
      this.acceptor = this.joinPanel.acceptor;
    }
    this.acceptor.onConnection((t) => this.session.attach(t));

    this.session.joined.on((p) => {
      sound.play("join");
      this.flash(`${p.icon} ${p.name} さんが参加しました`);
    });
    this.session.resumed.on((p) => this.flash(`${p.icon} ${p.name} さんが戻りました`));
    this.session.left.on((p, r) => {
      sound.play("leave");
      this.flash(`${p.name} さんが${r === "expired" ? "（時間切れで）" : ""}退室しました`);
    });
    this.session.rejected.on((_, m) => this.flash(`参加を断りました：${m}`));
    this.session.rosterChanged.on(() => this.renderPlayers());
    this.session.statusChanged.on(() => this.renderPlayers());
    this.session.start();
    // 切断中の残り時間の表示を更新する
    setInterval(() => this.session.list().some((p) => p.status === "disconnected") && this.renderPlayers(), 1000);

    add(
      this.bar,
      h("a", { class: "back", href: "./" }, "←"),
      h("h1", null, "遊び大全"),
      this.count,
      h("span", { class: "spacer" }),
      cfg.transport === "bc" ? h("span", { class: "muted" }, `開発モード（タブ間 room=${cfg.room}）`) : null,
      h("button", { onclick: () => toggleFullscreen() }, "全画面"),
    );
    this.el.append(this.bar, this.main);
    this.renderLobby();
    sound.unlockOnFirstGesture();
    void wakeLock.enable();
  }

  private renderLobby(): void {
    clear(this.main);
    const side = h(
      "div",
      { class: "lobby-side" },
      h("h2", null, "プレイヤー"),
      this.notice,
      this.playersEl,
      h(
        "p",
        { class: "muted" },
        "スマホがスリープなどで切れても、枠はしばらく残ります。スマホの「再接続」から親機の QR をもう一度読むと、同じプレイヤーとして戻れます。",
      ),
    );
    const join = this.joinPanel
      ? this.joinPanel.el
      : h("section", { class: "card" }, h("h2", null, "開発モード"), h("p", null, "同じブラウザで play.html?t=bc を開くと参加します。"), h("button", { onclick: () => window.open(`play.html?t=bc&room=${encodeURIComponent(this.cfg.room)}`, "_blank", "width=420,height=760") }, "コントローラのタブを開く"));
    this.main.append(h("div", { class: "lobby" }, side, join));
    this.renderPlayers();
  }

  renderPlayers(): void {
    const list = this.session.list();
    this.count.textContent = `${list.length} / ${this.session.maxPlayers} 人`;
    this.joinPanel?.setFull(this.session.isFull);
    clear(this.playersEl);
    const now = performance.now();
    for (const p of list) this.playersEl.append(playerCard(p, { holdMs: this.cfg.holdMs, now, onKick: (x: HostPlayer) => this.session.kick(x) }));
    if (!list.length) this.playersEl.append(h("div", { class: "empty-slot" }, "まだ誰もいません"));
  }

  private flashTimer: ReturnType<typeof setTimeout> | null = null;
  flash(text: string): void {
    this.notice.textContent = text;
    this.notice.classList.remove("hidden");
    if (this.flashTimer) clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => this.notice.classList.add("hidden"), 4000);
  }
}
