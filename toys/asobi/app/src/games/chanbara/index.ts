// チャンバラ：スマホを竹刀にして 1 対 1。水の上の足場から相手を押し出したら一本。
//
// スマホ：縦に立てて画面を自分に向けた向きを基底にして（「構えた！」）、そこからの回転で竹刀を動かす（UI 部品 "motion"）。
//   画面を押している間は防御（竹刀は横にだけ倒れる）。計算は fight.ts、3D は view.ts。
// 親機：画面を左右に分けて、2 人それぞれの一人称の視点（相手のアバターと、自分の竹刀が透けて見える）。
// 進行：setup（対戦表と設定）→ intro（試合の紹介）→ calib（2 人が構える）→ count（3・2・1）→ fight → bout（一本）
//       → calib … → 試合が決まったら次の試合の intro … → 終わり。3 人以上はトーナメント（2 人なら 1 試合）
import type { GameInput, GameModule, GamePlayer, HostGame, HostGameContext, ResultEntry } from "../../core/game/types";
import type { Expression } from "../../core/avatar/parts";
import type { PlayerId } from "../../core/protocol/messages";
import type { UiNode, UiScreen } from "../../core/ui/types";
import { Tournament, randomSlots, roundName, type Match } from "../../core/game/tournament";
import { clear, h } from "../../core/ui/dom";
import { Fight, type FightEvent, type Side } from "./fight";
import { CPU_LEVELS, CPU_LEVEL_LABEL, Cpu, type CpuLevel } from "./cpu";
import { randomAvatar, type AvatarData } from "../../core/avatar/schema";
import { renderAvatar } from "../../core/avatar/render";
import { STAGE_HALF, STAGE_LABEL, loadSettings, normalizeSettings, saveSettings, type ChanbaraSettings, type StageSize } from "./settings";
import type { ChanbaraView } from "./view";
import "./chanbara.css";

type Phase = "setup" | "intro" | "calib" | "count" | "fight" | "bout" | "paused" | "final";

const INTRO_MS = 3200;
const COUNT_MS = 2400;
const BOUT_MS = 3400;
const MATCH_MS = 3600;
/** CPU の id（プレイヤーの id とは重ならない） */
export const CPU_ID = "cpu";
const CPU_COLOR = "#6b7280";

interface Stat {
  hits: number;
  perfects: number;
  bouts: number;
}

export class Chanbara implements HostGame {
  private ctx!: HostGameContext;
  phase: Phase = "setup";
  settings: ChanbaraSettings = loadSettings();
  tour: Tournament | null = null;
  match: Match | null = null;
  fight: Fight | null = null;
  /** 0 の人（左半分）と 1 の人（右半分） */
  sides: [PlayerId, PlayerId] | null = null;
  /** 構えの合図（本ごとに変える。スマホはこの値が変わると構えからやり直す） */
  token = "";
  calibrated: [boolean, boolean] = [false, false];
  readonly stats = new Map<PlayerId, Stat>();
  view: ChanbaraView | null = null;
  /** いまの一本の CPU（試合に CPU がいなければ null） */
  cpu: Cpu | null = null;
  /** CPU のアバター（毎回同じ顔） */
  private readonly cpuAvatar: AvatarData = randomAvatar(seeded(20251209));
  private phaseUntil = 0;
  private bout = 0;
  /** 一本の結果を試合に足した後、試合が決まったか */
  private matchWinner: PlayerId | null = null;
  private exprUntil: [number, number] = [0, 0];
  private selectedSlot: number | null = null;
  rand: () => number = Math.random;

  private readonly el = h("div", { class: "cb", "data-testid": "cb" });
  private readonly canvas = h("canvas", { class: "cb-canvas", "data-testid": "cb-canvas" });
  private readonly headEl = h("div", { class: "cb-head", "data-testid": "cb-head" });
  private readonly bannerEl = h("div", { class: "cb-banner", "data-testid": "cb-banner" });
  private readonly timerEl = h("div", { class: "cb-timer", "data-testid": "cb-timer" });
  private readonly mapEl = h("div", { class: "cb-map" });
  private readonly mapDots = [h("i", { class: "cb-dot" }), h("i", { class: "cb-dot" })];
  private readonly halves = [0, 1].map((s) => ({
    el: h("div", { class: `cb-half s${s}`, "data-side": s }),
    status: h("div", { class: "cb-status" }),
    callout: h("div", { class: "cb-callout" }),
  }));
  private readonly sideEl = h("div", { class: "cb-side" });
  private readonly stageEl = h("div", { class: "cb-stage", "data-testid": "cb-stage" });

  // ---------------------------------------------------------------- ライフサイクル

