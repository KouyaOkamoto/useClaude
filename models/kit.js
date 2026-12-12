// 3D モデルを手続き的に組み立てるための小道具。
// three.js は import map の "three" / "three/addons/" から読み込む（各おもちゃのページで定義する）。
import * as THREE from "three";
import { ConvexGeometry } from "three/addons/geometries/ConvexGeometry.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

const lerp = (a, b, t) => a + (b - a) * t;

/**
 * 面取りした箱。各面を絞ったりずらしたりして、角ばった装甲板を作る。
 *   w, h, d : 幅(x)・高さ(y)・奥行き(z)
 *   o.c     : 面取りの大きさ
 *   o.t/o.b : 上面/下面の { x, z } 倍率と { dx, dz } ずらし
 *   o.f/o.k : 前面(+z)/背面(-z) の { x, y } 倍率と { dy } ずらし
 *   o.r/o.l : 右面(+x)/左面(-x) の { y, z } 倍率と { dy, dz } ずらし
 */
export function cbox(w, h, d, o = {}) {
  const hw = w / 2, hh = h / 2, hd = d / 2;
  const c = Math.max(0.003, Math.min(o.c ?? Math.min(w, h, d) * 0.14, Math.min(hw, hh, hd) * 0.9));
  const t = o.t || {}, b = o.b || {}, f = o.f || {}, k = o.k || {}, r = o.r || {}, l = o.l || {};
  const pts = [], types = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    pts.push(
      [sx * hw, sy * (hh - c), sz * (hd - c)],
      [sx * (hw - c), sy * hh, sz * (hd - c)],
      [sx * (hw - c), sy * (hh - c), sz * hd],
    );
    // どの面に属する点か（x+, y+, z+ ... を 0..5 で）
    types.push(sx > 0 ? 0 : 1, sy > 0 ? 2 : 3, sz > 0 ? 4 : 5);
  }
  const out = pts.map(([x, y, z]) => {
    const ty = (y / hh + 1) / 2, tz = (z / hd + 1) / 2, tx = (x / hw + 1) / 2;
    const sx = lerp(b.x ?? 1, t.x ?? 1, ty) * lerp(k.x ?? 1, f.x ?? 1, tz);
    const sy = lerp(k.y ?? 1, f.y ?? 1, tz) * lerp(l.y ?? 1, r.y ?? 1, tx);
    const sz = lerp(b.z ?? 1, t.z ?? 1, ty) * lerp(l.z ?? 1, r.z ?? 1, tx);
    const ox = lerp(b.dx ?? 0, t.dx ?? 0, ty);
    const oy = lerp(k.dy ?? 0, f.dy ?? 0, tz) + lerp(l.dy ?? 0, r.dy ?? 0, tx);
    const oz = lerp(b.dz ?? 0, t.dz ?? 0, ty) + lerp(l.dz ?? 0, r.dz ?? 0, tx);
    return new THREE.Vector3(x * sx + ox, y * sy + oy, z * sz + oz);
  });
  return markEdges(new ConvexGeometry(out), out, types);
}

// 面取りの面に edge = 1 を付ける（paint.js の塗装シェーダーが角の塗装ハゲに使う）。
// 6 つの面それぞれの向きを 4 隅の点から求め、どの面とも向きが違う三角形を面取りとみなす。
function markEdges(geo, points, types) {
  const normals = [];
  for (let t = 0; t < 6; t++) {
    const p = points.filter((_, i) => types[i] === t);
    const d1 = p[3].clone().sub(p[0]), d2 = p[2].clone().sub(p[1]);
    normals.push(d1.cross(d2).normalize());
  }
  const nor = geo.attributes.normal;
  const edge = new Float32Array(nor.count);
  const n = new THREE.Vector3();
  for (let i = 0; i < nor.count; i += 3) {
    n.fromBufferAttribute(nor, i);
    const main = normals.some(m => Math.abs(m.dot(n)) > 0.995);
    edge[i] = edge[i + 1] = edge[i + 2] = main ? 0 : 1;
  }
  geo.setAttribute("edge", new THREE.BufferAttribute(edge, 1));
  return geo;
}

