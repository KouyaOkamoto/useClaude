// 親機：シグナリング方式を使って、参加者を1人ずつ受け付け続ける。
// 「次の人」用の offer を常に1つ用意し、answer が来たら接続を始めて、すぐ次の offer を作る。
import { Emitter } from "../util/emitter";
import type { Transport, TransportAcceptor } from "../transport/types";
import { acceptAnswer, answerOffer, prepareOffer, SignalMismatchError, type PreparedOffer } from "./rtc";
import { SdpCodecError } from "./sdp";
import { AbortedError, type OfferInfo, type SignalingMethod } from "./types";

export interface PendingJoin {
  seq: number;
  tag: number;
  state: "connecting" | "failed";
  since: number;
  reason?: string;
}

export interface RtcAcceptorOptions {
  iceTimeoutMs: number;
  connectTimeoutMs?: number;
  /** offer テキストから、コントローラが開く URL を作る */
  playUrl: (offerText: string) => string;
  /** offer を作る直前に呼ぶ（カメラ許可を先に取るため。実 IP の candidate が出る） */
  beforeOffer?: () => Promise<void>;
  forceDeflate?: boolean;
}

export class RtcHostAcceptor implements TransportAcceptor {
  readonly kind = "webrtc";
  private readonly conn = new Emitter<[Transport]>();
  readonly pendingChanged = new Emitter<[PendingJoin[]]>();
  readonly errors = new Emitter<[string]>();
  readonly offerChanged = new Emitter<[OfferInfo | null]>();
  private pending: PendingJoin[] = [];
  private seq = 0;
  private closed = false;
  private accepting = true;
  private abort: AbortController | null = null;
  private wake: (() => void) | null = null;
  current: OfferInfo | null = null;

  constructor(
    private readonly method: SignalingMethod,
    private readonly opts: RtcAcceptorOptions,
  ) {
    void this.loop();
  }

  onConnection(cb: (t: Transport) => void) {
    return this.conn.on(cb);
  }

  get pendingJoins(): readonly PendingJoin[] {
    return this.pending;
  }

  /** 満員のときなどに受付を止める / 再開する */
  setAccepting(on: boolean): void {
    if (this.accepting === on) return;
    this.accepting = on;
    if (!on) this.abort?.abort();
    else this.wake?.();
  }

  get isAccepting(): boolean {
    return this.accepting;
  }

  /** 今の offer を捨てて作り直す（カメラを切り替えた後など） */
  refresh(): void {
    this.abort?.abort();
  }

  close(): void {
    this.closed = true;
    this.abort?.abort();
    this.wake?.();
  }

  private async loop(): Promise<void> {
    while (!this.closed) {
      if (!this.accepting) {
        await new Promise<void>((r) => (this.wake = r));
        this.wake = null;
        continue;
      }
      let offer: PreparedOffer | null = null;
      try {
        await this.opts.beforeOffer?.();
        offer = await prepareOffer({ iceTimeoutMs: this.opts.iceTimeoutMs, forceDeflate: this.opts.forceDeflate });
        if (this.closed || !this.accepting) {
          offer.transport.close("not accepting");
          continue;
        }
        const seq = ++this.seq;
        const info: OfferInfo = { text: offer.text, url: this.opts.playUrl(offer.text), tag: offer.tag, seq, gathering: offer.gathering };
        this.current = info;
        this.offerChanged.emit(info);
        this.abort = new AbortController();
        // 読み間違い（古い QR・offer を読んだ等）なら、同じ offer のまま待ち直す
        for (;;) {
          const answer = await this.method.hostExchange(info, this.abort.signal);
          try {
            await acceptAnswer(offer, answer, this.opts.connectTimeoutMs);
            break;
          } catch (e) {
            if (e instanceof SignalMismatchError || e instanceof SdpCodecError) this.errors.emit(e.message);
            else throw e;
          }
        }
        this.current = null;
        this.offerChanged.emit(null);
        this.track(offer, seq);
      } catch (e) {
        this.current = null;
        this.offerChanged.emit(null);
        offer?.transport.close("offer discarded");
        if (!(e instanceof AbortedError)) {
          this.errors.emit(`接続の準備に失敗した: ${(e as Error).message ?? e}`);
          await new Promise((r) => setTimeout(r, 1000));
        }
      } finally {
        this.abort = null;
      }
    }
    this.offerChanged.emit(null);
  }

  private track(offer: PreparedOffer, seq: number): void {
    const p: PendingJoin = { seq, tag: offer.tag, state: "connecting", since: Date.now() };
    this.pending.push(p);
    this.pendingChanged.emit([...this.pending]);
    offer.transport.connect().then(
      () => {
        this.pending = this.pending.filter((x) => x !== p);
        this.pendingChanged.emit([...this.pending]);
        this.conn.emit(offer.transport);
      },
      (e: Error) => {
        p.state = "failed";
        p.reason = e.message;
        this.pendingChanged.emit([...this.pending]);
        setTimeout(() => {
          this.pending = this.pending.filter((x) => x !== p);
          this.pendingChanged.emit([...this.pending]);
        }, 8000);
      },
    );
  }
}

/** コントローラ：シグナリング方式で offer を受け取り、答えて、つながるまで待つ */
export async function connectWithSignaling(
  method: SignalingMethod,
  opts: { iceTimeoutMs: number; connectTimeoutMs?: number; signal: AbortSignal; forceDeflate?: boolean; onAnswer?: (text: string) => void },
): Promise<Transport> {
  const offer = await method.receiveOffer(opts.signal);
  const ans = await answerOffer(offer, opts);
  opts.signal.addEventListener("abort", () => ans.transport.close("aborted"));
  opts.onAnswer?.(ans.text);
  await method.sendAnswer(ans.text, opts.signal);
  await ans.transport.connect();
  return ans.transport;
}
