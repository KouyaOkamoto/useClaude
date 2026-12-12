// AQUILA — 中量二脚・強襲型（直立で全高およそ 10.5 m、単位はメートル）。
// 「象徴・英雄」の機体。敵陣へ単騎で突っ込み、味方の道を切り開く。両手にロングバレルのショットガン。
// 設計図（三面図とパーツ構成表）を先に描き、それに合わせて組んだ最初の機体:
//   - 逆三角の上体。胸は前へ、背中は肩甲骨の高さで後ろへ張り出す
//   - 首なし。頭は胸の装甲に少し埋まる
//   - 背中の V 字ウイングが主役（正面から外へ約 22°、側面から後ろへ約 30°）。ダッシュで開いて倒れる
//   - 左肩だけ大型の盾（エンブレム）
//   - 膝を 55° 曲げて腰を落とした構えが標準。すねは側面から見て裾広がりの三角形
//   - 胸と腰の間、脚の付け根の関節は外装の内側に隠す（中に回転軸があり、溶接ではない）
//
//   import { createAquila } from "../../models/aquila.js";
//   const robot = createAquila({ palette: "hero" });
//   scene.add(robot.object);
//   robot.update(time, dt);
// 動きは KESTREL / GOSHAWK と同じ biped.js（構えだけ違う: 銃口を前下がりにして待ち、撃つときに持ち上げる）。
import * as THREE from "three";
import { cbox, hull, cyl, part, joint, vents, bolts, drawStripes, drawText } from "./kit.js";
import { paint, flameMaterial } from "./paint.js";
import { makePiston, buildHand } from "./mech.js";
import { createBiped, glowTexture } from "./biped.js";

