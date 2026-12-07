// Transport の上で、型つきの封筒をやりとりする層。
// Out = 自分が送るメッセージの型表、In = 受け取るメッセージの型表
import type { Transport } from "../transport/types";
import { Emitter } from "../util/emitter";
import { type Channel, EnvelopeFactory, type Envelope, type ToController, type ToHost, isControllerBound, isHostBound, PROTOCOL_VERSION } from "./messages";
import { jsonSerializer, ProtocolError, type Serializer } from "./serializer";

export interface LinkStats {
  /** チャネルごとの受信数（累計） */
  received: Record<Channel, number>;
  sent: Record<Channel, number>;
  /** 読めなかった・型が違ったメッセージの数 */
  dropped: number;
  /** 版が違った封筒の数 */
  versionMismatch: number;
}

export class Link<Out, In> {
  private readonly env = new EnvelopeFactory();
  private readonly ev = new Emitter<[Envelope<In>, Channel]>();
  readonly stats: LinkStats = { received: { ctrl: 0, input: 0 }, sent: { ctrl: 0, input: 0 }, dropped: 0, versionMismatch: 0 };

  constructor(
    readonly transport: Transport,
    private readonly accept: (e: { t: string }) => boolean,
    private readonly serializer: Serializer = jsonSerializer,
  ) {
    transport.onMessage((ch, data) => {
      let e;
      try {
        e = serializer.decode(data);
      } catch (err) {
        this.stats.dropped++;
        if (!(err instanceof ProtocolError)) console.error(err);
        return;
      }
      if (e.v !== PROTOCOL_VERSION) {
        this.stats.versionMismatch++;
        // hello / welcome / reject は版が違っても通す（上位層で「再読み込みしてください」を出すため）
        if (e.t !== "hello" && e.t !== "reject" && e.t !== "welcome") return;
      }
      if (!this.accept(e)) {
        this.stats.dropped++;
        return;
      }
      this.stats.received[ch]++;
      this.ev.emit(e as unknown as Envelope<In>, ch);
    });
  }

  send<K extends keyof Out & string>(t: K, p: Out[K], channel: Channel = "ctrl"): void {
    if (this.transport.state !== "open") return;
    this.stats.sent[channel]++;
    this.transport.send(channel, this.serializer.encode(this.env.make<Out, K>(t, p)));
  }

  on(cb: (e: Envelope<In>, channel: Channel) => void) {
    return this.ev.on(cb);
  }

  close(reason?: string): void {
    this.transport.close(reason);
  }
}

/** 親機から見たコントローラへのリンク */
export type HostLink = Link<ToController, ToHost>;
/** コントローラから見た親機へのリンク */
export type ControllerLink = Link<ToHost, ToController>;

export function hostLink(t: Transport, s?: Serializer): HostLink {
  return new Link<ToController, ToHost>(t, isHostBound, s);
}
export function controllerLink(t: Transport, s?: Serializer): ControllerLink {
  return new Link<ToHost, ToController>(t, isControllerBound, s);
}
