// STRIDER Mk-II — STRIDER（第一号）を作り直した改良型。全高およそ 9 m、単位はメートル。
//
// 第一号からの主な違い
//   - 塗装: 角の塗装ハゲ・パネルライン・傷（paint.js）
//   - 造形: 装甲を重ねて継ぎ目を作る。頭・足・背中を作り込み、脚に関節へ追従する油圧シリンダー
//   - 動き: 足が地面に吸い付く歩行（2 関節の IK）、射撃（反動・発射炎・薬莢）、ブーストで背中の装甲が開く
//
//   import { createStriderMk2 } from "../../models/strider-mk2.js";
//   const robot = createStriderMk2({ palette: "gunmetal" });
//   scene.add(robot.object);
//   robot.update(time, dt);            // 毎フレーム
//   robot.setWalk(true);               // その場で歩く（前へ進む速さは robot.speed m/s）
//   robot.setFire(true);               // ライフルを撃つ
import * as THREE from "three";
import { cbox, hull, cyl, lathe, part, joint, decal, vents, bolts, drawStripes, drawText } from "./kit.js";
import { paint, flameMaterial } from "./paint.js";

export const meta = {
  id: "strider-mk2",
  name: "STRIDER Mk-II",
  subtitle: "中量二脚の人型兵器・改良型",
  description: "第一号を作り直した改良型。装甲の継ぎ目と塗装のハゲ、関節に追従する油圧シリンダー。足が地面をとらえて歩き、ライフルを撃つ。",
  height: 9,
};

export const PALETTES = {
  gunmetal: { label: "ガンメタル", main: "#5e656c", sub: "#33383d", accent: "#d4a531", frame: "#1c1e21", eye: "#ff4b2b", glow: "#79c8ff", mark: "#e9e4d6" },
  desert:   { label: "砂漠",       main: "#a1916f", sub: "#5c5545", accent: "#c4532a", frame: "#24221e", eye: "#ffb02b", glow: "#ffc27a", mark: "#2a2620" },
  arctic:   { label: "白",         main: "#d0d3d6", sub: "#6e757c", accent: "#2c74c9", frame: "#202326", eye: "#35e2ff", glow: "#8fe4ff", mark: "#25292d" },
  crimson:  { label: "深紅",       main: "#6e1d20", sub: "#2b292c", accent: "#d9d9d6", frame: "#18171a", eye: "#ffd23a", glow: "#ff8a5c", mark: "#e8e4dc" },
  olive:    { label: "オリーブ",   main: "#505b3d", sub: "#2c3026", accent: "#d9762b", frame: "#1b1c18", eye: "#7dff6a", glow: "#a8f0ff", mark: "#e2e0cf" },
  night:    { label: "夜間迷彩",   main: "#2a2e35", sub: "#17191d", accent: "#8a2be2", frame: "#0e0f11", eye: "#c86bff", glow: "#b98cff", mark: "#9aa0a8" },
};

