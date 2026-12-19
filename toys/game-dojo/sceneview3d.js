// 3D のシーンビュー: 3D のプロジェクトで使う（2D の画面に重ねる Shape・Label は、ツールバーの「2D」で sceneview.js に切りかえて編集する）。
//   右ドラッグ（または Alt + 左ドラッグ・指 1 本）: 視点を回す ／ 中ドラッグ（または Shift + 右ドラッグ）: 平行移動 ／ ホイール: 近づく・離れる
//   左クリック: 選ぶ（Shift / Ctrl で足す・外す） ／ 何もない所を左ドラッグ: 範囲選択
//   選んだもの: 赤・緑・青の矢印をドラッグでその向き（x・y・z）に動かす。本体をドラッグで床と平行に動かす
// 再生中は、最新のゲーム画面の命令から形を取り出して、エディタのカメラで見る（選べるのはヒエラルキーから）。
import { Renderer3D, camera, toScreen, ray, rotation, turn, add, sub, scale, dot, length, hitMesh, corners, BOX_EDGES } from './render3d.js';
import { frame3d } from './runtime.js';

const AXES = [
  { key: 'x', dir: [1, 0, 0], color: '#ef4444' },
  { key: 'y', dir: [0, 1, 0], color: '#22c55e' },
  { key: 'z', dir: [0, 0, 1], color: '#3b82f6' },
];
const ARROW_PX = 72; // 矢印の長さ（画面のピクセル）

const pos = (o) => [o.tf.x, o.tf.y, o.tf.z ?? 0];
const rot = (o) => [o.tf.rx ?? 0, o.tf.ry ?? 0, o.tf.rot ?? 0];
const scl = (o) => [o.tf.sx, o.tf.sy, o.tf.sz ?? 1];

