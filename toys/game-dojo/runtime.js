// ゲームを動かす側（メインスレッド）。
//   - 入力（キー・マウス・タッチ）と音（WebAudio で合成）
//   - 命令（workers/protocol.js の形）を canvas にかく render。シーンビューも同じ関数でかく
//   - 言語ごとのコンパイル（C++: cpp-compile-worker、C#: csharp-game-worker）と、再生（GameSession）
//     1 フレームの返事が来るまで次のフレームは送らない。WATCHDOG_MS 以上返事がなければ止まったとみなして Worker を捨てる
import { OP, LEN } from './workers/protocol.js';
import { camera } from './render3d.js';

// ゲーム画面の大きさ（プロジェクトの設定。setScreen で変える。import した側にも新しい値が見える）
export let WIDTH = 480;
export let HEIGHT = 360;
export const DEFAULT_SCREEN = { w: 480, h: 360 };
export const clampScreen = (v, def) => (Number.isFinite(+v) && +v > 0 ? Math.min(1920, Math.max(64, Math.round(+v))) : def);
export function setScreen(w, h) {
  const nw = clampScreen(w, 480), nh = clampScreen(h, 360);
  const changed = nw !== WIDTH || nh !== HEIGHT;
  WIDTH = nw;
  HEIGHT = nh;
  return changed;
}
const WATCHDOG_MS = 3000;
const SNAPSHOT_EVERY = 6; // 何フレームごとにヒエラルキーとインスペクターを更新するか

// ---- 入力 ----
// キーの番号は engine.h / Api.cs の Key と同じ並び
const KEY_CODES = [
  ['ArrowLeft'], ['ArrowRight'], ['ArrowUp'], ['ArrowDown'], ['Space'], ['Enter', 'NumpadEnter'],
  ['KeyZ'], ['KeyX'], ['KeyC'], ['KeyA'], ['KeyS'], ['KeyD'], ['KeyW'], ['ShiftLeft', 'ShiftRight'], ['Escape'],
];
const KEY_BIT = new Map(KEY_CODES.flatMap((codes, i) => codes.map((c) => [c, i])));
export const KEY_NAMES = ['Left', 'Right', 'Up', 'Down', 'Space', 'Enter', 'Z', 'X', 'C', 'A', 'S', 'D', 'W', 'Shift', 'Escape',
  'PadA', 'PadB', 'PadX', 'PadY', 'PadL', 'PadR', 'PadStart', 'PadSelect', 'PadUp', 'PadDown', 'PadLeft', 'PadRight'];
export const PAD_FIRST = 15; // ゲームパッドのボタンのビットはここから
// ゲームパッド（標準の並び）のボタンの番号 → KEY_NAMES の番号
const PAD_BUTTONS = [[0, 15], [1, 16], [2, 17], [3, 18], [4, 19], [5, 20], [9, 21], [8, 22], [12, 23], [13, 24], [14, 25], [15, 26]];
export const STICK_DEAD = 0.25; // スティックをこれより少しだけ倒したときは 0
// いまつながっているゲームパッドのボタン（ビット）とスティック。なければ null
export function readPad() {
  const pads = navigator.getGamepads?.() ?? [];
  for (const p of pads) {
    if (!p?.connected) continue;
    let bits = 0;
    for (const [b, bit] of PAD_BUTTONS) if (p.buttons[b]?.pressed) bits |= 1 << bit;
    const dead = (v) => (Math.abs(v ?? 0) < STICK_DEAD ? 0 : Math.max(-1, Math.min(1, v)));
    return { bits, lx: dead(p.axes[0]), ly: dead(p.axes[1]) };
  }
  return null;
}
// キーボードのキー（e.code）→ KEY_NAMES の番号（割り当てるキーの登録に使う）
export const keyIndexOf = (code) => KEY_BIT.get(code);

export class Input {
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
  // 1 フレーム分を取り出す（「押した瞬間」は取り出したら消す）。ゲームパッドはここで読む
  take() {
    const pad = readPad();
    const pbits = pad?.bits ?? 0;
    const padPressed = pbits & ~(this.padPrev ?? 0);
    this.padPrev = pbits;
    const f = { down: this.down | pbits, pressed: this.pressed | padPressed, mx: this.mx, my: this.my, mflags: (this.mdown ? 1 : 0) | (this.mpressed ? 2 : 0),
      lx: pad?.lx ?? 0, ly: pad?.ly ?? 0 };
    this.pressed = 0;
    this.mpressed = false;
    return f;
  }
}

