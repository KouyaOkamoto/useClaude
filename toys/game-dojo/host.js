// ゲームを動かす側（メインスレッド）。
//   - コンパイル: C++ は cpp-compile-worker、C# は csharp-game-worker（コンパイルと実行が同じ Worker）
//   - 実行: 毎フレーム、入力を Worker に送る → Worker がゲームの update/draw を呼んで「命令」を返す → canvas にかく
//   - 1 フレームの返事が来るまで次のフレームは送らない。WATCHDOG_MS 以上返事がなければ止まったとみなして Worker を捨てる
export const WIDTH = 480;
export const HEIGHT = 360;
const WATCHDOG_MS = 3000;

// ---- 入力 ----
// キーの番号は game.h / Api.cs の Key と同じ並び
const KEY_CODES = [
  ['ArrowLeft'], ['ArrowRight'], ['ArrowUp'], ['ArrowDown'], ['Space'], ['Enter', 'NumpadEnter'],
  ['KeyZ'], ['KeyX'], ['KeyC'], ['KeyA'], ['KeyS'], ['KeyD'], ['KeyW'], ['ShiftLeft', 'ShiftRight'], ['Escape'],
];
const KEY_BIT = new Map(KEY_CODES.flatMap((codes, i) => codes.map((c) => [c, i])));
export const KEY_NAMES = ['Left', 'Right', 'Up', 'Down', 'Space', 'Enter', 'Z', 'X', 'C', 'A', 'S', 'D', 'W', 'Shift', 'Escape'];

class Input {
  constructor(canvas) {
    this.down = 0;
    this.pressed = 0;
    this.mx = 0;
    this.my = 0;
    this.mdown = false;
    this.mpressed = false;
    canvas.addEventListener('keydown', (e) => {
      const bit = KEY_BIT.get(e.code);
      if (bit === undefined) return;
      e.preventDefault();
      if (!e.repeat) this.press(bit);
    });
    canvas.addEventListener('keyup', (e) => {
      const bit = KEY_BIT.get(e.code);
      if (bit === undefined) return;
      e.preventDefault();
      this.release(bit);
    });
    canvas.addEventListener('blur', () => { this.down = 0; this.mdown = false; });
    const pos = (e) => {
      const r = canvas.getBoundingClientRect();
      this.mx = ((e.clientX - r.left) / r.width) * WIDTH;
      this.my = ((e.clientY - r.top) / r.height) * HEIGHT;
    };
    canvas.addEventListener('pointerdown', (e) => {
      canvas.focus();
      try { canvas.setPointerCapture(e.pointerId); } catch { /* 指が離れたあとなど */ }
      pos(e);
      this.mdown = true;
      this.mpressed = true;
    });
    canvas.addEventListener('pointermove', pos);
    canvas.addEventListener('pointerup', (e) => { pos(e); this.mdown = false; });
    canvas.addEventListener('pointercancel', () => { this.mdown = false; });
  }
  press(bit) {
    this.down |= 1 << bit;
    this.pressed |= 1 << bit;
  }
  release(bit) {
    this.down &= ~(1 << bit);
  }
  // 1 フレーム分を取り出す（「押した瞬間」は取り出したら消す）
  take() {
    const f = { down: this.down, pressed: this.pressed, mx: this.mx, my: this.my, mflags: (this.mdown ? 1 : 0) | (this.mpressed ? 2 : 0) };
    this.pressed = 0;
    this.mpressed = false;
    return f;
  }
}

