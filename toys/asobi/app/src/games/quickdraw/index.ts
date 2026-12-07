// 早撃ち勝負：親機の画面に人影が出て、少し経つと一般人か不審者かが分かる。不審者を誰よりも早く撃つ。
//   全員一緒モード：本戦 N 回の合計で勝者。並んだら並んだ人だけで再戦
//   トーナメント：1 対 1。対戦表はランダム生成と手動の入れ替え。N 回勝負、同点ならサドンデス
//
// 人影と正体は親機の画面だけに出す。スマホは撃つボタンだけで、解禁の瞬間には何も送らない（画面も音も）。
// 撃った時刻はスマホの時刻を基盤のクロック補正で親機の時刻に直して判定する（round.ts）。
// 進行は親機の状態機械（phase）で、tick（requestAnimationFrame）ごとに進める。
import type { GameInput, GameModule, GamePlayer, HostGame, HostGameContext, ResultEntry } from "../../core/game/types";
import type { Expression } from "../../core/avatar/parts";
import type { UiNode, UiScreen } from "../../core/ui/types";
import { clear, h } from "../../core/ui/dom";
import { FreeForAll } from "./free-for-all";
import { POSES, figureSvg, starsSvg, zapSvg } from "./figures";
import { Round, graceFor, type Identity, type PlayerId, type RoundResult, type ShotRecord } from "./round";
import { SETTING_LIMITS, loadSettings, normalizeSettings, saveSettings, type QuickdrawSettings } from "./settings";
import { Tournament, randomSlots, type Match } from "./tournament";
import "./quickdraw.css";

type Mode = "ffa" | "tournament";

/**
 * setup：モードと設定 / bracket：対戦表の編集 / matchIntro：次の試合の紹介 /
 * prep：回の準備（時計合わせ・「構えて」） / live：人影〜解禁〜判定 / roundResult：回の結果 /
 * paused：トーナメントで試合の人が切断中 / final：終わり
 */
type Phase = "setup" | "bracket" | "matchIntro" | "prep" | "live" | "roundResult" | "paused" | "final";

/** いまの回（人影の予定と表示の状態） */
interface Stage {
  round: Round;
  shooters: PlayerId[];
  /** 次の人影を出す時刻 */
  nextAppearAt: number | null;
  identity: Identity | null;
  pose: number;
  revealPlannedAt: number | null;
  exitPlannedAt: number | null;
  view: "none" | "silhouette" | "revealed";
}

const PREP_MS = 1600;
const GAP_MS = 700;
const RESULT_MS = 4200;
const INTRO_MS = 3500;
const CLOCK_WAIT_MS = 5000;

const KIND_TEXT: Record<ShotRecord["kind"], string> = { hit: "命中！", slow: "命中（遅かった）", misfire: "誤射！", flying: "フライング！", late: "遅すぎ" };

export class Quickdraw implements HostGame {
  private ctx!: HostGameContext;
  settings: QuickdrawSettings = loadSettings();
  mode: Mode = "ffa";
  phase: Phase = "setup";
  ffa: FreeForAll | null = null;
  tour: Tournament | null = null;
  stage: Stage | null = null;
  /** 回の結果（表示用） */
  lastResult: RoundResult | null = null;
  private phaseUntil = 0;
  private prepStartedAt = 0;
  private pausedSince: number | null = null;
  /** 全体の最速の反応時間（結果の表示用） */
  private best = new Map<PlayerId, number>();
  private readonly el = h("div", { class: "qd" });
  private readonly stageEl = h("div", { class: "qd-stage", "data-testid": "qd-stage" });
  private readonly figureEl = h("div", { class: "qd-figure" });
  private readonly bannerEl = h("div", { class: "qd-banner" });
  private readonly hitterEl = h("div", { class: "qd-hitter" });
  private readonly feedEl = h("ul", { class: "qd-feed", "data-testid": "qd-feed" });
  private readonly headEl = h("div", { class: "qd-head" });
  private readonly sideEl = h("div", { class: "qd-side" });
  private readonly overlayEl = h("div", { class: "qd-overlay hidden", "data-testid": "qd-round-result" });
  /** テスト用：乱数（差し替えられる） */
  rand: () => number = Math.random;

  // ---------------------------------------------------------------- ライフサイクル

  init(ctx: HostGameContext): void {
    this.ctx = ctx;
    ctx.root.append(this.el);
    this.stageEl.append(this.figureEl, this.hitterEl, this.bannerEl);
    (window as unknown as { asobiQuickdraw?: Quickdraw }).asobiQuickdraw = this;
    this.showSetup();
  }

  dispose(): void {
    delete (window as unknown as { asobiQuickdraw?: Quickdraw }).asobiQuickdraw;
  }

  private get players(): GamePlayer[] {
    return this.ctx.players();
  }

  private name(id: PlayerId): string {
    return this.ctx.player(id)?.name ?? "（退室）";
  }

  private connected(id: PlayerId): boolean {
    return this.ctx.player(id)?.status === "connected";
  }

