// 3D の描画（WebGL 1）と、そのための計算。ゲーム画面（runtime.js の render）と 3D のシーンビュー（sceneview3d.js）で使う。
// 外のライブラリは使わない。
//
// 座標: 右が +x、上が +y、奥が +z（左手系。Unity と同じ向き）。長さの単位は 1（メートルのつもり）。
// 回転: 度。z 軸 → x 軸 → y 軸の順にまわす（R = Ry · Rx · Rz）。エンジンの Transform.Forward と同じ式
// 形（Mesh）: 大きさ 1 の箱・球・板・円柱。それを Transform の Scale で伸ばす
//   箱 / 球: 中心が原点、幅 1 / 板: 床（xz 面）の 1 × 1、表が +y / 円柱: 直径 1・高さ 1（y の向き）
// 光: 平行光（向きはその Transform の前）を 4 つまで。光がひとつもなければ、色そのままでかく
export const MESH_NAMES = ['箱', '球', '板', '円柱'];
const DEG = Math.PI / 180;

// ================= 計算 =================
// 3 × 3 の回転（行の順に 9 個）
export function rotation(rx, ry, rz) {
  const cx = Math.cos(rx * DEG), sx = Math.sin(rx * DEG);
  const cy = Math.cos(ry * DEG), sy = Math.sin(ry * DEG);
  const cz = Math.cos(rz * DEG), sz = Math.sin(rz * DEG);
  // Ry · Rx · Rz
  return [
    cy * cz + sy * sx * sz, -cy * sz + sy * sx * cz, sy * cx,
    cx * sz, cx * cz, -sx,
    -sy * cz + cy * sx * sz, sy * sz + cy * sx * cz, cy * cx,
  ];
}
// 3 × 3 の回転どうしのかけ算（A · B。B のあとに A をする）
export function mul3(A, B) {
  const out = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c];
  return out;
}
// rotation の逆: 回転から [rx, ry, rz]（度）を取り出す
export function eulerOf(R) {
  const sx = Math.max(-1, Math.min(1, -R[5]));
  const rx = Math.asin(sx);
  if (Math.abs(sx) > 0.99999) return [rx / DEG, Math.atan2(-R[6], R[0]) / DEG, 0]; // 真上・真下を向いた: z の回転は y にまとめる
  return [rx / DEG, Math.atan2(R[2], R[8]) / DEG, Math.atan2(R[3], R[4]) / DEG];
}
export const turn = (R, v) => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
export const unturn = (R, v) => [R[0] * v[0] + R[3] * v[1] + R[6] * v[2], R[1] * v[0] + R[4] * v[1] + R[7] * v[2], R[2] * v[0] + R[5] * v[1] + R[8] * v[2]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a) => Math.hypot(a[0], a[1], a[2]);
export const normalize = (a) => { const l = length(a); return l > 1e-9 ? scale(a, 1 / l) : [0, 0, 0]; };

// 4 × 4（WebGL と同じく列の順に 16 個）
export function mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      o[c * 4 + r] = s;
    }
  }
  return o;
}
// 位置・回転（3 × 3）・大きさ → 4 × 4
export function model(pos, R, s = [1, 1, 1]) {
  return new Float32Array([
    R[0] * s[0], R[3] * s[0], R[6] * s[0], 0,
    R[1] * s[1], R[4] * s[1], R[7] * s[1], 0,
    R[2] * s[2], R[5] * s[2], R[8] * s[2], 0,
    pos[0], pos[1], pos[2], 1,
  ]);
}
// カメラ（位置と回転）から見た座標にする（カメラの前が +z）
export function view(pos, R) {
  const t = unturn(R, pos);
  return new Float32Array([
    R[0], R[1], R[2], 0,
    R[3], R[4], R[5], 0,
    R[6], R[7], R[8], 0,
    -t[0], -t[1], -t[2], 1,
  ]);
}
// 遠近（カメラの前が +z の左手系 → WebGL の -1〜1）
export function perspective(fov, aspect, near, far) {
  const n = Math.max(1e-4, near), f = Math.max(n * 1.001, far);
  const t = 1 / Math.tan(Math.min(Math.max(fov, 1), 179) * DEG / 2);
  return new Float32Array([
    t / aspect, 0, 0, 0,
    0, t, 0, 0,
    0, 0, (f + n) / (f - n), 1,
    0, 0, (-2 * f * n) / (f - n), 0,
  ]);
}
export function project(m, p) {
  const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
  const y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
  const z = m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14];
  const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
  return [x / w, y / w, z / w, w];
}

