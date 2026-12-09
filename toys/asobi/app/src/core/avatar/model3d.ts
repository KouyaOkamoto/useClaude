// アバターの 3D モデル（three.js）。2D のアバターと同じデータ（AvatarData）から作る。
//
//   const av = createAvatar3D(data, { color: player.color });
//   scene.add(av.group);            // 足もとが原点、+z が正面、身長はおよそ 4.3
//   await av.ready;                 // 顔の絵（テクスチャ）を読み終わった
//   av.setExpression("joy");
//   av.pose({ right: [0.5, 1.9, 0.9], left: [...], sword: [0, 1, 0.4] });   // 両手の位置と刀の向き
//
// 作り方：
//   - 輪郭（face）は球を変形して頭にする（しかく・たまご・とがりあご など）
//   - 目・眉・口・ほお・メガネは 2D の絵をそのまま使い（avatarSvg の layer:"face"）、頭の正面に投影して貼る。表情もこの絵で変える
//   - 髪型と小物（帽子・リボンなど）は、2D の形に合わせた立体で作る
//   - 体（服はプレイヤー色）・手足・刀は、どのアバターでも同じ形
// このファイルは three.js を読み込むので、2D だけのページから import しない（core/avatar/index.ts には入れない）。
import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ACC_COLORS, HAIR_COLORS, SKIN_COLORS, type Expression } from "./parts";
import { avatarSvg } from "./render";
import { normalizeAvatar, type AvatarData } from "./schema";

export type V3 = [number, number, number];

export interface Avatar3DOptions {
  /** プレイヤー色（服・刀のつば） */
  color?: string;
  expression?: Expression;
  /** 刀を持たせる（既定 true） */
  sword?: boolean;
}

export interface AvatarPose {
  /** 右手・左手の位置（体の座標。足もとが原点） */
  right: V3;
  left: V3;
  /** 刀の向き（右手から刃先へ） */
  sword: V3;
}

export interface Avatar3D {
  group: THREE.Group;
  /** 頭（うなずき・のけぞりなどに回す） */
  head: THREE.Group;
  /** 体（上半身をひねる・傾けるのに回す。頭と腕もこの中） */
  body: THREE.Group;
  sword: THREE.Group | null;
  ready: Promise<void>;
  setExpression(e: Expression): void;
  pose(p: AvatarPose): void;
  dispose(): void;
}

/** 頭の大きさ（半径）と位置 */
const HEAD_Y = 3.2;
const SHOULDER: V3 = [0.68, 2.08, 0];
const ARM_R = 0.17;
const HAND_R = 0.22;

/** 構え（中段）：両手で刀を持ち、刃先を前（相手）へ。顔の前をふさがないよう、少し右に寄せて下げる */
export const GUARD_POSE: AvatarPose = { right: [0.22, 1.55, 0.92], left: [0.02, 1.4, 0.76], sword: [0.22, 0.5, 0.84] };
/** 休め：右手に刀を下げて持つ */
export const REST_POSE: AvatarPose = { right: [0.86, 1.25, 0.25], left: [-0.82, 1.3, 0.1], sword: [0.25, -0.35, 0.9] };

// ---------------------------------------------------------------- 輪郭

interface FaceShape {
  sx: number;
  sy: number;
  sz: number;
  /** 角ばり（0〜1） */
  square?: number;
  /** 下半分だけ角ばる（えら） */
  jaw?: number;
  /** あごを細く */
  chin?: number;
  /** ほおの下をふくらませる（しもぶくれ） */
  cheek?: number;
}

/** 2D の FACES と同じ順番 */
const FACES_3D: FaceShape[] = [
  { sx: 1, sy: 1.06, sz: 0.98 }, // まる
  { sx: 0.97, sy: 1.08, sz: 0.98, chin: 0.22 }, // たまご
  { sx: 1, sy: 1.05, sz: 0.98, square: 0.5 }, // しかく
  { sx: 0.88, sy: 1.14, sz: 0.96 }, // ほそなが
  { sx: 1.12, sy: 1.02, sz: 1.02 }, // ふっくら
  { sx: 0.98, sy: 1.1, sz: 0.98, chin: 0.45 }, // とがりあご
  { sx: 1, sy: 1.05, sz: 0.98, jaw: 0.6 }, // えら
  { sx: 0.98, sy: 1.04, sz: 0.98, cheek: 0.22 }, // しもぶくれ
];

