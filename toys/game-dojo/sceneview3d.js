// 3D のシーンビュー: 3D のプロジェクトで使う（2D の画面に重ねる Shape・Label は、「# 2D（画面）」タブの sceneview.js で編集する）。
//   右ドラッグ（または Alt + 左ドラッグ・指 1 本）: 視点を回す ／ 中ドラッグ（または Shift + 右ドラッグ）: 平行移動 ／ ホイール: 近づく・離れる
//   左クリック: 選ぶ（Shift / Ctrl で足す・外す） ／ 何もない所を左ドラッグ: 範囲選択
//   選んだもの: 赤・緑・青の矢印をドラッグでその向き（x・y・z）に動かす。本体をドラッグで床と平行に動かす
//     矢印のあいだのアーチ（分度器）をドラッグで、その色の軸のまわりに回す
//     矢印とアーチの向きは、ワールドの x・y・z 軸か、そのもの自身の軸（ローカル）。opts.local() で決める（X キーで切りかえ）
//     End キー: 選んでいるものを、真下にある面（なければ床 y = 0）まで落とす
//     Shift を押している間は、矢印がそのものの向きの「大きさの矢印」になる: 矢印でその向きだけ、中心の四角で全体を同じ割合で大きくする
// 見る向き（opts.onViewMode に伝える）: 透視（自由に回す）か、上・前・横から見た正投影（遠くても同じ大きさ）
//   正投影のときは右ドラッグで透視にもどる。本体のドラッグは見ている面と平行に動かす。右上の軸の印の X・Y・Z をクリックでも切りかえ
// 見え方（opts.shading()）: lit（光あり）/ unlit（光なし）/ wire（ワイヤーフレーム）
// 表示するもの（opts.flags()）: { grid（方眼）, icons（カメラ・光などの印）, axes（右上の軸の印） }。当たり判定は opts.gizmos()
// 再生中は、最新のゲーム画面の命令から形を取り出して、エディタのカメラで見る（選べるのはヒエラルキーから）。
import { Renderer3D, camera, toScreen, ray, pixelSize, rotation, turn, unturn, add, sub, scale, dot, length, hitMesh, corners, BOX_EDGES, mul3, eulerOf } from './render3d.js';
import { frame3d } from './runtime.js';

const AXES = [
  { key: 'x', dir: [1, 0, 0], color: '#ef4444' },
  { key: 'y', dir: [0, 1, 0], color: '#22c55e' },
  { key: 'z', dir: [0, 0, 1], color: '#3b82f6' },
];
const ARROW_PX = 88; // 矢印の長さ（画面のピクセル）
const ARC_R = 0.62; // 回すアーチの半径（矢印の長さに対する割合）
// 回すアーチ: axis のまわりに回す。a の矢印から b の矢印までの 4 分の 1 の円
const RINGS = [
  { key: 'x', axis: 0, a: 1, b: 2 },
  { key: 'y', axis: 1, a: 2, b: 0 },
  { key: 'z', axis: 2, a: 0, b: 1 },
];
const TF_KEYS = ['x', 'y', 'z', 'rx', 'ry', 'rot', 'sx', 'sy', 'sz'];
const wrap180 = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
// ワールドの軸のまわりの回転（rotation と同じ向き。y なら ry を足すのと同じ）
const axisRotation = (axis, deg) => rotation(axis === 0 ? deg : 0, axis === 1 ? deg : 0, axis === 2 ? deg : 0);

// 正投影の見る向き: 回転（pitch, yaw）と、本体のドラッグで動かす面の向き（見ている向き）
// 飛ぶキー → [右, 上, 前]
const FLY = { KeyW: [0, 0, 1], KeyS: [0, 0, -1], KeyA: [-1, 0, 0], KeyD: [1, 0, 0], KeyQ: [0, -1, 0], KeyE: [0, 1, 0] };
export const VIEW_MODES = {
  persp: { name: '透視' },
  top: { name: '上', pitch: 90, yaw: 0, normal: [0, 1, 0] },
  front: { name: '前', pitch: 0, yaw: 0, normal: [0, 0, 1] },
  side: { name: '横', pitch: 0, yaw: -90, normal: [1, 0, 0] },
};
const FOV = 50;

const pos = (o) => [o.tf.x, o.tf.y, o.tf.z ?? 0];
const rot = (o) => [o.tf.rx ?? 0, o.tf.ry ?? 0, o.tf.rot ?? 0];
const scl = (o) => [o.tf.sx, o.tf.sy, o.tf.sz ?? 1];
// 板（厚みのない面）に当たる距離。選ぶときは少し厚みを持たせるが、落とすときは面そのものに乗せる
function hitPlane(r, o) {
  const R = rotation(...rot(o)), n = turn(R, [0, 1, 0]), dn = dot(r.d, n);
  if (Math.abs(dn) < 1e-9) return Infinity;
  const t = dot(sub(pos(o), r.o), n) / dn;
  if (t < 0) return Infinity;
  const q = unturn(R, sub(add(r.o, scale(r.d, t)), pos(o))), s = scl(o);
  return Math.abs(q[0]) <= Math.abs(s[0]) / 2 + 1e-6 && Math.abs(q[2]) <= Math.abs(s[2]) / 2 + 1e-6 ? t : Infinity;
}
// g（arrows の結果）の軸 i のまわりに deg 度まわしたときの v。ローカルなら、そのものの向きの軸のまわり
const turnAbout = (g, i, deg, v) => (g.local ? turn(g.R, turn(axisRotation(i, deg), unturn(g.R, v))) : turn(axisRotation(i, deg), v));

