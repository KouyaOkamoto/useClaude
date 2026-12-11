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
import { nozzleFactory, updateNozzles, makePiston, aimPistons, buildHand, legIK, createDust, createHoverDrive, createTrail, createExhaust, nozzleExits, createSwordTrail, makeCable, updateCables, reachIK } from "./mech.js";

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
  let pal = PALETTES[palette] || PALETTES.falcon;
  const M = makeMaterials(pal);
  const root = new THREE.Group();
  root.name = "kestrel";
  const J = {};
  const trailFrom = [];
  const nz = { flames: [], heats: [] };
  const addNozzle = nozzleFactory(M, nz);
  const pistons = [];
  const cables = [];
  const decals = [];
  const deco = (...a) => { const d = decal(...a); decals.push(d); return d; };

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

  // root（動かない）→ rig（ホバー移動で位置と向きが変わる）→ body（足の裏を地面に合わせる）→ pelvis
  const rig = J.rig = joint(root, "rig");
  const body = joint(rig, "body");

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

  // ===== 演出: 光弾・発射炎・地面の照り返し・砂ぼこり =====
  const muzzle = new THREE.Group();
  muzzle.position.set(0, 0.33, 3.0);
  J.gunBody.add(muzzle);
  const flash = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8), M.boltCore);
  flash.visible = false;
  muzzle.add(flash);
  const flashLight = new THREE.PointLight(new THREE.Color(pal.glow), 0, 16, 2);
  muzzle.add(flashLight);
  const shots = [];
  for (let i = 0; i < 8; i++) {
    const g = new THREE.Group();
    const outer = new THREE.Mesh(cyl(0.1, 0.1, 2.6, 10, "z"), M.bolt);
    const inner = new THREE.Mesh(cyl(0.04, 0.04, 2.2, 8, "z"), M.boltCore);
    g.add(outer, inner);
    g.visible = false;
    g.userData = { v: new THREE.Vector3(), life: 0 };
    g.name = "bolt";
    root.add(g);
    shots.push(g);
  }
  let boltNext = 0;
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(7, 7), M.groundGlow);
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = 0.03;
  glow.renderOrder = 1;
  glow.name = "groundGlow";
  root.add(glow);
  const dust = createDust(root, 110);
  // クイックブーストの噴射の軌跡（背中の 2 基から）
  const trails = trailFrom.map(() => createTrail(root, { width: 0.32, color: pal.glow, life: 0.45 }));
  // ブレードを振った跡
  const swordTrail = createSwordTrail(root, { color: pal.glow });
  const lastTip = new THREE.Vector3();
  // 噴射口から出る粒子（光る粒と火花）
  const exhaust = createExhaust(root, { count: 1600, sparks: 400, color: pal.glow });
  const exits = [];
  // リロード: 捨てたバッテリーと、左手で運ぶバッテリー（どちらも root の座標で動かす）
  const dropped = [];
  for (let i = 0; i < 3; i++) {
    const g = makeBattery();
    g.visible = false;
    g.userData = { v: new THREE.Vector3(), w: new THREE.Vector3(), life: 0 };
    root.add(g);
    dropped.push(g);
  }
  let dropNext = 0;
  const carried = makeBattery();
  carried.visible = false;
  root.add(carried);
  const palm = new THREE.Object3D();
  palm.position.set(0, -0.42, 0);
  J.wristL.add(palm);

  // 露出した配線
  const cab = (a, b, o) => makeCable(M, cables, root, a, b, o);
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

  // ===== 足の裏を y = 0 に =====
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(body);
  body.position.y -= box.min.y;
  const bodyY = body.position.y;
  root.updateMatrixWorld(true);
  const restAnkle = {};
  for (const side of ["L", "R"]) restAnkle[side] = body.worldToLocal(J[`ankle${side}`].getWorldPosition(new THREE.Vector3()));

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

    // ---------------- 動き ----------------
  const drive = createHoverDrive({ maxSpeed: 26, accel: 34, turnRate: 3.6, arena: 70, dashSpeed: 80, bdSpeed: 46, bdAccel: 40, bdTurn: 2 });
  const state = {
    boost: 0, boostTarget: 0, idle: true,
    hover: 0, hoverTarget: 0,
    walk: 0, walkTarget: 0, phase: 0,
    fire: false, fireTimer: 0, recoil: 0, flashT: 0, charge: 0,
    lean: new THREE.Vector2(), leanV: new THREE.Vector2(), legLag: new THREE.Vector2(), legLagV: new THREE.Vector2(),
    bounce: 0, bounceV: 0, twist: 0, twistV: 0, qbBurst: 0, landBurst: 0, bd: 0, bdIgnite: 0, blade: false, hitStop: 0, meleeBurst: 0, meleeK: 0, brace: 0, prevVy: 0, dustAcc: 0,
    ammo: 10, reloadT: -1,
  };
  const CLIP = 10, RELOAD = 2.5;
  const STRIDE = 2.2, CYCLE = 1.5, DUTY = 0.6, LIFT = 0.5, CROUCH = 0.3;
  const api = { speed: 0, position: drive.pos, velocity: drive.vel, shake: 0 };
  const setRot = (j, dx = 0, dy = 0, dz = 0) => {
    const b = j.userData.base;
    j.rotation.set(b.x + dx, b.y + dy, b.z + dz);
  };
  const smooth = q => q * q * (3 - 2 * q);
  const mix = THREE.MathUtils.lerp;
  const lv = new THREE.Vector3(), la = new THREE.Vector3();
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();

  function footPath(side, p) {
    const rest = restAnkle[side];
    if (p < DUTY) return { z: rest.z + STRIDE * (0.5 - p / DUTY), y: rest.y, pitch: 0 };
    const q = (p - DUTY) / (1 - DUTY);
    return { z: rest.z + STRIDE * (-0.5 + smooth(q)), y: rest.y + LIFT * Math.sin(Math.PI * q), pitch: -0.35 * Math.sin(Math.PI * q) };
  }

  function fireShot() {
    state.ammo--;
    state.recoil = 1;
    state.flashT = 0.07;
    state.charge = 0;
    root.updateMatrixWorld(true);
    const b = shots[boltNext];
    boltNext = (boltNext + 1) % shots.length;
    const from = muzzle.getWorldPosition(new THREE.Vector3());
    const ahead = J.gunBody.localToWorld(new THREE.Vector3(0, 0.3, 10)).sub(from).normalize();
    root.worldToLocal(from);
    ahead.applyQuaternion(root.getWorldQuaternion(new THREE.Quaternion()).invert());
    b.position.copy(from).addScaledVector(ahead, 1.3);
    b.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), ahead);
    b.userData.v.copy(ahead).multiplyScalar(140).add(drive.vel);
    b.userData.life = 0.45;
    b.visible = true;
  }

  // クイックブースト: 一瞬で一直線に飛び、体をバネのようにしならせ、噴いたノズルから粒子をはじけさせる
  const qbDir = new THREE.Vector3();
  function quickBoost(x, z) {
    if (state.hover < 0.5) return;
    drive.quickBoost(x, z);
    drive.local(drive.dashDir, qbDir);
    // 上体は飛ぶ向きへ突っ込み、脚は置いていかれる
    state.leanV.x += qbDir.z * 9;
    state.leanV.y += -qbDir.x * 9;
    state.legLagV.x += qbDir.z * 14;
    state.legLagV.y += -qbDir.x * 14;
    state.twistV += qbDir.x * 7;
    state.bounceV -= 3;
    state.qbBurst = 1;
    api.shake = 1.4;
    const near = Math.max(0, 1 - drive.pos.y / 6);
    for (let i = 0; i < 40 * near; i++) {
      const a = Math.random() * Math.PI * 2;
      const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(7 + Math.random() * 7);
      out.addScaledVector(drive.dashDir, -6);
      dust.spawn(new THREE.Vector3(drive.pos.x + Math.cos(a) * 1.2, 0.3, drive.pos.z + Math.sin(a) * 1.2), out, 2.2, 1.3);
    }
  }

  // 噴射の粒子: ふだんは少しだけ。クイックブーストは噴いたノズルから一気に、踏ん張り中は足から多めに
  const inherit = new THREE.Vector3(), jitter = new THREE.Vector3(), sparkDir = new THREE.Vector3();
  const ventPos = new THREE.Vector3(), ventDir = new THREE.Vector3(), rootInv = new THREE.Matrix4();
  function emitExhaust(dt, levels, brace) {
    if (state.hover < 0.05 && state.boost < 0.05) { state.qbBurst = 0; state.landBurst = 0; state.bdIgnite = 0; exhaust.update(dt); return; }
    const bd = state.bd;
    nozzleExits(nz, root, exits);
    const bursting = drive.bursting();
    inherit.copy(drive.vel).multiplyScalar(0.5);
    inherit.y = drive.vy * 0.5;
    jitter.copy(drive.vel).multiplyScalar(dt);
    jitter.y = drive.vy * dt;
    for (const x of exits) {
      const g = x.e.group, L = Math.min(1.6, levels[g] ?? 0);
      if (L < 0.05) continue;
      const qb = g.startsWith("qb") || (g === "main" && bursting);
      const w = x.e.exit / 0.2;                                  // 口の大きさ（大きいノズルほど多く太く）
      // ふだんの噴射（少量）
      let rate = L * (x.e.big ? 18 : 5);
      if (g === "lift" || g === "calf") rate += brace * 50;
      if (g === "main") rate += bd * (x.e.big ? 45 : 10);
      if (bursting && qb) rate = L * 110 * Math.max(0.5, w);
      exhaust.emit(x.pos, x.dir, rate * dt, "hot", {
        speed: bursting && qb ? [24, 40] : g === "main" && bd > 0.3 ? [16, 28] : [8, 15], spread: bursting && qb ? 0.22 : 0.1,
        life: bursting && qb ? [0.2, 0.45] : [0.12, 0.28], size: 0.07 + 0.16 * w, inherit, jitter,
      });
      exhaust.emit(x.pos, x.dir, (bursting && qb ? L * 40 : L * 0.8 + brace * 8) * dt, "spark", {
        speed: [10, 24], spread: 0.35, life: [0.4, 0.9], size: 0.09, inherit, jitter,
      });
      // クイックブーストを噴いた瞬間: 口から広がる光の粒と火花をまとめて出す
      if (state.qbBurst && qb && L > 0.5) {
        exhaust.emit(x.pos, x.dir, 40 * Math.max(0.6, w), "hot", { speed: [18, 45], spread: 0.5, life: [0.15, 0.4], size: 0.1 + 0.2 * w, inherit });
        exhaust.emit(x.pos, x.dir, 14, "spark", { speed: [14, 32], spread: 0.6, life: [0.5, 1.1], size: 0.1, inherit });
      }
      // 斬るときのスラスター: 噴いた瞬間にはじける
      if (state.meleeBurst && g === melee.thrust) {
        exhaust.emit(x.pos, x.dir, 18, "hot", { speed: [14, 30], spread: 0.35, life: [0.12, 0.3], size: 0.12, inherit });
        exhaust.emit(x.pos, x.dir, 6, "spark", { speed: [10, 24], spread: 0.5, life: [0.4, 0.8], size: 0.09, inherit });
      }
      // ブーストダッシュの点火: 背中のノズルから
      if (state.bdIgnite && g === "main") {
        exhaust.emit(x.pos, x.dir, 30 * Math.max(0.5, w), "hot", { speed: [16, 36], spread: 0.4, life: [0.15, 0.4], size: 0.1 + 0.2 * w, inherit });
        exhaust.emit(x.pos, x.dir, 8 * Math.max(0.5, w), "spark", { speed: [12, 28], spread: 0.5, life: [0.5, 1], size: 0.1, inherit });
      }
      // 着地: 足裏のノズルから火花が散る
      if (state.landBurst && g === "lift") {
        sparkDir.copy(x.dir).setY(Math.min(-0.2, x.dir.y)).normalize();
        exhaust.emit(x.pos, sparkDir, 8 + state.landBurst * 18, "spark", { speed: [6, 18], spread: 1.1, life: [0.4, 0.9], size: 0.1 });
      }
    }
    // 振り終わってから構えを解くまで、ブレードの放熱フィンから排気を少し出す
    if (melee.hit) {
      const d = SLASH[melee.hit - 1];
      if (melee.t > d.swing[1] + 0.04) {
        J.bladeUnit.updateMatrixWorld(true);
        ventPos.set(0.12, 0.25, 0).applyMatrix4(J.bladeUnit.matrixWorld);
        root.worldToLocal(ventPos);
        ventDir.set(1, 0.4, 0).transformDirection(J.bladeUnit.matrixWorld);
        ventDir.transformDirection(rootInv.copy(root.matrixWorld).invert());
        exhaust.emit(ventPos, ventDir, 40 * dt, "hot", { speed: [1.5, 3.5], spread: 0.5, life: [0.35, 0.7], size: 0.06 });
      }
    }
    state.qbBurst = 0;
    state.landBurst = 0;
    state.bdIgnite = 0;
    state.meleeBurst = 0;
    exhaust.update(dt);
  }

  // ブーストダッシュ: 押している間ずっと背中を全開にして速く飛ぶ。点火の瞬間は背中から粒がはじける
  function setBoostDash(v) {
    const on = !!v && state.hover > 0.5;
    if (on && !drive.boostDash) {
      state.bdIgnite = 1;
      // 点火の勢いで一気に加速する（向きの入力がなければ前へ）
      tmp.copy(drive.want);
      if (tmp.lengthSq() < 0.01) tmp.set(Math.sin(drive.yaw), 0, Math.cos(drive.yaw));
      drive.vel.addScaledVector(tmp.normalize(), 14);
      state.leanV.x += 4;
      state.legLagV.x += 6;
      state.bounceV -= 1.2;
      api.shake = Math.max(api.shake, 0.6);
    }
    drive.boostDash = on;
  }

  function reload() {
    if (state.reloadT < 0 && !melee.hit) state.reloadT = 0;
  }

  // ---------------- 近接攻撃（レーザーブレード） ----------------
  // 1 段目は左上から右下へ袈裟に、続けて入力すると 2 段目で右から左へ横に払う。
  // 動きのメリハリ: ゆっくり溜めてほぼ止まる → 一瞬で振り抜く（いちばん速いところで時間をほぼ止める＝ヒットストップ）
  //                → 少し行き過ぎて戻る → ゆっくり構えを解く。
  // 関節は腰 → 肩 → 肘 → 手首の順に少しずつ遅れて動き、ムチのようにしなる。
  // キー: { t: 時刻, v: [肩の前後, 肩の開き, 肘, 腰のひねり, 手首（刃の返し）], e: そこまでの動き方 }
  //   e = "wind"（速く入ってほぼ止まるまで減速）/ "swing"（振り抜き）/ "over"（行き過ぎ）/ "smooth"
  const SLASH = [
    {
      len: 0.8, swing: [0.22, 0.32], hit: 0.28, thrust: "qbPx",
      keys: [
        { t: 0, v: [0, 0, 0, 0, 0] },
        { t: 0.22, v: [-1.95, 1.35, -0.75, 0.55, -0.35], e: "wind" },
        { t: 0.32, v: [-1.15, -0.62, 0, -0.62, 0.35], e: "swing" },
        { t: 0.4, v: [-1.08, -0.78, 0.06, -0.72, 0.42], e: "over" },
        { t: 0.52, v: [-1.2, -0.68, -0.05, -0.64, 0.3], e: "smooth" },
        { t: 0.8, v: [0, 0, 0, 0, 0], e: "smooth" },
      ],
    },
    {
      len: 0.78, swing: [0.16, 0.26], hit: 0.22, thrust: "qbNx",
      keys: [
        { t: 0, v: [-1.2, -0.68, -0.05, -0.64, 0.3] },
        { t: 0.16, v: [-1.4, -0.92, -0.15, -0.86, 0.45], e: "wind" },
        { t: 0.26, v: [-1.5, 0.8, 0, 0.4, -0.35], e: "swing" },
        { t: 0.34, v: [-1.53, 0.96, 0.04, 0.48, -0.42], e: "over" },
        { t: 0.46, v: [-1.48, 0.85, -0.1, 0.4, -0.3], e: "smooth" },
        { t: 0.78, v: [0, 0, 0, 0, 0], e: "smooth" },
      ],
    },
  ];
  // 関節ごとの遅れ（秒）: 腰が先に回り始め、肩・肘・手首（刃先）が順に遅れて追いつく
  const LAG = [0.025, 0.035, 0.055, 0, 0.07];
  const EASE = {
    wind: q => 1 - Math.pow(1 - q, 4),
    swing: q => q * q * (3 - 2 * q),
    over: q => 1 - (1 - q) * (1 - q),
    smooth: q => q * q * (3 - 2 * q),
  };
  const melee = { hit: 0, t: 0, queued: false, pose: [0, 0, 0, 0, 0], lunged: false, struck: false, thrustT: 0, thrust: "" };
  function slash() {
    if (state.reloadT >= 0) return;
    if (!melee.hit) startHit(1);
    else if (melee.hit === 1 && melee.t > 0.12) melee.queued = true;
  }
  function startHit(n) {
    melee.hit = n;
    melee.t = 0;
    melee.queued = false;
    melee.lunged = false;
    melee.struck = false;
  }
  function sampleChannel(def, t, j) {
    const k = def.keys;
    if (t <= 0) return k[0].v[j];
    let i = 0;
    while (i < k.length - 2 && t > k[i + 1].t) i++;
    const a = k[i], b = k[i + 1];
    const q = Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)));
    return a.v[j] + (b.v[j] - a.v[j]) * EASE[b.e](q);
  }
  /** 毎フレーム: 時間を進め、腕の姿勢・刃の伸び・踏み込み・ヒットストップを決める。戻り値は刃の伸び (0..1) */
  function updateMelee(dt) {
    melee.thrustT = Math.max(0, melee.thrustT - dt);
    if (!melee.hit) return 0;
    melee.t += dt;
    // 2 段目の入力があれば、1 段目の振り抜きが収まったところでつなぐ
    if (melee.hit === 1 && melee.queued && melee.t >= 0.52 + LAG[4]) startHit(2);
    const d = SLASH[melee.hit - 1];
    if (melee.t >= d.len) { melee.hit = 0; return 0; }
    for (let j = 0; j < 5; j++) melee.pose[j] = sampleChannel(d, melee.t - LAG[j], j);
    // 振り始め: 前へクイックブーストで踏み込み、肩・腰のスラスターを短く噴いて「推力で腕を振る」
    // （浮いていないときはクイックブーストできないので、上体だけ前へ突っ込む）
    if (!melee.lunged && melee.t > d.swing[0] - 0.03) {
      melee.lunged = true;
      melee.thrust = d.thrust;
      melee.thrustT = 0.14;
      state.meleeBurst = 1;
      if (state.hover > 0.5) quickBoost(Math.sin(drive.yaw), Math.cos(drive.yaw));
      else state.leanV.x += 3.5;
      state.twistV += melee.hit === 1 ? -5 : 5;
    }
    // 刃がいちばん速いところでヒットストップ（時間をほぼ止めて画面を揺らす）
    if (!melee.struck && melee.t >= d.hit) {
      melee.struck = true;
      state.hitStop = HITSTOP;
      api.shake = Math.max(api.shake, 0.9);
    }
    // 刃: 構え始めに伸び、戻すときに縮む
    const t = melee.t;
    // 2 段目は刃を出したままつなぐ
    const grow = melee.hit === 2 ? 1 : Math.min(1, Math.max(0, t / 0.07));
    return grow * Math.min(1, Math.max(0, (d.len - 0.06 - t) / 0.12));
  }
  const HITSTOP = 0.065, HITSTOP_SCALE = 0.05;

  // リロードの流れ（秒）: 捨てる → 左手で腰の予備を取る → 銃の下から差し込む → 腕を戻す
  const rackPos = new THREE.Vector3(), sockPos = new THREE.Vector3(), handTarget = new THREE.Vector3();
  const rackQ = new THREE.Quaternion(), sockQ = new THREE.Quaternion(), rootQ = new THREE.Quaternion();
  const up = new THREE.Vector3(), saved = [new THREE.Quaternion(), new THREE.Quaternion()];
  const ease = q => q <= 0 ? 0 : q >= 1 ? 1 : q * q * (3 - 2 * q);
  function updateReload(dt) {
    if (state.reloadT < 0) return 0;
    const r0 = state.reloadT;
    state.reloadT += dt;
    const r = state.reloadT;
    // 0.05 秒: 空のバッテリーを落とす
    if (r0 < 0.05 && r >= 0.05) {
      const d = dropped[dropNext];
      dropNext = (dropNext + 1) % dropped.length;
      J.battery.updateMatrixWorld(true);
      J.battery.matrixWorld.decompose(d.position, d.quaternion, d.scale);
      root.updateMatrixWorld(true);
      root.worldToLocal(d.position);
      d.quaternion.premultiply(root.getWorldQuaternion(rootQ).invert());
      d.scale.setScalar(1);
      d.userData.v.copy(drive.vel).multiplyScalar(0.6).add(new THREE.Vector3(Math.random() - 0.5, -1.5, Math.random() - 0.5));
      d.userData.w.set(Math.random() * 6 - 3, Math.random() * 4 - 2, Math.random() * 6 - 3);
      d.userData.life = 10;
      d.visible = true;
      J.battery.visible = false;
    }
    // 0.8 秒: 予備をつかむ
    if (r0 < 0.8 && r >= 0.8) {
      J.spare.visible = false;
      carried.visible = true;
    }
    // 1.9 秒: 差し込み完了。腰の架台に次の予備が出てくる
    if (r0 < 1.9 && r >= 1.9) {
      carried.visible = false;
      J.battery.visible = true;
      J.spare.visible = true;
      state.ammo = CLIP;
    }
    if (r >= RELOAD) {
      state.reloadT = -1;
      J.spare.position.y = -0.4;
      return 0;
    }
    // 予備が下から押し上げられて出てくる
    J.spare.position.y = -0.4 - (r > 1.9 ? 0.25 * (1 - ease((r - 1.9) / 0.4)) : 0);
    // 左腕の IK
    const w = r < 1.9 ? ease((r - 0.1) / 0.55) : 1 - ease((r - 1.9) / 0.55);
    root.updateMatrixWorld(true);
    J.spare.getWorldPosition(rackPos);
    J.spare.getWorldQuaternion(rackQ);
    J.battery.getWorldPosition(sockPos);
    J.battery.getWorldQuaternion(sockQ);
    const toSock = ease((r - 0.85) / 0.7);          // 腰 → 銃の下
    const insert = 1 - ease((r - 1.55) / 0.3);       // 下から差し込む
    const upR = up.set(0, 1, 0).applyQuaternion(rackQ).clone();
    const upS = up.set(0, 1, 0).applyQuaternion(sockQ).clone();
    const atRack = rackPos.clone().addScaledVector(upR, 0.32);
    const atSock = sockPos.clone().addScaledVector(upS, -0.3 - 0.45 * insert);
    handTarget.lerpVectors(atRack, atSock, toSock);
    const chain = [{ j: J.elbowL, hinge: "x", min: -2.4, max: 0 }, { j: J.shoulderL }];
    saved[0].copy(J.elbowL.quaternion);
    saved[1].copy(J.shoulderL.quaternion);
    reachIK(chain, palm, handTarget, 10);
    J.elbowL.quaternion.slerpQuaternions(saved[0], J.elbowL.quaternion, w);
    J.shoulderL.quaternion.slerpQuaternions(saved[1], J.shoulderL.quaternion, w);
    // 運んでいるバッテリーは手のひらに付いていき、向きを腰から銃へ変えていく
    if (carried.visible) {
      root.updateMatrixWorld(true);
      const hand = palm.getWorldPosition(new THREE.Vector3());
      const q = rackQ.clone().slerp(sockQ, toSock);
      const offs = up.set(0, 1, 0).applyQuaternion(q).multiplyScalar(-0.3 + 0.55 * toSock);
      carried.position.copy(hand).add(offs);
      carried.quaternion.copy(q);
      root.worldToLocal(carried.position);
      carried.quaternion.premultiply(root.getWorldQuaternion(rootQ).invert());
    }
    // 右腕: 銃を少し下げて左へ傾け、差し込み口を見せる
    return Math.sin(Math.PI * Math.min(1, r / RELOAD));
  }

  function update(time, dt = 1 / 60) {
    dt = Math.min(dt, 0.05);
    // ヒットストップ中は機体の時間をほぼ止める（実時間で HITSTOP 秒）
    if (state.hitStop > 0) {
      state.hitStop -= dt;
      dt *= HITSTOP_SCALE;
    }
    const k = rate => Math.min(1, dt * rate);
    if (state.hover < 0.5) drive.boostDash = false;
    state.bd += ((drive.boostDash ? 1 : 0) - state.bd) * Math.min(1, dt * 6);
    state.boost += (state.boostTarget - state.boost) * k(4);
    state.hover += (state.hoverTarget - state.hover) * k(state.hoverTarget > state.hover ? 2.2 : 1.6);
    state.walk += ((state.hover > 0.05 ? 0 : state.walkTarget) - state.walk) * k(2.5);
    const b = state.boost, h = state.hover, w = state.walk;
    const t = state.idle ? time : 0;
    const breathe = Math.sin(t * 1.3) * (1 - w) * (1 - h);

    // --- ホバー移動 ---
    drive.update(dt, h);
    rig.position.set(drive.pos.x, drive.pos.y, drive.pos.z);
    // 上下の動き: 落ちる勢いを打ち消している間は踏ん張る。着地したら沈み込む
    const vAcc = (drive.vy - state.prevVy) / Math.max(dt, 1e-4);
    state.prevVy = drive.vy;
    const braceT = drive.braking || (drive.vy < -1 && vAcc > 8) ? 1 : 0;
    state.brace += (braceT - state.brace) * k(braceT > state.brace ? 14 : 5);
    const brace = state.brace * h;
    const climbK = Math.max(0, drive.vy) / drive.climb * h;
    const fallK = Math.max(0, -drive.vy) / drive.fallMax * h * (1 - state.brace);
    const ground = Math.max(0, 1 - drive.pos.y / 10);
    if (drive.landed > 0) {
      const f = Math.min(1, drive.landed / 25);
      state.bounceV -= 2 + f * 7;
      api.shake = Math.max(api.shake, 0.3 + f * 1.1);
      state.landBurst = f;
      for (let i = 0; i < 10 + f * 30; i++) {
        const a = Math.random() * Math.PI * 2;
        const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(5 + Math.random() * 8 * f);
        dust.spawn(new THREE.Vector3(drive.pos.x + Math.cos(a), 0.3, drive.pos.z + Math.sin(a)), out, 1.8 + f, 1.2);
      }
      drive.landed = 0;
    }
    if (brace > 0.05) api.shake = Math.max(api.shake, brace * 0.25);
    rig.rotation.y = drive.yaw;
    drive.local(drive.vel, lv);
    drive.local(drive.acc, la);
    const speed = Math.hypot(lv.x, lv.z);
    const sp = speed / drive.maxSpeed;
    // 前後の加速で前のめり / のけぞり、横の加速で内側へ傾く
    const leanX = THREE.MathUtils.clamp(lv.z * 0.006 + la.z * 0.007, -0.25, 0.32) * h - brace * 0.16 + climbK * 0.04;
    const leanZ = THREE.MathUtils.clamp(-(lv.x * 0.005 + la.x * 0.008), -0.3, 0.3) * h;
    // バネ: 目標の傾きへ引っぱられ、行き過ぎて揺り戻す
    state.leanV.x += ((leanX - state.lean.x) * 90 - state.leanV.x * 9) * dt;
    state.leanV.y += ((leanZ - state.lean.y) * 90 - state.leanV.y * 9) * dt;
    state.lean.x += state.leanV.x * dt;
    state.lean.y += state.leanV.y * dt;
    state.legLagV.x += (-state.legLag.x * 70 - state.legLagV.x * 7) * dt;
    state.legLagV.y += (-state.legLag.y * 70 - state.legLagV.y * 7) * dt;
    state.legLag.x += state.legLagV.x * dt;
    state.legLag.y += state.legLagV.y * dt;
    state.bounceV += (-state.bounce * 60 - state.bounceV * 8) * dt;
    state.twistV += (-state.twist * 80 - state.twistV * 8) * dt;
    state.twist += state.twistV * dt;
    state.bounce += state.bounceV * dt;
    api.shake *= Math.exp(-dt * 5);

    // --- 歩行の位相 ---
    if (w > 0.001) state.phase = (state.phase + dt / CYCLE) % 1;
    api.speed = w * STRIDE / (DUTY * CYCLE);
    const gait = 2 * Math.PI * state.phase;
    const bob = Math.cos(gait * 2) * 0.08;

    // 浮いている高さ（ゆっくり上下にゆらぐ）
    const float = h * (0.55 + Math.sin(time * 2.1) * 0.06 + Math.sin(time * 5.3) * 0.02);
    body.position.y = bodyY + float + state.bounce * 0.12 * h;
    pelvis.position.set(Math.sin(gait) * 0.1 * w, PELVIS_Y + breathe * 0.02 + b * 0.04 - w * (CROUCH + bob), 0);
    pelvis.rotation.set(state.lean.x, Math.sin(gait) * 0.08 * w + state.twist * 0.25, state.lean.y - Math.sin(gait) * 0.03 * w);

    // --- 脚 ---
    for (const side of ["L", "R"]) {
      const s = side === "L" ? 1 : -1;
      const hip = J[`hip${side}`], knee = J[`knee${side}`], ankle = J[`ankle${side}`], toe = J[`toe${side}`];
      setRot(hip, b * 0.12 - breathe * 0.02);
      setRot(knee, -b * 0.2 + breathe * 0.04);
      setRot(ankle, b * 0.2 - breathe * 0.02);
      toe.rotation.x = 0;
      if (w > 0.001) {
        const p = (state.phase + (side === "L" ? 0 : 0.5)) % 1;
        const f = footPath(side, p);
        const ik = legIK(pelvis.position.y - 0.12, pelvis.position.z, f.y, f.z, THIGH, SHIN);
        hip.rotation.x = mix(hip.rotation.x, ik.hip, w);
        knee.rotation.x = mix(knee.rotation.x, ik.knee, w);
        ankle.rotation.x = mix(ankle.rotation.x, ik.ankle + f.pitch, w);
        const push = p > DUTY - 0.12 && p < DUTY + 0.08 ? Math.sin(Math.PI * (p - (DUTY - 0.12)) / 0.2) : 0;
        toe.rotation.x = -push * 0.45 * w;
        ankle.rotation.x += push * 0.35 * w;
        hip.rotation.y = -pelvis.rotation.y;
      } else hip.rotation.y = 0;
      if (h > 0.001) {
        // ホバー中: 膝を曲げてつま先を下げる。左右で少し違う形にして、速いほど脚を後ろへ流す
        const pose = side === "L" ? { hip: -0.48, knee: 0.95, ankle: 0.42 } : { hip: -0.22, knee: 0.62, ankle: 0.36 };
        // 前へ進むほど脚を後ろへ流す。後ろへ進むときは脚を前へ振らず、膝を曲げてたたむ（速さで上限）
        const fwd = Math.max(0, lv.z) / drive.maxSpeed, back = Math.min(1, Math.max(0, -lv.z) / drive.maxSpeed);
        const trail = Math.min(0.25, fwd * 0.25);
        const sway = Math.sin(time * 1.7 + s) * 0.04;
        hip.rotation.x = mix(hip.rotation.x, pose.hip + trail - back * 0.08 + sway, h);
        knee.rotation.x = mix(knee.rotation.x, pose.knee + trail * 0.6 + back * 0.3, h);
        ankle.rotation.x = mix(ankle.rotation.x, pose.ankle + trail * 0.3 + back * 0.1, h);
        hip.rotation.z = mix(hip.rotation.z, hip.userData.base.z + s * 0.08 + THREE.MathUtils.clamp(lv.x * 0.012, -0.3, 0.3), h);
        // 踏ん張り: 腿を前へ上げて膝を深く曲げる / 上昇: 脚を伸ばす / 降下: 少し脚を浮かせる
        hip.rotation.x += -brace * (side === "L" ? 0.4 : 0.3) + climbK * 0.12 - fallK * 0.06;
        knee.rotation.x += brace * 0.75 - climbK * 0.25 + fallK * 0.18;
        ankle.rotation.x += brace * 0.3 - climbK * 0.05;
        // 脚の遅れ: 前へ飛ぶときは脚が後ろへ流れる。後ろへ飛ぶときは脚を前へ振り上げず、膝を軽く曲げて受ける
        const lagF = Math.max(0, state.legLag.x), lagB = Math.max(0, -state.legLag.x);
        // 前へ飛ぶときも脚は流しすぎない: 遅れの振れに上限を付け、上体の前のめりの分は股で少し戻す
        hip.rotation.x += (Math.min(0.25, lagF * 0.4) - lagB * 0.15) * h * (side === "L" ? 1 : 0.8);
        hip.rotation.x -= Math.max(0, state.lean.x) * 0.8 * h;
        hip.rotation.z += state.legLag.y * h;
        knee.rotation.x += (Math.min(0.3, lagF * 0.3) + lagB * 0.45) * h;
        ankle.rotation.x -= lagB * 0.2 * h;
      } else hip.rotation.z = hip.userData.base.z;
      setRot(J[`skirt${side}`], Math.min(0, hip.rotation.x + 0.22) * 0.5, 0, s * 0.12 * h);
      J[`skirt${side}`].rotation.z += s * Math.max(0, s * la.x) * 0.01 * h;
    }

    // --- 腕・胴・頭 ---
    const armSwing = Math.sin(gait + Math.PI) * w;
    // 斬っている間は、速さで腕が後ろへ流れる分を消す（クイックブーストの勢いで刃の位置が下がらないように）
    state.meleeK += ((melee.hit ? 1 : 0) - state.meleeK) * Math.min(1, dt * 14);
    const free = 1 - state.meleeK;
    setRot(J.shoulderL, (-breathe * 0.015 + armSwing * 0.22 + h * (0.25 + sp * 0.35) - fallK * 0.3) * free, 0, (h * 0.18 + b * 0.1 + fallK * 0.3 + brace * 0.2) * free);
    setRot(J.elbowL, (-Math.max(0, armSwing) * 0.25 - h * 0.25) * free);
    // 近接攻撃の腕の姿勢を重ねる
    const bladeLen = updateMelee(dt);
    const mp = melee.pose;
    if (melee.hit) {
      J.shoulderL.rotation.x += mp[0];
      J.shoulderL.rotation.z += mp[1];
      J.elbowL.rotation.x += mp[2];
      // 手首の返し: 刃の角度が最後にひねられる
      J.bladeUnit.rotation.z = mp[4];
      J.wristL.rotation.z = J.wristL.userData.base.z + mp[4] * 0.6;
    } else {
      J.bladeUnit.rotation.z = 0;
      J.wristL.rotation.z = J.wristL.userData.base.z;
    }
    const bladeShow = Math.max(bladeLen, state.blade ? 1 : 0);
    J.blade.visible = bladeShow > 0.01;
    J.blade.scale.set(1, Math.max(0.01, bladeShow), 1);
    M.bladeOuter.opacity = 0.45 + Math.random() * 0.15;
    setRot(J.shoulderR, -breathe * 0.015 + bob * 0.2 * w - state.lean.x * 0.6, 0, -b * 0.1);
    setRot(J.elbowR, state.recoil * 0.12);
    // リロード中は撃たない
    if (state.fire && state.ammo <= 0) reload();
    root.updateMatrixWorld(true);
    const rl = updateReload(dt);
    if (rl > 0) {
      J.elbowR.rotation.x += rl * 0.3;
      J.shoulderR.rotation.y += rl * 0.25;
      J.rifle.rotation.z = rl * 0.5;
    } else J.rifle.rotation.z = 0;
    setRot(J.waist, breathe * 0.012 - b * 0.06 + w * 0.05 - state.lean.x * 0.3, Math.sin(t * 0.37) * 0.04 * (1 - w) * (1 - h) - Math.sin(gait) * 0.1 * w + (melee.hit ? mp[3] : 0));
    setRot(J.chest, -b * 0.04 - state.recoil * 0.015);
    const look = state.fire || w > 0.5 || h > 0.5 ? 0 : 1;
    const scan = (Math.sin(t * 0.5) * 0.35 + Math.sin(t * 1.7) * 0.05) * look;
    setRot(J.head, Math.sin(t * 0.8) * 0.05 * look + w * 0.06 - state.lean.x * 0.5, scan - drive.dash * lv.x * 0.02);
    // 単眼がレールの上を左右に動く
    J.monoEye.position.x = state.fire ? 0 : Math.sin(time * 0.9) * 0.15 * (1 - h * 0.6) + Math.sin(time * 3.7) * 0.02;
    // 翼を開く
    for (const side of ["L", "R"]) {
      const s = side === "L" ? 1 : -1;
      setRot(J[`wing${side}`], -0.25 * Math.max(b, h) - sp * 0.15, 0, s * 0.35 * Math.max(b, h));
    }

    // --- 噴射 ---
    const fwdThrust = Math.max(0, la.z) / drive.accel;
    const dashL = drive.dash / drive.dashTime;
    const dashLocal = drive.local(drive.dashDir, tmp);
    const spike = dashL > 0.75 ? 1.6 : dashL * 1.6;
    const levels = {
      main: Math.max(b, h * (0.25 + sp * 0.7 + fwdThrust * 0.6) * (1 - fallK * 0.4) + dashL * Math.max(0, dashLocal.z) * 1.4 + climbK * 0.25 + brace * 0.4 + state.bd * 0.4),
      lift: Math.max(b * 0.4, h * (0.75 + Math.sin(time * 9) * 0.05) * (1 - fallK * 0.6) + brace * 1.0 + climbK * 0.5),
      calf: Math.max(b * 0.7, h * (0.35 + sp * 0.5) * (1 - fallK * 0.5) + brace * 0.9 + climbK * 0.4),
      qbPx: spike * Math.max(0, -dashLocal.x) + h * Math.max(0, -la.x) * 0.05,
      qbNx: spike * Math.max(0, dashLocal.x) + h * Math.max(0, la.x) * 0.05,
      qbPz: spike * Math.max(0, -dashLocal.z) + h * Math.max(0, -la.z) / drive.accel * 0.8,
    };
    // 斬るときの肩・腰のスラスター
    if (melee.thrustT > 0) levels[melee.thrust] = Math.max(levels[melee.thrust], 1.5 * Math.min(1, melee.thrustT / 0.06));
    updateNozzles(nz, levels);
    emitExhaust(dt, levels, brace);
    M.flameOuter.uniforms.uOpacity.value = 0.85;
    M.flameInner.uniforms.uOpacity.value = 0.9;

    // 地面の照り返しと砂ぼこり
    glow.position.set(rig.position.x, 0.03, rig.position.z);
    M.groundGlow.opacity = (h * 0.55 * (0.9 + Math.random() * 0.2) + dashL * 0.6) * ground;
    state.dustAcc += dt * h * (10 + sp * 26 + dashL * 40) * ground * ground;
    root.updateMatrixWorld(true);
    while (state.dustAcc > 1) {
      state.dustAcc -= 1;
      const side = Math.random() < 0.5 ? "L" : "R";
      const foot = J[`ankle${side}`].getWorldPosition(tmp);
      root.worldToLocal(foot);
      const ang = Math.random() * Math.PI * 2;
      const out = new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang)).multiplyScalar(3 + Math.random() * 4);
      out.addScaledVector(drive.vel, -0.15);
      dust.spawn(new THREE.Vector3(foot.x, 0.4, foot.z), out, 1.6, 1.1);
    }
    dust.update(dt);
    // 噴射の軌跡: 一直線に飛んでいる間は濃く、滑っている間に薄れる
    const trailK = drive.bursting() ? 1 : Math.max(dashL * 0.8, state.bd * 0.4);
    for (let i = 0; i < trails.length; i++) {
      root.worldToLocal(trailFrom[i].getWorldPosition(tmp));
      trails[i].push(tmp, trailK, dt);
    }
    // ブレードを振り抜いている間だけ、刃の跡を残す
    // 刃先の速さで太さと明るさを決める: 振り抜きの最速区間でいちばん太く明るく、残心でスッと細く消える
    root.worldToLocal(J.blade.getWorldPosition(tmp));
    root.worldToLocal(J.bladeTip.getWorldPosition(tmp2));
    const tipSpeed = melee.hit && dt > 1e-5 ? tmp2.distanceTo(lastTip) / dt : 0;
    lastTip.copy(tmp2);
    // 跡は振り抜きのあたりだけ（溜めの動きでは残さない）
    const sd = melee.hit ? SLASH[melee.hit - 1] : null;
    const inSwing = sd && melee.t > sd.swing[0] - 0.03 && melee.t < sd.swing[1] + 0.12;
    const swingK = inSwing ? Math.min(1, Math.max(0, (tipSpeed - 20) / 60)) : 0;
    tmp.lerp(tmp2, 0.12 + (1 - swingK) * 0.6);
    swordTrail.push(tmp, tmp2, swingK, dt);

    // --- 射撃 ---
    if (state.fire && state.reloadT < 0 && state.ammo > 0) {
      state.fireTimer -= dt;
      state.charge = Math.min(1, state.charge + dt * 3);
      if (state.fireTimer <= 0) {
        fireShot();
        state.fireTimer += 0.4;
      }
    } else {
      state.fireTimer = 0;
      state.charge *= Math.exp(-dt * 3);
    }
    state.recoil *= Math.exp(-dt * 12);
    J.gunBody.position.z = -0.18 * state.recoil;
    state.flashT -= dt;
    flash.visible = state.flashT > 0;
    flash.scale.setScalar(0.8 + Math.random() * 0.6);
    flashLight.intensity = flash.visible ? 35 : 0;
    for (const bl of shots) {
      const u = bl.userData;
      if (u.life <= 0) continue;
      u.life -= dt;
      bl.position.addScaledVector(u.v, dt);
      if (u.life <= 0) bl.visible = false;
    }

    for (const d of dropped) {
      const u = d.userData;
      if (u.life <= 0) continue;
      u.life -= dt;
      u.v.y -= 9.8 * dt;
      d.position.addScaledVector(u.v, dt);
      d.rotation.x += u.w.x * dt;
      d.rotation.y += u.w.y * dt;
      d.rotation.z += u.w.z * dt;
      if (d.position.y < 0.2) {
        d.position.y = 0.2;
        u.v.y *= -0.25;
        u.v.x *= 0.5;
        u.v.z *= 0.5;
        u.w.multiplyScalar(0.4);
        // 倒れて横になる
        d.rotation.x *= 0.8;
        d.rotation.z *= 0.8;
      }
      if (u.life < 1) d.scale.setScalar(Math.max(0.01, u.life));
      if (u.life <= 0) d.visible = false;
    }

    root.updateMatrixWorld(true);
    aimPistons(pistons);
    updateCables(cables);
  }

  function setPalette(name) {
    pal = PALETTES[name] || pal;
    M.main.color.set(pal.main);
    M.sub.color.set(pal.sub);
    M.accent.color.set(pal.accent);
    M.frame.color.set(pal.frame);
    M.eye.emissive.set(pal.eye);
    M.glass.emissive.set(pal.eye);
    M.lamp.emissive.set(pal.accent);
    exhaust.setColor(pal.glow);
    for (const h of nz.heats) h.mesh.material.emissive.set(pal.glow);
    M.flameOuter.uniforms.uColor.value.set(pal.glow);
    M.bolt.color.set(pal.glow);
    M.groundGlow.color.set(pal.glow);
    flashLight.color.set(pal.glow);
    for (const t of trails) t.mesh.material.uniforms.uColor.value.set(pal.glow);
    swordTrail.setColor(pal.glow);
    M.bladeOuter.color.set(pal.glow).multiplyScalar(1.3);
    const light = new THREE.Color(pal.main).getHSL({}).l < 0.5;
    for (const d of decals) d.material.color.set(light ? "#ffffff" : "#cfcfcf");
  }

  update(0);
  // getter を値にせずそのまま写す（Object.assign だと呼んだ時点の値で固まる）
  return Object.defineProperties(api, Object.getOwnPropertyDescriptors({
    object: root,
    joints: J,
    materials: M,
    meta,
    update,
    setPalette,
    setBoost(v) { state.boostTarget = v ? 1 : 0; },
    /** 噴射の火花を出すかどうか（ゲームでは損傷の演出に取っておけるように） */
    setSparks: exhaust.setSparks,
    setIdle(v) { state.idle = !!v; },
    setWalk(v) { state.walkTarget = v ? 1 : 0; },
    setFire(v) { state.fire = !!v; },
    setHover(v) { state.hoverTarget = v ? 1 : 0; if (!v) drive.steer(0, 0); },
    get hovering() { return state.hover > 0.5; },
    steer: drive.steer,
    /** 上下の操作: rise = 上昇（押している間）, hold = 高度を保つ（押している間）。どちらもなければ降りる */
    setLift: drive.lift,
    /** 地面からの高さ (m) と上下の速さ */
    get altitude() { return drive.pos.y; },
    get climbRate() { return drive.vy; },
    quickBoost,
    /** ブーストダッシュ（押している間 true）。向きは steer、入力がなければ前へ */
    setBoostDash,
    /** ブーストダッシュの強さ (0..1)。カメラの演出に使う */
    get boostDashing() { return state.bd; },
    reload,
    /** 近接攻撃: 呼ぶとブレードで斬る。振っている間にもう一度呼ぶと 2 段目につなぐ */
    slash,
    get slashing() { return melee.hit > 0; },
    /** ブレードを出しっぱなしにする（眺める用） */
    setBlade(v) { state.blade = !!v; },
    /** 残りの弾数と、1 本のバッテリーで撃てる数 */
    get ammo() { return state.ammo; },
    clip: CLIP,
    /** 機体の向き（y 軸まわりの角度） */
    get heading() { return drive.yaw; },
    /** 演出用のメッシュ（書き出し時に外したいもの） */
    /** クイックブーストの残り (1 → 0)。カメラの演出に使う */
    get dash() { return drive.dash / drive.dashTime; },
    /** 動き回れる広さ（中心からの半径 m） */
    arena: drive.arena,
    effects: [...nz.flames.map(f => f.fl), flash, ...shots, glow, exhaust.points, exhaust.lines, carried, ...dropped, ...dust.sprites, ...trails.map(t => t.mesh), J.blade, swordTrail.mesh],
  }));
}

function glowTexture() {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 128;
  const c = cv.getContext("2d");
  const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.35, "rgba(255,255,255,.35)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  c.fillStyle = g;
  c.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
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
