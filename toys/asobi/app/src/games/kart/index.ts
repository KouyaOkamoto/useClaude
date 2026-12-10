// ニトロカート：スマホをハンドルにして走る 3D のカートレース。アイテムはなく、ドリフトのミニターボとニトロで競う。
//
// スマホ（controller.ts）：横持ちで傾けて曲がる（設定でボタンだけの操作にもできる）。アクセルは自動。
//   ドリフト・ニトロ・ブレーキはボタン（押している間）。ハンドルは stick "steer"（-1〜1）で input チャネルに送る。
// 親機：人数（1〜4）で画面を分けて、それぞれのカートの後ろから見た視点。空いた枠は CPU で 8 台にする。
//   計算は race.ts（コースは track.ts / courses.ts）、CPU は cpu.ts、3D は view.ts。
// 進行：setup（設定）→ count（3・2・1）→ race → finish（全員ゴール、または最初のゴールから時間切れ）→ 結果
import type { GameInput, GameModule, GamePlayer, HostGame, HostGameContext, ResultEntry } from "../../core/game/types";
import type { PlayerId } from "../../core/protocol/messages";
import type { UiScreen } from "../../core/ui/types";
import type { KartChoice, KartMode } from "./controller";

const MODE_LABEL: Record<string, string> = { tilt: "📱 傾き", buttons: "🎮 ボタン" };
import { clear, h } from "../../core/ui/dom";
import { randomAvatar, type AvatarData } from "../../core/avatar/schema";
import { Race, autoSteer, driftLevel, type RaceEvent } from "./race";
import { Track } from "./track";
import { COURSES, findCourse } from "./courses";
import { CPU_LEVELS, CPU_LEVEL_LABEL, KartCpu, type CpuLevel } from "./cpu";
import { GRID, loadSettings, normalizeSettings, saveSettings, type KartSettings } from "./settings";
import type { KartView, Viewport } from "./view";
import "./kart.css";

type Phase = "setup" | "count" | "race" | "finish";

const COUNT_MS = 3600;
/** 最初にゴールしてから、まだ走っている人を待つ時間 */
const WAIT_AFTER_FIRST_MS = 45000;
/** 全員ゴールしてから結果までの時間 */
const END_MS = 3500;
const CPU_COLORS = ["#8b5cf6", "#0ea5a4", "#f59e0b", "#64748b", "#ec4899", "#22c55e", "#ef4444", "#3b82f6"];
const CPU_NAMES = ["ハヤテ", "コマチ", "ゴロー", "スズ", "テツ", "ミドリ", "ジン", "モモ"];

/** コントローラへ送る、いまの状態 */
export interface KartStatus {
  phase: Phase;
  color: string;
  place: number;
  count: number;
  lap: number;
  laps: number;
  fuel: number;
  drift: number;
  finished: boolean;
  /** カウントダウンの数（3・2・1・0=GO）。走っていなければ null */
  countdown: number | null;
}

interface Slot {
  /** 人（PlayerId）か CPU（null） */
  player: PlayerId | null;
  name: string;
  color: string;
  avatar: AvatarData;
  cpu: KartCpu | null;
}

export class KartGame implements HostGame {
  private ctx!: HostGameContext;
  phase: Phase = "setup";
  settings: KartSettings = loadSettings();
  race: Race | null = null;
  track: Track | null = null;
  slots: Slot[] = [];
  view: KartView | null = null;
  private phaseAt = 0;
  private firstFinishAt: number | null = null;
  private allDoneAt: number | null = null;
  private lastSent = new Map<PlayerId, string>();
  private sendAt = 0;
  private lastCount: number | null = null;
  rand: () => number = Math.random;

  private readonly el = h("div", { class: "kt", "data-testid": "kt" });
  private readonly stageEl = h("div", { class: "kt-stage", "data-testid": "kt-stage" });
  private readonly canvas = h("canvas", { class: "kt-canvas" });
  private readonly hudEl = h("div", { class: "kt-hud" });
  private readonly bannerEl = h("div", { class: "kt-banner", "data-testid": "kt-banner" });
  private readonly mapCanvas = h("canvas", { class: "kt-map", width: 220, height: 220 });
  /** プレイヤーがえらんだ操作 */
  private readonly modes = new Map<PlayerId, KartMode>();
  private huds: { el: HTMLElement; place: HTMLElement; lap: HTMLElement; fuel: HTMLElement; done: HTMLElement }[] = [];