// カメラ: { pos: [x, y, z], rot: [rx, ry, rz], fov, near, far }。w × h の画面に映すときの行列など
// 正投影（遠くても同じ大きさ）。halfH: 画面の上半分に入る長さ
export function orthographic(halfH, aspect, near, far) {
  const n = near, f = Math.max(n + 1e-3, far), h = Math.max(1e-6, halfH);
  return new Float32Array([
    1 / (h * aspect), 0, 0, 0,
    0, 1 / h, 0, 0,
    0, 0, 2 / (f - n), 0,
    0, 0, -(f + n) / (f - n), 1,
  ]);
}
// cam = { pos, rot, fov, near, far, ortho? }。ortho（画面の上半分に入る長さ）があれば正投影
export function camera(cam, w, h) {
  const R = rotation(...cam.rot);
  const aspect = w / Math.max(1, h);
  const proj = cam.ortho ? orthographic(cam.ortho, aspect, cam.near, cam.far) : perspective(cam.fov, aspect, cam.near, cam.far);
  const v = view(cam.pos, R);
  return { R, vp: mul(proj, v), w, h, pos: cam.pos, fov: cam.fov, ortho: cam.ortho || 0, fwd: turn(R, [0, 0, 1]) };
}
// ワールドの点 → 画面の点（ピクセル）。カメラの後ろなら null。depth はカメラの前向きの距離
export function toScreen(c, p) {
  const q = project(c.vp, p);
  if (c.ortho) {
    const depth = dot(sub(p, c.pos), c.fwd);
    return depth > 1e-4 ? { x: (q[0] + 1) / 2 * c.w, y: (1 - q[1]) / 2 * c.h, depth } : null;
  }
  if (q[3] <= 1e-4) return null;
  return { x: (q[0] + 1) / 2 * c.w, y: (1 - q[1]) / 2 * c.h, depth: q[3] };
}
// 画面の点（ピクセル）を通る、カメラからの光線 { o, d }（d は長さ 1）。正投影なら、どこでもカメラの前向き
export function ray(c, sx, sy) {
  const ax = (sx / c.w) * 2 - 1, ay = 1 - (sy / c.h) * 2, aspect = c.w / Math.max(1, c.h);
  if (c.ortho) return { o: add(c.pos, turn(c.R, [ax * c.ortho * aspect, ay * c.ortho, 0])), d: c.fwd };
  const t = Math.tan(c.fov * DEG / 2);
  return { o: c.pos, d: normalize(turn(c.R, [ax * t * aspect, ay * t, 1])) };
}
// 前向きの距離 depth の所で、画面の 1 ピクセルがワールドのどれだけの長さか
export function pixelSize(c, depth) {
  return (c.ortho ? 2 * c.ortho : 2 * depth * Math.tan(c.fov * DEG / 2)) / Math.max(1, c.h);
}

