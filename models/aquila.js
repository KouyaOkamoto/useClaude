// AQUILA — 中量二脚・強襲型（全高およそ 10.5 m、単位はメートル）。
// 「象徴・英雄」の機体。敵陣へ単騎で突っ込み、味方の道を切り開く。両手にロングバレルのショットガン。
// 設計図（三面図とパーツ構成表）を先に描いてから組んだ機体（第2版）。形の原則:
//   - 重さは肩・胸・背中に集め、腰を細く絞り、脚は先が尖って終わる（平らな足裏はない）
//   - 装甲の端は前で尖って後ろへ流れる。細い紺の骨格に白い曲面の殻を被せ、殻と殻の間に隙間を残す
//   - 首なし。胸と頭は前へ突き出す一つの楔で、先端は鷲のくちばしのように少し下へ曲がる。目は楔の下面
//   - すねは側面で裾の広がる三角の刃（後ろの角が蹴爪）、足は前へ伸びる鉤爪
//   - 背中の V 字翼は後ろへ大きく流れる刃。左肩だけ後ろへ流れる大きな盾
//   - 膝を 55° 曲げて腰を落とした構えが標準。腰の関節は紺の外装の内側に隠す（中に回転軸がある）
// 殻は kit.js の shell（側面の輪郭を押し出して、場所ごとに厚みを変える）で作る。
// 殻は「その部位の関節の向きを打ち消した入れ物」に置き、構えたときの世界の向きで輪郭を書く。
//
//   import { createAquila } from "../../models/aquila.js";
//   const robot = createAquila({ palette: "hero" });
//   scene.add(robot.object);
//   robot.update(time, dt);
// 動きは KESTREL / GOSHAWK と同じ biped.js（構えだけ違う: 銃口を前下がりにして待ち、撃つときに持ち上げる）。
import * as THREE from "three";
import { cbox, cyl, shell, part, joint, vents, bolts, drawStripes, drawText } from "./kit.js";
import { paint, flameMaterial } from "./paint.js";
import { makePiston, buildHand } from "./mech.js";
import { createBiped, glowTexture } from "./biped.js";

export const meta = {
  id: "aquila",
  name: "AQUILA",
  subtitle: "中量二脚・強襲型",
  description: "敵陣へ単騎で突っ込み、味方の道を切り開く英雄の機体。前へ尖る胸の楔、後ろへ流れる V 字の翼と左肩の盾、鉤爪の脚。両手のロングバレル・ショットガンは前下がりに構え、撃つときに持ち上げる。",
  height: 10.5,
};

export const PALETTES = {
  hero:    { label: "白×紺×金", main: "#d8d5cc", sub: "#26324a", accent: "#c8a24a", frame: "#17191d", eye: "#8fe3ff", glow: "#a8d8ff", mark: "#1d2433", glass: "#1d3340" },
  knight:  { label: "黒×金",     main: "#2e2f33", sub: "#16171a", accent: "#c9a650", frame: "#0f1012", eye: "#ffcc66", glow: "#ffd28a", mark: "#d9d2bf", glass: "#2e2a22" },
  crimson: { label: "紅×白",     main: "#9a1e24", sub: "#dcd8cf", accent: "#d7b25a", frame: "#141213", eye: "#ff5a4a", glow: "#ff9a6a", mark: "#efe9dc", glass: "#3a2224" },
  azure:   { label: "蒼×銀",     main: "#2c4f86", sub: "#c4c8ce", accent: "#e6e2d6", frame: "#15181d", eye: "#7affd8", glow: "#9af0ff", mark: "#e6e2d6", glass: "#1b3040" },
};

