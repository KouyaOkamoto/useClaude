// ホッケー：スマホを横持ちにして、親指でなぞってマレットを動かす。
//
// スマホは画面全体がタッチパッド（UI 部品 "pad"）。指を置いた瞬間のマレットの位置を起点に、指の移動量をそのまま
// マレットの移動にする（core/game/pad.ts の PadTracker）。指を離してまた置くと、その時点のマレットの位置から続ける。
// 物理は親機だけで計算する（physics.ts）。
//
// 状態：setup（チーム分けと設定）→ ready（カウントダウン）→ play → goal（点が入った）→ ready → … → 終わり
//       誰かが切断したら paused（戻れば ready から再開。親機で「このまま続ける」もできる）
import type { GameInput, GameModule, GamePlayer, HostGame, HostGameContext, ResultEntry } from "../../core/game/types";
import type { UiScreen } from "../../core/ui/types";
import { PadTracker } from "../../core/game/pad";
import { clear, h } from "../../core/ui/dom";
import { GOAL_HALF, LENGTH, MALLET_R, PUCK_R, WIDTH, World, clampToZone, startPosition, type Team, type WorldEvent } from "./physics";
import { SETTING_LIMITS, loadSettings, normalizeSettings, saveSettings, type HockeySettings } from "./settings";
import { moveToOther, randomTeams, swapPlayers, teamOf, type Teams } from "./teams";
import "./hockey.css";

/** 感度 1 のとき、指を 1 CSS px 動かすとマレットがリンクの単位でどれだけ動くか（約 280px でリンクの幅） */
const BASE_GAIN = 1 / 280;
const READY_MS = 1500;
const GOAL_MS = 2200;
/** パックがこれだけ止まっていたら、止めていなかった側のサーブで仕切り直し */
const STALL_S = 6;
const TEAM_NAME = ["左チーム", "右チーム"] as const;
const TEAM_COLOR = ["#2f7de1", "#e5484d"] as const;

type Phase = "setup" | "ready" | "play" | "goal" | "paused" | "final";

interface Stat {
  hits: number;
  goals: number;
  own: number;
}

class Hockey implements HostGame {
  private ctx!: HostGameContext;
  phase: Phase = "setup";
  settings: HockeySettings = loadSettings();
  teams: Teams = [[], []];
  world: World | null = null;
  score: [number, number] = [0, 0];
  readonly trackers = new Map<string, PadTracker>();
  readonly stats = new Map<string, Stat>();
  /** 切断していても待たない人（親機で「このまま続ける」を選んだ） */
  private readonly skipWait = new Set<string>();
  private phaseUntil = 0;
  private serveTo: Team | null = null;
  private lastGoal: Extract<WorldEvent, { type: "goal" }> | null = null;
  private lastSound = new Map<string, number>();
  private trail: { x: number; y: number }[] = [];
  private flashes: { x: number; y: number; at: number; color: string }[] = [];
  private selected: string | null = null;
  rand: () => number = Math.random;

  private el = h("div", { class: "hk", "data-testid": "hk" });
  private canvas = h("canvas", { class: "hk-canvas", "data-testid": "hk-canvas" });
  private bannerEl = h("div", { class: "hk-banner", "data-testid": "hk-banner" });
  private headEl = h("div", { class: "hk-head", "data-testid": "hk-score" });
  private ro: ResizeObserver | null = null;

  init(ctx: HostGameContext): void {
    this.ctx = ctx;
    (window as unknown as { asobiHockey: Hockey }).asobiHockey = this;
    ctx.root.append(this.el);
    for (const p of ctx.players()) this.stats.set(p.id, { hits: 0, goals: 0, own: 0 });
    this.teams = randomTeams(this.ids(), this.rand);
    this.showSetup();
  }

  private ids(): string[] {
    return this.ctx.players().map((p) => p.id);
  }

  private name(id: string | null): string {
    return (id && this.ctx.player(id)?.name) || "?";
  }

  // ---------------------------------------------------------------- 準備（チーム分け・設定）