export class SceneView3D {
  // opts は SceneView と同じ（onMoveMany の要素は { id, x, y, z }。onDropPrefab(name, x, y, z)）
  constructor(root, opts) {
    this.root = root;
    this.opts = opts;
    this.glCanvas = root.querySelector('canvas.gl');
    this.canvas = root.querySelector('canvas.overlay');
    this.ctx = this.canvas.getContext('2d');
    this.gl = new Renderer3D(this.glCanvas);
    this.view = { target: [0, 0.5, 0], yaw: -30, pitch: 25, dist: 12 };
    this.drag = null;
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
    c.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/x-prefab')) e.preventDefault(); });
    c.addEventListener('drop', (e) => {
      const name = e.dataTransfer.getData('text/x-prefab');
      if (!name) return;
      e.preventDefault();
      const p = this.groundAt(this.local(e));
      opts.onDropPrefab(name, p[0], p[1], p[2]);
    });
    const loop = () => {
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
    const R = rotation(this.view.pitch, this.view.yaw, 0);
    const p = sub(this.view.target, scale(turn(R, [0, 0, 1]), this.view.dist));
    return camera({ pos: p, rot: [this.view.pitch, this.view.yaw, 0], fov: 50, near: Math.max(0.01, this.view.dist / 1000), far: this.view.dist * 100 + 1000 }, this.w, this.h);
  }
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
  snapValue(v) { return this.opts.snap() ? Math.round(v * 2) / 2 : Math.round(v * 1000) / 1000; }
  // 画面の点の下にある床（y = 0）の点。床が見えない向きなら、見ている中心と同じ距離の点
  groundAt(p) {
    const r = ray(this.cam(), p.x, p.y);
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
  arrows() {
    const o = this.selectedObject();
    if (!o || (this.selectedIds().length > 1 && this.opts.isPlaying())) return null;
    const c = this.cam();
    const center = pos(o);
    const s0 = toScreen(c, center);
    if (!s0) return null;
    const unit = (2 * s0.depth * Math.tan((c.fov * Math.PI) / 360)) / this.h; // 1 ピクセルあたりの長さ
    const len = ARROW_PX * unit;
    return { o, s0, len, list: AXES.map((a) => ({ ...a, end: toScreen(c, add(center, scale(a.dir, len))) })) };
  }
  arrowAt(p) {
    const g = this.arrows();
    if (!g) return null;
    let best = null, bestD = 9;
    for (const a of g.list) {
      if (!a.end) continue;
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
    if (e.button === 2 || (e.button === 0 && e.altKey)) { this.drag = { mode: 'orbit', sx: p.x, sy: p.y, yaw: this.view.yaw, pitch: this.view.pitch }; return; }
    if (e.button !== 0) return;
    const ids = this.selectedIds();
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    const hitArrow = additive ? null : this.arrowAt(p);
    const group = () => {
      if (playing) { const o = this.selectedObject(); return o ? [{ id: o.id, p: pos(o) }] : []; }
      return this.objects().filter((o) => ids.includes(o.id)).map((o) => ({ id: o.id, p: pos(o) }));
    };
    if (hitArrow) {
      const { axis, g } = hitArrow;
      const dx = axis.end.x - g.s0.x, dy = axis.end.y - g.s0.y;
      const px = Math.hypot(dx, dy) / g.len; // 1 の長さが何ピクセルか
      this.drag = { mode: 'axis', axis, u: [dx / Math.hypot(dx, dy), dy / Math.hypot(dx, dy)], px, sx: p.x, sy: p.y, lead: g.o.id, start: group(), moved: false };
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
      this.startPlaneDrag(p, hit, this.objects().filter((o) => now.includes(o.id)).map((o) => ({ id: o.id, p: pos(o) })), now.length > 1);
      return;
    }
    // 何もない所: 範囲選択（指では視点を回す。動かさずに離したら選ぶのをやめる）
    if (e.pointerType === 'touch') { this.drag = { mode: 'orbit', sx: p.x, sy: p.y, yaw: this.view.yaw, pitch: this.view.pitch, deselect: true }; return; }
    this.drag = { mode: 'box', sx: p.x, sy: p.y, ex: p.x, ey: p.y, base: additive ? ids : [], moved: false };
  }

  // 本体をつかんだ: つかんだ点の高さの、床と平行な面の上で動かす
  startPlaneDrag(p, o, start, narrow = false) {
    const r = ray(this.cam(), p.x, p.y);
    const h = this.pick(p) === o ? hitPoint(r, o) : pos(o);
    this.drag = { mode: 'plane', y: h[1], grab: planeHit(r, h[1]), lead: o.id, start, moved: false, sx: p.x, sy: p.y, narrow, hit: o.id };
  }

  move(e) {
    const d = this.drag;
    const p = this.local(e);
    if (!d) { this.updateCursor(p); return; }
    if (Math.hypot(p.x - d.sx, p.y - d.sy) > 3) d.moved = true;
    if (d.mode === 'orbit') {
      this.view.yaw = d.yaw + (p.x - d.sx) * 0.3;
      this.view.pitch = Math.max(-89, Math.min(89, d.pitch + (p.y - d.sy) * 0.3));
      this.dirty = true;
    } else if (d.mode === 'pan') {
      const c = this.cam();
      const unit = (2 * this.view.dist * Math.tan((c.fov * Math.PI) / 360)) / this.h;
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
      const delta = this.snapValue(lead.p[i] + along) - lead.p[i];
      this.apply(d, (q) => { const v = [...q.p]; v[i] += delta; return v; });
    } else if (d.mode === 'plane') {
      if (!d.moved) return;
      const h = planeHit(ray(this.cam(), p.x, p.y), d.y);
      if (!h || !d.grab) return;
      const lead = d.start.find((q) => q.id === d.lead) ?? d.start[0];
      const dx = this.snapValue(lead.p[0] + h[0] - d.grab[0]) - lead.p[0], dz = this.snapValue(lead.p[2] + h[2] - d.grab[2]) - lead.p[2];
      this.apply(d, (q) => [q.p[0] + dx, q.p[1], q.p[2] + dz]);
    }
  }

  apply(d, f) {
    const r = (v) => Math.round(v * 1000) / 1000;
    const moves = d.start.map((q) => { const v = f(q); return { id: q.id, x: r(v[0]), y: r(v[1]), z: r(v[2]) }; });
    if (this.opts.isPlaying()) {
      const m = moves[0];
      if (m) this.opts.onEdit(m.id, { 'tf.x': m.x, 'tf.y': m.y, 'tf.z': m.z }, false);
    } else this.opts.onMoveMany(moves, false);
  }

  up(e) {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.mode === 'orbit' && d.deselect && !d.moved) this.opts.onSelectMany([]);
    if (d.mode === 'box') {
      if (!d.moved && !d.base.length) this.opts.onSelectMany([]); // 何もない所をクリック: 選ぶのをやめる
      this.dirty = true;
    }
    if (d.mode === 'axis' || d.mode === 'plane') {
      if (this.opts.isPlaying()) { if (d.moved) this.opts.onEdit(d.lead, {}, true); }
      else if (d.moved) this.opts.onMoveMany([], true);
      else if (d.narrow) this.opts.onSelectMany([d.hit], d.hit); // まとめて選んでいる中の 1 つをクリック: それだけにする
    }
    this.updateCursor(this.local(e));
  }

  wheel(e) {
    e.preventDefault();
    this.zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
  }

  inBox(x0, y0, x1, y1) {
    const c = this.cam();
    const out = [];
    for (const o of this.objects()) {
      const pts = (o.mesh ? corners(o.mesh.kind, pos(o), rotation(...rot(o)), scl(o)) : [pos(o)]).map((q) => toScreen(c, q)).filter(Boolean);
      if (!pts.length) continue;
      const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
      if (Math.max(...xs) >= x0 && Math.min(...xs) <= x1 && Math.max(...ys) >= y0 && Math.min(...ys) <= y1) out.push(o.id);
    }
    return out;
  }

  updateCursor(p) {
    let c = 'default';
    if (this.arrowAt(p)) c = 'pointer';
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
      frame = { bg: g?.bg ?? 0x1b1e24, cam, lights: g?.lights ?? [], meshes: g?.meshes ?? [] };
    } else {
      frame = {
        bg: this.opts.getBackground(), cam,
        lights: objs.filter((o) => o.active && o.light).map((o) => ({ rot: rot(o), color: o.light.color, intensity: o.light.intensity })),
        meshes: objs.filter((o) => o.mesh).map((o) => ({ kind: o.mesh.kind, pos: pos(o), rot: rot(o), scale: scl(o), color: o.mesh.color, alpha: o.active ? 1 : 0.3 })),
      };
    }
    frame.lines = grid(this.view);
    this.gl.draw(frame);

    const c = this.ctx;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    if (!this.gl.ok) {
      c.fillStyle = '#9ca3af';
      c.font = '13px system-ui, sans-serif';
      c.fillText('このブラウザでは WebGL が使えないので、3D のシーンをかけません', 12, 24);
    }
    if (!playing) for (const o of objs) if (!o.mesh) this.icon(cam, o);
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
    this.axisIndicator(cam);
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
      const k = Math.min(1.2, s.depth * 0.08);
      const tip = pos(o);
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
      const e = toScreen(cam, add(pos(o), scale(dir, Math.min(2, s.depth * 0.15))));
      if (e) {
        c.setLineDash([4, 3]);
        c.beginPath();
        c.moveTo(s.x, s.y);
        c.lineTo(e.x, e.y);
        c.stroke();
      }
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
    const g = this.arrows();
    if (!g) return;
    const c = this.ctx;
    const active = this.drag?.mode === 'axis' ? this.drag.axis.key : null;
    for (const a of g.list) {
      if (!a.end) continue;
      const dx = a.end.x - g.s0.x, dy = a.end.y - g.s0.y, l = Math.hypot(dx, dy);
      if (l < 4) continue;
      const ux = dx / l, uy = dy / l;
      c.strokeStyle = c.fillStyle = active && active !== a.key ? a.color + '55' : a.color;
      c.lineWidth = active === a.key ? 4 : 3;
      c.beginPath();
      c.moveTo(g.s0.x, g.s0.y);
      c.lineTo(a.end.x - ux * 8, a.end.y - uy * 8);
      c.stroke();
      c.beginPath();
      c.moveTo(a.end.x, a.end.y);
      c.lineTo(a.end.x - ux * 12 - uy * 6, a.end.y - uy * 12 + ux * 6);
      c.lineTo(a.end.x - ux * 12 + uy * 6, a.end.y - uy * 12 - ux * 6);
      c.closePath();
      c.fill();
    }
    c.fillStyle = '#fff';
    c.beginPath();
    c.arc(g.s0.x, g.s0.y, 3, 0, Math.PI * 2);
    c.fill();
  }

  // 右上の、いまの向きの印（x 赤・y 緑・z 青）
  axisIndicator(cam) {
    const c = this.ctx, cx = this.w - 34, cy = 34;
    const list = AXES.map((a) => {
      const v = [dot(a.dir, turn(cam.R, [1, 0, 0])), dot(a.dir, turn(cam.R, [0, 1, 0])), dot(a.dir, turn(cam.R, [0, 0, 1]))];
      return { ...a, v };
    }).sort((p, q) => q.v[2] - p.v[2]);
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
// 光線と、高さ y の床と平行な面が交わる点
function planeHit(r, y) {
  if (Math.abs(r.d[1]) < 1e-6) return null;
  const t = (y - r.o[1]) / r.d[1];
  return t > 0 ? add(r.o, scale(r.d, t)) : null;
}
function hitPoint(r, o) {
  const t = o.mesh ? hitMesh(r, o.mesh.kind, pos(o), rotation(...rot(o)), scl(o)) : Infinity;
  return Number.isFinite(t) ? add(r.o, scale(r.d, t)) : pos(o);
}

// 床（y = 0）の方眼。見ている所のまわりだけ。10 ごとに少し濃く、x 軸は赤・z 軸は青
function grid(view) {
  const step = view.dist > 60 ? 10 : 1;
  const n = 40;
  const cx = Math.round(view.target[0] / step) * step, cz = Math.round(view.target[2] / step) * step;
  const out = [];
  const line = (a, b, col) => out.push(...a, ...col, ...b, ...col);
  for (let i = -n; i <= n; i++) {
    const x = cx + i * step, z = cz + i * step;
    const major = (v) => Math.round(v / step) % 10 === 0;
    const colX = x === 0 ? [0.23, 0.51, 0.96, 0.7] : [1, 1, 1, major(x) ? 0.16 : 0.07];
    const colZ = z === 0 ? [0.94, 0.27, 0.27, 0.7] : [1, 1, 1, major(z) ? 0.16 : 0.07];
    line([x, 0, cz - n * step], [x, 0, cz + n * step], colX);
    line([cx - n * step, 0, z], [cx + n * step, 0, z], colZ);
  }
  return new Float32Array(out);
}

