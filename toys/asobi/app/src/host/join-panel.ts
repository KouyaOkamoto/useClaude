// 親機の「参加受付」パネル。
//   左: 次の人用の QR（offer の URL）  右: カメラ（スマホに出た answer の QR を読む）
//   下: 接続中の人の順番、テキストでの交換（カメラがないとき・開発用）
import { ManualSignaling } from "../core/signaling/manual";
import { RtcHostAcceptor, type PendingJoin } from "../core/signaling/host-acceptor";
import type { OfferInfo } from "../core/signaling/types";
import { hasCameraApi, listCameras, QrScanner, renderQr } from "../core/ui/qr";
import { clear, h } from "../core/ui/dom";
import type { AsobiConfig } from "../core/config";

export class JoinPanel {
  readonly el: HTMLElement;
  readonly acceptor: RtcHostAcceptor;
  readonly signaling = new ManualSignaling();
  private readonly scanner: QrScanner;
  private readonly qrCanvas = h("canvas", { class: "qr", "data-testid": "offer-qr" });
  private readonly heading = h("div", { class: "join-heading" });
  private readonly nextEl = h("div", { class: "join-next", "data-testid": "join-next" });
  private readonly offerText = h("textarea", { class: "mono offer-text", readOnly: true, rows: 3, "data-testid": "offer-text" });
  private readonly answerInput = h("textarea", { class: "mono", rows: 3, placeholder: "スマホに出たテキストを貼り付け", "data-testid": "answer-input" });
  private readonly msg = h("div", { class: "join-msg", role: "status" });
  private readonly pendingList = h("ol", { class: "pending" });
  private readonly camBox = h("div", { class: "cam-box" });
  private readonly camStatus = h("div", { class: "cam-status muted" });
  private cameras: MediaDeviceInfo[] = [];
  private camIndex = -1;
  private cameraWanted = hasCameraApi();
  private cameraTried = false;
  private full = false;
  /** 受け付けている人数の数え方（何人目か）を外から与える */
  nextNumber: () => number = () => 1;

  constructor(cfg: AsobiConfig) {
    this.scanner = new QrScanner((text) => this.onScanned(text));
    this.acceptor = new RtcHostAcceptor(this.signaling, {
      iceTimeoutMs: cfg.iceTimeoutMs,
      playUrl: (text) => {
        const u = new URL("play.html", location.href);
        u.search = "";
        u.hash = `o=${text}`;
        return u.toString();
      },
      // カメラ許可を取ってから RTCPeerConnection を作る（実 IP の候補を出すため）
      beforeOffer: async () => {
        if (this.cameraWanted && !this.cameraTried) {
          this.cameraTried = true;
          await this.startCamera();
        }
      },
    });
    this.signaling.offerShown.on((o) => this.showOffer(o));
    this.acceptor.pendingChanged.on((p) => this.showPending(p));
    this.acceptor.errors.on((m) => this.flash(m, "bad"));
    this.acceptor.onConnection(() => this.flash("つながりました", "ok"));

    const camButtons = h(
      "div",
      { class: "cam-buttons" },
      h("button", { onclick: () => this.toggleCamera() }, "カメラ オン/オフ"),
      h("button", { onclick: () => this.switchCamera() }, "カメラ切替"),
    );
    this.camBox.append(this.scanner.video);
    this.el = h(
      "section",
      { class: "join-panel card" },
      h(
        "div",
        { class: "join-main" },
        h("div", { class: "join-offer" }, this.heading, this.qrCanvas),
        h("div", { class: "join-cam" }, h("div", { class: "join-step" }, "② スマホに出た QR をここに向ける"), this.camBox, this.camStatus, camButtons),
      ),
      this.msg,
      this.pendingList,
      h(
        "details",
        { class: "join-text" },
        h("summary", null, "カメラがないとき：テキストで交換"),
        h("p", { class: "muted" }, "① この URL をスマホで開く（コピーして送る等）"),
        this.offerText,
        h("div", null, h("button", { onclick: () => this.copyOffer() }, "URL をコピー")),
        h("p", { class: "muted" }, "② スマホに出たテキストを貼り付けて「接続」"),
        this.answerInput,
        h("div", null, h("button", { class: "primary", "data-testid": "answer-submit", onclick: () => this.submitAnswer(this.answerInput.value) }, "接続")),
      ),
    );
    this.showOffer(null);
  }