// ---- 音（はじめからある効果音は WebAudio で合成する。インポートした音は setClips で渡し、PLAY・VOICE・STOP 命令で鳴らす） ----
export class Sounds {
  constructor() {
    this.ctx = null;
    this.master = null;
    this._muted = false;
    this.paused = false;
    this.clips = [];         // [{ name, data, buffer, loading }]（SND 行の並び）
    this.cache = new Map();  // data URL → Promise<AudioBuffer>
    this.voices = new Map(); // voice → { src, gain, pan, pending }
  }
  get muted() { return this._muted; }
  set muted(v) {
    this._muted = !!v;
    if (this.master) this.master.gain.setTargetAtTime(this._muted ? 0 : 1, this.ctx.currentTime, 0.02);
  }
  // 音を出す準備（ユーザーが押したときに呼ぶ。ブラウザは、押す前は音を出させない）
  ensure() {
    this.context();
    if (this.ctx.state === 'suspended' && !this.paused) this.ctx.resume();
  }
  context() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = this._muted ? 0 : 1;
      this.master.connect(this.ctx.destination);
    }
    return this.ctx;
  }
  // 一時停止のあいだは止める（鳴っている音もそこで止まり、再開すると続きから）
  setPaused(on) {
    this.paused = !!on;
    if (!this.ctx) return;
    if (on) this.ctx.suspend();
    else this.ctx.resume();
  }
  // インポートした音の一覧（project.sounds の並び）。読みこみ（デコード）は前もって始めておく
  setClips(list) {
    this.clips = (list ?? []).map((a) => ({ name: a.name, data: a.data, buffer: null }));
    if (!this.clips.length) return;
    let ctx;
    try { ctx = this.context(); } catch { return; }
    for (const c of this.clips) {
      if (!this.cache.has(c.data)) {
        const bytes = dataToBytes(c.data);
        this.cache.set(c.data, bytes ? ctx.decodeAudioData(bytes.buffer).catch(() => null) : Promise.resolve(null));
      }
      this.cache.get(c.data).then((b) => { c.buffer = b; });
    }
  }
  // voice の番号で鳴らす。まだ読みこみ中なら、終わったときに鳴らす（くり返す音か、遅れが少しのときだけ）
  playClip(voice, clip, volume, pitch, loop, pan, fade) {
    const c = this.clips[clip];
    if (!c || !this.ctx) return;
    this.stopVoice(voice, 0);
    const v = { src: null, gain: null, pan: null, pending: true, volume, pitch, loop, panValue: pan };
    this.voices.set(voice, v);
    const t0 = performance.now();
    const start = (buffer) => {
      if (!buffer || this.voices.get(voice) !== v) { if (this.voices.get(voice) === v) this.voices.delete(voice); return; }
      if (!loop && performance.now() - t0 > 300) { this.voices.delete(voice); return; } // 遅れすぎた効果音は鳴らさない
      const ctx = this.ctx, t = ctx.currentTime;
      v.src = ctx.createBufferSource();
      v.src.buffer = buffer;
      v.src.loop = !!loop;
      v.src.playbackRate.value = v.pitch;
      v.gain = ctx.createGain();
      v.pan = ctx.createStereoPanner();
      v.pan.pan.value = v.panValue;
      if (fade > 0) { v.gain.gain.setValueAtTime(0, t); v.gain.gain.linearRampToValueAtTime(v.volume, t + fade); }
      else v.gain.gain.value = v.volume;
      v.src.connect(v.gain).connect(v.pan).connect(this.master);
      v.src.onended = () => { if (this.voices.get(voice) === v) this.voices.delete(voice); };
      v.pending = false;
      v.src.start(t);
    };
    if (c.buffer) start(c.buffer);
    else this.cache.get(c.data)?.then(start);
  }
  setVoice(voice, volume, pan, pitch) {
    const v = this.voices.get(voice);
    if (!v) return;
    v.volume = volume; v.panValue = pan; v.pitch = pitch;
    if (v.pending) return;
    const t = this.ctx.currentTime;
    v.gain.gain.cancelScheduledValues(t);
    v.gain.gain.setTargetAtTime(volume, t, 0.03);
    v.pan.pan.setTargetAtTime(pan, t, 0.03);
    v.src.playbackRate.setTargetAtTime(pitch, t, 0.02);
  }
  stopVoice(voice, fade) {
    const v = this.voices.get(voice);
    if (!v) return;
    this.voices.delete(voice);
    if (v.pending) return;
    const t = this.ctx.currentTime;
    if (fade > 0) {
      v.gain.gain.cancelScheduledValues(t);
      v.gain.gain.setValueAtTime(v.gain.gain.value, t);
      v.gain.gain.linearRampToValueAtTime(0, t + fade);
      v.src.stop(t + fade + 0.02);
    } else {
      try { v.src.stop(); } catch { /* もう止まっている */ }
    }
  }
  stopAll() {
    for (const k of [...this.voices.keys()]) this.stopVoice(k, 0);
  }
  // 1 つの音をためしに鳴らす（コンテンツブラウザ）。もう一度呼ぶと止める
  preview(data) {
    this.ensure();
    if (this.previewSrc) { try { this.previewSrc.stop(); } catch { /* 止まっている */ } const same = this.previewData === data; this.previewSrc = null; if (same) return; }
    const bytes = dataToBytes(data);
    if (!bytes) return;
    if (!this.cache.has(data)) this.cache.set(data, this.ctx.decodeAudioData(bytes.buffer).catch(() => null));
    this.previewData = data;
    this.cache.get(data).then((b) => {
      if (!b || this.previewData !== data) return;
      const src = this.ctx.createBufferSource();
      src.buffer = b;
      src.connect(this.master);
      src.onended = () => { if (this.previewSrc === src) this.previewSrc = null; };
      this.previewSrc = src;
      src.start();
    });
  }
  tone(type, f0, f1, dur, vol = 0.15, delay = 0) {
    const c = this.ctx, t = c.currentTime + delay;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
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
    src.connect(f).connect(g).connect(this.master);
    src.start(t);
  }
  // 番号は engine.h / Api.cs の Sound と同じ並び（Coin, Jump, Hit, Explode, Shoot, Select）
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