  init(ctx: HostGameContext): void {
    this.ctx = ctx;
    ctx.root.append(this.el);
    (window as unknown as { asobiChanbara?: Chanbara }).asobiChanbara = this;
    for (const p of ctx.players()) this.stats.set(p.id, { hits: 0, perfects: 0, bouts: 0 });
    this.showSetup(randomSlots(this.ids(), this.rand));
  }

  dispose(): void {
    this.view?.dispose();
    this.view = null;
    delete (window as unknown as { asobiChanbara?: Chanbara }).asobiChanbara;
  }

  /** 対戦表に入る人（CPU を入れるなら最後に足す） */
  private ids(): PlayerId[] {
    const ids = this.ctx.players().map((p) => p.id);
    return this.cpuOn() ? [...ids, CPU_ID] : ids;
  }

  /** CPU を入れるか（1 人なら必ず） */
  cpuOn(): boolean {
    return this.settings.cpu !== "off" || this.ctx.players().length < 2;
  }

  get cpuLevel(): CpuLevel {
    return this.settings.cpu === "off" ? "normal" : this.settings.cpu;
  }

  private name(id: PlayerId | null | undefined): string {
    if (id === CPU_ID) return `CPU（${CPU_LEVEL_LABEL[this.cpuLevel]}）`;
    return (id && this.ctx.player(id)?.name) || "（退室）";
  }

  private color(id: PlayerId | null | undefined): string {
    if (id === CPU_ID) return CPU_COLOR;
    return (id && this.ctx.player(id)?.color) || "#999";
  }

  private connected(id: PlayerId): boolean {
    return id === CPU_ID || this.ctx.player(id)?.status === "connected";
  }

  private avatar(id: PlayerId, size: number, expression: Expression = "normal"): Node {
    if (id === CPU_ID) return renderAvatar(this.cpuAvatar, { size, expression, color: CPU_COLOR, title: this.name(id) });
    const p = this.ctx.player(id);
    return p ? this.ctx.avatar(p, { size, expression }) : h("span", null, "👤");
  }

  /** スマホを持っている（画面を送れる）プレイヤー */
  private human(id: PlayerId): GamePlayer | undefined {
    return id === CPU_ID ? undefined : this.ctx.player(id);
  }

  private sideOf(id: PlayerId): Side | null {
    if (!this.sides) return null;
    return this.sides[0] === id ? 0 : this.sides[1] === id ? 1 : null;
  }

  // ---------------------------------------------------------------- 準備（対戦表・設定）

  private showSetup(slots: (PlayerId | null)[]): void {
    this.phase = "setup";
    this.tour = new Tournament(slots, this.settings.wins);
    this.ctx.setUi("all", waitScreen("親機で準備中です", "スマホを竹刀のように縦に持って遊びます"));
    this.renderSetup();
  }

  private renderSetup(): void {
    const t = this.tour!;
    const two = t.slots.length === 2;
    const list = h("div", { class: "cb-slots", "data-testid": "cb-slots" });
    for (let i = 0; i < t.slots.length; i += 2) {
      const pair = h("div", { class: "cb-pair" });
      for (const j of [i, i + 1]) {
        const id = t.slots[j];
        pair.append(
          h(
            "button",
            {
              class: `cb-slot${this.selectedSlot === j ? " on" : ""}${id ? "" : " bye"}`,
              "data-slot": j,
              onclick: () => {
                if (this.selectedSlot == null) this.selectedSlot = j;
                else {
                  if (!t.swap(this.selectedSlot, j) && this.selectedSlot !== j) this.note("その入れ替えはできません（シード同士の試合になります）");
                  this.selectedSlot = null;
                }
                this.renderSetup();
              },
            },
            id ? this.avatar(id, 36) : null,
            h("span", null, id ? this.name(id) : "シード（不戦勝）"),
          ),
        );
        if (j === i) pair.append(h("span", { class: "cb-vs" }, "vs"));
      }
      list.append(pair);
    }
    const select = <K extends keyof ChanbaraSettings>(key: K, label: string, options: [ChanbaraSettings[K], string][]) => {
      const sel = h("select", { "data-setting": key }, ...options.map(([v, l]) => h("option", { value: String(v), selected: this.settings[key] === v }, l)));
      sel.addEventListener("change", () => {
        const raw = sel.value;
        this.settings = normalizeSettings({ ...this.settings, [key]: key === "stage" ? raw : Number(raw) });
        saveSettings(this.settings);
        this.tour = new Tournament(this.tour!.slots, this.settings.wins);
      });
      return h("label", null, h("span", null, label), sel);
    };
    clear(this.el);
    this.el.append(
      h(
        "section",
        { class: "cb-setup" },
        h("h2", null, "⚔️ チャンバラ"),
        h(
          "div",
          { class: "cb-rules card" },
          h("p", null, "スマホを竹刀にして 1 対 1。水の上の細い足場で打ち合い、相手を水に落としたら一本。移動は自動です。"),
          h(
            "ul",
            null,
            h("li", null, "スマホを縦に立て、画面を自分に向けて「構えた！」。そこから前に倒す・横に倒すと、画面の竹刀も同じように動きます"),
            h("li", null, "振って当てると、相手が下がり、自分はその分前に出ます"),
            h("li", null, "画面を押している間は防御（竹刀は横にだけ倒れます）。相手の振りに直角に受けると、相手がよろめいて、打たれたとき大きく下がります"),
          ),
        ),
        h("h3", null, two ? "対戦" : "対戦表"),
        two ? null : h("p", { class: "muted small" }, "2 つの枠を順にタップすると入れ替わります。人数が 2 の累乗でないときは、シード（不戦勝）が入ります。"),
        list,
        h("p", { class: "cb-note muted" }),
        h(
          "div",
          { class: "cb-form card" },
          select("wins", "勝ち", [[1, "1 本勝負"], [2, "2 本先取"], [3, "3 本先取"]]),
          select("timeLimit", "1 本の時間", [[30, "30 秒"], [60, "60 秒"], [90, "90 秒"], [120, "120 秒"]]),
          select("stage", "足場の長さ", (Object.keys(STAGE_LABEL) as StageSize[]).map((k) => [k, STAGE_LABEL[k]])),
          this.cpuSelect(),
        ),
        h(
          "div",
          { class: "cb-buttons" },
          two ? null : h("button", { onclick: () => ((this.selectedSlot = null), this.showSetup(randomSlots(this.ids(), this.rand))) }, "🎲 ランダムに組み直す"),
          h("button", { class: "primary big", "data-testid": "cb-start", onclick: () => void this.start() }, two ? "試合開始" : "トーナメント開始"),
        ),
      ),
    );
  }

