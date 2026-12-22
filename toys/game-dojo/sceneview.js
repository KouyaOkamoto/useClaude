// シーンビュー: シーンをかいて、オブジェクトを選ぶ・ドラッグで動かす・角で大きさ・○で回転。
// 何もない所の左ドラッグで範囲選択、右ドラッグ（または中ボタン・Alt + ドラッグ）で視点を動かす。
// Shift / Ctrl + クリックで選ぶものを足したり外したりする。選んだものはまとめて動かせる。
// 再生中は、最新のゲーム画面の上に、選んでいるオブジェクトの枠をかく（再生中に選べるのはヒエラルキーから）。
import { render, measureText, hex, drawImageCmd, WIDTH, HEIGHT } from './runtime.js';
import { OP } from './workers/protocol.js';
import { tileCells, cellAt, tilesetSize, buttonColor } from './project.js';

const HANDLE = 5; // 角の四角の半分の大きさ（画面のピクセル）
const ROT_DIST = 26; // 回転の○が枠からどれだけ離れているか
const hasBody = (o) => o.shape || o.label || o.spr || o.tm || o.bar; // 形のあるオブジェクト（ないものは + の印でかく）

// エンジンの Render と同じ順で命令を作る（Order の小さい順。同じなら並び順）
// images: project.images（Sprite の画像の名前 → IMAGE 命令の番号）
export function sceneCmds(objects, background, images = []) {
  const items = [];
  let seq = 0;
  for (const o of objects) {
    if (!o.active) continue;
    if (o.shape) items.push({ order: o.shape.order, seq: seq++, o, kind: 'shape' });
    if (o.spr) items.push({ order: o.spr.order, seq: seq++, o, kind: 'spr' });
    if (o.tm) items.push({ order: o.tm.order, seq: seq++, o, kind: 'tm' });
    if (o.label) items.push({ order: o.label.order, seq: seq++, o, kind: 'label' });
    if (o.bar) items.push({ order: o.bar.order, seq: seq++, o, kind: 'bar' });
  }
  items.sort((a, b) => a.order - b.order || a.seq - b.seq);
  const cmds = [OP.CLEAR, background];
  const strings = [];
  for (const { o, kind } of items) {
    const t = o.tf;
    if (kind === 'shape') cmds.push(o.shape.kind === 1 ? OP.ELLIPSE : OP.RECT, t.x, t.y, o.shape.w * t.sx, o.shape.h * t.sy, t.rot, buttonColor(o, o.shape.color));
    else if (kind === 'bar') {
      // エンジンの Bar と同じ: 後ろの四角と、Value の分の中の四角
      const b = o.bar, w = b.w * t.sx, h = b.h * t.sy, v = Math.min(1, Math.max(0, +b.value || 0));
      cmds.push(OP.RECT, t.x, t.y, w, h, t.rot, b.back);
      if (v > 0) {
        const horiz = b.dir === 0 || b.dir === 1;
        const fw = horiz ? w * v : w, fh = horiz ? h : h * v;
        const ox = b.dir === 0 ? (fw - w) / 2 : b.dir === 1 ? (w - fw) / 2 : 0;
        const oy = b.dir === 3 ? (fh - h) / 2 : b.dir === 2 ? (h - fh) / 2 : 0;
        const ra = (t.rot * Math.PI) / 180;
        cmds.push(OP.RECT, t.x + ox * Math.cos(ra) - oy * Math.sin(ra), t.y + ox * Math.sin(ra) + oy * Math.cos(ra), fw, fh, t.rot, b.fill);
      }
    }
    else if (kind === 'spr') {
      const s = o.spr;
      const img = images.findIndex((im) => im.name === s.image);
      if (img >= 0) cmds.push(OP.IMAGE, img, t.x, t.y, s.w * t.sx, s.h * t.sy, t.rot, o.shape ? s.color : buttonColor(o, s.color), (s.flipx ? 1 : 0) | (s.flipy ? 2 : 0), s.rx ?? 0, s.ry ?? 0, s.rw ?? 0, s.rh ?? 0);
    } else if (kind === 'tm') {
      // タイルマップ: マスごとに IMAGE 命令（エンジンの DrawTilemap と同じ。4 はマスの端をピクセルにそろえる）
      const m = o.tm, img = images.findIndex((im) => im.name === m.image);
      const { per, count } = tilesetSize(images[img], m.tw | 0, m.th | 0);
      const c = tileCells(o);
      if (img < 0 || !count || !(c.w > 0 && c.h > 0)) continue;
      for (let y = 0; y < m.rows; y++) {
        for (let x = 0; x < m.cols; x++) {
          const v = m.tiles[y * m.cols + x];
          if (v < 0 || v >= count) continue;
          cmds.push(OP.IMAGE, img, c.l + (x + 0.5) * c.w, c.t + (y + 0.5) * c.h, c.w, c.h, 0, 0xffffff, 4, (v % per) * (m.tw | 0), Math.floor(v / per) * (m.th | 0), m.tw | 0, m.th | 0);
        }
      }
    } else {
      strings.push(o.label.text);
      cmds.push(OP.TEXT, t.x, t.y, o.label.size, o.label.color, o.label.align, strings.length - 1, 0);
    }
  }
  return { cmds, strings, order: items };
}