  private showSetup(): void {
    this.phase = "setup";
    this.ctx.setUi("all", waitScreen("親機で準備中です\nスマホを横にして待っていてください"));
    clear(this.el);
    const cols = h("div", { class: "hk-teams", "data-testid": "hk-teams" });
    for (const t of [0, 1] as Team[]) {
      const col = h(
        "div",
        { class: "hk-team card", style: `--tc:${TEAM_COLOR[t]}`, "data-team": t },
        h("h3", null, TEAM_NAME[t]),
        ...this.teams[t].map((id) => {
          const p = this.ctx.player(id)!;
          return h(
            "button",
            {
              class: `hk-member${this.selected === id ? " on" : ""}`,
              "data-member": id,
              style: `--pc:${p.color}`,
              onclick: () => this.pickMember(id),
            },
            this.ctx.avatar(p, { size: 44 }),
            h("span", null, p.name),
          );
        }),
        h("button", { class: "small hk-move-here", "data-move-to": t, disabled: !this.selected || teamOf(this.teams, this.selected) === t, onclick: () => this.moveSelectedTo(t) }, "選んだ人をこちらへ"),
      );
      cols.append(col);
    }
    this.el.append(
      h(
        "section",
        { class: "hk-setup" },
        h("h2", null, "🏒 ホッケー"),
        h("p", { class: "muted" }, "スマホを横に持ち、画面を親指でなぞってマレットを動かす。指を離して置き直すと、そこからまた動かせます。相手のゴールにパックを入れたら 1 点。"),
        cols,
        h("p", { class: "muted small hk-note" }, "名前をタップして選び、相手チームの人をタップすると入れ替え。「選んだ人をこちらへ」で移す（1 チーム 1〜2 人）。"),
        h(
          "div",
          { class: "hk-buttons" },
          h("button", { onclick: () => ((this.teams = randomTeams(this.ids(), this.rand)), (this.selected = null), this.showSetup()) }, "🎲 ランダムに分け直す"),
          h("button", { class: "primary", "data-testid": "hk-start", onclick: () => this.start() }, "スタート"),
        ),
        h("details", { class: "hk-settings card" }, h("summary", null, "設定"), this.settingsForm()),
      ),
    );
  }

  private pickMember(id: string): void {
    const sel = this.selected;
    if (sel == null || sel === id) this.selected = sel === id ? null : id;
    else if (teamOf(this.teams, sel) !== teamOf(this.teams, id)) {
      this.teams = swapPlayers(this.teams, sel, id) ?? this.teams;
      this.selected = null;
    } else this.selected = id;
    this.showSetup();
  }

  private moveSelectedTo(t: Team): void {
    if (!this.selected) return;
    const next = moveToOther(this.teams, this.selected);
    if (next && teamOf(next, this.selected) === t) this.teams = next;
    this.selected = null;
    this.showSetup();
  }

  private settingsForm(): HTMLElement {
    const form = h("div", { class: "hk-form" });
    for (const key of Object.keys(SETTING_LIMITS) as (keyof HockeySettings)[]) {
      const lim = SETTING_LIMITS[key];
      const input = h("input", { type: "number", min: lim.min, max: lim.max, step: lim.step, value: this.settings[key], "data-setting": key });
      input.addEventListener("change", () => {
        this.settings = normalizeSettings({ ...this.settings, [key]: Number(input.value) });
        saveSettings(this.settings);
        input.value = String(this.settings[key]);
      });
      form.append(h("label", null, h("span", null, lim.label), h("span", { class: "hk-input" }, input, lim.unit)));
    }
    form.append(h("button", { class: "small", onclick: () => ((this.settings = normalizeSettings(null)), saveSettings(this.settings), this.showSetup()) }, "初期値に戻す"));
    return form;
  }

  // ---------------------------------------------------------------- 試合

  private start(): void {
    const w = new World({ maxPuckSpeed: this.settings.puckSpeed * LENGTH });
    for (const t of [0, 1] as Team[])
      this.teams[t].forEach((id, i) => {
        const m = w.addMallet(id, t, startPosition(t, i, this.teams[t].length));
        this.trackers.set(id, new PadTracker({ gain: BASE_GAIN * this.settings.sensitivity, clamp: (p) => clampToZone(m.team, p) }));
      });
    this.world = w;
    this.score = [0, 0];
    this.renderPlay();
    for (const p of this.ctx.players()) this.ctx.setUi(p, this.padScreen(p));
    this.ready(this.rand() < 0.5 ? 0 : 1);
  }