  /** CPU を入れるか・強さ。変えたら対戦表を組み直す */
  private cpuSelect(): HTMLElement {
    const alone = this.ctx.players().length < 2;
    const opts: ["off" | CpuLevel, string][] = [["off", "入れない"], ...CPU_LEVELS.map((l): [CpuLevel, string] => [l, CPU_LEVEL_LABEL[l]])];
    const cur = alone && this.settings.cpu === "off" ? "normal" : this.settings.cpu;
    const sel = h("select", { "data-setting": "cpu" }, ...opts.map(([v, l]) => h("option", { value: v, selected: cur === v, disabled: alone && v === "off" }, l)));
    sel.addEventListener("change", () => {
      this.settings = normalizeSettings({ ...this.settings, cpu: sel.value as "off" | CpuLevel });
      saveSettings(this.settings);
      this.selectedSlot = null;
      this.showSetup(randomSlots(this.ids(), this.rand));
    });
    return h("label", null, h("span", null, alone ? "CPU の強さ" : "CPU"), sel);
  }

  private note(text: string): void {
    queueMicrotask(() => {
      const n = this.el.querySelector(".cb-note");
      if (n) n.textContent = text;
    });
  }

  // ---------------------------------------------------------------- 進行

  async start(): Promise<void> {
    if (this.phase !== "setup") return;
    this.tour = new Tournament(this.tour!.slots, this.settings.wins);
    this.tour.start();
    this.phase = "intro";
    this.buildPlayScreen();
    // three.js は試合が始まるときに読み込む（準備の画面を軽くする）
    const { ChanbaraView } = await import("./view");
    this.view = new ChanbaraView(this.canvas);
    this.view.setStage(STAGE_HALF[this.settings.stage]);
    this.nextMatch();
  }

  private buildPlayScreen(): void {
    clear(this.el);
    const stage = this.stageEl;
    stage.replaceChildren(this.canvas, ...this.halves.map((x) => x.el), h("div", { class: "cb-divider" }), this.timerEl, this.mapEl, this.bannerEl);
    this.mapEl.replaceChildren(h("div", { class: "cb-bridge" }), ...this.mapDots);
    this.el.append(this.headEl, stage, this.sideEl);
  }

  /** 次の試合（無ければ終わり） */
  private nextMatch(): void {
    const t = this.tour!;
    const m = t.current();
    if (!m) return this.finish();
    this.match = m;
    this.matchWinner = null;
    this.sides = [m.a!, m.b!];
    this.bout = 0;
    this.fight = this.newFight();
    void this.view?.setFighters(this.sides.map((id) => ({ avatar: id === CPU_ID ? this.cpuAvatar : this.ctx.player(id)!.avatar, color: this.color(id) })) as [{ avatar: AvatarData; color: string }, { avatar: AvatarData; color: string }]);
    this.phase = "intro";
    this.phaseUntil = this.ctx.now() + INTRO_MS;
    this.renderHalves();
    this.renderHead();
    this.renderSide();
    this.banner(
      h("div", { class: "cb-sub" }, t.slots.length === 2 ? "勝負" : roundName(m.round, t.roundCount)),
      h("div", { class: "cb-vsline" }, this.avatar(m.a!, 84), h("b", null, this.name(m.a)), h("span", null, "vs"), h("b", null, this.name(m.b)), this.avatar(m.b!, 84)),
      h("div", { class: "cb-sub" }, this.settings.wins === 1 ? "1 本勝負" : `${this.settings.wins} 本先取`),
    );
    for (const id of this.sides) {
      const p = this.human(id);
      if (p) this.ctx.setUi(p, waitScreen("次はあなたの試合です", `${this.name(m.a)} vs ${this.name(m.b)}`));
    }
    this.sendSpectators();
  }