function makeMaterials(p) {
  const std = (color, metalness, roughness, extra = {}) =>
    new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });
  return {
    // 装甲は半つや、関節と銃は無光沢の金属（セクション5）
    main: paint(std(p.main, 0.18, 0.52), { grime: 0.35, wear: 0.5, panel: 0.62 }),
    sub: paint(std(p.sub, 0.45, 0.5), { grime: 0.45, wear: 0.6, panel: 0.48 }),
    // 差し色の金は金属らしく少し光らせる（発光はさせない）
    accent: paint(std(p.accent, 0.8, 0.3), { grime: 0.25, wear: 0.4 }),
    frame: paint(std(p.frame, 0.75, 0.42), { grime: 0.5, wear: 0.5, bare: "#70757a" }),
    gun: paint(std(p.frame, 0.7, 0.55), { grime: 0.45, wear: 0.65, bare: "#6a6e72" }),
    metal: std("#a6acb1", 0.95, 0.24),
    piston: std("#d6dadd", 1, 0.1),
    dark: std("#0a0b0c", 0.5, 0.7),
    rubber: std("#141414", 0.1, 0.85),
    lens: new THREE.MeshPhysicalMaterial({ color: "#030405", metalness: 0.2, roughness: 0.02, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 2.2 }),
    barrel: std("#22262c", 0.95, 0.3),
    visor: new THREE.MeshPhysicalMaterial({
      color: p.glass, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.45,
      clearcoat: 1, clearcoatRoughness: 0.01, ior: 1.52, specularIntensity: 1, envMapIntensity: 4,
      depthWrite: false, side: THREE.FrontSide,
    }),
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
    bladeCore: new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    bladeOuter: new THREE.MeshBasicMaterial({ color: new THREE.Color(p.glow).multiplyScalar(1.3), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    groundGlow: new THREE.MeshBasicMaterial({ map: glowTexture(), color: p.glow, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
  };
}

const THIGH = 2.45, SHIN = 2.45;
const PELVIS_Y = 5.0;
// 標準の構え: 腿を前へ 35°、膝を 55° 曲げ、足首で足を水平に戻す。上体は腰から 15° 前へ
const HIP_X = -0.61, KNEE_X = 0.96, ANKLE_X = -(KNEE_X + HIP_X), LEAN = 0.26;
// 腕: 肩は前傾を打ち消した入れ物（chestW）に付くので、角度は世界の向き。銃口は前下がり 35°、撃つときは肩を AIM だけ上げる
const SHOULDER_X = -0.2, ELBOW_X = -0.75, AIM = 0.62;

export function createAquila({ palette = "hero" } = {}) {
  return createBiped({
    meta, palettes: PALETTES, palette, makeMaterials, build,
    // 重い盾と翼を背負った突撃機: 最高速は GOSHAWK 並み、ダッシュは強く、旋回は重い
    drive: { maxSpeed: 24, accel: 32, turnRate: 3.0, arena: 70, dashSpeed: 78, bdSpeed: 48, bdAccel: 38, bdTurn: 1.7 },
    gait: { stride: 2.6, cycle: 1.7, duty: 0.6, lift: 0.55, crouch: 0.22 },
  });
}

const clamp01 = t => Math.min(1, Math.max(0, t));
const mix = (a, b, t) => a + (b - a) * clamp01(t);
// 折れ線の関数: [[x, y], ...] を x で引く
const table = rows => x => {
  if (x <= rows[0][0]) return rows[0][1];
  for (let i = 1; i < rows.length; i++) if (x <= rows[i][0]) return mix(rows[i - 1][1], rows[i][1], (x - rows[i - 1][0]) / (rows[i][0] - rows[i - 1][0]));
  return rows.at(-1)[1];
};

function build({ M, pal, J, body, addNozzle, pistons, cab, deco, trailFrom }) {
  const on = (mesh, geo, mat, pos, rot) => part(mesh, geo, mat, pos, rot);

  // ドラム弾倉（ショットガンの下に差す。上が差し込み口）。予備・捨てる・運ぶのにも使う
  function makeBattery() {
    const g = new THREE.Group();
    g.name = "drumMag";
    const drum = part(g, cyl(0.34, 0.34, 0.36, 24, "x"), M.sub, [0, -0.2, 0]);
    for (const x of [-0.19, 0.19]) part(g, cyl(0.36, 0.36, 0.05, 24, "x"), M.frame, [x, -0.2, 0]);
    part(g, cyl(0.1, 0.1, 0.4, 12, "x"), M.metal, [0, -0.2, 0]);
    part(g, cbox(0.24, 0.34, 0.3, { t: { z: 0.8 }, c: 0.02 }), M.frame, [0, 0.1, 0]);
    part(g, cbox(0.2, 0.06, 0.26), M.metal, [0, 0.28, 0]);
    const label = on(drum, cbox(0.02, 0.18, 0.3), M.hazard, [0.18, 0.08, 0]);
    deco(label, drawText("12GA", "#151515", { sub: "HE-SLUG" }), 0.28, 0.15, [0.011, 0, 0], [0, Math.PI / 2, 0]).name = "decal";
    return g;
  }

  // ================= 腰（細く絞った紺の外装。関節は外から見せない）=================
  const pelvis = J.pelvis = joint(body, "pelvis", [0, PELVIS_Y, 0]);
  part(pelvis, cbox(1.3, 0.8, 1.0, { c: 0.05 }), M.frame, [0, -0.1, 0]);
  part(pelvis, cyl(0.26, 0.26, 2.2, 16, "x"), M.metal, [0, -0.25, 0]);
  part(pelvis, shell([[-0.62, 0.5], [0.55, 0.5], ["q", 0.78, 0.0], [0.42, -0.48], [-0.5, -0.52], ["q", -0.82, 0.0], [-0.62, 0.5]],
    { depth: 1.0, bevel: 0.08, width: (u, v) => 1.4 - 0.25 * clamp01((-v + 0.1) / 0.6) }), M.sub, [0, 0.0, 0]).name = "waistLower";
  // 股: 下へ尖る小さな板
  part(pelvis, shell([[0.2, -0.3], [0.6, -0.3], [0.45, -0.8], [0.18, -0.95]], { depth: 0.55, bevel: 0.05, width: (u, v) => mix(1, 0.5, (-v - 0.3) / 0.6) }), M.frame);
  addNozzle(pelvis, [0, -0.5, -0.4], [0.3, 0, 0], 0.11, 0.24, { group: "lift" });
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    // 股関節を外から覆う紺の小さな殻
    const skirt = J[`skirt${side}`] = joint(pelvis, `skirt${side}`, [s * 0.85, 0.1, 0], [0, 0, s * 0.1]);
    part(skirt, cbox(0.3, 0.3, 0.5, { c: 0.03 }), M.frame, [s * 0.1, 0, 0]);
    part(skirt, shell([[-0.5, 0.25], [0.45, 0.25], ["q", 0.62, -0.25], [0.15, -0.6], [-0.42, -0.5], ["q", -0.62, -0.1], [-0.5, 0.25]], { depth: 0.2, bevel: 0.05 }), M.sub, [s * 0.52, -0.15, 0]);
    addNozzle(skirt, [s * 0.62, -0.2, 0.15], [0, 0, s * Math.PI / 2], 0.08, 0.18, { group: s > 0 ? "qbPx" : "qbNx" });
    if (s > 0) {
      // 予備のドラム弾倉（左の腰の後ろ）
      part(skirt, cbox(0.5, 0.12, 0.12), M.frame, [s * 0.72, -0.12, -0.35]);
      part(skirt, cbox(0.1, 0.3, 0.12), M.frame, [s * 0.92, -0.22, -0.35]);
      const spare = J.spare = joint(skirt, "spare", [s * 0.95, -0.4, -0.35]);
      spare.add(makeBattery());
    }
  }

  // ================= 脚 =================
  const KA = HIP_X + KNEE_X;
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    const hip = J[`hip${side}`] = joint(pelvis, `hip${side}`, [s * 0.98, -0.25, 0], [HIP_X, 0, s * 0.04]);
    part(hip, cyl(0.32, 0.32, 0.6, 18, "x"), M.frame);
    part(hip, cbox(0.5, 2.1, 0.5, { c: 0.05 }), M.frame, [0, -1.2, 0]);
    // 太もも: 骨格に、前と外へふくらむ殻。膝へ向けて細くなる（構えたときの世界の向きで書く）
    const thighW = joint(hip, `thighW${side}`, [0, 0, 0], [-HIP_X, 0, 0]);
    const thigh = part(thighW, shell([[-0.6, 0.15], ["q", -0.1, 0.62], [0.55, 0.32], ["q", 1.5, -0.42], [1.55, -1.42], [1.05, -1.62], ["q", 0.22, -0.85], [-0.6, 0.15]],
      { depth: 1.15, bevel: 0.1, width: (u, v) => mix(1, 0.68, -v / 1.6) }), M.main, [s * 0.06, 0, 0]);
    thigh.name = "thighShell";

    const knee = J[`knee${side}`] = joint(hip, `knee${side}`, [0, -THIGH, 0], [KNEE_X, 0, 0]);
    part(knee, cyl(0.28, 0.28, 0.7, 20, "x"), M.metal);
    for (const t of [-1, 1]) part(knee, cyl(0.33, 0.33, 0.12, 20, "x"), M.frame, [t * 0.35, 0, 0]);
    part(knee, cbox(0.45, 2.1, 0.45, { c: 0.04 }), M.frame, [0, -1.15, -0.05]);
    const kneeW = joint(knee, `kneeW${side}`, [0, 0, 0], [-KA, 0, 0]);
    // 膝の装甲: 前上へ尖る
    part(kneeW, shell([[-0.25, -0.3], [0.35, -0.52], ["q", 0.95, 0.05], [0.82, 0.82], ["q", 0.45, 0.32], [-0.15, 0.22]],
      { depth: 1.05, bevel: 0.07, width: (u, v) => mix(1, 0.42, (v + 0.3) / 1.1) }), M.main).name = "kneeArmor";
    // すね: 側面で裾の広がる三角の刃。前の線も後ろの線も直線で、後ろの角は蹴爪として尖る。正面では下へ細くなる
    const shin = part(kneeW, shell([[0.3, -0.3], [-0.45, -2.15], [-0.95, -2.05], [-2.3, -2.75], [-0.6, -0.15]],
      { depth: 1.0, bevel: 0.07, width: (u, v) => mix(1, 0.55, (-v - 0.2) / 2.0) * (u < -1.0 ? mix(1, 0.45, (-u - 1.0) / 1.3) : 1) }), M.main);
    shin.name = "shinBlade";
    deco(kneeW, drawText(s > 0 ? "01" : "02", pal.mark, { sub: "AQL" }), 0.34, 0.22, [s * 0.405, -1.15, -0.55], [0, s * Math.PI / 2, s * 0.1]);

    // 足首と足（構えで水平。前へ伸びる鉤爪と、後ろの短い蹴爪）
    const ankle = J[`ankle${side}`] = joint(knee, `ankle${side}`, [0, -SHIN, 0], [ANKLE_X, 0, -s * 0.04]);
    part(ankle, cyl(0.26, 0.26, 0.55, 16, "x"), M.metal);
    part(ankle, cbox(0.5, 0.4, 0.5, { c: 0.04 }), M.frame, [0, -0.18, 0]);
    part(ankle, shell([[-0.35, 0.05], [0.45, 0.0], [0.5, -0.65], [-0.45, -0.75], ["q", -0.85, -0.85], [-1.05, -0.95], ["q", -0.7, -0.3], [-0.35, 0.05]],
      { depth: 0.62, bevel: 0.06, width: u => u < -0.5 ? mix(1, 0.4, (-u - 0.5) / 0.55) : 1 }), M.sub).name = "heel";
    const toe = J[`toe${side}`] = joint(ankle, `toe${side}`, [0, -0.45, 0.45]);
    part(toe, cyl(0.12, 0.12, 0.66, 12, "x"), M.frame);
    part(toe, shell([[-0.15, 0.42], [0.25, 0.38], ["q", 1.2, 0.05], [1.85, -0.5], ["q", 1.0, -0.32], [-0.05, -0.3], [-0.2, 0.0]],
      { depth: 0.6, bevel: 0.06, width: u => mix(1, 0.3, u / 1.85) }), M.sub).name = "talon";
    // 爪の先は白
    part(toe, shell([[0.95, 0.12], ["q", 1.45, -0.1], [1.87, -0.51], ["q", 1.3, -0.33], [0.92, -0.32]],
      { depth: 1.0, bevel: 0.03, width: u => mix(0.4, 0.16, (u - 0.92) / 0.95) }), M.main);
    for (const z of [0.15, -0.45]) addNozzle(ankle, [0, -0.62, z], [0, 0, 0], 0.1, 0.12, { group: "lift", flame: 3 });
  }

  // ================= 胴 =================
  // 腰の関節（ひねりと前後の曲げ）。軸は紺の外装の内側に隠れる
  const waist = J.waist = joint(pelvis, "waist", [0, 0.42, 0], [LEAN, 0, 0]);
  for (let i = 0; i < 3; i++) part(waist, cbox(1.1 - i * 0.05, 0.14, 0.9 - i * 0.05, { c: 0.04 }), M.frame, [0, 0.06 + i * 0.15, 0]);
  part(waist, cyl(0.28, 0.28, 0.8, 14), M.metal, [0, 0.35, 0]);
  // 胸側の紺の外装: 腰側の外装に上からかぶさる
  part(waist, shell([[-0.58, -0.05], [0.5, -0.05], ["q", 0.72, 0.3], [0.5, 0.6], [-0.68, 0.6], ["q", -0.82, 0.28], [-0.58, -0.05]],
    { depth: 1.0, bevel: 0.08, width: (u, v) => 1.3 + 0.3 * clamp01(v / 0.6) }), M.sub).name = "waistUpper";

  const chest = J.chest = joint(waist, "chest", [0, 0.42, 0]);
  // 前傾を打ち消した入れ物。胸・肩・背中・頭はここに付ける
  const chestW = joint(chest, "chestW", [0, 0, 0], [-LEAN, 0, 0]);
  // 胸と頭の楔: 前へ突き出し、先端は鷲のくちばしのように少し下へ曲がる。背中は肩甲骨の高さで張り出す
  const chestW_v = table([[-0.55, 1.2], [0.5, 3.0], [1.4, 4.1], [2.15, 3.6], [2.6, 1.6]]);
  const chestW_u = u => u < 0.6 ? 1 : mix(1, 0.2, (u - 0.6) / 2.25);
  const wedge = [[0.1, -0.55], [1.03, 0.15], [2.0, 0.65], [2.85, 0.75], [2.7, 1.12], [1.7, 1.82], ["q", 0.8, 2.3], [-0.7, 2.4], ["q", -1.45, 2.25], [-1.55, 1.5], [-1.3, 0.4], [-0.7, -0.45]];
  part(chestW, shell(wedge, { depth: 1, bevel: 0.14, width: (u, v) => chestW_v(v) * chestW_u(u) }), M.main).name = "chestWedge";
  // くちばしの上の稜線に金の細い線
  part(chestW, shell([[2.75, 1.12], [1.7, 1.82], [1.0, 2.2], [1.0, 2.3], [1.73, 1.94], [2.78, 1.23]], { depth: 0.12, bevel: 0.02 }), M.accent);
  // 下面の紺の竜骨（目の後ろまで）
  part(chestW, shell([[0.1, -0.66], [1.0, -0.05], [1.45, 0.18], [1.4, 0.42], [0.9, 0.3], [0.05, -0.25]], { depth: 0.7, bevel: 0.05 }), M.sub);
  for (const s of [-1, 1]) {
    // 後ろへ跳ぶためのクイックブースト（前向き）
    part(chestW, cbox(0.32, 0.22, 0.3, { c: 0.03 }), M.frame, [s * 0.5, -0.3, 0.45]);
    addNozzle(chestW, [s * 0.5, -0.3, 0.58], [-Math.PI / 2 - 0.3, 0, 0], 0.06, 0.13, { group: "qbPz" });
  }

  // ================= 頭（楔の下面の目。首はなく、楔の下で左右・上下に振れる）=================
  const neck = J.neck = joint(chestW, "neck", [0, 0.5, 1.75]);
  const head = J.head = joint(neck, "head", [0, 0, 0]);
  part(head, cbox(0.95, 0.3, 0.6, { c: 0.04 }), M.frame, [0, -0.08, -0.05]);
  part(head, cbox(0.8, 0.16, 0.08, { c: 0.01 }), M.dark, [0, -0.1, 0.26]);
  part(head, cbox(0.7, 0.008, 0.004), M.eyeDim, [0, -0.05, 0.302]);
  const eyes = [];
  for (const s of [-1, 1]) {
    const cam = joint(head, s > 0 ? "eyeL" : "eyeR", [s * 0.2, -0.12, 0.3]);
    part(cam, cyl(0.05, 0.055, 0.08, 20, "z"), M.barrel);
    part(cam, cyl(0.058, 0.058, 0.014, 20, "z"), M.metal, [0, 0, 0.036]);
    const iris = part(cam, new THREE.TorusGeometry(0.03, 0.008, 8, 20), M.frame, [0, 0, 0.043]);
    part(cam, cyl(0.034, 0.034, 0.008, 20, "z"), M.lens, [0, 0, 0.044]);
    const pupil = part(cam, new THREE.CircleGeometry(0.016, 20), M.eye, [0, 0, 0.0505]);
    pupil.castShadow = false;
    part(cam, new THREE.RingGeometry(0.019, 0.026, 24), M.eyeDim, [0, 0, 0.0498]).castShadow = false;
    eyes.push({ cam, iris, pupil, s });
  }

  // ================= 腕 =================
  const guns = {};
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    const shoulder = J[`shoulder${side}`] = joint(chestW, `shoulder${side}`, [s * 2.35, 1.05, -0.05], [SHOULDER_X, 0, s * 0.06]);
    part(shoulder, cyl(0.38, 0.38, 0.72, 18, "x"), M.frame, [-s * 0.1, 0, 0]);
    part(chestW, cbox(0.6, 0.6, 0.7, { c: 0.04 }), M.frame, [s * 1.95, 1.05, -0.05]);
    // 肩の殻は肩の振りを打ち消して、構えの向きで書く
    const pauldron = J[`pauldron${side}`] = joint(shoulder, `pauldron${side}`, [0, 0, 0], [-SHOULDER_X, 0, -s * 0.06]);
    if (s > 0) {
      // 左肩の盾: 後ろへ流れる大きな曲面の殻（外へふくらむ）。紺の板に金のエンブレム
      part(pauldron, cbox(0.8, 0.8, 0.8, { c: 0.05 }), M.frame, [0.45, 0.0, -0.1]);
      const bulge = (u, v) => 0.8 + 0.22 * (1 - Math.min(1, ((v - 0.1) / 1.05) ** 2));
      const shield = part(pauldron, shell([[0.75, -0.2], ["q", 0.6, 0.85], [-0.3, 1.05], ["q", -1.3, 0.8], [-2.1, -0.45], ["q", -1.15, -0.35], [-0.45, -0.9], [0.4, -0.65]],
        { depth: 0.42, bevel: 0.08, width: u => u < -0.45 ? mix(1, 0.5, (-u - 0.45) / 1.65) : 1, bend: bulge }), M.main);
      shield.name = "shield";
      const boss = part(pauldron, cbox(0.1, 0.8, 0.8, { c: 0.04 }), M.sub, [1.24, 0.1, -0.3]);
      deco(boss, drawEmblem(pal), 0.68, 0.68, [0.051, 0, 0], [0, Math.PI / 2, 0], 512);
      deco(pauldron, drawText("AQL-01", pal.mark, { sub: "VANGUARD" }), 0.7, 0.28, [1.16, -0.45, -1.05], [0, Math.PI / 2, 0]);
    } else {
      // 右肩: 上外へ尖り、後ろへ流れる殻
      part(pauldron, cbox(0.6, 0.6, 0.7, { c: 0.04 }), M.frame, [s * 0.3, 0.15, 0]);
      part(pauldron, shell([[0.75, -0.05], ["q", 0.65, 1.0], [-0.25, 1.25], ["q", -1.3, 1.05], [-2.0, -0.1], ["q", -0.9, 0.05], [-0.3, -0.45], [0.45, -0.35]],
        { depth: 1.25, bevel: 0.08, width: u => u < -0.3 ? mix(1, 0.35, (-u - 0.3) / 1.7) : 1, bend: (u, v) => s * (0.3 + 0.2 * v) }), M.main).name = "pauldronShell";
    }

    const upper = J[`upperArm${side}`] = joint(shoulder, `upperArm${side}`, [0, -0.22, 0]);
    part(upper, cbox(0.42, 1.6, 0.46), M.frame, [0, -0.8, 0]);
    part(upper, cbox(0.56, 0.95, 0.6, { b: { x: 0.86, z: 0.86 }, c: 0.05 }), M.sub, [0, -0.85, 0]);
    // 外に出した油圧シリンダー（上腕 → 前腕）
    part(upper, cbox(0.2, 0.22, 0.22), M.frame, [s * 0.36, -0.42, -0.05]);

    const elbow = J[`elbow${side}`] = joint(upper, `elbow${side}`, [0, -1.67, 0], [ELBOW_X, 0, 0]);
    part(elbow, cyl(0.27, 0.27, 0.56, 16, "x"), M.metal);
    // 前腕: 大きく長い殻。肘に後ろ向きの突起
    const fa = part(elbow, shell([[-0.72, 0.42], [0.1, 0.25], ["q", 0.8, -0.45], [0.5, -1.42], [-0.05, -1.55], ["q", -0.6, -0.7], [-0.55, 0.05]],
      { depth: 0.86, bevel: 0.08, width: (u, v) => mix(1, 0.82, -v / 1.5) }), M.main);
    fa.name = "forearmShell";
    const hz = part(elbow, cbox(0.03, 0.2, 0.5), M.dark, [-s * 0.43, -0.45, -0.1]);
    deco(hz, drawStripes(pal.accent, "#151515", 4), 0.5, 0.18, [-s * 0.016, 0, 0], [0, -s * Math.PI / 2, 0]);
    part(elbow, cbox(0.62, 0.12, 0.7, { c: 0.025 }), M.frame, [0, -1.58, 0.04]);
    part(elbow, cbox(0.18, 0.2, 0.2), M.frame, [s * 0.36, -0.3, -0.05]);
    makePiston(M, pistons, upper, [s * 0.36, -0.42, -0.05], elbow, [s * 0.36, -0.3, -0.05], 0.06, 0.6);
    if (s > 0) {
      // 斬る動き（銃で殴る）に使う関節。光る刃は付けない（刃先を根元と同じ位置に置いて、跡も出さない）
      const unit = J.bladeUnit = joint(elbow, "bladeUnit", [s * 0.5, -0.86, 0]);
      J.blade = joint(unit, "blade", [0, -0.9, 0]);
      J.bladeTip = joint(J.blade, "bladeTip", [0, 0, 0]);
    }

    const wrist = J[`wrist${side}`] = joint(elbow, `wrist${side}`, [0, -1.66, 0], [0, 0, 0]);
    buildHand(M, wrist, s, 1.25, 1.1);
    const grip = joint(wrist, s < 0 ? "rifle" : "gunL", [-s * 0.05, -0.34, 0.2], [Math.PI / 2, 0, 0]);
    const gb = joint(grip, s < 0 ? "gunBody" : "gunBodyL");
    buildShotgun(gb, s < 0);
    guns[side] = gb;
    if (s < 0) { J.rifle = grip; J.gunBody = gb; }
  }

  // ================= 背中 =================
  const back = J.backpack = joint(chestW, "backpack", [0, 1.4, -1.5]);
  part(back, cbox(1.6, 1.3, 0.8, { b: { x: 0.85 }, c: 0.06 }), M.sub);
  vents(back, M, 0.8, 0.46, 6, [0, 0.1, -0.41], [0, Math.PI, 0]);
  deco(back, drawText("CAUTION", pal.mark, { sub: "WING HINGE", frame: true }), 0.5, 0.2, [0, -0.38, -0.405], [0, Math.PI, 0]);
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    // 翼の付け根の推進器（後ろ下へ噴く）
    part(back, cyl(0.24, 0.24, 0.8, 18, "y"), M.sub, [s * 0.7, -0.5, -0.2], [0.7, 0, 0]);
    addNozzle(back, [s * 0.7, -0.78, -0.43], [0.7, 0, 0], 0.16, 0.42, { big: true, group: "main" });
    trailFrom.push(new THREE.Object3D());
    trailFrom.at(-1).position.set(s * 0.75, -1.3, -0.95);
    back.add(trailFrom.at(-1));
    // V 字翼: 後ろへ大きく流れる刃。y 軸で 180° 回してあるので、z の回転を足すと外へ開き、x の回転を引くと後ろへ倒れる
    // 翼の外側（-s x）が前下の縁で、曲線にする。内側（+s x）は直線
    const wing = J[`wing${side}`] = joint(back, `wing${side}`, [s * 0.6, 0.45, -0.1], [-0.83, Math.PI, s * 0.535]);
    part(wing, cbox(0.55, 0.6, 0.55, { c: 0.04 }), M.frame);
    part(wing, cyl(0.22, 0.22, 0.75, 14, "x"), M.metal);
    const o2x = pts => pts.map(p => p[0] === "q" ? ["q", -s * p[1], p[2]] : [-s * p[0], p[1]]);
    const blade = part(wing, shell(o2x([[0.5, 0.15], ["q", 0.8, 2.4], [0.08, 4.3], [-0.12, 3.9], ["q", -0.35, 1.9], [-0.4, 0.15]]),
      { axis: "z", depth: 0.34, bevel: 0.06, width: (u, v) => mix(1, 0.45, v / 4.3) }), M.main);
    blade.name = "wing";
    part(wing, cbox(0.05, 2.6, 0.36, { t: { z: 0.6 } }), M.accent, [s * 0.28, 1.8, 0]);
  }

  // ================= 露出した配線 =================
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    // 手首の外側から銃の機関部へ: 給弾ケーブル
    cab({ obj: guns[side], pos: [s * 0.24, 0.42, -0.1], dir: [s, 0.3, -0.5] }, { obj: J[`elbow${side}`], pos: [s * 0.45, -1.25, 0.15], dir: [s * 0.6, -0.5, 0.4] }, { r: 0.07, sag: 0.35, tension: 0.35, segs: 26 });
    cab({ obj: J[`elbow${side}`], pos: [s * 0.25, 0.0, -0.42], dir: [0, 1, -0.4] }, { obj: J[`upperArm${side}`], pos: [s * 0.18, -1.3, -0.25], dir: [0, -1, -0.4] }, { r: 0.035, sag: 0.18, mat: M.cable });
    cab({ obj: chestW, pos: [s * 0.45, -0.3, -0.6], dir: [s * 0.2, -1, -0.3] }, { obj: pelvis, pos: [s * 0.45, 0.4, -0.62], dir: [0, 1, -0.4] }, { r: 0.045, sag: 0.25, mat: s > 0 ? M.rubber : M.cable });
    cab({ obj: pelvis, pos: [s * 0.55, -0.25, -0.45], dir: [s * 0.3, -1, -0.4] }, { obj: J[`hip${side}`], pos: [s * 0.2, -0.6, -0.3], dir: [0, 1, -0.5] }, { r: 0.04, sag: 0.2 });
    cab({ obj: J[`hip${side}`], pos: [s * 0.22, -1.95, -0.3], dir: [0, -1, -0.4] }, { obj: J[`knee${side}`], pos: [s * 0.22, -0.45, -0.3], dir: [0, 1, -0.4] }, { r: 0.04, sag: 0.2, mat: M.cable });
    cab({ obj: back, pos: [s * 0.45, 0.55, -0.35], dir: [s * 0.3, 1, -0.4] }, { obj: J[`wing${side}`], pos: [0, 0.1, 0.3], dir: [0, -0.3, 1] }, { r: 0.05, sag: 0.25, mat: M.rubber });
  }

  // ロングバレルのショットガン（銃の座標系: 銃身が +z、上が +y、握る位置が原点）。光る部品は使わない
  function buildShotgun(g, primary) {
    part(g, cbox(0.17, 0.46, 0.24, { b: { dz: -0.08 }, c: 0.03 }), M.gun, [0, -0.06, 0]);
    // 機関部
    const recv = part(g, cbox(0.44, 0.6, 1.4, { f: { y: 0.85 }, k: { y: 0.9 }, c: 0.05 }), M.sub, [0, 0.4, 0.3]);
    part(g, cbox(0.46, 0.14, 1.1, { c: 0.03 }), M.gun, [0, 0.7, 0.25]);
    for (const t of [-1, 1]) {
      const sidePlate = on(recv, cbox(0.04, 0.38, 0.9, { c: 0.012 }), M.gun, [t * 0.235, 0.02, 0.1]);
      bolts(sidePlate, M.metal, [[t * 0.025, 0.14, -0.38], [t * 0.025, 0.14, 0.38], [t * 0.025, -0.14, -0.38], [t * 0.025, -0.14, 0.38]], 0.02, "x");
    }
    // 排莢口（右）
    part(g, cbox(0.03, 0.16, 0.36), M.dark, [0.24, 0.5, 0.55]);
    deco(recv, drawText(primary ? "SG-40" : "SG-40L", pal.mark, { sub: "BREACHER 12GA" }), 0.46, 0.18, [-0.258, -0.06, 0.05], [0, -Math.PI / 2, 0]);
    // 銃身: 太い芯、上の放熱覆い、下の筒、先端のマズルブレーキ
    part(g, cyl(0.13, 0.13, 3.1, 18, "z"), M.gun, [0, 0.42, 2.55]);
    const shroud = part(g, cbox(0.3, 0.12, 2.2, { c: 0.03 }), M.sub, [0, 0.6, 2.1]);
    for (let i = 0; i < 6; i++) on(shroud, cbox(0.18, 0.03, 0.16), M.dark, [0, 0.055, -0.85 + i * 0.34]);
    part(g, cyl(0.09, 0.09, 1.9, 14, "z"), M.gun, [0, 0.18, 1.9]);
    for (const z of [1.3, 2.3]) part(g, cbox(0.3, 0.42, 0.1, { c: 0.02 }), M.frame, [0, 0.32, z]);
    const brake = part(g, cbox(0.36, 0.36, 0.48, { c: 0.04 }), M.frame, [0, 0.42, 4.2]);
    for (const t of [-1, 1]) for (let i = 0; i < 3; i++) on(brake, cbox(0.02, 0.22, 0.08), M.dark, [t * 0.18, 0, -0.14 + i * 0.14]);
    part(g, cyl(0.1, 0.1, 0.04, 14, "z"), M.dark, [0, 0.42, 4.45]);
    // 照準器
    const scope = part(g, cbox(0.16, 0.16, 0.42, { c: 0.025 }), M.frame, [0, 0.89, 0.35]);
    on(scope, cyl(0.05, 0.05, 0.04, 16, "z"), M.lens, [0, 0, 0.21]);
    part(g, cbox(0.08, 0.12, 0.2), M.frame, [0, 0.79, 0.35]);
    // ドラム弾倉の差し込み口
    part(g, cbox(0.32, 0.12, 0.42, { c: 0.02 }), M.frame, [0, 0.07, 0.55]);
    const mag = joint(g, primary ? "battery" : "drumL", [0, -0.12, 0.55]);
    mag.add(makeBattery());
    if (primary) J.battery = mag;
    // 骨組みだけの銃床
    for (const t of [-1, 1]) part(g, cbox(0.05, 0.07, 1.0), M.frame, [t * 0.11, 0.5, -0.8]);
    part(g, cbox(0.3, 0.5, 0.1, { c: 0.02 }), M.rubber, [0, 0.42, -1.3]);
    part(g, cbox(0.05, 0.4, 0.05), M.frame, [0, 0.36, -1.22]);
    // 給弾ケーブルの差し込み口
    part(g, cbox(0.12, 0.18, 0.28, { c: 0.02 }), M.frame, [primary ? -0.24 : 0.24, 0.42, -0.1]);
  }

  let aim = 0, lastT = null;
  return {
    thigh: THIGH, shin: SHIN, pelvisY: PELVIS_Y, makeBattery,
    muzzle: [0, 0.42, 4.5],
    palm: [0, -0.5, 0],
    // 肩幅が広く銃も長いので、リロードでは右の銃を体の前へ大きく寄せる
    reloadArm: { elbow: -0.5, pitch: -0.5, yaw: 0.7, roll: 0.35, tilt: 0.6 },
    vent: { pos: [0.1, 0.3, 0], dir: [1, 0.4, 0] },
    animate({ time, h, fire, reloading, slashing }) {
      const dt = lastT === null ? 0 : Math.min(0.05, Math.max(0, time - lastT));
      lastT = time;
      // 撃つときは前下がりの銃口を持ち上げて水平に構える（左はリロードと斬りの間は持ち上げない）
      // リロード中は左手が右の銃へ届くよう、右腕もここでは動かさない（biped が IK の前に寄せている）
      aim += ((fire && !reloading ? 1 : 0) - aim) * Math.min(1, dt * 9);
      if (!reloading) J.shoulderR.rotation.x -= AIM * aim;
      if (!reloading && !slashing) J.shoulderL.rotation.x -= AIM * aim;
      for (const e of eyes) {
        const yaw = fire ? -e.s * 0.05 : Math.sin(time * 0.6 + e.s) * 0.1 * (1 - h * 0.5);
        const pitch = fire ? 0 : Math.sin(time * 0.47 + e.s * 2) * 0.05;
        e.cam.rotation.set(pitch, yaw, 0);
        const f = fire ? 0.8 : 1 + Math.sin(time * 1.2 + e.s) * 0.1;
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

// 盾のエンブレム: 円の中で翼を広げた鷲（金）
function drawEmblem(pal) {
  return (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2, r = w * 0.45;
    ctx.fillStyle = "#151515";
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = w * 0.03;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.92, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = pal.accent;
    // 翼（左右に 3 枚ずつの羽）
    for (const s of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(cx + s * r * 0.12, cy - r * 0.05 + i * r * 0.12);
        ctx.lineTo(cx + s * r * (0.78 - i * 0.12), cy - r * (0.42 - i * 0.12));
        ctx.lineTo(cx + s * r * (0.7 - i * 0.14), cy - r * (0.22 - i * 0.16));
        ctx.lineTo(cx + s * r * 0.12, cy + r * 0.12 + i * r * 0.12);
        ctx.closePath();
        ctx.fill();
      }
    }
    // 胴と頭、尾
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.5);
    ctx.lineTo(cx + r * 0.13, cy - r * 0.3);
    ctx.lineTo(cx + r * 0.14, cy + r * 0.35);
    ctx.lineTo(cx + r * 0.26, cy + r * 0.62);
    ctx.lineTo(cx, cy + r * 0.5);
    ctx.lineTo(cx - r * 0.26, cy + r * 0.62);
    ctx.lineTo(cx - r * 0.14, cy + r * 0.35);
    ctx.lineTo(cx - r * 0.13, cy - r * 0.3);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#151515";
    ctx.beginPath();
    ctx.arc(cx + r * 0.04, cy - r * 0.36, r * 0.035, 0, Math.PI * 2);
    ctx.fill();
  };
}
