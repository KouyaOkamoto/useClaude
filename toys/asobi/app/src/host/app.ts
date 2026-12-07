// 親機アプリの枠組み：通信路の受付・セッション・画面遷移
//   ゲーム選択（home）→ ロビー（lobby）→ ゲーム（game）→ 結果（result）→ ロビー
import { BUILD_ID, type AsobiConfig } from "../core/config";
import type { GameModule, GameResult } from "../core/game/types";
import type { Expression } from "../core/avatar/parts";
import { HostSession, type HostPlayer } from "../core/session/host-session";
import { BroadcastChannelAcceptor } from "../core/transport/broadcast";
import type { TransportAcceptor } from "../core/transport/types";
import type { UiScreen } from "../core/ui/types";
import { add, clear, h } from "../core/ui/dom";
import { sound } from "../core/util/sound";
import { wakeLock } from "../core/util/wakelock";
import { toggleFullscreen } from "../core/util/device";
import { GAMES, findGame } from "../games/registry";
import { GameRunner } from "./game-runner";
import { JoinPanel } from "./join-panel";
import { playerCard } from "./player-card";
import { renderAvatar } from "../core/avatar/render";
import { HostDiagnostics } from "./diagnostics";

type Screen = "home" | "lobby" | "game" | "result";

export class HostApp {
  readonly session: HostSession;
  readonly acceptor: TransportAcceptor;
  readonly joinPanel: JoinPanel | null = null;
  readonly el = h("div", { class: "host-shell" });
  private readonly bar = h("header", { class: "host-bar" });
  private readonly main = h("main", { class: "host-main" });
  private readonly count = h("span", { class: "count", "data-testid": "player-count" });
  private readonly playersEl = h("div", { class: "players", "data-testid": "players" });
  private readonly chips = h("div", { class: "chips" });
  private readonly notice = h("div", { class: "notice hidden", role: "status" });
  private readonly gameRoot = h("div", { class: "game-root", "data-testid": "game-root" });
  private readonly joinModal = h("div", { class: "modal hidden" });
  private screen: Screen = "home";
  private game: GameModule | null = null;
  private runner: GameRunner | null = null;
  private result: GameResult | null = null;
  readonly diagnostics: HostDiagnostics;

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
      this.flash(`${p.name} さんが${r === "expired" ? "（時間切れで）" : r === "kicked" ? "（退出させられて）" : ""}退室しました`);
    });
    this.session.rejected.on((_, m) => this.flash(`参加を断りました：${m}`));
    this.session.rosterChanged.on(() => this.refreshPlayers());
    this.session.statusChanged.on(() => this.refreshPlayers());
    this.session.start();
    setInterval(() => this.session.list().some((p) => p.status === "disconnected") && this.refreshPlayers(), 1000);

    this.diagnostics = new HostDiagnostics(this.session, this.joinPanel);
    this.el.append(this.bar, this.main, this.joinModal, this.diagnostics.el);
    this.joinModal.addEventListener("click", (e) => e.target === this.joinModal && this.closeJoinModal());
    sound.unlockOnFirstGesture();
    void wakeLock.enable();

    const last = findGame(sessionStorage.getItem("asobi.lastGame") ?? "");
    if (last) this.openLobby(last);
    else this.go("home");
  }

  // ---------------------------------------------------------------- 画面遷移

  private go(s: Screen): void {
    this.screen = s;
    this.renderBar();
    clear(this.main);
    if (s === "home") this.renderHome();
    else if (s === "lobby") this.renderLobby();
    else if (s === "game") this.main.append(this.gameRoot);
    else if (s === "result") this.renderResult();
    // ゲーム中・結果はカメラを止めておく（参加受付を開いたときだけ動かす）
    if (s === "lobby") this.joinPanel?.resumeCamera();
    else if (this.joinModal.classList.contains("hidden")) this.joinPanel?.pauseCamera();
    this.refreshPlayers();
  }

  openLobby(game: GameModule): void {
    this.game = game;
    sessionStorage.setItem("asobi.lastGame", game.meta.id);
    for (const p of this.session.list()) this.session.setUi(p, null);
    this.go("lobby");
  }

  private async startGame(): Promise<void> {
    if (!this.game) return;
    const runner = new GameRunner(this.game, this.session, this.gameRoot, (r) => this.showResult(r));
    this.runner = runner;
    // ゲーム中に入ってきた人は、途中参加できるゲームなら参加、そうでなければ観戦（待機画面）になる（GameRunner）
    this.go("game");
    sound.play("go");
    try {
      await runner.start();
    } catch (e) {
      console.error(e);
      this.flash(`ゲームを始められませんでした: ${(e as Error).message}`);
      this.abortGame();
    }
  }

  abortGame(): void {
    this.runner?.stop();
    this.runner = null;
    this.result = null;
    if (this.game) this.openLobby(this.game);
  }

  private showResult(r: GameResult): void {
    this.runner = null;
    this.result = r;
    sound.play("win");
    const rankOf = new Map(r.ranking?.map((x, i) => [x.player, i]) ?? []);
    for (const p of this.session.list()) {
      const i = rankOf.get(p.id);
      const body: UiScreen["body"] = [{ type: "message", text: r.title ?? "結果", size: "m" }];
      if (i != null) {
        const e = r.ranking![i];
        const rank = e.rank ?? i + 1;
        body.push({ type: "avatar", expression: resultExpression(r, i), size: "m" });
        body.push({ type: "message", text: r.winner === p.id ? "優勝！" : `${rank} 位`, size: "xl", tone: rank === 1 ? "primary" : "normal" });
        const score = e.score;
        if (score != null) body.push({ type: "message", text: String(score), size: "l" });
      }
      if (r.message) body.push({ type: "message", text: r.message, size: "s" });
      body.push({ type: "message", text: "親機の画面を見てください", size: "s" });
      this.session.setUi(p, { key: "result", body });
    }
    this.go("result");
  }

  // ---------------------------------------------------------------- 描画

  private renderBar(): void {
    clear(this.bar);
    const inGame = this.screen === "game";
    add(
      this.bar,
      this.screen === "home" ? h("a", { class: "back", href: "./", title: "遊び大全のトップへ" }, "←") : h("button", { class: "back-btn", onclick: () => this.confirmHome() }, "← ゲーム選択"),
      h("h1", null, this.screen === "home" || !this.game ? "遊び大全" : `${this.game.meta.icon ?? ""} ${this.game.meta.name}`),
      this.count,
      inGame ? this.chips : null,
      h("span", { class: "spacer" }),
      this.cfg.transport === "bc" ? h("span", { class: "muted small" }, `開発モード（タブ間 room=${this.cfg.room}）`) : null,
      this.screen !== "lobby" ? h("button", { onclick: () => this.openJoinModal(), "data-testid": "open-join" }, "＋ 参加 / 再接続") : null,
      inGame ? h("button", { onclick: () => confirm("ゲームを中断してロビーに戻りますか？") && this.abortGame() }, "中断") : null,
      h("button", { onclick: () => this.diagnostics.open(), "data-testid": "open-diag" }, "診断"),
      h("button", { onclick: () => toggleFullscreen() }, "全画面"),
    );
  }

  private confirmHome(): void {
    if (this.screen === "game" && !confirm("ゲームを中断しますか？")) return;
    this.runner?.stop();
    this.runner = null;
    for (const p of this.session.list()) this.session.setUi(p, null);
    sessionStorage.removeItem("asobi.lastGame");
    this.go("home");
  }

  private renderHome(): void {
    const grid = h("div", { class: "game-grid", "data-testid": "games" });
    for (const g of GAMES) {
      grid.append(
        h(
          "button",
          { class: `game-card${g.meta.sample ? " sample" : ""}`, "data-game": g.meta.id, onclick: () => this.openLobby(g) },
          h("div", { class: "gc-icon" }, g.meta.icon ?? "🎲"),
          h("div", { class: "gc-name" }, g.meta.name),
          h("div", { class: "gc-desc" }, g.meta.description),
          h("div", { class: "gc-players" }, `${g.meta.minPlayers}〜${g.meta.maxPlayers} 人${g.meta.sample ? " ・ 動作確認用" : ""}`),
        ),
      );
    }
    add(
      this.main,
      this.notice,
      h("h2", null, "ゲームを選ぶ"),
      GAMES.length ? grid : h("p", { class: "muted" }, "ゲームがまだありません"),
      h("h2", null, "参加中"),
      this.playersEl,
    );
  }

  private renderLobby(): void {
    const g = this.game!;
    const startBtn = h("button", { class: "primary big", "data-testid": "start", onclick: () => this.startGame() }, "ゲーム開始");
    const why = h("div", { class: "muted", "data-testid": "start-why" });
    const updateStart = () => {
      const n = this.session.active().length;
      const ok = n >= g.meta.minPlayers && n <= g.meta.maxPlayers;
      startBtn.disabled = !ok;
      why.textContent = n < g.meta.minPlayers ? `あと ${g.meta.minPlayers - n} 人必要です` : n > g.meta.maxPlayers ? `このゲームは ${g.meta.maxPlayers} 人までです` : "";
    };
    this.updateStart = updateStart;
    const side = h(
      "div",
      { class: "lobby-side" },
      h("div", { class: "card lobby-game" }, h("div", { class: "lg-name" }, `${g.meta.icon ?? "🎲"} ${g.meta.name}`), h("div", { class: "muted" }, g.meta.description), h("div", { class: "muted" }, `${g.meta.minPlayers}〜${g.meta.maxPlayers} 人`), startBtn, why),
      this.notice,
      h("h2", null, "プレイヤー"),
      this.playersEl,
      h("p", { class: "muted small" }, "スマホがスリープなどで切れても、枠はしばらく残ります。スマホの画面から親機の QR をもう一度読むと、同じプレイヤーとして戻れます。"),
    );
    const join = this.joinPanel ? this.joinPanel.el : this.devJoinCard();
    this.main.append(h("div", { class: "lobby" }, side, join));
    updateStart();
  }
  private updateStart: (() => void) | null = null;

  private devJoinCard(): HTMLElement {
    return h(
      "section",
      { class: "card" },
      h("h2", null, "開発モード"),
      h("p", null, "同じブラウザで play.html?t=bc を開くと参加します。"),
      h("button", { onclick: () => window.open(`play.html?t=bc&room=${encodeURIComponent(this.cfg.room)}`, "_blank", "width=420,height=760") }, "コントローラのタブを開く"),
    );
  }

  private renderResult(): void {
    const r = this.result!;
    const winner = r.winner ? this.session.players.get(r.winner) : undefined;
    const list = h("ol", { class: "ranking", "data-testid": "ranking" });
    (r.ranking ?? []).forEach((x, i) => {
      const p = this.session.players.get(x.player);
      const face = p ? renderAvatar(p.avatar, { size: 44, color: p.color, expression: resultExpression(r, i), title: p.name }) : "👤";
      list.append(
        h("li", { style: p ? `--pc:${p.color}` : null, value: x.rank ?? i + 1 }, h("span", { class: "rk-icon" }, face), h("span", { class: "rk-name" }, p?.name ?? "（退室）"), x.score != null ? h("span", { class: "rk-score" }, String(x.score)) : null, x.note ? h("span", { class: "muted" }, x.note) : null),
      );
    });
    add(
      this.main,
      h(
        "section",
        { class: "result card" },
        h("h2", null, r.title ?? "結果"),
        winner ? h("div", { class: "result-winner", style: `--pc:${winner.color}`, "data-testid": "result-winner" }, renderAvatar(winner.avatar, { size: 160, color: winner.color, expression: "joy", title: winner.name }), h("div", { class: "rw-name" }, `🏆 ${winner.name}`)) : null,
        r.ranking?.length ? list : null,
        r.message ? h("p", null, r.message) : null,
        h("div", { class: "result-buttons" }, h("button", { class: "primary big", "data-testid": "to-lobby", onclick: () => this.openLobby(this.game!) }, "ロビーに戻る"), h("button", { class: "big", onclick: () => this.confirmHome() }, "ほかのゲームを選ぶ")),
      ),
    );
  }

  private refreshPlayers(): void {
    const list = this.session.list();
    this.count.textContent = `${list.length} / ${this.session.maxPlayers} 人`;
    this.joinPanel?.setFull(this.session.isFull);
    this.joinPanel?.updateNext();
    clear(this.playersEl);
    const now = performance.now();
    for (const p of list) {
      const extra = this.runner && !this.runner.isParticipant(p) ? "（観戦中）" : null;
      this.playersEl.append(playerCard(p, { holdMs: this.cfg.holdMs, now, extra, onKick: (x: HostPlayer) => this.session.kick(x) }));
    }
    if (!list.length) this.playersEl.append(h("div", { class: "empty-slot" }, "まだ誰もいません"));
    // ゲーム中の上部バー：状態だけの小さな表示
    clear(this.chips);
    for (const p of list) this.chips.append(h("span", { class: `chip ${p.status}`, style: `--pc:${p.color}`, title: `${p.name}：${p.status}` }, renderAvatar(p.avatar, { size: 30, color: p.color })));
    if (this.screen === "lobby") this.updateStart?.();
  }

  // ---------------------------------------------------------------- 参加受付のモーダル

  openJoinModal(): void {
    clear(this.joinModal);
    const box = h("div", { class: "modal-box" }, h("div", { class: "modal-head" }, h("h2", null, "参加 / 再接続"), h("button", { onclick: () => this.closeJoinModal() }, "閉じる")));
    box.append(this.joinPanel ? this.joinPanel.el : this.devJoinCard(), this.playersEl);
    this.joinModal.append(box);
    this.joinModal.classList.remove("hidden");
    this.joinPanel?.resumeCamera();
    this.refreshPlayers();
  }

  closeJoinModal(): void {
    this.joinModal.classList.add("hidden");
    if (this.screen !== "lobby") this.joinPanel?.pauseCamera();
    this.go(this.screen === "game" ? "game" : this.screen);
  }

  private flashTimer: ReturnType<typeof setTimeout> | null = null;
  flash(text: string): void {
    this.notice.textContent = text;
    this.notice.classList.remove("hidden");
    if (this.flashTimer) clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => this.notice.classList.add("hidden"), 4000);
  }
}

/** 結果の表情：指定があればそれ、無ければ 1 位（同順位含む）は喜び */
function resultExpression(r: GameResult, i: number): Expression {
  const e = r.ranking![i];
  return e.expression ?? ((e.rank ?? i + 1) === 1 ? "joy" : "normal");
}