  private newFight(): Fight {
    return new Fight({ halfLength: STAGE_HALF[this.settings.stage], timeLimit: this.settings.timeLimit });
  }

  /** 次の一本：2 人が構えるのを待つ */
  private startBout(): void {
    if (!this.sides) return;
    this.bout++;
    this.fight = this.newFight();
    this.token = `${this.match!.round}-${this.match!.index}-${this.bout}-${Math.floor(this.rand() * 1e6)}`;
    // CPU は構えなくてよい
    this.calibrated = [this.sides[0] === CPU_ID, this.sides[1] === CPU_ID];
    const cs = this.sideOf(CPU_ID);
    this.cpu = cs == null ? null : new Cpu(cs, this.cpuLevel, this.rand);
    this.phase = "calib";
    for (const s of [0, 1] as Side[]) {
      this.view?.setExpression(s, "normal");
      const p = this.human(this.sides[s]);
      if (p) this.ctx.setUi(p, this.fightScreen(p));
    }
    this.renderHead();
    this.renderCalib();
    if (!this.sides.every((id) => this.connected(id))) this.pause();
  }

  private fightScreen(p: GamePlayer): UiScreen {
    return {
      key: "chanbara",
      accent: p.color,
      orientation: "portrait",
      body: [
        {
          type: "motion",
          id: "sword",
          calibrate: this.token,
          prompt: "スマホを縦に立てて、画面を自分に向けて構えたら押す",
          hold: { id: "guard", label: "押している間 防御\n（竹刀は横にだけ倒れる）" },
        },
      ],
    };
  }

  private renderCalib(): void {
    const sides = this.sides!;
    this.banner(
      h("div", { class: "cb-big small" }, "構えて！"),
      h("div", { class: "cb-sub" }, "スマホを縦に立てて画面を自分に向け、「構えた！」を押す"),
      h(
        "div",
        { class: "cb-ready-row" },
        ...([0, 1] as Side[]).map((s) => h("span", { class: `cb-ready${this.calibrated[s] ? " ok" : ""}`, "data-ready": s }, this.avatar(sides[s], 40), this.name(sides[s]), this.calibrated[s] ? " ✔" : " …")),
      ),
      h("button", { class: "small cb-skip", onclick: () => this.beginCount() }, "構えを待たずに始める"),
    );
  }

  private beginCount(): void {
    if (this.phase !== "calib") return;
    this.phase = "count";
    this.phaseUntil = this.ctx.now() + COUNT_MS;
    this.ctx.sound("tick");
  }

  // ---------------------------------------------------------------- 操作

  onInput({ player, event, receivedAt }: GameInput): void {
    const s = this.sideOf(player.id);
    const f = this.fight;
    if (s == null || !f) return;
    if (event.kind === "motion" && event.id === "sword") f.setMotion(s, event.q, event.at, receivedAt, event.b);
    else if (event.kind === "press" && event.id === "guard") f.setGuard(s, true);
    else if (event.kind === "release" && event.id === "guard") f.setGuard(s, false);
    else if (event.kind === "submit" && event.id === "sword" && event.value === this.token) {
      f.resetMotion(s);
      if (this.phase === "calib" && !this.calibrated[s]) {
        this.calibrated[s] = true;
        this.ctx.sound("click");
        if (this.calibrated[0] && this.calibrated[1]) this.beginCount();
        else this.renderCalib();
      }
    }
  }

  // ---------------------------------------------------------------- 毎フレーム

  tick(dt: number, now: number): void {
    if (this.phase === "setup" || this.phase === "final") return;
    const f = this.fight;
    switch (this.phase) {
      case "intro":
        if (now < this.phaseUntil) break;
        if (this.pendingNext) {
          this.pendingNext = false;
          this.nextMatch();
        } else this.startBout();
        break;
      case "count": {
        const left = this.phaseUntil - now;
        if (left <= 0) {
          this.phase = "fight";
          f!.active = true;
          this.ctx.sound("go");
          this.banner(h("div", { class: "cb-big go" }, "はじめ！"));
          setTimeout(() => this.phase === "fight" && this.banner(), 700);
        } else {
          const n = Math.ceil(left / (COUNT_MS / 3));
          if (this.bannerEl.dataset.count !== String(n)) {
            this.bannerEl.dataset.count = String(n);
            if (n < 3) this.ctx.sound("tick");
            this.banner(h("div", { class: "cb-big" }, String(n)));
          }
        }
        break;
      }
      case "bout":
        if (now >= this.phaseUntil) this.afterBout();
        break;
    }
    if (f) {
      this.cpu?.update(f, dt, now);
      for (const e of f.step(dt, now)) this.onFightEvent(e, now);
      if (this.phase === "fight" && f.winner != null) this.endBout(now);
      for (const s of [0, 1] as Side[]) if (this.exprUntil[s] && now > this.exprUntil[s]) (this.exprUntil[s] = 0), this.view?.setExpression(s, "normal");
      this.updateHud(f);
      this.view?.render(f, now, this.soloSide());
    }
  }