function deform(f: FaceShape, v: THREE.Vector3): THREE.Vector3 {
  let { x, y, z } = v;
  const box = (w: number) => {
    if (w <= 0) return;
    const k = 1 / Math.pow(Math.abs(x) ** 4 + Math.abs(y) ** 4 + Math.abs(z) ** 4, 1 / 4);
    const m = 1 + (k - 1) * w;
    x *= m;
    y *= m;
    z *= m;
  };
  box(f.square ?? 0);
  if (f.jaw && y < 0) box(f.jaw * Math.min(1, -y * 2));
  if (f.chin && y < 0) {
    x *= 1 - f.chin * y * y;
    z *= 1 - f.chin * 0.4 * y * y;
  }
  if (f.cheek) {
    x *= 1 + f.cheek * Math.exp(-(((y + 0.4) / 0.32) ** 2));
    if (y > 0) x *= 1 - f.cheek * 0.35 * y;
  }
  return new THREE.Vector3(x * f.sx, y * f.sy, z * f.sz);
}

/**
 * 頭の形の面。region（変形前の単位球の座標で判定）に入る三角形だけ残す（髪・帽子の殻に使う）。
 * scale は変形した後に掛ける（髪は頭より少し大きく）
 */
function headGeometry(f: FaceShape, opts: { scale?: number; region?: (x: number, y: number, z: number) => boolean; seg?: number } = {}): THREE.BufferGeometry {
  const seg = opts.seg ?? 48;
  const src = new THREE.SphereGeometry(1, seg, Math.round(seg * 0.75)).toNonIndexed();
  const pos = src.getAttribute("position");
  const out: number[] = [];
  const unit: number[] = [];
  const s = opts.scale ?? 1;
  for (let i = 0; i < pos.count; i += 3) {
    const tri = [0, 1, 2].map((k) => new THREE.Vector3(pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k)));
    if (opts.region && !tri.every((p) => opts.region!(p.x, p.y, p.z))) continue;
    for (const p of tri) {
      const d = deform(f, p).multiplyScalar(s);
      out.push(d.x, d.y, d.z);
      unit.push(p.x, p.y, p.z);
    }
  }
  src.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(out, 3));
  g.setAttribute("unit", new THREE.Float32BufferAttribute(unit, 3));
  // 同じ位置の頂点をまとめてから法線を出す（まとめないと面ごとの法線になり、陰がギザギザになる）
  const merged = mergeVertices(g, 1e-5);
  g.dispose();
  merged.computeVertexNormals();
  return merged;
}

/**
 * 頭の上からかぶせる殻（髪・帽子）。経線ごとに、上から region の外に出るところ（生え際）までを等分して面を作るので、
 * 縁がなめらかになる（三角形を間引くとギザギザになる）。region は変形前の単位球の座標で判定する
 */
function capGeometry(f: FaceShape, region: (x: number, y: number, z: number) => boolean, scale: number, cols = 96, rows = 28): THREE.BufferGeometry {
  const dir = (th: number, ph: number) => new THREE.Vector3(Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph));
  const inside = (th: number, ph: number) => {
    const d = dir(th, ph);
    return region(d.x, d.y, d.z);
  };
  const pos: number[] = [];
  for (let j = 0; j < cols; j++) {
    const ph = (j / cols) * Math.PI * 2;
    // 上から下へたどって、最初に外に出るところ
    let lo = 0, hi = Math.PI;
    for (let k = 1; k <= 200; k++) {
      const th = (k / 200) * Math.PI;
      if (!inside(th, ph)) {
        hi = th;
        lo = ((k - 1) / 200) * Math.PI;
        break;
      }
      lo = th;
    }
    for (let it = 0; it < 12 && hi < Math.PI; it++) {
      const mid = (lo + hi) / 2;
      if (inside(mid, ph)) lo = mid;
      else hi = mid;
    }
    for (let i = 0; i <= rows; i++) {
      const v = deform(f, dir((lo * i) / rows, ph)).multiplyScalar(scale);
      pos.push(v.x, v.y, v.z);
    }
  }
  const idx: number[] = [];
  const at = (j: number, i: number) => (j % cols) * (rows + 1) + i;
  for (let j = 0; j < cols; j++)
    for (let i = 0; i < rows; i++) {
      const a = at(j, i), b = at(j + 1, i), c = at(j, i + 1), d = at(j + 1, i + 1);
      idx.push(a, c, b, b, c, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const merged = mergeVertices(g, 1e-5);
  g.dispose();
  merged.computeVertexNormals();
  return merged;
}

/** 2D の顔の絵を正面から投影する UV（2D の座標：x = 50 + x3d·25、y = 47 − y3d·25） */
function projectFaceUv(g: THREE.BufferGeometry): void {
  const pos = g.getAttribute("position");
  const uv: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    const x2 = 50 + pos.getX(i) * 25, y2 = 47 - pos.getY(i) * 25;
    uv.push(x2 / 100, 1 - y2 / 100);
  }
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
}