  private avatar(id: PlayerId, size: number, expression: Expression = "normal"): Node {
    const p = this.ctx.player(id);
    return p ? this.ctx.avatar(p, { size, expression }) : h("span", { class: "qd-gone" }, "👤");
  }

  // ---------------------------------------------------------------- 準備（モード・設定・対戦表）

  private showSetup(): void {
    this.phase = "setup";
    this.ctx.setUi("all", waitScreen("親機で準備中です"));
    const settings = h("details", { class: "qd-settings card" }, h("summary", null, "設定"), this.settingsForm());
    const n = this.players.length;
    clear(this.el);
    this.el.append(
      h(
        "section",
        { class: "qd-setup" },
        h("h2", null, "🔫 早撃ち勝負"),
        h("p", { class: "muted" }, "人影の正体が分かったら、不審者だけを誰よりも早く撃つ。一般人を撃つと誤射、正体が分かる前に撃つとフライング（どちらも -1 点）。"),
        h(
          "div",
          { class: "qd-modes" },
          h("button", { class: "qd-mode primary", "data-testid": "qd-mode-ffa", onclick: () => this.startFfa() }, h("b", null, "全員一緒モード"), h("span", null, `${n} 人で本戦 ${this.settings.rounds} 回。1 位が並んだら再戦`)),
          h(
            "button",
            { class: "qd-mode", "data-testid": "qd-mode-tournament", disabled: n < 2, onclick: () => this.showBracket(randomSlots(this.players.map((p) => p.id), this.rand)) },
            h("b", null, "トーナメント"),
            h("span", null, n < 2 ? "2 人以上で遊べます" : `1 対 1・${this.settings.rounds} 回勝負。同点ならサドンデス`),
          ),
        ),
        settings,
      ),
    );
  }

  private settingsForm(): HTMLElement {
    const form = h("div", { class: "qd-form" });
    for (const key of Object.keys(SETTING_LIMITS) as (keyof QuickdrawSettings)[]) {
      const lim = SETTING_LIMITS[key];
      const scale = lim.unit === "s" ? 1000 : lim.unit === "%" ? 0.01 : 1;
      const input = h("input", { type: "number", min: lim.min / scale, max: lim.max / scale, step: lim.step / scale, value: Math.round((this.settings[key] / scale) * 100) / 100, "data-setting": key });
      input.addEventListener("change", () => {
        this.settings = normalizeSettings({ ...this.settings, [key]: Number(input.value) * scale });
        saveSettings(this.settings);
        input.value = String(Math.round((this.settings[key] / scale) * 100) / 100);
      });
      form.append(h("label", null, h("span", null, lim.label), h("span", { class: "qd-input" }, input, lim.unit === "s" ? "秒" : lim.unit === "%" ? "%" : "回")));
    }
    form.append(
      h("button", { class: "small", onclick: () => ((this.settings = normalizeSettings(null)), saveSettings(this.settings), this.showSetup()) }, "初期値に戻す"),
    );
    return form;
  }

  private showBracket(slots: (PlayerId | null)[]): void {
    this.phase = "bracket";
    this.mode = "tournament";
    this.tour = new Tournament(slots, this.settings.rounds);
    this.renderBracketEditor();
  }

  private selectedSlot: number | null = null;
  private renderBracketEditor(): void {
    const t = this.tour!;
    const list = h("div", { class: "qd-slots", "data-testid": "qd-slots" });
    for (let i = 0; i < t.slots.length; i += 2) {
      const pair = h("div", { class: "qd-pair" });
      for (const j of [i, i + 1]) {
        const id = t.slots[j];
        pair.append(
          h(
            "button",
            {
              class: `qd-slot${this.selectedSlot === j ? " on" : ""}${id ? "" : " bye"}`,
              "data-slot": j,
              onclick: () => {
                if (this.selectedSlot == null) this.selectedSlot = j;
                else {
                  if (!t.swap(this.selectedSlot, j) && this.selectedSlot !== j) this.flashNote("その入れ替えはできません（シード同士の試合になります）");
                  this.selectedSlot = null;
                }
                this.renderBracketEditor();
              },
            },
            id ? this.avatar(id, 36) : null,
            h("span", null, id ? this.name(id) : "シード（不戦勝）"),
          ),
        );
        if (j === i) pair.append(h("span", { class: "qd-vs" }, "vs"));
      }
      list.append(pair);
    }
    clear(this.el);
    this.el.append(
      h(
        "section",
        { class: "qd-setup" },
        h("h2", null, "対戦表を組む"),
        h("p", { class: "muted" }, "2 つの枠を順にタップすると入れ替わります。人数が 2 の累乗でないときは、シード（不戦勝）が自動で入ります。"),
        list,
        h("p", { class: "qd-note muted" }),
        h(
          "div",
          { class: "qd-buttons" },
          h("button", { onclick: () => ((this.selectedSlot = null), this.showBracket(randomSlots(this.players.map((p) => p.id), this.rand))) }, "🎲 ランダムに組み直す"),
          h("button", { class: "primary big", "data-testid": "qd-start-tournament", onclick: () => this.startTournament() }, "トーナメント開始"),
          h("button", { onclick: () => this.showSetup() }, "戻る"),
        ),
      ),
    );
  }