function makeMaterials(p) {
  const std = (color, metalness, roughness, extra = {}) =>
    new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });
  return {
    main: paint(std(p.main, 0.4, 0.48), { grime: 1, wear: 1, panel: 0.62 }),
    sub: paint(std(p.sub, 0.45, 0.5), { grime: 0.8, wear: 0.8, panel: 0.5 }),
    accent: paint(std(p.accent, 0.25, 0.5), { grime: 0.8, wear: 1 }),
    frame: paint(std(p.frame, 0.75, 0.45), { grime: 0.6, wear: 0.5, bare: "#6d7276" }),
    metal: std("#a3a9ae", 0.95, 0.26),
    piston: std("#d4d8dc", 1, 0.12),
    dark: std("#0c0d0e", 0.5, 0.65),
    rubber: std("#141414", 0.1, 0.85),
    lens: std("#050608", 0.95, 0.06),
    glass: std("#0d1a22", 0.9, 0.05, { emissive: new THREE.Color(p.eye), emissiveIntensity: 0.12 }),
    eye: std("#000000", 0, 0.3, { emissive: new THREE.Color(p.eye), emissiveIntensity: 5 }),
    lamp: std("#000000", 0, 0.3, { emissive: new THREE.Color(p.accent), emissiveIntensity: 2 }),
    heat: std("#000000", 0, 0.5, { emissive: new THREE.Color(p.glow), emissiveIntensity: 0.4 }),
    nozzle: std("#3a3b3d", 0.95, 0.38, { side: THREE.DoubleSide }),
    brass: std("#b8893a", 1, 0.3),
    flameOuter: flameMaterial(p.glow, "#ffffff", 2.2),
    flameInner: flameMaterial("#ffffff", "#ffffff", 3.0),
    blade: new THREE.MeshBasicMaterial({ color: p.glow, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false }),
    flash: new THREE.MeshBasicMaterial({ map: flashTexture(), color: "#ffd9a0", transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  };
}

// 脚の長さ（関節の間）
const THIGH = 2.2, SHIN = 2.3;
const PELVIS_Y = 5.0;

export function createStriderMk2({ palette = "gunmetal" } = {}) {
  let pal = PALETTES[palette] || PALETTES.gunmetal;
  const M = makeMaterials(pal);
  const root = new THREE.Group();
  root.name = "strider-mk2";
  const J = {};
  const flames = [];
  const nozzleHeat = [];
  const decals = [];
  const pistons = [];
  const flaps = [];
  const deco = (...a) => { const d = decal(...a); decals.push(d); return d; };

  // ================= 腰 =================
  const body = joint(root, "body");
  const pelvis = J.pelvis = joint(body, "pelvis", [0, PELVIS_Y, 0]);
  part(pelvis, cbox(1.2, 0.5, 0.9, { b: { x: 0.8 } }), M.frame, [0, 0.05, 0]);
  part(pelvis, cbox(1.06, 0.34, 0.86, { t: { x: 0.85 } }), M.sub, [0, 0.38, 0]);
  part(pelvis, cbox(0.5, 0.2, 0.2), M.frame, [0, 0.36, 0.46]);
  // 前垂れ（2 枚重ね）
  part(pelvis, cbox(0.66, 0.78, 0.26, { b: { x: 0.45 }, f: { x: 0.85 }, c: 0.05 }), M.main, [0, -0.12, 0.52], [-0.12, 0, 0]);
  part(pelvis, cbox(0.4, 0.5, 0.12, { b: { x: 0.5 }, f: { x: 0.6 }, c: 0.03 }), M.sub, [0, -0.12, 0.68], [-0.12, 0, 0]);
  part(pelvis, cbox(0.12, 0.04, 0.04), M.lamp, [0, 0.12, 0.72], [-0.12, 0, 0]);
  // 尻（2 枚重ね）
  part(pelvis, cbox(0.92, 0.62, 0.3, { b: { x: 0.7 }, c: 0.05 }), M.main, [0, 0.0, -0.55], [0.18, 0, 0]);
  part(pelvis, cbox(0.6, 0.36, 0.1, { b: { x: 0.7 } }), M.sub, [0, -0.02, -0.72], [0.18, 0, 0]);
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    part(pelvis, cyl(0.2, 0.2, 0.5, 16, "x"), M.metal, [s * 0.5, -0.12, 0]);
    // 腰の側面装甲。腿の動きに半分だけ付いていく
    const skirt = J[`skirt${side}`] = joint(pelvis, `skirt${side}`, [s * 0.72, 0.15, 0], [0, 0, s * 0.18]);
    part(skirt, cbox(0.22, 0.95, 1.05, { b: { z: 0.7, dz: -0.05 }, c: 0.05 }), M.main, [s * 0.12, -0.38, 0]);
    part(skirt, cbox(0.1, 0.62, 0.66, { b: { z: 0.8 }, c: 0.025 }), M.sub, [s * 0.26, -0.4, -0.04]);
    part(skirt, cbox(0.05, 0.035, 0.6), M.accent, [s * 0.25, 0.0, -0.02]);
    bolts(skirt, M.metal, [[s * 0.24, 0.0, 0.34], [s * 0.24, 0.0, -0.38]], 0.025, "x");
  }

  // ================= 脚 =================
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    const hip = J[`hip${side}`] = joint(pelvis, `hip${side}`, [s * 0.62, -0.15, 0], [-0.24, 0, s * 0.06]);
    // 腿: 骨格がのぞき、前と外側を装甲で覆う
    part(hip, cyl(0.25, 0.25, 0.44, 18, "x"), M.frame, [0, 0, 0]);
    part(hip, cbox(0.4, 2.0, 0.46), M.frame, [0, -1.1, -0.04]);
    part(hip, cbox(0.62, 1.5, 0.5, { t: { x: 1.05 }, b: { x: 0.78 }, f: { x: 0.72 }, c: 0.06 }), M.main, [s * 0.02, -0.9, 0.22]);
    part(hip, cbox(0.42, 0.9, 0.18, { b: { x: 0.7 }, f: { x: 0.6 }, c: 0.03 }), M.sub, [0, -0.85, 0.5], [0.05, 0, 0]);
    part(hip, cbox(0.03, 0.7, 0.03), M.accent, [s * 0.2, -0.82, 0.48], [0.05, 0, -s * 0.03]);
    part(hip, cbox(0.18, 1.55, 0.86, { b: { z: 0.8 }, c: 0.05 }), M.main, [s * 0.32, -0.98, -0.02]);
    part(hip, cbox(0.08, 1.1, 0.6, { c: 0.02 }), M.sub, [s * 0.43, -0.95, -0.05]);
    vents(hip, M, 0.42, 0.36, 4, [s * 0.475, -1.3, -0.05], [0, s * Math.PI / 2, 0]);
    part(hip, cbox(0.48, 0.3, 0.6, { c: 0.05 }), M.sub, [0, -0.12, 0.0]);
    // 腿の裏: シリンダーの根元
    part(hip, cbox(0.24, 0.3, 0.26), M.frame, [0, -0.45, -0.36]);

    // 膝
    const knee = J[`knee${side}`] = joint(hip, `knee${side}`, [0, -THIGH, 0], [0.5, 0, 0]);
    part(knee, cyl(0.27, 0.27, 0.5, 20, "x"), M.metal, [0, 0, 0]);
    for (const t of [-1, 1]) part(knee, cyl(0.32, 0.32, 0.12, 20, "x"), M.frame, [t * 0.3, 0, 0]);
    part(knee, cyl(0.12, 0.12, 0.05, 12, "x"), M.metal, [s * 0.37, 0, 0]);
    part(knee, cyl(0.04, 0.04, 0.06, 8, "x"), M.lamp, [s * 0.38, 0, 0]);
    // 膝当て（前と上へ尖る 2 枚重ね）
    part(knee, cbox(0.68, 0.9, 0.55, { t: { x: 0.7, z: 0.55, dz: 0.2 }, f: { x: 0.78 }, c: 0.07 }), M.main, [0, 0.12, 0.32]);
    part(knee, cbox(0.36, 0.55, 0.14, { t: { x: 0.5 }, f: { x: 0.55 }, c: 0.03 }), M.sub, [0, 0.05, 0.62], [-0.2, 0, 0]);
    // すね
    part(knee, cbox(0.48, 2.1, 0.55), M.frame, [0, -1.15, -0.05]);
    part(knee, cbox(0.74, 1.75, 0.86, { t: { x: 1.1, z: 1.12, dz: -0.03 }, b: { x: 0.85, z: 0.8 }, c: 0.07 }), M.main, [0, -1.2, -0.06]);
    part(knee, cbox(0.62, 1.3, 0.26, { b: { x: 0.72 }, f: { x: 0.5 }, c: 0.04 }), M.main, [0, -1.0, 0.45], [-0.07, 0, 0]);
    part(knee, cbox(0.4, 0.46, 0.08, { b: { x: 0.6 } }), M.sub, [0, -1.47, 0.55], [-0.07, 0, 0]);
    part(knee, cbox(0.06, 0.16, 0.04), M.lamp, [s * 0.16, -0.42, 0.58], [-0.07, 0, 0]);
    part(knee, cbox(0.14, 1.25, 0.66, { c: 0.035 }), M.sub, [s * 0.43, -1.12, -0.1]);
    vents(knee, M, 0.46, 0.4, 4, [s * 0.505, -1.45, -0.1], [0, s * Math.PI / 2, 0]);
    part(knee, cbox(0.1, 0.5, 0.5, { c: 0.02 }), M.main, [-s * 0.4, -1.0, -0.05]);
    // ふくらはぎ: スラスター
    part(knee, cbox(0.64, 1.2, 0.52, { b: { z: 0.75, dz: 0.06 }, c: 0.06 }), M.main, [0, -1.0, -0.6]);
    part(knee, cbox(0.42, 0.7, 0.08, { c: 0.02 }), M.sub, [0, -0.95, -0.87]);
    part(knee, cbox(0.4, 0.1, 0.4), M.dark, [0, -1.63, -0.58]);
    addNozzle(knee, [0, -1.68, -0.6], [0.35, 0, 0], 0.13, 0.35);
    deco(knee, drawText("CAUTION", pal.mark, { sub: "JET BLAST", frame: true }), 0.34, 0.17, [0, -0.85, -0.912], [0, Math.PI, 0]);
    // すねの上: シリンダーの先
    part(knee, cbox(0.22, 0.26, 0.24), M.frame, [0, -0.42, -0.42]);
    pistons.push(makePiston(hip, [0, -0.45, -0.42], knee, [0, -0.42, -0.5], 0.09));

    // 足首と足
    const ankle = J[`ankle${side}`] = joint(knee, `ankle${side}`, [0, -SHIN, 0], [-0.26, 0, -s * 0.06]);
    part(ankle, cyl(0.22, 0.22, 0.46, 16, "x"), M.metal, [0, 0, 0]);
    for (const t of [-1, 1]) part(ankle, cbox(0.1, 0.48, 0.52, { t: { z: 0.6 }, c: 0.03 }), M.main, [t * 0.33, -0.05, 0]);
    part(ankle, cbox(0.6, 0.42, 0.6, { t: { x: 0.8, z: 0.8 } }), M.sub, [0, -0.12, 0.02]);
    part(ankle, cbox(0.78, 0.36, 1.3, { t: { x: 0.7, z: 0.7, dz: 0.08 }, f: { y: 0.75, x: 0.85 }, c: 0.06 }), M.main, [0, -0.36, 0.2]);
    part(ankle, cbox(0.3, 0.14, 0.9, { f: { x: 0.6 }, c: 0.03 }), M.sub, [0, -0.17, 0.32], [0.1, 0, 0]);
    // つま先は 2 段
    const toe = J[`toe${side}`] = joint(ankle, `toe${side}`, [0, -0.45, 0.78]);
    part(toe, cbox(0.8, 0.26, 0.6, { f: { y: 0.35, dy: -0.06, x: 0.65 }, t: { z: 0.75, dz: -0.06 }, c: 0.04 }), M.main, [0, 0.02, 0.28]);
    part(toe, cbox(0.4, 0.06, 0.4, { f: { x: 0.6 } }), M.sub, [0, 0.13, 0.25], [0.12, 0, 0]);
    part(toe, cbox(0.62, 0.1, 0.3, { f: { x: 0.6, y: 0.6 } }), M.frame, [0, -0.05, 0.5]);
    part(toe, cbox(0.66, 0.1, 0.6, { f: { x: 0.65 }, c: 0.03 }), M.rubber, [0, -0.11, 0.24]);
    part(toe, cyl(0.1, 0.1, 0.7, 12, "x"), M.frame, [0, 0, 0]);
    // かかと（後ろへ張り出す蹴爪）
    part(ankle, cbox(0.6, 0.36, 0.55, { t: { z: 0.6, dz: 0.08 }, k: { x: 0.7, y: 0.6, dy: -0.06 }, c: 0.05 }), M.sub, [0, -0.38, -0.6]);
    part(ankle, cbox(0.7, 0.1, 1.45, { c: 0.03 }), M.rubber, [0, -0.56, 0.08]);
  }

  // ================= 胴 =================
  const waist = J.waist = joint(pelvis, "waist", [0, 0.45, 0], [0.2, 0, 0]);
  for (let i = 0; i < 4; i++) part(waist, cbox(0.92 - i * 0.03, 0.14, 0.72 - i * 0.03, { c: 0.04 }), M.frame, [0, 0.1 + i * 0.16, 0]);
  part(waist, cyl(0.26, 0.26, 0.72, 14), M.metal, [0, 0.35, -0.05]);
  for (const s of [-1, 1]) part(waist, cyl(0.05, 0.05, 0.6, 8), M.piston, [s * 0.38, 0.35, -0.22]);
  const chest = J.chest = joint(waist, "chest", [0, 0.65, 0]);
  // 胸の芯（内側の暗い塊）
  part(chest, cbox(2.05, 1.3, 1.5, { b: { x: 0.66, z: 0.8 }, f: { x: 0.86 }, c: 0.1 }), M.sub, [0, 0.75, -0.05]);
  // 胸の装甲: 左右 2 枚を V 字に合わせ、真ん中に継ぎ目
  for (const s of [-1, 1]) {
    part(chest, cbox(1.08, 0.78, 0.6, { f: { y: 0.66, dy: -0.06, x: 0.84 }, b: { x: 0.8, dx: -s * 0.06 }, l: s > 0 ? { z: 0.9 } : {}, r: s < 0 ? { z: 0.9 } : {}, c: 0.06 }), M.main, [s * 0.55, 1.08, 0.66], [-0.12, s * 0.2, 0]);
    part(chest, cbox(0.6, 0.035, 0.25), M.accent, [s * 0.55, 0.77, 0.92], [-0.12, s * 0.2, 0]);
    part(chest, cyl(0.05, 0.05, 0.05, 10, "z"), M.lens, [s * 0.82, 1.15, 0.96], [-0.45, s * 0.2, 0]);
    // 胸の下の板
    part(chest, cbox(0.78, 0.58, 0.22, { b: { x: 0.7, dx: s * 0.08 }, c: 0.04 }), M.main, [s * 0.4, 0.3, 0.58], [0.25, s * 0.28, 0]);
    part(chest, cbox(0.5, 0.3, 0.1, { b: { x: 0.7 } }), M.sub, [s * 0.42, 0.3, 0.7], [0.25, s * 0.28, 0]);
    // 脇の吸気口
    const intake = part(chest, cbox(0.32, 0.72, 0.95, { f: { y: 0.7 }, c: 0.05 }), M.main, [s * 1.0, 0.72, 0.05]);
    vents(intake, M, 0.62, 0.48, 6, [s * 0.165, 0, 0.02], [0, s * Math.PI / 2, 0]);
  }
  part(chest, cbox(0.26, 0.55, 0.22, { f: { x: 0.5 }, c: 0.03 }), M.frame, [0, 1.1, 1.0], [-0.45, 0, 0]);
  part(chest, cbox(0.1, 0.04, 0.05), M.lamp, [0, 0.92, 1.1], [-0.45, 0, 0]);
  // 襟
  part(chest, cbox(1.55, 0.3, 1.1, { t: { x: 0.85, z: 0.8 }, c: 0.06 }), M.sub, [0, 1.5, -0.12]);
  for (const s of [-1, 1]) {
    part(chest, cbox(0.32, 0.48, 0.82, { t: { z: 0.55, dz: -0.06 }, c: 0.05 }), M.main, [s * 0.54, 1.66, -0.12], [0, 0, -s * 0.22]);
    part(chest, cbox(0.06, 0.3, 0.5, { t: { z: 0.6 } }), M.sub, [s * 0.68, 1.7, -0.12], [0, 0, -s * 0.22]);
  }
  // 背中のジェネレーター
  part(chest, cbox(1.55, 1.15, 0.6, { k: { x: 0.85, y: 0.85 }, c: 0.08 }), M.sub, [0, 0.85, -0.95]);
  vents(chest, M, 0.9, 0.45, 6, [0, 1.15, -1.27], [0, Math.PI, 0]);

  // ================= 頭 =================
  const neck = J.neck = joint(chest, "neck", [0, 1.5, 0.12], [-0.2, 0, 0]);
  part(neck, cyl(0.14, 0.18, 0.4, 12), M.metal, [0, 0.12, 0]);
  for (const s of [-1, 1]) part(neck, cyl(0.035, 0.035, 0.36, 8), M.piston, [s * 0.16, 0.12, -0.08], [0.2, 0, 0]);
  const head = J.head = joint(neck, "head", [0, 0.3, 0]);
  // 兜: 前へ尖る
  part(head, cbox(0.5, 0.36, 0.78, { f: { x: 0.5, y: 0.5, dy: -0.04 }, t: { x: 0.78, z: 0.8, dz: -0.04 }, c: 0.05 }), M.main, [0, 0.14, 0.05]);
  part(head, cbox(0.2, 0.08, 0.55, { f: { x: 0.4 }, c: 0.02 }), M.sub, [0, 0.33, 0.02], [0.08, 0, 0]);
  // バイザー（V 字のガラス）と目
  part(head, cbox(0.44, 0.15, 0.3, { f: { x: 0.55, y: 0.8 }, c: 0.03 }), M.glass, [0, 0.07, 0.36], [0.14, 0, 0]);
  part(head, cbox(0.3, 0.02, 0.04, { c: 0.005 }), M.eye, [0, 0.085, 0.485], [0.14, 0, 0]);
  for (const s of [-1, 1]) {
    for (let k = 0; k < 3; k++) part(head, cyl(0.016, 0.016, 0.04, 8, "z"), M.eye, [s * (0.07 + k * 0.045), 0.04 - k * 0.012, 0.46 - k * 0.03]);
    // 頬当てと側面センサー
    part(head, cbox(0.1, 0.32, 0.52, { f: { y: 0.45 }, t: { z: 0.8 }, c: 0.03 }), M.sub, [s * 0.27, 0.04, 0.06], [0, s * 0.06, 0]);
    part(head, cyl(0.075, 0.075, 0.08, 12, "x"), M.frame, [s * 0.33, 0.13, -0.06]);
    part(head, cyl(0.045, 0.045, 0.09, 12, "x"), M.lens, [s * 0.34, 0.13, -0.06]);
    // 後ろへ流れる角（左右に 1 本ずつ）
    part(head, hull([[s * 0.28, 0.22, 0.05], [s * 0.3, 0.26, -0.05], [s * 0.42, 0.42, -0.55], [s * 0.4, 0.38, -0.55], [s * 0.27, 0.2, -0.08]]), M.accent);
  }
  part(head, cbox(0.3, 0.12, 0.3, { f: { x: 0.55 } }), M.sub, [0, -0.06, 0.3]);
  vents(head, M, 0.2, 0.08, 3, [0, -0.07, 0.455], [0.3, 0, 0]);
  part(head, cbox(0.38, 0.28, 0.32, { k: { x: 0.8, y: 0.8 } }), M.sub, [0, 0.12, -0.33]);
  part(head, cyl(0.01, 0.01, 0.6, 6), M.metal, [-0.12, 0.5, -0.36], [-0.35, 0, 0.12]);

  // ================= 腕 =================
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    const rifle = s < 0;
    const shoulder = J[`shoulder${side}`] = joint(chest, `shoulder${side}`, [s * 1.38, 1.05, -0.05],
      rifle ? [-0.42, 0.12, s * 0.05] : [-0.05, 0, s * 0.16]);
    part(shoulder, cyl(0.3, 0.3, 0.5, 18, "x"), M.metal, [s * 0.05, 0, 0]);
    // 肩の装甲（3 枚重ね）
    const pauldron = J[`pauldron${side}`] = joint(shoulder, `pauldron${side}`, [0, 0, 0], rifle ? [0.38, 0, 0] : [0.05, 0, 0]);
    part(pauldron, cbox(0.95, 0.66, 1.35, { t: { x: 0.76, z: 0.8, dx: s * 0.05 }, f: { y: 0.72 }, k: { y: 0.85 }, c: 0.1 }), M.main, [s * 0.38, 0.22, 0]);
    part(pauldron, cbox(0.6, 0.14, 1.0, { t: { x: 0.8, z: 0.85 }, c: 0.04 }), M.sub, [s * 0.36, 0.6, -0.02]);
    part(pauldron, cbox(0.07, 0.03, 0.9), M.accent, [s * 0.6, 0.57, 0]);
    part(pauldron, cbox(0.14, 0.82, 1.22, { b: { z: 0.72 }, c: 0.04 }), M.main, [s * 0.86, -0.18, 0], [0, 0, s * 0.12]);
    const flank = part(pauldron, cbox(0.05, 0.52, 0.82, { c: 0.015 }), M.sub, [s * 0.94, -0.12, 0], [0, 0, s * 0.12]);
    bolts(flank, M.metal, [[s * 0.03, 0.2, 0.33], [s * 0.03, 0.2, -0.33], [s * 0.03, -0.2, 0.33], [s * 0.03, -0.2, -0.33]], 0.022, "x");
    if (s > 0) deco(flank, drawEmblem(pal), 0.42, 0.42, [0.03, 0, 0], [0, Math.PI / 2, 0]);
    else deco(flank, drawText("STR-07", pal.mark, { sub: "MK-II MID-WEIGHT BIPED" }), 0.66, 0.3, [-0.03, 0, 0], [0, -Math.PI / 2, 0]);
    const front = part(pauldron, cbox(0.58, 0.32, 0.22, { c: 0.04 }), M.sub, [s * 0.4, 0.0, 0.68]);
    if (rifle) deco(front, drawText("07", pal.mark), 0.3, 0.2, [0, 0, 0.111]);
    addNozzle(pauldron, [s * 0.4, 0.1, -0.72], [Math.PI / 2 + 0.15, 0, 0], 0.09, 0.22);

    // 上腕
    const upper = J[`upperArm${side}`] = joint(shoulder, `upperArm${side}`, [s * 0.08, -0.15, 0]);
    part(upper, cbox(0.38, 1.3, 0.42), M.frame, [0, -0.7, 0]);
    part(upper, cbox(0.56, 0.9, 0.6, { b: { x: 0.85, z: 0.85 }, c: 0.06 }), M.main, [s * 0.03, -0.7, 0]);
    part(upper, cbox(0.1, 0.64, 0.42, { c: 0.02 }), M.sub, [s * 0.3, -0.7, 0]);
    part(upper, cbox(0.4, 0.14, 0.5, { c: 0.03 }), M.sub, [0, -1.18, 0]);
    part(upper, cyl(0.04, 0.04, 0.8, 8), M.piston, [-s * 0.22, -0.85, 0.18]);

    // 肘と前腕
    const elbow = J[`elbow${side}`] = joint(upper, `elbow${side}`, [0, -1.42, 0], rifle ? [-1.18, 0, 0] : [-0.38, 0, 0]);
    part(elbow, cyl(0.22, 0.22, 0.44, 16, "x"), M.metal, [0, 0, 0]);
    part(elbow, cbox(0.5, 0.45, 0.4, { c: 0.05 }), M.sub, [0, 0.05, -0.22], [0.3, 0, 0]);
    part(elbow, cbox(0.74, 1.45, 0.82, { t: { x: 0.9, z: 0.85 }, b: { x: 0.86, z: 0.9 }, f: { x: 0.85 }, c: 0.08 }), M.main, [0, -0.88, 0.04]);
    part(elbow, cbox(0.16, 1.15, 0.66, { c: 0.04 }), M.sub, [s * 0.42, -0.85, 0.02]);
    part(elbow, cbox(0.5, 0.95, 0.14, { b: { x: 0.8 }, f: { x: 0.8 }, c: 0.03 }), M.main, [0, -0.92, 0.48]);
    part(elbow, cbox(0.3, 0.5, 0.06), M.sub, [0, -1.0, 0.56]);
    part(elbow, cbox(0.62, 0.12, 0.74, { c: 0.03 }), M.frame, [0, -1.58, 0.04]);
    const hz = part(elbow, cbox(0.04, 0.22, 0.55), M.dark, [s * 0.505, -0.48, 0.02]);
    deco(hz, drawStripes(pal.accent, "#151515", 5), 0.55, 0.2, [s * 0.021, 0, 0], [0, s * Math.PI / 2, 0]);
    if (!rifle) {
      // 左腕のブレード発振器
      part(elbow, cbox(0.3, 1.05, 0.36, { b: { x: 0.8, z: 0.8 }, c: 0.05 }), M.frame, [s * 0.58, -0.85, 0.05]);
      part(elbow, cbox(0.08, 0.7, 0.24, { c: 0.02 }), M.main, [s * 0.74, -0.8, 0.05]);
      part(elbow, cbox(0.18, 0.2, 0.2), M.metal, [s * 0.58, -1.46, 0.05]);
      part(elbow, cyl(0.06, 0.08, 0.1, 10), M.heat, [s * 0.58, -1.6, 0.05]);
      const blade = part(elbow, cbox(0.05, 2.4, 0.16, { b: { z: 0.4 }, c: 0.02 }), M.blade, [s * 0.58, -2.85, 0.05]);
      blade.castShadow = false;
      blade.visible = false;
      blade.name = "blade";
      J.blade = blade;
    }

    // 手首と手
    const wrist = J[`wrist${side}`] = joint(elbow, `wrist${side}`, [0, -1.68, 0], rifle ? [0.1, 0, 0] : [0.05, 0, s * 0.1]);
    buildHand(wrist, s, rifle ? 1.25 : 0.55);
    if (rifle) {
      const gun = joint(wrist, "rifle", [-s * 0.06, -0.32, 0.02], [Math.PI / 2 - 0.08, 0, 0]);
      J.rifle = gun;
      J.gunBody = joint(gun, "gunBody");
      buildRifle(J.gunBody);
    }
  }

  // ================= 背中 =================
  const back = J.backpack = joint(chest, "backpack", [0, 0.85, -1.25]);
  part(back, cbox(1.45, 1.0, 0.55, { b: { x: 0.85 }, k: { x: 0.9, y: 0.9 }, c: 0.08 }), M.main, [0, 0.05, -0.2]);
  part(back, cbox(0.9, 0.6, 0.12, { c: 0.03 }), M.sub, [0, 0.1, -0.5]);
  deco(back, drawText("NO STEP", pal.mark, { frame: true }), 0.42, 0.12, [0, 0.42, -0.478], [0, Math.PI, 0]);
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    // メインブースター（覆いの中にノズル）
    part(back, cbox(0.56, 0.9, 0.62, { k: { x: 0.85, y: 0.8 }, c: 0.06 }), M.sub, [s * 0.42, -0.2, -0.45]);
    part(back, cbox(0.12, 0.8, 0.8, { c: 0.03 }), M.main, [s * 0.72, -0.2, -0.5]);
    addNozzle(back, [s * 0.42, -0.58, -0.62], [1.15, 0, 0], 0.22, 0.6, true);
    // ブースト時に開く装甲板（上と外側）
    const flapT = joint(back, `flapTop${side}`, [s * 0.42, 0.26, -0.72], [0, 0, 0]);
    part(flapT, cbox(0.54, 0.08, 0.52, { k: { x: 0.8 }, c: 0.02 }), M.main, [0, 0, -0.24]);
    part(flapT, cbox(0.3, 0.02, 0.3), M.accent, [0, 0.05, -0.24]);
    flaps.push({ j: flapT, axis: "x", open: -0.55 });
    const wing = joint(back, `wing${side}`, [s * 0.75, 0.3, -0.3], [0.3, 0, s * 0.5]);
    part(wing, cbox(0.08, 0.4, 1.05, { k: { y: 0.4, dy: 0.1 }, c: 0.02 }), M.main, [0, 0, -0.1]);
    part(wing, cbox(0.07, 0.2, 0.3), M.accent, [s * 0.02, 0.04, -0.36]);
    addNozzle(wing, [0, -0.15, -0.55], [1.4, 0, 0], 0.06, 0.16);
    flaps.push({ j: wing, axis: "z", open: s * 0.55 });
  }

  // 右肩の背負いミサイル（発射口のふたが開く）
  const mount = J.missileMount = joint(chest, "missileMount", [-0.95, 1.35, -1.05], [0.15, 0, -0.12]);
  part(mount, cbox(0.25, 0.5, 0.35), M.frame, [0, 0.15, 0]);
  part(mount, cyl(0.12, 0.12, 0.35, 12, "x"), M.metal, [0, 0.38, 0]);
  const pod = J.missilePod = joint(mount, "missilePod", [-0.3, 0.55, -0.1], [-0.25, 0, 0]);
  part(pod, cbox(0.84, 0.62, 1.55, { k: { y: 0.85 }, c: 0.07 }), M.main, [0, 0, 0]);
  part(pod, cbox(0.74, 0.5, 0.06), M.dark, [0, 0, 0.78]);
  for (let ix = 0; ix < 4; ix++) for (let iy = 0; iy < 3; iy++) {
    const x = (ix - 1.5) * 0.17, y = (iy - 1) * 0.15;
    part(pod, cyl(0.065, 0.065, 0.06, 10, "z"), M.frame, [x, y, 0.8]);
    part(pod, new THREE.ConeGeometry(0.045, 0.08, 8).rotateX(Math.PI / 2), M.sub, [x, y, 0.84]);
  }
  part(pod, cbox(0.88, 0.035, 1.2), M.accent, [0, 0.12, -0.05]);
  part(pod, cbox(0.12, 0.45, 1.2), M.sub, [-0.45, 0, -0.05]);
  vents(pod, M, 0.5, 0.3, 4, [0.425, -0.05, -0.35], [0, Math.PI / 2, 0]);
  deco(pod, drawStripes(pal.accent, "#151515", 6), 0.6, 0.12, [0, 0.312, 0.6], [-Math.PI / 2, 0, 0]);
  const hatch = J.podHatch = joint(pod, "podHatch", [0, 0.31, 0.8]);
  part(hatch, cbox(0.82, 0.05, 0.62, { c: 0.02 }), M.sub, [0, 0, -0.3]);
  part(hatch, cbox(0.8, 0.56, 0.05, { c: 0.02 }), M.main, [0, -0.29, 0.02]);

  // 左肩のセンサー
  const radar = J.radar = joint(chest, "radar", [0.95, 1.45, -0.95], [0.1, 0, 0.12]);
  part(radar, cbox(0.3, 0.4, 0.3), M.frame, [0, 0.1, 0]);
  const dish = J.radarDish = joint(radar, "radarDish", [0, 0.35, 0]);
  part(dish, cyl(0.06, 0.06, 0.2, 10), M.metal, [0, 0.05, 0]);
  part(dish, cbox(0.7, 0.3, 0.12, { f: { x: 0.85, y: 0.8 }, c: 0.03 }), M.main, [0, 0.25, 0]);
  part(dish, cbox(0.56, 0.18, 0.04), M.glass, [0, 0.25, 0.07]);
  part(dish, cyl(0.012, 0.012, 0.8, 6), M.metal, [0.28, 0.6, -0.04], [0, 0, -0.08]);
  part(dish, cyl(0.035, 0.035, 0.035, 8), M.lamp, [0.31, 1.0, -0.04]);

  // ===== 足の裏を y = 0 に合わせ、立ち姿の足首の位置を覚える（歩行の IK の基準）=====
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  body.position.y -= box.min.y;
  root.updateMatrixWorld(true);
  const restAnkle = {};
  for (const side of ["L", "R"]) restAnkle[side] = body.worldToLocal(J[`ankle${side}`].getWorldPosition(new THREE.Vector3()));

  // ===== 演出: 発射炎と薬莢 =====
  const flash = new THREE.Group();
  flash.position.set(0, 0.38, 3.05);
  for (let i = 0; i < 3; i++) {
    const q = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1), M.flash);
    q.rotation.order = "ZYX";
    q.rotation.set(0, Math.PI / 2, i * Math.PI / 3);
    q.position.z = 0.3;
    flash.add(q);
  }
  const front = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), M.flash);
  flash.add(front);
  const flashLight = new THREE.PointLight(0xffc27a, 0, 14, 2);
  flash.add(flashLight);
  flash.visible = false;
  J.gunBody.add(flash);
  const casings = [];
  const casingGeo = cyl(0.045, 0.045, 0.2, 8, "z");
  for (let i = 0; i < 10; i++) {
    const c = new THREE.Mesh(casingGeo, M.brass);
    c.castShadow = true;
    c.visible = false;
    c.userData = { v: new THREE.Vector3(), w: new THREE.Vector3(), life: 0 };
    root.add(c);
    casings.push(c);
  }
  let casingNext = 0;

  // ---------------- 部品の組み立て ----------------

  function addNozzle(parent, pos, rot, throat, len, big = false) {
    const g = new THREE.Group();
    g.position.set(...pos);
    g.rotation.set(...rot);
    parent.add(g);
    const exit = throat * (big ? 1.9 : 1.6);
    part(g, lathe([[throat * 1.15, 0.02], [throat, 0], [throat * 1.05, -len * 0.3], [exit, -len], [exit * 1.05, -len * 0.98], [throat * 1.25, -len * 0.25], [throat * 1.3, 0.02]], 24), M.nozzle);
    part(g, cyl(throat * 1.35, throat * 1.35, 0.1, 20), M.frame, [0, 0.05, 0]);
    if (big) for (let i = 0; i < 3; i++) part(g, new THREE.TorusGeometry(exit * (0.62 + i * 0.16), 0.012, 6, 28), M.frame, [0, -len * (0.45 + i * 0.18), 0], [Math.PI / 2, 0, 0]);
    const heat = part(g, new THREE.CircleGeometry(throat * 0.98, 20), M.heat.clone(), [0, -0.01, 0], [Math.PI / 2, 0, 0]);
    heat.castShadow = false;
    nozzleHeat.push(heat);
    const fl = new THREE.Group();
    fl.position.y = -len * 0.9;
    g.add(fl);
    const outer = new THREE.Mesh(new THREE.ConeGeometry(exit * 0.95, len * 4, 24, 8, true), M.flameOuter);
    outer.position.y = -len * 2;
    outer.rotation.x = Math.PI;
    const inner = new THREE.Mesh(new THREE.ConeGeometry(exit * 0.55, len * 2.2, 16, 6, true), M.flameInner);
    inner.position.y = -len * 1.1;
    inner.rotation.x = Math.PI;
    fl.add(outer, inner);
    fl.visible = false;
    fl.name = "flame";
    fl.userData.len = big ? 1 : 0.7;
    flames.push(fl);
  }

  // 2 つの部品をつなぐ油圧シリンダー。毎フレーム互いの方を向き直す
  function makePiston(parentA, posA, parentB, posB, r) {
    const a = new THREE.Group(), b = new THREE.Group();
    a.position.set(...posA);
    b.position.set(...posB);
    parentA.add(a);
    parentB.add(b);
    part(a, cyl(r, r, 1.1, 12, "z"), M.frame, [0, 0, 0.55]);
    part(a, cyl(r * 1.25, r * 1.25, 0.12, 12, "z"), M.metal, [0, 0, 1.05]);
    part(a, cyl(r * 1.1, r * 1.1, 0.2, 12, "x"), M.metal, [0, 0, 0]);
    part(b, cyl(r * 0.55, r * 0.55, 1.3, 10, "z"), M.piston, [0, 0, 0.65]);
    part(b, cyl(r * 1.1, r * 1.1, 0.2, 12, "x"), M.metal, [0, 0, 0]);
    return { a, b };
  }
  const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3();
  function aimPistons() {
    for (const p of pistons) {
      p.a.getWorldPosition(tmpA);
      p.b.getWorldPosition(tmpB);
      p.a.lookAt(tmpB);
      p.b.lookAt(tmpA);
    }
  }

  function buildHand(wrist, s, curl) {
    part(wrist, cyl(0.15, 0.15, 0.3, 12, "x"), M.metal, [0, 0, 0]);
    part(wrist, cbox(0.34, 0.4, 0.42, { b: { x: 0.85 }, c: 0.04 }), M.frame, [0, -0.25, 0]);
    part(wrist, cbox(0.08, 0.34, 0.4, { c: 0.02 }), M.main, [s * 0.18, -0.25, 0]);
    for (let i = 0; i < 4; i++) {
      const z = 0.15 - i * 0.1;
      let seg = joint(wrist, `finger${i}`, [s * 0.02, -0.46, z], [0, 0, -s * curl * 0.45]);
      for (let k = 0; k < 3; k++) {
        const L = [0.16, 0.13, 0.1][k];
        part(seg, cyl(0.04, 0.04, 0.09, 8, "z"), M.frame, [0, 0, 0]);
        part(seg, cbox(0.09, L, 0.085, { c: 0.015 }), k === 0 ? M.sub : M.frame, [0, -L / 2, 0]);
        seg = joint(seg, `finger${i}_${k}`, [0, -L, 0], [0, 0, -s * curl * 0.55]);
      }
    }
    let th = joint(wrist, "thumb", [-s * 0.12, -0.25, 0.2], [0.6, 0, -s * 0.5]);
    for (let k = 0; k < 2; k++) {
      part(th, cbox(0.1, 0.16, 0.1, { c: 0.015 }), k === 0 ? M.sub : M.frame, [0, -0.08, 0]);
      th = joint(th, `thumb_${k}`, [0, -0.16, 0], [0, 0, -s * curl * 0.5]);
    }
  }

  function buildRifle(g) {
    // 銃の座標系: 銃身が +z、グリップが -y（握る位置が原点）
    part(g, cbox(0.16, 0.42, 0.2, { b: { dz: -0.06 }, c: 0.03 }), M.frame, [0, -0.05, 0]);
    part(g, cbox(0.34, 0.45, 1.7, { f: { y: 0.8 }, c: 0.05 }), M.sub, [0, 0.35, 0.3]);
    part(g, cbox(0.36, 0.2, 1.3, { c: 0.04 }), M.main, [0, 0.62, 0.35]);
    part(g, cbox(0.38, 0.04, 0.6), M.accent, [0, 0.4, 0.75]);
    vents(g, M, 0.5, 0.25, 5, [0.18, 0.33, 0.55], [0, Math.PI / 2, 0], "x");
    // 銃身と放熱フィン
    part(g, cyl(0.075, 0.075, 1.7, 14, "z"), M.metal, [0, 0.38, 1.95]);
    part(g, cyl(0.13, 0.13, 0.7, 6, "z"), M.frame, [0, 0.38, 1.4]);
    for (let i = 0; i < 6; i++) part(g, cyl(0.16, 0.16, 0.03, 6, "z"), M.frame, [0, 0.38, 1.15 + i * 0.1]);
    part(g, cbox(0.26, 0.24, 0.4, { c: 0.03 }), M.frame, [0, 0.38, 2.85]);
    for (const s of [-1, 1]) part(g, cbox(0.03, 0.12, 0.22), M.dark, [s * 0.135, 0.38, 2.85]);
    // 弾倉
    part(g, cbox(0.24, 0.6, 0.32, { b: { dz: -0.12 }, c: 0.03 }), M.main, [0, -0.08, 0.6], [0.15, 0, 0]);
    part(g, cbox(0.25, 0.08, 0.33), M.frame, [0, -0.28, 0.66], [0.15, 0, 0]);
    // 照準器とレール
    part(g, cbox(0.12, 0.04, 1.0), M.frame, [0, 0.74, 0.35]);
    part(g, cbox(0.18, 0.18, 0.45, { c: 0.03 }), M.frame, [0, 0.85, 0.3]);
    part(g, cyl(0.06, 0.06, 0.04, 12, "z"), M.glass, [0, 0.85, 0.54]);
    // 排莢口
    part(g, cbox(0.02, 0.12, 0.3), M.dark, [-0.18, 0.45, 0.4]);
    // 銃床
    part(g, cbox(0.22, 0.38, 0.6, { k: { y: 0.7 }, c: 0.04 }), M.sub, [0, 0.35, -0.75]);
    part(g, cbox(0.24, 0.42, 0.08), M.rubber, [0, 0.33, -1.08]);
  }

  // ---------------- 動き ----------------
  const state = {
    boost: 0, boostTarget: 0, idle: true, blade: false,
    walk: 0, walkTarget: 0, phase: 0,
    fire: false, fireTimer: 0, recoil: 0, flashT: 0,
    hatch: 0,
  };
  const STRIDE = 2.1, CYCLE = 1.8, DUTY = 0.62, LIFT = 0.5, CROUCH = 0.32;
  const api = { speed: 0 };

  const setRot = (j, dx = 0, dy = 0, dz = 0) => {
    const b = j.userData.base;
    j.rotation.set(b.x + dx, b.y + dy, b.z + dz);
  };
  const smooth = q => q * q * (3 - 2 * q);

  // 足首を target（body 座標）に置くための腿と膝の角度
  function legIK(side, target) {
    const s = side === "L" ? 1 : -1;
    const hy = pelvis.position.y - 0.15, hz = pelvis.position.z;
    const dy = target.y - hy, dz = target.z - hz;
    const D = Math.min(Math.hypot(dy, dz), THIGH + SHIN - 0.02);
    const at = Math.atan2(-dz, -dy);
    const alpha = Math.acos(THREE.MathUtils.clamp((THIGH * THIGH + D * D - SHIN * SHIN) / (2 * THIGH * D), -1, 1));
    const gamma = Math.acos(THREE.MathUtils.clamp((THIGH * THIGH + SHIN * SHIN - D * D) / (2 * THIGH * SHIN), -1, 1));
    const hip = at - alpha;
    const knee = Math.PI - gamma;
    return { hip, knee, ankle: -(hip + knee), s };
  }

  // 1 歩の中での足首の位置（p は 0..1 の位相）
  function footPath(side, p) {
    const rest = restAnkle[side];
    if (p < DUTY) {
      const q = p / DUTY;
      return { z: rest.z + STRIDE * (0.5 - q), y: rest.y, pitch: 0, swing: 0 };
    }
    const q = (p - DUTY) / (1 - DUTY);
    return {
      z: rest.z + STRIDE * (-0.5 + smooth(q)),
      y: rest.y + LIFT * Math.sin(Math.PI * q) + 0.08 * Math.sin(Math.PI * q) ** 4,
      pitch: -0.35 * Math.sin(Math.PI * q) + 0.15 * Math.sin(Math.PI * Math.min(1, q * 1.6)) * (q < 0.6 ? 1 : 0),
      swing: Math.sin(Math.PI * q),
    };
  }

  function fireShot() {
    state.recoil = 1;
    state.flashT = 0.06;
    flash.rotation.z = Math.random() * Math.PI;
    const sc = 0.8 + Math.random() * 0.5;
    flash.scale.set(sc, sc, 0.8 + Math.random() * 0.6);
    // 薬莢を右へはじく
    const c = casings[casingNext];
    casingNext = (casingNext + 1) % casings.length;
    root.updateMatrixWorld(true);
    const port = J.gunBody.localToWorld(new THREE.Vector3(-0.2, 0.45, 0.4));
    const out = J.gunBody.localToWorld(new THREE.Vector3(-1.2, 0.8, 0.2)).sub(J.gunBody.localToWorld(new THREE.Vector3(0, 0, 0)));
    root.worldToLocal(port);
    const q = root.getWorldQuaternion(new THREE.Quaternion()).invert();
    out.applyQuaternion(q).normalize();
    c.position.copy(port);
    c.userData.v.copy(out).multiplyScalar(4 + Math.random() * 2);
    c.userData.v.y += 2;
    c.userData.w.set(Math.random() * 20 - 10, Math.random() * 20 - 10, Math.random() * 20 - 10);
    c.userData.life = 3;
    c.visible = true;
  }

  function update(time, dt = 1 / 60) {
    dt = Math.min(dt, 0.05);
    const k = (rate) => Math.min(1, dt * rate);
    state.boost += (state.boostTarget - state.boost) * k(4);
    state.walk += (state.walkTarget - state.walk) * k(2.5);
    const b = state.boost, w = state.walk;
    const t = state.idle ? time : 0;
    const breathe = Math.sin(t * 1.3) * (1 - w);

    // 歩行の位相（歩いていない間も、止まる途中の一歩はやり切る）
    if (w > 0.001) state.phase = (state.phase + dt / CYCLE) % 1;
    api.speed = w * STRIDE / (DUTY * CYCLE);
    const ph = state.phase;
    const gait = 2 * Math.PI * ph;

    // 腰の上下と左右の揺れ（踏み込んだ足の側へ寄る）
    const bob = Math.cos(gait * 2) * 0.09;
    pelvis.position.set(
      Math.sin(gait) * 0.12 * w,
      PELVIS_Y + breathe * 0.025 + b * 0.05 - w * (CROUCH + bob),
      0,
    );
    pelvis.rotation.set(0, Math.sin(gait) * 0.08 * w, -Math.sin(gait) * 0.03 * w);

    // 脚
    for (const side of ["L", "R"]) {
      const s = side === "L" ? 1 : -1;
      const hip = J[`hip${side}`], knee = J[`knee${side}`], ankle = J[`ankle${side}`], toe = J[`toe${side}`];
      setRot(hip, b * 0.15 - breathe * 0.02);
      setRot(knee, -b * 0.25 + breathe * 0.04);
      setRot(ankle, b * 0.25 - breathe * 0.02);
      toe.rotation.x = 0;
      if (w > 0.001) {
        const p = (ph + (side === "L" ? 0 : 0.5)) % 1;
        const f = footPath(side, p);
        const ik = legIK(side, { y: f.y, z: f.z });
        hip.rotation.x = THREE.MathUtils.lerp(hip.rotation.x, ik.hip, w);
        knee.rotation.x = THREE.MathUtils.lerp(knee.rotation.x, ik.knee, w);
        ankle.rotation.x = THREE.MathUtils.lerp(ankle.rotation.x, ik.ankle + f.pitch, w);
        // 蹴り出しでつま先が曲がる
        const push = p > DUTY - 0.12 && p < DUTY + 0.08 ? Math.sin(Math.PI * (p - (DUTY - 0.12)) / 0.2) : 0;
        toe.rotation.x = -push * 0.45 * w;
        ankle.rotation.x += push * 0.35 * w;
        // 腰の向きを打ち消して足先はまっすぐ
        hip.rotation.y = -pelvis.rotation.y;
      } else hip.rotation.y = 0;
      // 腰の側面装甲は腿に半分付いていく
      setRot(J[`skirt${side}`], Math.min(0, hip.rotation.x + 0.24) * 0.5);
      // 腕
      const armSwing = Math.sin(gait + (side === "L" ? Math.PI : 0)) * w;
      if (side === "L") {
        setRot(J.shoulderL, -breathe * 0.015 + armSwing * 0.22, 0, b * 0.1);
        setRot(J.elbowL, -Math.max(0, armSwing) * 0.25);
      } else {
        setRot(J.shoulderR, -breathe * 0.015 + bob * 0.2 * w, 0, -b * 0.1);
        setRot(J.elbowR, state.recoil * 0.1);
      }
    }

    // 胴と頭
    setRot(J.waist, breathe * 0.012 - b * 0.08 + w * 0.05, Math.sin(t * 0.37) * 0.04 * (1 - w) - Math.sin(gait) * 0.1 * w);
    setRot(J.chest, -b * 0.05 - state.recoil * 0.015);
    const look = state.fire || w > 0.5 ? 0 : 1;
    const scan = (Math.sin(t * 0.5) * 0.35 + Math.sin(t * 1.7) * 0.05) * look;
    setRot(J.head, Math.sin(t * 0.8) * 0.05 * look + w * 0.06, scan + Math.sin(gait) * 0.08 * w);
    J.radarDish.rotation.y = time * 0.9;

    // 背中の装甲が開く
    for (const f of flaps) {
      const base = f.j.userData.base;
      f.j.rotation.set(base.x + (f.axis === "x" ? f.open * b : 0), base.y, base.z + (f.axis === "z" ? f.open * b : 0));
    }

    // 射撃
    state.hatch += ((state.fire ? 1 : 0) - state.hatch) * k(5);
    J.podHatch.rotation.x = -1.6 * state.hatch;
    J.missilePod.rotation.x = -0.25 - (state.idle && !state.fire ? Math.max(0, Math.sin(t * 0.21)) * 0.25 : 0) - state.hatch * 0.2;
    if (state.fire) {
      state.fireTimer -= dt;
      if (state.fireTimer <= 0) {
        fireShot();
        state.fireTimer += 0.16;
      }
    } else state.fireTimer = 0;
    state.recoil *= Math.exp(-dt * 14);
    J.gunBody.position.z = -0.22 * state.recoil;
    state.flashT -= dt;
    flash.visible = state.flashT > 0;
    flashLight.intensity = flash.visible ? 60 : 0;

    for (const c of casings) {
      const u = c.userData;
      if (u.life <= 0) continue;
      u.life -= dt;
      u.v.y -= 9.8 * dt;
      c.position.addScaledVector(u.v, dt);
      c.rotation.x += u.w.x * dt;
      c.rotation.y += u.w.y * dt;
      c.rotation.z += u.w.z * dt;
      if (c.position.y < 0.045) {
        c.position.y = 0.045;
        u.v.y *= -0.3;
        u.v.x *= 0.6;
        u.v.z *= 0.6;
        u.w.multiplyScalar(0.6);
      }
      // 歩いている間は床と一緒に後ろへ流れる
      c.position.z -= api.speed * dt * (c.position.y < 0.06 ? 1 : 0);
      if (u.life <= 0) c.visible = false;
    }

    // ブースト炎
    for (const fl of flames) {
      fl.visible = b > 0.02;
      const n = 0.85 + Math.random() * 0.3;
      fl.scale.set(0.8 + b * 0.25, b * fl.userData.len * n, 0.8 + b * 0.25);
    }
    for (const h of nozzleHeat) h.material.emissiveIntensity = 0.4 + b * 6;
    M.flameOuter.uniforms.uOpacity.value = 0.8 * Math.min(1, b * 1.5);
    M.flameInner.uniforms.uOpacity.value = 0.9 * Math.min(1, b * 1.5);
    if (J.blade) {
      J.blade.visible = state.blade;
      M.blade.opacity = 0.6 + Math.random() * 0.25;
    }

    root.updateMatrixWorld(true);
    aimPistons();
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
    for (const h of nozzleHeat) h.material.emissive.set(pal.glow);
    M.flameOuter.uniforms.uColor.value.set(pal.glow);
    M.blade.color.set(pal.glow);
    const light = new THREE.Color(pal.main).getHSL({}).l < 0.5;
    for (const d of decals) d.material.color.set(light ? "#ffffff" : "#cfcfcf");
  }

  update(0);
  return Object.assign(api, {
    object: root,
    joints: J,
    materials: M,
    meta,
    update,
    setPalette,
    setBoost(v) { state.boostTarget = v ? 1 : 0; },
    setIdle(v) { state.idle = !!v; },
    setBlade(v) { state.blade = !!v; },
    setWalk(v) { state.walkTarget = v ? 1 : 0; },
    setFire(v) { state.fire = !!v; },
    /** 演出用のメッシュ（書き出し時に外したいもの） */
    effects: [...flames, ...(J.blade ? [J.blade] : []), flash, ...casings],
  });
}