  private onFightEvent(e: FightEvent, now: number): void {
    const v = this.view;
    const sides = this.sides!;
    const p = (s: Side) => this.ctx.player(sides[s]);
    const vib = (s: Side, pattern: number | number[]) => {
      const pl = p(s);
      if (pl) this.ctx.vibrate(pl, pattern);
    };
    switch (e.type) {
      case "hit": {
        this.ctx.sound("strike");
        v?.spark(e.at, "hit", this.color(sides[e.by]), now);
        vib(e.to, e.staggered ? [80, 40, 160] : 120);
        vib(e.by, 40);
        this.stat(sides[e.by]).hits++;
        this.face(e.to, "surprised", now, 700);
        this.callout(e.by, e.staggered ? "大きくのけぞらせた！" : e.through ? "受けを抜いた！" : "当たり！", "good");
        this.callout(e.to, e.staggered ? "よろめいたところを打たれた" : e.through ? "受けが振りと平行…" : "打たれた", "bad");
        break;
      }
      case "block":
        this.ctx.sound(e.perfect ? "parry" : "guard");
        v?.spark(e.at, e.perfect ? "perfect" : "block", "#fff", now);
        vib(e.by, e.perfect ? [30, 30, 60] : 30);
        vib(e.from, e.perfect ? [150, 60, 150] : 40);
        if (e.perfect) {
          this.stat(sides[e.by]).perfects++;
          this.face(e.from, "surprised", now, 1500);
          this.callout(e.by, "完璧な受け！", "good");
          this.callout(e.from, "よろめき…", "bad");
        } else this.callout(e.by, "受けた", "normal");
        break;
      case "clash":
        this.ctx.sound("clack");
        v?.spark(e.at, "clash", "#fff", now);
        vib(0, 25);
        vib(1, 25);
        break;
      case "fall":
        this.face(e.who, "surprised", now, 0);
        this.face((1 - e.who) as Side, "joy", now, 0);
        break;
      case "splash":
        this.ctx.sound("splash");
        v?.splash(e.at, now);
        vib(e.who, 400);
        this.face(e.who, "sad", now, 0);
        break;
    }
  }

  private face(s: Side, e: Expression, now: number, ms: number): void {
    this.view?.setExpression(s, e);
    this.exprUntil[s] = ms ? now + ms : 0;
  }

  private stat(id: PlayerId): Stat {
    let st = this.stats.get(id);
    if (!st) this.stats.set(id, (st = { hits: 0, perfects: 0, bouts: 0 }));
    return st;
  }

  private callout(s: Side, text: string, tone: "good" | "bad" | "normal"): void {
    const c = this.halves[s].callout;
    c.textContent = text;
    c.className = `cb-callout show ${tone}`;
    c.dataset.at = String(this.ctx.now());
    const at = c.dataset.at;
    setTimeout(() => c.dataset.at === at && c.classList.remove("show"), 1100);
  }

  // ---------------------------------------------------------------- 一本・試合の終わり

  private endBout(now: number): void {
    const f = this.fight!;
    const sides = this.sides!;
    const m = this.match!;
    this.phase = "bout";
    this.phaseUntil = now + BOUT_MS;
    this.matchWinner = null;
    if (f.winner === "draw") {
      this.banner(h("div", { class: "cb-big small" }, "時間切れ"), h("div", { class: "cb-sub" }, "引き分け。もう一本"));
      for (const id of sides) {
        const p = this.human(id);
        if (p) this.ctx.setUi(p, waitScreen("時間切れ・引き分け", "もう一本"));
      }
      return;
    }
    const w = f.winner as Side;
    const wid = sides[w];
    this.stat(wid).bouts++;
    this.matchWinner = this.tour!.takePoint(m, wid);
    this.renderHead();
    this.renderSide();
    this.ctx.sound(this.matchWinner ? "win" : "ok");
    this.banner(
      h("div", { class: "cb-big ippon" }, "一本！"),
      h("div", { class: "cb-sub cb-winner" }, this.avatar(wid, 64, "joy"), `${this.name(wid)}${f.reason === "time" ? "（時間切れ・前に出ていた）" : ""}`),
      h("div", { class: "cb-sub" }, `${m.scoreA} - ${m.scoreB}`),
    );
    for (const s of [0, 1] as Side[]) {
      const p = this.ctx.player(sides[s]);
      if (!p) continue;
      const mine = s === 0 ? m.scoreA : m.scoreB, other = s === 0 ? m.scoreB : m.scoreA;
      const won = s === w;
      const body: UiNode[] = [
        { type: "avatar", expression: won ? "joy" : "sad", size: "s" },
        { type: "message", text: won ? "一本取った！" : "一本取られた…", size: "xl", tone: won ? "primary" : "danger" },
        { type: "message", text: `${mine} - ${other}`, size: "l" },
      ];
      if (this.matchWinner) body.push({ type: "message", text: this.matchWinner === p.id ? "この試合に勝ちました！" : "この試合は負けました", size: "l", tone: this.matchWinner === p.id ? "success" : "normal" });
      this.ctx.setUi(p, { key: "bout", accent: p.color, body });
    }
  }