// data URL の中身（base64）をバイトにする
export function dataToBytes(data) {
  const k = typeof data === 'string' ? data.indexOf(';base64,') : -1;
  if (k < 0) return null;
  try {
    const bin = atob(data.slice(k + 8));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  } catch { return null; }
}

// ---- かく ----
export const hex = (c) => '#' + ((c >>> 0) & 0xffffff).toString(16).padStart(6, '0');
export const FONT = 'system-ui, "Hiragino Sans", "Noto Sans JP", sans-serif';

// 命令の中の 3D の部分（VIEW・LIGHT・MESH）を、Renderer3D.draw に渡す形にする。3D でなければ null
export function frame3d(cmds, w, h) {
  let f = null;
  const lines = []; // LINE3（Debug.DrawLine など）。いちばん手前にかく
  for (let i = 0; i < cmds.length && LEN[cmds[i]];) {
    const c = (k) => cmds[i + k];
    switch (cmds[i]) {
      case OP.VIEW:
        f = { bg: c(1), cam: camera({ pos: [c(2), c(3), c(4)], rot: [c(5), c(6), c(7)], fov: c(8), near: c(9), far: c(10), ortho: c(11) }, w, h), lights: [], meshes: [] };
        break;
      case OP.LIGHT: f?.lights.push({ rot: [c(1), c(2), c(3)], color: c(4), intensity: c(5) }); break;
      case OP.MESH: f?.meshes.push({ kind: c(1), pos: [c(2), c(3), c(4)], rot: [c(5), c(6), c(7)], scale: [c(8), c(9), c(10)], color: c(11) }); break;
      case OP.LINE3: {
        const k = c(7) >>> 0, r = ((k >> 16) & 255) / 255, g = ((k >> 8) & 255) / 255, b = (k & 255) / 255;
        lines.push(c(1), c(2), c(3), r, g, b, 1, c(4), c(5), c(6), r, g, b, 1);
        break;
      }
    }
    i += LEN[cmds[i]];
  }
  if (f && lines.length) f.linesOnTop = new Float32Array(lines);
  return f;
}