const smooth = (a: number, b: number, t: number) => {
  const k = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return k * k * (3 - 2 * k);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** 髪の生え際：正面（+z）は高く、後ろは低い */
const hairline = (back: number, front: number, tilt = 0) => (x: number, y: number, z: number) => y > lerp(back, front, smooth(-0.3, 0.75, z)) + tilt * x * smooth(0, 0.8, z);

// ---------------------------------------------------------------- 材質

let gradient: THREE.DataTexture | null = null;
function toon(color: string | THREE.Color, extra: THREE.MeshToonMaterialParameters = {}): THREE.MeshToonMaterial {
  if (!gradient) {
    gradient = new THREE.DataTexture(new Uint8Array([110, 110, 110, 255, 190, 190, 190, 255, 255, 255, 255, 255]), 3, 1, THREE.RGBAFormat);
    gradient.minFilter = gradient.magFilter = THREE.NearestFilter;
    gradient.needsUpdate = true;
  }
  return new THREE.MeshToonMaterial({ color, gradientMap: gradient, ...extra });
}

function shade(hex: string, t: number): THREE.Color {
  return new THREE.Color(hex).lerp(new THREE.Color(t < 0 ? "#000000" : "#ffffff"), Math.abs(t));
}

// ---------------------------------------------------------------- 部品

function mesh(g: THREE.BufferGeometry, m: THREE.Material, at?: V3, name?: string): THREE.Mesh {
  const o = new THREE.Mesh(g, m);
  if (at) o.position.set(...at);
  if (name) o.name = name;
  o.castShadow = true;
  return o;
}

/** a から b へ伸びる円柱（両端は丸める） */
function placeLimb(o: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3): void {
  const d = b.clone().sub(a);
  const len = Math.max(1e-3, d.length());
  o.position.copy(a).addScaledVector(d, 0.5);
  o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  o.scale.set(1, len, 1);
}

/** 長さ 1 のカプセル（scale.y で伸ばす。両端の丸みは別の球で付ける） */
function limbGeometry(r: number): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(r, r, 1, 20, 1, true);
}

