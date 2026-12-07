// 手動交換：QR を表示 / カメラで読む / テキストをコピー＆ペースト。
// UI はイベントを見て表示し、読み取った文字列を submit* で渡す。
import { Emitter } from "../util/emitter";
import { abortable, type OfferInfo, type SignalingMethod } from "./types";

export class ManualSignaling implements SignalingMethod {
  readonly id = "manual";
  readonly label = "QR / テキスト";
  /** 親機：表示すべき offer が変わった（null = 表示しない） */
  readonly offerShown = new Emitter<[OfferInfo | null]>();
  /** コントローラ：表示すべき answer */
  readonly answerShown = new Emitter<[string]>();

  private answerWaiter: ((text: string) => void) | null = null;
  private offerWaiter: ((text: string) => void) | null = null;
  private presetOffer: string | null;

  /** presetOffer: URL の #o= などですでに手元にある offer */
  constructor(presetOffer: string | null = null) {
    this.presetOffer = presetOffer;
  }

  hostExchange(offer: OfferInfo, signal: AbortSignal): Promise<string> {
    const p = abortable<string>(signal, () => {
      this.answerWaiter = null;
      this.offerShown.emit(null);
    });
    this.answerWaiter = (t) => {
      this.answerWaiter = null;
      p.resolve(t);
    };
    this.offerShown.emit(offer);
    return p.promise;
  }

  /** 親機：読み取った / 貼り付けた answer を渡す。待っていなければ false */
  submitAnswer(text: string): boolean {
    if (!this.answerWaiter) return false;
    this.answerWaiter(text);
    return true;
  }

  get waitingAnswer(): boolean {
    return this.answerWaiter !== null;
  }

  receiveOffer(signal: AbortSignal): Promise<string> {
    if (this.presetOffer) {
      const t = this.presetOffer;
      this.presetOffer = null;
      return Promise.resolve(t);
    }
    const p = abortable<string>(signal, () => (this.offerWaiter = null));
    this.offerWaiter = (t) => {
      this.offerWaiter = null;
      p.resolve(t);
    };
    return p.promise;
  }

  /** コントローラ：読み取った / 貼り付けた offer を渡す */
  submitOffer(text: string): boolean {
    if (!this.offerWaiter) {
      this.presetOffer = text;
      return false;
    }
    this.offerWaiter(text);
    return true;
  }

  async sendAnswer(answer: string): Promise<void> {
    this.answerShown.emit(answer);
  }
}