  // ---------------------------------------------------------------- ライフサイクル

  init(ctx: HostGameContext): void {
    this.ctx = ctx;
    ctx.root.append(this.el);
    (window as unknown as { asobiKart?: KartGame }).asobiKart = this;
    this.showSetup();
  }

  dispose(): void {
    this.view?.dispose();
    this.view = null;
    delete (window as unknown as { asobiKart?: KartGame }).asobiKart;
  }

  private humans(): GamePlayer[] {
    return this.ctx.players().slice(0, 4);
  }

  /** CPU を入れるか（1 人なら必ず） */
  cpuOn(): boolean {
    return this.settings.cpu !== "off" || this.humans().length < 2;
  }

  get cpuLevel(): CpuLevel {
    return this.settings.cpu === "off" ? "normal" : this.settings.cpu;
  }

  // ---------------------------------------------------------------- 準備

  private showSetup(): void {
    this.phase = "setup";
    for (const p of this.humans()) this.ctx.setUi(p, this.controllerScreen(p));
    this.renderSetup();
  }

  private renderSetup(): void {
    const humans = this.humans();
    const alone = humans.length < 2;
    const select = <K extends keyof KartSettings>(key: K, label: string, options: [KartSettings[K], string][]) => {
      const sel = h("select", { "data-setting": key }, ...options.map(([v, l]) => h("option", { value: String(v), selected: this.settings[key] === v || (key === "cpu" && alone && this.settings.cpu === "off" && v === "normal"), disabled: key === "cpu" && alone && v === "off" }, l)));
      sel.addEventListener("change", () => {
        const raw = sel.value;
        this.settings = normalizeSettings({ ...this.settings, [key]: key === "laps" ? Number(raw) : raw });
        saveSettings(this.settings);
        this.renderSetup();
      });
      return h("label", null, h("span", null, label), sel);
    };
    const cpus = this.cpuOn() ? GRID - humans.length : 0;
    clear(this.el);
    this.el.append(
      h(
        "section",
        { class: "kt-setup" },
        h("h2", null, "🏎️ ニトロカート"),
        h(
          "div",
          { class: "kt-rules card" },
          h("p", null, "スマホをハンドルにして走るカートレース。アクセルは自動です。"),
          h(
            "ul",
            null,
            h("li", null, "スマホを横に持って傾けると曲がります。ボタンで曲がる操作もあります（いまスマホの画面でえらべます）"),
            h("li", null, "曲がりながらドリフトを押し続けると火花の色が変わり、離した瞬間に加速します"),
            h("li", null, "ニトロは押している間ぐんと加速します。燃料はコースに置いてある赤いタンクを取ると増えます"),
            h("li", null, "道の外の芝は遅くなります"),
          ),
        ),
        h("h3", null, `走る人（${humans.length} 人${cpus ? ` ＋ CPU ${cpus} 台` : ""}）`),
        h("div", { class: "kt-players" }, ...humans.map((p) => h("div", { class: "kt-player", style: `--pc:${p.color}`, "data-mode": this.modes.get(p.id) ?? "" }, this.ctx.avatar(p, { size: 40 }), h("b", null, p.name), h("small", null, MODE_LABEL[this.modes.get(p.id) ?? ""] ?? "えらんでいます…")))),
        this.ctx.players().length > 4 ? h("p", { class: "muted small" }, "画面を分けられるのは 4 人までです。5 人目からは見ているだけになります。") : null,
        h(
          "div",
          { class: "kt-form card" },
          select("course", "コース", COURSES.map((c) => [c.id, c.name])),
          select("laps", "周回", [[1, "1 周"], [2, "2 周"], [3, "3 周"], [5, "5 周"]]),
          select("cpu", alone ? "CPU の強さ" : "CPU", [["off", "入れない"], ...CPU_LEVELS.map((l): [CpuLevel, string] => [l, CPU_LEVEL_LABEL[l]])]),
        ),
        h("div", { class: "kt-buttons" }, h("button", { class: "primary big", "data-testid": "kt-start", onclick: () => void this.start() }, "レース開始")),
      ),
    );
  }