export const meta = {
  id: "aquila",
  name: "AQUILA",
  subtitle: "中量二脚・強襲型",
  description: "敵陣へ単騎で突っ込み、味方の道を切り開く英雄の機体。背中の V 字ウイングと左肩の盾が目印。腰を落とした構えで、両手のロングバレル・ショットガンは前下がりに構え、撃つときに持ち上げる。",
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
    main: paint(std(p.main, 0.22, 0.42), { grime: 0.35, wear: 0.5, panel: 0.62 }),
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
// 標準の構え: 腿を前へ 35°、膝を 55° 曲げ、足首で足裏を水平に戻す。上体は腰から 15° 前へ
const HIP_X = -0.61, KNEE_X = 0.96, ANKLE_X = -(KNEE_X + HIP_X), LEAN = 0.26;
// 腕: 銃口を前下がり 35° にした待機の構え（上体の前傾の分を肩で戻す）。撃つときは肩を AIM だけ上げる
const SHOULDER_X = -0.46, ELBOW_X = -0.75, AIM = 0.62;

export function createAquila({ palette = "hero" } = {}) {
  return createBiped({
    meta, palettes: PALETTES, palette, makeMaterials, build,
    // 重い盾と翼を背負った突撃機: 最高速は GOSHAWK 並み、ダッシュは強く、旋回は重い
    drive: { maxSpeed: 24, accel: 32, turnRate: 3.0, arena: 70, dashSpeed: 78, bdSpeed: 48, bdAccel: 38, bdTurn: 1.7 },
    gait: { stride: 2.6, cycle: 1.7, duty: 0.6, lift: 0.55, crouch: 0.22 },
  });
}

function build({ M, pal, J, body, addNozzle, pistons, cab, deco, trailFrom }) {
  const on = (mesh, geo, mat, pos, rot) => part(mesh, geo, mat, pos, rot);
  const mirrorX = pts => [...pts, ...pts.filter(p => p[0] !== 0).map(([x, y, z]) => [-x, y, z])];

  // ドラム弾倉（ショットガンの下に差す。上が差し込み口）。予備・捨てる・運ぶのにも使う
  function makeBattery() {
    const g = new THREE.Group();
    g.name = "drumMag";
    const drum = part(g, cyl(0.34, 0.34, 0.36, 24, "x"), M.sub, [0, -0.2, 0]);
    for (const x of [-0.19, 0.19]) part(g, cyl(0.36, 0.36, 0.05, 24, "x"), M.frame, [x, -0.2, 0]);
    part(g, cyl(0.1, 0.1, 0.4, 12, "x"), M.metal, [0, -0.2, 0]);
    // 差し込み口へ向かう首
    part(g, cbox(0.24, 0.34, 0.3, { t: { z: 0.8 }, c: 0.02 }), M.frame, [0, 0.1, 0]);
    part(g, cbox(0.2, 0.06, 0.26), M.metal, [0, 0.28, 0]);
    const label = on(drum, cbox(0.02, 0.18, 0.3), M.hazard, [0.18, 0.08, 0]);
    deco(label, drawText("12GA", "#151515", { sub: "HE-SLUG" }), 0.28, 0.15, [0.011, 0, 0], [0, Math.PI / 2, 0]).name = "decal";
    return g;
  }

  // ================= 腰 =================
  const pelvis = J.pelvis = joint(body, "pelvis", [0, PELVIS_Y, 0]);
  part(pelvis, cbox(1.9, 0.75, 1.25, { c: 0.05 }), M.frame, [0, -0.05, 0]);
  part(pelvis, cyl(0.3, 0.3, 2.3, 16, "x"), M.metal, [0, -0.25, 0]);
  // 腰側の外装（胸側の外装がこの上に重なり、腰の関節を隠す）
  part(pelvis, cbox(2.25, 0.55, 1.55, { t: { x: 0.88, z: 0.9 }, c: 0.06 }), M.main, [0, 0.3, 0]);
  const crotch = part(pelvis, cbox(1.25, 1.05, 0.38, { b: { x: 0.5 }, f: { x: 0.8 }, c: 0.05 }), M.main, [0, -0.3, 0.7], [-0.12, 0, 0]);
  on(crotch, cbox(0.5, 0.6, 0.06, { b: { x: 0.4 } }), M.sub, [0, 0.0, 0.19]);
  bolts(crotch, M.metal, [[-0.38, 0.32, 0.19], [0.38, 0.32, 0.19]], 0.026);
  const rear = part(pelvis, cbox(1.7, 0.85, 0.42, { b: { x: 0.75 }, c: 0.05 }), M.main, [0, -0.1, -0.72], [0.22, 0, 0]);
  on(rear, cbox(0.9, 0.05, 0.04), M.sub, [0, 0.2, -0.2]);
  addNozzle(pelvis, [0, -0.45, -0.75], [0.3, 0, 0], 0.11, 0.24, { group: "lift" });
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    // 横の装甲板: 下へ開いて、腰を下広がりの台形に見せる
    const skirt = J[`skirt${side}`] = joint(pelvis, `skirt${side}`, [s * 1.0, 0.2, 0], [0, 0, s * 0.14]);
    part(skirt, cbox(0.42, 0.3, 0.7, { c: 0.03 }), M.frame, [-s * 0.08, 0, 0]);
    const plate = part(skirt, cbox(0.24, 1.15, 1.45, { b: { z: 0.72, dz: -0.06 }, f: { y: 0.8 }, c: 0.05 }), M.main, [s * 0.16, -0.42, 0]);
    on(plate, cbox(0.08, 0.68, 0.84, { b: { z: 0.75 }, c: 0.02 }), M.sub, [s * 0.13, 0, -0.02]);
    bolts(plate, M.metal, [[s * 0.125, 0.42, 0.5], [s * 0.125, 0.42, -0.5]], 0.026, "x");
    addNozzle(skirt, [s * 0.3, -0.25, 0.42], [0, 0, s * Math.PI / 2], 0.08, 0.18, { group: s > 0 ? "qbPx" : "qbNx" });
    if (s > 0) {
      // 予備のドラム弾倉の架台（左の腰）
      part(skirt, cbox(0.14, 0.24, 1.0, { c: 0.02 }), M.frame, [s * 0.33, -0.62, -0.15]);
      for (const z of [-0.5, 0.2]) part(skirt, cbox(0.14, 0.5, 0.07), M.frame, [s * 0.37, -0.42, z]);
      const spare = J.spare = joint(skirt, "spare", [s * 0.5, -0.4, -0.15]);
      spare.add(makeBattery());
    }
  }

  // ================= 脚 =================
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    const hip = J[`hip${side}`] = joint(pelvis, `hip${side}`, [s * 0.98, -0.25, 0], [HIP_X, 0, s * 0.04]);
    part(hip, cyl(0.36, 0.36, 0.62, 18, "x"), M.frame, [0, 0, 0]);
    part(hip, cbox(0.62, 2.2, 0.62), M.frame, [0, -1.15, 0]);
    // 太もも: 付け根が太く、膝へ向かって細くなる
    const thigh = part(hip, cbox(1.5, 1.95, 1.6, { b: { x: 0.68, z: 0.62 }, c: 0.08 }), M.main, [s * 0.02, -1.0, 0.04]);
    on(thigh, cbox(0.62, 1.15, 0.1, { b: { x: 0.7 }, c: 0.02 }), M.sub, [0, -0.05, 0.64], [0.16, 0, 0]);
    const thighS = on(thigh, cbox(0.1, 1.2, 0.9, { b: { z: 0.75 }, c: 0.02 }), M.sub, [s * 0.63, 0.05, 0], [0, 0, -s * 0.09]);
    bolts(thighS, M.metal, [[s * 0.055, 0.48, 0.32], [s * 0.055, 0.48, -0.32], [s * 0.055, -0.45, 0.26], [s * 0.055, -0.45, -0.26]], 0.026, "x");
    vents(thigh, M, 0.42, 0.34, 4, [-s * 0.6, 0.25, -0.1], [0, -s * Math.PI / 2 + s * 0.1, 0]);
    part(hip, cbox(0.26, 0.3, 0.26), M.frame, [0, -0.45, -0.42]);

    const knee = J[`knee${side}`] = joint(hip, `knee${side}`, [0, -THIGH, 0], [KNEE_X, 0, 0]);
    part(knee, cyl(0.3, 0.3, 0.72, 20, "x"), M.metal, [0, 0, 0]);
    for (const t of [-1, 1]) part(knee, cyl(0.34, 0.34, 0.12, 20, "x"), M.frame, [t * 0.36, 0, 0]);
    // すね: 構えたときに側面から見て裾広がりの三角形。膝の傾きを打ち消した入れ物の中に、世界の向きで形を置く
    //（傾いた入れ物に長い形を入れると、足を地面に合わせるときの外接箱が大きくなって足が浮くため）
    const kA = KNEE_X + HIP_X;
    const shinW = joint(knee, `shinW${side}`, [0, 0, 0], [-kA, 0, 0]);
    part(shinW, hull(mirrorX([
      [0.47, -0.12, 0.34], [0.47, -0.12, -0.32],
      [0.8, -2.36, 0.72], [0.8, -2.36, -1.72],
      [0.64, -1.3, 0.55],
    ])), M.main);
    part(knee, cbox(0.5, 2.2, 0.5), M.frame, [0, -1.2, -0.12]);
    // すねの前の稜線と、側面の装甲の重ね
    part(shinW, hull(mirrorX([[0.08, -0.3, 0.36], [0.12, -2.2, 0.73], [0.0, -2.25, 0.76], [0.0, -0.3, 0.38], [0.18, -1.2, 0.56]])), M.sub);
    for (const z of [0.1, -0.85]) {
      part(shinW, hull([[s * 0.66, -0.9, z + 0.32], [s * 0.66, -0.9, z - 0.32], [s * 0.79, -2.1, z + 0.38], [s * 0.79, -2.1, z - 0.42], [s * 0.58, -0.9, z], [s * 0.7, -2.1, z]]), M.sub);
    }
    bolts(shinW, M.metal, [[s * 0.72, -1.95, 0.5], [s * 0.72, -1.95, -0.2], [s * 0.72, -1.95, -1.1]], 0.028, "x");
    // 膝の装甲: 前へ少し尖る
    const kneeA = part(knee, cbox(1.06, 1.0, 0.62, { t: { x: 0.62, z: 0.5, dz: 0.16 }, f: { x: 0.72, y: 0.9 }, c: 0.07 }), M.main, [0, 0.12, 0.42], [-kA, 0, 0]);
    on(kneeA, cbox(0.4, 0.5, 0.08, { t: { x: 0.5 } }), M.sub, [0, -0.05, 0.3], [-0.1, 0, 0]);
    bolts(kneeA, M.metal, [[-0.3, -0.32, 0.3], [0.3, -0.32, 0.3]], 0.026);
    deco(shinW, drawText("CAUTION", pal.mark, { sub: "KNEE ACTUATOR", frame: true }), 0.4, 0.18, [0, -0.75, -0.735], [0.56, Math.PI, 0]);
    // 足首の上の油圧シリンダー（膝の後ろから足首へ）
    part(knee, cbox(0.24, 0.26, 0.24), M.frame, [0, -0.5, -0.4]);
    makePiston(M, pistons, hip, [0, -0.45, -0.52], knee, [0, -0.5, -0.5], 0.085, 1.05);

    // 足首と足（構えで足裏が水平になる）
    const ankle = J[`ankle${side}`] = joint(knee, `ankle${side}`, [0, -SHIN, 0], [ANKLE_X, 0, -s * 0.04]);
    part(ankle, cyl(0.26, 0.26, 0.6, 16, "x"), M.metal, [0, 0, 0]);
    part(ankle, cbox(0.7, 0.42, 0.7, { t: { x: 0.8, z: 0.8 } }), M.frame, [0, -0.12, 0.02]);
    const foot = part(ankle, cbox(1.6, 0.42, 1.9, { t: { x: 0.85, z: 0.86, dz: 0.05 }, c: 0.06 }), M.sub, [0, -0.32, 0.22]);
    on(foot, cbox(0.5, 0.08, 1.1, { f: { x: 0.6 }, c: 0.02 }), M.main, [0, 0.2, 0.15], [0.06, 0, 0]);
    const toe = J[`toe${side}`] = joint(ankle, `toe${side}`, [0, -0.4, 1.15]);
    part(toe, cbox(1.52, 0.36, 0.82, { f: { y: 0.45, dy: -0.08, x: 0.78 }, t: { z: 0.72, dz: -0.1 }, c: 0.05 }), M.sub, [0, 0.0, 0.38]);
    part(toe, cbox(1.4, 0.1, 0.74, { f: { x: 0.8 } }), M.rubber, [0, -0.16, 0.36]);
    part(toe, cyl(0.11, 0.11, 1.3, 12, "x"), M.frame, [0, 0, 0]);
    part(ankle, cbox(1.4, 0.46, 0.8, { t: { z: 0.7, dz: 0.08 }, k: { x: 0.8, y: 0.7 }, c: 0.05 }), M.sub, [0, -0.32, -0.72]);
    part(ankle, cbox(1.56, 0.1, 2.75, { c: 0.03 }), M.rubber, [0, -0.56, 0.18]);
    for (const z of [0.6, -0.5]) addNozzle(ankle, [0, -0.5, z], [0, 0, 0], 0.11, 0.13, { group: "lift", flame: 3 });
  }

  // ================= 胴 =================
  // 腰の関節（ひねりと前後の曲げ）。軸は外装の内側に隠れる
  const waist = J.waist = joint(pelvis, "waist", [0, 0.55, 0], [LEAN, 0, 0]);
  for (let i = 0; i < 3; i++) part(waist, cbox(1.4 - i * 0.05, 0.16, 1.0 - i * 0.05, { c: 0.04 }), M.frame, [0, 0.08 + i * 0.2, 0]);
  part(waist, cyl(0.3, 0.3, 0.8, 14), M.metal, [0, 0.35, 0]);
  // 胸側の外装: 腰側の外装に上からかぶさる
  part(waist, cbox(2.3, 0.85, 1.75, { b: { x: 0.9, z: 0.9 }, c: 0.06 }), M.main, [0, 0.42, 0]);
  part(waist, cbox(2.34, 0.06, 1.78), M.sub, [0, 0.14, 0]);

  const chest = J.chest = joint(waist, "chest", [0, 0.75, 0]);
  // 胸: 正面は逆三角、側面は前と後ろへ張り出す菱形
  const chestPts = mirrorX([
    [1.05, 0, 0.62], [1.05, 0, -0.72],
    [1.88, 1.6, 1.62], [1.88, 1.6, -1.85],
    [1.8, 2.85, 1.38], [1.8, 2.85, -1.5],
    [0.56, 3.2, 0.36], [0.56, 3.2, -0.92],
  ]);
  part(chest, hull(chestPts), M.main).name = "chestArmor";
  // 下の前面（下向きの斜面）に紺の板と排熱口
  const lowPlate = part(chest, cbox(1.3, 1.0, 0.12, { t: { x: 1.25 }, c: 0.03 }), M.sub, [0, 0.8, 1.12], [0.57, 0, 0]);
  vents(lowPlate, M, 0.8, 0.42, 5, [0, -0.12, 0.07]);
  // 胸板: 前へ張り出した厚い装甲を左右に
  for (const s of [-1, 1]) {
    const pec = part(chest, cbox(1.3, 1.15, 0.3, { f: { x: 0.85, y: 0.85 }, c: 0.06 }), M.main, [s * 0.82, 2.15, 1.55], [-0.19, s * 0.12, 0]);
    on(pec, cbox(0.9, 0.04, 0.05), M.sub, [0, -0.38, 0.15]);
    bolts(pec, M.metal, [[-s * 0.48, 0.38, 0.15], [-s * 0.48, -0.25, 0.15]], 0.024);
    // 横の排熱口
    vents(chest, M, 0.9, 0.6, 6, [s * 1.86, 1.55, -0.1], [0, s * Math.PI / 2, 0]);
    // 後ろへ跳ぶためのクイックブースト（前向き）
    part(chest, cbox(0.3, 0.2, 0.26, { f: { y: 0.7 }, c: 0.02 }), M.sub, [s * 0.95, 0.3, 0.83], [0.5, 0, 0]);
    addNozzle(chest, [s * 0.95, 0.24, 0.92], [-Math.PI / 2 - 0.5, 0, 0], 0.06, 0.13, { group: "qbPz" });
    // 頭を左右から挟む襟
    const guard = part(chest, cbox(0.3, 0.62, 1.15, { t: { z: 0.6, dz: -0.08 }, c: 0.04 }), M.main, [s * 0.68, 3.22, -0.28], [0, 0, -s * 0.22]);
    on(guard, cbox(0.04, 0.36, 0.7), M.sub, [s * 0.15, -0.02, 0]);
  }
  // 正面の中央の稜線（下の板の上から胸の上面まで）
  part(chest, hull(mirrorX([[0.1, 1.3, 1.5], [0, 1.3, 1.6], [0.1, 2.85, 1.42], [0, 2.85, 1.5], [0.08, 3.1, 0.55], [0, 3.12, 0.6]])), M.sub);
  // 肩の付け根（胸の骨組みから肩の軸まで）
  for (const s of [-1, 1]) part(chest, cbox(0.6, 0.7, 0.8, { c: 0.04 }), M.frame, [s * 1.72, 2.55, -0.15]);

  // ================= 頭（首なし。胸の装甲に少し埋まる）=================
  const neck = J.neck = joint(chest, "neck", [0, 2.95, -0.22], [-LEAN * 0.8, 0, 0]);
  part(neck, cyl(0.3, 0.32, 0.3, 14), M.frame, [0, 0.1, 0]);
  const head = J.head = joint(neck, "head", [0, 0.0, 0]);
  part(head, cbox(0.72, 0.72, 0.84, { c: 0.05 }), M.frame, [0, 0.42, -0.05]);
  // 額: バイザーの上に前へ張り出す板
  part(head, hull(mirrorX([[0.4, 0.74, 0.5], [0.3, 0.8, 0.58], [0, 0.84, 0.66], [0.44, 0.98, -0.1], [0, 1.06, -0.06], [0.44, 0.85, -0.48], [0, 0.94, -0.52], [0, 0.72, 0.62]])), M.main);
  // 顔の左右を覆う面当て
  for (const s of [-1, 1]) {
    const outer = [[0.45, 0.66, 0.44], [0.46, 0.7, -0.32], [0.46, 0.1, -0.32], [0.4, 0.04, 0.26], [0.26, 0.06, 0.52], [0.36, 0.36, 0.55]];
    part(head, hull([...outer, ...outer.map(([x, y, z]) => [x - 0.13, y, z])].map(([x, y, z]) => [s * x, y, z])), M.main).name = "faceGuard";
    part(head, cbox(0.04, 0.1, 0.28, { c: 0.01 }), M.frame, [s * 0.46, 0.42, 0.04]);
    part(head, cbox(0.014, 0.045, 0.2), M.lens, [s * 0.483, 0.42, 0.04]);
  }
  part(head, cbox(0.86, 0.6, 0.55, { t: { x: 0.85, z: 0.8 }, c: 0.05 }), M.main, [0, 0.5, -0.36]);
  const jaw = part(head, cbox(0.42, 0.22, 0.36, { f: { x: 0.55 }, c: 0.03 }), M.sub, [0, 0.14, 0.38]);
  vents(jaw, M, 0.22, 0.12, 3, [0, 0, 0.18]);
  // バイザーの奥: 暗い奥板と、2 眼のカメラ
  part(head, cbox(0.66, 0.22, 0.1, { c: 0.01 }), M.dark, [0, 0.5, 0.42]);
  part(head, cbox(0.56, 0.008, 0.004), M.eyeDim, [0, 0.56, 0.472]);
  const eyes = [];
  for (const s of [-1, 1]) {
    const cam = joint(head, s > 0 ? "eyeL" : "eyeR", [s * 0.13, 0.49, 0.47]);
    part(cam, cyl(0.048, 0.053, 0.08, 20, "z"), M.barrel, [0, 0, 0]);
    part(cam, cyl(0.056, 0.056, 0.014, 20, "z"), M.metal, [0, 0, 0.036]);
    const iris = part(cam, new THREE.TorusGeometry(0.028, 0.008, 8, 20), M.frame, [0, 0, 0.043]);
    part(cam, cyl(0.032, 0.032, 0.008, 20, "z"), M.lens, [0, 0, 0.044]);
    const pupil = part(cam, new THREE.CircleGeometry(0.015, 20), M.eye, [0, 0, 0.0505]);
    pupil.castShadow = false;
    part(cam, new THREE.RingGeometry(0.018, 0.025, 24), M.eyeDim, [0, 0, 0.0498]).castShadow = false;
    eyes.push({ cam, iris, pupil, s });
  }
  const VY = 0.5, VZ = -0.12, A = 1.0;
  const glass = part(head, new THREE.CylinderGeometry(0.62, 0.66, 0.24, 40, 1, true, -A / 2, A), M.visor, [0, VY, VZ]);
  glass.castShadow = false;
  glass.renderOrder = 2;
  glass.userData.solid = true;
  glass.name = "visor";
  part(head, new THREE.CylinderGeometry(0.664, 0.664, 0.03, 40, 1, false, -A / 2, A), M.frame, [0, VY - 0.125, VZ]);
  part(head, new THREE.CylinderGeometry(0.62, 0.622, 0.03, 40, 1, false, -A / 2, A), M.frame, [0, VY + 0.125, VZ]);
  // 頭のブレード（金）: 額から後ろへ流れる 1 本
  part(head, hull([[0, 0.82, 0.62], [0.035, 0.86, 0.55], [-0.035, 0.86, 0.55], [0, 1.72, -0.4], [0.025, 1.66, -0.4], [-0.025, 1.66, -0.4], [0, 1.0, -0.3], [0.03, 1.0, -0.2], [-0.03, 1.0, -0.2]]), M.accent).name = "crest";
  const rearPod = part(head, cbox(0.46, 0.3, 0.3, { k: { x: 0.8, y: 0.8 }, c: 0.03 }), M.sub, [0, 0.5, -0.66]);
  on(rearPod, cbox(0.24, 0.05, 0.02), M.lamp, [0, 0.04, -0.155]);

  // ================= 腕 =================
  const guns = {};
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    const shoulder = J[`shoulder${side}`] = joint(chest, `shoulder${side}`, [s * 2.02, 2.55, -0.15], [SHOULDER_X, 0, s * 0.06]);
    part(shoulder, cyl(0.38, 0.38, 0.72, 18, "x"), M.metal, [s * 0.02, 0, 0]);
    // 肩の装甲は肩の前後の振りを打ち消して、上体に対してまっすぐ立てる
    const pauldron = J[`pauldron${side}`] = joint(shoulder, `pauldron${side}`, [0, 0, 0], [-SHOULDER_X, 0, -s * 0.06]);
    if (s > 0) {
      // 左肩の盾: 外へ張り出した厚い板。縁は面取りで丸め、中央の紺の板に金のエンブレム
      part(pauldron, cbox(0.8, 1.0, 1.0, { c: 0.05 }), M.frame, [0.36, 0.1, 0]);
      const shieldPts = [];
      for (const x of [0.62, 1.12]) {
        const r = x > 1 ? 0.92 : 1;
        shieldPts.push([x, 1.45 * r, 0.2 * r], [x, 1.22 * r, -1.0 * r], [x, -1.02 * r, -0.98 * r], [x, -1.32 * r, 0.02], [x, -0.92 * r, 1.04 * r], [x, 1.05 * r, 1.1 * r]);
      }
      shieldPts.push([1.2, 0.1, 0.05]);
      const shield = part(pauldron, hull(shieldPts), M.main);
      shield.name = "shield";
      const boss = part(pauldron, cbox(0.1, 1.35, 1.2, { c: 0.04, t: { z: 0.8 }, b: { z: 0.85 } }), M.sub, [1.13, 0.06, 0.04]);
      deco(boss, drawEmblem(pal), 1.0, 1.0, [0.051, 0.04, 0], [0, Math.PI / 2, 0], 512);
      deco(pauldron, drawText("AQL-01", pal.mark, { sub: "VANGUARD" }), 0.62, 0.26, [1.112, -0.95, 0.12], [0, Math.PI / 2, -0.05]);
      bolts(pauldron, M.metal, [[1.08, 1.12, 0.62], [1.08, 1.12, -0.62], [1.08, -0.82, 0.62], [1.08, -0.82, -0.62]], 0.03, "x");
    } else {
      part(pauldron, cbox(0.6, 0.6, 0.7, { c: 0.04 }), M.frame, [s * 0.25, 0.1, 0]);
      const pd = part(pauldron, cbox(1.05, 0.78, 1.3, { t: { x: 0.72, z: 0.8, dx: s * 0.06 }, f: { y: 0.7 }, k: { y: 0.75 }, c: 0.07 }), M.main, [s * 0.4, 0.32, -0.02]);
      bolts(pd, M.metal, [[s * -0.15, 0.25, 0.32], [s * -0.15, 0.25, -0.32]], 0.024, "y");
      const outer = part(pauldron, cbox(0.14, 0.82, 1.14, { b: { z: 0.66 }, c: 0.03 }), M.main, [s * 0.88, -0.05, -0.02], [0, 0, s * 0.1]);
      on(outer, cbox(0.04, 0.48, 0.66, { c: 0.012 }), M.sub, [s * 0.075, 0.02, 0]);
      bolts(outer, M.metal, [[s * 0.075, 0.32, 0.44], [s * 0.075, 0.32, -0.44], [s * 0.075, -0.3, 0.38], [s * 0.075, -0.3, -0.38]], 0.024, "x");
    }
    addNozzle(pauldron, [s * 0.55, 0.15, -0.65], [Math.PI / 2 + 0.25, 0, 0], 0.08, 0.18, { group: "main" });

    const upper = J[`upperArm${side}`] = joint(shoulder, `upperArm${side}`, [s * 0.1, -0.22, 0]);
    part(upper, cbox(0.42, 1.6, 0.46), M.frame, [0, -0.8, 0]);
    const ua = part(upper, cbox(0.62, 1.05, 0.64, { b: { x: 0.86, z: 0.86 }, c: 0.05 }), M.sub, [0, -0.85, 0]);
    on(ua, cbox(0.36, 0.035, 0.035), M.main, [0, 0.3, 0.32]);
    // 外に出した油圧シリンダー（上腕 → 前腕）
    part(upper, cbox(0.2, 0.22, 0.22), M.frame, [s * 0.38, -0.42, -0.05]);
    
    const elbow = J[`elbow${side}`] = joint(upper, `elbow${side}`, [0, -1.67, 0], [ELBOW_X, 0, 0]);
    part(elbow, cyl(0.27, 0.27, 0.56, 16, "x"), M.metal, [0, 0, 0]);
    part(elbow, cbox(0.56, 0.46, 0.42, { c: 0.04 }), M.sub, [0, 0.05, -0.26], [0.3, 0, 0]);
    // 前腕: 近接用の太いガントレット
    const fa = part(elbow, cbox(0.86, 1.42, 1.0, { t: { x: 0.84, z: 0.8 }, b: { x: 0.95 }, f: { x: 0.8 }, c: 0.07 }), M.main, [0, -0.86, 0.04]);
    on(fa, cbox(0.12, 1.05, 0.66, { c: 0.03 }), M.sub, [s * 0.44, 0.02, -0.02]);
    const faF = on(fa, cbox(0.6, 0.9, 0.12, { b: { x: 0.8 }, f: { x: 0.75 }, c: 0.03 }), M.main, [0, -0.08, 0.5]);
    on(faF, cbox(0.3, 0.05, 0.03), M.sub, [0, 0.28, 0.065]);
    bolts(fa, M.metal, [[s * 0.505, 0.42, 0.22], [s * 0.505, 0.42, -0.24], [s * 0.505, -0.42, 0.2], [s * 0.505, -0.42, -0.22]], 0.026, "x");
    const hz = on(fa, cbox(0.03, 0.2, 0.5), M.dark, [-s * 0.375, 0.3, 0]);
    deco(hz, drawStripes(pal.accent, "#151515", 4), 0.5, 0.18, [-s * 0.016, 0, 0], [0, -s * Math.PI / 2, 0]);
    part(elbow, cbox(0.72, 0.12, 0.88, { c: 0.025 }), M.frame, [0, -1.58, 0.04]);
    part(elbow, cbox(0.18, 0.2, 0.2), M.frame, [s * 0.4, -0.3, -0.05]);
    makePiston(M, pistons, upper, [s * 0.4, -0.42, -0.05], elbow, [s * 0.4, -0.3, -0.05], 0.06, 0.6);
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
  const back = J.backpack = joint(chest, "backpack", [0, 1.9, -1.75]);
  part(back, cbox(1.4, 1.2, 0.6, { c: 0.04 }), M.frame, [0, 0, 0.2]);
  const pack = part(back, cbox(1.8, 1.7, 0.72, { b: { x: 0.82 }, k: { x: 0.85, y: 0.85 }, c: 0.07 }), M.sub, [0, 0, -0.2]);
  const packPanel = on(pack, cbox(1.0, 0.7, 0.1, { c: 0.025 }), M.main, [0, 0.12, -0.36]);
  vents(packPanel, M, 0.8, 0.46, 6, [0, -0.02, -0.055], [0, Math.PI, 0]);
  deco(back, drawText("CAUTION", pal.mark, { sub: "WING HINGE", frame: true }), 0.5, 0.2, [0, -0.6, -0.565], [0, Math.PI, 0]);
  for (const s of [-1, 1]) addNozzle(back, [s * 0.5, -0.85, -0.3], [0.35, 0, 0], 0.12, 0.3, { group: "main" });
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    // V 字ウイング（主役）。y 軸で 180° 回してあるので、z の回転を足すと外へ開き、x の回転を引くと後ろへ倒れる
    const wing = J[`wing${side}`] = joint(back, `wing${side}`, [s * 0.75, 0.35, -0.35], [-0.78, Math.PI, s * 0.4]);
    part(wing, cbox(0.62, 0.7, 0.7, { c: 0.04 }), M.frame, [0, 0, 0]);
    part(wing, cyl(0.24, 0.24, 0.8, 14, "x"), M.metal, [0, 0, 0]);
    const blade = part(wing, cbox(0.64, 4.4, 0.5, { t: { x: 0.62, z: 0.56 }, c: 0.05 }), M.main, [0, 2.35, 0]);
    blade.name = "wing";
    // 先端: 外側へ鋭く尖る
    part(wing, hull([[-0.2, 4.5, 0.14], [0.2, 4.5, 0.14], [-0.2, 4.5, -0.14], [0.2, 4.5, -0.14], [-s * 0.16, 5.15, 0.04], [-s * 0.16, 5.15, -0.04]]), M.main);
    // 内側の金の線と、前面の紺の板（板の継ぎ目にボルト）
    on(blade, cbox(0.06, 3.4, 0.22), M.accent, [s * 0.265, 0.1, 0]);
    const face = on(blade, cbox(0.42, 2.8, 0.06, { c: 0.015 }), M.sub, [0, -0.25, -0.245]);
    bolts(face, M.metal, [[-0.14, 1.25, -0.03], [0.14, 1.25, -0.03], [-0.14, -1.25, -0.03], [0.14, -1.25, -0.03]], 0.024);
    vents(blade, M, 0.32, 0.9, 5, [0, -1.45, 0.25], null);
    // 根元の下の噴射口（下後ろへ噴く）
    part(wing, cbox(0.5, 0.4, 0.5, { c: 0.03 }), M.sub, [0, -0.1, 0.32]);
    addNozzle(wing, [0, -0.1, 0.55], [-Math.PI / 2, 0, 0], 0.2, 0.55, { big: true, group: "main" });
    trailFrom.push(new THREE.Object3D());
    trailFrom.at(-1).position.set(0, -0.1, 1.15);
    wing.add(trailFrom.at(-1));
  }

  // ================= 露出した配線 =================
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    // 手首の外側から銃の機関部へ: 給弾ケーブル
    cab({ obj: guns[side], pos: [s * 0.24, 0.42, -0.1], dir: [s, 0.3, -0.5] }, { obj: J[`elbow${side}`], pos: [s * 0.5, -1.25, 0.15], dir: [s * 0.6, -0.5, 0.4] }, { r: 0.07, sag: 0.35, tension: 0.35, segs: 26 });
    cab({ obj: J[`elbow${side}`], pos: [s * 0.3, -0.25, -0.38], dir: [0, 1, -0.4] }, { obj: J[`upperArm${side}`], pos: [s * 0.18, -1.3, -0.25], dir: [0, -1, -0.4] }, { r: 0.035, sag: 0.18, mat: M.cable });
    cab({ obj: chest, pos: [s * 0.3, 3.0, -0.75], dir: [0, 1, -0.3] }, { obj: J.head, pos: [s * 0.2, 0.15, -0.5], dir: [0, -1, -0.3] }, { r: 0.035, sag: 0.15, plug: true });
    cab({ obj: chest, pos: [s * 0.6, 0.15, -0.68], dir: [s * 0.2, -1, -0.3] }, { obj: pelvis, pos: [s * 0.5, 0.35, -0.7], dir: [0, 1, -0.4] }, { r: 0.045, sag: 0.25, mat: s > 0 ? M.rubber : M.cable });
    cab({ obj: pelvis, pos: [s * 0.6, -0.2, -0.55], dir: [s * 0.3, -1, -0.4] }, { obj: J[`hip${side}`], pos: [s * 0.2, -0.6, -0.38], dir: [0, 1, -0.5] }, { r: 0.04, sag: 0.2 });
    cab({ obj: J[`hip${side}`], pos: [s * 0.22, -1.85, -0.36], dir: [0, -1, -0.4] }, { obj: J[`knee${side}`], pos: [s * 0.22, -0.45, -0.4], dir: [0, 1, -0.4] }, { r: 0.04, sag: 0.2, mat: M.cable });
    cab({ obj: back, pos: [s * 0.55, 0.6, -0.4], dir: [s * 0.3, 1, -0.4] }, { obj: J[`wing${side}`], pos: [0, 0.2, 0.36], dir: [0, -0.3, 1] }, { r: 0.05, sag: 0.25, mat: M.rubber });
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
