// KESTREL — 軽量二脚・高機動型（全高およそ 9 m、単位はメートル）。
// 細身の機体に推進器を集め、浮いて地面を滑るように動く（ホバー移動）。
//
//   import { createKestrel } from "../../models/kestrel.js";
//   const robot = createKestrel({ palette: "falcon" });
//   scene.add(robot.object);
//   robot.update(time, dt);           // 毎フレーム
//   robot.setHover(true);             // 浮く
//   robot.steer(x, z);                // 進みたい向きと強さ（object の親の座標、長さ 0..1）
//   robot.quickBoost(x, z);           // その向きへ瞬間的に加速
//   robot.reload();                   // パルスガンのバッテリーを差し替える（撃ち切ると自動で）
//   robot.position / robot.velocity  // 今の位置と速度（object の座標）
//
// 機体は object の中で動く（object 自体は動かさない）。砂ぼこりや光弾も object の中に出る。
import * as THREE from "three";
import { cbox, hull, cyl, lathe, part, joint, decal, vents, bolts, drawStripes, drawText } from "./kit.js";
import { paint, flameMaterial } from "./paint.js";
import { makePiston, buildHand } from "./mech.js";
import { createBiped, glowTexture } from "./biped.js";

export const meta = {
  id: "kestrel",
  name: "KESTREL",
  subtitle: "軽量二脚・高機動型",
  description: "推進器を背中・脚・足裏・肩に集めた細身の機体。浮いて地面を滑るように動き、クイックブーストで瞬間的に跳ぶ。右手にバッテリー式のパルスガン（背中の発電機とケーブルでつながる）、左腕にレーザーブレード。",
  height: 9,
};

export const PALETTES = {
  falcon:   { label: "白×赤",       main: "#c4c8cc", sub: "#3a3f45", accent: "#d6452b", frame: "#1d1f22", eye: "#4ee6ff", glow: "#7fd8ff", mark: "#2a2d31" },
  navy:     { label: "紺×金",       main: "#2f3e57", sub: "#1b2029", accent: "#e2b84a", frame: "#14161a", eye: "#ff5a3a", glow: "#8fc8ff", mark: "#e6e2d6" },
  graphite: { label: "グラファイト", main: "#4a4e54", sub: "#232528", accent: "#3fd0a0", frame: "#151618", eye: "#3fd0a0", glow: "#9ff5ff", mark: "#d9dcd8" },
  sand:     { label: "砂漠",         main: "#b3a27e", sub: "#5b5444", accent: "#3b6fb6", frame: "#23211d", eye: "#ffb23a", glow: "#ffd08a", mark: "#2a2620" },
  black:    { label: "黒×橙",       main: "#26282b", sub: "#141517", accent: "#ff7a1a", frame: "#0d0e0f", eye: "#ff7a1a", glow: "#ffb070", mark: "#b8bcc0" },
};