// 光線と形（大きさ 1 の形を pos・R・s で置いたもの）が当たる距離。当たらなければ Infinity
export function hitMesh(r, kind, pos, R, s) {
  // 形の中の座標に直す（大きさ 0 はほんの少しの厚みにする）
  const safe = s.map((v) => (Math.abs(v) < 1e-4 ? 1e-4 : v));
  const o = unturn(R, sub(r.o, pos)).map((v, i) => v / safe[i]);
  const d = unturn(R, r.d).map((v, i) => v / safe[i]);
  let t = Infinity;
  if (kind === 1) t = hitSphere(o, d);
  else if (kind === 2) t = hitBox(o, d, [0.5, 0.02, 0.5]);
  else if (kind === 3) t = hitCylinder(o, d);
  else t = hitBox(o, d, [0.5, 0.5, 0.5]);
  return t; // d の長さで割ったので、t はワールドの距離のまま
}
export function hitBox(o, d, h) {
  let t0 = -Infinity, t1 = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-12) {
      if (o[i] < -h[i] || o[i] > h[i]) return Infinity;
      continue;
    }
    let a = (-h[i] - o[i]) / d[i], b = (h[i] - o[i]) / d[i];
    if (a > b) [a, b] = [b, a];
    t0 = Math.max(t0, a);
    t1 = Math.min(t1, b);
    if (t0 > t1) return Infinity;
  }
  if (t1 < 0) return Infinity;
  return t0 >= 0 ? t0 : t1;
}
function hitSphere(o, d) {
  const a = dot(d, d), b = 2 * dot(o, d), c = dot(o, o) - 0.25;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return Infinity;
  const q = Math.sqrt(disc);
  const t0 = (-b - q) / (2 * a), t1 = (-b + q) / (2 * a);
  return t0 >= 0 ? t0 : t1 >= 0 ? t1 : Infinity;
}
function hitCylinder(o, d) {
  // 横（xz）の円と、高さ（y）の範囲の両方に入っているところ
  const a = d[0] * d[0] + d[2] * d[2], b = 2 * (o[0] * d[0] + o[2] * d[2]), c = o[0] * o[0] + o[2] * o[2] - 0.25;
  let t0 = -Infinity, t1 = Infinity;
  if (a < 1e-12) {
    if (c > 0) return Infinity;
  } else {
    const disc = b * b - 4 * a * c;
    if (disc < 0) return Infinity;
    const q = Math.sqrt(disc);
    t0 = (-b - q) / (2 * a);
    t1 = (-b + q) / (2 * a);
  }
  if (Math.abs(d[1]) < 1e-12) {
    if (Math.abs(o[1]) > 0.5) return Infinity;
  } else {
    let a2 = (-0.5 - o[1]) / d[1], b2 = (0.5 - o[1]) / d[1];
    if (a2 > b2) [a2, b2] = [b2, a2];
    t0 = Math.max(t0, a2);
    t1 = Math.min(t1, b2);
  }
  if (t0 > t1 || t1 < 0) return Infinity;
  return t0 >= 0 ? t0 : t1;
}

// 形の外側の箱の 8 つの角（ワールド座標）。選んだものの枠に使う
export function corners(kind, pos, R, s) {
  const hy = kind === 2 ? 0 : 0.5;
  const out = [];
  for (const x of [-0.5, 0.5]) for (const y of [-hy, hy]) for (const z of [-0.5, 0.5]) out.push(add(pos, turn(R, [x * s[0], y * s[1], z * s[2]])));
  return out;
}
export const BOX_EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

