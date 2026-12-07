// 端末まわりの小物：振動・フルスクリーン・画面の向き。どれも非対応なら黙って何もしない。

let vibrationEnabled = true;

export function setVibrationEnabled(on: boolean): void {
  vibrationEnabled = on;
}

/** 振動（Android の Chrome など。iOS Safari は非対応） */
export function vibrate(pattern: number | number[]): boolean {
  if (!vibrationEnabled || typeof navigator.vibrate !== "function") return false;
  // 一度もタップしていないページでは鳴らせない（Chrome は警告を出す）
  const ua = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  if (ua && !ua.hasBeenActive) return false;
  try {
    return navigator.vibrate(pattern);
  } catch {
    return false;
  }
}

export function canVibrate(): boolean {
  return typeof navigator.vibrate === "function";
}

// ---------------------------------------------------------------- フルスクリーン

type FsDoc = Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => Promise<void> };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };

export function isFullscreen(): boolean {
  const d = document as FsDoc;
  return !!(d.fullscreenElement ?? d.webkitFullscreenElement);
}

export function canFullscreen(): boolean {
  const el = document.documentElement as FsEl;
  return !!(el.requestFullscreen ?? el.webkitRequestFullscreen);
}

export async function enterFullscreen(el: HTMLElement = document.documentElement): Promise<boolean> {
  const e = el as FsEl;
  try {
    if (e.requestFullscreen) await e.requestFullscreen({ navigationUI: "hide" });
    else if (e.webkitRequestFullscreen) await e.webkitRequestFullscreen();
    else return false;
    return true;
  } catch {
    return false;
  }
}

export async function exitFullscreen(): Promise<void> {
  const d = document as FsDoc;
  try {
    if (d.exitFullscreen) await d.exitFullscreen();
    else await d.webkitExitFullscreen?.();
  } catch {
    /* ignore */
  }
}

export async function toggleFullscreen(): Promise<void> {
  if (isFullscreen()) await exitFullscreen();
  else await enterFullscreen();
}

// ---------------------------------------------------------------- 画面の向き

export type Orientation = "portrait" | "landscape" | "any";

export function currentOrientation(): "portrait" | "landscape" {
  return window.matchMedia("(orientation: landscape)").matches ? "landscape" : "portrait";
}

/** 向きを固定しようとする（Android のフルスクリーン中など、できる環境だけ）。できなければ false */
export async function tryLockOrientation(o: Orientation): Promise<boolean> {
  const so = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
  if (o === "any") {
    try {
      so?.unlock?.();
    } catch {
      /* ignore */
    }
    return true;
  }
  try {
    await so?.lock?.(o);
    return true;
  } catch {
    return false;
  }
}

/**
 * 推奨の向きと違うときに「横（縦）にしてください」の案内を出す。
 * 固定できる環境では固定も試みる。返り値の関数で案内をやめる
 */
export function orientationGuard(want: Orientation, overlayParent: HTMLElement = document.body): () => void {
  if (want === "any") return () => {};
  void tryLockOrientation(want);
  const overlay = document.createElement("div");
  overlay.className = "rotate-guide";
  overlay.innerHTML = `<div class="rotate-icon ${want}">📱</div><div>${want === "landscape" ? "横向き" : "縦向き"}にしてください</div>`;
  const mq = window.matchMedia("(orientation: landscape)");
  const update = () => overlay.classList.toggle("show", currentOrientation() !== want);
  mq.addEventListener("change", update);
  overlayParent.append(overlay);
  update();
  return () => {
    mq.removeEventListener("change", update);
    overlay.remove();
  };
}
