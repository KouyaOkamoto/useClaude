// サンプル「音」の WAV を作る（このスクリプトで一から合成した音。8 ビット・モノラル）
//   node toys/game-dojo/tools/samples/sounds.mjs
// samples/sound/ に bgm.wav・jump.wav・coin.wav・bell.wav・fountain.wav を書き出す
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const RATE = 16000;
const out = fileURLToPath(new URL('../../samples/sound/', import.meta.url));

// 決まった並びの乱数（作り直しても同じ音になるように）
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);

function wav(name, samples) {
  const n = samples.length;
  const b = Buffer.alloc(44 + n);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34);
  b.write('data', 36); b.writeUInt32LE(n, 40);
  for (let i = 0; i < n; i++) b[44 + i] = Math.max(0, Math.min(255, Math.round(128 + 127 * Math.max(-1, Math.min(1, samples[i])))));
  writeFileSync(out + name, b);
  console.log(name, (n / RATE).toFixed(3), '秒', b.length, 'バイト');
}

const hz = (note) => 440 * 2 ** ((note - 69) / 12);  // MIDI の番号 → 周波数
const square = (ph, duty = 0.5) => (ph % 1 < duty ? 1 : -1);
const tri = (ph) => 1 - 4 * Math.abs((ph % 1) - 0.5);

// BGM: 120 BPM・2 小節（4 秒）でぴったりくり返す。ベースは三角波、メロディは矩形波
function bgm() {
  const beat = RATE / 2;  // 120 BPM の 4 分音符
  const len = beat * 8;
  const s = new Float32Array(len);
  const bass = [45, 45, 52, 52, 50, 50, 52, 47];  // 1 拍ずつ
  // メロディ: [何拍目から, 何拍, 音]（8 分音符は 0.5 拍）
  const mel = [[0, 0.5, 69], [0.5, 0.5, 72], [1, 1, 76], [2, 0.5, 74], [2.5, 0.5, 72], [3, 1, 71],
    [4, 0.5, 74], [4.5, 0.5, 72], [5, 0.5, 71], [5.5, 0.5, 69], [6, 1.5, 68], [7.5, 0.5, 71]];
  const add = (start, beats, note, amp, wave, decay) => {
    const a = Math.round(start * beat), n = Math.round(beats * beat), f = hz(note) / RATE;
    for (let i = 0; i < n; i++) {
      const env = Math.min(1, i / 80) * Math.exp(-decay * i / RATE) * Math.min(1, (n - i) / 200);
      s[(a + i) % len] += amp * env * wave(i * f);
    }
  };
  bass.forEach((nt, i) => add(i, 1, nt, 0.35, tri, 1.5));
  for (const [st, bt, nt] of mel) add(st, bt, nt, 0.18, (p) => square(p, 0.25), 2.5);
  // ハイハットのかわりに、半拍ごとに短いノイズ
  for (let k = 0; k < 16; k++) {
    const a = k * beat / 2;
    for (let i = 0; i < 600; i++) s[a + i] += (rnd() * 2 - 1) * 0.08 * Math.exp(-i / 120);
  }
  return s;
}

// ジャンプ: 上がっていく矩形波
function jump() {
  const n = Math.round(RATE * 0.18);
  const s = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / n;
    ph += (300 + 600 * t * t) / RATE;
    s[i] = 0.5 * square(ph) * (1 - t);
  }
  return s;
}

// コイン: 高い 2 音
function coin() {
  const n = Math.round(RATE * 0.3);
  const s = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    ph += hz(t < 0.07 ? 83 : 88) / RATE;
    s[i] = 0.45 * square(ph) * Math.exp(-(t < 0.07 ? 0 : t - 0.07) * 9);
  }
  return s;
}

// ベル: 整数倍でない倍音を重ねて、ゆっくり消える
function bell() {
  const n = Math.round(RATE * 1.2);
  const s = new Float32Array(n);
  const parts = [[1, 1, 3], [2.76, 0.5, 5], [5.4, 0.25, 8], [8.93, 0.12, 12]];
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    let v = 0;
    for (const [m, a, d] of parts) v += a * Math.sin(2 * Math.PI * 660 * m * t) * Math.exp(-d * t);
    s[i] = 0.4 * v * Math.min(1, i / 30);
  }
  return s;
}

// 噴水: ざーっという水の音（ノイズをなめらかにしたもの）。くり返してもつなぎ目が出ないよう、始めと終わりを重ねる
function fountain() {
  const n = Math.round(RATE * 2);
  const fade = Math.round(RATE * 0.25);
  const raw = new Float32Array(n + fade);
  let lp = 0, slow = 0;
  for (let i = 0; i < raw.length; i++) {
    lp += 0.35 * ((rnd() * 2 - 1) - lp);
    slow += 0.0005 * ((rnd() * 2 - 1) - slow);
    raw[i] = lp * (0.8 + 4 * slow) + (rnd() < 0.002 ? (rnd() - 0.5) * 0.6 : 0);
  }
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) s[i] = raw[i] * 0.9;
  for (let i = 0; i < fade; i++) { const k = i / fade; s[i] = 0.9 * (raw[i] * k + raw[n + i] * (1 - k)); }
  return s;
}

wav('bgm.wav', bgm());
wav('jump.wav', jump());
wav('coin.wav', coin());
wav('bell.wav', bell());
wav('fountain.wav', fountain());
