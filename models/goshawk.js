// GOSHAWK — 中量二脚・汎用型（全高およそ 9.6 m、単位はメートル）。
// KESTREL と同じ動き（biped.js）を、一回り厚い装甲の体に載せた機体。見た目の作り込みを優先している:
//   - 頭はガラスのバイザーの奥にカメラが並ぶ（ガラスに周りが映り込み、奥のレンズが透けて見える）
//   - 装甲は芯の骨組みに必ず食い込ませて付ける（部品が浮かないように）
//   - 装甲の縁から下地の骨組みがのぞく二重構造、ボルト・パネルライン・注意書き
//
//   import { createGoshawk } from "../../models/goshawk.js";
//   const robot = createGoshawk({ palette: "gunmetal" });
//   scene.add(robot.object);
//   robot.update(time, dt);
// 操作は KESTREL と同じ（setHover / steer / quickBoost / setBoostDash / setLift / slash / reload …）。
import * as THREE from "three";
import { cbox, hull, cyl, lathe, part, joint, decal, vents, bolts, drawStripes, drawText } from "./kit.js";
import { paint, flameMaterial } from "./paint.js";
import { makePiston, buildHand } from "./mech.js";
import { createBiped, glowTexture } from "./biped.js";

export const meta = {
  id: "goshawk",
  name: "GOSHAWK",
  subtitle: "中量二脚・汎用型",
  description: "KESTREL の動きを、一回り厚い装甲の体に載せた汎用機。頭はガラスのバイザーの奥に 2 眼のカメラと測距センサーが並ぶ。右手に長銃身のバッテリー式ライフル、左腕にレーザーブレード。",
  height: 9.6,
};

export const PALETTES = {
  gunmetal: { label: "ガンメタ×橙", main: "#5b6067", sub: "#2b2e33", accent: "#e0752d", frame: "#18191c", eye: "#ffb347", glow: "#ffc27a", mark: "#d8d4c8", glass: "#2a3a40" },
  arctic:   { label: "白×青",       main: "#d3d6d8", sub: "#40464e", accent: "#2f6fd6", frame: "#1c1e21", eye: "#5fe0ff", glow: "#8fdcff", mark: "#2a2d31", glass: "#1d3340" },
  olive:    { label: "オリーブ",     main: "#5d6448", sub: "#2e3127", accent: "#d9b23c", frame: "#17180f", eye: "#9dff6a", glow: "#c8ff9a", mark: "#e3e0cf", glass: "#26332a" },
  crimson:  { label: "深紅×黒",     main: "#7a1f22", sub: "#1f1d1f", accent: "#c9c2b0", frame: "#121112", eye: "#ff4040", glow: "#ff9070", mark: "#e6e0d2", glass: "#3a2224" },
};