  /** 満員なら受付を止める */
  setFull(full: boolean): void {
    this.full = full;
    this.acceptor.setAccepting(!full);
    if (full) this.showOffer(null);
  }

  private showOffer(o: OfferInfo | null): void {
    clear(this.heading);
    if (!o) {
      this.qrCanvas.classList.add("hidden");
      this.offerText.value = "";
      this.heading.append(h("div", { class: "join-step" }, this.full ? "満員です（これ以上は参加できません）" : "準備中…"));
      return;
    }
    this.qrCanvas.classList.remove("hidden");
    this.updateNext();
    renderQr(o.url, this.qrCanvas, 340);
    this.offerText.value = o.url;
    this.heading.append(
      this.nextEl,
      h("div", { class: "join-step" }, "① スマホのカメラでこの QR を読む"),
    );
    if (o.gathering === "timeout") this.heading.append(h("div", { class: "muted" }, "※ 候補の収集がタイムアウトしました（つながりにくいかも）"));
  }

  /** 「次の人（N人目）」を数え直す（人数が変わったら呼ぶ） */
  updateNext(): void {
    this.nextEl.textContent = `次の人（${this.nextNumber()}人目）`;
  }

  private showPending(list: PendingJoin[]): void {
    this.updateNext();
    clear(this.pendingList);
    for (const p of list) {
      this.pendingList.append(
        h("li", { class: p.state }, p.state === "connecting" ? `受付 #${p.seq}：接続中…` : `受付 #${p.seq}：つながりませんでした（${p.reason ?? ""}）。もう一度 QR から`),
      );
    }
  }

  private onScanned(text: string): void {
    if (!/^[MD][A-Za-z0-9_-]+$/.test(text.trim())) {
      if (text.includes("#o=")) this.flash("それは親機の QR です。スマホの画面に出た QR を向けてください", "bad");
      return;
    }
    this.submitAnswer(text);
  }

  submitAnswer(text: string): void {
    if (!text.trim()) return;
    if (this.signaling.submitAnswer(text.trim())) {
      this.flash("読み取りました。接続しています…", "ok");
      this.answerInput.value = "";
    } else this.flash("今は受け付けていません", "bad");
  }

  private flash(m: string, tone: "ok" | "bad"): void {
    this.msg.textContent = m;
    this.msg.className = `join-msg ${tone}`;
    this.scanner.forget();
  }

  private async copyOffer(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.offerText.value);
      this.flash("コピーしました", "ok");
    } catch {
      this.offerText.select();
    }
  }

  async startCamera(deviceId?: string): Promise<void> {
    if (!hasCameraApi()) {
      this.camStatus.textContent = "このブラウザではカメラを使えません。テキストで交換してください";
      return;
    }
    try {
      this.camStatus.textContent = "カメラを起動中…";
      await this.scanner.start({ facingMode: "user", deviceId, fps: 8 });
      this.camStatus.textContent = `読み取り: ${this.scanner.engine}`;
      this.cameras = await listCameras();
    } catch (e) {
      this.cameraWanted = false;
      this.camStatus.textContent = `カメラを使えません（${(e as Error).name}）。テキストで交換してください。実 IP が出ずつながりにくい場合があります`;
    }
  }

  private async toggleCamera(): Promise<void> {
    if (this.scanner.active) {
      this.scanner.stop();
      this.camStatus.textContent = "カメラ オフ";
    } else {
      this.cameraWanted = true;
      await this.startCamera(this.cameras[this.camIndex]?.deviceId);
    }
  }

  private async switchCamera(): Promise<void> {
    if (!this.cameras.length) this.cameras = await listCameras();
    if (!this.cameras.length) return;
    this.camIndex = (this.camIndex + 1) % this.cameras.length;
    await this.startCamera(this.cameras[this.camIndex].deviceId);
  }

  /** ゲーム中など、カメラを止めておくとき */
  pauseCamera(): void {
    this.scanner.stop();
  }
  resumeCamera(): void {
    if (this.cameraWanted && !this.scanner.active) void this.startCamera(this.cameras[this.camIndex]?.deviceId);
  }

  get scannerEngine(): string | null {
    return this.scanner.engine;
  }

  close(): void {
    this.scanner.stop();
    this.acceptor.close();
  }
}