// ================= 形のデータ（位置 3・法線 3） =================
function boxData() {
  const v = [];
  const face = (n, u, w) => {
    const c = (a, b) => [n[0] * 0.5 + u[0] * a + w[0] * b, n[1] * 0.5 + u[1] * a + w[1] * b, n[2] * 0.5 + u[2] * a + w[2] * b];
    for (const [a, b] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) v.push(...c(a, b), ...n);
  };
  face([1, 0, 0], [0, 1, 0], [0, 0, 1]);
  face([-1, 0, 0], [0, 0, 1], [0, 1, 0]);
  face([0, 1, 0], [0, 0, 1], [1, 0, 0]);
  face([0, -1, 0], [1, 0, 0], [0, 0, 1]);
  face([0, 0, 1], [1, 0, 0], [0, 1, 0]);
  face([0, 0, -1], [0, 1, 0], [1, 0, 0]);
  return v;
}
function sphereData(seg = 28, rings = 18) {
  const v = [];
  const p = (i, j) => {
    const th = (j / rings) * Math.PI, ph = (i / seg) * Math.PI * 2;
    const n = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
    return [...scale(n, 0.5), ...n];
  };
  for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) v.push(...p(i, j), ...p(i + 1, j), ...p(i + 1, j + 1), ...p(i, j), ...p(i + 1, j + 1), ...p(i, j + 1));
  return v;
}
function planeData() {
  const v = [];
  for (const [x, z] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]) v.push(x, 0, z, 0, 1, 0);
  return v;
}
function cylinderData(seg = 28) {
  const v = [];
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const side = (c, s, y) => [c * 0.5, y, s * 0.5, c, 0, s];
    v.push(...side(c0, s0, -0.5), ...side(c1, s1, -0.5), ...side(c1, s1, 0.5), ...side(c0, s0, -0.5), ...side(c1, s1, 0.5), ...side(c0, s0, 0.5));
    v.push(0, 0.5, 0, 0, 1, 0, c0 * 0.5, 0.5, s0 * 0.5, 0, 1, 0, c1 * 0.5, 0.5, s1 * 0.5, 0, 1, 0);
    v.push(0, -0.5, 0, 0, -1, 0, c1 * 0.5, -0.5, s1 * 0.5, 0, -1, 0, c0 * 0.5, -0.5, s0 * 0.5, 0, -1, 0);
  }
  return v;
}

// ワイヤーフレーム（線の両端を 3 つずつ）。箱は 12 本の辺、球は緯線と経線、板は 4 辺、円柱は上下の輪と縦の線
function wireData(kind, seg = 24) {
  const v = [];
  const ring = (f) => { for (let i = 0; i < seg; i++) v.push(...f((i / seg) * Math.PI * 2), ...f(((i + 1) / seg) * Math.PI * 2)); };
  if (kind === 1) {
    for (const y of [-0.35, 0, 0.35]) { const r = Math.sqrt(0.25 - y * y); ring((a) => [Math.cos(a) * r, y, Math.sin(a) * r]); }
    for (let k = 0; k < 4; k++) { const ph = (k / 4) * Math.PI; ring((a) => [Math.cos(ph) * Math.sin(a) * 0.5, Math.cos(a) * 0.5, Math.sin(ph) * Math.sin(a) * 0.5]); }
  } else if (kind === 2) {
    const c = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
    for (let i = 0; i < 4; i++) v.push(c[i][0], 0, c[i][1], c[(i + 1) % 4][0], 0, c[(i + 1) % 4][1]);
  } else if (kind === 3) {
    for (const y of [-0.5, 0.5]) ring((a) => [Math.cos(a) * 0.5, y, Math.sin(a) * 0.5]);
    for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; v.push(Math.cos(a) * 0.5, -0.5, Math.sin(a) * 0.5, Math.cos(a) * 0.5, 0.5, Math.sin(a) * 0.5); }
  } else {
    const p = [];
    for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) p.push([x, y, z]);
    for (const [a, b] of BOX_EDGES) v.push(...p[a], ...p[b]);
  }
  return v;
}