  private afterBout(): void {
    if (this.matchWinner) {
      // 試合の勝者を見せてから次へ
      const m = this.match!;
      const w = this.matchWinner;
      this.matchWinner = null;
      this.phase = "intro";
      this.phaseUntil = this.ctx.now() + MATCH_MS;
      this.banner(h("div", { class: "cb-sub" }, "勝者"), h("div", { class: "cb-winner big" }, this.avatar(w, 110, "joy"), h("b", null, this.name(w))), h("div", { class: "cb-sub" }, `${m.scoreA} - ${m.scoreB}`));
      this.sendSpectators();
      // この intro の時間が過ぎたら、次の一本ではなく次の試合へ
      this.pendingNext = true;
      return;
    }
    this.startBout();
  }

  /** 試合の勝者を見せた後、次の試合へ進む */
  private pendingNext = false;

  // ---------------------------------------------------------------- 切断・復帰

  onPlayerLeave(p: GamePlayer, reason: "disconnected" | "left"): void {
    const s = this.sideOf(p.id);
    if (s == null || this.phase === "setup" || this.phase === "final" || !this.match || this.match.winner) {
      this.renderSide();
      return;
    }
    if (reason === "left") return this.decide(this.sides![1 - s], "forfeit");
    if (this.phase === "calib" || this.phase === "count" || this.phase === "fight") this.pause();
    this.renderHalves();
  }

  onPlayerReturn(p: GamePlayer): void {
    this.renderHalves();
    this.renderSide();
    const s = this.sideOf(p.id);
    if (s == null) {
      if (this.phase === "setup") this.ctx.setUi(p, waitScreen("親機で準備中です", ""));
      else this.sendSpectators();
      return;
    }
    if (this.phase === "paused" && this.sides!.every((id) => this.connected(id))) {
      this.bout--; // やり直し（同じ本の番号）
      this.startBout();
    } else if (this.phase === "calib" || this.phase === "count" || this.phase === "fight") this.ctx.setUi(p, this.fightScreen(p));
    else this.ctx.setUi(p, waitScreen("試合の途中です", "次の一本から戻れます"));
  }

  private pause(): void {
    this.phase = "paused";
    if (this.fight) this.fight.active = false;
    const away = this.sides!.filter((id) => !this.connected(id));
    const here = this.sides!.filter((id) => this.connected(id));
    for (const id of here) {
      const p = this.human(id);
      if (p) this.ctx.setUi(p, waitScreen("相手の復帰を待っています", ""));
    }
    this.banner(
      h("div", { class: "cb-big small" }, "一時停止"),
      h("div", { class: "cb-sub" }, `${away.map((id) => this.name(id)).join("・")} さんの復帰を待っています（戻ったらこの一本をやり直します）`),
      h("div", { class: "cb-buttons" }, ...here.map((id) => h("button", { class: "primary", "data-testid": "cb-forfeit", onclick: () => this.decide(id, "forfeit") }, `${this.name(id)} の不戦勝にする`))),
    );
  }

  /** 不戦勝・手動の判定で試合を決める */
  decide(winner: PlayerId, by: "forfeit" | "manual"): void {
    const t = this.tour!, m = this.match!;
    if (m.winner) return;
    const loser = m.a === winner ? m.b! : m.a!;
    if (by === "forfeit") t.forfeit(m, loser);
    else t.setWinner(m, winner);
    if (this.fight) this.fight.active = false;
    this.phase = "bout";
    this.phaseUntil = this.ctx.now() + 2400;
    this.matchWinner = winner;
    this.banner(h("div", { class: "cb-big small" }, by === "forfeit" ? `${this.name(loser)} の不戦敗` : "親機の判定"), h("div", { class: "cb-sub cb-winner" }, this.avatar(winner, 64, "joy"), `${this.name(winner)} の勝ち`));
    for (const id of [m.a!, m.b!]) {
      const p = this.ctx.player(id);
      if (p) this.ctx.setUi(p, waitScreen(id === winner ? "この試合に勝ちました" : "この試合は負けになりました", by === "forfeit" ? "（不戦勝・不戦敗）" : "（親機の判定）"));
    }
    this.renderHead();
    this.renderSide();
  }