  private flashNote(text: string): void {
    queueMicrotask(() => {
      const n = this.el.querySelector(".qd-note");
      if (n) n.textContent = text;
    });
  }

  // ---------------------------------------------------------------- 進行の入口

  private buildPlayScreen(): void {
    clear(this.el);
    this.el.append(this.headEl, h("div", { class: "qd-main" }, this.stageEl, this.sideEl), this.overlayEl);
  }

  startFfa(): void {
    this.mode = "ffa";
    this.ffa = new FreeForAll(this.players.map((p) => p.id), this.settings.rounds);
    this.buildPlayScreen();
    this.startPrep();
  }

  startTournament(): void {
    const t = this.tour!;
    t.start();
    this.buildPlayScreen();
    this.nextMatch();
  }

  /** 次の試合の紹介（無ければ最終結果） */
  private nextMatch(): void {
    const t = this.tour!;
    const m = t.current();
    if (!m) return this.finish();
    this.phase = "matchIntro";
    this.phaseUntil = this.ctx.now() + INTRO_MS;
    this.stage = null;
    this.setScene("none");
    this.hitterEl.replaceChildren();
    clear(this.feedEl);
    this.bannerEl.replaceChildren(h("div", { class: "qd-intro" }, h("div", null, roundName(m.round, t.roundCount)), h("div", { class: "qd-vsline" }, this.avatar(m.a!, 72), h("b", null, this.name(m.a!)), h("span", null, "vs"), h("b", null, this.name(m.b!)), this.avatar(m.b!, 72))));
    this.renderHead();
    this.renderSide();
    this.overlayEl.classList.add("hidden");
    this.sendSpectators();
    for (const id of [m.a!, m.b!]) this.ctx.setUi(this.gp(id), waitScreen(`次はあなたの試合です\n${this.name(m.a!)} vs ${this.name(m.b!)}`));
  }

  private gp(id: PlayerId): GamePlayer {
    return this.ctx.player(id)!;
  }

  /** この回に出る人（切断中の人は除く） */
  private plannedShooters(): PlayerId[] {
    if (this.mode === "ffa") return this.ffa!.shooters.filter((id) => this.connected(id));
    const m = this.tour!.current();
    return m ? [m.a!, m.b!].filter((id) => this.connected(id)) : [];
  }

  /** 回の準備：時計合わせを待ち、撃つボタンを配って「構えて」 */
  private startPrep(): void {
    this.phase = "prep";
    this.stage = null;
    this.prepStartedAt = this.ctx.now();
    this.phaseUntil = 0;
    this.overlayEl.classList.add("hidden");
    clear(this.feedEl);
    this.hitterEl.replaceChildren();
    this.setScene("none");
    this.bannerEl.replaceChildren(h("div", { class: "qd-ready" }, this.roundLabel(), h("div", { class: "qd-sub" }, "時計を合わせています…")));
    this.renderHead();
    this.renderSide();
    this.sendSpectators();
  }

  private roundLabel(): string {
    if (this.mode === "ffa") return this.ffa!.label;
    const t = this.tour!;
    const m = t.current()!;
    return t.inSudden(m) ? `サドンデス ${m.sudden.length + 1} 回目` : `第 ${m.played + 1} 回（${t.matchRounds} 回勝負）`;
  }

  /** 準備ができたら回を始める */
  private beginRound(shooters: PlayerId[]): void {
    const now = this.ctx.now();
    const grace = graceFor(shooters.map((id) => this.ctx.rtt(this.gp(id))));
    const round = new Round(shooters, { graceMs: grace, suspectTimeoutMs: this.settings.suspectTimeoutMs }, now);
    this.stage = { round, shooters, nextAppearAt: now + PREP_MS, identity: null, pose: 0, revealPlannedAt: null, exitPlannedAt: null, view: "none" };
    this.phase = "live";
    this.bannerEl.replaceChildren(h("div", { class: "qd-ready" }, this.roundLabel(), h("div", { class: "qd-sub" }, "構えて…")));
    for (const id of shooters) this.ctx.setUi(this.gp(id), shootScreen(this.gp(id)));
    this.renderHead();
  }

  // ---------------------------------------------------------------- 毎フレーム

  tick(_dt: number, now: number): void {
    switch (this.phase) {
      case "matchIntro":
        if (now >= this.phaseUntil) this.startPrep();
        return;
      case "prep":
        return this.tickPrep(now);
      case "live":
        return this.tickLive(now);
      case "roundResult":
        if (now >= this.phaseUntil) this.afterRound();
        return;
      case "paused":
        return this.tickPaused(now);
    }
  }