// ================= WebGL =================
const MESH_VS = `
attribute vec3 aPos; attribute vec3 aNormal;
uniform mat4 uMVP; uniform mat3 uRot; uniform vec3 uInvScale;
varying vec3 vN;
void main() { vN = uRot * (aNormal * uInvScale); gl_Position = uMVP * vec4(aPos, 1.0); }`;
const MESH_FS = `
precision mediump float;
varying vec3 vN;
uniform vec3 uColor; uniform float uAmbient; uniform float uAlpha; uniform float uTwoSided;
uniform vec3 uLightDir[4]; uniform vec3 uLightCol[4]; uniform int uLightCount;
void main() {
  vec3 n = normalize(vN);
  vec3 light = vec3(uAmbient);
  for (int i = 0; i < 4; i++) {
    if (i >= uLightCount) break;
    float d = dot(n, -uLightDir[i]);
    light += uLightCol[i] * (uTwoSided > 0.5 ? abs(d) : max(d, 0.0));
  }
  gl_FragColor = vec4(uColor * light, uAlpha);
}`;
const LINE_VS = `
attribute vec3 aPos; attribute vec4 aColor; uniform mat4 uVP; varying vec4 vColor;
void main() { vColor = aColor; gl_Position = uVP * vec4(aPos, 1.0); }`;
const LINE_FS = `precision mediump float; varying vec4 vColor; void main() { gl_FragColor = vColor; }`;
const WIRE_VS = `attribute vec3 aPos; uniform mat4 uMVP; void main() { gl_Position = uMVP * vec4(aPos, 1.0); }`;
const WIRE_FS = `precision mediump float; uniform vec4 uColor; void main() { gl_FragColor = uColor; }`;

const rgb = (c) => [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255];