  private padScreen(p: GamePlayer): UiScreen {
    const t = teamOf(this.teams, p.id);
    if (t == null) return waitScreen("観戦中です");
    return {
      key: "hockey",
      accent: p.color,
      orientation: "landscape",
      body: [
        { type: "message", text: `${TEAM_NAME[t]}（${t === 0 ? "左" : "右"}のゴールを守る）`, size: "s" },
        { type: "pad", id: "move", label: "親指でなぞってマレットを動かす" },
      ],
    };
  }

  private renderPlay(): void {
    clear(this.el);
    const stage = h("div", { class: "hk-stage" }, this.canvas, this.bannerEl);
    this.el.append(
      this.headEl,
      stage,
      h("div", { class: "hk-buttons hk-foot" }, h("button", { onclick: () => confirm("試合を終えて結果へ進みますか？") && this.finish() }, "終了して結果へ")),
    );
    this.renderHead();
    this.ro?.disconnect();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.canvas);
    this.resize();
  }

  private renderHead(): void {
    const side = (t: Team) =>
      h(
        "div",
        { class: `hk-side t${t}`, style: `--tc:${TEAM_COLOR[t]}` },
        h("div", { class: "hk-members" }, ...this.teams[t].map((id) => {
          const p = this.ctx.player(id);
          return p ? h("span", { class: `hk-chip${p.status === "connected" ? "" : " away"}`, style: `--pc:${p.color}` }, this.ctx.avatar(p, { size: 40 }), p.name) : null;
        })),
        h("b", { class: "hk-pts", "data-team": t }, String(this.score[t])),
      );
    this.headEl.replaceChildren(side(0), h("div", { class: "hk-to" }, `${this.settings.goalsToWin} 点先取`), side(1));
  }

  private ready(serveTo: Team | null): void {
    this.serveTo = serveTo;
    this.world!.serve(serveTo);
    this.world!.frozen = true;
    this.trail = [];
    for (const [id, tr] of this.trackers) {
      const m = this.world!.mallets.get(id);
      if (m) tr.reset({ x: m.x, y: m.y });
    }
    this.phase = "ready";
    this.phaseUntil = this.ctx.now() + READY_MS;
    this.banner(h("div", { class: "hk-big" }, "よーい…"), serveTo == null ? null : h("div", { class: "hk-sub" }, `${TEAM_NAME[serveTo]}のサーブ`));
  }

  private banner(...nodes: (Node | null)[]): void {
    this.bannerEl.replaceChildren(...nodes.filter((n): n is Node => !!n));
    this.bannerEl.classList.toggle("show", nodes.some((n) => n));
  }

  onInput({ player, event }: GameInput): void {
    if (event.kind !== "pad" || event.id !== "move" || !this.world) return;
    const m = this.world.mallets.get(player.id);
    const tr = this.trackers.get(player.id);
    if (!m || !tr) return;
    if (tr.onEvent(event, { x: m.x, y: m.y }) && tr.target) this.world.setTarget(player.id, tr.target);
  }

  tick(dt: number, now: number): void {
    const w = this.world;
    if (!w || this.phase === "setup" || this.phase === "final") return;
    if (this.phase === "ready" && now >= this.phaseUntil) {
      this.phase = "play";
      w.frozen = false;
      this.banner(h("div", { class: "hk-big go" }, "GO!"));
      setTimeout(() => this.phase === "play" && this.banner(), 500);
    }
    if (this.phase === "goal" && now >= this.phaseUntil) {
      if (this.score[0] >= this.settings.goalsToWin || this.score[1] >= this.settings.goalsToWin) return this.finish();
      this.ready(this.lastGoal ? ((1 - this.lastGoal.team) as Team) : null);
    }
    if (this.phase === "paused") this.tickPaused();
    if (this.phase !== "play") w.frozen = true;
    for (const ev of w.advance(dt)) this.onWorldEvent(ev, now);
    if (this.phase === "play" && w.stillFor > STALL_S) {
      // 止めていた側ではない方のサーブで仕切り直し
      const half: Team = w.puck.x < LENGTH / 2 ? 0 : 1;
      this.ready((1 - half) as Team);
    }
    if (this.phase === "play") this.trail.push({ x: w.puck.x, y: w.puck.y });
    if (this.trail.length > 14) this.trail.shift();
    this.draw(now);
  }

  private onWorldEvent(ev: WorldEvent, now: number): void {
    if (ev.type === "hit") {
      this.stats.get(ev.id)!.hits++;
      const p = this.ctx.player(ev.id);
      if (p) this.ctx.vibrate(p, ev.speed > 1.5 ? 35 : 18);
      this.throttledSound("puck", now, 50);
      const m = this.world!.mallets.get(ev.id);
      if (m && p) this.flashes.push({ x: (m.x + this.world!.puck.x) / 2, y: (m.y + this.world!.puck.y) / 2, at: now, color: p.color });
    } else if (ev.type === "wall") {
      this.throttledSound("wall", now, 70);
    } else this.goal(ev, now);
  }

  private throttledSound(name: string, now: number, gap: number): void {
    if (now - (this.lastSound.get(name) ?? -Infinity) < gap) return;
    this.lastSound.set(name, now);
    this.ctx.sound(name);
  }

  private goal(ev: Extract<WorldEvent, { type: "goal" }>, now: number): void {
    this.lastGoal = ev;
    this.score[ev.team]++;
    this.trail = [];
    const scorer = ev.by && !ev.own ? ev.by : null;
    if (scorer) this.stats.get(scorer)!.goals++;
    if (ev.own && ev.by) this.stats.get(ev.by)!.own++;
    this.phase = "goal";
    this.phaseUntil = now + GOAL_MS;
    this.ctx.sound("goal");
    for (const t of [0, 1] as Team[])
      for (const id of this.teams[t]) {
        const p = this.ctx.player(id);
        if (p) this.ctx.vibrate(p, t === ev.team ? [40, 60, 40] : 250);
      }
    const p = scorer ? this.ctx.player(scorer) : null;
    this.banner(
      h("div", { class: "hk-big goal", style: `--tc:${TEAM_COLOR[ev.team]}` }, "GOAL!"),
      h(
        "div",
        { class: "hk-sub hk-scorer" },
        p ? this.ctx.avatar(p, { size: 72, expression: "joy" }) : null,
        p ? `${p.name}（${TEAM_NAME[ev.team]}）` : ev.own ? `オウンゴール（${TEAM_NAME[ev.team]}に 1 点）` : `${TEAM_NAME[ev.team]}に 1 点`,
      ),
      h("div", { class: "hk-sub" }, `${this.score[0]} - ${this.score[1]}`),
    );
    this.renderHead();
  }

  // ---------------------------------------------------------------- 切断

  private waitingFor(): GamePlayer[] {
    return this.ctx.players().filter((p) => teamOf(this.teams, p.id) != null && p.status !== "connected" && !this.skipWait.has(p.id));
  }

  onPlayerLeave(p: GamePlayer, reason: "disconnected" | "left"): void {
    if (!this.world) return;
    this.renderHead();
    if (reason === "left") {
      this.world.mallets.delete(p.id);
      this.teams = [this.teams[0].filter((x) => x !== p.id), this.teams[1].filter((x) => x !== p.id)];
      const empty = ([0, 1] as Team[]).find((t) => this.teams[t].length === 0);
      if (empty != null && this.phase !== "final") return this.finish((1 - empty) as Team);
      return;
    }
    if (this.phase === "play" || this.phase === "ready" || this.phase === "goal") this.pause();
  }

  onPlayerReturn(p: GamePlayer): void {
    this.skipWait.delete(p.id);
    this.renderHead();
    if (this.world && this.phase !== "final") this.ctx.setUi(p, this.padScreen(p));
  }

  private pause(): void {
    // 点が入った直後なら、点の処理を先に済ませる（再開はサーブから）
    if (this.phase === "goal" && (this.score[0] >= this.settings.goalsToWin || this.score[1] >= this.settings.goalsToWin)) return;
    this.resumeServe = this.phase === "goal" && this.lastGoal ? ((1 - this.lastGoal.team) as Team) : this.phase === "ready" ? this.serveTo : undefined;
    this.phase = "paused";
    this.tickPaused();
  }

  /** 再開のしかた：undefined ならパックをそのまま、Team / null ならサーブから */
  private resumeServe: Team | null | undefined = undefined;
  private pausedKey = "";

  private tickPaused(): void {
    const away = this.waitingFor();
    if (!away.length) {
      if (this.resumeServe !== undefined) return this.ready(this.resumeServe);
      this.phase = "ready";
      this.phaseUntil = this.ctx.now() + READY_MS;
      this.banner(h("div", { class: "hk-big" }, "再開します"));
      return;
    }
    const key = away.map((p) => p.id).join();
    if (key === this.pausedKey && this.bannerEl.dataset.paused) return;
    this.pausedKey = key;
    this.bannerEl.dataset.paused = "1";
    this.banner(
      h("div", { class: "hk-big" }, "一時停止"),
      h("div", { class: "hk-sub" }, `${away.map((p) => p.name).join("・")} さんの復帰を待っています`),
      h(
        "div",
        { class: "hk-buttons hk-pause-buttons" },
        h("button", { class: "primary", "data-testid": "hk-continue", onclick: () => (away.forEach((p) => this.skipWait.add(p.id)), (this.pausedKey = "")) }, "このまま続ける"),
        h("button", { onclick: () => this.finish() }, "終了して結果へ"),
      ),
    );
  }

  // ---------------------------------------------------------------- 描画

  private resize(): void {
    const r = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
  }

  private draw(now: number): void {
    const w = this.world!;
    if (this.bannerEl.dataset.paused && this.phase !== "paused") delete this.bannerEl.dataset.paused;
    const c = this.canvas, g = c.getContext("2d");
    if (!g) return;
    const W = c.width, H = c.height;
    const rail = Math.min(W, H) * 0.035;
    const s = Math.min((W - rail * 4) / LENGTH, (H - rail * 4) / WIDTH);
    const ox = (W - LENGTH * s) / 2, oy = (H - WIDTH * s) / 2;
    const X = (x: number) => ox + x * s, Y = (y: number) => oy + y * s;
    g.clearRect(0, 0, W, H);
    // 枠
    g.fillStyle = "#1b2433";
    roundRect(g, ox - rail, oy - rail, LENGTH * s + rail * 2, WIDTH * s + rail * 2, rail * 1.6);
    g.fill();
    // 面
    const grad = g.createLinearGradient(0, oy, 0, oy + WIDTH * s);
    grad.addColorStop(0, "#f4f9ff");
    grad.addColorStop(1, "#dcebf8");
    g.fillStyle = grad;
    roundRect(g, ox, oy, LENGTH * s, WIDTH * s, rail);
    g.fill();
    // 陣地の色
    for (const t of [0, 1] as Team[]) {
      g.fillStyle = TEAM_COLOR[t] + "14";
      g.fillRect(X(t === 0 ? 0 : LENGTH / 2), oy, (LENGTH / 2) * s, WIDTH * s);
    }
    // 線と円
    g.strokeStyle = "#e5484d88";
    g.lineWidth = Math.max(2, s * 0.008);
    g.beginPath();
    g.moveTo(X(LENGTH / 2), Y(0));
    g.lineTo(X(LENGTH / 2), Y(WIDTH));
    g.stroke();
    g.strokeStyle = "#2f7de166";
    g.beginPath();
    g.arc(X(LENGTH / 2), Y(WIDTH / 2), 0.16 * s, 0, Math.PI * 2);
    g.stroke();
    for (const t of [0, 1] as Team[]) {
      const gx = t === 0 ? 0 : LENGTH;
      g.beginPath();
      g.arc(X(gx), Y(WIDTH / 2), 0.24 * s, t === 0 ? -Math.PI / 2 : Math.PI / 2, t === 0 ? Math.PI / 2 : (Math.PI * 3) / 2);
      g.stroke();
      // ゴール
      g.fillStyle = TEAM_COLOR[t];
      const gw = rail * 0.9;
      g.fillRect(t === 0 ? ox - gw : X(LENGTH), Y(WIDTH / 2 - GOAL_HALF), gw, GOAL_HALF * 2 * s);
    }
    // 空気の穴（点々）
    g.fillStyle = "#9db6cc55";
    const step = 0.06;
    for (let x = step; x < LENGTH; x += step) for (let y = step; y < WIDTH; y += step) g.fillRect(X(x) - 1, Y(y) - 1, 2, 2);

    // パックの残像
    this.trail.forEach((p, i) => {
      g.fillStyle = `rgba(30,30,40,${(i / this.trail.length) * 0.18})`;
      g.beginPath();
      g.arc(X(p.x), Y(p.y), PUCK_R * s * 0.85, 0, Math.PI * 2);
      g.fill();
    });
    // 打った光
    this.flashes = this.flashes.filter((f) => now - f.at < 260);
    for (const f of this.flashes) {
      const k = (now - f.at) / 260;
      g.strokeStyle = f.color;
      g.globalAlpha = 1 - k;
      g.lineWidth = Math.max(2, s * 0.01);
      g.beginPath();
      g.arc(X(f.x), Y(f.y), (PUCK_R + k * 0.08) * s, 0, Math.PI * 2);
      g.stroke();
      g.globalAlpha = 1;
    }
    // パック
    const p = w.puck;
    if (!(this.phase === "goal" && (p.x < 0 || p.x > LENGTH))) {
      g.fillStyle = "#111622";
      g.beginPath();
      g.arc(X(p.x), Y(p.y), PUCK_R * s, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = "#ffffff55";
      g.lineWidth = Math.max(1.5, s * 0.006);
      g.beginPath();
      g.arc(X(p.x), Y(p.y), PUCK_R * s * 0.6, 0, Math.PI * 2);
      g.stroke();
    }
    // マレット
    for (const m of w.mallets.values()) {
      const pl = this.ctx.player(m.id);
      if (!pl) continue;
      g.globalAlpha = pl.status === "connected" ? 1 : 0.35;
      const r = MALLET_R * s;
      g.fillStyle = "rgba(0,0,0,.18)";
      g.beginPath();
      g.arc(X(m.x) + r * 0.12, Y(m.y) + r * 0.18, r, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = pl.color;
      g.beginPath();
      g.arc(X(m.x), Y(m.y), r, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = TEAM_COLOR[m.team];
      g.lineWidth = r * 0.16;
      g.stroke();
      const img = this.ctx.avatarImage(pl, { size: 96 });
      const a = r * 1.5;
      if (img.complete) g.drawImage(img, X(m.x) - a / 2, Y(m.y) - a / 2, a, a);
      g.globalAlpha = 1;
    }
  }

  // ---------------------------------------------------------------- 終わり

  private finish(winnerTeam?: Team): void {
    if (this.phase === "final") return;
    this.phase = "final";
    const win: Team | null = winnerTeam ?? (this.score[0] === this.score[1] ? null : this.score[0] > this.score[1] ? 0 : 1);
    const ranking: ResultEntry[] = [];
    const order: Team[] = win === 1 ? [1, 0] : [0, 1];
    for (const t of order) {
      const members = [...this.teams[t]].sort((a, b) => (this.stats.get(b)?.goals ?? 0) - (this.stats.get(a)?.goals ?? 0));
      for (const id of members) {
        if (!this.ctx.player(id)) continue;
        const st = this.stats.get(id) ?? { hits: 0, goals: 0, own: 0 };
        const won = win == null ? null : t === win;
        ranking.push({
          player: id,
          rank: won === false ? 2 : 1,
          score: `${st.goals} ゴール`,
          note: `${TEAM_NAME[t]}・打った ${st.hits} 回${st.own ? `・オウンゴール ${st.own}` : ""}`,
          expression: won == null ? "normal" : won ? "joy" : "sad",
        });
      }
    }
    const sc = `${this.score[0]} - ${this.score[1]}`;
    const winners = win == null ? [] : this.teams[win];
    this.ctx.end({
      title: "🏒 ホッケー",
      message: win == null ? `引き分け（${sc}）` : `${TEAM_NAME[win]}（${winners.map((id) => this.name(id)).join("・")}）の勝ち！ ${sc}`,
      ranking,
      winner: winners.length === 1 ? winners[0] : undefined,
    });
  }

  dispose(): void {
    this.ro?.disconnect();
    delete (window as unknown as { asobiHockey?: Hockey }).asobiHockey;
  }
}

function waitScreen(text: string): UiScreen {
  return { key: "wait", orientation: "landscape", body: [{ type: "wait", text }] };
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

const mod: GameModule = {
  meta: { id: "hockey", name: "ホッケー", icon: "🏒", description: "スマホを横に持って親指でなぞり、マレットでパックを打ち合う（1対1・2対1・2対2）", minPlayers: 2, maxPlayers: 4 },
  create: () => new Hockey(),
};
export default mod;
