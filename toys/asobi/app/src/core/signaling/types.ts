// シグナリング（offer / answer の運び方）の抽象。
// 今は手動交換（QR・テキスト）だけ。インターネットがあるときだけ使う公開リレーなどは、
// このインターフェースを実装して足す（RtcHostAcceptor / connectWithSignaling はそのまま使える）。

export interface OfferInfo {
  /** offer の符号化テキスト（M… / D…） */
  text: string;
  /** コントローラが開く URL（play.html#o=…）。標準カメラで読めばそのまま参加できる */
  url: string;
  tag: number;
  /** 何人目の受付か（1 始まり） */
  seq: number;
  gathering: "complete" | "timeout";
}

export interface SignalingMethod {
  readonly id: string;
  readonly label: string;
  /** 親機：offer を次の参加者に届け、その answer テキストを返す。signal で中断する */
  hostExchange(offer: OfferInfo, signal: AbortSignal): Promise<string>;
  /** コントローラ：offer テキストを受け取る */
  receiveOffer(signal: AbortSignal): Promise<string>;
  /** コントローラ：answer テキストを親機に届ける（手動交換なら表示するだけ） */
  sendAnswer(answer: string, signal: AbortSignal): Promise<void>;
}

export class AbortedError extends Error {
  constructor() {
    super("中断した");
  }
}

/** AbortSignal 付きで、外から resolve できる Promise を作る */
export function abortable<T>(signal: AbortSignal, onAbort?: () => void): { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void } {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  if (signal.aborted) reject(new AbortedError());
  signal.addEventListener("abort", () => {
    onAbort?.();
    reject(new AbortedError());
  });
  return { promise, resolve, reject };
}
