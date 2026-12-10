// 効果音。Web Audio API で鳴らす（素材ファイルなしで合成音を用意し、ファイルも登録できる）。
// iOS / Chrome の自動再生制限：最初のユーザー操作（タップ・キー）で AudioContext を resume する必要がある。
// unlockOnFirstGesture() を起動時に呼んでおけば、最初のタップで解除される。

type Synth = (ctx: AudioContext, out: AudioNode, t: number) => void;

const tone =
  (freq: number, dur: number, type: OscillatorType = "sine", vol = 0.25, slide?: number): Synth =>
  (ctx, out, t) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + dur + 0.02);
  };

const seq =
  (...parts: [Synth, number][]): Synth =>
  (ctx, out, t) => {
    for (const [s, dt] of parts) s(ctx, out, t + dt);
  };

/** 雑音（フィルタの周波数を from → to へ動かす）。打撃・水しぶき */
const noise =
  (dur: number, vol: number, from: number, to: number): Synth =>
  (ctx, out, t) => {
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(out);
    src.start(t);
    src.stop(t + dur + 0.02);
  };

/** 組み込みの合成音 */
const BUILTIN: Record<string, Synth> = {
  click: tone(880, 0.05, "square", 0.08),
  join: seq([tone(660, 0.1, "triangle"), 0], [tone(990, 0.15, "triangle"), 0.1]),
  leave: seq([tone(660, 0.1, "triangle"), 0], [tone(440, 0.15, "triangle"), 0.1]),
  buzz: tone(220, 0.35, "sawtooth", 0.2),
  ok: seq([tone(784, 0.1, "sine"), 0], [tone(1047, 0.2, "sine"), 0.1]),
  ng: tone(160, 0.3, "square", 0.15),
  go: tone(1200, 0.25, "square", 0.15),
  tick: tone(1500, 0.03, "square", 0.06),
  // 命中（パルスガンのビリビリ）・誤射・フライング
  zap: seq(...Array.from({ length: 7 }, (_, i): [Synth, number] => [tone(i % 2 ? 1900 : 1300, 0.045, "sawtooth", 0.12, i % 2 ? 900 : 2400), i * 0.045]), [tone(300, 0.25, "square", 0.08, 90), 0.3]),
  miss: tone(520, 0.45, "triangle", 0.22, 130),
  // ホッケー：パックを打った音・壁に当たった音・ゴール
  puck: seq([tone(1800, 0.03, "square", 0.12, 700), 0], [tone(320, 0.06, "triangle", 0.2, 160), 0]),
  wall: tone(420, 0.05, "triangle", 0.12, 220),
  goal: seq([tone(392, 0.12, "square", 0.14), 0], [tone(523, 0.12, "square", 0.14), 0.12], [tone(659, 0.12, "square", 0.14), 0.24], [tone(784, 0.4, "square", 0.16), 0.36], [tone(1568, 0.3, "triangle", 0.08), 0.36]),
  foul: seq([tone(240, 0.14, "square", 0.14), 0], [tone(240, 0.22, "square", 0.14), 0.18]),
  // チャンバラ：打った・受けた・完璧な受け・竹刀どうし・水に落ちた
  strike: seq([noise(0.12, 0.55, 3500, 500), 0], [tone(190, 0.12, "triangle", 0.3, 90), 0]),
  guard: seq([tone(520, 0.08, "triangle", 0.22, 300), 0], [noise(0.06, 0.2, 2500, 900), 0]),
  parry: seq([noise(0.08, 0.3, 6000, 2000), 0], [tone(1568, 0.08, "square", 0.1), 0], [tone(2093, 0.3, "triangle", 0.14), 0.07]),
  clack: seq([tone(1100, 0.05, "square", 0.1, 700), 0], [tone(680, 0.1, "triangle", 0.2, 480), 0.01]),
  splash: seq([noise(0.9, 0.55, 2600, 250), 0], [noise(0.5, 0.3, 900, 200), 0.18]),
  // カート
  boost: seq([noise(0.35, 0.35, 1800, 300), 0], [tone(300, 0.35, "sawtooth", 0.1, 900), 0]),
  nitro: seq([noise(0.6, 0.4, 3000, 400), 0], [tone(220, 0.5, "sawtooth", 0.08, 700), 0]),
  pickup: seq([tone(880, 0.06, "square", 0.1), 0], [tone(1320, 0.12, "square", 0.1), 0.06]),
  bump: seq([noise(0.08, 0.4, 1200, 200), 0], [tone(140, 0.1, "triangle", 0.25, 80), 0]),
  lap: seq([tone(988, 0.1, "square", 0.1), 0], [tone(1319, 0.18, "square", 0.1), 0.1]),
  win: seq([tone(523, 0.12, "triangle"), 0], [tone(659, 0.12, "triangle"), 0.12], [tone(784, 0.12, "triangle"), 0.24], [tone(1047, 0.35, "triangle"), 0.36]),
};

export class SoundPlayer {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private pendingUrls = new Map<string, string>();
  enabled = true;
  volume = 0.8;

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(this.ctx.destination);
    for (const [name, url] of this.pendingUrls) void this.load(name, url);
    this.pendingUrls.clear();
    return this.ctx;
  }

  get unlocked(): boolean {
    return this.ctx?.state === "running";
  }

  /** ユーザー操作の中で呼ぶ（iOS は無音を1回鳴らすと確実に解除される） */
  unlock(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    void ctx.resume();
    const b = ctx.createBuffer(1, 1, 22050);
    const s = ctx.createBufferSource();
    s.buffer = b;
    s.connect(ctx.destination);
    s.start(0);
  }

  /** 最初のタップ・キーで unlock する */
  unlockOnFirstGesture(): void {
    const h = () => {
      this.unlock();
      if (this.unlocked) for (const ev of ["pointerdown", "keydown", "touchend"]) removeEventListener(ev, h, true);
    };
    for (const ev of ["pointerdown", "keydown", "touchend"]) addEventListener(ev, h, true);
  }

  /** 音声ファイルを登録する（unlock 前なら後で読み込む） */
  async load(name: string, url: string): Promise<void> {
    if (!this.ctx) {
      this.pendingUrls.set(name, url);
      return;
    }
    const data = await (await fetch(url)).arrayBuffer();
    this.buffers.set(name, await this.ctx.decodeAudioData(data));
  }

  play(name: string): void {
    if (!this.enabled) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== "running" || !this.master) return; // 解除前は鳴らせない（黙って捨てる）
    this.master.gain.value = this.volume;
    const buf = this.buffers.get(name);
    if (buf) {
      const s = ctx.createBufferSource();
      s.buffer = buf;
      s.connect(this.master);
      s.start();
      return;
    }
    BUILTIN[name]?.(ctx, this.master, ctx.currentTime + 0.01);
  }

  static get builtinNames(): string[] {
    return Object.keys(BUILTIN);
  }
}

export const sound = new SoundPlayer();
