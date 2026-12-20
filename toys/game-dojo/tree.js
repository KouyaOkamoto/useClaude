// オブジェクトの親子（エディタ側）。エンジン（Api.cs / engine.cpp）と同じ計算で、ワールドの位置・回転・大きさを出す。
//
// GameObject.parent は親の id（なければ親なし）。Transform（tf）は親からの値で、親がいなければワールドの値。
// シーンの objects は「親のすぐあとに、その子孫が続く」並び（深さ優先）にそろえておく（normalizeTree）。
// プレハブは、いちばん上のオブジェクトが kids: [子孫...]（同じ並び。parent はプレハブの中の id）を持つ。

const K = Math.PI / 180;

// 子の id → 子の一覧
export function childMap(list) {
  const m = new Map();
  for (const o of list) {
    const p = o.parent || 0;
    if (!m.has(p)) m.set(p, []);
    m.get(p).push(o);
  }
  return m;
}

// おかしな親（ない・自分・輪）を外して、深さ優先の並びにする（兄弟の順は保つ）。list をその場で並べかえる
export function normalizeTree(list) {
  const byId = new Map(list.map((o) => [o.id, o]));
  for (const o of list) {
    if (!o.parent || o.parent === o.id || !byId.has(o.parent)) { delete o.parent; continue; }
    const seen = new Set([o.id]);
    for (let p = o.parent; p; p = byId.get(p)?.parent) {
      if (seen.has(p)) { delete o.parent; break; }
      seen.add(p);
    }
  }
  const kids = childMap(list);
  const out = [];
  const visit = (id) => { for (const c of kids.get(id) ?? []) { out.push(c); visit(c.id); } };
  visit(0);
  list.splice(0, list.length, ...out);
  return list;
}

// o と、その子孫（list の並びのまま）
export function subtree(list, o) {
  const ids = new Set([o.id]);
  const out = [];
  for (const x of list) {
    if (x === o || (x.parent && ids.has(x.parent))) { ids.add(x.id); out.push(x); }
  }
  return out;
}

export const depthOf = (byId, o) => { let d = 0; for (let p = o.parent; p && byId.has(p); p = byId.get(p).parent) d++; return d; };
// a が b の子孫か（a === b も true）
export function isInside(byId, a, b) {
  for (let x = a; x; x = x.parent ? byId.get(x.parent) : null) if (x === b) return true;
  return false;
}
// 選んでいるもののうち、先祖も選ばれているものを除く（まとめて動かすとき、子が 2 回動かないように）
export function topmost(byId, objs) {
  const set = new Set(objs);
  return objs.filter((o) => { for (let p = o.parent; p; p = byId.get(p)?.parent) if (set.has(byId.get(p))) return false; return true; });
}