function buildHair(id: number, f: FaceShape, mat: THREE.Material, rand: () => number): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  const shell = (region: (x: number, y: number, z: number) => boolean, scale = 1.07) => mesh(capGeometry(f, region, scale), mat);
  const ball = (r: number, at: V3, sc: V3 = [1, 1, 1]) => {
    const m = mesh(new THREE.SphereGeometry(r, 24, 16), mat, at);
    m.scale.set(...sc);
    return m;
  };
  const top = (x: number, y: number, z: number, s = 1.06): V3 => {
    const p = deform(f, new THREE.Vector3(x, y, z).normalize()).multiplyScalar(s);
    return [p.x, p.y, p.z];
  };
  switch (id) {
    case 0: // なし
      break;
    case 1: // みじかい
      out.push(shell(hairline(-0.45, 0.42)));
      break;
    case 2: // ぼうず
      out.push(shell(hairline(-0.3, 0.5), 1.025));
      break;
    case 3: // ボブ
      out.push(shell((_x, y, z) => y > 0.42 || (z < 0.3 && y > -0.72), 1.1));
      break;
    case 4: {
      // ロング：ボブ＋背中に流れる髪
      out.push(shell((_x, y, z) => y > 0.45 || (z < 0.32 && y > -0.75), 1.1));
      const back = mesh(new THREE.CylinderGeometry(0.98 * f.sx, 1.18 * f.sx, 1.9, 28, 1, true, Math.PI / 2 + 0.15, Math.PI - 0.3), mat, [0, -1.25, -0.08]);
      out.push(back);
      break;
    }
    case 5: {
      // ツンツン
      out.push(shell(hairline(-0.4, 0.45)));
      const dirs: V3[] = [[0, 1, 0.15], [0.45, 0.9, 0.3], [-0.45, 0.9, 0.3], [0.75, 0.6, 0.1], [-0.75, 0.6, 0.1], [0.3, 0.8, -0.5], [-0.3, 0.8, -0.5], [0, 0.6, -0.8], [0.2, 0.75, 0.62], [-0.2, 0.75, 0.62]];
      for (const d of dirs) {
        const v = new THREE.Vector3(...d).normalize();
        const cone = mesh(new THREE.ConeGeometry(0.26, 0.62, 12), mat, top(v.x, v.y, v.z, 1.02));
        cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v);
        cone.position.addScaledVector(v, 0.22);
        out.push(cone);
      }
      break;
    }
    case 6: // おだんご
      out.push(shell(hairline(-0.42, 0.42)), ball(0.42, [0, 1.25 * f.sy, -0.3]));
      break;
    case 7: {
      // ふたつむすび
      out.push(shell(hairline(-0.42, 0.44)));
      for (const s of [-1, 1]) {
        const tail = mesh(new THREE.CapsuleGeometry(0.27, 0.75, 6, 16), mat, [s * 1.18 * f.sx, -0.35, -0.2]);
        tail.rotation.z = s * 0.25;
        out.push(tail, ball(0.13, [s * 1.02 * f.sx, 0.22, -0.18]));
      }
      break;
    }
    case 8: {
      // もじゃもじゃ：小さな球をたくさん
      out.push(shell(hairline(-0.4, 0.42), 1.04));
      for (let i = 0; i < 70; i++) {
        const u = rand(), w = rand();
        const th = 2 * Math.PI * u, y = lerp(-0.35, 1, w);
        const rr = Math.sqrt(1 - y * y);
        const x = rr * Math.cos(th), z = rr * Math.sin(th);
        if (!hairline(-0.35, 0.5)(x, y, z)) continue;
        out.push(ball(0.2 + rand() * 0.08, top(x, y, z, 1.1)));
      }
      for (const s of [-1, 1]) out.push(ball(0.36, [s * 1.0 * f.sx, -0.05, -0.15]));
      break;
    }
    case 9: // よこわけ：生え際を斜めに
      out.push(shell(hairline(-0.45, 0.4, 0.22)));
      out.push(ball(0.3, top(-0.55, 0.62, 0.55, 1.03), [1.3, 0.55, 0.7]));
      break;
  }
  return out;
}

function buildAccessory(id: number, f: FaceShape, color: string): THREE.Object3D[] {
  const mat = toon(color);
  const dark = toon(shade(color, -0.25));
  const out: THREE.Object3D[] = [];
  const at = (x: number, y: number, z: number, s = 1.08): V3 => {
    const p = deform(f, new THREE.Vector3(x, y, z).normalize()).multiplyScalar(s);
    return [p.x, p.y, p.z];
  };
  switch (id) {
    case 4: {
      // キャップ
      out.push(mesh(capGeometry(f, hairline(-0.1, 0.32), 1.11), mat));
      const brim = mesh(new THREE.CylinderGeometry(0.72, 0.72, 0.06, 32, 1, false, -Math.PI / 2, Math.PI), dark, [0, 0.36 * f.sy, 0.62 * f.sz]);
      brim.scale.set(f.sx * 1.05, 1, 1.1);
      brim.rotation.x = -0.12;
      out.push(brim, mesh(new THREE.SphereGeometry(0.1, 12, 8), dark, at(0, 1, 0, 1.11)));
      break;
    }
    case 5: {
      // ニット帽
      out.push(mesh(capGeometry(f, hairline(0.0, 0.22), 1.13), mat));
      const band = mesh(new THREE.TorusGeometry(1.08, 0.13, 12, 40), dark, [0, 0.18 * f.sy, -0.02]);
      band.rotation.x = Math.PI / 2 - 0.12;
      band.scale.set(f.sx, f.sz, 1);
      out.push(band, mesh(new THREE.SphereGeometry(0.3, 16, 12), dark, at(0, 1, -0.05, 1.32)));
      break;
    }
    case 6: {
      // リボン（右上）
      const c = at(0.55, 0.78, 0.25, 1.1);
      for (const s of [-1, 1]) {
        const bow = mesh(new THREE.ConeGeometry(0.22, 0.42, 4), mat, [c[0] + s * 0.22, c[1], c[2]]);
        bow.rotation.z = (s * Math.PI) / 2;
        bow.scale.set(1, 1, 0.45);
        out.push(bow);
      }
      out.push(mesh(new THREE.SphereGeometry(0.11, 12, 8), dark, c));
      break;
    }
    case 7: {
      // ヘアバンド
      const band = mesh(new THREE.TorusGeometry(1.0, 0.075, 10, 48, Math.PI), mat, [0, 0.05, 0.05]);
      band.rotation.x = -0.45;
      band.scale.set(f.sx * 1.1, f.sy * 1.1, 1);
      out.push(band);
      break;
    }
    case 8: {
      // はな（左上）
      const c = new THREE.Vector3(...at(-0.6, 0.72, 0.4, 1.09));
      const n = c.clone().normalize();
      const flower = new THREE.Group();
      flower.position.copy(c);
      flower.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const pt = mesh(new THREE.SphereGeometry(0.11, 12, 8), mat, [Math.cos(a) * 0.15, Math.sin(a) * 0.15, 0]);
        pt.scale.set(1, 1, 0.5);
        flower.add(pt);
      }
      flower.add(mesh(new THREE.SphereGeometry(0.09, 12, 8), toon("#ffd84a"), [0, 0, 0.03]));
      out.push(flower);
      break;
    }
    case 9: {
      // ヘッドホン
      const arc = mesh(new THREE.TorusGeometry(1.12, 0.07, 10, 40, Math.PI), dark, [0, 0, 0]);
      arc.scale.set(f.sx, f.sy * 1.02, 1);
      out.push(arc);
      for (const s of [-1, 1]) {
        const cup = mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.2, 20), mat, [s * 1.08 * f.sx, -0.02, 0]);
        cup.rotation.z = Math.PI / 2;
        out.push(cup);
      }
      break;
    }
  }
  return out;
}

