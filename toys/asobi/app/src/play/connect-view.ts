// コントローラの接続画面（最初の参加・再接続の両方で使う）。
//   親機の QR を読む（標準カメラで開いた URL / ページ内のカメラ / テキスト貼り付け）
//   → answer を QR で表示 → 親機が読むとつながる
import type { AsobiConfig } from "../core/config";
import { ManualSignaling } from "../core/signaling/manual";
import { connectWithSignaling } from "../core/signaling/host-acceptor";
import { extractSignalText } from "../core/signaling/sdp";
import type { Transport } from "../core/transport/types";
import { clear, h } from "../core/ui/dom";
import { hasCameraApi, holdCameraPermission, QrScanner, renderQr } from "../core/ui/qr";
import { AbortedError } from "../core/signaling/types";
import { openControllerDiagnostics } from "./diagnostics";
import { renderAvatar, type AvatarData } from "../core/avatar";

const CAM_FIRST_KEY = "asobi.camFirst";

/** URL の #o=… を取り出して消す（再読み込みで古い offer を使わないため） */
export function takeOfferFromUrl(): string | null {
  const m = location.hash.match(/[#&]o=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  history.replaceState(null, "", location.pathname + location.search);
  return m[1];
}

export class ConnectView {
  readonly el = h("section", { class: "connect" });
  private abort: AbortController | null = null;
  private scanner: QrScanner | null = null;
  private heldCam: { stop: () => void } | null = null;

  constructor(
    private readonly cfg: AsobiConfig,
    private readonly opts: { title: string; note?: string; onConnected: (t: Transport) => void; avatar?: () => AvatarData | null; onEditAvatar?: () => void },
  ) {}

  /** 自分のアバターと「作る / 変える」ボタン（参加前の編集） */
  private readonly avatarBox = h("div", { class: "connect-avatar" });

  refreshAvatar(): void {
    clear(this.avatarBox);
    if (!this.opts.onEditAvatar) return;
    const a = this.opts.avatar?.();
    if (a) this.avatarBox.append(renderAvatar(a, { size: 56 }));
    this.avatarBox.append(h("button", { "data-testid": "prejoin-avatar", onclick: () => this.opts.onEditAvatar!() }, "アバターと名前を変える"));
  }

  /** offer があればすぐ答える。無ければ読み取り画面を出す */
  start(offer: string | null): void {
    if (offer) void this.answer(offer);
    else this.showIdle();
  }

  private get camFirst(): boolean {
    return localStorage.getItem(CAM_FIRST_KEY) === "1";
  }

  private showIdle(error?: string): void {
    this.cleanup();
    this.releaseCamera();
    const paste = h("textarea", { class: "mono", rows: 3, placeholder: "親機の URL かテキストを貼り付け", "data-testid": "offer-input" });
    const camFirst = h("input", { type: "checkbox", checked: this.camFirst, onchange: (e: Event) => localStorage.setItem(CAM_FIRST_KEY, (e.target as HTMLInputElement).checked ? "1" : "0") });
    this.render(
      h("h2", null, this.opts.title),
      this.avatarBox,
      this.opts.note ? h("p", { class: "muted" }, this.opts.note) : null,
      error ? h("p", { class: "error" }, error) : null,
      h("p", null, "親機の画面に出ている QR を読んでください。スマホの標準カメラで読んでも、下のボタンでも大丈夫です。"),
      hasCameraApi() ? h("button", { class: "primary big", onclick: () => this.scan() }, "📷 QR を読む") : h("p", { class: "muted" }, "このブラウザではページ内のカメラを使えません"),
      h(
        "details",
        { class: "paste" },
        h("summary", null, "テキストで入力する"),
        paste,
        h("button", { "data-testid": "offer-submit", onclick: () => this.tryOffer(paste.value) }, "接続"),
      ),
      h("label", { class: "small muted" }, camFirst, " つながらないとき：カメラ許可を取ってから接続する"),
      h("button", { class: "small", onclick: () => openControllerDiagnostics(null) }, "この端末の診断"),
    );
  }

  private tryOffer(text: string): void {
    try {
      void this.answer(extractSignalText(text));
    } catch (e) {
      this.showIdle((e as Error).message);
    }
  }

  private async scan(): Promise<void> {
    this.cleanup();
    const sc = new QrScanner((text) => {
      try {
        const t = extractSignalText(text);
        // 映像は止めるがカメラは握ったまま（Safari は撮影中だけ実 IP の候補を出す）。接続後に releaseCamera で止める
        sc.stopDetecting();
        this.scanner = null;
        this.heldCam = { stop: () => sc.stop() };
        void this.answer(t, true);
      } catch {
        /* 関係ない QR */
      }
    });
    this.scanner = sc;
    const status = h("p", { class: "muted" }, "カメラを起動中…");
    this.render(h("h2", null, "親機の QR を写してください"), h("div", { class: "cam-box" }, sc.video), status, h("button", { onclick: () => this.showIdle() }, "やめる"));
    try {
      await sc.start({ facingMode: "environment" });
      status.textContent = `読み取り: ${sc.engine}`;
    } catch (e) {
      this.showIdle(`カメラを使えません（${(e as Error).name}）。テキストで入力してください`);
    }
  }

  private async answer(offer: string, fromScanner = false): Promise<void> {
    this.abort?.abort();
    const abort = new AbortController();
    this.abort = abort;
    this.render(h("h2", null, "準備中…"), h("div", { class: "spinner" }));
    // ページ内で読んだならカメラ許可は取れている。URL から来た場合は設定に従って許可を取る（実 IP を出すため）
    if (!fromScanner && this.camFirst) this.heldCam = await holdCameraPermission();
    const sig = new ManualSignaling(offer);
    sig.answerShown.on((text) => this.showAnswer(text));
    try {
      const t = await connectWithSignaling(sig, { iceTimeoutMs: this.cfg.iceTimeoutMs, connectTimeoutMs: 90_000, signal: abort.signal });
      if (abort.signal.aborted) return;
      this.abort = null; // cleanup で abort すると、つながった通信路まで閉じてしまう
      this.cleanup();
      this.opts.onConnected(t);
    } catch (e) {
      if (e instanceof AbortedError || abort.signal.aborted) return;
      const msg = (e as Error).message ?? String(e);
      this.showIdle(/タイムアウト|failed/.test(msg) ? "つながりませんでした。親機の新しい QR をもう一度読んでください（同じネットワークにいるか確認）" : msg);
    }
  }

  private showAnswer(text: string): void {
    const canvas = h("canvas", { class: "qr", "data-testid": "answer-qr" });
    renderQr(text, canvas, Math.min(360, window.innerWidth - 48));
    const out = h("textarea", { class: "mono", rows: 3, readOnly: true, "data-testid": "answer-text" }, text);
    this.render(
      h("h2", null, "この画面を親機のカメラに向けてください"),
      canvas,
      h("p", { class: "muted" }, "読み取られると自動でつながります"),
      this.avatarBox,
      h(
        "details",
        { class: "paste" },
        h("summary", null, "テキストで渡す"),
        out,
        h("button", { onclick: () => navigator.clipboard?.writeText(text).catch(() => out.select()) }, "コピー"),
      ),
      h("button", { onclick: () => this.showIdle() }, "やり直す"),
    );
  }

  private render(...children: (Node | string | null)[]): void {
    clear(this.el);
    this.refreshAvatar();
    for (const c of children) if (c) this.el.append(c);
  }

  private cleanup(): void {
    this.abort?.abort();
    this.abort = null;
    this.scanner?.stop();
    this.scanner = null;
  }

  /** 接続後に呼ぶ（カメラを止める） */
  releaseCamera(): void {
    this.heldCam?.stop();
    this.heldCam = null;
  }

  dispose(): void {
    this.cleanup();
    this.releaseCamera();
  }
}