// 命令を ctx にかく。ctx の変換（拡大・移動）はそのまま使う（シーンビューは自分で変換してから呼ぶ）。
// sounds が null なら音の命令は飛ばす。
// gl（Renderer3D）があれば 3D の部分をそこにかいて、ctx は透明にしてから 2D の命令を重ねる（ctx のキャンバスを gl のキャンバスの上に置いておく）。
// gl がなければ 3D の部分は背景色でぬるだけ
// ---- 画像（コンテンツブラウザでインポートしたもの。IMAGE 命令は project.images の並びの番号でさす） ----
const imageCache = new Map(); // data URL → { img, ready, tints }
let imageList = [];
let imageListeners = new Set();
// 画像の一覧を渡す（並びが変わったら呼びなおす）。読みこめたら onLoad を呼ぶ（シーンビューをかきなおすため）
export function setImages(list) {
  imageList = (list ?? []).map((im) => {
    let e = imageCache.get(im.data);
    if (!e) {
      const img = new Image();
      e = { img, ready: false, tints: new Map() };
      img.onload = () => { e.ready = true; for (const f of imageListeners) f(); };
      img.src = im.data;
      imageCache.set(im.data, e);
    }
    return { e, pixel: im.filter !== 'smooth' };
  });
}
export function onImagesLoaded(f) { imageListeners.add(f); }
// 色をかけた画像（かける色ごとに 1 回だけ作って取っておく）
function tinted(e, c) {
  let cv = e.tints.get(c);
  if (cv) return cv;
  if (e.tints.size > 24) e.tints.clear();
  const { img } = e;
  cv = document.createElement('canvas');
  cv.width = img.naturalWidth;
  cv.height = img.naturalHeight;
  const g = cv.getContext('2d');
  g.drawImage(img, 0, 0);
  g.globalCompositeOperation = 'multiply';
  g.fillStyle = hex(c);
  g.fillRect(0, 0, cv.width, cv.height);
  g.globalCompositeOperation = 'destination-in'; // 透明な所は透明のまま
  g.drawImage(img, 0, 0);
  e.tints.set(c, cv);
  return cv;
}
// 画像の 1 枚をかく（中心 x y、大きさ w h、回転、かける色、flags: 1 左右反転 / 2 上下反転、使う範囲 rx ry rw rh（大きさ 0 なら全部））
export function drawImageCmd(ctx, index, x, y, w, h, rot, c, flags, rx, ry, rw, rh) {
  const ent = imageList[index];
  if (!ent?.e.ready) return false;
  const { img } = ent.e;
  const nw = img.naturalWidth, nh = img.naturalHeight;
  let sx = rx, sy = ry, sw = rw, sh = rh;
  if (!(sw > 0 && sh > 0)) { sx = 0; sy = 0; sw = nw; sh = nh; }
  sx = Math.max(0, Math.min(sx, nw));
  sy = Math.max(0, Math.min(sy, nh));
  sw = Math.min(sw, nw - sx);
  sh = Math.min(sh, nh - sy);
  if (sw <= 0 || sh <= 0 || !w || !h) return true;
  const src = (c & 0xffffff) === 0xffffff ? img : tinted(ent.e, c & 0xffffff);
  if (flags & 4) {
    // タイル: 端を画面のピクセルにそろえてかく（となりのタイルとのあいだに細いすき間が出ないように。回転・反転はしない）
    const m = ctx.getTransform();
    const aw = Math.abs(w) / 2, ah = Math.abs(h) / 2;
    const x0 = Math.round(m.a * (x - aw) + m.e), x1 = Math.round(m.a * (x + aw) + m.e);
    const y0 = Math.round(m.d * (y - ah) + m.f), y1 = Math.round(m.d * (y + ah) + m.f);
    if (x1 === x0 || y1 === y0) return true;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = !ent.pixel;
    ctx.drawImage(src, sx, sy, sw, sh, Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    ctx.restore();
    return true;
  }
  ctx.save();
  ctx.translate(x, y);
  if (rot) ctx.rotate((rot * Math.PI) / 180);
  ctx.scale((flags & 1 ? -1 : 1) * Math.sign(w), (flags & 2 ? -1 : 1) * Math.sign(h));
  ctx.imageSmoothingEnabled = !ent.pixel;
  const aw = Math.abs(w), ah = Math.abs(h);
  ctx.drawImage(src, sx, sy, sw, sh, -aw / 2, -ah / 2, aw, ah);
  ctx.restore();
  return true;
}

export function render(ctx, cmds, strings, sounds, gl = null) {
  let played = 0;
  for (let i = 0; i < cmds.length;) {
    const op = cmds[i];
    switch (op) {
      case OP.CLEAR:
        ctx.fillStyle = hex(cmds[i + 1]);
        ctx.fillRect(0, 0, WIDTH, HEIGHT);
        break;
      case OP.VIEW:
        if (gl?.ok) {
          ctx.clearRect(0, 0, WIDTH, HEIGHT);
          gl.draw(frame3d(cmds, gl.canvas.width, gl.canvas.height));
        } else {
          ctx.fillStyle = hex(cmds[i + 1]);
          ctx.fillRect(0, 0, WIDTH, HEIGHT);
        }
        break;
      case OP.LIGHT:
      case OP.MESH:
      case OP.LINE3:
        break; // VIEW のところでまとめてかいた
      case OP.LINE:
        ctx.save();
        ctx.strokeStyle = hex(cmds[i + 5]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cmds[i + 1], cmds[i + 2]);
        ctx.lineTo(cmds[i + 3], cmds[i + 4]);
        ctx.stroke();
        ctx.restore();
        break;
      case OP.CAM2D:
      case OP.STATS:
        break; // 2D のカメラの位置（命令はもう画面の座標。シーンビューが使う） ／ Stat 表示（drawStats でかく）
      case OP.RECT:
      case OP.ELLIPSE: {
        const [x, y, w, h, rot, c] = [cmds[i + 1], cmds[i + 2], Math.abs(cmds[i + 3]), Math.abs(cmds[i + 4]), cmds[i + 5], cmds[i + 6]];
        ctx.save();
        ctx.translate(x, y);
        if (rot) ctx.rotate((rot * Math.PI) / 180);
        ctx.fillStyle = hex(c);
        if (op === OP.RECT) ctx.fillRect(-w / 2, -h / 2, w, h);
        else {
          ctx.beginPath();
          ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
        break;
      }
      case OP.IMAGE:
        drawImageCmd(ctx, cmds[i + 1], cmds[i + 2], cmds[i + 3], cmds[i + 4], cmds[i + 5], cmds[i + 6], cmds[i + 7], cmds[i + 8],
          cmds[i + 9], cmds[i + 10], cmds[i + 11], cmds[i + 12]);
        break;
      case OP.TEXT:
        drawText(ctx, strings[cmds[i + 6]] ?? '', cmds[i + 1], cmds[i + 2], cmds[i + 3], cmds[i + 4], cmds[i + 5]);
        break;
      case OP.SOUND:
        if (sounds && played++ < 8) sounds.play(cmds[i + 1]);
        break;
      case OP.BEEP:
        if (sounds && played++ < 8) sounds.beep(cmds[i + 1], cmds[i + 2]);
        break;
      case OP.PLAY:
        sounds?.playClip(cmds[i + 1], cmds[i + 2], cmds[i + 3], cmds[i + 4], cmds[i + 5] === 1, cmds[i + 6], cmds[i + 7]);
        break;
      case OP.VOICE:
        sounds?.setVoice(cmds[i + 1], cmds[i + 2], cmds[i + 3], cmds[i + 4]);
        break;
      case OP.STOP:
        sounds?.stopVoice(cmds[i + 1], cmds[i + 2]);
        break;
      default:
        return; // 知らない命令（壊れている）。ここでやめる
    }
    i += LEN[op];
  }
}

// 文字（x, y は 1 行目の左上。align が 1 なら x が中央）。\n で改行
export function drawText(ctx, text, x, y, size, color, align) {
  const s = Math.max(1, size);
  ctx.fillStyle = hex(color);
  ctx.font = `${s}px ${FONT}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = align === 1 ? 'center' : 'left';
  text.split('\n').forEach((line, n) => ctx.fillText(line, x, y + n * s * 1.25));
  ctx.textAlign = 'left';
}

// 文字の大きさ（当たり判定・選択の枠に使う）
export function measureText(ctx, text, size) {
  const s = Math.max(1, size);
  ctx.font = `${s}px ${FONT}`;
  const lines = text.split('\n');
  return { w: Math.max(4, ...lines.map((l) => ctx.measureText(l).width)), h: lines.length * s * 1.25 };
}

// ---- 言語ごとのコンパイルと、再生用の Worker ----
const keyOf = (scripts) => JSON.stringify(scripts.map((s) => [s.name, s.code]));

// どれだけ待つか（返事が来なければ Worker を捨てる）
function request(worker, message, accept, timeoutMs, transfer = []) {
  return new Promise((resolve, reject) => {
    const timer = timeoutMs ? setTimeout(() => { cleanup(); reject(Object.assign(new Error('timeout'), { timeout: true })); }, timeoutMs) : 0;
    const onMessage = ({ data }) => {
      const r = accept(data);
      if (r === undefined) return;
      cleanup();
      resolve(r);
    };
    const onError = (e) => { cleanup(); reject(new Error(e.message || 'Worker でエラーが起きました')); };
    const cleanup = () => { clearTimeout(timer); worker.removeEventListener('message', onMessage); worker.removeEventListener('error', onError); };
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    if (message) worker.postMessage(message, transfer);
  });
}

class CppRuntime {
  constructor() {
    this.compiler = null;
    this.compiled = null; // { key, wasm, scripts }
    this.nextId = 1;
  }
  get label() { return 'C++（clang → Wasm）'; }
  get ext() { return 'cpp'; }

  // scripts: [{ name, code }]。結果: { ok, log, ms, scripts（フィールドの一覧）, cached }
  async compile(scripts, onNote) {
    const key = keyOf(scripts);
    if (this.compiled?.key === key) return { ok: true, log: '', ms: 0, scripts: this.compiled.scripts, cached: true };
    if (!this.compiler) this.compiler = new Worker(new URL('./workers/cpp-compile-worker.js', import.meta.url), { type: 'module' });
    const id = this.nextId++;
    let r;
    try {
      r = await request(this.compiler, { id, scripts }, (data) => {
        if (data.id !== id) return undefined;
        if (data.type === 'progress') {
          onNote?.(data.total ? `C++ のコンパイラ（clang、約 100MB）を読み込んでいます… ${Math.floor((data.done / data.total) * 100)}%` : 'C++ のコンパイラを読み込んでいます…');
          return undefined;
        }
        if (data.type === 'note') { onNote?.(data.text); return undefined; }
        return data;
      });
    } catch (e) {
      this.compiler?.terminate();
      this.compiler = null;
      return { ok: false, log: String(e.message || e) };
    }
    if (r.type === 'error') return { ok: false, log: r.message };
    if (!r.ok) return { ok: false, log: r.log, ms: r.ms };
    // スクリプトの一覧は、できた wasm を一度動かして聞く（グローバル変数の初期化で止まることもあるので別の Worker で）
    let session;
    try {
      session = await this.open(r.wasm);
    } catch (e) {
      return { ok: false, log: r.log + (e.timeout ? 'スクリプトの準備（グローバル変数の初期化）が終わりません。無限ループになっていませんか？' : String(e.message || e)) };
    }
    session.worker.terminate();
    if (session.error) return { ok: false, log: r.log + session.error };
    this.compiled = { key, wasm: r.wasm, scripts: session.scripts };
    return { ok: true, log: r.log, ms: r.ms, scripts: session.scripts };
  }

  async open(wasm) {
    const worker = new Worker(new URL('./workers/cpp-game-worker.js', import.meta.url), { type: 'module' });
    try {
      await request(worker, null, (d) => (d.type === 'ready' ? true : undefined), 15000);
      const copy = wasm.slice(0);
      const r = await request(worker, { type: 'init', wasm: copy }, (d) => (d.type === 'inited' || d.type === 'error' ? d : undefined), WATCHDOG_MS, [copy]);
      return { worker, scripts: r.scripts ?? '', error: r.type === 'error' ? r.message : '', out: r.out ?? '' };
    } catch (e) {
      worker.terminate();
      throw e;
    }
  }

  // 再生用の Worker（再生のたびに新しく作る）
  async session() {
    const s = await this.open(this.compiled.wasm);
    if (s.error) { s.worker.terminate(); throw new Error(s.error); }
    return { worker: s.worker, out: s.out, release: () => s.worker.terminate(), kill: () => s.worker.terminate() };
  }
}

class CsharpRuntime {
  constructor() {
    this.worker = null;
    this.ready = null;
    this.version = '';
    this.compiledKey = null;
    this.compiledScripts = '';
    this.nextId = 1;
  }
  get label() { return 'C#（Roslyn → .NET）'; }
  get ext() { return 'cs'; }

  ensure(onNote) {
    if (this.ready) return this.ready;
    onNote?.('C# の環境（.NET と Roslyn、約 24MB）を読み込んでいます…');
    this.worker = new Worker(new URL('./workers/csharp-game-worker.js', import.meta.url), { type: 'module' });
    this.ready = request(this.worker, null, (d) => (d.type === 'ready' || d.type === 'fatal' ? d : undefined)).then((d) => {
      if (d.type === 'fatal') { this.discard(); throw new Error(d.message); }
      this.version = d.version;
    });
    return this.ready;
  }

  async compile(scripts, onNote) {
    try {
      await this.ensure(onNote);
    } catch (e) {
      return { ok: false, log: String(e.message || e) };
    }
    const key = keyOf(scripts);
    if (this.compiledKey === key) return { ok: true, log: '', ms: 0, scripts: this.compiledScripts, cached: true };
    onNote?.('C# をコンパイルしています…');
    const id = this.nextId++;
    try {
      const r = await request(this.worker, { type: 'compile', id, names: scripts.map((s) => s.name), sources: scripts.map((s) => s.code) },
        (d) => (d.id === id ? d : undefined), 30000);
      if (r.type === 'error') return { ok: false, log: r.message };
      this.compiledKey = r.ok ? key : null;
      this.compiledScripts = r.ok ? r.scripts : '';
      return { ok: r.ok, log: r.log, ms: r.ms, scripts: r.scripts };
    } catch (e) {
      this.discard();
      return { ok: false, log: e.timeout ? 'コンパイルが終わりません（フィールドの初期化などで無限ループになっていませんか？）' : String(e.message || e) };
    }
  }

  // C# はコンパイルと同じ Worker で動かす。止まったときだけ捨てる
  async session() {
    return { worker: this.worker, out: '', release: () => {}, kill: () => this.discard() };
  }

  discard() {
    this.worker?.terminate();
    this.worker = null;
    this.ready = null;
    this.compiledKey = null;
  }
}

export const runtimes = { cpp: new CppRuntime(), csharp: new CsharpRuntime() };

// ---- 再生 ----
// events: onFrame(cmds, strings) / onOutput(text) / onSnapshot(text) / onFps(n) / onStop({ error? })
// getInput(): 1 フレーム分の入力。getSnapId(): ヒエラルキー用に選んでいるオブジェクトの id（なければ 0）
export class GameSession {
  constructor(handle, events, getInput, getSnapId) {
    this.handle = handle; // runtime.session() の結果
    this.worker = handle.worker;
    this.events = events;
    this.getInput = getInput;
    this.getSnapId = getSnapId;
    this.paused = false;
    this.stepping = false;
    this.waiting = false;
    this.sentAt = 0;
    this.last = 0;
    this.raf = 0;
    this.frameNo = 0;
    this.frames = 0;
    this.fpsAt = performance.now();
    this.alive = true;
    this.warnedOverflow = false;
    this.worker.onmessage = ({ data }) => this.onMessage(data);
    this.worker.onerror = (e) => this.fail(`Worker でエラー: ${e.message || e}`);
    this.watchdog = setInterval(() => this.checkWatchdog(), 500);
    if (handle.out) events.onOutput(handle.out);
  }

  load(scene, seed) {
    this.send({ type: 'load', scene, seed });
  }

  send(msg) {
    this.waiting = true;
    this.sentAt = performance.now();
    this.worker.postMessage(msg);
  }

  onMessage(data) {
    if (!this.alive) return;
    if (data.out) this.events.onOutput(data.out);
    switch (data.type) {
      case 'loaded':
        this.waiting = false;
        this.last = performance.now();
        this.raf = requestAnimationFrame((t) => this.tick(t));
        this.requestSnapshot();
        break;
      case 'frame':
        this.waiting = false;
        this.events.onFrame(data.cmds, data.strings);
        if (data.snapshot !== undefined) this.events.onSnapshot(data.snapshot);
        if (data.save !== undefined) this.events.onSave?.(data.save);
        if (data.overflow && !this.warnedOverflow) {
          this.warnedOverflow = true;
          this.events.onOutput('（1 フレームでかく命令が多すぎるので、あふれた分をかきませんでした）\n');
        }
        this.countFps();
        break;
      case 'snapshot':
        this.events.onSnapshot(data.snapshot);
        break;
      case 'error':
        this.fail(data.message);
        break;
    }
  }

  countFps() {
    this.frames++;
    const now = performance.now();
    if (now - this.fpsAt >= 1000) {
      this.events.onFps(Math.round((this.frames * 1000) / (now - this.fpsAt)));
      this.frames = 0;
      this.fpsAt = now;
    }
  }

  tick(t) {
    if (!this.alive) return;
    this.raf = requestAnimationFrame((t2) => this.tick(t2));
    if (this.waiting) return; // 前のフレームの返事がまだ（重い処理中）。このフレームは飛ばす
    const dt = Math.min(Math.max((t - this.last) / 1000, 0), 1 / 20);
    this.last = t;
    if (this.paused && !this.stepping) return;
    this.frame(this.stepping ? 1 / 60 : dt);
    this.stepping = false;
  }

  frame(dt) {
    this.frameNo++;
    const snap = this.frameNo % SNAPSHOT_EVERY === 0 || this.paused ? this.getSnapId() : -1;
    this.send({ type: 'frame', dt, ...this.getInput(), snap });
  }

  setPaused(p) { this.paused = p; }
  step() { if (this.paused) this.stepping = true; }

  requestSnapshot() {
    if (this.alive && !this.waiting) this.worker.postMessage({ type: 'snapshot', snap: this.getSnapId() });
  }

  set(id, path, value) {
    if (this.alive) this.worker.postMessage({ type: 'set', id, path, value: String(value) });
  }

  // セーブを書きかえる（op: s 書く / d 消す / c 全部消す）
  setSave(op, key = '', value = '') {
    if (this.alive) this.worker.postMessage({ type: 'save', op, key, value: String(value) });
  }

  checkWatchdog() {
    if (!this.alive || !this.waiting) return;
    if (performance.now() - this.sentAt > WATCHDOG_MS) {
      this.handle.kill();
      this.fail(`${WATCHDOG_MS / 1000} 秒たっても 1 フレームが終わらないので止めました（無限ループになっていませんか？）`, true);
    }
  }

  fail(message, killed = false) {
    if (!this.alive) return;
    this.close(killed);
    this.events.onStop({ error: message });
  }

  close(killed) {
    this.alive = false;
    cancelAnimationFrame(this.raf);
    clearInterval(this.watchdog);
    this.worker.onmessage = null;
    this.worker.onerror = null;
    if (!killed) {
      // C# で 1 フレームの途中なら、返事を待たずに Worker ごと捨てる（返事が来ないかもしれないので）
      if (this.waiting) this.handle.kill();
      else this.handle.release();
    }
  }

  stop() {
    if (this.alive) this.close(false);
  }
}

// ---- Stat 表示（ゲーム画面の右上） ----
// 命令の最後の STATS を読む。なければ null
export function readStats(cmds) {
  for (let i = 0; i < cmds.length && LEN[cmds[i]];) {
    if (cmds[i] === OP.STATS) return { show: cmds[i + 1] === 1, objects: cmds[i + 2], script: cmds[i + 3], physics: cmds[i + 4] };
    i += LEN[cmds[i]];
  }
  return null;
}
// extra: { fps, draw（かくのにかかった ms） }
export function drawStats(ctx, stats, extra = {}) {
  const ms = (v) => (v < 10 ? v.toFixed(2) : v.toFixed(1));
  const rows = [
    ['FPS', extra.fps ? String(extra.fps) : '…'],
    ['オブジェクト', String(stats.objects)],
    ['スクリプト', `${ms(stats.script)} ms`],
    ['物理', `${ms(stats.physics)} ms`],
  ];
  if (extra.draw != null) rows.push(['描画', `${ms(extra.draw)} ms`]);
  ctx.save();
  ctx.font = `12px ${FONT}`;
  ctx.textBaseline = 'top';
  const lw = Math.max(...rows.map((r) => ctx.measureText(r[0]).width)), vw = Math.max(...rows.map((r) => ctx.measureText(r[1]).width));
  const w = lw + vw + 22, h = rows.length * 15 + 8, x = WIDTH - w - 6, y = 6;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
  ctx.fillRect(x, y, w, h);
  rows.forEach(([k, v], n) => {
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'left';
    ctx.fillText(k, x + 7, y + 5 + n * 15);
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'right';
    ctx.fillText(v, x + w - 7, y + 5 + n * 15);
  });
  ctx.restore();
}