  private tickPrep(now: number): void {
    // トーナメント：試合の人が切断していたら一時停止
    if (this.mode === "tournament") {
      const m = this.tour!.current()!;
      if (![m.a!, m.b!].every((id) => this.connected(id))) return this.pause(now);
    }
    const shooters = this.plannedShooters();
    if (!shooters.length) {
      this.bannerEl.replaceChildren(h("div", { class: "qd-ready" }, this.roundLabel(), h("div", { class: "qd-sub" }, "撃てる人がいません（切断中）。戻るのを待っています")));
      return;
    }
    // 全員のクロック補正がそろうまで待つ（そろわない人は CLOCK_WAIT_MS 後にこの回だけ外す）
    const synced = shooters.filter((id) => this.ctx.clock(this.gp(id)).offset != null);
    if (synced.length < shooters.length && now - this.prepStartedAt < CLOCK_WAIT_MS) return;
    if (!synced.length) return;
    this.beginRound(synced);
  }

  private tickLive(now: number): void {
    const s = this.stage!;
    const r = s.round;
    if (!r.closed) {
      if (s.view === "none" && s.nextAppearAt != null && now >= s.nextAppearAt) this.appear(now);
      else if (s.view === "silhouette" && s.revealPlannedAt != null && now >= s.revealPlannedAt) this.reveal(now);
      else if (s.view === "revealed" && s.identity === "civilian" && s.exitPlannedAt != null && now >= s.exitPlannedAt) this.exitFigure(now);
    }
    const res = r.update(now);
    if (res) this.finishRound(res);
  }

  private appear(now: number): void {
    const s = this.stage!;
    const st = this.settings;
    s.identity = this.rand() < st.civilianRate ? "civilian" : "suspect";
    s.pose = Math.floor(this.rand() * POSES);
    s.round.appear(s.identity, now);
    s.revealPlannedAt = now + st.waitMinMs + this.rand() * (st.waitMaxMs - st.waitMinMs);
    s.exitPlannedAt = null;
    s.nextAppearAt = null;
    s.view = "silhouette";
    this.bannerEl.replaceChildren();
    this.setScene("silhouette");
  }

  /** 解禁：正体を描いたフレームの時刻を記録する。スマホには何も送らない・音も鳴らさない */
  private reveal(now: number): void {
    const s = this.stage!;
    s.view = "revealed";
    this.setScene(s.identity!);
    s.round.reveal(now);
    if (s.identity === "civilian") s.exitPlannedAt = now + this.settings.civilianStayMs;
  }

  private exitFigure(now: number): void {
    const s = this.stage!;
    s.round.exit(now);
    s.view = "none";
    s.identity = null;
    s.nextAppearAt = now + GAP_MS;
    this.setScene("none");
  }

  private setScene(kind: "none" | "silhouette" | Identity, zapped = false): void {
    const s = this.stage;
    this.figureEl.className = `qd-figure ${kind}${zapped ? " zapped" : ""}`;
    this.figureEl.dataset.kind = kind;
    this.figureEl.innerHTML = kind === "none" ? "" : figureSvg(kind, s?.pose ?? 0, zapped) + (zapped ? zapSvg() + starsSvg() : "");
  }

  // ---------------------------------------------------------------- 撃つ

  onInput(i: GameInput): void {
    if (i.event.kind !== "press" || i.event.id !== "shoot") return;
    if (this.phase !== "live" || !this.stage || i.hostAt == null) return;
    const s = this.stage;
    const wasClosed = s.round.closed;
    const shot = s.round.shoot(i.player.id, i.hostAt, i.receivedAt);
    if (!shot) return;
    const p = i.player;
    if (shot.kind === "flying" || shot.kind === "misfire") {
      this.ctx.sound(shot.kind === "flying" ? "foul" : "miss");
      this.ctx.setUi(p, lockedScreen(p, KIND_TEXT[shot.kind], "この回は撃てません"));
      this.feed(shot);
      if (shot.kind === "misfire") this.figureEl.classList.add("shocked");
    } else if (shot.kind === "hit" && !wasClosed) {
      // 最初の命中：不審者がビリビリ。勝者は押した時刻で、猶予の後に決まる。全員の入力を締め切る
      this.ctx.sound("zap");
      this.setScene("suspect", true);
      for (const id of s.shooters) if (s.round.shots.every((x) => x.player !== id || x.kind === "hit")) this.ctx.setUi(this.gp(id), lockedScreen(this.gp(id), "締め切り", "判定中…"));
    }
  }

  private feed(shot: ShotRecord): void {
    const ms = shot.reaction != null ? ` ${Math.round(shot.reaction)}ms` : "";
    this.feedEl.prepend(h("li", { class: `qd-feed-item ${shot.kind}`, style: `--pc:${this.ctx.player(shot.player)?.color ?? "#999"}` }, this.avatar(shot.player, 32, "sad"), h("b", null, this.name(shot.player)), h("span", null, KIND_TEXT[shot.kind] + ms)));
  }

  // ---------------------------------------------------------------- 回の終わり