// ---- 音（WebAudio で合成する。音のファイルは使わない） ----
class Sounds {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }
  ensure() {
    if (!this.ctx) this.ctx = new AudioContext();
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }
  tone(type, f0, f1, dur, vol = 0.15, delay = 0) {
    const c = this.ctx, t = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  }
  noise(dur, vol, cutoff) {
    const c = this.ctx, t = c.currentTime;
    const buf = c.createBuffer(1, Math.ceil(c.sampleRate * dur), c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = buf;
    f.type = 'lowpass';
    f.frequency.setValueAtTime(cutoff, t);
    f.frequency.exponentialRampToValueAtTime(100, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(c.destination);
    src.start(t);
  }
  // 番号は game.h / Api.cs の Sound と同じ並び（Coin, Jump, Hit, Explode, Shoot, Select）
  play(id) {
    if (this.muted || !this.ctx) return;
    switch (id) {
      case 0: this.tone('square', 988, 988, 0.08, 0.1); this.tone('square', 1319, 1319, 0.25, 0.1, 0.08); break;
      case 1: this.tone('square', 300, 800, 0.18, 0.1); break;
      case 2: this.noise(0.12, 0.3, 3000); this.tone('square', 220, 110, 0.1, 0.08); break;
      case 3: this.noise(0.6, 0.5, 2000); break;
      case 4: this.tone('sawtooth', 1200, 300, 0.12, 0.06); break;
      case 5: this.tone('triangle', 660, 660, 0.06, 0.2); break;
    }
  }
  beep(freq, sec) {
    if (this.muted || !this.ctx || !(freq > 0) || !(sec > 0)) return;
    this.tone('square', freq, freq, Math.min(sec, 3), 0.08);
  }
}

// ---- かく ----
const hex = (c) => '#' + (c >>> 0).toString(16).padStart(6, '0').slice(-6);

function render(ctx, cmds, strings, sounds) {
  let played = 0;
  ctx.textBaseline = 'top';
  for (let i = 0; i < cmds.length;) {
    const op = cmds[i];
    switch (op) {
      case 1: // CLEAR c
        ctx.fillStyle = hex(cmds[i + 1]);
        ctx.fillRect(0, 0, WIDTH, HEIGHT);
        i += 2; break;
      case 2: // RECT x y w h c
        ctx.fillStyle = hex(cmds[i + 5]);
        ctx.fillRect(cmds[i + 1], cmds[i + 2], cmds[i + 3], cmds[i + 4]);
        i += 6; break;
      case 3: // RECT_OUTLINE x y w h c width
        ctx.strokeStyle = hex(cmds[i + 5]);
        ctx.lineWidth = cmds[i + 6];
        ctx.strokeRect(cmds[i + 1], cmds[i + 2], cmds[i + 3], cmds[i + 4]);
        i += 7; break;
      case 4: // CIRCLE x y r c
        ctx.fillStyle = hex(cmds[i + 4]);
        ctx.beginPath();
        ctx.arc(cmds[i + 1], cmds[i + 2], Math.max(0, cmds[i + 3]), 0, Math.PI * 2);
        ctx.fill();
        i += 5; break;
      case 5: // CIRCLE_OUTLINE x y r c width
        ctx.strokeStyle = hex(cmds[i + 4]);
        ctx.lineWidth = cmds[i + 5];
        ctx.beginPath();
        ctx.arc(cmds[i + 1], cmds[i + 2], Math.max(0, cmds[i + 3]), 0, Math.PI * 2);
        ctx.stroke();
        i += 6; break;
      case 6: // LINE x1 y1 x2 y2 c width
        ctx.strokeStyle = hex(cmds[i + 5]);
        ctx.lineWidth = cmds[i + 6];
        ctx.beginPath();
        ctx.moveTo(cmds[i + 1], cmds[i + 2]);
        ctx.lineTo(cmds[i + 3], cmds[i + 4]);
        ctx.stroke();
        i += 7; break;
      case 7: // TEXT x y c size string
        ctx.fillStyle = hex(cmds[i + 3]);
        ctx.font = `${Math.max(1, cmds[i + 4])}px system-ui, "Hiragino Sans", "Noto Sans JP", sans-serif`;
        ctx.fillText(strings[cmds[i + 5]] ?? '', cmds[i + 1], cmds[i + 2]);
        i += 7; break;
      case 8: // SOUND id
        if (played++ < 8) sounds.play(cmds[i + 1]);
        i += 2; break;
      case 9: // BEEP freq seconds
        if (played++ < 8) sounds.beep(cmds[i + 1], cmds[i + 2]);
        i += 3; break;
      default:
        return; // 知らない命令（壊れている）。ここでやめる
    }
  }
}

// ---- 言語ごとの「コンパイル」と「実行用 Worker」 ----
class CppRuntime {
  constructor() {
    this.compiler = null;
    this.wasm = null;
    this.nextId = 1;
  }
  get label() { return 'C++（clang → Wasm）'; }
  compile(source, onProgress) {
    if (!this.compiler) this.compiler = new Worker(new URL('./workers/cpp-compile-worker.js', import.meta.url), { type: 'module' });
    const id = this.nextId++;
    return new Promise((resolve) => {
      const onMessage = ({ data }) => {
        if (data.id !== id) return;
        if (data.type === 'progress') { onProgress?.(data); return; }
        this.compiler.removeEventListener('message', onMessage);
        if (data.type === 'error') resolve({ ok: false, log: data.message });
        else {
          this.wasm = data.ok ? data.wasm : null;
          resolve({ ok: data.ok, log: data.log, ms: data.ms });
        }
      };
      this.compiler.addEventListener('message', onMessage);
      this.compiler.postMessage({ id, source });
    });
  }
  // ゲームは毎回新しい Worker で動かす（止めるときに捨てられるように）
  async startWorker() {
    const w = new Worker(new URL('./workers/cpp-game-worker.js', import.meta.url), { type: 'module' });
    await new Promise((resolve, reject) => {
      w.addEventListener('message', ({ data }) => data.type === 'ready' && resolve(), { once: true });
      w.addEventListener('error', (e) => reject(new Error(e.message || 'Worker を起動できませんでした')), { once: true });
    });
    return { worker: w, startMessage: { type: 'start', wasm: this.wasm.slice(0) } };
  }
  discard() {}
}

class CsharpRuntime {
  constructor() {
    this.worker = null;
    this.ready = null;
    this.version = '';
    this.nextId = 1;
  }
  get label() { return 'C#（Roslyn → .NET）'; }
  ensure(onProgress) {
    if (this.ready) return this.ready;
    onProgress?.({ note: 'C# の環境（.NET と Roslyn、約 24MB）を読み込んでいます…' });
    this.worker = new Worker(new URL('./workers/csharp-game-worker.js', import.meta.url), { type: 'module' });
    this.ready = new Promise((resolve, reject) => {
      const onMessage = ({ data }) => {
        if (data.type === 'ready') { this.version = data.version; this.worker.removeEventListener('message', onMessage); resolve(); }
        if (data.type === 'fatal') { this.worker.removeEventListener('message', onMessage); this.discard(); reject(new Error(data.message)); }
      };
      this.worker.addEventListener('message', onMessage);
    });
    return this.ready;
  }
  async compile(source, onProgress) {
    try {
      await this.ensure(onProgress);
    } catch (e) {
      return { ok: false, log: String(e.message || e) };
    }
    const id = this.nextId++;
    return new Promise((resolve) => {
      const onMessage = ({ data }) => {
        if (data.id !== id) return;
        this.worker.removeEventListener('message', onMessage);
        resolve(data.type === 'error' ? { ok: false, log: data.message } : { ok: data.ok, log: data.log, ms: data.ms });
      };
      this.worker.addEventListener('message', onMessage);
      this.worker.postMessage({ type: 'compile', id, source });
    });
  }
  async startWorker() {
    return { worker: this.worker, startMessage: { type: 'start' } };
  }
  // 無限ループなどで止まったら Worker を捨てる（次のコンパイルで .NET を読み込み直す）
  discard() {
    this.worker?.terminate();
    this.worker = null;
    this.ready = null;
  }
}

export const runtimes = { cpp: new CppRuntime(), csharp: new CsharpRuntime() };

// ---- ゲームの実行 ----
// events: { onStatus(text, kind), onOutput(text), onStop(reason) }
export class GameHost {
  constructor(canvas, events) {
    this.canvas = canvas;
    this.events = events;
    this.ctx = canvas.getContext('2d');
    this.input = new Input(canvas);
    this.sounds = new Sounds();
    this.running = null; // { runtime, worker, waiting, sentAt, last, raf, watchdog, fps }
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.blank('▶ 実行 を押すと、ここでゲームが動きます');
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = Math.round(WIDTH * dpr), h = Math.round(HEIGHT * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  blank(message) {
    const c = this.ctx;
    c.fillStyle = '#111827';
    c.fillRect(0, 0, WIDTH, HEIGHT);
    c.fillStyle = '#9ca3af';
    c.font = '16px system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(message, WIDTH / 2, HEIGHT / 2);
    c.textAlign = 'start';
  }

  // 音はユーザーの操作（クリック）のあとでないと鳴らせないので、実行ボタンで用意する
  prepareSound() {
    try { this.sounds.ensure(); } catch { /* 音が使えない環境 */ }
  }

  setMuted(m) { this.sounds.muted = m; }

  async start(runtime) {
    this.stop();
    const { worker, startMessage } = await runtime.startWorker();
    const run = { runtime, worker, waiting: false, sentAt: 0, last: 0, raf: 0, watchdog: 0, frames: 0, fpsAt: performance.now(), fps: 0 };
    this.running = run;
    worker.onmessage = ({ data }) => this.onMessage(run, data);
    worker.onerror = (e) => this.fail(run, `Worker でエラー: ${e.message || e}`);
    run.waiting = true;
    run.sentAt = performance.now();
    worker.postMessage({ ...startMessage, seed: (Math.random() * 2 ** 32) >>> 0 }, startMessage.wasm ? [startMessage.wasm] : []);
    run.watchdog = setInterval(() => this.checkWatchdog(run), 500);
    this.canvas.focus();
  }

  onMessage(run, data) {
    if (run !== this.running) return;
    if (data.out) this.events.onOutput(data.out);
    if (data.type === 'started') {
      run.waiting = false;
      run.last = performance.now();
      run.raf = requestAnimationFrame((t) => this.tick(run, t));
    } else if (data.type === 'frame') {
      run.waiting = false;
      render(this.ctx, data.cmds, data.strings, this.sounds);
      if (data.overflow && !run.warnedOverflow) {
        run.warnedOverflow = true;
        this.events.onOutput('（1 フレームでかく命令が多すぎるので、あふれた分をかきませんでした）\n');
      }
      run.frames++;
      const now = performance.now();
      if (now - run.fpsAt >= 1000) {
        run.fps = Math.round((run.frames * 1000) / (now - run.fpsAt));
        run.frames = 0;
        run.fpsAt = now;
        this.events.onStatus(`実行中（${run.fps} fps）`, 'run');
      }
    } else if (data.type === 'error') {
      this.fail(run, data.message);
    }
  }

  tick(run, t) {
    if (run !== this.running) return;
    run.raf = requestAnimationFrame((t2) => this.tick(run, t2));
    if (run.waiting) return; // 前のフレームの返事がまだ（重い処理中）。このフレームは飛ばす
    const dt = Math.min(Math.max((t - run.last) / 1000, 0), 1 / 20);
    run.last = t;
    run.waiting = true;
    run.sentAt = performance.now();
    run.worker.postMessage({ type: 'frame', dt, ...this.input.take() });
  }

  checkWatchdog(run) {
    if (run !== this.running || !run.waiting) return;
    if (performance.now() - run.sentAt > WATCHDOG_MS) {
      run.runtime.discard();
      this.fail(run, `${WATCHDOG_MS / 1000} 秒たっても 1 フレームが終わらないので止めました（無限ループになっていませんか？）`, true);
    }
  }

  fail(run, message, killed = false) {
    if (run !== this.running) return;
    this.halt(run, killed);
    this.events.onStop({ error: message });
  }

  halt(run, killed) {
    cancelAnimationFrame(run.raf);
    clearInterval(run.watchdog);
    // C++ はゲームごとに Worker を作るので捨てる。C# はコンパイルと同じ Worker なので、止まったときだけ捨てる
    if (run.runtime instanceof CppRuntime || killed) run.worker.terminate();
    else run.worker.onmessage = null;
    this.running = null;
  }

  stop() {
    const run = this.running;
    if (!run) return false;
    // C# で 1 フレームの途中なら、返事を待たずに Worker ごと捨てる（返事が来ないかもしれないので）
    const killed = run.waiting && run.runtime instanceof CsharpRuntime;
    if (killed) run.runtime.discard();
    this.halt(run, killed);
    return true;
  }

  // タッチ用ボタン
  virtualKey(name, isDown) {
    const bit = KEY_NAMES.indexOf(name);
    if (bit < 0) return;
    if (isDown) this.input.press(bit);
    else this.input.release(bit);
  }
}