export class SceneView {
  // opts: getObjects() / getBackground() / getSelected() → id（主に選んでいるもの） / getSelectedIds() → [id]
  //       onSelectMany(ids, primary) / onMoveMany([{ id, x, y }], final) / onEdit(id, changes, final)（再生中・回転・大きさ）
  //       onDropPrefab(name, x, y) / onDropImage(name, x, y) / onDropAnim(name, x, y) / getImages() → project.images / isPlaying() / getFrame() → { cmds, strings } / getRuntimeSelected() → obj
  //       snap() → null（そろえない）か { move（2D はピクセル）, rot（度）, scale } / gizmos() → bool
  //       isLocked(id) → bool（ロックしたものはシーンビューでは選べない。ヒエラルキーからは選べる）
  constructor(canvas, opts) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.opts = opts;
    canvas.sceneView = this; // 調べるとき用（ブラウザのコンソールや自動テストから）
    this.cam = { x: WIDTH / 2, y: HEIGHT / 2, zoom: 1 };
    this.fitted = false;
    this.drag = null;
    this.dirty = true;
    new ResizeObserver(() => { this.resize(); }).observe(canvas);
    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => this.up(e));
    canvas.addEventListener('pointercancel', (e) => this.up(e));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault()); // 右ボタンは視点移動に使う
    canvas.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    // コンテンツブラウザから: プレハブは置く、画像は Sprite 付き・アニメは Sprite と Flipbook 付きのオブジェクトを作る
    canvas.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/x-prefab') || e.dataTransfer.types.includes('text/x-image') || e.dataTransfer.types.includes('text/x-anim') || e.dataTransfer.types.includes('text/x-sound')) e.preventDefault(); });
    canvas.addEventListener('drop', (e) => {
      const name = e.dataTransfer.getData('text/x-prefab');
      const image = e.dataTransfer.getData('text/x-image');
      const anim = e.dataTransfer.getData('text/x-anim');
      const sound = e.dataTransfer.getData('text/x-sound');
      if (!name && !image && !anim && !sound) return;
      e.preventDefault();
      const p = this.toWorld(e);
      if (name) opts.onDropPrefab(name, this.snapValue(p.x), this.snapValue(p.y));
      else if (image) opts.onDropImage?.(image, this.snapValue(p.x), this.snapValue(p.y));
      else if (sound) opts.onDropSound?.(sound, this.snapValue(p.x), this.snapValue(p.y));
      else opts.onDropAnim?.(anim, this.snapValue(p.x), this.snapValue(p.y));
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
    this.w = r.width;
    this.h = r.height;
    this.canvas.width = Math.max(1, Math.round(r.width * dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * dpr));
    this.dpr = dpr;
    if (!this.fitted && r.width > 0) { this.fit(); this.fitted = true; }
    this.dirty = true;
  }

  fit(rect = { x: 0, y: 0, w: WIDTH, h: HEIGHT }) {
    if (!this.w) return;
    this.cam.x = rect.x + rect.w / 2;
    this.cam.y = rect.y + rect.h / 2;
    this.cam.zoom = Math.max(0.1, Math.min(8, Math.min(this.w / (rect.w + 40), this.h / (rect.h + 40))));
    this.dirty = true;
  }
  zoomBy(f, sx = this.w / 2, sy = this.h / 2) {
    const before = this.screenToWorld(sx, sy);
    this.cam.zoom = Math.max(0.1, Math.min(8, this.cam.zoom * f));
    const after = this.screenToWorld(sx, sy);
    this.cam.x += before.x - after.x;
    this.cam.y += before.y - after.y;
    this.dirty = true;
  }
  focusSelected() {
    const o = this.selectedObject();
    if (!o) return this.fit();
    const b = this.bounds(o);
    const s = Math.max(b.w, b.h, 40);
    this.fit({ x: o.tf.x - s, y: o.tf.y - s, w: s * 2, h: s * 2 });
  }

  // ---- 座標 ----
  worldToScreen(x, y) { return { x: (x - this.cam.x) * this.cam.zoom + this.w / 2, y: (y - this.cam.y) * this.cam.zoom + this.h / 2 }; }
  screenToWorld(x, y) { return { x: (x - this.w / 2) / this.cam.zoom + this.cam.x, y: (y - this.h / 2) / this.cam.zoom + this.cam.y }; }
  local(e) { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  toWorld(e) { const p = this.local(e); return this.screenToWorld(p.x, p.y); }
  snapValue(v) { const s = this.opts.snap(); return s ? Math.round(v / s.move) * s.move : Math.round(v * 100) / 100; }

  selectedObject() {
    const id = this.opts.getSelected();
    if (!id) return null;
    if (this.opts.isPlaying()) return this.opts.getRuntimeSelected();
    return this.opts.getObjects().find((o) => o.id === id) ?? null;
  }

  // オブジェクトの枠（ワールド座標）。cx, cy が中心、w, h が大きさ、rot が回転（度）
  bounds(o) {
    const t = o.tf;
    if (o.tm) {
      const c = tileCells(o);
      return { cx: t.x, cy: t.y, w: c.w * o.tm.cols, h: c.h * o.tm.rows, rot: 0, scalable: false };
    }
    const box = o.shape ?? o.spr ?? o.bar; // 四角と円、画像、バーは Size × Scale
    if (box) return { cx: t.x, cy: t.y, w: Math.abs(box.w * t.sx), h: Math.abs(box.h * t.sy), rot: t.rot, scalable: true };
    if (o.label) {
      const m = measureText(this.ctx, o.label.text, o.label.size);
      return { cx: o.label.align === 1 ? t.x : t.x + m.w / 2, cy: t.y + m.h / 2, w: m.w, h: m.h, rot: 0, scalable: false };
    }
    const s = 16 / this.cam.zoom;
    return { cx: t.x, cy: t.y, w: s, h: s, rot: 0, scalable: false };
  }

  corners(b) {
    const r = (b.rot * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([dx, dy]) => {
      const lx = (dx * b.w) / 2, ly = (dy * b.h) / 2;
      return this.worldToScreen(b.cx + lx * c - ly * s, b.cy + lx * s + ly * c);
    });
  }
  rotHandle(b) {
    const r = (b.rot * Math.PI) / 180;
    const top = this.worldToScreen(b.cx + (Math.sin(r) * b.h) / 2, b.cy - (Math.cos(r) * b.h) / 2);
    return { x: top.x + Math.sin(r) * ROT_DIST, y: top.y - Math.cos(r) * ROT_DIST, top };
  }
  inside(o, wx, wy) {
    if (o.tm) {
      // タイルマップはタイルのあるマスだけ（空いている所をクリックすると、うしろのものや範囲選択になる）
      const cell = cellAt(o, wx, wy);
      return !!cell?.inside && o.tm.tiles[cell.y * o.tm.cols + cell.x] >= 0;
    }
    const b = this.bounds(o);
    const r = (-b.rot * Math.PI) / 180;
    const dx = wx - b.cx, dy = wy - b.cy;
    const lx = dx * Math.cos(r) - dy * Math.sin(r), ly = dx * Math.sin(r) + dy * Math.cos(r);
    const pad = 3 / this.cam.zoom;
    if (o.shape?.kind === 1 && !o.label) {
      const ax = b.w / 2 + pad, ay = b.h / 2 + pad;
      return (lx * lx) / (ax * ax) + (ly * ly) / (ay * ay) <= 1;
    }
    return Math.abs(lx) <= b.w / 2 + pad && Math.abs(ly) <= b.h / 2 + pad;
  }

  // 上にかかれているものから順に当たりを調べる
  pick(wx, wy) {
    const objs = this.opts.getObjects();
    const { order } = sceneCmds(objs, 0);
    const locked = (o) => !!this.opts.isLocked?.(o.id);
    for (let i = order.length - 1; i >= 0; i--) if (!locked(order[i].o) && this.inside(order[i].o, wx, wy)) return order[i].o;
    for (const o of objs) if (!hasBody(o) && !locked(o) && this.inside(o, wx, wy)) return o; // 形のないオブジェクト
    return null;
  }

  // ---- 操作 ----
  selectedIds() { return this.opts.getSelectedIds(); }

  down(e) {
    this.canvas.focus();
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* 指が離れたあとなど */ }
    const p = this.local(e);
    const w = this.screenToWorld(p.x, p.y);
    const playing = this.opts.isPlaying();
    const paint = playing ? null : this.painting();
    if (paint && e.button === 0) {
      // タイルを塗る（Alt + クリックはスポイト）
      const cell = cellAt(paint.o, w.x, w.y);
      if (!cell) return;
      const tool = e.altKey ? 'pick' : paint.tool;
      if (tool === 'pick' || tool === 'fill') {
        if (cell.inside) this.opts.onPaint(paint.o.id, tool, [cell], 'once');
        return;
      }
      this.drag = { mode: 'paint', id: paint.o.id, tool, last: cell };
      this.opts.onPaint(paint.o.id, tool, cell.inside ? [cell] : [], 'start');
      this.dirty = true;
      return;
    }
    if (e.button === 2 || e.button === 1 || e.altKey) {
      this.drag = { mode: 'pan', sx: p.x, sy: p.y, cam: { ...this.cam } };
      this.canvas.style.cursor = 'grabbing';
      return;
    }
    if (e.button !== 0) return;
    const ids = this.selectedIds();
    const sel = this.selectedObject();
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    // 1 つだけ選んでいるときは、角（大きさ）と ○（回転）がつかめる
    if (sel && ids.length === 1 && !additive) {
      const b = this.bounds(sel);
      const near = (q) => Math.abs(q.x - p.x) <= HANDLE + 3 && Math.abs(q.y - p.y) <= HANDLE + 3;
      if (b.scalable) {
        const rh = this.rotHandle(b);
        if (Math.hypot(rh.x - p.x, rh.y - p.y) <= 8) { this.drag = { mode: 'rotate', id: sel.id }; return; }
        if (this.corners(b).some(near)) {
          this.drag = { mode: 'scale', id: sel.id, base: { w: (sel.shape ?? sel.spr).w, h: (sel.shape ?? sel.spr).h }, start: { sx: sel.tf.sx, sy: sel.tf.sy } };
          return;
        }
      }
    }
    if (playing) {
      // 再生中に選べるのはヒエラルキーから。選んでいるものはドラッグで動かせる
      if (sel && this.inside(sel, w.x, w.y)) this.drag = { mode: 'move', id: sel.id, ox: w.x - sel.tf.x, oy: w.y - sel.tf.y, moved: false };
      return;
    }
    const hit = this.pick(w.x, w.y);
    if (hit && additive) {
      // Shift / Ctrl + クリック: 足す・外す
      if (ids.includes(hit.id)) this.opts.onSelectMany(ids.filter((id) => id !== hit.id));
      else this.opts.onSelectMany([...ids, hit.id], hit.id);
      return;
    }
    if (hit) {
      const group = ids.includes(hit.id) ? ids : [hit.id];
      if (!ids.includes(hit.id)) this.opts.onSelectMany([hit.id], hit.id);
      const objs = this.opts.getObjects();
      const start = group.map((id) => objs.find((o) => o.id === id)).filter(Boolean).map((o) => ({ id: o.id, x: o.tf.x, y: o.tf.y }));
      this.drag = { mode: 'group', hit: hit.id, wx: w.x, wy: w.y, start, lead: start.find((q) => q.id === hit.id), moved: false, narrow: group.length > 1 };
      return;
    }
    // 何もない所: 範囲選択（指では右ドラッグができないので、これまでどおり視点移動。動かさずに離したら選ぶのをやめる）
    if (e.pointerType === 'touch') { this.drag = { mode: 'pan', sx: p.x, sy: p.y, cam: { ...this.cam }, deselect: true }; return; }
    this.drag = { mode: 'box', sx: p.x, sy: p.y, ex: p.x, ey: p.y, base: additive ? ids : [], moved: false };
  }

  // 画面上の四角（左上・右下）にかかるオブジェクト
  inBox(x0, y0, x1, y1) {
    const out = [];
    for (const o of this.opts.getObjects()) {
      if (this.opts.isLocked?.(o.id)) continue;
      let pts;
      if (!hasBody(o)) pts = [this.worldToScreen(o.tf.x, o.tf.y)];
      else pts = this.corners(this.bounds(o));
      const xs = pts.map((q) => q.x), ys = pts.map((q) => q.y);
      if (Math.max(...xs) >= x0 && Math.min(...xs) <= x1 && Math.max(...ys) >= y0 && Math.min(...ys) <= y1) out.push(o.id);
    }
    return out;
  }

  move(e) {
    const d = this.drag;
    const p = this.local(e);
    if (!d) { this.updateCursor(p); return; }
    const w = this.screenToWorld(p.x, p.y);
    const o = d.id ? this.selectedObject() : null;
    if (d.mode === 'paint') {
      const paint = this.painting();
      const cell = paint && cellAt(paint.o, w.x, w.y);
      this.hover = cell;
      if (!cell || (cell.x === d.last.x && cell.y === d.last.y)) { this.dirty = true; return; }
      // 速く動かしても間が空かないように、前のマスからの線の上を全部塗る
      const cells = [];
      const n = Math.max(Math.abs(cell.x - d.last.x), Math.abs(cell.y - d.last.y));
      for (let i = 1; i <= n; i++) {
        const x = Math.round(d.last.x + ((cell.x - d.last.x) * i) / n), y = Math.round(d.last.y + ((cell.y - d.last.y) * i) / n);
        if (x >= 0 && y >= 0 && x < paint.o.tm.cols && y < paint.o.tm.rows) cells.push({ x, y });
      }
      d.last = cell;
      if (cells.length) this.opts.onPaint(d.id, d.tool, cells, 'move');
      this.dirty = true;
    } else if (d.mode === 'pan') {
      if (Math.hypot(p.x - d.sx, p.y - d.sy) > 3) d.moved = true;
      this.cam.x = d.cam.x - (p.x - d.sx) / this.cam.zoom;
      this.cam.y = d.cam.y - (p.y - d.sy) / this.cam.zoom;
      this.dirty = true;
    } else if (d.mode === 'box') {
      d.ex = p.x;
      d.ey = p.y;
      if (Math.hypot(d.ex - d.sx, d.ey - d.sy) > 3) d.moved = true;
      if (d.moved) {
        const hits = this.inBox(Math.min(d.sx, d.ex), Math.min(d.sy, d.ey), Math.max(d.sx, d.ex), Math.max(d.sy, d.ey));
        const ids = [...new Set([...d.base, ...hits])];
        const key = ids.join(',');
        if (key !== d.key) { d.key = key; this.opts.onSelectMany(ids); }
      }
      this.dirty = true;
    } else if (d.mode === 'group') {
      const dx0 = w.x - d.wx, dy0 = w.y - d.wy;
      if (!d.moved && Math.hypot(dx0 * this.cam.zoom, dy0 * this.cam.zoom) < 3) return;
      d.moved = true;
      // つかんだものの位置を刻み（8px など）にそろえて、ほかも同じだけ動かす
      const dx = this.snapValue(d.lead.x + dx0) - d.lead.x, dy = this.snapValue(d.lead.y + dy0) - d.lead.y;
      const r = (v) => Math.round(v * 100) / 100;
      this.opts.onMoveMany(d.start.map((q) => ({ id: q.id, x: r(q.x + dx), y: r(q.y + dy) })), false);
    } else if (d.mode === 'move' && o) {
      d.moved = true;
      this.opts.onEdit(o.id, { 'tf.x': this.snapValue(w.x - d.ox), 'tf.y': this.snapValue(w.y - d.oy) }, false);
    } else if (d.mode === 'rotate' && o) {
      d.moved = true;
      let deg = (Math.atan2(w.y - o.tf.y, w.x - o.tf.x) * 180) / Math.PI + 90;
      if (deg > 180) deg -= 360;
      const sn = this.opts.snap();
      deg = sn ? Math.round(deg / sn.rot) * sn.rot : Math.round(deg * 10) / 10;
      this.opts.onEdit(o.id, { 'tf.rot': deg }, false);
    } else if (d.mode === 'scale' && o) {
      d.moved = true;
      const r = (-o.tf.rot * Math.PI) / 180;
      const dx = w.x - o.tf.x, dy = w.y - o.tf.y;
      const lx = Math.abs(dx * Math.cos(r) - dy * Math.sin(r)), ly = Math.abs(dx * Math.sin(r) + dy * Math.cos(r));
      let sx = (lx * 2) / Math.max(1e-3, Math.abs(d.base.w)), sy = (ly * 2) / Math.max(1e-3, Math.abs(d.base.h));
      if (e.shiftKey) { const k = Math.max(sx / d.start.sx, sy / d.start.sy); sx = d.start.sx * k; sy = d.start.sy * k; }
      const q = (v, base) => {
        const sn = this.opts.snap();
        if (!sn) return Math.max(0.01, Math.round(v * 100) / 100);
        return Math.max(Math.max(1, sn.move / 2), Math.round((v * Math.abs(base)) / sn.move) * sn.move) / Math.abs(base); // 見た目の大きさを移動の刻みずつに
      };
      this.opts.onEdit(o.id, { 'tf.sx': q(sx, d.base.w), 'tf.sy': q(sy, d.base.h) }, false);
    }
  }

  up(e) {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.mode === 'paint') { this.opts.onPaint(d.id, d.tool, [], 'end'); this.updateCursor(this.local(e)); return; }
    if (d.mode === 'pan' && d.deselect && !d.moved) this.opts.onSelectMany([]);
    if (d.mode === 'box') {
      if (!d.moved && !d.base.length) this.opts.onSelectMany([]); // 何もない所をクリック: 選ぶのをやめる
      this.dirty = true;
    }
    if (d.mode === 'group') {
      if (d.moved) this.opts.onMoveMany([], true);
      else if (d.narrow) this.opts.onSelectMany([d.hit], d.hit); // まとめて選んでいる中の 1 つをクリック: それだけにする
    }
    if (d.id && d.moved) this.opts.onEdit(d.id, {}, true);
    this.updateCursor(this.local(e));
  }

  wheel(e) {
    e.preventDefault();
    const p = this.local(e);
    if (e.ctrlKey || Math.abs(e.deltaY) >= Math.abs(e.deltaX)) this.zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), p.x, p.y);
    else { this.cam.x += e.deltaX / this.cam.zoom; this.dirty = true; }
  }

  // タイルを塗る道具を選んでいて、タイルマップを 1 つだけ選んでいれば { o, tool, tile }
  painting() {
    const t = this.opts.paintTool?.();
    if (!t || this.opts.isPlaying() || this.selectedIds().length !== 1) return null;
    const o = this.selectedObject();
    return o?.tm ? { o, ...t } : null;
  }

  updateCursor(p) {
    const sel = this.selectedObject();
    let c = 'default';
    const paint = this.painting();
    if (paint) {
      const w = this.screenToWorld(p.x, p.y);
      const cell = cellAt(paint.o, w.x, w.y);
      const key = cell?.inside ? `${cell.x},${cell.y}` : '';
      if (key !== this.hoverKey) { this.hoverKey = key; this.hover = cell?.inside ? cell : null; this.dirty = true; }
      if (this.canvas.style.cursor !== 'crosshair') this.canvas.style.cursor = 'crosshair';
      return;
    }
    if (this.hover) { this.hover = null; this.hoverKey = ''; this.dirty = true; }
    const ids = this.selectedIds();
    const w = this.screenToWorld(p.x, p.y);
    if (sel && ids.length === 1) {
      const b = this.bounds(sel);
      if (b.scalable && Math.hypot(this.rotHandle(b).x - p.x, this.rotHandle(b).y - p.y) <= 8) c = 'grab';
      else if (b.scalable && this.corners(b).some((q) => Math.abs(q.x - p.x) <= HANDLE + 3 && Math.abs(q.y - p.y) <= HANDLE + 3)) c = 'nwse-resize';
      else if (this.inside(sel, w.x, w.y)) c = 'move';
    } else if (ids.length > 1 && !this.opts.isPlaying()) {
      const hit = this.pick(w.x, w.y);
      if (hit && ids.includes(hit.id)) c = 'move';
    }
    if (this.canvas.style.cursor !== c) this.canvas.style.cursor = c;
  }

  // ---- かく ----
  draw() {
    this.dirty = false;
    const c = this.ctx, z = this.cam.zoom;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.fillStyle = '#121418';
    c.fillRect(0, 0, this.w, this.h);
    // ワールド座標でかく
    c.save();
    c.translate(this.w / 2, this.h / 2);
    c.scale(z, z);
    c.translate(-this.cam.x, -this.cam.y);
    const playing = this.opts.isPlaying();
    const frame = playing ? this.opts.getFrame() : null;
    const tl = this.screenToWorld(0, 0), br = this.screenToWorld(this.w, this.h);
    const objs = playing ? [] : this.opts.getObjects();
    const cams = objs.filter((o) => o.cam && o.active);
    // 再生中に 2D のカメラが動いていれば、ゲーム画面をカメラが映している所（ワールドの位置）に重ねる
    const view = frame && frame.cmds[2] === OP.CAM2D ? { x: frame.cmds[3], y: frame.cmds[4] } : { x: 0, y: 0 };
    c.save();
    if (frame) {
      c.beginPath();
      c.rect(view.x, view.y, WIDTH, HEIGHT);
      c.clip();
      c.translate(view.x, view.y);
      render(c, frame.cmds, frame.strings, null);
    } else {
      const { cmds, strings } = sceneCmds(objs, this.opts.getBackground(), this.opts.getImages?.() ?? []);
      if (cams.length) {
        // カメラがあれば画面の外も映るので、見えている所を全部背景色にして、切りとらずにかく
        c.fillStyle = hex(this.opts.getBackground());
        c.fillRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
      } else {
        c.beginPath();
        c.rect(0, 0, WIDTH, HEIGHT);
        c.clip();
      }
      render(c, cmds, strings, null);
    }
    c.restore();
    // 方眼（ゲーム画面の外にも少し）
    c.lineWidth = 1 / z;
    c.strokeStyle = '#ffffff12';
    c.beginPath();
    const step = z < 0.5 ? 80 : 40;
    for (let x = Math.floor(tl.x / step) * step; x <= br.x; x += step) { c.moveTo(x, tl.y); c.lineTo(x, br.y); }
    for (let y = Math.floor(tl.y / step) * step; y <= br.y; y += step) { c.moveTo(tl.x, y); c.lineTo(br.x, y); }
    c.stroke();
    c.strokeStyle = '#ffffffaa';
    c.strokeRect(view.x, view.y, WIDTH, HEIGHT);
    if (cams.length) {
      // 2D のカメラ: 映す範囲（青い点線）と、範囲を限るときのその四角（紫）。白い枠は「画面に固定」するものの位置
      c.font = `${11 / z}px system-ui, sans-serif`;
      c.textBaseline = 'bottom';
      c.fillStyle = '#ffffffaa';
      c.fillText('画面（固定するもの）', 2 / z, -3 / z);
      for (const o of cams) {
        c.save();
        c.setLineDash([6 / z, 4 / z]);
        c.lineWidth = 1.5 / z;
        if (o.cam.limit) {
          c.strokeStyle = '#a78bfa';
          c.strokeRect(o.cam.minx, o.cam.miny, o.cam.maxx - o.cam.minx, o.cam.maxy - o.cam.miny);
          c.fillStyle = '#a78bfa';
          c.fillText(`${o.name} の範囲`, o.cam.minx + 4 / z, o.cam.maxy - 3 / z); // 範囲は左下の内側に（画面・カメラの名前とかさならないように）
        }
        c.strokeStyle = '#60a5fa';
        c.strokeRect(o.tf.x - WIDTH / 2, o.tf.y - HEIGHT / 2, WIDTH, HEIGHT);
        c.fillStyle = '#60a5fa';
        c.textBaseline = 'top'; // カメラの名前は右上の内側に（画面に固定した文字は左上に置くことが多いので）
        c.textAlign = 'right';
        c.fillText(o.cam.follow ? `${o.name}（${o.cam.follow} を追う）` : o.name, o.tf.x + WIDTH / 2 - 4 / z, o.tf.y - HEIGHT / 2 + 3 / z);
        c.restore();
      }
    }
    if (!playing) {
      // 形のないオブジェクトの印 / 無効なオブジェクトの薄い影
      for (const o of this.opts.getObjects()) {
        if (o.ps) this.startMark(o, o.active ? '#4ade80' : '#4b5563');
        else if (!hasBody(o)) { if (o.au) this.speaker(o.tf.x, o.tf.y, o.active ? '#38bdf8' : '#4b5563'); else this.cross(o.tf.x, o.tf.y, o.active ? '#9ca3af' : '#4b5563'); }
        else if (o.tm && !(this.opts.getImages?.() ?? []).some((im) => im.name === o.tm.image)) this.missing(o, o.tm.image ? `「${o.tm.image}」がない` : 'タイルセットなし');
        else if (o.spr && !(this.opts.getImages?.() ?? []).some((im) => im.name === o.spr.image)) {
          // 画像を選んでいない（ない画像の）Sprite: 点線の四角と「画像なし」
          this.missing(o, o.spr.image ? `「${o.spr.image}」がない` : '画像なし');
        } else if (!o.active) {
          const b = this.bounds(o);
          c.save();
          c.setLineDash([4 / z, 3 / z]);
          c.strokeStyle = '#6b7280';
          c.translate(b.cx, b.cy);
          c.rotate((b.rot * Math.PI) / 180);
          c.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
          c.restore();
        }
      }
    }
    const sel = this.selectedObject();
    const ids = this.selectedIds();
    const others = playing || ids.length < 2 ? [] : this.opts.getObjects().filter((o) => ids.includes(o.id) && o !== sel);
    if (this.opts.gizmos()) for (const o of [...others, sel]) if (o?.col) this.collider(o);
    if (!playing && sel?.tm && ids.length < 2) this.tileGrid(sel, !!this.painting());
    if (!playing && sel?.au?.spatial && ids.length < 2) this.audioRange(sel);
    c.restore();
    for (const o of others) this.selection(o, false);
    if (sel) this.selection(sel, ids.length < 2);
    const d = this.drag;
    if (d?.mode === 'box' && d.moved) {
      const x = Math.min(d.sx, d.ex), y = Math.min(d.sy, d.ey), bw = Math.abs(d.ex - d.sx), bh = Math.abs(d.ey - d.sy);
      c.fillStyle = '#ff9f4322';
      c.fillRect(x, y, bw, bh);
      c.strokeStyle = '#ff9f43';
      c.lineWidth = 1;
      c.strokeRect(x + 0.5, y + 0.5, bw, bh);
    }
    c.fillStyle = '#ffffff55';
    c.font = '11px system-ui, sans-serif';
    c.fillText(`${Math.round(z * 100)}%`, 6, this.h - 6);
  }

  // 画像のないもの: 点線の四角と文字
  missing(o, text) {
    const c = this.ctx, z = this.cam.zoom, b = this.bounds(o);
    c.save();
    c.setLineDash([4 / z, 3 / z]);
    c.strokeStyle = '#f472b6';
    c.translate(b.cx, b.cy);
    c.rotate((b.rot * Math.PI) / 180);
    c.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
    c.fillStyle = '#f472b6';
    c.font = `${10 / z}px system-ui, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, 0, 0);
    c.restore();
  }

  // 選んでいるタイルマップのマス目。塗っているときは、カーソルの下のマスと置くタイルの見本も
  tileGrid(o, painting) {
    const c = this.ctx, z = this.cam.zoom, m = o.tm, cb = tileCells(o);
    if (!(cb.w > 0 && cb.h > 0) || cb.w * z < 3) return;
    c.save();
    c.lineWidth = 1 / z;
    c.strokeStyle = painting ? '#ffffff40' : '#ffffff1c';
    c.beginPath();
    for (let x = 0; x <= m.cols; x++) { c.moveTo(cb.l + x * cb.w, cb.t); c.lineTo(cb.l + x * cb.w, cb.t + m.rows * cb.h); }
    for (let y = 0; y <= m.rows; y++) { c.moveTo(cb.l, cb.t + y * cb.h); c.lineTo(cb.l + m.cols * cb.w, cb.t + y * cb.h); }
    c.stroke();
    const h = painting ? this.hover : null;
    if (h?.inside) {
      const x = cb.l + h.x * cb.w, y = cb.t + h.y * cb.h;
      const t = this.opts.paintTool?.();
      const images = this.opts.getImages?.() ?? [];
      const img = images.findIndex((im) => im.name === m.image);
      const { per, count } = tilesetSize(images[img], m.tw | 0, m.th | 0);
      if (t?.tool === 'pen' && t.tile >= 0 && t.tile < count) {
        c.globalAlpha = 0.7;
        drawImageCmd(c, img, x + cb.w / 2, y + cb.h / 2, cb.w, cb.h, 0, 0xffffff, 0, (t.tile % per) * (m.tw | 0), Math.floor(t.tile / per) * (m.th | 0), m.tw | 0, m.th | 0);
        c.globalAlpha = 1;
      }
      c.lineWidth = 2 / z;
      c.strokeStyle = t?.tool === 'erase' ? '#f87171' : '#fbbf24';
      c.strokeRect(x, y, cb.w, cb.h);
    }
    c.restore();
  }

  // PlayerStart の印（旗。根もとがその位置）。回してあれば、向きの線も
  startMark(o, color) {
    const c = this.ctx, z = this.cam.zoom, s = 7 / z, { x, y, rot } = o.tf;
    c.save();
    c.fillStyle = color;
    c.strokeStyle = color;
    c.lineWidth = 1.5 / z;
    c.beginPath(); c.moveTo(x, y); c.lineTo(x, y - s * 2.6); c.stroke();
    c.beginPath(); c.moveTo(x, y - s * 2.6); c.lineTo(x + s * 1.7, y - s * 1.9); c.lineTo(x, y - s * 1.2); c.closePath(); c.fill();
    c.beginPath(); c.arc(x, y, s * 0.45, 0, Math.PI * 2); c.fill();
    if (rot) {
      const a = (rot * Math.PI) / 180;
      c.setLineDash([4 / z, 3 / z]);
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * s * 3.5, y + Math.sin(a) * s * 3.5); c.stroke();
      c.setLineDash([]);
    }
    c.font = `${11 / z}px system-ui, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'top';
    c.lineWidth = 3 / z;
    c.lineJoin = 'round';
    c.strokeStyle = '#111827cc';
    c.strokeText(o.name, x, y + s * 0.8);
    c.fillText(o.name, x, y + s * 0.8);
    c.restore();
  }

  // AudioSource だけのオブジェクトの印（スピーカー）
  speaker(x, y, color) {
    const c = this.ctx, s = 6 / this.cam.zoom;
    c.save();
    c.fillStyle = color;
    c.strokeStyle = color;
    c.lineWidth = 1.5 / this.cam.zoom;
    c.beginPath();
    c.moveTo(x - s, y - s * 0.45); c.lineTo(x - s * 0.4, y - s * 0.45); c.lineTo(x + s * 0.3, y - s); c.lineTo(x + s * 0.3, y + s); c.lineTo(x - s * 0.4, y + s * 0.45); c.lineTo(x - s, y + s * 0.45);
    c.closePath();
    c.fill();
    c.beginPath(); c.arc(x + s * 0.5, y, s * 0.8, -0.8, 0.8); c.stroke();
    c.restore();
  }
  // Spatial の AudioSource: Min Distance（そのままの大きさ）と Max Distance（聞こえなくなる）の円
  audioRange(o) {
    const c = this.ctx, z = this.cam.zoom, b = this.bounds(o), a = o.au;
    c.save();
    c.lineWidth = 1 / z;
    c.setLineDash([5 / z, 4 / z]);
    c.font = `${11 / z}px system-ui, sans-serif`;
    for (const [r, color, text] of [[+a.min || 0, '#38bdf8cc', 'Min'], [+a.max || 0, '#38bdf866', 'Max']]) {
      if (!(r > 0)) continue;
      c.strokeStyle = color;
      c.fillStyle = color;
      c.beginPath(); c.arc(b.cx, b.cy, r, 0, Math.PI * 2); c.stroke();
      c.fillText(`${text} ${Math.round(r)}`, b.cx + 3 / z, b.cy - r - 3 / z);
    }
    c.restore();
  }

  cross(x, y, color) {
    const c = this.ctx, s = 7 / this.cam.zoom;
    c.strokeStyle = color;
    c.lineWidth = 1.5 / this.cam.zoom;
    c.beginPath();
    c.moveTo(x - s, y); c.lineTo(x + s, y); c.moveTo(x, y - s); c.lineTo(x, y + s);
    c.stroke();
  }

  collider(o) {
    const c = this.ctx, t = o.tf;
    const w = Math.abs(o.col.w * t.sx), h = Math.abs(o.col.h * t.sy);
    c.save();
    c.strokeStyle = o.col.trigger ? '#fbbf24' : '#4ade80';
    c.lineWidth = 1.5 / this.cam.zoom;
    c.setLineDash(o.col.trigger ? [5 / this.cam.zoom, 3 / this.cam.zoom] : []);
    c.translate(t.x, t.y);
    c.beginPath();
    // エンジンの当たり判定は回転しない（README）。円は w の半分が半径
    if (o.col.kind === 1) c.arc(0, 0, w / 2, 0, Math.PI * 2);
    else c.rect(-w / 2, -h / 2, w, h);
    c.stroke();
    c.restore();
  }

  selection(o, handles = true) {
    const c = this.ctx, b = this.bounds(o);
    const pts = this.corners(b);
    c.strokeStyle = '#ff9f43';
    c.lineWidth = 1.5;
    c.beginPath();
    pts.forEach((q, i) => (i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y)));
    c.closePath();
    c.stroke();
    const p = this.worldToScreen(o.tf.x, o.tf.y);
    c.fillStyle = '#ff9f43';
    c.beginPath();
    c.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
    c.fill();
    if (!b.scalable || !handles) return;
    c.fillStyle = '#fff';
    for (const q of pts) {
      c.fillRect(q.x - HANDLE, q.y - HANDLE, HANDLE * 2, HANDLE * 2);
      c.strokeRect(q.x - HANDLE, q.y - HANDLE, HANDLE * 2, HANDLE * 2);
    }
    const rh = this.rotHandle(b);
    c.beginPath();
    c.moveTo(rh.top.x, rh.top.y);
    c.lineTo(rh.x, rh.y);
    c.stroke();
    c.beginPath();
    c.arc(rh.x, rh.y, 6, 0, Math.PI * 2);
    c.fillStyle = '#1f2228';
    c.fill();
    c.stroke();
  }
}

export { hex };