function makeMaterials(p) {
  const std = (color, metalness, roughness, extra = {}) =>
    new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });
  return {
    main: paint(std(p.main, 0.2, 0.52), { grime: 0.8, wear: 0.5, panel: 0.55 }),
    sub: paint(std(p.sub, 0.45, 0.5), { grime: 0.7, wear: 0.7, panel: 0.45 }),
    accent: paint(std(p.accent, 0.25, 0.48), { grime: 0.6, wear: 0.9 }),
    frame: paint(std(p.frame, 0.75, 0.45), { grime: 0.5, wear: 0.5, bare: "#6d7276" }),
    metal: std("#a3a9ae", 0.95, 0.26),
    piston: std("#d4d8dc", 1, 0.12),
    dark: std("#0c0d0e", 0.5, 0.65),
    rubber: std("#141414", 0.1, 0.85),
    lens: std("#050608", 0.95, 0.06),
    glass: std("#0b1418", 0.9, 0.05, { emissive: new THREE.Color(p.eye), emissiveIntensity: 0.1 }),
    eye: std("#000000", 0, 0.3, { emissive: new THREE.Color(p.eye), emissiveIntensity: 6 }),
    lamp: std("#000000", 0, 0.3, { emissive: new THREE.Color(p.accent), emissiveIntensity: 2 }),
    cable: std("#3a3226", 0.1, 0.7),
    hazard: std("#c9a227", 0.2, 0.55),
    heat: std("#000000", 0, 0.5, { emissive: new THREE.Color(p.glow), emissiveIntensity: 0.4 }),
    nozzle: std("#3a3b3d", 0.95, 0.38, { side: THREE.DoubleSide }),
    flameOuter: flameMaterial(p.glow, "#ffffff", 2.2),
    flameInner: flameMaterial("#ffffff", "#ffffff", 3.0),
    bolt: new THREE.MeshBasicMaterial({ color: p.glow, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    boltCore: new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    bladeCore: new THREE.MeshBasicMaterial({ color: new THREE.Color("#ffffff").multiplyScalar(2.2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    bladeOuter: new THREE.MeshBasicMaterial({ color: new THREE.Color(p.glow).multiplyScalar(1.3), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    groundGlow: new THREE.MeshBasicMaterial({ map: glowTexture(), color: p.glow, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
  };
}

const THIGH = 2.2, SHIN = 2.35;
const PELVIS_Y = 4.95;

export function createKestrel({ palette = "falcon" } = {}) {
  return createBiped({
    meta, palettes: PALETTES, palette, makeMaterials, build,
    drive: { maxSpeed: 26, accel: 34, turnRate: 3.6, arena: 70, dashSpeed: 80, bdSpeed: 46, bdAccel: 40, bdTurn: 2 },
    gait: { stride: 2.2, cycle: 1.5, duty: 0.6, lift: 0.5, crouch: 0.3 },
  });
}

function build({ M, pal, J, body, addNozzle, pistons, cab, deco, trailFrom }) {
  // 大型バッテリー（長さ方向が z、端子が上）
  function makeBattery() {
    const g = new THREE.Group();
    g.name = "batteryPack";
    part(g, cbox(0.34, 0.34, 0.74, { c: 0.035 }), M.sub, [0, 0, 0]);
    for (let i = 0; i < 4; i++) part(g, cbox(0.37, 0.37, 0.045, { c: 0.01 }), M.frame, [0, 0, -0.27 + i * 0.18]);
    for (const z of [-0.38, 0.38]) part(g, cbox(0.3, 0.3, 0.04, { c: 0.01 }), M.frame, [0, 0, z]);
    part(g, cbox(0.2, 0.05, 0.5), M.metal, [0, 0.19, 0]);
    // 持ち手
    part(g, cbox(0.04, 0.1, 0.04), M.frame, [0, -0.21, -0.18]);
    part(g, cbox(0.04, 0.1, 0.04), M.frame, [0, -0.21, 0.18]);
    part(g, cbox(0.05, 0.04, 0.42), M.frame, [0, -0.26, 0]);
    const label = part(g, cbox(0.02, 0.2, 0.3), M.hazard, [0.175, 0, 0.05]);
    const d = decal(label, drawText("HIGH VOLTAGE", "#151515", { sub: "PULSE CELL 4.8MJ" }), 0.28, 0.13, [0.011, 0, 0], [0, Math.PI / 2, 0]);
    d.name = "decal";
    part(g, cbox(0.02, 0.06, 0.06), M.hazard, [-0.175, 0.08, -0.25]);
    return g;
  }

  // ================= 腰 =================
  const pelvis = J.pelvis = joint(body, "pelvis", [0, PELVIS_Y, 0]);
  part(pelvis, cbox(1.0, 0.45, 0.8, { b: { x: 0.8 } }), M.frame, [0, 0.05, 0]);
  part(pelvis, cbox(0.92, 0.3, 0.78, { t: { x: 0.85 } }), M.sub, [0, 0.34, 0]);
  part(pelvis, cbox(0.56, 0.72, 0.22, { b: { x: 0.3 }, f: { x: 0.7 }, c: 0.04 }), M.main, [0, -0.1, 0.46], [-0.15, 0, 0]);
  part(pelvis, cbox(0.3, 0.42, 0.1, { b: { x: 0.35 }, f: { x: 0.6 } }), M.accent, [0, -0.08, 0.6], [-0.15, 0, 0]);
  part(pelvis, cbox(0.8, 0.5, 0.26, { b: { x: 0.7 }, c: 0.04 }), M.main, [0, 0.02, -0.48], [0.2, 0, 0]);
  addNozzle(pelvis, [0, -0.25, -0.5], [0.25, 0, 0], 0.09, 0.2, { group: "lift" });
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    part(pelvis, cyl(0.18, 0.18, 0.44, 16, "x"), M.metal, [s * 0.44, -0.1, 0]);
    const skirt = J[`skirt${side}`] = joint(pelvis, `skirt${side}`, [s * 0.6, 0.14, 0], [0, 0, s * 0.22]);
    part(skirt, cbox(0.16, 0.8, 0.9, { b: { z: 0.55, dz: -0.08 }, f: { y: 0.8 }, c: 0.04 }), M.main, [s * 0.1, -0.32, 0]);
    part(skirt, cbox(0.07, 0.5, 0.5, { b: { z: 0.7 }, c: 0.02 }), M.sub, [s * 0.2, -0.32, -0.04]);
    // 横へ跳ぶためのクイックブースト（噴く向きと逆へ動く）
    addNozzle(skirt, [s * 0.2, -0.2, 0.25], [0, 0, s * Math.PI / 2], 0.07, 0.16, { group: s > 0 ? "qbPx" : "qbNx" });
    if (s > 0) {
      // 予備バッテリーの架台（左の腰）
      part(skirt, cbox(0.08, 0.2, 0.8, { c: 0.02 }), M.frame, [s * 0.23, -0.62, -0.2]);
      part(skirt, cbox(0.1, 0.5, 0.06), M.frame, [s * 0.26, -0.42, -0.52]);
      part(skirt, cbox(0.1, 0.5, 0.06), M.frame, [s * 0.26, -0.42, 0.12]);
      const spare = J.spare = joint(skirt, "spare", [s * 0.42, -0.4, -0.2]);
      spare.add(makeBattery());
    }
  }

  // ================= 脚（長く細い）=================
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    const hip = J[`hip${side}`] = joint(pelvis, `hip${side}`, [s * 0.55, -0.12, 0], [-0.22, 0, s * 0.05]);
    part(hip, cyl(0.22, 0.22, 0.4, 18, "x"), M.frame, [0, 0, 0]);
    part(hip, cbox(0.34, 2.0, 0.4), M.frame, [0, -1.1, -0.03]);
    part(hip, cbox(0.5, 1.38, 0.42, { t: { x: 1.05 }, b: { x: 0.72 }, f: { x: 0.6 }, c: 0.05 }), M.main, [s * 0.02, -0.92, 0.18]);
    part(hip, cbox(0.03, 0.8, 0.03), M.accent, [s * 0.15, -0.86, 0.4], [0.03, 0, -s * 0.02]);
    part(hip, cbox(0.12, 1.3, 0.68, { b: { z: 0.75 }, c: 0.035 }), M.main, [s * 0.25, -1.0, -0.04]);
    vents(hip, M, 0.34, 0.3, 4, [s * 0.315, -1.3, -0.06], [0, s * Math.PI / 2, 0]);
    part(hip, cbox(0.2, 0.26, 0.22), M.frame, [0, -0.42, -0.3]);

    const knee = J[`knee${side}`] = joint(hip, `knee${side}`, [0, -THIGH, 0], [0.46, 0, 0]);
    part(knee, cyl(0.23, 0.23, 0.42, 20, "x"), M.metal, [0, 0, 0]);
    for (const t of [-1, 1]) part(knee, cyl(0.27, 0.27, 0.1, 20, "x"), M.frame, [t * 0.25, 0, 0]);
    // 膝: 上へ長く尖る
    part(knee, cbox(0.52, 1.0, 0.45, { t: { x: 0.45, z: 0.42, dz: 0.22 }, f: { x: 0.7 }, c: 0.06 }), M.main, [0, 0.18, 0.28]);
    part(knee, cbox(0.24, 0.55, 0.1, { t: { x: 0.4 }, f: { x: 0.5 } }), M.accent, [0, 0.1, 0.52], [-0.22, 0, 0]);
    // すね
    part(knee, cbox(0.4, 2.15, 0.46), M.frame, [0, -1.18, -0.05]);
    part(knee, cbox(0.6, 1.7, 0.74, { t: { x: 1.1, z: 1.15, dz: -0.03 }, b: { x: 0.8, z: 0.72, dz: 0.04 }, c: 0.06 }), M.main, [0, -1.22, -0.06]);
    part(knee, cbox(0.5, 1.4, 0.24, { b: { x: 0.65 }, f: { x: 0.42 }, c: 0.035 }), M.main, [0, -1.02, 0.38], [-0.06, 0, 0]);
    part(knee, cbox(0.32, 0.4, 0.07, { b: { x: 0.6 } }), M.sub, [0, -1.48, 0.47], [-0.06, 0, 0]);
    part(knee, cbox(0.11, 1.15, 0.56, { c: 0.03 }), M.sub, [s * 0.34, -1.15, -0.08]);
    // ふくらはぎの大型スラスター（2 発）
    part(knee, cbox(0.56, 1.35, 0.58, { b: { z: 0.7, dz: 0.06 }, k: { x: 0.85 }, c: 0.06 }), M.main, [0, -1.0, -0.58]);
    part(knee, cbox(0.36, 0.8, 0.07, { c: 0.02 }), M.sub, [0, -0.92, -0.875]);
    deco(knee, drawText("CAUTION", pal.mark, { sub: "JET BLAST", frame: true }), 0.28, 0.14, [0, -0.62, -0.91], [0, Math.PI, 0]);
    for (const t of [-1, 1]) addNozzle(knee, [t * 0.14, -1.72, -0.6], [0.45, 0, 0], 0.1, 0.3, { group: "calf" });
    part(knee, cbox(0.18, 0.22, 0.2), M.frame, [0, -0.4, -0.36]);
    makePiston(M, pistons, hip, [0, -0.43, -0.36], knee, [0, -0.4, -0.44], 0.07, 1.0);

    // 足首と足（細長く、足裏に浮上用のノズル）
    const ankle = J[`ankle${side}`] = joint(knee, `ankle${side}`, [0, -SHIN, 0], [-0.24, 0, -s * 0.05]);
    part(ankle, cyl(0.19, 0.19, 0.4, 16, "x"), M.metal, [0, 0, 0]);
    for (const t of [-1, 1]) part(ankle, cbox(0.08, 0.42, 0.46, { t: { z: 0.55 }, c: 0.025 }), M.main, [t * 0.27, -0.05, 0]);
    part(ankle, cbox(0.5, 0.38, 0.52, { t: { x: 0.8, z: 0.8 } }), M.sub, [0, -0.12, 0.02]);
    part(ankle, cbox(0.62, 0.3, 1.25, { t: { x: 0.68, z: 0.72, dz: 0.08 }, f: { y: 0.7, x: 0.7 }, c: 0.05 }), M.main, [0, -0.36, 0.2]);
    part(ankle, cbox(0.22, 0.1, 0.8, { f: { x: 0.5 }, c: 0.025 }), M.accent, [0, -0.19, 0.3], [0.1, 0, 0]);
    const toe = J[`toe${side}`] = joint(ankle, `toe${side}`, [0, -0.43, 0.78]);
    part(toe, cbox(0.62, 0.22, 0.62, { f: { y: 0.3, dy: -0.06, x: 0.45 }, t: { z: 0.7, dz: -0.08 }, c: 0.035 }), M.main, [0, 0.02, 0.3]);
    part(toe, cbox(0.5, 0.08, 0.55, { f: { x: 0.45 } }), M.rubber, [0, -0.09, 0.26]);
    part(toe, cyl(0.08, 0.08, 0.56, 12, "x"), M.frame, [0, 0, 0]);
    part(ankle, cbox(0.5, 0.32, 0.6, { t: { z: 0.55, dz: 0.1 }, k: { x: 0.6, y: 0.5, dy: -0.06 }, c: 0.04 }), M.sub, [0, -0.38, -0.62]);
    part(ankle, cbox(0.56, 0.08, 1.4, { c: 0.025 }), M.rubber, [0, -0.54, 0.06]);
    for (const z of [0.42, -0.3]) addNozzle(ankle, [0, -0.46, z], [0, 0, 0], 0.09, 0.12, { group: "lift", flame: 3 });
  }

  // ================= 胴 =================
  const waist = J.waist = joint(pelvis, "waist", [0, 0.4, 0], [0.18, 0, 0]);
  for (let i = 0; i < 3; i++) part(waist, cbox(0.78 - i * 0.03, 0.14, 0.6 - i * 0.03, { c: 0.04 }), M.frame, [0, 0.1 + i * 0.17, 0]);
  part(waist, cyl(0.22, 0.22, 0.6, 14), M.metal, [0, 0.3, -0.04]);
  const chest = J.chest = joint(waist, "chest", [0, 0.56, 0]);
  part(chest, cbox(1.7, 1.12, 1.3, { b: { x: 0.62, z: 0.78 }, f: { x: 0.8 }, c: 0.09 }), M.sub, [0, 0.66, -0.06]);
  for (const s of [-1, 1]) {
    // 舳先のように前へ尖る胸板
    part(chest, cbox(0.86, 0.7, 0.55, { f: { y: 0.55, dy: -0.05, x: 0.6 }, b: { x: 0.75, dx: -s * 0.05 }, c: 0.05 }), M.main, [s * 0.42, 0.95, 0.56], [-0.1, s * 0.32, 0]);
    part(chest, cbox(0.45, 0.03, 0.22), M.accent, [s * 0.44, 0.68, 0.8], [-0.1, s * 0.32, 0]);
    part(chest, cbox(0.62, 0.48, 0.2, { b: { x: 0.65, dx: s * 0.06 }, c: 0.03 }), M.main, [s * 0.33, 0.28, 0.5], [0.28, s * 0.3, 0]);
    // 後ろへ跳ぶためのクイックブースト（前向き）
    part(chest, cbox(0.24, 0.16, 0.2, { f: { y: 0.7 }, c: 0.02 }), M.sub, [s * 0.5, 0.02, 0.6], [0.28, s * 0.3, 0]);
    addNozzle(chest, [s * 0.5, -0.06, 0.64], [-Math.PI / 2 - 0.5, 0, 0], 0.045, 0.1, { group: "qbPz" });
    const intake = part(chest, cbox(0.24, 0.6, 0.8, { f: { y: 0.65 }, c: 0.04 }), M.main, [s * 0.82, 0.64, 0.02]);
    vents(intake, M, 0.52, 0.4, 5, [s * 0.125, 0, 0.02], [0, s * Math.PI / 2, 0]);
  }
  part(chest, cbox(0.18, 0.62, 0.18, { f: { x: 0.4 }, c: 0.025 }), M.frame, [0, 0.98, 0.86], [-0.42, 0, 0]);
  part(chest, cbox(0.08, 0.035, 0.04), M.lamp, [0, 0.78, 0.97], [-0.42, 0, 0]);
  part(chest, cbox(1.3, 0.26, 0.95, { t: { x: 0.82, z: 0.78 }, c: 0.05 }), M.sub, [0, 1.3, -0.12]);
  for (const s of [-1, 1]) part(chest, cbox(0.26, 0.4, 0.7, { t: { z: 0.5, dz: -0.05 }, c: 0.04 }), M.main, [s * 0.45, 1.44, -0.12], [0, 0, -s * 0.24]);

  // ================= 頭（単眼が横に動く）=================
  const neck = J.neck = joint(chest, "neck", [0, 1.3, 0.1], [-0.18, 0, 0]);
  part(neck, cyl(0.12, 0.15, 0.34, 12), M.metal, [0, 0.1, 0]);
  const head = J.head = joint(neck, "head", [0, 0.26, 0]);
  part(head, cbox(0.46, 0.3, 0.8, { f: { x: 0.45, y: 0.45, dy: -0.03 }, t: { x: 0.7, z: 0.8, dz: -0.06 }, c: 0.045 }), M.main, [0, 0.12, 0.04]);
  // 目の溝（暗い帯）と単眼
  part(head, cbox(0.44, 0.07, 0.34, { f: { x: 0.55 }, c: 0.01 }), M.dark, [0, 0.07, 0.3], [0.1, 0, 0]);
  const eyeRail = J.eyeRail = joint(head, "eyeRail", [0, 0.07, 0.42], [0.1, 0, 0]);
  part(eyeRail, new THREE.SphereGeometry(0.035, 12, 8), M.eye, [0, 0, 0]);
  J.monoEye = eyeRail.children[eyeRail.children.length - 1];
  part(head, cbox(0.42, 0.06, 0.5, { f: { x: 0.45 }, c: 0.015 }), M.sub, [0, 0.26, 0.06], [0.05, 0, 0]);
  for (const s of [-1, 1]) {
    part(head, cbox(0.08, 0.26, 0.48, { f: { y: 0.4 }, t: { z: 0.75 }, c: 0.025 }), M.sub, [s * 0.23, 0.04, 0.02], [0, s * 0.08, 0]);
    // 後ろへ流れる板状のアンテナ
    part(head, hull([[s * 0.2, 0.2, 0.0], [s * 0.22, 0.26, -0.1], [s * 0.36, 0.32, -0.75], [s * 0.35, 0.28, -0.75], [s * 0.19, 0.16, -0.12]]), M.accent);
  }
  part(head, cbox(0.26, 0.1, 0.26, { f: { x: 0.5 } }), M.sub, [0, -0.05, 0.28]);
  part(head, cbox(0.34, 0.24, 0.3, { k: { x: 0.8, y: 0.8 } }), M.sub, [0, 0.1, -0.33]);
  part(head, cyl(0.008, 0.008, 0.5, 6), M.metal, [0.1, 0.42, -0.34], [-0.4, 0, -0.1]);

  // ================= 腕（細め）=================
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    const rifle = s < 0;
    const shoulder = J[`shoulder${side}`] = joint(chest, `shoulder${side}`, [s * 1.12, 0.92, -0.05],
      rifle ? [-0.42, 0.12, s * 0.05] : [-0.05, 0, s * 0.14]);
    part(shoulder, cyl(0.25, 0.25, 0.42, 18, "x"), M.metal, [s * 0.04, 0, 0]);
    const pauldron = J[`pauldron${side}`] = joint(shoulder, `pauldron${side}`, [0, 0, 0], rifle ? [0.38, 0, 0] : [0.05, 0, 0]);
    part(pauldron, cbox(0.72, 0.52, 1.15, { t: { x: 0.7, z: 0.72, dx: s * 0.05 }, f: { y: 0.6 }, k: { y: 0.7 }, c: 0.08 }), M.main, [s * 0.3, 0.2, -0.02]);
    part(pauldron, cbox(0.05, 0.03, 0.85), M.accent, [s * 0.46, 0.47, -0.02]);
    part(pauldron, cbox(0.1, 0.62, 1.0, { b: { z: 0.65 }, c: 0.03 }), M.main, [s * 0.66, -0.12, -0.02], [0, 0, s * 0.1]);
    const flank = part(pauldron, cbox(0.04, 0.4, 0.62, { c: 0.012 }), M.sub, [s * 0.72, -0.08, -0.02], [0, 0, s * 0.1]);
    if (s > 0) deco(flank, drawEmblem(pal), 0.34, 0.34, [0.025, 0, 0], [0, Math.PI / 2, 0]);
    else deco(flank, drawText("KST-03", pal.mark, { sub: "LIGHT-WEIGHT BIPED" }), 0.56, 0.26, [-0.025, 0, 0], [0, -Math.PI / 2, 0]);
    // 横へ跳ぶためのクイックブースト（肩の外側）
    addNozzle(pauldron, [s * 0.62, 0.22, -0.2], [0, 0, s * Math.PI / 2], 0.08, 0.18, { group: s > 0 ? "qbPx" : "qbNx" });
    addNozzle(pauldron, [s * 0.3, 0.1, -0.6], [Math.PI / 2 + 0.2, 0, 0], 0.07, 0.18, { group: "main" });

    const upper = J[`upperArm${side}`] = joint(shoulder, `upperArm${side}`, [s * 0.06, -0.12, 0]);
    part(upper, cbox(0.32, 1.25, 0.36), M.frame, [0, -0.66, 0]);
    part(upper, cbox(0.46, 0.82, 0.5, { b: { x: 0.85, z: 0.85 }, c: 0.05 }), M.main, [s * 0.02, -0.66, 0]);
    part(upper, cbox(0.08, 0.55, 0.34, { c: 0.02 }), M.sub, [s * 0.25, -0.66, 0]);

    const elbow = J[`elbow${side}`] = joint(upper, `elbow${side}`, [0, -1.34, 0], rifle ? [-1.18, 0, 0] : [-0.45, 0, 0]);
    part(elbow, cyl(0.19, 0.19, 0.38, 16, "x"), M.metal, [0, 0, 0]);
    part(elbow, cbox(0.42, 0.38, 0.34, { c: 0.04 }), M.sub, [0, 0.05, -0.2], [0.3, 0, 0]);
    part(elbow, cbox(0.58, 1.3, 0.66, { t: { x: 0.88, z: 0.85 }, b: { x: 0.85, z: 0.9 }, f: { x: 0.8 }, c: 0.06 }), M.main, [0, -0.8, 0.03]);
    part(elbow, cbox(0.12, 1.0, 0.5, { c: 0.03 }), M.sub, [s * 0.33, -0.78, 0.02]);
    part(elbow, cbox(0.4, 0.8, 0.1, { b: { x: 0.8 }, f: { x: 0.75 }, c: 0.025 }), M.main, [0, -0.85, 0.38]);
    part(elbow, cbox(0.5, 0.1, 0.6, { c: 0.025 }), M.frame, [0, -1.46, 0.03]);
    if (!rifle) {
      // 左腕のレーザーブレード: 前腕の外側に付けた発振器。光るのは刃だけで、本体は光らせない
      const unit = J.bladeUnit = joint(elbow, "bladeUnit", [s * 0.44, -0.85, 0.02], [0, 0, 0]);
      part(unit, cbox(0.24, 1.25, 0.4, { t: { z: 0.8 }, c: 0.03 }), M.sub, [0, 0, 0]);
      part(unit, cbox(0.08, 1.05, 0.5, { t: { z: 0.75, dz: -0.04 }, b: { z: 0.85 }, f: { y: 0.8 }, c: 0.02 }), M.main, [s * 0.15, 0.05, 0]);
      part(unit, cbox(0.03, 0.8, 0.05), M.accent, [s * 0.2, 0.05, 0.2]);
      // 放熱フィン
      for (let i = 0; i < 5; i++) part(unit, cbox(0.16, 0.025, 0.34), M.frame, [-s * 0.02, 0.42 - i * 0.09, 0]);
      // 発振器の先端（レンズと締め付けリング）
      part(unit, cyl(0.12, 0.14, 0.22, 16), M.frame, [0, -0.72, 0]);
      part(unit, cyl(0.135, 0.135, 0.05, 16), M.metal, [0, -0.66, 0]);
      part(unit, cyl(0.08, 0.1, 0.06, 16), M.lens, [0, -0.85, 0]);
      for (const z of [-1, 1]) part(unit, cbox(0.05, 0.3, 0.05, { c: 0.01 }), M.metal, [0, -0.78, z * 0.12]);
      const hz = part(unit, cbox(0.02, 0.24, 0.3), M.sub, [s * 0.195, -0.38, 0]);
      deco(hz, drawStripes(pal.accent, "#151515", 4), 0.28, 0.1, [s * 0.011, 0, 0], [0, s * Math.PI / 2, 0]);
      bolts(unit, M.metal, [[s * 0.125, 0.5, 0.12], [s * 0.125, 0.5, -0.12], [s * 0.125, -0.5, 0.12], [s * 0.125, -0.5, -0.12]], 0.025, "x");
      // 刃（発振器の先から前腕の向きへ伸びる）。芯は白、外側は機体の光の色
      const blade = J.blade = joint(unit, "blade", [0, -0.88, 0], [0, 0, 0]);
      const core = part(blade, cyl(0.03, 0.045, 3.3, 10), M.bladeCore, [0, -1.65, 0]);
      const outer = part(blade, lathe([[0.001, 0.05], [0.11, 0], [0.13, -0.4], [0.1, -2.6], [0.05, -3.25], [0.001, -3.45]], 16), M.bladeOuter);
      for (const m of [core, outer]) { m.castShadow = false; m.receiveShadow = false; }
      blade.visible = false;
      J.bladeTip = new THREE.Object3D();
      J.bladeTip.position.set(0, -3.3, 0);
      blade.add(J.bladeTip);
    } else {
      const hz = part(elbow, cbox(0.03, 0.18, 0.45), M.dark, [s * 0.395, -0.45, 0.02]);
      deco(hz, drawStripes(pal.accent, "#151515", 4), 0.45, 0.16, [s * 0.016, 0, 0], [0, s * Math.PI / 2, 0]);
    }

    const wrist = J[`wrist${side}`] = joint(elbow, `wrist${side}`, [0, -1.54, 0], rifle ? [0.1, 0, 0] : [0.05, 0, s * 0.1]);
    buildHand(M, wrist, s, rifle ? 1.25 : 0.6, 0.85);
    if (rifle) {
      const gun = J.rifle = joint(wrist, "rifle", [-s * 0.05, -0.27, 0.02], [Math.PI / 2 - 0.08, 0, 0]);
      J.gunBody = joint(gun, "gunBody");
      buildPulseGun(J.gunBody);
    }
  }

  // ================= 背中（推進器の塊）=================
  const back = J.backpack = joint(chest, "backpack", [0, 0.75, -1.05]);
  part(back, cbox(1.2, 0.95, 0.5, { b: { x: 0.8 }, k: { x: 0.85, y: 0.85 }, c: 0.07 }), M.main, [0, 0.05, -0.15]);
  part(back, cbox(0.7, 0.5, 0.1, { c: 0.025 }), M.sub, [0, 0.12, -0.42]);
  deco(back, drawText("NO STEP", pal.mark, { frame: true }), 0.36, 0.1, [0, 0.42, -0.41], [0, Math.PI, 0]);
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    // メインブースター: V 字に開いた 2 基
    part(back, cbox(0.5, 0.95, 0.65, { k: { x: 0.85, y: 0.8 }, c: 0.05 }), M.sub, [s * 0.4, -0.15, -0.42], [0, 0, s * 0.12]);
    part(back, cbox(0.1, 0.85, 0.85, { c: 0.025 }), M.main, [s * 0.66, -0.15, -0.46], [0, 0, s * 0.12]);
    addNozzle(back, [s * 0.44, -0.52, -0.6], [1.3, 0, s * 0.15], 0.2, 0.55, { big: true, group: "main" });
    trailFrom.push(new THREE.Object3D());
    trailFrom.at(-1).position.set(s * 0.46, -0.62, -0.9);
    back.add(trailFrom.at(-1));
    // 下向きの浮上用
    addNozzle(back, [s * 0.4, -0.7, -0.2], [0.15, 0, s * 0.1], 0.1, 0.2, { group: "lift" });
    // 翼（ブーストとホバーで後ろへ開く）
    const wing = J[`wing${side}`] = joint(back, `wing${side}`, [s * 0.62, 0.35, -0.3], [0.35, 0, s * 0.55]);
    part(wing, cbox(0.07, 0.36, 1.5, { k: { y: 0.3, dy: 0.12 }, f: { y: 0.8 }, c: 0.02 }), M.main, [0, 0, -0.45]);
    part(wing, cbox(0.06, 0.16, 0.5), M.accent, [s * 0.015, 0.06, -0.8]);
    part(wing, cbox(0.08, 0.18, 0.5, { c: 0.02 }), M.sub, [0, -0.12, -0.1]);
    addNozzle(wing, [0, -0.12, -1.0], [1.45, 0, 0], 0.06, 0.16, { group: "main" });
  }

  // 露出した配線
  // パルスガン → 背中の発電機（太い電源ケーブル）と右の前腕
  cab({ obj: J.gunBody, pos: [0.25, 0.42, -0.2], dir: [1, 0.2, -0.4] }, { obj: back, pos: [-0.5, -0.62, 0.05], dir: [-0.6, -0.8, 0.4] }, { r: 0.065, sag: 0.45, tension: 0.35, segs: 28 });
  // ブレードの発振器 → 左の上腕
  cab({ obj: J.bladeUnit, pos: [0, 0.6, -0.14], dir: [0, 1, -0.3] }, { obj: J.upperArmL, pos: [0.22, -0.95, -0.22], dir: [0.2, -1, -0.2] }, { r: 0.04, sag: 0.15, mat: M.cable });
  cab({ obj: J.gunBody, pos: [0.19, 0.25, 0.55], dir: [1, -0.3, 0] }, { obj: J.elbowR, pos: [0.3, -1.2, 0.2], dir: [0.6, -0.4, 0.4] }, { r: 0.035, sag: 0.2, mat: M.cable });
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    // 首
    cab({ obj: chest, pos: [s * 0.16, 1.3, -0.3], dir: [0, 1, -0.3] }, { obj: J.head, pos: [s * 0.12, -0.02, -0.42], dir: [0, -1, -0.3] }, { r: 0.03, sag: 0.15, plug: true });
    // 腰
    cab({ obj: chest, pos: [s * 0.4, 0.18, -0.6], dir: [s * 0.2, -1, -0.3] }, { obj: pelvis, pos: [s * 0.3, 0.3, -0.42], dir: [0, 1, -0.4] }, { r: 0.04, sag: 0.25, mat: s > 0 ? M.rubber : M.cable });
    // 股関節
    cab({ obj: pelvis, pos: [s * 0.38, -0.05, -0.36], dir: [s * 0.3, -1, -0.4] }, { obj: J[`hip${side}`], pos: [s * 0.12, -0.55, -0.24], dir: [0, 1, -0.5] }, { r: 0.032, sag: 0.2 });
    // 膝の裏
    cab({ obj: J[`hip${side}`], pos: [s * 0.18, -1.75, -0.22], dir: [0, -1, -0.4] }, { obj: J[`knee${side}`], pos: [s * 0.18, -0.4, -0.3], dir: [0, 1, -0.4] }, { r: 0.034, sag: 0.2, mat: M.cable });
    // 肘の裏
    cab({ obj: J[`upperArm${side}`], pos: [0, -1.05, -0.2], dir: [0, -1, -0.4] }, { obj: J[`elbow${side}`], pos: [0, -0.3, -0.3], dir: [0, 1, -0.4] }, { r: 0.028, sag: 0.18 });
  }

  // バッテリー式のパルスガン。光る部品は使わず、放熱板・配線・注意書きで見せる
  function buildPulseGun(g) {
    // 銃の座標系: 銃身が +z、上が +y、握る位置が原点
    part(g, cbox(0.14, 0.4, 0.2, { b: { dz: -0.07 }, c: 0.025 }), M.frame, [0, -0.06, 0]);
    part(g, cbox(0.18, 0.06, 0.34), M.frame, [0, -0.04, 0.2]);
    // 機関部
    part(g, cbox(0.36, 0.46, 1.35, { f: { y: 0.8 }, k: { y: 0.9 }, c: 0.04 }), M.sub, [0, 0.33, 0.25]);
    part(g, cbox(0.38, 0.15, 0.95, { c: 0.03 }), M.main, [0, 0.6, 0.2]);
    for (const t of [-1, 1]) {
      part(g, cbox(0.04, 0.3, 0.8, { c: 0.012 }), M.main, [t * 0.19, 0.34, 0.35]);
      bolts(g, M.metal, [[t * 0.215, 0.46, 0.02], [t * 0.215, 0.46, 0.68], [t * 0.215, 0.22, 0.02], [t * 0.215, 0.22, 0.68]], 0.018, "x");
    }
    part(g, cbox(0.39, 0.025, 0.4), M.accent, [0, 0.44, 0.7]);
    // 放熱板つきの銃身
    part(g, cbox(0.24, 0.24, 1.45, { c: 0.03 }), M.frame, [0, 0.33, 1.6]);
    for (let i = 0; i < 7; i++) part(g, cbox(0.4, 0.4, 0.035, { c: 0.008 }), M.frame, [0, 0.33, 1.05 + i * 0.13]);
    part(g, cbox(0.3, 0.1, 0.9, { c: 0.02 }), M.sub, [0, 0.52, 1.45]);
    // 銃口: 四角い放射器と 4 本の電極
    part(g, cbox(0.34, 0.34, 0.32, { f: { x: 0.85, y: 0.85 }, c: 0.03 }), M.sub, [0, 0.33, 2.45]);
    part(g, cbox(0.22, 0.22, 0.05), M.dark, [0, 0.33, 2.62]);
    for (const [x, y] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) part(g, cbox(0.05, 0.05, 0.45, { c: 0.01 }), M.metal, [x * 0.12, 0.33 + y * 0.12, 2.75]);
    // 照準器
    part(g, cbox(0.16, 0.16, 0.42, { c: 0.025 }), M.frame, [0, 0.76, 0.25]);
    part(g, cyl(0.05, 0.05, 0.04, 12, "z"), M.lens, [0, 0.76, 0.47]);
    // バッテリーの差し込み口（後ろの下）
    part(g, cbox(0.42, 0.12, 0.82, { c: 0.02 }), M.frame, [0, 0.07, -0.48]);
    part(g, cbox(0.44, 0.06, 0.1), M.metal, [0, 0.02, -0.06]);
    const bat = J.battery = joint(g, "battery", [0, -0.17, -0.48]);
    bat.add(makeBattery());
    // 骨組みだけの銃床
    for (const t of [-1, 1]) part(g, cbox(0.04, 0.06, 0.62), M.frame, [t * 0.1, 0.42, -0.65]);
    part(g, cbox(0.24, 0.42, 0.08, { c: 0.02 }), M.rubber, [0, 0.33, -0.98]);
    part(g, cbox(0.04, 0.32, 0.04), M.frame, [0, 0.28, -0.92]);
    // 配線の差し込み口の台
    part(g, cbox(0.1, 0.16, 0.26, { c: 0.02 }), M.frame, [0.2, 0.42, -0.2]);
  }

  return {
    thigh: THIGH, shin: SHIN, pelvisY: PELVIS_Y, makeBattery,
    muzzle: [0, 0.33, 3.0],
    palm: [0, -0.42, 0],
    vent: { pos: [0.12, 0.25, 0], dir: [1, 0.4, 0] },
    // 単眼がレールの上を左右に動く
    animate({ time, h, fire }) {
      J.monoEye.position.x = fire ? 0 : Math.sin(time * 0.9) * 0.15 * (1 - h * 0.6) + Math.sin(time * 3.7) * 0.02;
    },
    onPalette(p) { M.glass.emissive.set(p.eye); },
  };
}

function drawEmblem(pal) {
  return (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2, r = w * 0.44;
    // 菱形の中に翼を広げた鳥
    ctx.fillStyle = "#151515";
    ctx.beginPath();
    ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = w * 0.035;
    ctx.stroke();
    ctx.fillStyle = pal.mark === "#2a2d31" ? "#e9e6dc" : pal.mark;
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.15);
    ctx.lineTo(cx + r * 0.7, cy - r * 0.35);
    ctx.lineTo(cx + r * 0.25, cy + r * 0.05);
    ctx.lineTo(cx, cy + r * 0.55);
    ctx.lineTo(cx - r * 0.25, cy + r * 0.05);
    ctx.lineTo(cx - r * 0.7, cy - r * 0.35);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = pal.accent;
    ctx.beginPath();
    ctx.arc(cx, cy - r * 0.08, r * 0.09, 0, Math.PI * 2);
    ctx.fill();
  };
}
