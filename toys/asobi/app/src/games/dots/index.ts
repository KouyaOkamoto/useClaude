// みんなで動かす点（基盤の検証用サンプル）
// 各自のスティックで、親機の画面上の自分の色の点を動かす。スティックは input チャネル（順序なし・再送なし）で届く。
// 受信レート・届かなかった間隔（ギャップ）を表示して、input チャネルの様子を確かめる。
import type { GameInput, GameModule, GamePlayer, HostGame, HostGameContext } from "../../core/game/types";
import { h } from "../../core/ui/dom";

interface Dot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  dist: number;
  trail: { x: number; y: number }[];
  /** 直近1秒に届いたスティックの数 */
  times: number[];
  lastAt: number;
  maxGap: number;
  /** 順序が入れ替わって届いた数（at が前より古い） */
  reordered: number;
  lastEventAt: number;
}

const SPEED = 0.6; // 画面幅に対する 1 秒あたりの移動量

class Dots implements HostGame {
  private ctx!: HostGameContext;
  private dots = new Map<string, Dot>();
  private canvas = h("canvas", { class: "dots-canvas", "data-testid": "dots-canvas" });
  private stats = h("div", { class: "dots-stats", "data-testid": "dots-stats" });
  private statTimer: ReturnType<typeof setInterval> | null = null;
  private ro: ResizeObserver | null = null;