  private finishRound(res: RoundResult): void {
    const s = this.stage!;
    this.lastResult = res;
    for (const shot of res.shots) if ((shot.kind === "hit" || shot.kind === "slow") && shot.reaction != null) this.best.set(shot.player, Math.min(this.best.get(shot.player) ?? Infinity, shot.reaction));
    // 進行の記録
    let matchWinner: PlayerId | null = null;
    if (this.mode === "ffa") this.ffa!.apply(res);
    else {
      const m = this.tour!.current()!;
      matchWinner = this.tour!.apply(m, res.points);
      if (matchWinner) {
        this.lastMatchDecided = m;
        this.matchDecided = true;
      }
    }
    // 親機の表示
    if (res.end === "hit") {
      this.setScene("suspect", true);
      this.figureEl.classList.add("down");
      const w = res.winners[0];
      const shot = res.shots.find((x) => x.player === w)!;
      this.hitterEl.replaceChildren(h("div", { class: "qd-hit-card", style: `--pc:${this.ctx.player(w)?.color}` }, ...res.winners.map((id) => this.avatar(id, 96, "joy")), h("b", null, res.winners.map((id) => this.name(id)).join("・")), h("span", { class: "qd-ms" }, `${Math.round(shot.reaction!)}ms`)));
    } else if (res.end === "timeout") {
      this.ctx.sound("ng");
      this.figureEl.classList.add("escape");
      this.bannerEl.replaceChildren(h("div", { class: "qd-ready" }, "逃げられた！", h("div", { class: "qd-sub" }, "誰も撃てませんでした")));
    } else {
      this.ctx.sound("ng");
      this.bannerEl.replaceChildren(h("div", { class: "qd-ready" }, "全員アウト", h("div", { class: "qd-sub" }, "撃てる人がいなくなりました")));
    }
    this.showRoundResult(res, s.shooters, matchWinner);
    // スマホ：自分の結果
    for (const id of s.shooters) {
      const p = this.ctx.player(id);
      if (p) this.ctx.setUi(p, this.resultScreen(p, res, matchWinner));
    }
    this.sendSpectators();
    this.renderHead();
    this.renderSide();
    this.phase = "roundResult";
    this.phaseUntil = this.ctx.now() + RESULT_MS + (matchWinner ? 1500 : 0);
  }

  private shotText(res: RoundResult, id: PlayerId): { text: string; ms: string; kind: string } {
    const shot = res.shots.find((x) => x.player === id);
    if (!shot) return { text: "撃たなかった", ms: "", kind: "none" };
    return { text: KIND_TEXT[shot.kind], ms: shot.reaction != null ? `${Math.round(shot.reaction)}ms` : "", kind: shot.kind };
  }

  private showRoundResult(res: RoundResult, shooters: PlayerId[], matchWinner: PlayerId | null): void {
    const title = res.end === "hit" ? `命中！ ${res.winners.map((id) => this.name(id)).join("・")}` : res.end === "timeout" ? "時間切れ（得点なし）" : "全員アウト";
    const rows = [...shooters].sort((a, b) => (res.points[b] ?? 0) - (res.points[a] ?? 0));
    const table = h("table", { class: "qd-result-table" });
    for (const id of rows) {
      const t = this.shotText(res, id);
      const pt = res.points[id] ?? 0;
      table.append(
        h(
          "tr",
          { class: t.kind, style: `--pc:${this.ctx.player(id)?.color ?? "#999"}`, "data-player": id },
          h("td", null, this.avatar(id, 44, res.winners.includes(id) ? "joy" : "sad")),
          h("td", { class: "qd-rn" }, this.name(id)),
          h("td", null, t.text),
          h("td", { class: "qd-ms" }, t.ms),
          h("td", { class: "qd-pt" }, pt > 0 ? `+${pt}` : String(pt)),
          h("td", { class: "qd-total" }, this.totalText(id)),
        ),
      );
    }
    const extra = matchWinner ? h("div", { class: "qd-match-winner" }, this.avatar(matchWinner, 64, "joy"), `${this.name(matchWinner)} の勝ち！`) : null;
    this.overlayEl.replaceChildren(h("div", { class: "qd-result-box" }, h("h3", null, title), table, extra));
    this.overlayEl.classList.remove("hidden");
  }

  private totalText(id: PlayerId): string {
    if (this.mode === "ffa") {
      const f = this.ffa!;
      const rm = f.rematches.at(-1);
      return rm?.has(id) && f.mainPlayed >= f.mainRounds ? `再戦 ${rm.get(id)}` : `合計 ${f.totals.get(id)}`;
    }
    const m = this.matchOf(id);
    if (!m) return "";
    const [mine, other] = m.a === id ? [m.scoreA, m.scoreB] : [m.scoreB, m.scoreA];
    return `試合 ${mine} - ${other}${m.sudden.length ? `（サドンデス ${m.sudden.length}）` : ""}`;
  }

  /** その人がいま（直前まで）戦っている試合 */
  private matchOf(id: PlayerId): Match | null {
    const all = this.tour!.rounds.flat().filter((m) => m.a === id || m.b === id);
    return all.find((m) => !m.winner) ?? all.at(-1) ?? null;
  }

