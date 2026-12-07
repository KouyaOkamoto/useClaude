// Screen Wake Lock：画面が消えないようにする。非対応なら何もしない。
// タブを離れると解除されるので、戻ってきたら取り直す。

interface WakeLockSentinelLike {
  released: boolean;
  release(): Promise<void>;
  addEventListener(t: "release", cb: () => void): void;
}

export class WakeLock {
  private sentinel: WakeLockSentinelLike | null = null;
  private wanted = false;
  status: "unsupported" | "off" | "on" | "error" = "off";

  constructor() {
    if (!("wakeLock" in navigator)) this.status = "unsupported";
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && this.wanted) void this.acquire();
    });
  }

  get supported(): boolean {
    return this.status !== "unsupported";
  }

  async enable(): Promise<void> {
    this.wanted = true;
    await this.acquire();
  }

  async disable(): Promise<void> {
    this.wanted = false;
    await this.sentinel?.release().catch(() => {});
    this.sentinel = null;
    if (this.supported) this.status = "off";
  }

  private async acquire(): Promise<void> {
    if (!this.supported || (this.sentinel && !this.sentinel.released)) return;
    try {
      const nav = navigator as unknown as { wakeLock: { request(t: "screen"): Promise<WakeLockSentinelLike> } };
      this.sentinel = await nav.wakeLock.request("screen");
      this.status = "on";
      this.sentinel.addEventListener("release", () => {
        if (this.supported) this.status = "off";
      });
    } catch {
      // ユーザー操作の後でないと取れないブラウザがある。次の操作で取り直す
      this.status = "error";
      const retry = () => {
        removeEventListener("pointerdown", retry);
        if (this.wanted) void this.acquire();
      };
      addEventListener("pointerdown", retry, { once: true });
    }
  }
}

export const wakeLock = new WakeLock();