  init(ctx: HostGameContext): void {
    this.ctx = ctx;
    ctx.root.append(h("div", { class: "dots" }, this.canvas, h("div", { class: "dots-side" }, this.stats, h("button", { onclick: () => this.finish() }, "終了して結果へ"))));
    for (const p of ctx.players()) this.add(p);
    ctx.setUi("all", (p) => this.screen(p));
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.canvas);
    this.resize();
    this.statTimer = setInterval(() => this.renderStats(), 500);
  }

  private screen(p: GamePlayer) {
    return { key: "dots", accent: p.color, orientation: "any" as const, body: [{ type: "message" as const, text: "スティックで自分の色の点を動かす", size: "s" as const }, { type: "stick" as const, id: "move", rate: 30 }] };
  }

  private add(p: GamePlayer): void {
    if (this.dots.has(p.id)) return;
    this.dots.set(p.id, { x: 0.2 + Math.random() * 0.6, y: 0.2 + Math.random() * 0.6, vx: 0, vy: 0, dist: 0, trail: [], times: [], lastAt: 0, maxGap: 0, reordered: 0, lastEventAt: -Infinity });
  }

  private resize(): void {
    const r = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
  }

  onInput({ player, event, receivedAt }: GameInput): void {
    if (event.kind !== "stick") return;
    const d = this.dots.get(player.id);
    if (!d) return;
    if (event.at < d.lastEventAt) {
      d.reordered++;
      return; // 古い値は捨てる（順序なしチャネルなので入れ替わりうる）
    }
    d.lastEventAt = event.at;
    d.vx = event.x;
    d.vy = event.y;
    if (d.lastAt && (event.x || event.y)) d.maxGap = Math.max(d.maxGap, receivedAt - d.lastAt);
    d.lastAt = receivedAt;
    d.times.push(receivedAt);
  }

  tick(dt: number): void {
    const c = this.canvas;
    const g = c.getContext("2d")!;
    const W = c.width, H = c.height;
    const aspect = W / Math.max(1, H);
    for (const d of this.dots.values()) {
      const nx = Math.min(1, Math.max(0, d.x + d.vx * SPEED * dt));
      const ny = Math.min(1, Math.max(0, d.y + d.vy * SPEED * dt * aspect));
      d.dist += Math.hypot((nx - d.x) * aspect, ny - d.y);
      d.x = nx;
      d.y = ny;
      d.trail.push({ x: nx, y: ny });
      if (d.trail.length > 60) d.trail.shift();
    }
    g.clearRect(0, 0, W, H);
    g.strokeStyle = "rgba(128,128,128,.15)";
    g.lineWidth = 1;
    for (let i = 1; i < 10; i++) {
      g.beginPath();
      g.moveTo((W * i) / 10, 0);
      g.lineTo((W * i) / 10, H);
      g.moveTo(0, (H * i) / 10);
      g.lineTo(W, (H * i) / 10);
      g.stroke();
    }
    const r = Math.max(10, Math.min(W, H) * 0.03);
    // 点が端で欠けないよう、半径ぶん内側に写す
    const X = (v: number) => r + v * (W - 2 * r), Y = (v: number) => r * 4.2 + v * (H - r * 5.2);
    for (const p of this.ctx.players()) {
      const d = this.dots.get(p.id);
      if (!d) continue;
      g.globalAlpha = p.status === "connected" ? 1 : 0.3;
      g.strokeStyle = p.color;
      g.lineWidth = r * 0.4;
      g.lineCap = "round";
      g.beginPath();
      d.trail.forEach((t, i) => (i ? g.lineTo(X(t.x), Y(t.y)) : g.moveTo(X(t.x), Y(t.y))));
      g.globalAlpha *= 0.35;
      g.stroke();
      g.globalAlpha = p.status === "connected" ? 1 : 0.3;
      g.fillStyle = p.color;
      g.beginPath();
      g.arc(X(d.x), Y(d.y), r, 0, Math.PI * 2);
      g.fill();
      // 点の上にアバター（読み込みが終わるまでは描かない。毎フレーム描き直すので次で出る）
      const img = this.ctx.avatarImage(p, { size: 64 });
      const s = r * 2.6;
      if (img.complete) g.drawImage(img, X(d.x) - s / 2, Y(d.y) - r * 1.3 - s, s, s);
    }
    g.globalAlpha = 1;
  }

  private renderStats(): void {
    const now = this.ctx.now();
    const t = h("table", { class: "grid" }, h("tr", null, h("th", null, ""), h("th", null, "受信/秒"), h("th", null, "最大の間隔"), h("th", null, "順序入替"), h("th", null, "RTT")));
    for (const p of this.ctx.players()) {
      const d = this.dots.get(p.id);
      if (!d) continue;
      while (d.times.length && now - d.times[0] > 1000) d.times.shift();
      const rtt = this.ctx.rtt(p);
      t.append(h("tr", null, h("td", { style: `color:${p.color}` }, h("span", { class: "bz-player" }, this.ctx.avatar(p, { size: 28 }), p.name)), h("td", null, String(d.times.length)), h("td", null, d.maxGap ? `${Math.round(d.maxGap)}ms` : "—"), h("td", null, String(d.reordered)), h("td", null, rtt == null ? "—" : `${Math.round(rtt)}ms`)));
    }
    this.stats.replaceChildren(t, h("p", { class: "muted small" }, "スティックは input チャネル（ordered:false, maxRetransmits:0）。動かしている間は約 30 回/秒。止めたときの 0,0 だけは ctrl チャネルで確実に送る。"));
  }

  private finish(): void {
    const ranking = [...this.ctx.players()].sort((a, b) => (this.dots.get(b.id)?.dist ?? 0) - (this.dots.get(a.id)?.dist ?? 0)).map((p) => ({ player: p.id, score: `移動 ${(this.dots.get(p.id)?.dist ?? 0).toFixed(1)}` }));
    this.ctx.end({ title: "みんなで動かす点", message: "よく動いた順", ranking });
  }

  onPlayerJoin(p: GamePlayer): void {
    this.add(p);
    this.ctx.setUi(p, this.screen(p));
  }

  onPlayerLeave(p: GamePlayer): void {
    const d = this.dots.get(p.id);
    if (d) d.vx = d.vy = 0;
  }

  dispose(): void {
    if (this.statTimer) clearInterval(this.statTimer);
    this.ro?.disconnect();
  }
}

const mod: GameModule = {
  meta: { id: "dots", name: "みんなで動かす点", icon: "🟢", description: "各自のスティックで、画面上の自分の色の点を動かす（input チャネルの確認）", minPlayers: 1, maxPlayers: 8, joinInProgress: true, sample: true },
  create: () => new Dots(),
};
export default mod;