  // ---------------------------------------------------------------- 進行

  async start(): Promise<void> {
    if (this.phase !== "setup") return;
    const humans = this.humans();
    this.track = new Track(findCourse(this.settings.course));
    const cpus = this.cpuOn() ? Math.max(0, GRID - humans.length) : 0;
    // 並び：CPU が前、人は後ろ（追い上げる）
    const slots: Slot[] = [];
    const rng = seeded(4242);
    for (let i = 0; i < cpus; i++) {
      slots.push({ player: null, name: CPU_NAMES[i % CPU_NAMES.length], color: CPU_COLORS[i % CPU_COLORS.length], avatar: randomAvatar(rng), cpu: null });
    }
    for (const p of humans) slots.push({ player: p.id, name: p.name, color: p.color, avatar: p.avatar, cpu: null });
    this.slots = slots;
    this.race = new Race(this.track, { laps: this.settings.laps }, slots.length);
    slots.forEach((s, i) => {
      if (!s.player) s.cpu = new KartCpu(i, this.cpuLevel, seeded(100 + i));
    });
    this.buildPlayScreen();
    // three.js はレースが始まるときに読み込む（準備の画面を軽くする）
    const { KartView } = await import("./view");
    this.view = new KartView(this.canvas);
    this.view.setTrack(this.track);
    await this.view.setKarts(slots.map((s) => ({ avatar: s.avatar, color: s.color })));
    this.firstFinishAt = null;
    this.allDoneAt = null;
    this.setPhase("count");
    for (const p of humans) this.ctx.setUi(p, this.controllerScreen(p));
  }

  private setPhase(p: Phase): void {
    this.phase = p;
    this.phaseAt = this.ctx.now();
    this.lastSent.clear();
  }