export class SceneView3D {
  // opts は SceneView と同じ（onMoveMany の要素は { id, x, y, z }。onDropPrefab(name, x, y, z)）
  constructor(root, opts) {
    this.root = root;
    this.opts = opts;
    this.glCanvas = root.querySelector('canvas.gl');
    this.canvas = root.querySelector('canvas.overlay');
    this.ctx = this.canvas.getContext('2d');
    this.gl = new Renderer3D(this.glCanvas);
    root.sceneView = this; // 調べるとき用（ブラウザのコンソールや自動テストから）
    this.view = { target: [0, 0.5, 0], yaw: -30, pitch: 25, dist: 12, mode: 'persp' };
    this.persp = null; // 正投影にする前の透視の向き（もどすとき用）
    this.drag = null;
    this.keys = new Set(); // 右ボタンを押しているあいだの W A S D Q E（飛ぶ）
    this.shift = false; // Shift を押している間は大きさを変える矢印にする
    this.dirty = true;
    this.w = 1;
    this.h = 1;
    new ResizeObserver(() => this.resize()).observe(this.canvas);
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.down(e));
    c.addEventListener('pointermove', (e) => this.move(e));
    c.addEventListener('pointerup', (e) => this.up(e));
    c.addEventListener('pointercancel', (e) => this.up(e));
    c.addEventListener('contextmenu', (e) => e.preventDefault()); // 右ボタンは視点を回すのに使う
    c.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    const shift = (e) => { if (this.shift !== e.shiftKey) { this.shift = e.shiftKey; this.dirty = true; } };
    window.addEventListener('keydown', shift);
    window.addEventListener('keyup', shift);
    window.addEventListener('blur', () => { this.shift = false; this.keys.clear(); this.dirty = true; });
    // 右ボタンを押しているあいだは W A S D Q E を飛ぶのに使う（エディタのショートカットより先に受ける）
    window.addEventListener('keydown', (e) => {
      if (this.drag?.mode !== 'orbit' || !this.drag.fly || !FLY[e.code] || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.keys.add(e.code);
    }, true);
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), true);
    c.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/x-prefab') || e.dataTransfer.types.includes('text/x-image') || e.dataTransfer.types.includes('text/x-anim') || e.dataTransfer.types.includes('text/x-sound')) e.preventDefault(); });
    c.addEventListener('drop', (e) => {
      const name = e.dataTransfer.getData('text/x-prefab');
      const image = e.dataTransfer.getData('text/x-image');
      if (image) { e.preventDefault(); opts.onDropImage?.(image); return; } // 画像は画面に重ねるもの（「2D（画面）」タブに置く）
      const anim = e.dataTransfer.getData('text/x-anim');
      if (anim) { e.preventDefault(); opts.onDropAnim?.(anim); return; }
      const sound = e.dataTransfer.getData('text/x-sound');
      if (!name && !sound) return;
      e.preventDefault();
      const p = this.groundAt(this.local(e));
      if (sound) opts.onDropSound?.(sound, p[0], p[1], p[2]);
      else opts.onDropPrefab(name, p[0], p[1], p[2]);
    });
    let last = 0;
    const loop = (now) => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); // 止まっていたあとに飛びすぎない
      last = now;
      if (this.keys.size) this.fly(dt);
      if (this.dirty && this.canvas.offsetParent) this.draw();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  invalidate() { this.dirty = true; }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const r = this.canvas.getBoundingClientRect();
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
    this.gl.size(this.canvas.width, this.canvas.height);
    this.dirty = true;
  }

  // ---- エディタのカメラ ----
  cam() {
    const v = this.view;
    const R = rotation(v.pitch, v.yaw, 0);
    const fwd = turn(R, [0, 0, 1]);
    if (v.mode !== 'persp') {
      // 正投影: 見えている大きさは、透視で dist 離れて見たときと同じにする。カメラはずっと後ろに置く（手前のものも切れない）
      const back = 5000;
      return camera({ pos: sub(v.target, scale(fwd, back)), rot: [v.pitch, v.yaw, 0], fov: FOV, ortho: v.dist * Math.tan((FOV * Math.PI) / 360), near: 1, far: back * 2 }, this.w, this.h);
    }
    return camera({ pos: sub(v.target, scale(fwd, v.dist)), rot: [v.pitch, v.yaw, 0], fov: FOV, near: Math.max(0.01, v.dist / 1000), far: v.dist * 100 + 1000 }, this.w, this.h);
  }
  // 透視のときのカメラの場所
  eye() {
    const v = this.view;
    return sub(v.target, scale(turn(rotation(v.pitch, v.yaw, 0), [0, 0, 1]), v.dist));
  }
  // 見る向きを変える（persp / top / front / side）。透視にもどすときは、正投影にする前の向きにする
  setViewMode(mode, notify = true) {
    const m = VIEW_MODES[mode];
    if (!m || mode === this.view.mode) return;
    if (this.view.mode === 'persp') this.persp = { yaw: this.view.yaw, pitch: this.view.pitch };
    this.view.mode = mode;
    if (mode === 'persp') Object.assign(this.view, this.persp ?? { yaw: -30, pitch: 25 });
    else { this.view.pitch = m.pitch; this.view.yaw = m.yaw; }
    this.dirty = true;
    if (notify) this.opts.onViewMode?.(mode);
  }
  flags() { return { grid: true, icons: true, axes: true, ...this.opts.flags?.() }; }
  // 選んだものなど（中心と半径）が画面に入るようにする
  frame(center, radius) {
    this.view.target = center;
    this.view.dist = Math.min(5000, Math.max(1.5, (radius * 1.2) / Math.tan((25 * Math.PI) / 180)));
    this.dirty = true;
  }
  fit() {
    const objs = this.objects();
    if (!objs.length) return this.frame([0, 0.5, 0], 5);
    const pts = objs.flatMap((o) => (o.mesh ? corners(o.mesh.kind, pos(o), rotation(...rot(o)), scl(o)) : [pos(o)]));
    const lo = [0, 1, 2].map((i) => Math.min(...pts.map((p) => p[i]))), hi = [0, 1, 2].map((i) => Math.max(...pts.map((p) => p[i])));
    const center = scale(add(lo, hi), 0.5);
    this.frame(center, Math.max(1, length(sub(hi, lo)) / 2));
  }
  focusSelected() {
    const o = this.selectedObject();
    if (!o) return this.fit();
    const s = scl(o).map(Math.abs);
    this.frame(pos(o), Math.max(0.5, o.mesh ? Math.hypot(...s) / 2 : 1));
  }
  // 右ボタンを押しながら W A S D Q E: 見ている向きに飛ぶ（Q・E は真下・真上）。正投影なら画面の上下左右に動く。Shift で 3 倍
  fly(dt) {
    const d = this.drag;
    if (!d?.fly) { this.keys.clear(); return; }
    const m = [0, 0, 0];
    for (const k of this.keys) FLY[k].forEach((v, i) => { m[i] += v; });
    if (!d.flying) { d.flying = true; this.rebase(); }
    const { R } = this.cam();
    const flat = this.view.mode !== 'persp';
    let v = turn(R, flat ? [m[0], m[2], 0] : [m[0], 0, m[2]]);
    if (!flat) v = add(v, [0, m[1], 0]);
    const len = Math.hypot(...v);
    if (len < 1e-6) return;
    this.view.target = add(this.view.target, scale(v, ((this.opts.flySpeed?.() ?? 5) * (this.shift ? 3 : 1) * dt) / len));
    this.dirty = true;
  }
  // 視点を回すドラッグを、いまのマウスの位置と向きから数えなおす
  rebase() {
    const d = this.drag;
    Object.assign(d, { sx: d.x ?? d.sx, sy: d.y ?? d.sy, yaw: this.view.yaw, pitch: this.view.pitch });
  }
  zoomBy(f) {
    this.view.dist = Math.min(5000, Math.max(0.2, this.view.dist / f));
    this.dirty = true;
  }
  // 新しいオブジェクトを置く所: 見ている中心の真下の床（y = 0）
  spawnPoint() {
    const s = (v) => Math.round(v * 2) / 2;
    return { x: s(this.view.target[0]), y: 0, z: s(this.view.target[2]) };
  }

  // ---- 座標 ----
  local(e) { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  // スナップ（opts.snap() が { move, rot, scale } を返すときだけ。null ならそろえない）
  snapValue(v) { const s = this.opts.snap(); return s ? Math.round(Math.round(v / s.move) * s.move * 1000) / 1000 : Math.round(v * 1000) / 1000; }
  snapAngle(deg) { const s = this.opts.snap(); return s ? Math.round(deg / s.rot) * s.rot : deg; }
  // 画面の点の下にある床（y = 0）の点。床が見えない向きなら、見ている中心と同じ距離の点
  groundAt(p) {
    const r = ray(this.cam(), p.x, p.y);
    const m = VIEW_MODES[this.view.mode];
    if (m.normal && m.normal[1] === 0) {
      // 前・横から見ているとき: 見ている中心を通る、見ている向きの面の上（床には当たらない）
      const q = planeHitN(r, this.view.target, m.normal) ?? this.view.target;
      return q.map((v) => this.snapValue(v));
    }
    const t = Math.abs(r.d[1]) > 1e-6 ? -r.o[1] / r.d[1] : -1;
    const q = t > 0 && t < 1e4 ? add(r.o, scale(r.d, t)) : add(r.o, scale(r.d, this.view.dist));
    return q.map((v) => this.snapValue(v));
  }

  objects() { return this.opts.getObjects(); }
  selectedIds() { return this.opts.getSelectedIds(); }
  selectedObject() {
    const id = this.opts.getSelected();
    if (!id) return null;
    if (this.opts.isPlaying()) return this.opts.getRuntimeSelected();
    return this.objects().find((o) => o.id === id) ?? null;
  }

  // 画面の点にあるオブジェクト（いちばん手前）。形のないもの（カメラ・光・空のオブジェクト）は印の近くなら当たり
  pick(p) {
    const c = this.cam();
    const r = ray(c, p.x, p.y);
    let best = null, bestT = Infinity;
    for (const o of this.objects()) {
      if (this.opts.isLocked?.(o.id)) continue; // ロックしたものはシーンビューで選べない（ヒエラルキーからは選べる）
      let t = Infinity;
      if (o.mesh) t = hitMesh(r, o.mesh.kind, pos(o), rotation(...rot(o)), scl(o));
      else {
        const s = toScreen(c, pos(o));
        if (s && Math.hypot(s.x - p.x, s.y - p.y) <= 12) t = s.depth;
      }
      if (t < bestT) { bestT = t; best = o; }
    }
    return best;
  }

  // 選んでいるものの矢印（画面の座標）。なければ null
  // scaling: 大きさを変える矢印（そのものの向き）。ふだんは動かす矢印と回すアーチ（ワールドの向きか、ローカルならそのものの向き）
  arrows(scaling = this.shift) {
    const o = this.selectedObject();
    if (!o || (this.selectedIds().length > 1 && this.opts.isPlaying())) return null;
    const c = this.cam();
    const center = pos(o);
    const s0 = toScreen(c, center);
    if (!s0) return null;
    const unit = pixelSize(c, s0.depth); // 1 ピクセルあたりの長さ
    const len = ARROW_PX * unit;
    const R = rotation(...rot(o));
    const local = !scaling && !!this.opts.local?.();
    const dirs = AXES.map((a) => (scaling || local ? turn(R, a.dir) : a.dir));
    const list = AXES.map((a, i) => ({ ...a, dir: dirs[i], end: toScreen(c, add(center, scale(dirs[i], len))) }));
    // 見ている向きとほぼ同じ向きの矢印（画面では点になる）と、真横から見たアーチ（画面では線になる）は、出さないし、つかめない
    const shortArrow = (a) => !a.end || Math.hypot(a.end.x - s0.x, a.end.y - s0.y) < 12;
    for (const a of list) a.hidden = shortArrow(a);
    const flat = (pts) => !pts[0] || !pts[8] || !pts[16] || distToSegment(pts[8], pts[0], pts[16]) < 6;
    const rings = scaling ? [] : RINGS.map((r) => ({ ...r, color: AXES[r.axis].color, pts: this.ringPoints(c, center, len * ARC_R, r, 0, 90, 16, dirs) })).filter((r) => !flat(r.pts));
    return { o, s0, len, scaling, local, R, center, dirs, list, rings };
  }
  // アーチの点（画面の座標）。t0〜t1 度（0 が a の矢印、90 が b の矢印）。dirs は 3 本の軸の向き
  ringPoints(c, center, r, ring, t0, t1, n, dirs) {
    const out = [];
    for (let k = 0; k <= n; k++) {
      const t = ((t0 + ((t1 - t0) * k) / n) * Math.PI) / 180;
      out.push(toScreen(c, add(center, add(scale(dirs[ring.a], r * Math.cos(t)), scale(dirs[ring.b], r * Math.sin(t))))));
    }
    return out;
  }
  ringAt(p) {
    const g = this.arrows(false);
    if (!g) return null;
    let best = null, bestD = 8;
    for (const ring of g.rings) {
      for (let k = 0; k + 1 < ring.pts.length; k++) {
        const a = ring.pts[k], b = ring.pts[k + 1];
        if (!a || !b) continue;
        const d = distToSegment(p, a, b);
        if (d < bestD) { bestD = d; best = { ring, t: ((k + 0.5) / (ring.pts.length - 1)) * 90 }; }
      }
    }
    return best ? { ...best, g } : null;
  }
  // 大きさを変えるときの中心の四角
  centerAt(p) {
    const g = this.arrows(true);
    return g && Math.max(Math.abs(p.x - g.s0.x), Math.abs(p.y - g.s0.y)) <= 9 ? g : null;
  }
  arrowAt(p, scaling = this.shift) {
    const g = this.arrows(scaling);
    if (!g) return null;
    let best = null, bestD = 9;
    for (const a of g.list) {
      if (a.hidden) continue;
      const d = distToSegment(p, g.s0, a.end);
      if (d < bestD) { bestD = d; best = a; }
    }
    return best ? { axis: best, g } : null;
  }

  // ---- 操作 ----
  down(e) {
    this.canvas.focus();
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* 指が離れたあとなど */ }
    const p = this.local(e);
    const playing = this.opts.isPlaying();
    if (e.button === 1 || (e.button === 2 && e.shiftKey)) { this.drag = { mode: 'pan', sx: p.x, sy: p.y, target: [...this.view.target] }; return; }
    if (e.button === 2 || (e.button === 0 && e.altKey)) { this.drag = { mode: 'orbit', fly: e.button === 2, sx: p.x, sy: p.y, yaw: this.view.yaw, pitch: this.view.pitch }; return; }
    if (e.button !== 0) return;
    const axisHit = this.axisLabelAt(p);
    if (axisHit) { this.setViewMode(axisHit); return; }
    const ids = this.selectedIds();
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    this.shift = e.shiftKey;
    const hitArrow = additive ? null : this.arrowAt(p, false);
    const snapshot = (o) => ({ id: o.id, p: pos(o), r: rot(o), s: scl(o) });
    const group = () => {
      if (playing) { const o = this.selectedObject(); return o ? [snapshot(o)] : []; }
      return this.objects().filter((o) => ids.includes(o.id)).map(snapshot);
    };
    // Shift + 矢印: その向きの大きさ ／ Shift + 中心: 全体の大きさ（形を保つ）
    if (e.shiftKey && !e.ctrlKey && !e.metaKey) {
      const gc = this.centerAt(p); // 矢印は中心から出ているので、中心の四角を先に見る
      if (gc) { this.drag = { mode: 'uscale', sx: p.x, sy: p.y, lead: gc.o.id, start: group(), moved: false }; return; }
      const sa = this.arrowAt(p, true);
      if (sa) {
        const { axis, g } = sa;
        const dx = axis.end.x - g.s0.x, dy = axis.end.y - g.s0.y, l = Math.max(1e-6, Math.hypot(dx, dy));
        this.drag = { mode: 'scale', axis, u: [dx / l, dy / l], px: Math.max(30, l), sx: p.x, sy: p.y, lead: g.o.id, start: group(), moved: false };
        return;
      }
    }
    const hitRing = additive ? null : !hitArrow && this.ringAt(p);
    if (hitRing) {
      const { ring, t, g } = hitRing;
      const c = this.cam();
      // 回す向きと画面の上での回る向きを合わせる（アーチの点を少し回して、画面でどちらに動くかを見る）
      const r = g.len * ARC_R, rad = (t * Math.PI) / 180;
      const v0 = add(scale(g.dirs[ring.a], r * Math.cos(rad)), scale(g.dirs[ring.b], r * Math.sin(rad)));
      const q0 = toScreen(c, add(g.center, v0)), q1 = toScreen(c, add(g.center, turnAbout(g, ring.axis, 5, v0)));
      const ang = (q) => Math.atan2(q.y - g.s0.y, q.x - g.s0.x);
      const sign = q0 && q1 && wrap180(((ang(q1) - ang(q0)) * 180) / Math.PI) < 0 ? -1 : 1;
      const a0 = Math.atan2(p.y - g.s0.y, p.x - g.s0.x);
      this.drag = { mode: 'rotate', ring, v0, sign, local: g.local, R: g.R, last: a0, total: 0, deg: 0, sx: p.x, sy: p.y, lead: g.o.id, start: group(), moved: false };
      return;
    }
    if (hitArrow) {
      const { axis, g } = hitArrow;
      const dx = axis.end.x - g.s0.x, dy = axis.end.y - g.s0.y;
      const px = Math.hypot(dx, dy) / g.len; // 1 の長さが何ピクセルか
      this.drag = { mode: 'axis', axis, local: g.local, u: [dx / Math.hypot(dx, dy), dy / Math.hypot(dx, dy)], px, sx: p.x, sy: p.y, lead: g.o.id, start: group(), moved: false };
      return;
    }
    if (playing) {
      // 再生中に選べるのはヒエラルキーから。選んでいるものは本体のドラッグでも動かせる
      const o = this.selectedObject();
      if (o && this.pick(p)?.id === o.id) this.startPlaneDrag(p, o, group());
      else this.drag = { mode: 'orbit', sx: p.x, sy: p.y, yaw: this.view.yaw, pitch: this.view.pitch };
      return;
    }
    const hit = this.pick(p);
    if (hit && additive) {
      if (ids.includes(hit.id)) this.opts.onSelectMany(ids.filter((id) => id !== hit.id));
      else this.opts.onSelectMany([...ids, hit.id], hit.id);
      return;
    }
    if (hit) {
      if (!ids.includes(hit.id)) this.opts.onSelectMany([hit.id], hit.id);
      const now = this.selectedIds();
      this.startPlaneDrag(p, hit, this.objects().filter((o) => now.includes(o.id)).map(snapshot), now.length > 1);
      return;
    }
    // 何もない所: 範囲選択（指では視点を回す。動かさずに離したら選ぶのをやめる）
    if (e.pointerType === 'touch') { this.drag = { mode: 'orbit', sx: p.x, sy: p.y, yaw: this.view.yaw, pitch: this.view.pitch, deselect: true }; return; }
    this.drag = { mode: 'box', sx: p.x, sy: p.y, ex: p.x, ey: p.y, base: additive ? ids : [], moved: false };
  }

  // 本体をつかんだ: つかんだ点の高さの、床と平行な面の上で動かす
  //   上・前・横から見ているときは、見ている向きの面（前なら xy 面）の上で動かす
  startPlaneDrag(p, o, start, narrow = false) {
    const r = ray(this.cam(), p.x, p.y);
    const h = this.pick(p) === o ? hitPoint(r, o) : pos(o);
    const normal = VIEW_MODES[this.view.mode].normal ?? [0, 1, 0];
    this.drag = { mode: 'plane', at: h, normal, grab: planeHitN(r, h, normal), lead: o.id, start, moved: false, sx: p.x, sy: p.y, narrow, hit: o.id };
  }

  move(e) {
    const d = this.drag;
    const p = this.local(e);
    if (!d) {
      if (this.shift !== e.shiftKey) { this.shift = e.shiftKey; this.dirty = true; }
      this.updateCursor(p);
      return;
    }
    if (Math.hypot(p.x - d.sx, p.y - d.sy) > 3) d.moved = true;
    if (d.mode === 'orbit') {
      d.x = p.x;
      d.y = p.y;
      if (!d.moved) return;
      if (this.view.mode !== 'persp') {
        // 正投影で回したら透視にする（いまの向きから回しはじめる）
        this.view.mode = 'persp';
        this.view.pitch = Math.max(-89, Math.min(89, this.view.pitch));
        Object.assign(d, { yaw: this.view.yaw, pitch: this.view.pitch, sx: p.x, sy: p.y });
        this.opts.onViewMode?.('persp');
      }
      // 飛びはじめたら、見ている所のまわりではなく、カメラのいる所で首を振る
      const eye = d.flying ? this.eye() : null;
      this.view.yaw = d.yaw + (p.x - d.sx) * 0.3;
      this.view.pitch = Math.max(-89, Math.min(89, d.pitch + (p.y - d.sy) * 0.3));
      if (eye) this.view.target = add(this.view.target, sub(eye, this.eye()));
      this.dirty = true;
    } else if (d.mode === 'pan') {
      const c = this.cam();
      const unit = pixelSize(c, this.view.dist);
      const right = turn(c.R, [1, 0, 0]), up = turn(c.R, [0, 1, 0]);
      this.view.target = add(d.target, add(scale(right, -(p.x - d.sx) * unit), scale(up, (p.y - d.sy) * unit)));
      this.dirty = true;
    } else if (d.mode === 'box') {
      d.ex = p.x;
      d.ey = p.y;
      if (d.moved) {
        const hits = this.inBox(Math.min(d.sx, d.ex), Math.min(d.sy, d.ey), Math.max(d.sx, d.ex), Math.max(d.sy, d.ey));
        const ids = [...new Set([...d.base, ...hits])];
        const key = ids.join(',');
        if (key !== d.key) { d.key = key; this.opts.onSelectMany(ids); }
      }
      this.dirty = true;
    } else if (d.mode === 'axis') {
      if (!d.moved) return;
      const along = ((p.x - d.sx) * d.u[0] + (p.y - d.sy) * d.u[1]) / d.px;
      const lead = d.start.find((q) => q.id === d.lead) ?? d.start[0];
      const i = 'xyz'.indexOf(d.axis.key);
      if (d.local) {
        // そのものの軸にそって、動かした長さを刻みにそろえる（まとめて選んでいるときは、それぞれ自分の軸の向きへ）
        const step = this.snapValue(along);
        this.apply(d, (q) => add(q.p, scale(turn(rotation(...q.r), AXES[i].dir), step)));
      } else {
        const delta = this.snapValue(lead.p[i] + along) - lead.p[i];
        this.apply(d, (q) => { const v = [...q.p]; v[i] += delta; return v; });
      }
    } else if (d.mode === 'rotate') {
      if (!d.moved) return;
      const g = this.arrows(false);
      if (!g) return;
      const a = Math.atan2(p.y - g.s0.y, p.x - g.s0.x);
      d.total += wrap180(((a - d.last) * 180) / Math.PI);
      d.last = a;
      const deg = this.snapAngle(d.sign * d.total);
      d.deg = deg;
      const ax = d.ring.axis;
      const near = (v, ref) => v + 360 * Math.round((ref - v) / 360); // 元の値の近くの表し方にする（-170 と 190 なら元に近い方）
      this.applyTf(d, (q) => {
        const [rx, ry, rz] = q.r;
        if (d.local) {
          // そのものの軸のまわり（Ry・Rx・Rz の順なので、z はいつも、x は rz = 0、y は rx = rz = 0 のとき 1 つの値を足せばよい）
          if (ax === 2) return { rot: rz + deg };
          if (ax === 0 && Math.abs(rz) < 1e-6) return { rx: rx + deg };
          if (ax === 1 && Math.abs(rz) < 1e-6 && Math.abs(rx) < 1e-6) return { ry: ry + deg };
          const e = eulerOf(mul3(rotation(rx, ry, rz), axisRotation(ax, deg)));
          return { rx: near(e[0], rx), ry: near(e[1], ry), rot: near(e[2], rz) };
        }
        // そのまま 1 つの値を足せばよいとき（y は Ry が外側なのでいつも。x は ry = 0、z は rx = ry = 0 のとき）
        if (ax === 1) return { ry: ry + deg };
        if (ax === 0 && Math.abs(ry) < 1e-6) return { rx: rx + deg };
        if (ax === 2 && Math.abs(ry) < 1e-6 && Math.abs(rx) < 1e-6) return { rot: rz + deg };
        const e = eulerOf(mul3(axisRotation(ax, deg), rotation(rx, ry, rz)));
        return { rx: near(e[0], rx), ry: near(e[1], ry), rot: near(e[2], rz) };
      });
    } else if (d.mode === 'scale') {
      if (!d.moved) return;
      const along = (p.x - d.sx) * d.u[0] + (p.y - d.sy) * d.u[1];
      const f = 1 + along / d.px; // 矢印の長さだけ引っ張ると 2 倍
      const i = 'xyz'.indexOf(d.axis.key);
      const key = ['sx', 'sy', 'sz'][i];
      this.applyTf(d, (q) => ({ [key]: this.snapScale(q.s[i] * f) }));
    } else if (d.mode === 'uscale') {
      if (!d.moved) return;
      // 右か上へ引っ張ると大きく、左か下で小さく。形を保つので、3 つとも同じ割合にする
      let f = Math.max(0.02, 1 + ((p.x - d.sx) - (p.y - d.sy)) / (ARROW_PX * 2));
      const lead = d.start.find((q) => q.id === d.lead) ?? d.start[0];
      const big = lead.s.reduce((m, v) => (Math.abs(v) > Math.abs(m) ? v : m), 1);
      const sn = this.opts.snap();
      if (sn && big) f = Math.max(sn.scale, Math.round((big * f) / sn.scale) * sn.scale) / big; // いちばん大きい値を刻みにそろえる
      this.applyTf(d, (q) => ({ sx: q.s[0] * f, sy: q.s[1] * f, sz: q.s[2] * f }));
      d.factor = f;
    } else if (d.mode === 'plane') {
      if (!d.moved) return;
      const h = planeHitN(ray(this.cam(), p.x, p.y), d.at, d.normal);
      if (!h || !d.grab) return;
      const lead = d.start.find((q) => q.id === d.lead) ?? d.start[0];
      // 面の向き（normal の軸）は動かさない。ほかの 2 つを刻みにそろえる
      const delta = [0, 1, 2].map((i) => (d.normal[i] ? 0 : this.snapValue(lead.p[i] + h[i] - d.grab[i]) - lead.p[i]));
      this.apply(d, (q) => add(q.p, delta));
    }
  }

  apply(d, f) {
    this.applyTf(d, (q) => { const v = f(q); return { x: v[0], y: v[1], z: v[2] }; });
  }
  // f(q) は Transform の変える値（{ x, ry, sx … }）。再生中は選んでいる 1 つだけ
  applyTf(d, f) {
    const r = (v) => Math.round(v * 1000) / 1000;
    const moves = d.start.map((q) => {
      const m = { id: q.id };
      for (const [k, v] of Object.entries(f(q))) m[k] = r(v);
      return m;
    });
    if (this.opts.isPlaying()) {
      const m = moves[0];
      if (m) this.opts.onEdit(m.id, Object.fromEntries(TF_KEYS.filter((k) => k in m).map((k) => [`tf.${k}`, m[k]])), false);
    } else this.opts.onMoveMany(moves, false);
  }
  // 大きさ: 刻みにそろえる（そろえるとき）。0 にはしない
  snapScale(v) {
    const sgn = v < 0 ? -1 : 1, a = Math.abs(v), s = this.opts.snap();
    return sgn * (s ? Math.max(s.scale, Math.round(Math.round(a / s.scale) * s.scale * 1000) / 1000) : Math.max(0.01, a));
  }

  // End キー: 選んでいるものを、真下にある面（ほかの形の上か、床 y = 0）まで落とす。動かしたら true
  dropToFloor() {
    if (this.opts.isPlaying()) return false;
    const ids = new Set(this.selectedIds());
    const all = this.objects();
    const byId = new Map(all.map((o) => [o.id, o]));
    // 選んでいるものと、その子孫（いっしょに動く）には当たらない
    const moving = (o) => { for (let x = o; x; x = x.parent ? byId.get(x.parent) : null) if (ids.has(x.id)) return true; return false; };
    const others = all.filter((o) => o.mesh && !moving(o));
    const moves = [];
    for (const o of all.filter((x) => ids.has(x.id))) {
      // 親も選んでいれば、親といっしょに動くので飛ばす
      if (o.parent && moving(byId.get(o.parent) ?? null)) continue;
      const p = pos(o);
      const bottom = o.mesh ? Math.min(...corners(o.mesh.kind, p, rotation(...rot(o)), scl(o)).map((q) => q[1])) : p[1];
      const r = { o: [p[0], bottom + 1e-4, p[2]], d: [0, -1, 0] };
      let t = bottom >= -1e-6 ? bottom + 1e-4 : Infinity; // 床
      for (const x of others) {
        const h = x.mesh.kind === 2 ? hitPlane(r, x) : hitMesh(r, x.mesh.kind, pos(x), rotation(...rot(x)), scl(x));
        if (h >= 0 && h < t) t = h;
      }
      if (!Number.isFinite(t)) continue;
      const dy = -(t - 1e-4);
      if (Math.abs(dy) < 1e-4) continue;
      moves.push({ id: o.id, x: p[0], y: Math.round((p[1] + dy) * 1000) / 1000, z: p[2] });
    }
    if (!moves.length) return false;
    this.opts.onMoveMany(moves, false);
    this.opts.onMoveMany([], true);
    return true;
  }

  up(e) {
    const d = this.drag;
    this.drag = null;
    this.keys.clear();
    if (!d) return;
    if (d.mode === 'orbit' && d.deselect && !d.moved) this.opts.onSelectMany([]);
    if (d.mode === 'box') {
      if (!d.moved && !d.base.length) this.opts.onSelectMany([]); // 何もない所をクリック: 選ぶのをやめる
      this.dirty = true;
    }
    if (['axis', 'plane', 'rotate', 'scale', 'uscale'].includes(d.mode)) {
      if (this.opts.isPlaying()) { if (d.moved) this.opts.onEdit(d.lead, {}, true); }
      else if (d.moved) this.opts.onMoveMany([], true);
      else if (d.narrow) this.opts.onSelectMany([d.hit], d.hit); // まとめて選んでいる中の 1 つをクリック: それだけにする
    }
    this.updateCursor(this.local(e));
  }

  wheel(e) {
    e.preventDefault();
    if (this.drag?.fly) { if (e.deltaY) this.opts.onFlySpeed?.(e.deltaY < 0 ? 1 : -1); return; } // 右ボタンを押しながらホイール: 飛ぶ速さ
    this.zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
  }

  inBox(x0, y0, x1, y1) {
    const c = this.cam();
    const out = [];
    for (const o of this.objects()) {
      if (this.opts.isLocked?.(o.id)) continue;
      const pts = (o.mesh ? corners(o.mesh.kind, pos(o), rotation(...rot(o)), scl(o)) : [pos(o)]).map((q) => toScreen(c, q)).filter(Boolean);
      if (!pts.length) continue;
      const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
      if (Math.max(...xs) >= x0 && Math.min(...xs) <= x1 && Math.max(...ys) >= y0 && Math.min(...ys) <= y1) out.push(o.id);
    }
    return out;
  }

  updateCursor(p) {
    let c = 'default';
    if (this.arrowAt(p) || (this.shift && this.centerAt(p))) c = this.shift ? 'nwse-resize' : 'pointer';
    else if (!this.shift && this.ringAt(p)) c = 'grab';
    else {
      const sel = this.selectedObject();
      if (sel && !this.opts.isPlaying() && this.selectedIds().includes(this.pick(p)?.id)) c = 'move';
      else if (sel && this.opts.isPlaying() && this.pick(p)?.id === sel.id) c = 'move';
    }
    if (this.canvas.style.cursor !== c) this.canvas.style.cursor = c;
  }

  // ---- かく ----
  draw() {
    this.dirty = false;
    const cam = this.cam();
    const playing = this.opts.isPlaying();
    const objs = this.objects();
    let frame;
    if (playing) {
      const f = this.opts.getFrame();
      const g = f ? frame3d(f.cmds, this.w, this.h) : null;
      frame = { bg: g?.bg ?? 0x1b1e24, cam, lights: g?.lights ?? [], meshes: g?.meshes ?? [], linesOnTop: g?.linesOnTop }; // Debug.DrawLine の線も見せる
    } else {
      frame = {
        bg: this.opts.getBackground(), cam,
        lights: objs.filter((o) => o.active && o.light).map((o) => ({ rot: rot(o), color: o.light.color, intensity: o.light.intensity })),
        meshes: objs.filter((o) => o.mesh).map((o) => ({ kind: o.mesh.kind, pos: pos(o), rot: rot(o), scale: scl(o), color: o.mesh.color, alpha: o.active ? 1 : 0.3 })),
      };
    }
    const flags = this.flags();
    frame.shading = this.opts.shading?.() ?? 'lit';
    if (flags.grid) frame.lines = grid(this.view);
    this.gl.draw(frame);

    const c = this.ctx;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    if (!this.gl.ok) {
      c.fillStyle = '#9ca3af';
      c.font = '13px system-ui, sans-serif';
      c.fillText('このブラウザでは WebGL が使えないので、3D のシーンをかけません', 12, 24);
    }
    if (!playing && flags.icons) for (const o of objs) if (!o.mesh || o.ps) this.icon(cam, o);
    if (!playing && this.opts.gizmos?.()) for (const o of objs) if (o.col) this.collider(cam, o);
    const sel = this.selectedObject();
    const ids = this.selectedIds();
    const others = playing ? [] : objs.filter((o) => ids.includes(o.id) && o !== sel);
    for (const o of others) this.outline(cam, o);
    if (sel) {
      if (playing && !sel.mesh) this.icon(cam, sel);
      this.outline(cam, sel);
      this.drawArrows();
    }
    const d = this.drag;
    if (d?.mode === 'box' && d.moved) {
      const x = Math.min(d.sx, d.ex), y = Math.min(d.sy, d.ey), bw = Math.abs(d.ex - d.sx), bh = Math.abs(d.ey - d.sy);
      c.fillStyle = '#ff9f4322';
      c.fillRect(x, y, bw, bh);
      c.strokeStyle = '#ff9f43';
      c.lineWidth = 1;
      c.strokeRect(x + 0.5, y + 0.5, bw, bh);
    }
    if (flags.axes) this.axisIndicator(cam);
    this.viewLabel();
  }

  // 左上の、いまの見る向きと見え方（透視・ふつうなら出さない）
  viewLabel() {
    const parts = [];
    if (this.view.mode !== 'persp') parts.push(`${VIEW_MODES[this.view.mode].name}（正投影）`);
    const sh = this.opts.shading?.();
    if (sh === 'unlit') parts.push('光なし');
    if (sh === 'wire') parts.push('ワイヤーフレーム');
    if (!parts.length) return;
    const c = this.ctx;
    c.font = '12px system-ui, sans-serif';
    c.fillStyle = '#e5e7ebcc';
    c.fillText(parts.join(' ・ '), 10, 18);
  }

  // カメラ・光・空のオブジェクトの印
  icon(cam, o) {
    const c = this.ctx;
    const s = toScreen(cam, pos(o));
    if (!s) return;
    c.save();
    c.globalAlpha = o.active ? 1 : 0.45;
    c.lineWidth = 1.5;
    if (o.cam) {
      // カメラ: 見ている向きの四角すい
      const R = rotation(...rot(o));
      const k = Math.min(1.2, 40 * pixelSize(cam, s.depth));
      const tip = pos(o);
      if (o.cam.ortho) {
        // 正投影: 実際に映る広さの四角を、カメラの前のほうへのばした箱
        const hw = Math.max(0.01, o.cam.owidth ?? 16) / 2, hh = hw / (this.opts.aspect?.() ?? 4 / 3), len = Math.max(k, hw / 4);
        const rect = (z) => [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => toScreen(cam, add(tip, turn(R, [x, y, z]))));
        const n = rect(0), f = rect(len);
        c.strokeStyle = '#e5e7eb';
        c.beginPath();
        if ([...n, ...f].every(Boolean)) {
          for (const r of [n, f]) { r.forEach((q, i) => (i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y))); c.closePath(); }
          n.forEach((q, i) => { c.moveTo(q.x, q.y); c.lineTo(f[i].x, f[i].y); });
        }
        c.stroke();
        c.restore();
        return;
      }
      const a = Math.tan(((o.cam.fov || 60) * Math.PI) / 360) * k;
      const far = [[-a * 4 / 3, -a], [a * 4 / 3, -a], [a * 4 / 3, a], [-a * 4 / 3, a]].map(([x, y]) => toScreen(cam, add(tip, turn(R, [x, y, k]))));
      c.strokeStyle = '#e5e7eb';
      c.beginPath();
      if (far.every(Boolean)) {
        for (const q of far) { c.moveTo(s.x, s.y); c.lineTo(q.x, q.y); }
        far.forEach((q, i) => (i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y)));
        c.closePath();
      }
      c.stroke();
    } else if (o.light) {
      // 光: 太陽の印と、光の向きの線
      c.strokeStyle = '#fde047';
      c.beginPath();
      c.arc(s.x, s.y, 6, 0, Math.PI * 2);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        c.moveTo(s.x + Math.cos(a) * 9, s.y + Math.sin(a) * 9);
        c.lineTo(s.x + Math.cos(a) * 12, s.y + Math.sin(a) * 12);
      }
      c.stroke();
      const dir = turn(rotation(...rot(o)), [0, 0, 1]);
      const e = toScreen(cam, add(pos(o), scale(dir, Math.min(2, 70 * pixelSize(cam, s.depth)))));
      if (e) {
        c.setLineDash([4, 3]);
        c.beginPath();
        c.moveTo(s.x, s.y);
        c.lineTo(e.x, e.y);
        c.stroke();
      }
    } else if (o.ps) {
      // PlayerStart: 旗と、プレイヤーの向く方の矢印
      c.strokeStyle = c.fillStyle = '#4ade80';
      const dir = turn(rotation(...rot(o)), [0, 0, 1]);
      const e = toScreen(cam, add(pos(o), scale(dir, 1)));
      if (e && Math.hypot(e.x - s.x, e.y - s.y) > 4) {
        const a = Math.atan2(e.y - s.y, e.x - s.x);
        c.beginPath();
        c.moveTo(s.x, s.y); c.lineTo(e.x, e.y);
        for (const d of [2.6, -2.6]) { c.moveTo(e.x, e.y); c.lineTo(e.x + Math.cos(a + d) * 7, e.y + Math.sin(a + d) * 7); }
        c.stroke();
      }
      c.beginPath(); c.moveTo(s.x, s.y); c.lineTo(s.x, s.y - 20); c.stroke();
      c.beginPath(); c.moveTo(s.x, s.y - 20); c.lineTo(s.x + 13, s.y - 15); c.lineTo(s.x, s.y - 9); c.closePath(); c.fill();
      c.beginPath(); c.arc(s.x, s.y, 3, 0, Math.PI * 2); c.fill();
    } else {
      c.strokeStyle = '#9ca3af';
      c.beginPath();
      c.moveTo(s.x - 7, s.y); c.lineTo(s.x + 7, s.y); c.moveTo(s.x, s.y - 7); c.lineTo(s.x, s.y + 7);
      c.stroke();
    }
    c.restore();
  }

  // 当たり判定（緑）。エンジンと同じく回転は効かず、大きさは Size × Scale（README）
  collider(cam, o) {
    const c = this.ctx;
    const p = pos(o), k = scl(o);
    const h = [o.col.w * k[0], o.col.h * k[1], (o.col.d ?? 1) * k[2]].map((v) => Math.abs(v) / 2);
    c.strokeStyle = o.col.trigger ? '#4ade80aa' : '#4ade80';
    c.setLineDash(o.col.trigger ? [4, 3] : []);
    c.lineWidth = 1;
    c.beginPath();
    const seg = (a, b) => {
      const sa = toScreen(cam, a), sb = toScreen(cam, b);
      if (sa && sb) { c.moveTo(sa.x, sa.y); c.lineTo(sb.x, sb.y); }
    };
    if (o.col.kind === 1) {
      // 球: 3 つの輪
      const r = h[0], n = 32;
      for (const [i, j] of [[0, 1], [0, 2], [1, 2]]) {
        for (let t = 0; t < n; t++) {
          const q = (a) => { const v = [...p]; v[i] += r * Math.cos(a); v[j] += r * Math.sin(a); return v; };
          seg(q((t / n) * Math.PI * 2), q(((t + 1) / n) * Math.PI * 2));
        }
      }
    } else {
      const pts = [];
      for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) pts.push([p[0] + x * h[0], p[1] + y * h[1], p[2] + z * h[2]]);
      for (const [a, b] of BOX_EDGES) seg(pts[a], pts[b]);
    }
    c.stroke();
    c.setLineDash([]);
  }

  // 選んだものの枠（形の外側の箱）
  outline(cam, o) {
    const c = this.ctx;
    c.strokeStyle = '#ff9f43';
    c.lineWidth = 1.5;
    if (!o.mesh) {
      const s = toScreen(cam, pos(o));
      if (s) { c.beginPath(); c.arc(s.x, s.y, 10, 0, Math.PI * 2); c.stroke(); }
      return;
    }
    const pts = corners(o.mesh.kind, pos(o), rotation(...rot(o)), scl(o)).map((q) => toScreen(cam, q));
    c.beginPath();
    for (const [a, b] of BOX_EDGES) {
      if (!pts[a] || !pts[b]) continue;
      c.moveTo(pts[a].x, pts[a].y);
      c.lineTo(pts[b].x, pts[b].y);
    }
    c.stroke();
  }

  drawArrows() {
    const d = this.drag;
    const scaling = d ? d.mode === 'scale' || d.mode === 'uscale' : this.shift;
    const g = this.arrows(scaling);
    if (!g) return;
    const c = this.ctx;
    const active = d?.mode === 'axis' || d?.mode === 'scale' ? d.axis.key : d?.mode === 'rotate' ? 'ring' : d?.mode === 'uscale' ? 'center' : null;
    // 回すアーチ（分度器）
    for (const ring of g.rings) {
      const on = d?.mode === 'rotate' && d.ring.key === ring.key;
      if (active && !on) continue;
      c.strokeStyle = on ? ring.color : ring.color + 'cc';
      c.lineWidth = on ? 3.5 : 2.5;
      c.beginPath();
      ring.pts.forEach((q, k) => { if (q) (k ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y)); });
      c.stroke();
    }
    if (d?.mode === 'rotate') this.drawProtractor(g, d);
    for (const a of g.list) {
      if (a.hidden) continue;
      const dx = a.end.x - g.s0.x, dy = a.end.y - g.s0.y, l = Math.hypot(dx, dy);
      if (l < 4) continue;
      const ux = dx / l, uy = dy / l;
      const dim = active && active !== a.key;
      if (dim && d?.mode === 'rotate') continue;
      c.strokeStyle = c.fillStyle = dim ? a.color + '55' : a.color;
      c.lineWidth = active === a.key ? 4 : 3;
      c.beginPath();
      c.moveTo(g.s0.x, g.s0.y);
      c.lineTo(a.end.x - ux * 8, a.end.y - uy * 8);
      c.stroke();
      c.beginPath();
      if (scaling) c.rect(a.end.x - 6, a.end.y - 6, 12, 12); // 大きさの矢印は四角
      else {
        c.moveTo(a.end.x, a.end.y);
        c.lineTo(a.end.x - ux * 12 - uy * 6, a.end.y - uy * 12 + ux * 6);
        c.lineTo(a.end.x - ux * 12 + uy * 6, a.end.y - uy * 12 - ux * 6);
        c.closePath();
      }
      c.fill();
    }
    c.fillStyle = '#fff';
    c.beginPath();
    if (scaling) {
      c.rect(g.s0.x - 7, g.s0.y - 7, 14, 14);
      c.fill();
      c.strokeStyle = '#111827';
      c.lineWidth = 1;
      c.stroke();
    } else {
      c.arc(g.s0.x, g.s0.y, 3, 0, Math.PI * 2);
      c.fill();
    }
    if (d?.moved && (d.mode === 'scale' || d.mode === 'uscale')) {
      const o = g.o;
      const text = d.mode === 'uscale' ? `× ${(d.factor ?? 1).toFixed(2)}` : `${d.axis.key.toUpperCase()} ${o.tf['s' + d.axis.key] ?? ''}`;
      this.label(text, g.s0.x + 14, g.s0.y - 14);
    }
  }

  // 回している間の分度器: 回る面の円と 15 度ごとの目盛り、回した分の扇
  drawProtractor(g, d) {
    const c = this.ctx, cam = this.cam();
    const axis = AXES[d.ring.axis];
    const pt = (v) => toScreen(cam, add(g.center, v));
    const r = g.len * ARC_R;
    const u = scale(d.v0, r / Math.max(1e-6, length(d.v0)));
    c.strokeStyle = axis.color + '99';
    c.lineWidth = 1;
    c.beginPath();
    for (let k = 0; k <= 72; k++) {
      const q = pt(turnAbout(d, d.ring.axis, k * 5, u));
      if (q) (k ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y));
    }
    c.stroke();
    c.beginPath();
    for (let k = 0; k < 24; k++) {
      const v = turnAbout(d, d.ring.axis, k * 15, u);
      const q0 = pt(scale(v, k % 6 ? 0.9 : 0.8)), q1 = pt(v);
      if (q0 && q1) { c.moveTo(q0.x, q0.y); c.lineTo(q1.x, q1.y); }
    }
    c.stroke();
    // 回した分の扇
    const n = Math.max(2, Math.ceil(Math.abs(d.deg) / 5));
    c.fillStyle = axis.color + '44';
    c.beginPath();
    c.moveTo(g.s0.x, g.s0.y);
    for (let k = 0; k <= n; k++) {
      const q = pt(turnAbout(d, d.ring.axis, (d.deg * k) / n, u));
      if (q) c.lineTo(q.x, q.y);
    }
    c.closePath();
    c.fill();
    const tip = pt(turnAbout(d, d.ring.axis, d.deg, scale(u, 1.25)));
    if (tip) this.label(`${axis.key.toUpperCase()} ${d.deg > 0 ? '+' : ''}${Math.round(d.deg * 10) / 10}°`, tip.x, tip.y);
  }

  // 値の札（ドラッグ中に出す）
  label(text, x, y) {
    const c = this.ctx;
    c.font = '12px system-ui, sans-serif';
    const w = c.measureText(text).width + 10;
    c.fillStyle = '#111827dd';
    c.fillRect(x - w / 2, y - 10, w, 20);
    c.fillStyle = '#fff';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, x, y);
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
  }

  // 右上の、いまの向きの印（x 赤・y 緑・z 青）
  axisList(cam = this.cam()) {
    return AXES.map((a) => {
      const v = [dot(a.dir, turn(cam.R, [1, 0, 0])), dot(a.dir, turn(cam.R, [0, 1, 0])), dot(a.dir, turn(cam.R, [0, 0, 1]))];
      return { ...a, v, lx: this.w - 34 + v[0] * 30, ly: 34 - v[1] * 30 };
    }).sort((p, q) => q.v[2] - p.v[2]);
  }
  // 右上の軸の印の文字をクリック: X → 横、Y → 上、Z → 前から見る（同じ向きをもう一度で透視にもどる）
  axisLabelAt(p) {
    if (!this.flags().axes) return null;
    const hit = this.axisList().filter((a) => Math.hypot(p.x - a.lx, p.y - a.ly) <= 9 && Math.hypot(a.v[0], a.v[1]) > 0.3)[0];
    if (!hit) return null;
    const mode = { x: 'side', y: 'top', z: 'front' }[hit.key];
    return mode === this.view.mode ? 'persp' : mode;
  }
  axisIndicator(cam) {
    const c = this.ctx, cx = this.w - 34, cy = 34;
    const list = this.axisList(cam);
    c.font = 'bold 11px system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const a of list) {
      const ex = cx + a.v[0] * 22, ey = cy - a.v[1] * 22;
      c.strokeStyle = c.fillStyle = a.v[2] > 0.3 ? a.color + '88' : a.color;
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(cx, cy);
      c.lineTo(ex, ey);
      c.stroke();
      c.fillText(a.key.toUpperCase(), cx + a.v[0] * 30, cy - a.v[1] * 30);
    }
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
  }
}