/**
 * 輪郭を押し出した殻（曲面の装甲）。輪郭は 2D の点列で、["q", 制御点u, 制御点v] を挟むとその次の点まで二次曲線になる。
 *   profile : [[u, v], ["q", cu, cv], [u, v], ...]（閉じた輪郭。向きはどちらでもよい）
 *   o.axis  : 厚みの向き。"x" なら輪郭は (u, v) = (z, y)（側面の形）、"z" なら (x, y)（正面の形）、"y" なら (x, z)（上から見た形）
 *   o.depth : 厚み（中心から両側へ半分ずつ）
 *   o.bevel : 縁の丸み（厚みの方向と輪郭の外側へ）
 *   o.width(u, v) : 厚みにかける倍率（場所ごとに薄く・厚くする。先へ向けて細くするなど）
 *   o.bend(u, v)  : 厚みの向きへのずらし（正面から見て反らせる・ふくらませる）
 *   o.clip  : [[a, b, c], ...] 輪郭を a*u + b*v + c >= 0 の側だけに切る（1 枚の殻を継ぎ目で何枚かの板に分ける）
 *   o.inset : 輪郭を内側へ縮める幅（同じ輪郭の板の内側に芯を入れるとき、側面が重ならないように）
 */
export function shell(profile, { axis = "x", depth = 0.3, bevel = 0.05, width = null, bend = null, curve = 10, clip = [], inset = 0 } = {}) {
  const pts = [];
  for (let i = 0; i < profile.length; i++) {
    const v = profile[i];
    if (v[0] !== "q") { pts.push(v); continue; }
    const p0 = pts[pts.length - 1], p2 = profile[i + 1];
    for (let k = 1; k < curve; k++) {
      const t = k / curve, u = 1 - t;
      pts.push([u * u * p0[0] + 2 * u * t * v[1] + t * t * p2[0], u * u * p0[1] + 2 * u * t * v[2] + t * t * p2[1]]);
    }
  }
  for (const [a, b, c] of clip) clipPoly(pts, a, b, c);
  const area = pts.reduce((a, [x, y], i) => { const [x2, y2] = pts[(i + 1) % pts.length]; return a + x * y2 - x2 * y; }, 0);
  if (area < 0) pts.reverse();
  const shape = new THREE.Shape(pts.map(([u, v]) => new THREE.Vector2(u, v)));
  const b = Math.min(bevel, depth * 0.45);
  let geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, depth - 2 * b), bevelEnabled: b > 0, bevelThickness: b, bevelSize: b * 0.8, bevelOffset: -b * 0.8 - inset, bevelSegments: 3, curveSegments: 1,
  });
  geo.translate(0, 0, -(depth - 2 * b) / 2);
  geo.deleteAttribute("normal");
  geo.deleteAttribute("uv");
  geo = mergeVertices(geo, 1e-4);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i), v = pos.getY(i);
    let w = pos.getZ(i);
    if (width) w *= width(u, v);
    // 軸の入れ替え（どれも回転なので面の向きは保たれる）。x 軸のときは押し出しの向きが -x になるので、ずらしは符号を戻して足す
    const d = bend ? bend(u, v) : 0;
    if (axis === "x") pos.setXYZ(i, -w + d, v, u);
    else if (axis === "y") pos.setXYZ(i, u, w + d, -v);
    else pos.setXYZ(i, u, v, w + d);
  }
  geo.computeVertexNormals();
  // 丸めた縁（厚みの向きにも輪郭の外にも向いていない面）に edge = 1: 塗装のハゲが縁に出る
  const nor = geo.attributes.normal, edge = new Float32Array(pos.count);
  const ax = axis === "x" ? 0 : axis === "y" ? 1 : 2;
  for (let i = 0; i < pos.count; i++) {
    const a = Math.abs([nor.getX(i), nor.getY(i), nor.getZ(i)][ax]);
    edge[i] = a > 0.25 && a < 0.9 ? 1 : 0;
  }
  geo.setAttribute("edge", new THREE.BufferAttribute(edge, 1));
  return geo;
}

// 多角形を半平面 a*u + b*v + c >= 0 で切る（その場で書き換える）
function clipPoly(pts, a, b, c) {
  const f = ([u, v]) => a * u + b * v + c, out = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length], fp = f(p), fq = f(q);
    if (fp >= 0) out.push(p);
    if ((fp >= 0) !== (fq >= 0)) { const t = fp / (fp - fq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  pts.length = 0;
  pts.push(...out);
}

/** 点の集まりを包む凸多面体。 */
export function hull(points) {
  return new ConvexGeometry(points.map(p => new THREE.Vector3(...p)));
}

/** 軸を x / y / z に向けた円柱。 */
export function cyl(r1, r2, len, seg = 16, axis = "y", open = false) {
  const g = new THREE.CylinderGeometry(r1, r2, len, seg, 1, open);
  if (axis === "x") g.rotateZ(-Math.PI / 2);
  if (axis === "z") g.rotateX(Math.PI / 2);
  return g;
}

/** 回転体（ノズルなど）。profile は [半径, 高さ] の列。開口は -y 側。 */
export function lathe(profile, seg = 24) {
  return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), seg);
}