  private buildPlayScreen(): void {
    clear(this.el);
    this.stageEl.replaceChildren(this.canvas, this.hudEl, this.mapCanvas, this.bannerEl);
    this.el.append(this.stageEl, h("div", { class: "kt-bar" }, h("button", { onclick: () => this.finish(true), "data-testid": "kt-quit" }, "終了して結果へ")));
    this.huds = this.slots
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => s.player)
      .map(({ s }) => {
        const place = h("div", { class: "kt-place" });
        const lap = h("div", { class: "kt-lap" });
        const fuel = h("i");
        const done = h("div", { class: "kt-done" });
        const p = this.ctx.player(s.player!);
        const el = h(
          "div",
          { class: "kt-vp", style: `--pc:${s.color}` },
          h("div", { class: "kt-tag" }, p ? this.ctx.avatar(p, { size: 30 }) : null, h("b", null, s.name)),
          place,
          lap,
          h("div", { class: "kt-fuel" }, h("span", null, "NITRO"), h("div", { class: "kt-gauge" }, fuel)),
          done,
        );
        return { el, place, lap, fuel, done };
      });
    this.hudEl.replaceChildren(...this.huds.map((x) => x.el));
  }

  /** スマホでえらんだ操作（準備の画面に出す） */
  onCustom(p: GamePlayer, data: unknown): void {
    const m = (data as Partial<KartChoice> | null)?.mode;
    if (m !== "tilt" && m !== "buttons") return;
    this.modes.set(p.id, m);
    if (this.phase === "setup") this.renderSetup();
  }

  onInput({ player, event }: GameInput): void {
    const r = this.race;
    if (!r) return;
    const i = this.slots.findIndex((s) => s.player === player.id);
    if (i < 0) return;
    const inp = r.karts[i].input;
    if (event.kind === "stick" && event.id === "steer") inp.steer = Math.max(-1, Math.min(1, event.x));
    else if (event.kind === "press" || event.kind === "release") {
      const on = event.kind === "press";
      if (event.id === "drift") inp.drift = on;
      else if (event.id === "nitro") inp.nitro = on;
      else if (event.id === "brake") inp.brake = on;
    }
  }

  onPlayerLeave(p: GamePlayer): void {
    // 切断中は自動で走らせる（戻れば続きから）
    const i = this.slots.findIndex((s) => s.player === p.id);
    if (i >= 0 && this.race) this.race.karts[i].input = { steer: 0, drift: false, nitro: false, brake: false };
  }

  onPlayerReturn(p: GamePlayer): void {
    this.lastSent.delete(p.id);
    if (this.phase === "setup") this.renderSetup();
    this.ctx.setUi(p, this.controllerScreen(p));
  }

  onPlayerJoin(): void {
    if (this.phase === "setup") this.showSetup();
  }

  tick(dt: number, now: number): void {
    const r = this.race;
    if (!r || !this.view) return;
    const since = now - this.phaseAt;
    if (this.phase === "count") {
      const left = Math.ceil((COUNT_MS - since) / 1000);
      if (left !== this.lastCount) {
        this.lastCount = left;
        if (left > 0 && left <= 3) this.ctx.sound("tick");
        this.banner(left > 3 ? h("div", { class: "kt-sub" }, `${findCourse(this.settings.course).name}・${this.settings.laps} 周`) : left > 0 ? h("div", { class: "kt-count" }, String(left)) : null);
      }
      if (since >= COUNT_MS) {
        this.setPhase("race");
        r.active = true;
        this.ctx.sound("go");
        this.banner(h("div", { class: "kt-count go" }, "GO!"));
        setTimeout(() => this.phase === "race" && this.banner(null), 900);
      }
    }
    if (this.phase === "race" || this.phase === "finish") {
      this.slots.forEach((s, i) => {
        const k = r.karts[i];
        if (s.cpu) s.cpu.update(r, dt);
        else if (s.player && this.ctx.player(s.player)?.status !== "connected" && k.finishedAt == null) k.input = { steer: autoSteer(r.track, k), drift: false, nitro: false, brake: false };
      });
      for (const e of r.step(dt)) this.onEvent(e, now);
      const humansDone = this.slots.every((s, i) => !s.player || r.karts[i].finishedAt != null);
      if (humansDone && this.allDoneAt == null) {
        this.allDoneAt = now;
        this.setPhase("finish");
      }
      if (this.allDoneAt != null && now - this.allDoneAt > END_MS) return this.finish(false);
      if (this.firstFinishAt != null && now - this.firstFinishAt > WAIT_AFTER_FIRST_MS) return this.finish(false);
    }
    this.view.render(r, this.viewports(), now, dt);
    this.renderHud();
    this.drawMap();
    if (now - this.sendAt > 150) {
      this.sendAt = now;
      this.sendStatus();
    }
  }

  private onEvent(e: RaceEvent, now: number): void {
    const p = (i: number) => {
      const id = this.slots[i]?.player;
      return id ? this.ctx.player(id) : undefined;
    };
    const vib = (i: number, pattern: number | number[]) => {
      const pl = p(i);
      if (pl) this.ctx.vibrate(pl, pattern);
    };
    const human = (i: number) => !!this.slots[i]?.player;
    switch (e.type) {
      case "fuel":
        if (human(e.kart)) this.ctx.sound("pickup");
        vib(e.kart, 30);
        break;
      case "turbo":
        if (human(e.kart)) this.ctx.sound("boost");
        vib(e.kart, e.level >= 2 ? [40, 30, 60] : 40);
        break;
      case "driftLevel":
        vib(e.kart, 15);
        break;
      case "wall":
        if (human(e.kart)) this.ctx.sound("wall");
        vib(e.kart, 80);
        break;
      case "bump":
        if (human(e.a) || human(e.b)) this.ctx.sound("bump");
        vib(e.a, 60);
        vib(e.b, 60);
        break;
      case "lap":
        if (human(e.kart)) this.ctx.sound("lap");
        vib(e.kart, [30, 40, 30]);
        break;
      case "finish":
        if (this.firstFinishAt == null) this.firstFinishAt = now;
        if (human(e.kart)) {
          this.ctx.sound(e.place === 1 ? "win" : "ok");
          vib(e.kart, [60, 40, 60, 40, 120]);
          this.view?.setExpression(e.kart, e.place <= 3 ? "joy" : "normal");
        }
        break;
    }
    // ニトロを使い始めた音は、入力が変わった所で鳴らす（tick で見る）
  }

  /** 画面の分け方：1 人は全体、2 人は上下、3・4 人は 4 分割（3 人のときの右下は地図） */
  private viewports(): Viewport[] {
    const W = this.stageEl.clientWidth, H = this.stageEl.clientHeight;
    const ids = this.slots.map((s, i) => ({ s, i })).filter(({ s }) => s.player).map(({ i }) => i);
    const n = ids.length;
    const gap = 3;
    if (n <= 1) return ids.map((kart) => ({ kart, x: 0, y: 0, w: W, h: H }));
    if (n === 2) return ids.map((kart, j) => ({ kart, x: 0, y: j * (H / 2 + gap / 2), w: W, h: H / 2 - gap / 2 }));
    const w2 = (W - gap) / 2, h2 = (H - gap) / 2;
    return ids.map((kart, j) => ({ kart, x: (j % 2) * (w2 + gap), y: Math.floor(j / 2) * (h2 + gap), w: w2, h: h2 }));
  }

  private renderHud(): void {
    const r = this.race!;
    const vps = this.viewports();
    vps.forEach((vp, j) => {
      const hud = this.huds[j];
      if (!hud) return;
      const k = r.karts[vp.kart];
      const st = hud.el.style;
      st.left = `${vp.x}px`;
      st.top = `${vp.y}px`;
      st.width = `${vp.w}px`;
      st.height = `${vp.h}px`;
      const place = String(k.place);
      if (hud.place.dataset.v !== place) {
        hud.place.dataset.v = place;
        hud.place.replaceChildren(h("b", null, place), h("small", null, `/${r.karts.length}`));
      }
      const lap = k.finishedAt != null ? "FINISH" : `LAP ${r.lapOf(k)}/${r.opts.laps}`;
      if (hud.lap.textContent !== lap) hud.lap.textContent = lap;
      hud.fuel.style.width = `${Math.round(k.fuel * 100)}%`;
      hud.fuel.classList.toggle("on", k.nitroOn);
      hud.el.classList.toggle("drift", k.drift !== 0 && driftLevel(k.charge) > 0);
      const done = k.finishedAt != null ? `${k.place} 位でゴール！ ${fmtTime(k.finishedAt)}` : "";
      if (hud.done.textContent !== done) hud.done.textContent = done;
    });
    // 3 人のときは右下に大きな地図、4 人は真ん中、2 人は境目の右、1 人は右上
    const n = vps.length;
    const W = this.stageEl.clientWidth, H = this.stageEl.clientHeight;
    const size = n === 3 ? Math.min((W - 3) / 2, (H - 3) / 2) * 0.9 : Math.min(n === 4 ? 160 : 200, Math.min(W, H) * 0.3);
    const ms = this.mapCanvas.style;
    if (n === 3) {
      ms.left = `${(W - 3) / 2 + 3 + ((W - 3) / 2 - size) / 2}px`;
      ms.top = `${(H - 3) / 2 + 3 + ((H - 3) / 2 - size) / 2}px`;
    } else if (n === 2) {
      ms.left = `${W - size - 10}px`;
      ms.top = `${H / 2 - size / 2}px`;
    } else if (n === 4) {
      ms.left = `${(W - size) / 2}px`;
      ms.top = `${(H - size) / 2}px`;
    } else {
      ms.left = `${W - size - 10}px`;
      ms.top = `10px`;
    }
    ms.width = ms.height = `${size}px`;
  }

  private drawMap(): void {
    const r = this.race!, tr = r.track;
    const c = this.mapCanvas, g = c.getContext("2d");
    if (!g) return;
    const S = 220;
    if (c.width !== S) c.width = c.height = S;
    if (!this.mapBounds) {
      const xs = tr.pts.map((p) => p.p[0]), zs = tr.pts.map((p) => p.p[1]);
      this.mapBounds = { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
    }
    const b = this.mapBounds;
    const scale = (S - 24) / Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
    const ox = (S - (b.maxX - b.minX) * scale) / 2, oz = (S - (b.maxZ - b.minZ) * scale) / 2;
    const X = (x: number) => ox + (x - b.minX) * scale, Z = (z: number) => oz + (z - b.minZ) * scale;
    g.clearRect(0, 0, S, S);
    g.lineJoin = "round";
    g.beginPath();
    tr.pts.forEach((p, i) => (i ? g.lineTo(X(p.p[0]), Z(p.p[1])) : g.moveTo(X(p.p[0]), Z(p.p[1]))));
    g.closePath();
    g.strokeStyle = "rgba(255,255,255,.9)";
    g.lineWidth = 9;
    g.stroke();
    g.strokeStyle = "#596273";
    g.lineWidth = 6;
    g.stroke();
    // CPU を先に、人を上に
    const order = r.karts.map((_, i) => i).sort((a, b2) => Number(!!this.slots[a].player) - Number(!!this.slots[b2].player));
    for (const i of order) {
      const k = r.karts[i];
      const human = !!this.slots[i].player;
      g.beginPath();
      g.arc(X(k.p[0]), Z(k.p[1]), human ? 7 : 4.5, 0, Math.PI * 2);
      g.fillStyle = this.slots[i].color;
      g.fill();
      g.lineWidth = human ? 2.5 : 1.5;
      g.strokeStyle = "#fff";
      g.stroke();
    }
  }
  private mapBounds: { minX: number; maxX: number; minZ: number; maxZ: number } | null = null;

  private banner(content: Node | null): void {
    this.bannerEl.replaceChildren(...(content ? [content] : []));
    this.bannerEl.classList.toggle("show", !!content);
  }

  // ---------------------------------------------------------------- コントローラ

  private controllerScreen(p: GamePlayer): UiScreen {
    return { key: "kart", orientation: "landscape", accent: p.color, body: [{ type: "custom", game: "kart", props: { color: p.color, name: p.name, setup: this.phase === "setup", mode: this.modes.get(p.id) } }] };
  }

  private statusFor(id: PlayerId): KartStatus {
    const r = this.race;
    const i = this.slots.findIndex((s) => s.player === id);
    const p = this.ctx.player(id);
    const since = this.ctx.now() - this.phaseAt;
    if (!r || i < 0) return { phase: this.phase, color: p?.color ?? "#888", place: 0, count: 0, lap: 0, laps: this.settings.laps, fuel: 0, drift: 0, finished: false, countdown: null };
    const k = r.karts[i];
    return {
      phase: this.phase,
      color: this.slots[i].color,
      place: k.place,
      count: r.karts.length,
      lap: r.lapOf(k),
      laps: r.opts.laps,
      fuel: Math.round(k.fuel * 100) / 100,
      drift: k.drift !== 0 ? driftLevel(k.charge) : 0,
      finished: k.finishedAt != null,
      countdown: this.phase === "count" ? Math.max(0, Math.ceil((COUNT_MS - since) / 1000)) : null,
    };
  }

  private sendStatus(): void {
    for (const p of this.humans()) {
      const st = JSON.stringify(this.statusFor(p.id));
      if (this.lastSent.get(p.id) === st) continue;
      this.lastSent.set(p.id, st);
      this.ctx.sendCustom(p, JSON.parse(st));
    }
  }

  // ---------------------------------------------------------------- 終わり

  finish(quit: boolean): void {
    const r = this.race;
    if (!r) return;
    this.race = null;
    const order = r.karts.map((k, i) => ({ k, s: this.slots[i] })).sort((a, b) => a.k.place - b.k.place);
    const ranking: ResultEntry[] = order
      .filter(({ s }) => s.player)
      .map(({ k, s }) => ({
        player: s.player!,
        rank: k.place,
        score: `${k.place} 位`,
        note: k.finishedAt != null ? fmtTime(k.finishedAt) : "ゴールできず",
      }));
    const list = order.map(({ k, s }) => `${k.place}. ${s.player ? s.name : `${s.name}（CPU）`}`).join("　");
    this.ctx.end({ title: quit ? "レース終了" : "ゴール！", ranking, message: list });
  }
}

function fmtTime(sec: number): string {
  const m = Math.floor(sec / 60), s = sec - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, "0")}`;
}

function seeded(seed: number): () => number {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const mod: GameModule = {
  meta: {
    id: "kart",
    name: "ニトロカート",
    description: "スマホをハンドルにして走る 3D カートレース。ドリフトとニトロで抜け出そう（CPU と 8 台で走ります）",
    minPlayers: 1,
    maxPlayers: 4,
    icon: "🏎️",
  },
  create: () => new KartGame(),
};
export default mod;