function distToSegment(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / Math.max(1e-6, dx * dx + dy * dy)));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}
// 光線と、点 at を通り normal に垂直な面が交わる点
function planeHitN(r, at, normal) {
  const dn = dot(r.d, normal);
  if (Math.abs(dn) < 1e-6) return null;
  const t = dot(sub(at, r.o), normal) / dn;
  return t > 0 ? add(r.o, scale(r.d, t)) : null;
}
function hitPoint(r, o) {
  const t = o.mesh ? hitMesh(r, o.mesh.kind, pos(o), rotation(...rot(o)), scl(o)) : Infinity;
  return Number.isFinite(t) ? add(r.o, scale(r.d, t)) : pos(o);
}

// 床（y = 0）の方眼。見ている所のまわりだけ。10 ごとに少し濃く、x 軸は赤・z 軸は青
//   前から見ているときは xy 面（z = 0）、横からは zy 面（x = 0）にかく。軸の線はその軸の色
function grid(view) {
  const step = view.dist > 60 ? 10 : 1;
  const n = 40;
  // 面の 2 つの軸（u・w）。それぞれ 0 の線は、もう片方の軸の色にする（床なら x = 0 の線は z 軸なので青）
  const [u, w] = view.mode === 'front' ? [0, 1] : view.mode === 'side' ? [2, 1] : [0, 2];
  const AXIS_COL = [[0.94, 0.27, 0.27, 0.7], [0.13, 0.77, 0.37, 0.7], [0.23, 0.51, 0.96, 0.7]];
  const cu = Math.round(view.target[u] / step) * step, cw = Math.round(view.target[w] / step) * step;
  const out = [];
  const pt = (a, b) => { const v = [0, 0, 0]; v[u] = a; v[w] = b; return v; };
  const line = (a, b, col) => out.push(...a, ...col, ...b, ...col);
  const major = (v) => Math.round(v / step) % 10 === 0;
  for (let i = -n; i <= n; i++) {
    const a = cu + i * step, b = cw + i * step;
    line(pt(a, cw - n * step), pt(a, cw + n * step), a === 0 ? AXIS_COL[w] : [1, 1, 1, major(a) ? 0.16 : 0.07]);
    line(pt(cu - n * step, b), pt(cu + n * step, b), b === 0 ? AXIS_COL[u] : [1, 1, 1, major(b) ? 0.16 : 0.07]);
  }
  return new Float32Array(out);
}

