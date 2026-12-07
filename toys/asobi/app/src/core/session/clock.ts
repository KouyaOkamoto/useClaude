// クロックオフセットの推定（NTP と同じ考え方）。
// 親機が ping(h0) を送り、コントローラが自分の時刻 c を付けて pong を返し、親機が h1 に受け取る。
//   rtt = h1 - h0、offset = c - (h0 + rtt/2)   （コントローラの時計 − 親機の時計）
// 往復が対称とは限らないので、直近の標本のうち RTT が最小のものを使う（遅延が少ないほど誤差が小さい）。

export interface ClockSample {
  h0: number;
  c: number;
  h1: number;
}

export class ClockEstimator {
  private samples: { rtt: number; offset: number; at: number }[] = [];
  /** 最新の RTT（ms） */
  rtt: number | null = null;

  constructor(private readonly window = 20) {}

  add(s: ClockSample): void {
    const rtt = s.h1 - s.h0;
    if (!(rtt >= 0) || !Number.isFinite(s.c)) return;
    this.rtt = rtt;
    this.samples.push({ rtt, offset: s.c - (s.h0 + rtt / 2), at: s.h1 });
    if (this.samples.length > this.window) this.samples.shift();
  }

  get count(): number {
    return this.samples.length;
  }

  private best() {
    let b = this.samples[0];
    for (const s of this.samples) if (s.rtt < b.rtt) b = s;
    return b;
  }

  /** コントローラの時計 − 親機の時計（ms）。標本が無ければ null */
  get offset(): number | null {
    return this.samples.length ? this.best().offset : null;
  }

  /** 推定の誤差の上限（最小 RTT の半分） */
  get uncertainty(): number | null {
    return this.samples.length ? this.best().rtt / 2 : null;
  }

  /** 直近の RTT の平均 */
  get meanRtt(): number | null {
    if (!this.samples.length) return null;
    return this.samples.reduce((a, s) => a + s.rtt, 0) / this.samples.length;
  }

  /** コントローラの時刻を親機の時刻に直す。推定できていなければ null */
  toHost(controllerTime: number): number | null {
    const o = this.offset;
    return o == null ? null : controllerTime - o;
  }

  reset(): void {
    this.samples = [];
    this.rtt = null;
  }
}