  // ---------------------------------------------------------------- 表示（見出し・左右の半分・地図・横の欄）

  private banner(...nodes: (Node | null)[]): void {
    const list = nodes.filter((n): n is Node => !!n);
    if (!list.length) delete this.bannerEl.dataset.count;
    this.bannerEl.replaceChildren(...list);
    this.bannerEl.classList.toggle("show", list.length > 0);
  }

  private renderHead(): void {
    const t = this.tour, m = this.match;
    if (!t || !m) return this.headEl.replaceChildren();
    const dots = (n: number) => h("span", { class: "cb-dots" }, ...Array.from({ length: this.settings.wins }, (_, i) => h("i", { class: i < n ? "on" : "" })));
    const side = (id: PlayerId, sc: number, s: Side) =>
      h("div", { class: `cb-score s${s}${this.connected(id) ? "" : " away"}`, style: `--pc:${this.color(id)}`, "data-player": id }, this.avatar(id, 40), h("span", null, this.name(id)), dots(sc));
    this.headEl.replaceChildren(
      side(m.a!, m.scoreA, 0),
      h("div", { class: "cb-label" }, t.slots.length === 2 ? "勝負" : roundName(m.round, t.roundCount), h("small", null, this.bout ? `${this.bout} 本目` : "")),
      side(m.b!, m.scoreB, 1),
    );
  }

  /** CPU と対戦しているときは、人の視点だけを画面いっぱいに出す */
  private soloSide(): Side | null {
    const c = this.sideOf(CPU_ID);
    return c == null ? null : ((1 - c) as Side);
  }

  private renderHalves(): void {
    if (!this.sides) return;
    const solo = this.soloSide();
    this.stageEl.classList.toggle("solo", solo != null);
    this.halves.forEach((x, s) => x.el.classList.toggle("hidden-half", solo != null && s !== solo));
    for (const s of [0, 1] as Side[]) {
      const id = this.sides[s];
      const x = this.halves[s];
      x.el.replaceChildren(h("div", { class: `cb-tag${this.connected(id) ? "" : " away"}`, style: `--pc:${this.color(id)}` }, this.avatar(id, 36), h("b", null, this.name(id)), this.connected(id) ? null : h("small", null, "切断中")), x.status, x.callout);
    }
    this.mapDots.forEach((d, s) => d.style.setProperty("--pc", this.color(this.sides![s])));
  }

  /** 毎フレーム：状態（防御・よろめき）・時間・足場の地図 */
  private updateHud(f: Fight): void {
    for (const s of [0, 1] as Side[]) {
      const ft = f.fighters[s];
      const text = ft.falling != null ? "落ちた！" : ft.stagger > 0 ? "よろめき中" : ft.guard ? "防御" : "";
      const st = this.halves[s].status;
      if (st.textContent !== text) {
        st.textContent = text;
        st.className = `cb-status${text ? " show" : ""}${ft.stagger > 0 ? " stagger" : ft.guard ? " guard" : ""}`;
      }
    }
    const left = this.phase === "fight" || this.phase === "bout" ? Math.ceil(f.timeLeft) : this.settings.timeLimit;
    const tt = String(left);
    if (this.timerEl.textContent !== tt) this.timerEl.textContent = tt;
    this.timerEl.classList.toggle("low", this.phase === "fight" && left <= 10);
    const half = f.opts.halfLength;
    // 地図：左端が 0 の人の側の端
    const u = [0.5 - f.fighters[0].pos / (2 * half), 0.5 + f.fighters[1].pos / (2 * half)];
    this.mapDots.forEach((d, s) => {
      d.style.left = `${Math.max(-4, Math.min(104, u[s] * 100)).toFixed(1)}%`;
      d.classList.toggle("fell", f.fighters[s].falling != null);
    });
  }

  private renderSide(): void {
    const t = this.tour;
    if (!t?.started) return this.sideEl.replaceChildren();
    const m = this.match;
    const items: Node[] = [];
    if (t.slots.length > 2) items.push(this.bracketView());
    if (m && !m.winner && this.phase !== "final")
      items.push(
        h(
          "details",
          { class: "cb-manual" },
          h("summary", null, "勝敗を手動で決める"),
          ...[m.a!, m.b!].map((id) => h("button", { class: "small", onclick: () => confirm(`${this.name(id)} の勝ちにしますか？`) && this.decide(id, "manual") }, `${this.name(id)} の勝ち`)),
        ),
      );
    items.push(h("button", { class: "small", onclick: () => confirm("ゲームを終えて結果へ進みますか？") && this.finish() }, "終了して結果へ"));
    this.sideEl.replaceChildren(...items);
  }

