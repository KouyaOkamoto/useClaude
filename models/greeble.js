// 細部の部品（グリーブル）。装甲の表面に「意味のある小部品」を足して密度を上げる。
// どの部品も「表面に貼る入れ物」g の中に作る: g の +z が表面の外向き、+y が上の向き、原点が表面上の点。
//
//   const g = stick(parent, plates, [x, y, z], [-1, 0, 0]);   // 光線を当てて表面を探し、入れ物を置く
//   if (g) radiator(g, M, 0.8, 0.4, 8);
//
// M には frame / metal / dark / nozzle / lens / rubber のマテリアルが要る（各機体の makeMaterials にある）。
import * as THREE from "three";
import { cbox, cyl, lathe, part } from "./kit.js";

const ray = new THREE.Raycaster();
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3();

/**
 * 表面に貼る入れ物を作る。meshes は parent の直下にある殻（まだシーンに入っていなくてよい）。
 * from から dir の向きに光線を飛ばし、最初に当たった面に置く。up は上にしたい向きの目安（parent の座標）。
 * 当たらなければ null。lift だけ表面から浮かせる（負で埋める）。
 */
export function stick(parent, meshes, from, dir, { up = [0, 1, 0], lift = 0, spin = 0 } = {}) {
  for (const m of meshes) { m.updateMatrix(); m.matrixWorld.copy(m.matrix); }
  ray.set(tmpA.set(...from), tmpB.set(...dir).normalize());
  const hit = ray.intersectObjects(meshes, false)[0];
  if (!hit) return null;
  const n = hit.face.normal.clone().transformDirection(hit.object.matrix);
  if (n.dot(tmpB) > 0) n.negate();
  const u = new THREE.Vector3(...up);
  let x = new THREE.Vector3().crossVectors(u, n);
  if (x.lengthSq() < 1e-6) x.set(1, 0, 0).cross(n);
  x.normalize();
  const y = new THREE.Vector3().crossVectors(n, x);
  const g = new THREE.Group();
  g.name = "greeble";
  g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, n));
  if (spin) g.rotateZ(spin);
  g.position.copy(hit.point).addScaledVector(n, lift);
  parent.add(g);
  return g;
}

/** 四隅のボルト。 */
function corners(g, M, w, h, z, r = 0.022) {
  const geo = cyl(r, r, r * 0.9, 6, "z");
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) part(g, geo, M.metal, [sx * w / 2, sy * h / 2, z]);
}

/** 放熱器: 枠と暗い底、縦に並んだ薄いフィン。 */
export function radiator(g, M, w, h, n = 8, { depth = 0.09, frame = 0.05 } = {}) {
  part(g, cbox(w + frame * 2, h + frame * 2, depth * 0.5, { c: 0.012 }), M.frame, [0, 0, depth * 0.1]);
  part(g, cbox(w, h, depth * 0.3, { c: 0.004 }), M.dark, [0, 0, depth * 0.3]);
  const fin = cbox(0.018, h * 0.94, depth, { c: 0.004 });
  for (let i = 0; i < n; i++) part(g, fin, M.metal, [(i + 0.5) / n * w - w / 2, 0, depth * 0.55]);
  corners(g, M, w + frame, h + frame, depth * 0.38, 0.018);
  return g;
}

/** 一段浮かせた板と四隅のボルト。mat を省くと骨格の色。 */
export function panel(g, M, w, h, { mat = M.frame, t = 0.035, bolts = true } = {}) {
  part(g, cbox(w, h, t * 2, { c: Math.min(0.02, t * 0.6) }), mat, [0, 0, 0]);
  if (bolts) corners(g, M, w - 0.07, h - 0.07, t, 0.018);
  return g;
}

/** 点検口: 暗い凹みに見える板と枠、取っ手。 */
export function hatch(g, M, w, h) {
  part(g, cbox(w + 0.06, h + 0.06, 0.04, { c: 0.01 }), M.frame, [0, 0, 0]);
  part(g, cbox(w, h, 0.03, { c: 0.006 }), M.dark, [0, 0, 0.012]);
  part(g, cbox(w * 0.35, 0.03, 0.04, { c: 0.006 }), M.metal, [0, -h * 0.25, 0.03]);
  return g;
}

/** センサー: 小さな筒とレンズ。 */
export function sensor(g, M, r = 0.07, len = 0.12) {
  part(g, cyl(r * 1.4, r * 1.4, 0.03, 14, "z"), M.frame, [0, 0, 0]);
  part(g, cyl(r, r * 1.1, len, 14, "z"), M.frame, [0, 0, len / 2]);
  part(g, cyl(r * 0.7, r * 0.7, 0.012, 14, "z"), M.lens, [0, 0, len + 0.002]);
  part(g, cyl(r * 1.15, r * 1.15, 0.02, 14, "z"), M.metal, [0, 0, len * 0.75]);
  return g;
}

/** 補助の小さなノズルを横に並べる（飾り。炎は出さない）。 */
export function nozzleRow(g, M, n = 3, r = 0.07, gap = 0.2) {
  part(g, cbox(gap * n + 0.06, r * 3, 0.06, { c: 0.012 }), M.frame, [0, 0, 0.02]);
  const bell = lathe([[r * 0.8, 0], [r, 0.02], [r * 1.3, r * 1.6], [r * 1.2, r * 1.65], [r * 0.7, 0.03]], 14);
  bell.rotateX(Math.PI / 2);
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * gap;
    part(g, bell, M.nozzle, [x, 0, 0.04]);
    part(g, cyl(r * 0.75, r * 0.75, 0.01, 12, "z"), M.dark, [x, 0, 0.05]);
  }
  return g;
}

/** 表面を這う配管: y の向きに n 本、ところどころ留め具。 */
export function pipes(g, M, len, n = 2, { r = 0.03, gap = 0.08, mat = M.metal, clamps = 3 } = {}) {
  for (let i = 0; i < n; i++) part(g, cyl(r, r, len, 8, "y"), mat, [(i - (n - 1) / 2) * gap, 0, r + 0.005]);
  for (let k = 0; k < clamps; k++) {
    const y = clamps === 1 ? 0 : (k / (clamps - 1) - 0.5) * len * 0.85;
    part(g, cbox(gap * n + 0.04, 0.05, r * 2 + 0.03, { c: 0.008 }), M.frame, [0, y, r + 0.005]);
  }
  return g;
}

/** 蛇腹の覆い（関節の周り）。axis の向きに len、半径 r、山の数 n。 */
export function bellows(parent, M, r, len, n, pos = [0, 0, 0], rot = null, mat = M.rubber) {
  const pts = [];
  for (let i = 0; i <= n * 2; i++) pts.push([i % 2 ? r : r * 0.86, i / (n * 2) * len - len / 2]);
  const m = part(parent, lathe(pts, 20), mat, pos, rot);
  m.name = "bellows";
  return m;
}

/** ボルトを線に沿って並べる（g の x の向き）。 */
export function boltRow(g, M, len, n, r = 0.02) {
  const geo = cyl(r, r, r * 0.9, 6, "z");
  for (let i = 0; i < n; i++) part(g, geo, M.metal, [(i / (n - 1) - 0.5) * len, 0, 0]);
  return g;
}
