// コントローラのセッション：hello → welcome、ping への pong、親機の沈黙の検知、受信の振り分け。
import { avatarEquals, type AvatarData } from "../avatar/schema";
import { controllerLink, type ControllerLink } from "../protocol/link";
import { PROTOCOL_VERSION, type Channel, type ControlEvent, type PlayerId, type PlayerView, type ToController, type ToHost } from "../protocol/messages";
import type { Serializer } from "../protocol/serializer";
import type { Transport } from "../transport/types";
import type { UiScreen } from "../ui/types";
import { Emitter } from "../util/emitter";
import type { TokenStore } from "./token-store";

export interface ControllerSessionOptions {
  build: string;
  store: TokenStore;
  /** この時間 ping が来なければ切断とみなす（ms） */
  timeoutMs: number;
  now?: () => number;
  serializer?: Serializer;
}

export class ControllerSession {
  readonly link: ControllerLink;
  readonly welcomed = new Emitter<[ToController["welcome"]]>();
  readonly rejected = new Emitter<[ToController["reject"]]>();
  readonly ui = new Emitter<[UiScreen | null]>();
  readonly roster = new Emitter<[PlayerView[]]>();
  readonly custom = new Emitter<[string, unknown]>();
  readonly vibrate = new Emitter<[number | number[]]>();
  readonly sound = new Emitter<[string]>();
  /** 通信が途絶えた（closed の理由）。この後は新しい通信路で作り直す */
  readonly lost = new Emitter<[string]>();

  me: PlayerView | null = null;
  players: PlayerView[] = [];
  /** 親機が測った RTT（ping に載ってくる） */
  rtt: number | null = null;
  buildMismatch = false;
  private lastPing: number;
  private watchdog: ReturnType<typeof setInterval>;
  private readonly now: () => number;
  private ended = false;

  constructor(
    transport: Transport,
    private readonly opts: ControllerSessionOptions,
  ) {
    this.now = opts.now ?? (() => performance.now());
    this.lastPing = this.now();
    this.link = controllerLink(transport, opts.serializer);
    this.link.on((e) => this.onMessage(e as never));
    transport.onClose((r) => this.end(r));
    this.watchdog = setInterval(() => this.check(), 1000);
  }

  start(): void {
    const avatar = this.opts.store.avatar ?? undefined;
    this.link.send("hello", { token: this.opts.store.token, name: this.opts.store.name, build: this.opts.build, protocol: PROTOCOL_VERSION, avatar });
  }

  /** テスト用に外から呼べる */
  check(): void {
    if (!this.ended && this.now() - this.lastPing > this.opts.timeoutMs) {
      this.link.close("host silent");
      this.end("親機からの応答がない");
    }
  }

  private onMessage(e: { [K in keyof ToController]: { t: K; p: ToController[K] } }[keyof ToController]): void {
    switch (e.t) {
      case "welcome":
        this.me = e.p.player;
        this.opts.store.token = e.p.token;
        this.buildMismatch = e.p.build !== this.opts.build;
        this.welcomed.emit(e.p);
        return;
      case "reject":
        if (e.p.reason === "kicked") this.opts.store.clear();
        this.rejected.emit(e.p);
        return;
      case "ping":
        this.lastPing = this.now();
        this.rtt = e.p.rtt;
        this.link.send("pong", { id: e.p.id, h: e.p.h, c: this.now() });
        return;
      case "ui":
        // ロビーに戻ったとき、ゲーム開始と同時に変えた分などで親機とずれていたら送り直す
        if (e.p.screen === null) this.syncAvatar();
        this.ui.emit(e.p.screen);
        return;
      case "roster":
        this.players = e.p.players;
        this.me = e.p.players.find((p) => p.id === e.p.you) ?? this.me;
        this.roster.emit(e.p.players);
        return;
      case "custom":
        this.custom.emit(e.p.game, e.p.data);
        return;
      case "vibrate":
        this.vibrate.emit(e.p.pattern);
        return;
      case "sound":
        this.sound.emit(e.p.name);
        return;
      case "bye":
        if (e.p.reason === "expired" || e.p.reason === "kicked") this.opts.store.clear();
        return;
    }
  }

  get id(): PlayerId | null {
    return this.me?.id ?? null;
  }

  /** 部品の操作を送る。スティックとパッドの移動は input チャネル、それ以外は ctrl */
  sendControl(ev: ControlEvent): void {
    const ch: Channel = ev.kind === "stick" || ev.kind === "motion" || (ev.kind === "pad" && ev.phase === "move") ? "input" : "ctrl";
    this.link.send("control", ev, ch);
  }

  send<K extends keyof ToHost & string>(t: K, p: ToHost[K], ch: Channel = "ctrl"): void {
    this.link.send(t, p, ch);
  }

  setName(name: string): void {
    this.opts.store.name = name;
    this.link.send("profile", { name });
  }

  /** アバターを保存して親機に送る（ロビーにいる間だけ親機に反映される） */
  setAvatar(a: AvatarData): void {
    this.opts.store.avatar = a;
    this.link.send("avatar", a);
  }

  private syncAvatar(): void {
    const mine = this.opts.store.avatar;
    if (mine && this.me && !avatarEquals(mine, this.me.avatar)) this.link.send("avatar", mine);
  }

  /** 自分から抜ける（枠を空ける）。token も消す */
  leave(): void {
    this.link.send("leave", {});
    this.opts.store.clear();
    setTimeout(() => this.link.close("left"), 100);
  }

  private end(reason: string): void {
    if (this.ended) return;
    this.ended = true;
    clearInterval(this.watchdog);
    this.lost.emit(reason);
  }

  get closed(): boolean {
    return this.ended;
  }

  dispose(): void {
    clearInterval(this.watchdog);
    this.ended = true;
    this.link.close("disposed");
  }
}
