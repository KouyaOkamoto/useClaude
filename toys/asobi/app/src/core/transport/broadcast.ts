// 開発用：同じブラウザの複数タブで、親機とコントローラを動かすための Transport。
// BroadcastChannel("asobi:<room>") 1本を全タブで共有し、宛先（to）で振り分ける。
import type { Channel } from "../protocol/messages";
import type { Wire } from "../protocol/serializer";
import { Emitter } from "../util/emitter";
import { BaseTransport, newId } from "./base";
import { emptyStats, type Transport, type TransportAcceptor, type TransportStats } from "./types";

type BcFrame =
  | { k: "join"; from: string }
  | { k: "accept"; from: string; to: string }
  | { k: "data"; from: string; to: string; ch: Channel; d: Wire }
  | { k: "close"; from: string; to: string; reason: string }
  | { k: "host-hello"; from: string };

const HOST = "host";

export type BcFactory = (name: string) => BroadcastChannel;
const defaultFactory: BcFactory = (name) => new BroadcastChannel(name);

export class BroadcastChannelTransport extends BaseTransport {
  readonly kind = "broadcast";
  private readonly unsub: () => void;

  constructor(
    private readonly bc: BroadcastChannel,
    readonly self: string,
    readonly remote: string,
    private readonly ownsChannel: boolean,
  ) {
    super("bc");
    const onMsg = (ev: MessageEvent<BcFrame>) => {
      const f = ev.data;
      if (!f || !("to" in f) || f.to !== this.self || f.from !== this.remote) return;
      if (f.k === "data") this.deliver(f.ch, f.d);
      else if (f.k === "accept") this.setState("open");
      else if (f.k === "close") this.finish(`peer closed: ${f.reason}`, false);
    };
    bc.addEventListener("message", onMsg);
    this.unsub = () => bc.removeEventListener("message", onMsg);
  }

  markConnecting(): void {
    this.setState("connecting");
  }
  markOpen(): void {
    this.setState("open");
  }

  protected rawSend(ch: Channel, d: Wire): void {
    this.bc.postMessage({ k: "data", from: this.self, to: this.remote, ch, d } satisfies BcFrame);
  }

  override close(reason = "closed"): void {
    this.finish(reason, true);
  }

  private finish(reason: string, notify: boolean): void {
    if (this.state === "closed") return;
    if (notify) {
      try {
        this.bc.postMessage({ k: "close", from: this.self, to: this.remote, reason } satisfies BcFrame);
      } catch {
        /* 閉じた後 */
      }
    }
    this.unsub();
    super.close(reason);
    if (this.ownsChannel) this.bc.close();
  }

  async stats(): Promise<TransportStats> {
    return { ...emptyStats(this.kind), bytesSent: this.bytesSent, bytesReceived: this.bytesReceived, detail: { room: this.bc.name } };
  }
}

/** 親機：同じ room に参加してきたタブを受け付ける */
export class BroadcastChannelAcceptor implements TransportAcceptor {
  readonly kind = "broadcast";
  private readonly bc: BroadcastChannel;
  private readonly conn = new Emitter<[Transport]>();
  private readonly peers = new Map<string, BroadcastChannelTransport>();

  constructor(room: string, factory: BcFactory = defaultFactory) {
    this.bc = factory(`asobi:${room}`);
    this.bc.addEventListener("message", (ev: MessageEvent<BcFrame>) => {
      const f = ev.data;
      if (f?.k !== "join") return;
      this.peers.get(f.from)?.close("rejoined");
      const t = new BroadcastChannelTransport(this.bc, HOST, f.from, false);
      this.peers.set(f.from, t);
      t.onClose(() => this.peers.get(f.from) === t && this.peers.delete(f.from));
      this.bc.postMessage({ k: "accept", from: HOST, to: f.from } satisfies BcFrame);
      t.markOpen();
      this.conn.emit(t);
    });
    // 親機を開き直したとき、待っているコントローラに知らせる（コントローラは join し直す）
    this.bc.postMessage({ k: "host-hello", from: HOST } satisfies BcFrame);
  }

  onConnection(cb: (t: Transport) => void) {
    return this.conn.on(cb);
  }

  close(): void {
    for (const t of this.peers.values()) t.close("host closed");
    this.peers.clear();
    this.bc.close();
  }
}

/**
 * コントローラ：room の親機につなぐ。親機がまだ居なければ、現れるまで join を送り続ける
 * （timeoutMs を過ぎたら失敗）
 */
export async function connectBroadcast(room: string, opts: { timeoutMs?: number; factory?: BcFactory } = {}): Promise<BroadcastChannelTransport> {
  const bc = (opts.factory ?? defaultFactory)(`asobi:${room}`);
  const self = newId("ctl");
  const t = new BroadcastChannelTransport(bc, self, HOST, true);
  t.markConnecting();
  const join = () => bc.postMessage({ k: "join", from: self } satisfies BcFrame);
  const onHostHello = (ev: MessageEvent<BcFrame>) => ev.data?.k === "host-hello" && t.state === "connecting" && join();
  bc.addEventListener("message", onHostHello);
  const timer = setInterval(() => t.state === "connecting" && join(), 1000);
  join();
  const timeout = new Promise<never>((_, rej) => {
    if (opts.timeoutMs) setTimeout(() => rej(new Error("親機が見つからない（タイムアウト）")), opts.timeoutMs);
  });
  try {
    await Promise.race([t.connect(), timeout]);
    return t;
  } catch (e) {
    t.close("connect failed");
    throw e;
  } finally {
    clearInterval(timer);
    bc.removeEventListener("message", onHostHello);
  }
}