  private resultScreen(p: GamePlayer, res: RoundResult, matchWinner: PlayerId | null): UiScreen {
    const t = this.shotText(res, p.id);
    const pt = res.points[p.id] ?? 0;
    const win = res.winners.includes(p.id);
    const body: UiNode[] = [
      { type: "avatar", expression: win ? "joy" : "sad", size: "s" },
      { type: "message", text: `${pt > 0 ? "+" : ""}${pt} ${t.text}`, size: "xl", tone: win ? "primary" : pt < 0 ? "danger" : "normal" },
    ];
    if (t.ms) body.push({ type: "message", text: t.ms, size: "l" });
    if (!win && res.end === "hit") body.push({ type: "message", text: `命中：${res.winners.map((id) => this.name(id)).join("・")}`, size: "s" });
    body.push({ type: "message", text: this.totalText(p.id), size: "m" });
    if (matchWinner) body.push({ type: "message", text: matchWinner === p.id ? "この試合に勝ちました！" : "この試合は負けました", size: "l", tone: matchWinner === p.id ? "success" : "normal" });
    return { key: `result`, accent: p.color, body };
  }

  /** 回の結果の後：次の回・次の試合・最終結果 */
  private afterRound(): void {
    if (this.mode === "ffa") {
      if (this.ffa!.phase === "done") return this.finish();
      return this.startPrep();
    }
    if (this.matchDecided || !this.tour!.current()) {
      this.matchDecided = false;
      return this.nextMatch();
    }
    this.startPrep();
  }

  /** 直前に決着した試合（見出しの表示用） */
  private lastMatchDecided: Match | null = null;
  /** 回の結果の後、次の試合に進む */
  private matchDecided = false;

  // ---------------------------------------------------------------- 切断・復帰

  onPlayerLeave(p: GamePlayer, reason: "disconnected" | "left"): void {
    const m = this.mode === "tournament" && this.tour?.started ? this.tour.current() : null;
    if (m && (m.a === p.id || m.b === p.id)) {
      // トーナメント：試合中の人が抜けたら、その回は無かったことにして一時停止（戻れば同じ回からやり直す）
      if (reason === "left") return this.decideMatch(m, m.a === p.id ? m.b! : m.a!, "forfeit");
      if (this.phase === "live" || this.phase === "prep") {
        this.stage = null;
        this.setScene("none");
        this.hitterEl.replaceChildren();
        const other = this.ctx.player(m.a === p.id ? m.b! : m.a!);
        if (other) this.ctx.setUi(other, waitScreen("相手の復帰を待っています"));
        this.pause(this.ctx.now());
      }
    } else this.stage?.round.setInactive(p.id);
    this.renderHead();
    this.renderSide();
  }

  onPlayerReturn(p: GamePlayer): void {
    // この回は不参加。次の回から
    if (this.phase === "live" && this.stage?.shooters.includes(p.id)) this.ctx.setUi(p, waitScreen("この回は不参加です。次の回から参加できます"));
    else if (this.phase === "paused") this.ctx.setUi(p, waitScreen("試合を再開します"));
    else if (this.phase === "setup" || this.phase === "bracket") this.ctx.setUi(p, waitScreen("親機で準備中です"));
    this.renderHead();
    this.renderSide();
  }

  private pause(now: number): void {
    this.phase = "paused";
    this.pausedSince = now;
    this.renderSide();
  }

  private tickPaused(now: number): void {
    const m = this.tour!.current();
    if (!m) return this.nextMatch();
    const absent = [m.a!, m.b!].filter((id) => !this.connected(id));
    if (!absent.length) {
      this.pausedSince = null;
      return this.startPrep();
    }
    const left = Math.max(0, this.settings.forfeitMs - (now - this.pausedSince!));
    this.bannerEl.replaceChildren(h("div", { class: "qd-ready" }, "一時停止", h("div", { class: "qd-sub" }, `${absent.map((id) => this.name(id)).join("・")} さんの復帰を待っています（あと ${Math.ceil(left / 1000)} 秒で不戦敗）`)));
    if (left <= 0 && absent.length === 1) this.decideMatch(m, m.a === absent[0] ? m.b! : m.a!, "forfeit");
  }

  /** 不戦敗・手動の判定で試合を決める */
  decideMatch(m: Match, winner: PlayerId, by: "forfeit" | "manual"): void {
    const t = this.tour!;
    const loser = m.a === winner ? m.b! : m.a!;
    if (by === "forfeit") t.forfeit(m, loser);
    else t.setWinner(m, winner);
    this.stage = null;
    this.pausedSince = null;
    this.overlayEl.replaceChildren(h("div", { class: "qd-result-box" }, h("h3", null, by === "forfeit" ? `${this.name(loser)} の不戦敗` : "親機の判定"), h("div", { class: "qd-match-winner" }, this.avatar(winner, 64, "joy"), `${this.name(winner)} の勝ち！`)));
    this.overlayEl.classList.remove("hidden");
    this.phase = "roundResult";
    this.phaseUntil = this.ctx.now() + 2500;
    this.lastMatchDecided = m;
    this.matchDecided = true;
    for (const id of [m.a!, m.b!]) {
      const p = this.ctx.player(id);
      if (p) this.ctx.setUi(p, waitScreen(id === winner ? "この試合に勝ちました（不戦勝・判定）" : "この試合は負けになりました"));
    }
    this.renderSide();
  }