function makeMaterials(p) {
  const std = (color, metalness, roughness, extra = {}) =>
    new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });
  return {
    main: paint(std(p.main, 0.3, 0.46), { grime: 0.55, wear: 0.55, panel: 0.42 }),
    sub: paint(std(p.sub, 0.5, 0.48), { grime: 0.6, wear: 0.7, panel: 0.36 }),
    accent: paint(std(p.accent, 0.25, 0.44), { grime: 0.45, wear: 0.9 }),
    frame: paint(std(p.frame, 0.75, 0.42), { grime: 0.5, wear: 0.5, bare: "#70757a" }),
    metal: std("#a6acb1", 0.95, 0.24),
    piston: std("#d6dadd", 1, 0.1),
    dark: std("#0a0b0c", 0.5, 0.7),
    rubber: std("#141414", 0.1, 0.85),
    // レンズ: 黒い鏡のように周りを映す
    lens: new THREE.MeshPhysicalMaterial({ color: "#030405", metalness: 0.2, roughness: 0.02, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 2.2 }),
    // カメラの筒の内側（青みのある焼き入れ金属）
    barrel: std("#22262c", 0.95, 0.3),
    // バイザーのガラス: 薄く色の付いた透明な板。周りの光をくっきり映し、奥が透けて見える
    visor: new THREE.MeshPhysicalMaterial({
      color: p.glass, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.45,
      clearcoat: 1, clearcoatRoughness: 0.01, ior: 1.52, specularIntensity: 1, envMapIntensity: 4,
      depthWrite: false, side: THREE.FrontSide,
    }),
    // 瞳（カメラの奥の光）と、測距センサーの小さな灯り
    eye: std("#000000", 0, 0.3, { emissive: new THREE.Color(p.eye), emissiveIntensity: 5 }),
    eyeDim: std("#000000", 0, 0.4, { emissive: new THREE.Color(p.eye), emissiveIntensity: 0.9 }),
    lamp: std("#000000", 0, 0.3, { emissive: new THREE.Color(p.accent), emissiveIntensity: 2 }),
    cable: std("#3a3226", 0.1, 0.7),
    hazard: std("#c9a227", 0.2, 0.55),
    heat: std("#000000", 0, 0.5, { emissive: new THREE.Color(p.glow), emissiveIntensity: 0.4 }),
    nozzle: std("#3a3b3d", 0.95, 0.36, { side: THREE.DoubleSide }),
    flameOuter: flameMaterial(p.glow, "#ffffff", 2.2),
    flameInner: flameMaterial("#ffffff", "#ffffff", 3.0),
    bolt: new THREE.MeshBasicMaterial({ color: p.glow, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    boltCore: new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    bladeCore: new THREE.MeshBasicMaterial({ color: new THREE.Color("#ffffff").multiplyScalar(2.2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    bladeOuter: new THREE.MeshBasicMaterial({ color: new THREE.Color(p.glow).multiplyScalar(1.3), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    groundGlow: new THREE.MeshBasicMaterial({ map: glowTexture(), color: p.glow, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
  };
}

const THIGH = 2.25, SHIN = 2.4;
const PELVIS_Y = 5.1;

export function createGoshawk({ palette = "gunmetal" } = {}) {
  return createBiped({
    meta, palettes: PALETTES, palette, makeMaterials, build,
    // KESTREL より少し重い: 最高速と加速を落とし、旋回もゆっくり
    drive: { maxSpeed: 23, accel: 30, turnRate: 3.2, arena: 70, dashSpeed: 72, bdSpeed: 42, bdAccel: 34, bdTurn: 1.8 },
    gait: { stride: 2.3, cycle: 1.6, duty: 0.6, lift: 0.5, crouch: 0.32 },
  });
}

function build({ M, pal, J, body, addNozzle, pistons, cab, deco, trailFrom }) {
  // 部品の上に部品を付ける（子の座標は親の部品の中心から）。細部を面に貼るときに使うと、浮かない
  const on = (mesh, geo, mat, pos, rot) => part(mesh, geo, mat, pos, rot);

  // 大型バッテリー（長さ方向が z、端子が上）
  function makeBattery() {
    const g = new THREE.Group();
    g.name = "batteryPack";
    const core = part(g, cbox(0.36, 0.36, 0.78, { c: 0.035 }), M.sub, [0, 0, 0]);
    for (let i = 0; i < 4; i++) part(g, cbox(0.39, 0.39, 0.045, { c: 0.01 }), M.frame, [0, 0, -0.28 + i * 0.19]);
    for (const z of [-0.4, 0.4]) part(g, cbox(0.32, 0.32, 0.04, { c: 0.01 }), M.frame, [0, 0, z]);
    part(g, cbox(0.22, 0.05, 0.52), M.metal, [0, 0.2, 0]);
    part(g, cbox(0.04, 0.1, 0.04), M.frame, [0, -0.22, -0.18]);
    part(g, cbox(0.04, 0.1, 0.04), M.frame, [0, -0.22, 0.18]);
    part(g, cbox(0.05, 0.04, 0.42), M.frame, [0, -0.27, 0]);
    const label = on(core, cbox(0.02, 0.2, 0.3), M.hazard, [0.18, 0, 0.05]);
    const d = decal(label, drawText("HIGH VOLTAGE", "#151515", { sub: "CELL 5.6MJ" }), 0.28, 0.13, [0.011, 0, 0], [0, Math.PI / 2, 0]);
    d.name = "decal";
    return g;
  }

  // ================= 腰 =================
  const pelvis = J.pelvis = joint(body, "pelvis", [0, PELVIS_Y, 0]);
  part(pelvis, cbox(1.12, 0.52, 0.88, { b: { x: 0.8 } }), M.frame, [0, 0.05, 0]);
  part(pelvis, cbox(1.04, 0.32, 0.86, { t: { x: 0.85 } }), M.sub, [0, 0.36, 0]);
  const crotch = part(pelvis, cbox(0.64, 0.82, 0.26, { b: { x: 0.3 }, f: { x: 0.7 }, c: 0.04 }), M.main, [0, -0.12, 0.49], [-0.15, 0, 0]);
  on(crotch, cbox(0.32, 0.44, 0.06, { b: { x: 0.35 }, f: { x: 0.7 } }), M.accent, [0, 0.04, 0.13]);
  bolts(crotch, M.metal, [[-0.2, 0.28, 0.13], [0.2, 0.28, 0.13]], 0.022);
  const rear = part(pelvis, cbox(0.92, 0.56, 0.28, { b: { x: 0.7 }, c: 0.04 }), M.main, [0, 0.02, -0.5], [0.2, 0, 0]);
  on(rear, cbox(0.5, 0.06, 0.04), M.accent, [0, 0.16, -0.14]);
  addNozzle(pelvis, [0, -0.24, -0.52], [0.25, 0, 0], 0.09, 0.2, { group: "lift" });
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    part(pelvis, cyl(0.2, 0.2, 0.5, 16, "x"), M.metal, [s * 0.48, -0.12, 0]);
    const skirt = J[`skirt${side}`] = joint(pelvis, `skirt${side}`, [s * 0.66, 0.16, 0], [0, 0, s * 0.22]);
    // 蝶番（腰の骨組みに食い込ませる）
    part(skirt, cbox(0.32, 0.2, 0.42, { c: 0.03 }), M.frame, [-s * 0.08, 0, 0]);
    const plate = part(skirt, cbox(0.18, 0.92, 1.02, { b: { z: 0.55, dz: -0.08 }, f: { y: 0.8 }, c: 0.04 }), M.main, [s * 0.1, -0.34, 0]);
    on(plate, cbox(0.08, 0.56, 0.6, { b: { z: 0.7 }, c: 0.02 }), M.sub, [s * 0.1, 0, -0.04]);
    on(plate, cbox(0.04, 0.04, 0.7), M.accent, [s * 0.09, 0.38, 0.02]);
    bolts(plate, M.metal, [[s * 0.095, 0.3, 0.36], [s * 0.095, 0.3, -0.36]], 0.022, "x");
    // 横へ跳ぶためのクイックブースト（噴く向きと逆へ動く）
    addNozzle(skirt, [s * 0.2, -0.2, 0.25], [0, 0, s * Math.PI / 2], 0.07, 0.16, { group: s > 0 ? "qbPx" : "qbNx" });
    if (s > 0) {
      // 予備バッテリーの架台（左の腰）
      part(skirt, cbox(0.1, 0.2, 0.84, { c: 0.02 }), M.frame, [s * 0.23, -0.62, -0.2]);
      part(skirt, cbox(0.12, 0.52, 0.06), M.frame, [s * 0.27, -0.42, -0.54]);
      part(skirt, cbox(0.12, 0.52, 0.06), M.frame, [s * 0.27, -0.42, 0.14]);
      const spare = J.spare = joint(skirt, "spare", [s * 0.44, -0.4, -0.2]);
      spare.add(makeBattery());
    }
  }

  // ================= 脚 =================
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    const hip = J[`hip${side}`] = joint(pelvis, `hip${side}`, [s * 0.6, -0.12, 0], [-0.22, 0, s * 0.05]);
    part(hip, cyl(0.24, 0.24, 0.44, 18, "x"), M.frame, [0, 0, 0]);
    part(hip, cbox(0.38, 2.05, 0.44), M.frame, [0, -1.12, -0.02]);
    const thighF = part(hip, cbox(0.58, 1.45, 0.46, { t: { x: 1.05 }, b: { x: 0.75 }, f: { x: 0.62 }, c: 0.05 }), M.main, [s * 0.02, -0.95, 0.2]);
    on(thighF, cbox(0.03, 0.85, 0.03), M.accent, [s * 0.12, 0.08, 0.215], [0.03, 0, -s * 0.02]);
    const thighS = part(hip, cbox(0.14, 1.36, 0.74, { b: { z: 0.78 }, c: 0.035 }), M.main, [s * 0.27, -1.02, -0.04]);
    on(thighS, cbox(0.04, 0.82, 0.5, { c: 0.012 }), M.sub, [s * 0.07, 0.02, 0]);
    bolts(thighS, M.metal, [[s * 0.075, 0.55, 0.25], [s * 0.075, 0.55, -0.25], [s * 0.075, -0.5, 0.22], [s * 0.075, -0.5, -0.22]], 0.022, "x");
    vents(thighS, M, 0.3, 0.26, 4, [s * 0.072, -0.3, 0], [0, s * Math.PI / 2, 0]);
    part(hip, cbox(0.42, 1.0, 0.2, { c: 0.03 }), M.sub, [0, -1.1, -0.3]);
    part(hip, cbox(0.22, 0.26, 0.22), M.frame, [0, -0.42, -0.32]);

    const knee = J[`knee${side}`] = joint(hip, `knee${side}`, [0, -THIGH, 0], [0.46, 0, 0]);
    part(knee, cyl(0.25, 0.25, 0.46, 20, "x"), M.metal, [0, 0, 0]);
    for (const t of [-1, 1]) part(knee, cyl(0.29, 0.29, 0.1, 20, "x"), M.frame, [t * 0.27, 0, 0]);
    // 膝の装甲: 上へ尖り、正面に補強の板
    const kneeA = part(knee, cbox(0.6, 0.96, 0.5, { t: { x: 0.5, z: 0.45, dz: 0.2 }, f: { x: 0.7 }, c: 0.06 }), M.main, [0, 0.16, 0.3]);
    on(kneeA, cbox(0.28, 0.5, 0.08, { t: { x: 0.45 }, f: { x: 0.55 } }), M.sub, [0, -0.04, 0.24], [-0.22, 0, 0]);
    bolts(kneeA, M.metal, [[-0.18, -0.32, 0.25], [0.18, -0.32, 0.25]], 0.022);
    // すね
    part(knee, cbox(0.42, 2.2, 0.48), M.frame, [0, -1.2, -0.05]);
    const shin = part(knee, cbox(0.66, 1.75, 0.8, { t: { x: 1.1, z: 1.12, dz: -0.03 }, b: { x: 0.82, z: 0.74, dz: 0.04 }, c: 0.06 }), M.main, [0, -1.25, -0.05]);
    const shinF = part(knee, cbox(0.54, 1.45, 0.24, { b: { x: 0.65 }, f: { x: 0.45 }, c: 0.035 }), M.main, [0, -1.04, 0.42], [-0.06, 0, 0]);
    on(shinF, cbox(0.34, 0.42, 0.06, { b: { x: 0.6 } }), M.sub, [0, -0.42, 0.11]);
    on(shinF, cbox(0.04, 0.6, 0.03), M.accent, [0, 0.25, 0.115]);
    on(shin, cbox(0.1, 1.2, 0.6, { c: 0.03 }), M.sub, [s * 0.36, 0.05, -0.03]);
    bolts(shin, M.metal, [[s * 0.41, 0.5, 0.2], [s * 0.41, 0.5, -0.24], [s * 0.41, -0.4, 0.2], [s * 0.41, -0.4, -0.24]], 0.022, "x");
    // ふくらはぎの大型スラスター（2 発）
    const calf = part(knee, cbox(0.6, 1.4, 0.6, { b: { z: 0.7, dz: 0.06 }, k: { x: 0.85 }, c: 0.06 }), M.main, [0, -1.05, -0.62]);
    on(calf, cbox(0.38, 0.85, 0.07, { c: 0.02 }), M.sub, [0, 0.1, -0.3]);
    deco(knee, drawText("CAUTION", pal.mark, { sub: "JET BLAST", frame: true }), 0.3, 0.15, [0, -0.72, -0.96], [0, Math.PI, 0]);
    for (const t of [-1, 1]) addNozzle(knee, [t * 0.15, -1.76, -0.64], [0.45, 0, 0], 0.1, 0.3, { group: "calf" });
    part(knee, cbox(0.18, 0.22, 0.2), M.frame, [0, -0.4, -0.38]);
    makePiston(M, pistons, hip, [0, -0.43, -0.38], knee, [0, -0.4, -0.46], 0.075, 1.0);

    // 足首と足
    const ankle = J[`ankle${side}`] = joint(knee, `ankle${side}`, [0, -SHIN, 0], [-0.24, 0, -s * 0.05]);
    part(ankle, cyl(0.21, 0.21, 0.44, 16, "x"), M.metal, [0, 0, 0]);
    part(ankle, cbox(0.56, 0.4, 0.56, { t: { x: 0.8, z: 0.8 } }), M.sub, [0, -0.14, 0.02]);
    for (const t of [-1, 1]) part(ankle, cbox(0.09, 0.46, 0.5, { t: { z: 0.55 }, c: 0.025 }), M.main, [t * 0.29, -0.07, 0]);
    const foot = part(ankle, cbox(0.68, 0.32, 1.3, { t: { x: 0.68, z: 0.72, dz: 0.08 }, f: { y: 0.7, x: 0.7 }, c: 0.05 }), M.main, [0, -0.38, 0.2]);
    on(foot, cbox(0.24, 0.08, 0.8, { f: { x: 0.5 }, c: 0.02 }), M.accent, [0, 0.15, 0.08], [0.1, 0, 0]);
    const toe = J[`toe${side}`] = joint(ankle, `toe${side}`, [0, -0.45, 0.82]);
    part(toe, cbox(0.66, 0.24, 0.66, { f: { y: 0.3, dy: -0.06, x: 0.45 }, t: { z: 0.7, dz: -0.08 }, c: 0.035 }), M.main, [0, 0.02, 0.3]);
    part(toe, cbox(0.54, 0.08, 0.58, { f: { x: 0.45 } }), M.rubber, [0, -0.09, 0.27]);
    part(toe, cyl(0.085, 0.085, 0.6, 12, "x"), M.frame, [0, 0, 0]);
    part(ankle, cbox(0.54, 0.34, 0.62, { t: { z: 0.55, dz: 0.1 }, k: { x: 0.6, y: 0.5, dy: -0.06 }, c: 0.04 }), M.sub, [0, -0.4, -0.64]);
    part(ankle, cbox(0.6, 0.08, 1.45, { c: 0.025 }), M.rubber, [0, -0.57, 0.06]);
    for (const z of [0.44, -0.32]) addNozzle(ankle, [0, -0.49, z], [0, 0, 0], 0.09, 0.12, { group: "lift", flame: 3 });
  }

  // ================= 胴 =================
  const waist = J.waist = joint(pelvis, "waist", [0, 0.42, 0], [0.16, 0, 0]);
  for (let i = 0; i < 3; i++) part(waist, cbox(0.82 - i * 0.03, 0.15, 0.62 - i * 0.03, { c: 0.04 }), M.frame, [0, 0.1 + i * 0.18, 0]);
  part(waist, cyl(0.23, 0.23, 0.64, 14), M.metal, [0, 0.32, -0.04]);
  const abs = part(waist, cbox(0.58, 0.46, 0.18, { t: { x: 0.85 }, c: 0.03 }), M.main, [0, 0.3, 0.33], [-0.05, 0, 0]);
  on(abs, cbox(0.5, 0.03, 0.02), M.frame, [0, 0, 0.09]);

  const chest = J.chest = joint(waist, "chest", [0, 0.58, 0]);
  part(chest, cbox(2.0, 1.2, 1.45, { b: { x: 0.62, z: 0.78 }, f: { x: 0.82 }, c: 0.1 }), M.sub, [0, 0.7, -0.06]);
  for (const s of [-1, 1]) {
    // 胸板: 前へ張り出した厚い装甲。縁に色の線と、内側にボルト
    const plate = part(chest, cbox(0.98, 0.78, 0.6, { f: { y: 0.55, dy: -0.05, x: 0.6 }, b: { x: 0.75, dx: -s * 0.05 }, c: 0.05 }), M.main, [s * 0.48, 0.98, 0.58], [-0.1, s * 0.3, 0]);
    on(plate, cbox(0.42, 0.03, 0.05), M.accent, [0, -0.19, 0.29]);
    bolts(plate, M.metal, [[-s * 0.2, 0.1, 0.3], [-s * 0.2, -0.12, 0.3]], 0.02);
    const low = part(chest, cbox(0.7, 0.52, 0.22, { b: { x: 0.65, dx: s * 0.06 }, c: 0.03 }), M.main, [s * 0.36, 0.3, 0.55], [0.28, s * 0.28, 0]);
    on(low, cbox(0.4, 0.03, 0.03), M.frame, [0, 0.05, 0.11]);
    // 後ろへ跳ぶためのクイックブースト（前向き）
    part(chest, cbox(0.26, 0.17, 0.22, { f: { y: 0.7 }, c: 0.02 }), M.sub, [s * 0.55, 0.04, 0.6], [0.28, s * 0.28, 0]);
    addNozzle(chest, [s * 0.55, -0.04, 0.64], [-Math.PI / 2 - 0.5, 0, 0], 0.048, 0.1, { group: "qbPz" });
    // 横の吸気口
    const intake = part(chest, cbox(0.26, 0.66, 0.86, { f: { y: 0.65 }, c: 0.04 }), M.main, [s * 0.92, 0.66, 0.02]);
    vents(intake, M, 0.56, 0.44, 6, [s * 0.135, 0, 0.02], [0, s * Math.PI / 2, 0]);
    // 肩の付け根（胸の骨組みから肩の軸まで）
    part(chest, cbox(0.52, 0.52, 0.62, { c: 0.04 }), M.frame, [s * 1.02, 0.95, -0.05]);
  }
  // 中央の乗降ハッチ: 取っ手とパネルの継ぎ目
  const hatch = part(chest, cbox(0.56, 0.64, 0.2, { f: { x: 0.8, y: 0.85 }, c: 0.03 }), M.main, [0, 0.88, 0.7], [-0.2, 0, 0]);
  on(hatch, cbox(0.3, 0.035, 0.04, { c: 0.01 }), M.metal, [0, -0.1, 0.1]);
  on(hatch, cbox(0.08, 0.03, 0.03), M.lamp, [0, 0.2, 0.1]);
  bolts(hatch, M.metal, [[-0.19, 0.22, 0.1], [0.19, 0.22, 0.1], [-0.19, -0.24, 0.1], [0.19, -0.24, 0.1]], 0.018);
  deco(hatch, drawText("GSH-04", pal.mark, { frame: true }), 0.3, 0.09, [0, 0.06, 0.101]);
  // 首まわりの襟
  part(chest, cbox(1.5, 0.28, 1.0, { t: { x: 0.82, z: 0.78 }, c: 0.05 }), M.sub, [0, 1.34, -0.12]);
  for (const s of [-1, 1]) {
    const guard = part(chest, cbox(0.3, 0.46, 0.76, { t: { z: 0.5, dz: -0.05 }, c: 0.04 }), M.main, [s * 0.5, 1.5, -0.12], [0, 0, -s * 0.24]);
    on(guard, cbox(0.04, 0.3, 0.5), M.accent, [s * 0.15, -0.02, 0]);
  }

  // ================= 頭（傾いたガラスのバイザーの奥に、2 眼のカメラとセンサーが並ぶ）=================
  const neck = J.neck = joint(chest, "neck", [0, 1.36, 0.1], [-0.15, 0, 0]);
  part(neck, cyl(0.13, 0.16, 0.36, 12), M.metal, [0, 0.1, 0]);
  for (let i = 0; i < 3; i++) part(neck, cyl(0.17, 0.17, 0.035, 14), M.frame, [0, 0.02 + i * 0.09, 0]);
  const head = J.head = joint(neck, "head", [0, 0.28, 0]);
  // 頭の芯（暗い骨組み）
  part(head, cbox(0.46, 0.38, 0.66, { c: 0.05 }), M.frame, [0, 0.15, -0.04]);
  // 額: バイザーの上に前へ突き出す傾いた板。真ん中に稜線
  const mirrorX = pts => [...pts, ...pts.filter(p => p[0] !== 0).map(([x, y, z]) => [-x, y, z])];
  part(head, hull(mirrorX([[0.24, 0.245, 0.37], [0.2, 0.285, 0.41], [0, 0.3, 0.46], [0.27, 0.4, -0.05], [0, 0.45, -0.02], [0.27, 0.3, -0.1], [0, 0.26, 0.42]])), M.main);
  part(head, hull([[0, 0.455, -0.02], [0.025, 0.44, -0.02], [-0.025, 0.44, -0.02], [0, 0.31, 0.45], [0, 0.43, -0.36], [0.02, 0.4, -0.36], [-0.02, 0.4, -0.36]]), M.accent);
  // 後頭部の殻
  const rearShell = part(head, cbox(0.56, 0.3, 0.5, { t: { x: 0.8, z: 0.8 }, k: { x: 0.8 }, c: 0.04 }), M.main, [0, 0.3, -0.2]);
  bolts(rearShell, M.metal, [[-0.2, 0.06, -0.205], [0.2, 0.06, -0.205]], 0.018);
  // 顔の左右を覆う面当て（バイザーの端を挟み込む）
  for (const s of [-1, 1]) {
    const outerPts = [[0.285, 0.27, 0.3], [0.3, 0.27, -0.12], [0.3, 0.0, -0.12], [0.25, -0.06, 0.2], [0.19, -0.04, 0.38], [0.25, 0.09, 0.4]];
    const guard = part(head, hull([...outerPts, ...outerPts.map(([x, y, z]) => [x - 0.08, y, z])].map(([x, y, z]) => [s * x, y, z])), M.main);
    guard.name = "faceGuard";
    // 横向きの補助センサー（細いレンズの帯）
    part(head, cbox(0.03, 0.08, 0.2, { c: 0.01 }), M.frame, [s * 0.3, 0.16, 0.06]);
    part(head, cbox(0.012, 0.035, 0.15), M.lens, [s * 0.316, 0.16, 0.06]);
    vents(head, M, 0.2, 0.1, 3, [s * 0.3, 0.04, -0.06], [0, s * Math.PI / 2, 0]);
  }
  // あご（前に吸気のスリット）
  const jaw = part(head, cbox(0.3, 0.14, 0.3, { f: { x: 0.55 }, c: 0.02 }), M.sub, [0, -0.02, 0.26]);
  vents(jaw, M, 0.15, 0.08, 3, [0, 0, 0.15]);
  // バイザーの奥: 暗い奥板と、その上を横切る走査の光の線
  part(head, cbox(0.46, 0.16, 0.08, { c: 0.01 }), M.dark, [0, 0.17, 0.27]);
  part(head, cbox(0.38, 0.006, 0.004), M.eyeDim, [0, 0.215, 0.312]);
  // 2 眼のカメラ（筒・締め付けの輪・絞り・レンズ・瞳）
  const eyes = [];
  for (const s of [-1, 1]) {
    const cam = joint(head, s > 0 ? "eyeL" : "eyeR", [s * 0.085, 0.165, 0.32]);
    part(cam, cyl(0.034, 0.038, 0.06, 20, "z"), M.barrel, [0, 0, 0]);
    part(cam, cyl(0.04, 0.04, 0.01, 20, "z"), M.metal, [0, 0, 0.026]);
    const iris = part(cam, new THREE.TorusGeometry(0.02, 0.006, 8, 20), M.frame, [0, 0, 0.031]);
    part(cam, cyl(0.023, 0.023, 0.006, 20, "z"), M.lens, [0, 0, 0.032]);
    const pupil = part(cam, new THREE.CircleGeometry(0.011, 20), M.eye, [0, 0, 0.0375]);
    pupil.castShadow = false;
    // 瞳のまわりの淡い光の輪（レンズの奥で反射している光）
    part(cam, new THREE.RingGeometry(0.013, 0.018, 24), M.eyeDim, [0, 0, 0.037]).castShadow = false;
    eyes.push({ cam, iris, pupil, s });
  }
  // 右に縦に並ぶ小さなセンサー 3 つ、左に横長の測距器
  for (let i = 0; i < 3; i++) {
    part(head, cyl(0.014, 0.016, 0.04, 12, "z"), M.barrel, [-0.175, 0.205 - i * 0.032, 0.32]);
    part(head, new THREE.CircleGeometry(0.008, 12), M.lens, [-0.175, 0.205 - i * 0.032, 0.341]);
  }
  part(head, cbox(0.07, 0.03, 0.05, { c: 0.006 }), M.barrel, [0.18, 0.2, 0.32]);
  part(head, cbox(0.05, 0.012, 0.004), M.eyeDim, [0.18, 0.2, 0.346]);
  // 傾いたガラスのバイザー: 上ほど奥へ寝かせ、上からの光が面に映り込むように
  const VY = 0.17, VZ = -0.06, A = 1.12;
  const glass = part(head, new THREE.CylinderGeometry(0.43, 0.47, 0.16, 40, 1, true, -A / 2, A), M.visor, [0, VY, VZ]);
  glass.castShadow = false;
  glass.renderOrder = 2;
  glass.userData.solid = true;
  glass.name = "visor";
  // ガラスの上下の縁
  part(head, new THREE.CylinderGeometry(0.474, 0.474, 0.02, 40, 1, false, -A / 2, A), M.frame, [0, VY - 0.085, VZ]);
  part(head, new THREE.CylinderGeometry(0.43, 0.432, 0.02, 40, 1, false, -A / 2, A), M.frame, [0, VY + 0.085, VZ]);
  // 背の低い板状のアンテナ（左だけ）と、後頭部のセンサー箱
  part(head, hull([[0.12, 0.4, 0.0], [0.16, 0.42, -0.05], [0.3, 0.66, -0.45], [0.29, 0.64, -0.47], [0.12, 0.39, -0.12]]), M.accent);
  const rearPod = part(head, cbox(0.36, 0.24, 0.3, { k: { x: 0.8, y: 0.8 }, c: 0.03 }), M.sub, [0, 0.14, -0.42]);
  on(rearPod, cbox(0.2, 0.05, 0.02), M.lamp, [0, 0.03, -0.155]);
  part(head, cyl(0.008, 0.008, 0.55, 6), M.metal, [-0.1, 0.5, -0.36], [-0.4, 0, 0.1]);

  // ================= 腕 =================
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    const rifle = s < 0;
    const shoulder = J[`shoulder${side}`] = joint(chest, `shoulder${side}`, [s * 1.32, 0.95, -0.05],
      rifle ? [-0.42, 0.12, s * 0.05] : [-0.05, 0, s * 0.14]);
    part(shoulder, cyl(0.28, 0.28, 0.46, 18, "x"), M.metal, [s * 0.04, 0, 0]);
    const pauldron = J[`pauldron${side}`] = joint(shoulder, `pauldron${side}`, [0, 0, 0], rifle ? [0.38, 0, 0] : [0.05, 0, 0]);
    // 肩の装甲: 内側の箱 → 外側に重ねた厚板 → 側面の板（エンブレム）
    const pd = part(pauldron, cbox(0.82, 0.58, 1.25, { t: { x: 0.7, z: 0.72, dx: s * 0.05 }, f: { y: 0.6 }, k: { y: 0.7 }, c: 0.08 }), M.main, [s * 0.32, 0.22, -0.02]);
    on(pd, cbox(0.05, 0.03, 0.6), M.accent, [s * 0.16, 0.19, 0]);
    bolts(pd, M.metal, [[s * -0.1, 0.185, 0.28], [s * -0.1, 0.185, -0.28]], 0.022, "y");
    const outer = part(pauldron, cbox(0.12, 0.7, 1.12, { b: { z: 0.65 }, c: 0.03 }), M.main, [s * 0.72, -0.1, -0.02], [0, 0, s * 0.1]);
    const flank = on(outer, cbox(0.04, 0.44, 0.68, { c: 0.012 }), M.sub, [s * 0.07, 0.02, 0]);
    if (s > 0) deco(flank, drawEmblem(pal), 0.36, 0.36, [0.025, 0, 0], [0, Math.PI / 2, 0]);
    else deco(flank, drawText("GSH-04", pal.mark, { sub: "MEDIUM-WEIGHT BIPED" }), 0.6, 0.28, [-0.025, 0, 0], [0, -Math.PI / 2, 0]);
    bolts(outer, M.metal, [[s * 0.065, 0.28, 0.42], [s * 0.065, 0.28, -0.42], [s * 0.065, -0.26, 0.36], [s * 0.065, -0.26, -0.36]], 0.022, "x");
    addNozzle(pauldron, [s * 0.62, 0.24, -0.2], [0, 0, s * Math.PI / 2], 0.08, 0.18, { group: s > 0 ? "qbPx" : "qbNx" });
    addNozzle(pauldron, [s * 0.32, 0.1, -0.64], [Math.PI / 2 + 0.2, 0, 0], 0.07, 0.18, { group: "main" });

    const upper = J[`upperArm${side}`] = joint(shoulder, `upperArm${side}`, [s * 0.06, -0.14, 0]);
    part(upper, cbox(0.36, 1.3, 0.4), M.frame, [0, -0.68, 0]);
    const ua = part(upper, cbox(0.52, 0.86, 0.56, { b: { x: 0.85, z: 0.85 }, c: 0.05 }), M.main, [s * 0.02, -0.68, 0]);
    on(ua, cbox(0.08, 0.6, 0.38, { c: 0.02 }), M.sub, [s * 0.26, 0, 0]);
    on(ua, cbox(0.3, 0.03, 0.03), M.accent, [0, 0.25, 0.285]);

    const elbow = J[`elbow${side}`] = joint(upper, `elbow${side}`, [0, -1.38, 0], rifle ? [-1.18, 0, 0] : [-0.45, 0, 0]);
    part(elbow, cyl(0.21, 0.21, 0.42, 16, "x"), M.metal, [0, 0, 0]);
    part(elbow, cbox(0.46, 0.4, 0.36, { c: 0.04 }), M.sub, [0, 0.05, -0.2], [0.3, 0, 0]);
    const fa = part(elbow, cbox(0.64, 1.32, 0.72, { t: { x: 0.88, z: 0.85 }, b: { x: 0.85, z: 0.9 }, f: { x: 0.8 }, c: 0.06 }), M.main, [0, -0.82, 0.03]);
    on(fa, cbox(0.12, 1.0, 0.52, { c: 0.03 }), M.sub, [s * 0.33, 0.02, -0.01]);
    const faF = on(fa, cbox(0.44, 0.84, 0.1, { b: { x: 0.8 }, f: { x: 0.75 }, c: 0.025 }), M.main, [0, -0.06, 0.37]);
    on(faF, cbox(0.04, 0.5, 0.02), M.accent, [0, 0.05, 0.05]);
    part(elbow, cbox(0.54, 0.1, 0.64, { c: 0.025 }), M.frame, [0, -1.5, 0.03]);
    if (!rifle) {
      // 左腕のレーザーブレード: 前腕の外側に付けた発振器。光るのは刃だけで、本体は光らせない
      const unit = J.bladeUnit = joint(elbow, "bladeUnit", [s * 0.48, -0.86, 0.02], [0, 0, 0]);
      part(unit, cbox(0.26, 1.28, 0.42, { t: { z: 0.8 }, c: 0.03 }), M.sub, [0, 0, 0]);
      part(unit, cbox(0.08, 1.08, 0.52, { t: { z: 0.75, dz: -0.04 }, b: { z: 0.85 }, f: { y: 0.8 }, c: 0.02 }), M.main, [s * 0.16, 0.05, 0]);
      part(unit, cbox(0.03, 0.82, 0.05), M.accent, [s * 0.21, 0.05, 0.2]);
      for (let i = 0; i < 5; i++) part(unit, cbox(0.18, 0.025, 0.36), M.frame, [-s * 0.02, 0.44 - i * 0.09, 0]);
      part(unit, cyl(0.13, 0.15, 0.22, 16), M.frame, [0, -0.74, 0]);
      part(unit, cyl(0.145, 0.145, 0.05, 16), M.metal, [0, -0.68, 0]);
      part(unit, cyl(0.085, 0.105, 0.06, 16), M.lens, [0, -0.87, 0]);
      for (const z of [-1, 1]) part(unit, cbox(0.05, 0.3, 0.05, { c: 0.01 }), M.metal, [0, -0.8, z * 0.13]);
      const hz = part(unit, cbox(0.02, 0.24, 0.3), M.sub, [s * 0.2, -0.38, 0]);
      deco(hz, drawStripes(pal.accent, "#151515", 4), 0.28, 0.1, [s * 0.011, 0, 0], [0, s * Math.PI / 2, 0]);
      bolts(unit, M.metal, [[s * 0.135, 0.52, 0.12], [s * 0.135, 0.52, -0.12], [s * 0.135, -0.5, 0.12], [s * 0.135, -0.5, -0.12]], 0.025, "x");
      const blade = J.blade = joint(unit, "blade", [0, -0.9, 0], [0, 0, 0]);
      const core = part(blade, cyl(0.03, 0.045, 3.4, 10), M.bladeCore, [0, -1.7, 0]);
      const outerB = part(blade, lathe([[0.001, 0.05], [0.11, 0], [0.13, -0.4], [0.1, -2.7], [0.05, -3.35], [0.001, -3.55]], 16), M.bladeOuter);
      for (const m of [core, outerB]) { m.castShadow = false; m.receiveShadow = false; }
      blade.visible = false;
      J.bladeTip = new THREE.Object3D();
      J.bladeTip.position.set(0, -3.4, 0);
      blade.add(J.bladeTip);
    } else {
      const hz = on(fa, cbox(0.03, 0.18, 0.45), M.dark, [s * 0.4, 0.37, 0]);
      deco(hz, drawStripes(pal.accent, "#151515", 4), 0.45, 0.16, [s * 0.016, 0, 0], [0, s * Math.PI / 2, 0]);
    }

    const wrist = J[`wrist${side}`] = joint(elbow, `wrist${side}`, [0, -1.58, 0], rifle ? [0.1, 0, 0] : [0.05, 0, s * 0.1]);
    buildHand(M, wrist, s, rifle ? 1.25 : 0.6, 0.92);
    if (rifle) {
      const gun = J.rifle = joint(wrist, "rifle", [-s * 0.05, -0.29, 0.02], [Math.PI / 2 - 0.08, 0, 0]);
      J.gunBody = joint(gun, "gunBody");
      buildRifle(J.gunBody);
    }
  }

  // ================= 背中 =================
  const back = J.backpack = joint(chest, "backpack", [0, 0.8, -0.98]);
  // 胸の背中へ食い込ませる取り付け台
  part(back, cbox(1.0, 0.8, 0.5, { c: 0.04 }), M.frame, [0, 0.02, 0.2]);
  const pack = part(back, cbox(1.3, 1.0, 0.56, { b: { x: 0.8 }, k: { x: 0.85, y: 0.85 }, c: 0.07 }), M.main, [0, 0.05, -0.2]);
  const packPanel = on(pack, cbox(0.76, 0.54, 0.1, { c: 0.025 }), M.sub, [0, 0.05, -0.27]);
  vents(packPanel, M, 0.6, 0.36, 6, [0, -0.02, -0.055], [0, Math.PI, 0]);
  deco(back, drawText("NO STEP", pal.mark, { frame: true }), 0.38, 0.1, [0, 0.47, -0.49], [0, Math.PI, 0]);
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    // メインブースター: V 字に開いた 2 基
    const booster = part(back, cbox(0.54, 1.0, 0.7, { k: { x: 0.85, y: 0.8 }, c: 0.05 }), M.sub, [s * 0.44, -0.18, -0.48], [0, 0, s * 0.12]);
    on(booster, cbox(0.1, 0.9, 0.86, { c: 0.025 }), M.main, [s * 0.28, 0, -0.02]);
    on(booster, cbox(0.04, 0.5, 0.04), M.accent, [s * 0.33, 0.1, 0.3]);
    addNozzle(back, [s * 0.48, -0.58, -0.68], [1.3, 0, s * 0.15], 0.21, 0.58, { big: true, group: "main" });
    trailFrom.push(new THREE.Object3D());
    trailFrom.at(-1).position.set(s * 0.5, -0.68, -1.0);
    back.add(trailFrom.at(-1));
    addNozzle(back, [s * 0.42, -0.74, -0.26], [0.15, 0, s * 0.1], 0.1, 0.2, { group: "lift" });
    // 安定翼（ブーストとホバーで後ろへ開く）
    const wing = J[`wing${side}`] = joint(back, `wing${side}`, [s * 0.66, 0.38, -0.36], [0.35, 0, s * 0.55]);
    part(wing, cbox(0.14, 0.24, 0.3, { c: 0.02 }), M.frame, [0, 0, 0]);
    const fin = part(wing, cbox(0.07, 0.4, 1.5, { k: { y: 0.3, dy: 0.12 }, f: { y: 0.8 }, c: 0.02 }), M.main, [0, 0, -0.6]);
    on(fin, cbox(0.08, 0.16, 0.5), M.accent, [0, 0.05, -0.2]);
    addNozzle(wing, [0, -0.12, -1.15], [1.45, 0, 0], 0.06, 0.16, { group: "main" });
    part(wing, cbox(0.08, 0.14, 0.8, { c: 0.02 }), M.sub, [0, -0.12, -0.75]);
  }

  // ================= 露出した配線 =================
  // ライフル → 背中の発電機（太い電源ケーブル）と右の前腕
  cab({ obj: J.gunBody, pos: [0.25, 0.44, -0.2], dir: [1, 0.2, -0.4] }, { obj: back, pos: [-0.55, -0.66, 0.05], dir: [-0.6, -0.8, 0.4] }, { r: 0.068, sag: 0.45, tension: 0.35, segs: 28 });
  cab({ obj: J.gunBody, pos: [0.2, 0.25, 0.6], dir: [1, -0.3, 0] }, { obj: J.elbowR, pos: [0.33, -1.2, 0.2], dir: [0.6, -0.4, 0.4] }, { r: 0.036, sag: 0.2, mat: M.cable });
  // ブレードの発振器 → 左の上腕
  cab({ obj: J.bladeUnit, pos: [0, 0.62, -0.14], dir: [0, 1, -0.3] }, { obj: J.upperArmL, pos: [0.24, -0.98, -0.24], dir: [0.2, -1, -0.2] }, { r: 0.042, sag: 0.15, mat: M.cable });
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    cab({ obj: chest, pos: [s * 0.17, 1.36, -0.32], dir: [0, 1, -0.3] }, { obj: J.head, pos: [s * 0.13, 0.0, -0.36], dir: [0, -1, -0.3] }, { r: 0.03, sag: 0.15, plug: true });
    cab({ obj: chest, pos: [s * 0.42, 0.2, -0.62], dir: [s * 0.2, -1, -0.3] }, { obj: pelvis, pos: [s * 0.32, 0.32, -0.42], dir: [0, 1, -0.4] }, { r: 0.042, sag: 0.25, mat: s > 0 ? M.rubber : M.cable });
    cab({ obj: pelvis, pos: [s * 0.4, -0.05, -0.38], dir: [s * 0.3, -1, -0.4] }, { obj: J[`hip${side}`], pos: [s * 0.13, -0.56, -0.25], dir: [0, 1, -0.5] }, { r: 0.034, sag: 0.2 });
    cab({ obj: J[`hip${side}`], pos: [s * 0.19, -1.78, -0.23], dir: [0, -1, -0.4] }, { obj: J[`knee${side}`], pos: [s * 0.19, -0.4, -0.32], dir: [0, 1, -0.4] }, { r: 0.036, sag: 0.2, mat: M.cable });
    cab({ obj: J[`upperArm${side}`], pos: [0, -1.08, -0.21], dir: [0, -1, -0.4] }, { obj: J[`elbow${side}`], pos: [0, -0.3, -0.32], dir: [0, 1, -0.4] }, { r: 0.03, sag: 0.18 });
  }

  // 長銃身のバッテリー式ライフル。光る部品は使わず、銃身の放熱板・覆い・配線で見せる
  function buildRifle(g) {
    // 銃の座標系: 銃身が +z、上が +y、握る位置が原点
    part(g, cbox(0.15, 0.42, 0.21, { b: { dz: -0.07 }, c: 0.025 }), M.frame, [0, -0.06, 0]);
    part(g, cbox(0.19, 0.06, 0.36), M.frame, [0, -0.04, 0.2]);
    // 機関部
    const recv = part(g, cbox(0.38, 0.48, 1.45, { f: { y: 0.8 }, k: { y: 0.9 }, c: 0.04 }), M.sub, [0, 0.34, 0.25]);
    part(g, cbox(0.4, 0.16, 1.0, { c: 0.03 }), M.main, [0, 0.62, 0.2]);
    for (const t of [-1, 1]) {
      const side = on(recv, cbox(0.04, 0.32, 0.86, { c: 0.012 }), M.main, [t * 0.2, 0, 0.1]);
      bolts(side, M.metal, [[t * 0.025, 0.12, -0.36], [t * 0.025, 0.12, 0.36], [t * 0.025, -0.12, -0.36], [t * 0.025, -0.12, 0.36]], 0.018, "x");
    }
    on(recv, cbox(0.41, 0.025, 0.42), M.accent, [0, 0.12, 0.45]);
    deco(recv, drawText("PR-12", pal.mark, { sub: "PULSE RIFLE" }), 0.4, 0.17, [0.221, -0.02, 0.1], [0, Math.PI / 2, 0]);
    // 銃身: 細い芯と、穴の開いた覆い、放熱板
    part(g, cyl(0.09, 0.09, 2.2, 16, "z"), M.frame, [0, 0.34, 1.95]);
    const shroud = part(g, cbox(0.3, 0.3, 1.3, { f: { x: 0.85, y: 0.85 }, c: 0.04 }), M.sub, [0, 0.34, 1.55]);
    // 覆いは先へ行くほど細いので、穴も面に沿わせて内へ寄せる
    for (let i = 0; i < 5; i++) for (const t of [-1, 1]) {
      const z = -0.45 + i * 0.22;
      on(shroud, cbox(0.02, 0.1, 0.14, { c: 0.005 }), M.dark, [t * 0.15 * (1 - 0.15 * (z + 0.65) / 1.3), 0, z]);
    }
    for (let i = 0; i < 6; i++) part(g, cbox(0.36, 0.36, 0.03, { c: 0.008 }), M.frame, [0, 0.34, 2.32 + i * 0.11]);
    // 銃口: 四角い放射器と 4 本の電極
    part(g, cbox(0.34, 0.34, 0.3, { f: { x: 0.85, y: 0.85 }, c: 0.03 }), M.sub, [0, 0.34, 3.05]);
    part(g, cbox(0.22, 0.22, 0.05), M.dark, [0, 0.34, 3.21]);
    for (const [x, y] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) part(g, cbox(0.05, 0.05, 0.42, { c: 0.01 }), M.metal, [x * 0.085, 0.34 + y * 0.085, 3.3]);
    // 照準器（レンズは黒い鏡）
    const scope = part(g, cbox(0.17, 0.17, 0.5, { c: 0.025 }), M.frame, [0, 0.79, 0.3]);
    on(scope, cyl(0.055, 0.055, 0.04, 16, "z"), M.lens, [0, 0, 0.25]);
    part(g, cbox(0.08, 0.1, 0.2), M.frame, [0, 0.68, 0.3]);
    // バッテリーの差し込み口（後ろの下）
    part(g, cbox(0.44, 0.12, 0.86, { c: 0.02 }), M.frame, [0, 0.07, -0.5]);
    part(g, cbox(0.46, 0.06, 0.1), M.metal, [0, 0.02, -0.06]);
    const bat = J.battery = joint(g, "battery", [0, -0.18, -0.5]);
    bat.add(makeBattery());
    // 骨組みだけの銃床
    for (const t of [-1, 1]) part(g, cbox(0.04, 0.06, 0.66), M.frame, [t * 0.1, 0.42, -0.72]);
    part(g, cbox(0.26, 0.44, 0.08, { c: 0.02 }), M.rubber, [0, 0.33, -1.06]);
    part(g, cbox(0.04, 0.34, 0.04), M.frame, [0, 0.28, -1.0]);
    // 配線の差し込み口の台
    part(g, cbox(0.1, 0.16, 0.26, { c: 0.02 }), M.frame, [0.2, 0.44, -0.2]);
  }

  return {
    thigh: THIGH, shin: SHIN, pelvisY: PELVIS_Y, makeBattery,
    muzzle: [0, 0.34, 3.45],
    palm: [0, -0.44, 0],
    vent: { pos: [0.13, 0.26, 0], dir: [1, 0.4, 0] },
    // 2 眼のカメラ: 待機中はゆっくり別々に見回し、絞りが息をするように動く。撃つときは正面に寄り目
    animate({ time, h, fire }) {
      for (const e of eyes) {
        const yaw = fire ? -e.s * 0.06 : Math.sin(time * 0.7 + e.s) * 0.12 * (1 - h * 0.5) + Math.sin(time * 2.9) * 0.02;
        const pitch = fire ? 0 : Math.sin(time * 0.53 + e.s * 2) * 0.06;
        e.cam.rotation.set(pitch, yaw, 0);
        const f = fire ? 0.8 : 1 + Math.sin(time * 1.3 + e.s) * 0.12;
        e.iris.scale.set(f, f, 1);
        e.pupil.scale.setScalar(fire ? 1.25 : 1);
      }
    },
    onPalette(p) {
      M.eyeDim.emissive.set(p.eye);
      M.visor.color.set(p.glass);
    },
  };
}

function drawEmblem(pal) {
  return (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2, r = w * 0.44;
    // 六角形の中に、翼をたたんで降りる鷹
    ctx.fillStyle = "#151515";
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 6 + i * Math.PI / 3;
      ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = w * 0.035;
    ctx.stroke();
    ctx.fillStyle = pal.mark;
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.55);
    ctx.lineTo(cx + r * 0.55, cy - r * 0.05);
    ctx.lineTo(cx + r * 0.18, cy + r * 0.0);
    ctx.lineTo(cx + r * 0.12, cy + r * 0.55);
    ctx.lineTo(cx, cy + r * 0.35);
    ctx.lineTo(cx - r * 0.12, cy + r * 0.55);
    ctx.lineTo(cx - r * 0.18, cy + r * 0.0);
    ctx.lineTo(cx - r * 0.55, cy - r * 0.05);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = pal.accent;
    ctx.beginPath();
    ctx.arc(cx, cy - r * 0.22, r * 0.08, 0, Math.PI * 2);
    ctx.fill();
  };
}