export class Renderer3D {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl', { antialias: true, alpha: false });
    this.gl = gl;
    this.ok = !!gl;
    if (!gl) return;
    this.mesh = this.program(MESH_VS, MESH_FS);
    this.line = this.program(LINE_VS, LINE_FS);
    this.shapes = [boxData(), sphereData(), planeData(), cylinderData()].map((d) => {
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(d), gl.STATIC_DRAW);
      return { buf, count: d.length / 6 };
    });
    this.lineBuf = gl.createBuffer();
    this.wire = this.program(WIRE_VS, WIRE_FS);
    this.wires = [0, 1, 2, 3].map((k) => {
      const d = wireData(k);
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(d), gl.STATIC_DRAW);
      return { buf, count: d.length / 3 };
    });
  }

  program(vs, fs) {
    const gl = this.gl;
    const sh = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    const u = new Proxy({}, { get: (cache, name) => (cache[name] ??= gl.getUniformLocation(p, name)) });
    return { p, u, a: (name) => gl.getAttribLocation(p, name) };
  }

  // キャンバスの大きさ（ピクセル）をそろえる
  size(w, h) {
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  // frame = { bg, cam: camera() の結果, lights: [{ rot, color, intensity }], meshes: [{ kind, pos, rot, scale, color, alpha? }],
  //           lines?: Float32Array（x y z r g b a をくりかえす）, linesOnTop?: Float32Array,
  //           shading?: 'lit'（光あり。ふつう）| 'unlit'（光なし。色そのまま）| 'wire'（ワイヤーフレーム。エディタのシーンビュー用） }
  draw(frame) {
    if (!this.ok) return;
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    const bg = rgb(frame.bg);
    gl.clearColor(bg[0], bg[1], bg[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    const vp = frame.cam.vp;
    if (frame.shading === 'wire') this.drawWires(frame.meshes, vp, bg);
    else this.drawMeshes(frame, vp);
    if (frame.lines?.length) this.drawLines(frame.lines, vp, true);
    if (frame.linesOnTop?.length) this.drawLines(frame.linesOnTop, vp, false);
  }

  drawMeshes(frame, vp) {
    const gl = this.gl;
    const m = this.mesh;
    gl.useProgram(m.p);
    const lights = frame.shading === 'unlit' ? [] : frame.lights.slice(0, 4);
    const dirs = [], cols = [];
    for (const l of lights) {
      dirs.push(...turn(rotation(...l.rot), [0, 0, 1]));
      cols.push(...rgb(l.color).map((v) => v * l.intensity * 0.75));
    }
    gl.uniform1i(m.u.uLightCount, lights.length);
    if (lights.length) {
      gl.uniform3fv(m.u['uLightDir[0]'], new Float32Array(dirs));
      gl.uniform3fv(m.u['uLightCol[0]'], new Float32Array(cols));
    }
    gl.uniform1f(m.u.uAmbient, lights.length ? 0.38 : 1);
    const aPos = m.a('aPos'), aNormal = m.a('aNormal');
    gl.enableVertexAttribArray(aPos);
    gl.enableVertexAttribArray(aNormal);
    // 半透明のもの（エディタの「無効」など）はあとでかく
    const list = [...frame.meshes].sort((a, b) => (a.alpha ?? 1) < 1 ? 1 : (b.alpha ?? 1) < 1 ? -1 : 0);
    for (const it of list) {
      const shape = this.shapes[it.kind] ?? this.shapes[0];
      const R = rotation(...it.rot);
      const s = it.scale.map((v) => (Math.abs(v) < 1e-6 ? 1e-6 : v));
      gl.uniformMatrix4fv(m.u.uMVP, false, mul(vp, model(it.pos, R, s)));
      gl.uniformMatrix3fv(m.u.uRot, false, new Float32Array([R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]]));
      gl.uniform3f(m.u.uInvScale, 1 / s[0], 1 / s[1], 1 / s[2]);
      gl.uniform3fv(m.u.uColor, rgb(it.color));
      const alpha = it.alpha ?? 1;
      gl.uniform1f(m.u.uAlpha, alpha);
      gl.uniform1f(m.u.uTwoSided, it.kind === 2 ? 1 : 0);
      if (alpha < 1) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
      gl.bindBuffer(gl.ARRAY_BUFFER, shape.buf);
      gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 24, 0);
      gl.vertexAttribPointer(aNormal, 3, gl.FLOAT, false, 24, 12);
      gl.drawArrays(gl.TRIANGLES, 0, shape.count);
      if (alpha < 1) { gl.disable(gl.BLEND); gl.depthMask(true); }
    }
    gl.disableVertexAttribArray(aNormal);
  }

  // 形を線だけでかく。色は形の色を、明るい背景なら暗く、暗い背景なら明るくする（背景にまぎれないように）
  drawWires(meshes, vp, bg) {
    const light = bg[0] * 0.3 + bg[1] * 0.59 + bg[2] * 0.11 > 0.5;
    const gl = this.gl, w = this.wire;
    gl.useProgram(w.p);
    const aPos = w.a('aPos');
    gl.enableVertexAttribArray(aPos);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    for (const it of meshes) {
      const shape = this.wires[it.kind] ?? this.wires[0];
      const s = it.scale.map((v) => (Math.abs(v) < 1e-6 ? 1e-6 : v));
      gl.uniformMatrix4fv(w.u.uMVP, false, mul(vp, model(it.pos, rotation(...it.rot), s)));
      const c = rgb(it.color).map((v) => (light ? v * 0.4 : 0.35 + v * 0.65));
      gl.uniform4f(w.u.uColor, c[0], c[1], c[2], it.alpha ?? 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, shape.buf);
      gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 12, 0);
      gl.drawArrays(gl.LINES, 0, shape.count);
    }
    gl.disable(gl.BLEND);
  }

  drawLines(data, vp, depth) {
    const gl = this.gl, l = this.line;
    gl.useProgram(l.p);
    gl.uniformMatrix4fv(l.u.uVP, false, vp);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lineBuf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    const aPos = l.a('aPos'), aColor = l.a('aColor');
    gl.enableVertexAttribArray(aPos);
    gl.enableVertexAttribArray(aColor);
    gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 28, 0);
    gl.vertexAttribPointer(aColor, 4, gl.FLOAT, false, 28, 12);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    if (!depth) gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.drawArrays(gl.LINES, 0, data.length / 7);
    gl.depthMask(true);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disableVertexAttribArray(aColor);
  }
}