  private bracketView(): HTMLElement {
    const t = this.tour!;
    const cur = t.current();
    const el = h("div", { class: "cb-bracket", "data-testid": "cb-bracket" });
    t.rounds.forEach((round, r) => {
      const col = h("div", { class: "cb-bcol" }, h("div", { class: "cb-bhead" }, roundName(r, t.roundCount)));
      for (const m of round) {
        const row = (id: PlayerId | null, sc: number) =>
          h("div", { class: `cb-brow${m.winner && m.winner === id ? " win" : ""}${m.winner && id && m.winner !== id ? " lose" : ""}` }, id ? this.avatar(id, 22) : null, h("span", null, id ? this.name(id) : m.round === 0 ? "シード" : "—"), h("b", null, m.a && m.b && m.played ? String(sc) : ""));
        col.append(h("div", { class: `cb-bmatch${m === cur ? " now" : ""}` }, row(m.a, m.scoreA), row(m.b, m.scoreB)));
      }
      el.append(col);
    });
    return el;
  }

  /** 試合に出ていない人のスマホ */
  private sendSpectators(): void {
    const t = this.tour;
    if (!t) return;
    const m = this.match && !this.match.winner ? this.match : t.current();
    for (const p of this.ctx.players()) {
      if (m && (m.a === p.id || m.b === p.id) && !m.winner) continue;
      const lines: string[] = [];
      if (m) lines.push(`試合中：${this.name(m.a)} vs ${this.name(m.b)}`);
      const next = t.nextFor(p.id);
      if (t.champion === p.id) lines.push("優勝！");
      else if (next) lines.push(next.before === 0 ? "次はあなたの試合です" : `あなたの次の試合：あと ${next.before} 試合後`);
      else {
        const lost = t.lostIn(p.id);
        if (lost) lines.push(`${roundName(lost.round, t.roundCount)}で敗退しました`);
      }
      this.ctx.setUi(p, { key: "spectate", body: [{ type: "avatar", size: "s" }, ...lines.map((text, i): UiNode => ({ type: "message", text, size: i === 0 ? "m" : "l" })), { type: "message", text: "親機の画面を見てください", size: "s" }] });
    }
  }

  // ---------------------------------------------------------------- 終わり

  private finish(): void {
    if (this.phase === "final") return;
    this.phase = "final";
    const t = this.tour!;
    const two = t.slots.length === 2;
    // CPU は結果の一覧に入れない（プレイヤーではないので）。CPU が勝ったら文で伝える
    const ranking: ResultEntry[] = t.started
      ? t
          .standings()
          .filter((x) => x.player !== CPU_ID)
          .map((x) => {
            const st = this.stat(x.player);
            const won = t.champion === x.player;
            return {
              player: x.player,
              rank: x.rank,
              score: two ? (won ? "勝ち" : "負け") : won ? "優勝" : x.rank === 2 ? "準優勝" : `${x.rank} 位`,
              note: `一本 ${st.bouts}・当てた ${st.hits}・完璧な受け ${st.perfects}`,
              expression: won ? "joy" : "sad",
            };
          })
      : [];
    const champ = t.champion;
    const m = t.rounds.at(-1)?.[0];
    const score = m && m.a && m.b ? `（${m.scoreA} - ${m.scoreB}）` : "";
    const message = !champ ? "途中で終わりました" : champ === CPU_ID ? `${this.name(CPU_ID)}の${two ? "勝ち" : "優勝"}${score}` : two && this.sides?.includes(CPU_ID) ? `${this.name(CPU_ID)}に勝ちました${score}` : undefined;
    this.ctx.end({ title: "⚔️ チャンバラ", winner: champ && champ !== CPU_ID ? champ : undefined, ranking, message });
  }
}

/** 決まった乱数（CPU の顔を毎回同じにする） */
function seeded(seed: number): () => number {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function waitScreen(title: string, sub: string): UiScreen {
  return {
    key: "wait",
    orientation: "portrait",
    body: [{ type: "avatar", size: "s" }, { type: "message", text: title, size: "l" }, ...(sub ? [{ type: "message", text: sub, size: "m" } as UiNode] : []), { type: "wait", text: "親機の画面を見てください" }],
  };
}

const mod: GameModule = {
  meta: {
    id: "chanbara",
    name: "チャンバラ",
    icon: "⚔️",
    description: "スマホを竹刀にして 1 対 1。傾けて振り、画面を押して受ける。相手を水に落としたら一本（トーナメント・CPU 戦も）",
    minPlayers: 1,
    maxPlayers: 8,
  },
  create: () => new Chanbara(),
};
export default mod;
