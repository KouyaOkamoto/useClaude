// QR の生成（qrcode-generator）と、カメラでの読み取り（BarcodeDetector → jsQR）
import qrcode from "qrcode-generator";

/** QR を canvas に描く。size は CSS ピクセルの目安（実際は整数倍に合わせる） */
export function renderQr(text: string, canvas: HTMLCanvasElement, size = 320): void {
  const qr = qrcode(0, "L");
  qr.addData(text, "Byte");
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 3;
  const total = n + quiet * 2;
  const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  const cell = Math.max(2, Math.floor((size * dpr) / total));
  canvas.width = canvas.height = cell * total;
  canvas.style.width = canvas.style.height = `${(cell * total) / dpr}px`;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect((c + quiet) * cell, (r + quiet) * cell, cell, cell);
  canvas.dataset.qrVersion = String((n - 17) / 4);
  canvas.dataset.qrText = text;
}

interface DetectedBarcode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(src: CanvasImageSource): Promise<DetectedBarcode[]>;
}
declare global {
  interface Window {
    BarcodeDetector?: { new (opts: { formats: string[] }): BarcodeDetectorLike; getSupportedFormats(): Promise<string[]> };
  }
}

export type ScanEngine = "BarcodeDetector" | "jsQR";

async function pickEngine(): Promise<{ name: ScanEngine; detect: (v: HTMLVideoElement, c: HTMLCanvasElement) => Promise<string | null> }> {
  const BD = window.BarcodeDetector;
  if (BD) {
    try {
      if ((await BD.getSupportedFormats()).includes("qr_code")) {
        const d = new BD({ formats: ["qr_code"] });
        return { name: "BarcodeDetector", detect: async (v) => (await d.detect(v))[0]?.rawValue ?? null };
      }
    } catch {
      /* jsQR へ */
    }
  }
  const { default: jsQR } = await import("jsqr");
  return {
    name: "jsQR",
    detect: async (v, c) => {
      const w = v.videoWidth, h = v.videoHeight;
      if (!w || !h) return null;
      const scale = Math.min(1, 720 / Math.max(w, h));
      c.width = Math.round(w * scale);
      c.height = Math.round(h * scale);
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(v, 0, 0, c.width, c.height);
      const img = ctx.getImageData(0, 0, c.width, c.height);
      return jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" })?.data ?? null;
    },
  };
}

export interface ScannerOptions {
  /** user = 前面（親機のタブレット向き）、environment = 背面（スマホ向き） */
  facingMode?: "user" | "environment";
  deviceId?: string;
  /** 1秒あたりの読み取り回数の上限 */
  fps?: number;
}

/** カメラで QR を読み続ける。同じ文字列は続けて通知しない */
export class QrScanner {
  readonly video: HTMLVideoElement;
  private stream: MediaStream | null = null;
  private running = false;
  private last = "";
  private lastAt = 0;
  engine: ScanEngine | null = null;
  private readonly work = document.createElement("canvas");

  constructor(private readonly onResult: (text: string) => void) {
    this.video = document.createElement("video");
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.setAttribute("playsinline", "");
    this.video.className = "qr-video";
  }

  get active(): boolean {
    return this.running;
  }

  get facing(): string | undefined {
    return this.stream?.getVideoTracks()[0]?.getSettings().facingMode;
  }

  async start(opts: ScannerOptions = {}): Promise<void> {
    this.stop();
    const video: MediaTrackConstraints = opts.deviceId
      ? { deviceId: { exact: opts.deviceId } }
      : { facingMode: { ideal: opts.facingMode ?? "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } };
    this.stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    this.video.srcObject = this.stream;
    await this.video.play().catch(() => {});
    const engine = await pickEngine();
    this.engine = engine.name;
    this.running = true;
    const interval = 1000 / (opts.fps ?? 8);
    const tick = async () => {
      if (!this.running) return;
      const t0 = performance.now();
      try {
        const text = await engine.detect(this.video, this.work);
        if (text && (text !== this.last || t0 - this.lastAt > 3000)) {
          this.last = text;
          this.lastAt = t0;
          this.onResult(text);
        }
      } catch {
        /* 映像がまだ無いなど */
      }
      setTimeout(tick, Math.max(0, interval - (performance.now() - t0)));
    };
    void tick();
  }

  stop(): void {
    this.running = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.video.srcObject = null;
  }

  /** 読み取りだけ止める（カメラは握ったまま） */
  stopDetecting(): void {
    this.running = false;
  }

  /** 同じ文字列を読んでもまた通知するようにする（読み直しのため） */
  forget(): void {
    this.last = "";
  }
}

export async function listCameras(): Promise<MediaDeviceInfo[]> {
  try {
    return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
  } catch {
    return [];
  }
}

export function hasCameraApi(): boolean {
  return !!navigator.mediaDevices?.getUserMedia;
}

/**
 * カメラの許可だけ取る（映像は使わない）。許可済みのページでは ICE の host candidate が mDNS で隠されず実 IP になるため、
 * RTCPeerConnection を作る前に呼ぶ。返り値の stop() は接続後に呼ぶ（Safari は撮影中だけ実 IP を出すため）
 */
export async function holdCameraPermission(): Promise<{ stop: () => void } | null> {
  if (!hasCameraApi()) return null;
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    return { stop: () => s.getTracks().forEach((t) => t.stop()) };
  } catch {
    return null;
  }
}