function flashTexture() {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 128;
  const c = cv.getContext("2d");
  const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,220,150,.9)");
  g.addColorStop(0.6, "rgba(255,140,40,.3)");
  g.addColorStop(1, "rgba(255,100,20,0)");
  c.fillStyle = g;
  c.fillRect(0, 0, 128, 128);
  // とげとげ
  c.globalCompositeOperation = "lighter";
  c.strokeStyle = "rgba(255,230,180,.8)";
  for (let i = 0; i < 7; i++) {
    const a = i / 7 * Math.PI * 2 + Math.random() * 0.4;
    c.lineWidth = 2 + Math.random() * 3;
    c.beginPath();
    c.moveTo(64, 64);
    c.lineTo(64 + Math.cos(a) * 60, 64 + Math.sin(a) * 60);
    c.stroke();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function drawEmblem(pal) {
  return (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2, r = w * 0.44;
    ctx.fillStyle = "#151515";
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = w * 0.04;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.86, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = pal.mark;
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.55, cy - r * 0.35);
    ctx.lineTo(cx - r * 0.25, cy - r * 0.05);
    ctx.lineTo(cx, cy - r * 0.5);
    ctx.lineTo(cx + r * 0.25, cy - r * 0.05);
    ctx.lineTo(cx + r * 0.55, cy - r * 0.35);
    ctx.lineTo(cx + r * 0.35, cy + r * 0.25);
    ctx.lineTo(cx, cy + r * 0.6);
    ctx.lineTo(cx - r * 0.35, cy + r * 0.25);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = pal.eye;
    ctx.fillRect(cx - r * 0.3, cy + r * 0.02, r * 0.18, r * 0.07);
    ctx.fillRect(cx + r * 0.12, cy + r * 0.02, r * 0.18, r * 0.07);
    // Mk-II の印
    ctx.fillStyle = pal.accent;
    ctx.font = `bold ${r * 0.28}px Arial, sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText("II", cx, cy + r * 0.82);
  };
}