  // ---------------------------------------------------------------- 観戦画面・見出し・横の欄

  /** 回に出ない人のスマホ：観戦画面 */
  private sendSpectators(): void {
    const shooters = new Set(this.stage?.shooters ?? this.plannedShooters());
    for (const p of this.players) {
      if (shooters.has(p.id)) continue;
      if (this.mode === "ffa") {
        const f = this.ffa!;
        if (f.phase === "rematch") this.ctx.setUi(p, waitScreen(`観戦中：再戦（${f.contenders.map((id) => this.name(id)).join("・")}）`));
        else this.ctx.setUi(p, waitScreen("次の回から参加できます"));
        continue;
      }
      const t = this.tour!;
      const m = t.current();
      const lines: string[] = [];
      if (m) lines.push(`試合中：${this.name(m.a!)} vs ${this.name(m.b!)}`);
      const next = t.nextFor(p.id);
      if (t.champion === p.id) lines.push("優勝！");
      else if (next) lines.push(next.before === 0 ? "次はあなたの試合です" : `あなたの次の試合：あと ${next.before} 試合後`);
      else {
        const lost = t.lostIn(p.id);
        lines.push(lost ? `${roundName(lost.round, t.roundCount)}で敗退しました` : "");
      }
      this.ctx.setUi(p, { key: "spectate", body: [{ type: "avatar", size: "s" }, ...lines.filter(Boolean).map((text, i): UiNode => ({ type: "message", text, size: i === 0 ? "m" : "l" })), { type: "message", text: "親機の画面を見てください", size: "s" }] });
    }
  }

  private renderHead(): void {
    clear(this.headEl);
    if (this.phase === "setup" || this.phase === "bracket") return;
    if (this.mode === "ffa") {
      const f = this.ffa!;
      const ids = f.phase === "rematch" ? f.contenders : f.players;
      this.headEl.append(
        h("div", { class: "qd-label" }, f.phase === "rematch" ? `再戦（${f.contenders.length} 人）` : f.label),
        h(
          "div",
          { class: "qd-scores", "data-testid": "qd-scores" },
          ...ids.map((id) =>
            h("div", { class: `qd-score${this.connected(id) ? "" : " away"}`, style: `--pc:${this.ctx.player(id)?.color ?? "#999"}`, "data-player": id }, this.avatar(id, 40), h("span", null, this.name(id)), h("b", null, String(f.phase === "rematch" ? (f.rematches.at(-1)?.get(id) ?? 0) : f.totals.get(id)))),
          ),
        ),
      );
    } else {
      const t = this.tour!;
      const m = t.current() ?? this.lastMatchDecided;
      if (!m || !m.a || !m.b) return;
      const side = (id: PlayerId, sc: number) => h("div", { class: `qd-score big${this.connected(id) ? "" : " away"}`, style: `--pc:${this.ctx.player(id)?.color ?? "#999"}`, "data-player": id }, this.avatar(id, 48), h("span", null, this.name(id)), h("b", null, String(sc)));
      this.headEl.append(h("div", { class: "qd-label" }, `${roundName(m.round, t.roundCount)}・${m.winner ? "決着" : this.roundLabel()}`), h("div", { class: "qd-scores", "data-testid": "qd-scores" }, side(m.a, m.scoreA), h("span", { class: "qd-vs" }, "vs"), side(m.b, m.scoreB)));
    }
  }

  private renderSide(): void {
    clear(this.sideEl);
    if (this.mode === "tournament" && this.tour?.started) {
      this.sideEl.append(this.bracketView());
      const m = this.tour.current();
      if (m && this.phase !== "final") {
        const manual = h(
          "details",
          { class: "qd-manual" },
          h("summary", null, "勝敗を手動で決める"),
          ...[m.a!, m.b!].map((id) => h("button", { onclick: () => confirm(`${this.name(id)} の勝ちにしますか？`) && this.decideMatch(m, id, "manual") }, `${this.name(id)} の勝ち`)),
        );
        this.sideEl.append(manual);
      }
    }
    this.sideEl.append(this.feedEl);
    const buttons = h("div", { class: "qd-buttons" });
    if (this.mode === "ffa" && this.ffa?.phase === "rematch") buttons.append(h("button", { onclick: () => confirm("再戦を打ち切って終わりますか？（勝者なし）") && (this.ffa!.abort(), this.finish()) }, "再戦を打ち切る"));
    buttons.append(h("button", { onclick: () => confirm("ゲームを終えて結果へ進みますか？") && this.finish(true) }, "終了して結果へ"));
    this.sideEl.append(buttons);
  }