// ---------------------------------------------------------------- 顔の絵

function faceTexture(a: AvatarData, expression: Expression): { tex: THREE.CanvasTexture; ready: Promise<void> } {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const ready = drawFace(canvas, tex, a, expression);
  return { tex, ready };
}

function drawFace(canvas: HTMLCanvasElement, tex: THREE.Texture, a: AvatarData, expression: Expression): Promise<void> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const g = canvas.getContext("2d")!;
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.drawImage(img, 0, 0, canvas.width, canvas.height);
      tex.needsUpdate = true;
      resolve();
    };
    img.onerror = () => resolve();
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(avatarSvg(a, { size: 512, expression, layer: "face" }));
  });
}

// ---------------------------------------------------------------- 全体

export function createAvatar3D(input: AvatarData, opts: Avatar3DOptions = {}): Avatar3D {
  const a = normalizeAvatar(input);
  const color = opts.color && /^#[0-9a-fA-F]{6}$/.test(opts.color) ? opts.color : "#9aa3ad";
  const f = FACES_3D[a.face] ?? FACES_3D[0];
  const skinHex = SKIN_COLORS[a.skin];
  const skin = toon(skinHex);
  const hair = toon(HAIR_COLORS[a.hairColor], { side: THREE.DoubleSide });
  const cloth = toon(color);
  const clothLight = toon(shade(color, 0.45));
  const pants = toon("#343a4a");
  const shoes = toon("#22252e");
  // 髪の毛の配置を毎回同じにする（データから決まる乱数）
  let seed = (a.face * 31 + a.hair * 17 + a.hairColor * 7 + 3) >>> 0;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

  const group = new THREE.Group();
  group.name = "avatar3d";
  const body = new THREE.Group();
  body.name = "body";
  group.add(body);

  // 脚と靴
  for (const s of [-1, 1]) {
    body.add(mesh(new THREE.CapsuleGeometry(0.24, 0.62, 6, 16), pants, [s * 0.3, 0.68, 0]));
    const shoe = mesh(new THREE.SphereGeometry(0.28, 20, 12), shoes, [s * 0.3, 0.16, 0.08]);
    shoe.scale.set(1, 0.62, 1.35);
    body.add(shoe);
  }
  // 胴（服）と帯
  const torso = mesh(new THREE.CapsuleGeometry(0.62, 0.5, 8, 24), cloth, [0, 1.62, 0], "torso");
  torso.scale.set(1, 1, 0.82);
  body.add(torso);
  const belt = mesh(new THREE.CylinderGeometry(0.64, 0.64, 0.16, 32), toon(shade(color, -0.35)), [0, 1.22, 0]);
  belt.scale.set(1, 1, 0.84);
  body.add(belt);
  // 胸の印（プレイヤー色の明るい丸）
  const badge = mesh(new THREE.CircleGeometry(0.2, 24), clothLight, [0, 1.85, 0.52]);
  body.add(badge);
  // 襟
  const collar = mesh(new THREE.TorusGeometry(0.34, 0.08, 10, 28), clothLight, [0, 2.28, 0]);
  collar.rotation.x = Math.PI / 2;
  body.add(collar);

  // 頭
  const head = new THREE.Group();
  head.name = "head";
  head.position.set(0, HEAD_Y, 0);
  body.add(head);
  head.add(mesh(headGeometry(f), skin, undefined, "face-shape"));
  for (const s of [-1, 1]) {
    const ear = mesh(new THREE.SphereGeometry(0.2, 16, 12), skin, [s * 0.98 * f.sx, -0.06, -0.02]);
    ear.scale.set(0.55, 1, 0.85);
    head.add(ear);
  }
  const nose = mesh(new THREE.SphereGeometry(0.09, 12, 8), toon(shade(skinHex, -0.06)), [0, -0.3 * f.sy, 0.97 * f.sz]);
  nose.scale.set(1, 0.8, 0.7);
  head.add(nose);
  // 顔の絵（正面に投影）
  const faceGeo = headGeometry(f, { scale: 1.006, region: (_x, _y, z) => z > 0.15 });
  projectFaceUv(faceGeo);
  const face = faceTexture(a, opts.expression ?? "normal");
  const tex = face.tex;
  let ready = face.ready;
  const faceMat = new THREE.MeshToonMaterial({ map: tex, transparent: true, gradientMap: gradient!, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  head.add(mesh(faceGeo, faceMat, undefined, "face-decal"));
  for (const o of buildHair(a.hair, f, hair, rand)) head.add(o);
  for (const o of buildAccessory(a.acc, f, ACC_COLORS[a.accColor])) head.add(o);

  // 腕と手（pose で動かす）
  const arms = [-1, 1].map((s) => {
    const sleeve = mesh(limbGeometry(ARM_R), cloth);
    const elbowCap = mesh(new THREE.SphereGeometry(ARM_R, 16, 10), cloth);
    const shoulder = mesh(new THREE.SphereGeometry(ARM_R * 1.25, 16, 10), cloth, [s * SHOULDER[0], SHOULDER[1], SHOULDER[2]]);
    const hand = mesh(new THREE.SphereGeometry(HAND_R, 18, 12), skin);
    body.add(sleeve, elbowCap, shoulder, hand);
    return { s, sleeve, elbowCap, hand };
  });

  // 刀（練習用の刀。刃は丸い棒）
  let sword: THREE.Group | null = null;
  if (opts.sword !== false) {
    sword = new THREE.Group();
    sword.name = "sword";
    const grip = mesh(new THREE.CylinderGeometry(0.065, 0.07, 0.62, 14), toon("#3b2a22"), [0, 0.05, 0]);
    const guard = mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.06, 24), toon(shade(color, -0.15)), [0, 0.38, 0]);
    const blade = mesh(new THREE.CylinderGeometry(0.075, 0.085, 2.1, 16), toon("#f1e8d4"), [0, 1.46, 0], "blade");
    const tip = mesh(new THREE.SphereGeometry(0.075, 14, 10), toon("#f1e8d4"), [0, 2.51, 0]);
    const ring = mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.08, 16), toon(color), [0, 0.46, 0]);
    sword.add(grip, guard, blade, tip, ring);
    body.add(sword);
  }

  const pose = (p: AvatarPose) => {
    for (const arm of arms) {
      const sh = new THREE.Vector3(arm.s * SHOULDER[0], SHOULDER[1], SHOULDER[2]);
      const target = new THREE.Vector3(...(arm.s > 0 ? p.right : p.left));
      // 手の少し手前までを袖にする
      const dir = target.clone().sub(sh);
      const end = sh.clone().addScaledVector(dir, Math.max(0, 1 - HAND_R / Math.max(dir.length(), 1e-3)));
      placeLimb(arm.sleeve, sh, end);
      arm.elbowCap.position.copy(end);
      arm.hand.position.copy(target);
    }
    if (sword) {
      sword.position.set(...p.right);
      sword.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...p.sword).normalize());
    }
  };
  pose(GUARD_POSE);

  return {
    group,
    head,
    body,
    sword,
    ready,
    setExpression(e: Expression) {
      ready = drawFace(tex.image as HTMLCanvasElement, tex, a, e);
      this.ready = ready;
    },
    pose,
    dispose() {
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => m.dispose());
        }
      });
      tex.dispose();
    },
  };
}
