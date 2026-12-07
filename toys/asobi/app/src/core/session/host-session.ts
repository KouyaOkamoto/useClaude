// 親機のセッション：プレイヤー枠の管理・hello の処理・再接続・heartbeat・クロック補正。
// Transport の種類（WebRTC / BroadcastChannel / Loopback）には依存しない。
import type { AsobiConfig } from "../config";
import { avatarEquals, normalizeAvatar, type AvatarData } from "../avatar/schema";
import { hostLink, type HostLink } from "../protocol/link";
import { PROTOCOL_VERSION, type Channel, type ControlEvent, type Envelope, type PlayerId, type PlayerStatus, type PlayerView, type RejectReason, type ToController, type ToHost } from "../protocol/messages";
import type { Serializer } from "../protocol/serializer";
import type { Transport } from "../transport/types";
import type { UiScreen } from "../ui/types";
import { Emitter } from "../util/emitter";
import { ClockEstimator } from "./clock";
import { occupiesSlot, transition, type PlayerEvent } from "./player-state";
import { randomToken } from "./token-store";

export const PLAYER_COLORS = ["#e5484d", "#3e8ef7", "#30a46c", "#f5a524", "#8e4ec6", "#12a594", "#e93d82", "#8d6e63", "#5b5bd6", "#ff8a3d"];
export const PLAYER_ICONS = ["🐶", "🐱", "🐰", "🦊", "🐻", "🐼", "🐸", "🐧", "🐨", "🐯"];

export interface HostPlayer {
  readonly id: PlayerId;
  readonly token: string;
  name: string;
  color: string;
  icon: string;
  /** 正規化済みのアバター */
  avatar: AvatarData;
  /** 入室順（1 始まり、退室しても詰めない） */
  readonly order: number;
  status: PlayerStatus;
  link: HostLink | null;
  readonly clock: ClockEstimator;
  joinedAt: number;
  disconnectedAt: number | null;
  lastHeard: number;
  /** 親機とコントローラのビルドが違う */
  buildMismatch: boolean;
  /** 最後に送った画面（再接続したら送り直す） */
  ui: UiScreen | null;
  /** 診断用：受信数の記録（チャネルごと、直近1秒） */
  rate: { ctrl: RateMeter; input: RateMeter };
}

export type LeaveReason = "left" | "kicked" | "expired";

export interface SessionPolicy {
  /** 新しいプレイヤーを受け付けるか。受け付けないなら理由を返す */
  admitNew(): { ok: true } | { ok: false; reason: RejectReason; message: string };
}

export interface ControlInput {
  player: HostPlayer;
  event: ControlEvent;
  /** event.at（コントローラの時計）を親機の時計に直した値。推定できなければ null */
  hostAt: number | null;
  /** 受け取った時刻（親機の時計） */
  receivedAt: number;
  channel: Channel;
}

export class RateMeter {
  private times: number[] = [];
  total = 0;
  hit(now: number): void {
    this.total++;
    this.times.push(now);
    while (this.times.length && now - this.times[0] > 1000) this.times.shift();
  }
  perSecond(now: number): number {
    while (this.times.length && now - this.times[0] > 1000) this.times.shift();
    return this.times.length;
  }
}

export interface HostSessionOptions {
  build: string;
  now?: () => number;
  serializer?: Serializer;
  /** hello を待つ上限（ms） */
  helloTimeoutMs?: number;
}

export class HostSession {
  readonly players = new Map<PlayerId, HostPlayer>();
  /** 新しいプレイヤーが入った */
  readonly joined = new Emitter<[HostPlayer]>();
  /** 切断していたプレイヤーが戻った（同じ token） */
  readonly resumed = new Emitter<[HostPlayer]>();
  /** 状態が変わった（connecting / connected / disconnected） */
  readonly statusChanged = new Emitter<[HostPlayer, PlayerStatus]>();
  /** 枠を離れた（left） */
  readonly left = new Emitter<[HostPlayer, LeaveReason]>();
  /** 一覧（名前・色・アバター・状態）が変わった */
  readonly rosterChanged = new Emitter<[]>();
  readonly control = new Emitter<[ControlInput]>();
  readonly custom = new Emitter<[HostPlayer, string, unknown]>();
  /** 受け付けを断った（満員など） */
  readonly rejected = new Emitter<[RejectReason, string]>();

  policy: SessionPolicy;
  private readonly now: () => number;
  private orderSeq = 0;
  private pingSeq = 0;
  private pingSent = new Map<number, number>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private rosterQueued = false;

  constructor(
    private cfg: Pick<AsobiConfig, "maxPlayers" | "holdMs" | "heartbeatMs" | "heartbeatTimeoutMs">,
    private readonly opts: HostSessionOptions,
  ) {
    this.now = opts.now ?? (() => performance.now());
    this.policy = { admitNew: () => this.defaultAdmit() };
  }