/** メッシュを作って親に付ける。 */
export function part(parent, geo, mat, pos = [0, 0, 0], rot = null, name = "") {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(...pos);
  if (rot) m.rotation.set(...rot);
  m.castShadow = true;
  m.receiveShadow = true;
  if (name) m.name = name;
  parent.add(m);
  return m;
}

/** 関節（回転の中心）。base に既定の姿勢を覚えておき、動きはそこからの差分で付ける。 */
export function joint(parent, name, pos = [0, 0, 0], rot = [0, 0, 0]) {
  const g = new THREE.Group();
  g.name = name;
  g.position.set(...pos);
  g.rotation.set(...rot);
  g.userData.base = new THREE.Euler(...rot);
  parent.add(g);
  return g;
}

/** Canvas に描いたマーキング（番号・注意書き・エンブレム）を貼る板。 */
export function decal(parent, draw, w, h, pos, rot = null, px = 256) {
  const cv = document.createElement("canvas");
  cv.width = px;
  cv.height = Math.round(px * h / w);
  const ctx = cv.getContext("2d");
  draw(ctx, cv.width, cv.height);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.MeshStandardMaterial({
    map: tex, transparent: true, alphaTest: 0.35, roughness: 0.55, metalness: 0.25,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  m.position.set(...pos);
  if (rot) m.rotation.set(...rot);
  m.receiveShadow = true;
  m.name = "decal";
  parent.add(m);
  return m;
}

/** 放熱スリット。凹んだ黒い枠の中に斜めの羽板を並べる。 */
export function vents(parent, mats, w, h, n, pos, rot = null, axis = "y") {
  const g = new THREE.Group();
  g.position.set(...pos);
  if (rot) g.rotation.set(...rot);
  parent.add(g);
  part(g, cbox(w, h, 0.04, { c: 0.008 }), mats.dark, [0, 0, 0]);
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n - 0.5;
    if (axis === "y") part(g, cbox(w * 0.9, h / n * 0.45, 0.035, { c: 0.005 }), mats.frame, [0, u * h, 0.025], [-0.5, 0, 0]);
    else part(g, cbox(w / n * 0.45, h * 0.9, 0.035, { c: 0.005 }), mats.frame, [u * w, 0, 0.025], [0, 0.5, 0]);
  }
  return g;
}

/** ボルトの列。 */
export function bolts(parent, mat, list, r = 0.025, axis = "z") {
  const geo = cyl(r, r, r * 0.8, 6, axis);
  for (const p of list) part(parent, geo, mat, p);
}

// --- マーキングの描き方 ---

export function drawStripes(colorA, colorB, n = 6) {
  return (ctx, w, h) => {
    ctx.fillStyle = colorA;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = colorB;
    const step = w / n;
    for (let i = -n; i < n * 2; i++) {
      ctx.beginPath();
      ctx.moveTo(i * step, h);
      ctx.lineTo(i * step + step / 2, h);
      ctx.lineTo(i * step + step / 2 + h, 0);
      ctx.lineTo(i * step + h, 0);
      ctx.fill();
    }
  };
}

export function drawText(text, color, { font = "bold", align = "center", sub = "", subColor = color, frame = false } = {}) {
  return (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    if (frame) {
      ctx.lineWidth = Math.max(2, h * 0.06);
      ctx.strokeRect(ctx.lineWidth, ctx.lineWidth, w - ctx.lineWidth * 2, h - ctx.lineWidth * 2);
    }
    let size = sub ? h * 0.55 : h * 0.78;
    const setFont = () => { ctx.font = `${font} ${size}px "DIN Alternate", "Arial Narrow", "Helvetica Neue", Arial, sans-serif`; };
    setFont();
    // 枠からはみ出さないよう文字を縮める
    const room = w * (frame ? 0.82 : 0.92);
    const tw = ctx.measureText(text).width;
    if (tw > room) { size *= room / tw; setFont(); }
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    const x = align === "center" ? w / 2 : w * 0.06;
    ctx.fillText(text, x, sub ? h * 0.38 : h * 0.54);
    if (sub) {
      ctx.fillStyle = subColor;
      let ss = h * 0.22;
      ctx.font = `bold ${ss}px "Arial Narrow", Arial, sans-serif`;
      const sw = ctx.measureText(sub).width;
      if (sw > w * 0.82) { ss *= w * 0.82 / sw; ctx.font = `bold ${ss}px "Arial Narrow", Arial, sans-serif`; }
      ctx.fillText(sub, x, h * 0.8);
    }
  };
}