  private bracketView(): HTMLElement {
    const t = this.tour!;
    const cur = t.current();
    const el = h("div", { class: "qd-bracket", "data-testid": "qd-bracket" });
    t.rounds.forEach((round, r) => {
      const col = h("div", { class: "qd-bcol" }, h("div", { class: "qd-bhead" }, roundName(r, t.roundCount)));
      for (const m of round) {
        const row = (id: PlayerId | null, sc: number) =>
          h("div", { class: `qd-brow${m.winner && m.winner === id ? " win" : ""}${m.winner && id && m.winner !== id ? " lose" : ""}`, style: id ? `--pc:${this.ctx.player(id)?.color ?? "#999"}` : null }, id ? this.avatar(id, 24) : null, h("span", null, id ? this.name(id) : m.round === 0 ? "シード" : "—"), h("b", null, m.a && m.b && (m.played || m.decidedBy === "play") ? String(sc) : ""));
        col.append(h("div", { class: `qd-bmatch${m === cur ? " now" : ""}` }, row(m.a, m.scoreA), row(m.b, m.scoreB), m.decidedBy === "forfeit" ? h("div", { class: "qd-bnote" }, "不戦敗") : m.decidedBy === "manual" ? h("div", { class: "qd-bnote" }, "判定") : m.sudden.length ? h("div", { class: "qd-bnote" }, `サドンデス ${m.sudden.length}`) : null));
      }
      el.append(col);
    });
    return el;
  }

  // ---------------------------------------------------------------- 最終結果

  private finish(early = false): void {
    if (this.phase === "final") return;
    this.phase = "final";
    this.stage = null;
    const bestNote = (id: PlayerId) => (this.best.has(id) ? `最速 ${Math.round(this.best.get(id)!)}ms` : undefined);
    if (this.mode === "ffa") {
      const f = this.ffa!;
      if (early && f.phase !== "done") f.abort();
      const st = f.standings();
      const ranking: ResultEntry[] = st.map((x) => ({
        player: x.player,
        score: `${x.total} 点`,
        rank: x.rank,
        note: [x.rematch.length ? `再戦 ${x.rematch.join(" / ")}` : "", bestNote(x.player) ?? ""].filter(Boolean).join("・") || undefined,
        expression: x.player === f.winner ? "joy" : "sad",
      }));
      this.ctx.end({ title: "早撃ち勝負（全員一緒）", winner: f.winner ?? undefined, ranking, message: f.winner ? undefined : "勝者なしで終わりました" });
    } else {
      const t = this.tour!;
      const ranking: ResultEntry[] = t.standings().map((x) => ({
        player: x.player,
        rank: x.rank,
        score: x.rank === 1 && t.champion === x.player ? "優勝" : x.rank === 2 ? "準優勝" : `${x.rank} 位`,
        note: bestNote(x.player),
        expression: x.player === t.champion ? "joy" : "sad",
      }));
      this.ctx.end({ title: "早撃ち勝負（トーナメント）", winner: t.champion ?? undefined, ranking, message: t.champion ? undefined : "途中で終わりました" });
    }
  }
}

// ---------------------------------------------------------------- スマホの画面

/** 撃つボタン（画面いっぱい）。pointerdown ですぐ送る（基盤の汎用コントローラ） */
function shootScreen(p: GamePlayer): UiScreen {
  return { key: "shoot", accent: p.color, orientation: "portrait", body: [{ type: "button", id: "shoot", label: "撃つ！", size: "fill", tone: "primary", haptic: 40 }] };
}

function lockedScreen(p: GamePlayer, title: string, sub: string): UiScreen {
  return {
    key: "shoot",
    accent: p.color,
    orientation: "portrait",
    body: [
      { type: "message", text: title, size: "xl", tone: "danger" },
      { type: "message", text: sub, size: "m" },
      { type: "button", id: "shoot", label: "撃てません", size: "fill", tone: "normal", disabled: true },
    ],
  };
}

function waitScreen(text: string): UiScreen {
  return { key: "wait", body: [{ type: "avatar", size: "s" }, ...text.split("\n").map((t, i): UiNode => ({ type: "message", text: t, size: i === 0 ? "l" : "m" })), { type: "wait", text: "親機の画面を見てください" }] };
}

function roundName(r: number, count: number): string {
  const fromEnd = count - 1 - r;
  return fromEnd === 0 ? "決勝" : fromEnd === 1 ? "準決勝" : fromEnd === 2 ? "準々決勝" : `${r + 1} 回戦`;
}

const mod: GameModule = {
  meta: {
    id: "quickdraw",
    name: "早撃ち勝負",
    icon: "🔫",
    description: "人影の正体が分かったら、不審者だけを誰よりも早く撃つ。全員一緒モードとトーナメント",
    minPlayers: 1,
    maxPlayers: 8,
  },
  create: () => new Quickdraw(),
};
export default mod;