  /** heartbeat を回し始める（テストでは呼ばずに heartbeat() を直接呼ぶ） */
  start(): void {
    this.timer ??= setInterval(() => this.heartbeat(), this.cfg.heartbeatMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  setMaxPlayers(n: number): void {
    this.cfg = { ...this.cfg, maxPlayers: n };
  }
  get maxPlayers(): number {
    return this.cfg.maxPlayers;
  }

  /** 枠を使っているプレイヤー（入室順） */
  list(): HostPlayer[] {
    return [...this.players.values()].filter((p) => occupiesSlot(p.status)).sort((a, b) => a.order - b.order);
  }
  /** いま操作できるプレイヤー */
  active(): HostPlayer[] {
    return this.list().filter((p) => p.status === "connected" || p.status === "connecting");
  }
  get occupied(): number {
    return this.list().length;
  }
  get isFull(): boolean {
    return this.occupied >= this.cfg.maxPlayers;
  }

  private defaultAdmit(): ReturnType<SessionPolicy["admitNew"]> {
    if (this.isFull) return { ok: false, reason: "full", message: `満員です（最大 ${this.cfg.maxPlayers} 人）` };
    return { ok: true };
  }

  /** 新しい通信路を受け取る。hello が来たらプレイヤーに結びつける */
  attach(transport: Transport): void {
    const link = hostLink(transport, this.opts.serializer);
    let player: HostPlayer | null = null;
    const helloTimer = setTimeout(() => !player && link.close("hello timeout"), this.opts.helloTimeoutMs ?? 10_000);

    link.on((e, ch) => {
      if (!player) {
        if (e.t !== "hello") return;
        clearTimeout(helloTimer);
        player = this.onHello(link, e.p);
        // 最初の ping は player を結びつけてから送る（pong がすぐ返っても取りこぼさない）
        if (player) this.sendPing(player);
        return;
      }
      if (player.link !== link) return; // 置き換えられた古い通信路
      player.lastHeard = this.now();
      player.rate[ch].hit(this.now());
      this.onMessage(player, e, ch);
    });
    transport.onClose((reason) => {
      clearTimeout(helloTimer);
      if (player && player.link === link) this.lose(player, `transport closed: ${reason}`);
    });
  }

  private onHello(link: HostLink, hello: ToHost["hello"]): HostPlayer | null {
    if (hello.protocol !== PROTOCOL_VERSION) {
      link.send("reject", { reason: "version", message: "親機と版が違います。両方のページを再読み込みしてください" });
      setTimeout(() => link.close("version mismatch"), 200);
      this.rejected.emit("version", "版が違う");
      return null;
    }
    const existing = hello.token ? [...this.players.values()].find((p) => p.token === hello.token && p.status !== "left") : undefined;
    if (existing) {
      const old = existing.link;
      existing.link = link;
      old?.close("replaced by new connection");
      existing.buildMismatch = hello.build !== this.opts.build;
      // 再接続：スマホが持っているアバターを使う（載っていなければ親機が覚えているもの）
      if (hello.avatar !== undefined) existing.avatar = normalizeAvatar(hello.avatar);
      existing.lastHeard = this.now();
      existing.disconnectedAt = null;
      existing.clock.reset();
      this.apply(existing, "resume");
      link.send("welcome", { player: this.view(existing), token: existing.token, resumed: true, build: this.opts.build });
      link.send("ui", { screen: existing.ui });
      this.resumed.emit(existing);
      this.queueRoster();
      return existing;
    }
    const admit = this.policy.admitNew();
    if (!admit.ok) {
      link.send("reject", { reason: admit.reason, message: admit.message });
      setTimeout(() => link.close(`rejected: ${admit.reason}`), 200);
      this.rejected.emit(admit.reason, admit.message);
      return null;
    }
    const order = ++this.orderSeq;
    const used = new Set(this.list().map((p) => p.color));
    const color = PLAYER_COLORS.find((c) => !used.has(c)) ?? PLAYER_COLORS[order % PLAYER_COLORS.length];
    const usedIcons = new Set(this.list().map((p) => p.icon));
    const icon = PLAYER_ICONS.find((c) => !usedIcons.has(c)) ?? PLAYER_ICONS[order % PLAYER_ICONS.length];
    const p: HostPlayer = {
      id: `p${order}`,
      token: randomToken(),
      name: cleanName(hello.name) || `プレイヤー${order}`,
      color,
      icon,
      avatar: normalizeAvatar(hello.avatar),
      order,
      status: "connecting",
      link,
      clock: new ClockEstimator(),
      joinedAt: this.now(),
      disconnectedAt: null,
      lastHeard: this.now(),
      buildMismatch: hello.build !== this.opts.build,
      ui: null,
      rate: { ctrl: new RateMeter(), input: new RateMeter() },
    };
    this.players.set(p.id, p);
    link.send("welcome", { player: this.view(p), token: p.token, resumed: false, build: this.opts.build });
    link.send("ui", { screen: null });
    this.joined.emit(p);
    this.statusChanged.emit(p, p.status);
    this.queueRoster();
    return p;
  }

  private onMessage(p: HostPlayer, e: Envelope<ToHost>, ch: Channel): void {
    switch (e.t) {
      case "pong": {
        const h0 = this.pingSent.get(e.p.id);
        if (h0 == null || e.p.h !== h0) return;
        p.clock.add({ h0, c: e.p.c, h1: this.now() });
        if (p.status === "connecting") this.apply(p, "synced");
        return;
      }
      case "control":
        this.control.emit({ player: p, event: e.p, hostAt: p.clock.toHost(e.p.at), receivedAt: this.now(), channel: ch });
        return;
      case "profile": {
        if (e.p.name != null) p.name = cleanName(e.p.name) || p.name;
        if (e.p.icon != null && [...e.p.icon].length <= 2) p.icon = e.p.icon;
        if (e.p.color != null && PLAYER_COLORS.includes(e.p.color) && !this.list().some((o) => o !== p && o.color === e.p.color)) p.color = e.p.color;
        this.queueRoster();
        return;
      }
      case "avatar": {
        // ロビーにいる間（画面が null）だけ受け付ける
        if (p.ui !== null) return;
        const a = normalizeAvatar(e.p);
        if (avatarEquals(a, p.avatar)) return;
        p.avatar = a;
        this.queueRoster();
        return;
      }
      case "custom":
        this.custom.emit(p, e.p.game, e.p.data);
        return;
      case "leave":
        this.remove(p, "left");
        return;
      case "hello":
        return;
    }
  }

  /** heartbeat：ping を送り、黙っている通信路を切断扱いにし、保持時間を過ぎた枠を解放する */
  heartbeat(): void {
    const now = this.now();
    for (const p of [...this.players.values()]) {
      if (p.status === "connected" || p.status === "connecting") {
        if (now - p.lastHeard > this.cfg.heartbeatTimeoutMs) {
          this.lose(p, "heartbeat timeout");
          continue;
        }
        this.sendPing(p);
      } else if (p.status === "disconnected" && p.disconnectedAt != null && now - p.disconnectedAt > this.cfg.holdMs) {
        this.remove(p, "expired");
      }
    }
    // 古い ping の記録を捨てる
    for (const [id, t] of this.pingSent) if (now - t > 30_000) this.pingSent.delete(id);
  }

  private sendPing(p: HostPlayer): void {
    const id = ++this.pingSeq;
    const h = this.now();
    this.pingSent.set(id, h);
    p.link?.send("ping", { id, h, rtt: p.clock.rtt });
  }

  private lose(p: HostPlayer, reason: string): void {
    const link = p.link;
    p.link = null;
    link?.close(reason);
    if (this.apply(p, "lost")) p.disconnectedAt = this.now();
  }

  /** 枠を解放する（left） */
  remove(p: HostPlayer, reason: LeaveReason): void {
    if (p.status === "left") return;
    const link = p.link;
    p.link = null;
    if (reason === "kicked") link?.send("reject", { reason: "kicked", message: "親機から退出させられました" });
    if (reason === "expired" || reason === "kicked") link?.send("bye", { reason });
    setTimeout(() => link?.close(reason), 100);
    this.apply(p, reason === "kicked" ? "kick" : reason === "expired" ? "expire" : "leave");
    this.players.delete(p.id);
    this.left.emit(p, reason);
    this.queueRoster();
  }

  private apply(p: HostPlayer, ev: PlayerEvent): boolean {
    const next = transition(p.status, ev);
    if (!next) return false;
    if (next === p.status) return true;
    p.status = next;
    if (next !== "left") this.statusChanged.emit(p, next);
    this.queueRoster();
    return true;
  }

  // ---------------------------------------------------------------- 送信

  send<K extends keyof ToController & string>(p: HostPlayer, t: K, payload: ToController[K], ch: Channel = "ctrl"): void {
    p.link?.send(t, payload, ch);
  }

  broadcast<K extends keyof ToController & string>(t: K, payload: ToController[K], ch: Channel = "ctrl"): void {
    for (const p of this.list()) this.send(p, t, payload, ch);
  }

  /** 画面を送る（同じ内容なら送らない）。切断中でも覚えておき、戻ったら送る */
  setUi(p: HostPlayer, screen: UiScreen | null): void {
    if (p.ui === screen || JSON.stringify(p.ui) === JSON.stringify(screen)) return;
    p.ui = screen;
    this.send(p, "ui", { screen });
  }

  view(p: HostPlayer): PlayerView {
    return { id: p.id, name: p.name, color: p.color, icon: p.icon, avatar: p.avatar, order: p.order, status: p.status };
  }

  /** 一覧の送信をまとめる（同じフレームで何度変わっても1回） */
  private queueRoster(): void {
    if (this.rosterQueued) return;
    this.rosterQueued = true;
    queueMicrotask(() => {
      this.rosterQueued = false;
      const players = this.list().map((p) => this.view(p));
      for (const p of this.list()) this.send(p, "roster", { players, you: p.id });
      this.rosterChanged.emit();
    });
  }

  kick(p: HostPlayer): void {
    this.remove(p, "kicked");
  }

  close(): void {
    this.stop();
    for (const p of this.players.values()) p.link?.close("session closed");
  }
}

export function cleanName(s: string | undefined): string {
  return [...(s ?? "").replace(/[\u0000-\u001f]/g, "").trim()].slice(0, 12).join("");
}