// ---- 回転（z → x → y の順にまわす。z だけの回転どうしは足し算） ----
export function turn(e, v) {
  let [x, y, z] = v;
  const cz = Math.cos(e.z * K), sz = Math.sin(e.z * K);
  [x, y] = [x * cz - y * sz, x * sz + y * cz];
  const cx = Math.cos(e.x * K), sx = Math.sin(e.x * K);
  [y, z] = [y * cx - z * sx, y * sx + z * cx];
  const cy = Math.cos(e.y * K), sy = Math.sin(e.y * K);
  return [x * cy + z * sy, y, -x * sy + z * cy];
}
const zero = (e) => e.x === 0 && e.y === 0 && e.z === 0;
const apply = (e, v) => (zero(e) ? v : turn(e, v));
export function inverse(e, v) {
  if (zero(e)) return v;
  let [x, y, z] = v;
  const cy = Math.cos(e.y * K), sy = Math.sin(e.y * K);
  [x, z] = [x * cy - z * sy, x * sy + z * cy];
  const cx = Math.cos(e.x * K), sx = Math.sin(e.x * K);
  [y, z] = [y * cx + z * sx, -y * sx + z * cx];
  const cz = Math.cos(e.z * K), sz = Math.sin(e.z * K);
  return [x * cz + y * sz, -x * sz + y * cz, z];
}
function matrix(e) {
  const cx = Math.cos(e.x * K), sx = Math.sin(e.x * K), cy = Math.cos(e.y * K), sy = Math.sin(e.y * K);
  const cz = Math.cos(e.z * K), sz = Math.sin(e.z * K);
  return [cy * cz + sy * sx * sz, -cy * sz + sy * sx * cz, sy * cx, cx * sz, cx * cz, -sx, -sy * cz + cy * sx * sz, sy * sz + cy * sx * cz, cy * cx];
}
function mul(a, b, ta) {
  const r = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += (ta ? a[k * 3 + i] : a[i * 3 + k]) * b[k * 3 + j];
  return r;
}
function euler(m) {
  const s = Math.max(-1, Math.min(1, -m[5]));
  const x = Math.asin(s);
  let y, z;
  if (Math.abs(s) < 0.99999) { y = Math.atan2(m[2], m[8]); z = Math.atan2(m[3], m[4]); } else { y = Math.atan2(-m[6], m[0]); z = 0; }
  return { x: x / K, y: y / K, z: z / K };
}
const combine = (p, l) => (p.x === 0 && p.y === 0 && l.x === 0 && l.y === 0 ? { x: 0, y: 0, z: p.z + l.z } : euler(mul(matrix(p), matrix(l), false)));
const local = (p, w) => (p.x === 0 && p.y === 0 && w.x === 0 && w.y === 0 ? { x: 0, y: 0, z: w.z - p.z } : euler(mul(matrix(p), matrix(w), true)));
const div = (a, b) => (Math.abs(b) < 1e-12 ? 0 : a / b);

const eul = (t) => ({ x: t.rx ?? 0, y: t.ry ?? 0, z: t.rot ?? 0 });

// ワールドの tf（{ x, y, z, rot, rx, ry, sx, sy, sz }）。byId は id → オブジェクト
export function worldTf(byId, o) {
  const t = o.tf;
  const own = { x: t.x, y: t.y, z: t.z ?? 0, rot: t.rot ?? 0, rx: t.rx ?? 0, ry: t.ry ?? 0, sx: t.sx, sy: t.sy, sz: t.sz ?? 1 };
  const p = o.parent ? byId.get(o.parent) : null;
  if (!p) return own;
  const w = worldTf(byId, p);
  const [x, y, z] = apply(eul(w), [own.x * w.sx, own.y * w.sy, own.z * w.sz]);
  const e = combine(eul(w), eul(own));
  return { x: w.x + x, y: w.y + y, z: w.z + z, rot: e.z, rx: e.x, ry: e.y, sx: w.sx * own.sx, sy: w.sy * own.sy, sz: w.sz * own.sz };
}

// 親 parentId（0 なら親なし）の中で、ワールドの値 w になる tf
export function localTf(byId, parentId, w) {
  const p = parentId ? byId.get(parentId) : null;
  if (!p) return { ...w };
  const pw = worldTf(byId, p);
  const [x, y, z] = inverse(eul(pw), [w.x - pw.x, w.y - pw.y, (w.z ?? 0) - pw.z]);
  const e = local(eul(pw), eul(w));
  return { x: div(x, pw.sx), y: div(y, pw.sy), z: div(z, pw.sz), rot: e.z, rx: e.x, ry: e.y,
    sx: div(w.sx, pw.sx), sy: div(w.sy, pw.sy), sz: div(w.sz ?? 1, pw.sz) };
}

// ワールドの向きの動き d（[dx, dy, dz]）を、親から見た動きにする（ドラッグで子を動かすとき）
export function localDelta(byId, o, d) {
  const p = o.parent ? byId.get(o.parent) : null;
  if (!p) return d;
  const pw = worldTf(byId, p);
  const [x, y, z] = inverse(eul(pw), d);
  return [div(x, pw.sx), div(y, pw.sy), div(z, pw.sz)];
}
// 親のワールドの tf（親がなければ何もない値）
export function parentWorld(byId, o) {
  const p = o.parent ? byId.get(o.parent) : null;
  return p ? worldTf(byId, p) : { x: 0, y: 0, z: 0, rot: 0, rx: 0, ry: 0, sx: 1, sy: 1, sz: 1 };
}
