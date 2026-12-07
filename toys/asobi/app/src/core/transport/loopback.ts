// メモリ内で直結した Transport の組（ユニットテスト用）。input チャネルの欠落も真似できる
import type { Channel } from "../protocol/messages";
import type { Wire } from "../protocol/serializer";
import { BaseTransport } from "./base";
import { emptyStats, type TransportStats } from "./types";

export class LoopbackTransport extends BaseTransport {
  readonly kind = "loopback";
  peer: LoopbackTransport | null = null;
  /** input チャネルを落とす確率（0〜1） */
  inputLoss = 0;
  /** 同期で届けるか（テストで扱いやすい）。false なら microtask で届ける */
  sync = true;

  constructor() {
    super("loop");
  }
  open(): void {
    this.setState("open");
  }
  protected rawSend(ch: Channel, data: Wire): void {
    const peer = this.peer;
    if (!peer || peer.state !== "open") return;
    if (ch === "input" && this.inputLoss > 0 && Math.random() < this.inputLoss) return;
    if (this.sync) peer.deliver(ch, data);
    else queueMicrotask(() => peer.state === "open" && peer.deliver(ch, data));
  }
  override close(reason = "closed"): void {
    super.close(reason);
    const p = this.peer;
    this.peer = null;
    if (p && p.state !== "closed") p.close("peer closed");
  }
  /** 相手に知らせずに切れる（スリープでの切断を真似る） */
  drop(): void {
    this.peer = null;
  }
  async stats(): Promise<TransportStats> {
    return { ...emptyStats(this.kind), bytesSent: this.bytesSent, bytesReceived: this.bytesReceived };
  }
}

export function createLoopbackPair(): [LoopbackTransport, LoopbackTransport] {
  const a = new LoopbackTransport();
  const b = new LoopbackTransport();
  a.peer = b;
  b.peer = a;
  a.open();
  b.open();
  return [a, b];
}
