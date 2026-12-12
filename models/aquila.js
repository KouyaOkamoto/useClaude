// AQUILA — 中量二脚・強襲型（全高およそ 10.5 m、単位はメートル）。
// 「象徴・英雄」の機体。敵陣へ単騎で突っ込み、味方の道を切り開く。両手にロングバレルのショットガン。
// 設計図（三面図とパーツ構成表）を先に描いてから組んだ機体（第2版）。形の原則:
//   - 重さは肩・胸・背中に集め、腰を細く絞り、脚は先が尖って終わる（平らな足裏はない）
//   - 装甲の端は前で尖って後ろへ流れる。細い紺の骨格に白い曲面の殻を被せ、殻と殻の間に隙間を残す
//   - 首なし。胸は前へ突き出す楔で、先端は鷲のくちばしのように少し下へ曲がる。頭は楔の上の溝に収まる低く鋭い形
//   - 腿は短く、すねは長い。すねは側面で裾の広がる三角の刃（後ろの角が蹴爪）、足は前へ伸びる鉤爪
//   - 背中の V 字翼は後ろへ大きく流れる刃。その下からメインブースターが後ろ下へ突き出す。左肩だけ後ろへ流れる大きな盾
//   - 膝を 55° 曲げて腰を落とした構えが標準。腰の関節は紺の外装の内側に隠す（中に回転軸がある）
// 殻は kit.js の shell（側面の輪郭を押し出して、場所ごとに厚みを変える）で作る。
// 殻は「その部位の関節の向きを打ち消した入れ物」に置き、構えたときの世界の向きで輪郭を書く。
// 模様は描かない。殻は継ぎ目で何枚かの板に切って暗い芯に重ね（plated）、隙間と、板を外した所の中の機構で細部を出す。
//
//   import { createAquila } from "../../models/aquila.js";
//   const robot = createAquila({ palette: "hero" });
//   scene.add(robot.object);
//   robot.update(time, dt);
// 動きは KESTREL / GOSHAWK と同じ biped.js（構えだけ違う: 銃口を前下がりにして待ち、撃つときに持ち上げる）。
import * as THREE from "three";
import { cbox, cyl, shell, part, joint, vents, bolts, drawText } from "./kit.js";
import { paint, flameMaterial } from "./paint.js";
import { makePiston, buildHand } from "./mech.js";
import { stick, radiator, panel, hatch, sensor, nozzleRow, pipes, bellows, boltRow } from "./greeble.js";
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
    main: paint(std(p.main, 0.18, 0.52), { grime: 0.35, wear: 0.5 }),
    sub: paint(std(p.sub, 0.45, 0.5), { grime: 0.45, wear: 0.6 }),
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

// 腿は短く、すねは長い（膝から下で背を稼ぐ）
const THIGH = 1.9, SHIN = 3.0;
// 殻の輪郭は腿・すね 2.45 m で書いてあるので、長さに合わせて縦と前後に伸び縮みさせる
const THIGH_K = THIGH / 2.45, SHIN_K = SHIN / 2.45;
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
// 継ぎ目の線: p から q へ向かう直線を [a, b, c]（a*u + b*v + c = 0）で返す。左側（進む向きの左）が正
const line = (p, q) => {
  const dx = q[0] - p[0], dy = q[1] - p[1], n = Math.hypot(dx, dy), a = -dy / n, b = dx / n;
  return [a, b, -(a * p[0] + b * p[1])];
};
// [[線, +1 か -1], ...] を shell の clip にする。g は線から離す幅（隙間の半分）
const cut = (sides, g) => sides.map(([[a, b, c], k]) => [k * a, k * b, k * c - g]);
// 骨に沿った側面の座標: 向き d へ t 進み、後ろへ b ずらした点（[u, v]、u が前）
const along = (d, o = [0, 0]) => (t, b) => [o[0] + d[0] * t + d[1] * b, o[1] + d[1] * t - d[0] * b];
// 側面の座標 [u, v] を、厚みが x の向きの位置 [x, y, z] にする
const X = (x, [u, v]) => [x, v, u];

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

  // ---- 板組み ----
  // 1 つの輪郭から、少し薄い暗い芯と、継ぎ目で切った何枚かの板を作る。板と板の隙間の奥に芯が見える。
  //   plates: [{ cut: [[線, +1|-1], ...], mat, lift, name }]  lift は厚みの倍率（上に重なる板を一段浮かせ、下の板を沈める）
  //   o.core: 芯の厚みの倍率。o.cores: 芯を何個かに分けるときの cut の一覧（芯ごと抜いて中の機構を見せる所を作る）
  function plated(parent, profile, o, plates, pos = [0, 0, 0], rot = null) {
    const w = o.width || (() => 1), k = o.core ?? 0.86;
    for (const cc of o.cores ?? [[]]) part(parent, shell(profile, { ...o, bevel: o.bevel * 0.4, inset: 0.035, clip: cut(cc, 0), width: (u, v) => w(u, v) * k }), M.frame, pos, rot);
    return plates.flatMap(pl => {
      const lift = pl.lift ?? 1, clip = cut(pl.cut, pl.gap ?? 0.03);
      // split: 板を左右 2 枚に分け、真ん中に幅 2 * split の溝を空ける（溝に頭などを収める）
      const shapes = pl.split ? [-1, 1].map(sd => ({
        width: (u, v) => Math.max(0.02, w(u, v) * lift / 2 - pl.split / o.depth),
        bend: (u, v) => sd * (o.depth * w(u, v) * lift / 2 + pl.split) / 2,
      })) : [{ width: (u, v) => w(u, v) * lift }];
      return shapes.map(sh => {
        const m = part(parent, shell(profile, { ...o, clip, ...sh }), pl.mat ?? M.main, pos, rot);
        if (pl.name) m.name = pl.name;
        return m;
      });
    });
  }
  // 厚みが x の殻の外側の面の位置（側面の座標 [u, v] で指す）
  // 板の実際の表面: 外から x の向きに光線を当てて当たった点（殻の面は輪郭の点だけで張られるので、width の式とは少しずれる）
  const ray = new THREE.Raycaster();
  const surfX = (meshes, s, [u, v], off = 0) => {
    for (const m of meshes) { m.updateMatrix(); m.matrixWorld.copy(m.matrix); }
    ray.set(new THREE.Vector3(s * 10, v, u), new THREE.Vector3(-s, 0, 0));
    const hit = ray.intersectObjects(meshes, false)[0];
    return hit ? [hit.point.x + s * off, v, u] : X(0, [u, v]);
  };
  // 白い板を一段重ねる（同じ色の段差で面を割る）
  const step = (g, w, h, t = 0.045, mat = M.main) => g && panel(g, M, w, h, { mat, t, bolts: false });
  const capX = (o, s, uv, lift = 1, off = 0.01) => X(s * (o.depth / 2 * (o.width ? o.width(...uv) : 1) * lift + off), uv);

  // ================= 腰（細く絞った紺の外装。関節は外から見せない）=================
  const pelvis = J.pelvis = joint(body, "pelvis", [0, PELVIS_Y, 0]);
  part(pelvis, cbox(1.3, 0.8, 1.0, { c: 0.05 }), M.frame, [0, -0.1, 0]);
  part(pelvis, cyl(0.26, 0.26, 2.2, 16, "x"), M.metal, [0, -0.25, 0]);
  // 腰の外装: 前と後ろの 2 枚。継ぎ目の奥に骨格が見える
  const waistO = { depth: 1.0, bevel: 0.08, width: (u, v) => 1.4 - 0.25 * clamp01((-v + 0.1) / 0.6) };
  const Lw = line([0.02, -1], [-0.04, 1]);
  plated(pelvis, [[-0.62, 0.5], [0.55, 0.5], ["q", 0.78, 0.0], [0.42, -0.48], [-0.5, -0.52], ["q", -0.82, 0.0], [-0.62, 0.5]], waistO, [
    { cut: [[Lw, -1]], mat: M.sub, name: "waistLower" },
    { cut: [[Lw, 1]], mat: M.sub, lift: 0.94 },
  ]);
  bolts(pelvis, M.metal, [[-0.42, 0.3, 0.6], [0.42, 0.3, 0.6], [-0.36, -0.25, 0.54], [0.36, -0.25, 0.54]], 0.035);
  // 股: 下へ尖る小さな板
  part(pelvis, shell([[0.2, -0.3], [0.6, -0.3], [0.45, -0.8], [0.18, -0.95]], { depth: 0.55, bevel: 0.05, width: (u, v) => mix(1, 0.5, (-v - 0.3) / 0.6) }), M.frame);
  addNozzle(pelvis, [0, -0.5, -0.4], [0.3, 0, 0], 0.11, 0.24, { group: "lift" });
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    // 股関節を外から覆う紺の小さな殻（前後 2 枚。後ろの板は一段沈む）
    const skirt = J[`skirt${side}`] = joint(pelvis, `skirt${side}`, [s * 0.85, 0.1, 0], [0, 0, s * 0.1]);
    part(skirt, cbox(0.3, 0.3, 0.5, { c: 0.03 }), M.frame, [s * 0.1, 0, 0]);
    const Lsk = line([0.0, -1], [0.1, 1]);
    const skP = plated(skirt, [[-0.5, 0.25], [0.45, 0.25], ["q", 0.62, -0.25], [0.15, -0.6], [-0.42, -0.5], ["q", -0.62, -0.1], [-0.5, 0.25]], { depth: 0.24, bevel: 0.05, core: 0.6 }, [
      { cut: [[Lsk, -1]], mat: M.sub },
      { cut: [[Lsk, 1]], mat: M.sub, lift: 0.8 },
    ], [s * 0.52, -0.15, 0]);
    bolts(skirt, M.metal, [[s * 0.65, 0.0, 0.2], [s * 0.65, -0.3, 0.12]], 0.03, "x");
    { const g = stick(skirt, skP, [s * 5, 0.0, -0.22], [-s, 0, 0]); if (g) radiator(g, M, 0.28, 0.3, 4, { depth: 0.06, frame: 0.03 }); }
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
  // 殻は「骨格に何枚かの板を被せたもの」。腿の後ろとすねの後ろは板を外して、中のシリンダーを見せる
  const KA = HIP_X + KNEE_X;
  const T = along([0.571, -0.82]);                  // 腿の骨（股関節 → 膝）
  const S = along([-0.343, -0.939]);                // すねの骨（膝 → 足首）
  const KNEE_AT = T(THIGH, 0), ANKLE_AT = S(SHIN, 0);
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    const hip = J[`hip${side}`] = joint(pelvis, `hip${side}`, [s * 0.98, -0.25, 0], [HIP_X, 0, s * 0.04]);
    part(hip, cyl(0.32, 0.32, 0.6, 18, "x"), M.frame);
    part(hip, cbox(0.5, THIGH - 0.35, 0.5, { c: 0.05 }), M.frame, [0, -THIGH / 2, 0]);
    for (const k of [0.3, 0.5, 0.7]) part(hip, cbox(0.56, 0.08, 0.56, { c: 0.015 }), M.metal, [0, -THIGH * k, 0]);
    // 太もも: 腰の覆い（一段浮く）・前の板・膝の上の板。後ろは板がなく、骨格とシリンダーが見える
    const thighW = joint(hip, `thighW${side}`, [0, 0, 0], [-HIP_X, 0, 0]);
    const thighS = joint(thighW, `thighS${side}`);
    thighS.scale.set(1, THIGH_K, THIGH_K);
    const thighO = { depth: 1.15, bevel: 0.1, width: (u, v) => mix(1, 0.68, -v / 1.6) };
    const Lrear = line(T(-1, 0.25), T(3, 0.25)), Lhip = line([-0.8, -0.42], [1.8, -0.1]), Lk = line([-0.2, -1.14], [1.8, -0.9]);
    thighO.cores = [[[Lrear, 1]], [[Lhip, 1]]];
    const thP = plated(thighS, [[-0.6, 0.15], ["q", -0.1, 0.62], [0.55, 0.32], ["q", 1.5, -0.42], [1.55, -1.42], [1.05, -1.62], ["q", 0.22, -0.85], [-0.6, 0.15]], thighO, [
      { cut: [[Lhip, 1]], lift: 1.06, name: "thighShell" },
      { cut: [[Lhip, -1], [Lk, 1], [Lrear, 1]] },
      { cut: [[Lk, -1], [Lrear, 1]], lift: 0.93 },
    ], [s * 0.06, 0, 0]);
    // 腰の覆いの外側: 点検口と留めボルト
    const hatchAt = capX(thighO, s, [0.55, -0.05], 1.06);
    hatchAt[0] += s * 0.06;
    const hipHatch = part(thighS, cbox(0.05, 0.3, 0.55, { c: 0.012 }), M.frame, hatchAt, [0.25, 0, 0]);
    bolts(hipHatch, M.metal, [[s * 0.03, 0.1, 0.22], [s * 0.03, -0.1, 0.22], [s * 0.03, 0.1, -0.22], [s * 0.03, -0.1, -0.22]], 0.022, "x");
    // 前の板の外側に一段浮いた板、腰の覆いの後ろに姿勢制御の小さなノズル、前の面に配管
    let g = stick(thighS, thP, [s * 5, -0.7, 0.95], [-s, 0, 0]);
    if (g) { panel(g, M, 0.42, 0.5); sensor(g, M, 0.035, 0.05).position.set(0.12, 0.12, 0.035); }
    g = stick(thighS, thP, [s * 5, 0.1, -0.2], [-s, 0, 0]);
    if (g) nozzleRow(g, M, 2, 0.05, 0.14);
    g = stick(thighS, thP, [0, -0.75, 5], [0, 0, -1], { up: [0, 1, -0.5] });
    if (g) pipes(g, M, 0.7, 2, { r: 0.025, gap: 0.07 });
    step(stick(thighS, thP, [s * 5, -1.32, 1.25], [-s, 0, 0]), 0.34, 0.26);
    step(stick(thighS, thP, [s * 5, 0.32, 0.15], [-s, 0, 0]), 0.5, 0.18, 0.025);
    g = stick(thighS, thP, [s * 5, -0.28, 0.5], [-s, 0, 0], { up: [0, -0.1, 1] });
    if (g) boltRow(g, M, 0.9, 6, 0.018);

    const knee = J[`knee${side}`] = joint(hip, `knee${side}`, [0, -THIGH, 0], [KNEE_X, 0, 0]);
    part(knee, cyl(0.28, 0.28, 0.7, 20, "x"), M.metal);
    for (const t of [-1, 1]) part(knee, cyl(0.33, 0.33, 0.12, 20, "x"), M.frame, [t * 0.35, 0, 0]);
    part(knee, cbox(0.45, SHIN - 0.35, 0.45, { c: 0.04 }), M.frame, [0, -SHIN / 2 + 0.07, -0.05]);
    const kneeW = joint(knee, `kneeW${side}`, [0, 0, 0], [-KA, 0, 0]);
    const shinS = joint(kneeW, `shinS${side}`);
    shinS.scale.set(1, SHIN_K, SHIN_K);
    // 腿の後ろのシリンダー（腿の骨の後ろ → 膝の後ろ）
    const ta = T(0.3, 0.42), tb = T(THIGH - 0.45, 0.42);
    part(thighW, cbox(0.3, 0.26, 0.3, { c: 0.03 }), M.frame, X(0, T(0.3, 0.3)));
    makePiston(M, pistons, thighW, X(0, ta), kneeW, X(0, [tb[0] - KNEE_AT[0], tb[1] - KNEE_AT[1]]), 0.085, 0.6);
    // 膝の装甲: 前上へ尖る。前の板と、一段沈んだ後ろの板
    const Lkn = line([0.18, -0.8], [0.72, 0.9]);
    const knP = plated(kneeW, [[-0.25, -0.3], [0.35, -0.52], ["q", 0.95, 0.05], [0.82, 0.82], ["q", 0.45, 0.32], [-0.15, 0.22]],
      { depth: 1.05, bevel: 0.07, width: (u, v) => mix(1, 0.42, (v + 0.3) / 1.1) }, [
        { cut: [[Lkn, -1]], name: "kneeArmor" },
        { cut: [[Lkn, 1]], lift: 0.88 },
      ]);
    g = stick(kneeW, knP, [s * 5, 0.05, 0.42], [-s, 0, 0]);
    if (g) { panel(g, M, 0.32, 0.36); sensor(g, M, 0.04, 0.05).position.set(0, 0, 0.035); }
    // すね: 側面で裾の広がる三角の刃。上の板・前の板・蹴爪の板 2 枚。前の板と蹴爪の間は溝で、骨格と足首のシリンダーが見える
    const shinO = { depth: 1.0, bevel: 0.07, width: (u, v) => mix(1, 0.55, (-v - 0.2) / 2.0) * (u < -1.0 ? mix(1, 0.45, (-u - 1.0) / 1.3) : 1) };
    const L1 = line(S(-1, 0.06), S(3, 0.06)), L2 = line(S(-1, 0.56), S(3, 0.56));
    const Lup = line([-3, -0.82], [1, -0.68]), Llow = line([-3, -2.02], [1, -1.82]), Lsp = line([-1.05, -2.45], [-1.65, -1.3]);
    shinO.cores = [[[L1, 1]], [[L2, -1]], [[Lup, 1]], [[Llow, -1]]];
    const shP = plated(shinS, [[0.3, -0.3], [-0.45, -2.15], [-0.95, -2.05], [-2.3, -2.75], [-0.6, -0.15]], shinO, [
      { cut: [[Lup, 1]], lift: 1.05 },
      { cut: [[Lup, -1], [L1, 1]], name: "shinBlade" },
      { cut: [[Lup, -1], [L2, -1], [Lsp, -1]] },
      { cut: [[Lsp, 1], [L2, -1]], lift: 0.9 },
      { cut: [[Llow, -1], [L1, -1], [L2, 1]], mat: M.sub, lift: 0.92 },
    ]);
    const sa = S(0.5, 0.4), sb = S(SHIN - 0.45, 0.4);
    part(kneeW, cbox(0.3, 0.24, 0.3, { c: 0.03 }), M.frame, X(0, S(0.42, 0.28)));
    makePiston(M, pistons, kneeW, X(0, sa), J[`ankle${side}`] = joint(knee, `ankle${side}`, [0, -SHIN, 0], [ANKLE_X, 0, -s * 0.04]),
      X(0, [sb[0] - ANKLE_AT[0], sb[1] - ANKLE_AT[1]]), 0.08, 1.0);
    // すねの細部: 前の板の外側に放熱器、蹴爪の板に浮いた板、前の面に配管、上の板に点検口
    g = stick(shinS, shP, [s * 5, -1.62, -0.33], [-s, 0, 0], { up: [0, 0.94, 0.34] });
    if (g) radiator(g, M, 0.2, 0.55, 4, { depth: 0.07, frame: 0.035 });
    g = stick(shinS, shP, [s * 5, -1.28, -1.17], [-s, 0, 0], { up: [0, 0.94, 0.34] });
    if (g) panel(g, M, 0.2, 0.42);
    g = stick(shinS, shP, [0, -1.3, 5], [0, 0, -1], { up: [0, 0.93, 0.38] });
    if (g) pipes(g, M, 1.0, 2, { r: 0.025, gap: 0.07 });
    g = stick(shinS, shP, [s * 5, -0.55, -0.27], [-s, 0, 0]);
    if (g) hatch(g, M, 0.22, 0.14);
    step(stick(shinS, shP, [0, -0.5, 5], [0, 0, -1], { up: [0, 0.93, 0.38] }), 0.4, 0.3);
    g = stick(shinS, shP, [s * 5, -0.82, -0.6], [-s, 0, 0], { up: [0, 0.94, 0.34] });
    if (g) boltRow(g, M, 0.5, 4, 0.018).rotation.z = Math.PI / 2;
    step(stick(shinS, shP, [s * 5, -1.95, -1.6], [-s, 0, 0], { up: [0, 0.94, 0.34] }), 0.25, 0.3, 0.025);
    // 前の板の外側に番号
    deco(shinS, drawText(s > 0 ? "01" : "02", pal.mark, { sub: "AQL" }), 0.3, 0.2, capX(shinO, s, [-0.22, -1.2]), [0, s * Math.PI / 2, s * 0.08]);
    // 上の板の留めボルト
    bolts(shinS, M.metal, [capX(shinO, s, [-0.05, -0.45], 1.05, 0.0), capX(shinO, s, [-0.5, -0.45], 1.05, 0.0)], 0.03, "x");

    // 足首と足（構えで水平。前へ伸びる鉤爪と、後ろの短い蹴爪）
    const ankle = J[`ankle${side}`];
    part(ankle, cyl(0.26, 0.26, 0.55, 16, "x"), M.metal);
    part(ankle, cbox(0.5, 0.4, 0.5, { c: 0.04 }), M.frame, [0, -0.18, 0]);
    const Lh = line([-0.4, -1], [-0.4, 1]);
    const hlP = plated(ankle, [[-0.35, 0.05], [0.45, 0.0], [0.5, -0.65], [-0.45, -0.75], ["q", -0.85, -0.85], [-1.05, -0.95], ["q", -0.7, -0.3], [-0.35, 0.05]],
      { depth: 0.62, bevel: 0.06, width: u => u < -0.5 ? mix(1, 0.4, (-u - 0.5) / 0.55) : 1 }, [
        { cut: [[Lh, -1]], mat: M.sub, name: "heel" },
        { cut: [[Lh, 1]], mat: M.sub, lift: 0.85 },
      ]);
    const toe = J[`toe${side}`] = joint(ankle, `toe${side}`, [0, -0.45, 0.45]);
    part(toe, cyl(0.12, 0.12, 0.66, 12, "x"), M.frame);
    // 鉤爪: 3 つの節。先へ行くほど一段ずつ沈む
    const Lt1 = line([0.5, -1], [0.6, 1]), Lt2 = line([1.15, -1], [1.25, 1]);
    const tlP = plated(toe, [[-0.15, 0.42], [0.25, 0.38], ["q", 1.2, 0.05], [1.85, -0.5], ["q", 1.0, -0.32], [-0.05, -0.3], [-0.2, 0.0]],
      { depth: 0.6, bevel: 0.06, width: u => mix(1, 0.3, u / 1.85) }, [
        { cut: [[Lt1, 1]], mat: M.sub, name: "talon" },
        { cut: [[Lt1, -1], [Lt2, 1]], mat: M.sub, lift: 0.92 },
        { cut: [[Lt2, -1]], mat: M.sub, lift: 0.84 },
      ]);
    // 足の細部: 鉤爪の根元に浮いた板、かかとに放熱器
    g = stick(toe, tlP, [s * 5, 0.05, 0.2], [-s, 0, 0]);
    if (g) panel(g, M, 0.36, 0.26, { mat: M.frame });
    g = stick(ankle, hlP, [s * 5, -0.42, 0.05], [-s, 0, 0]);
    if (g) radiator(g, M, 0.4, 0.22, 5, { depth: 0.06, frame: 0.03 });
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
  // 胸の楔: 前へ突き出し、先端は鷲のくちばしのように少し下へ曲がる。背中は肩甲骨の高さで張り出す
  // 板は 5 枚: くちばし・上の前・上の後ろ（一段浮く）・脇・背中の下。腹は板がなく、骨格と吸気口が見える
  const chestW_v = table([[-0.55, 1.2], [0.5, 3.0], [1.4, 4.1], [2.15, 3.6], [2.6, 1.6]]);
  const chestW_u = u => u < 0.6 ? 1 : mix(1, 0.2, (u - 0.6) / 2.25);
  const wedge = [[0.1, -0.55], [1.03, 0.15], [2.0, 0.65], [2.85, 0.75], [2.7, 1.12], [1.7, 1.82], ["q", 0.8, 2.3], [-0.7, 2.4], ["q", -1.45, 2.25], [-1.55, 1.5], [-1.3, 0.4], [-0.7, -0.45]];
  const chestO = { depth: 1, bevel: 0.14, width: (u, v) => chestW_v(v) * chestW_u(u), core: 0.9 };
  const Lbk = line([1.95, -1], [2.25, 3]), Lmid = line([-1.7, 1.22], [2.3, 1.02]), Lsp = line([-0.05, 0], [0.2, 3]);
  const Lback = line([-0.85, -1], [-1.05, 3]), Lbel = line([-0.6, -0.25], [2.2, 0.88]);
  // 上の前の板は左右に分け、真ん中を頭の収まる溝にする（芯もここは抜く）。頭はこの溝の中で左右・上下に振れる
  chestO.cores = [[[Lsp, 1]], [[Lmid, -1]], [[Lbk, -1]]];
  const chestPlates = plated(chestW, wedge, chestO, [
    { cut: [[Lbk, -1]] },
    { cut: [[Lbk, 1], [Lmid, 1], [Lsp, -1]], lift: 1.03, split: 0.8, name: "chestWedge" },
    { cut: [[Lmid, 1], [Lsp, 1]], lift: 1.05 },
    { cut: [[Lbk, 1], [Lmid, -1], [Lback, -1], [Lbel, 1]] },
    { cut: [[Lmid, -1], [Lback, 1]], lift: 0.96 },
  ]);
  // 溝の底: 頭を載せる台と旋回リング、頭へ行く配線
  part(chestW, cbox(1.4, 0.4, 1.4, { c: 0.04 }), M.frame, [0, 1.25, 1.0]);
  part(chestW, cyl(0.45, 0.45, 0.08, 24), M.metal, [0, 1.49, 1.0]);
  for (const s of [-1, 1]) {
    part(chestW, cbox(0.16, 0.5, 1.2, { c: 0.02 }), M.frame, [s * 0.75, 1.3, 1.0]);
    bolts(chestW, M.metal, [[s * 0.665, 1.42, 0.55], [s * 0.665, 1.42, 1.45]], 0.03, "x");
  }
  // 胸の細部: 溝の両側の上面と背の上に放熱器、脇に放熱器と浮いた板、くちばしの上にセンサー、背中の下の板に配管
  for (const s of [-1, 1]) {
    let g = stick(chestW, chestPlates, [s * 1.35, 5, 1.15], [0, -1, 0], { up: [0, 0, 1] });
    if (g) radiator(g, M, 0.42, 0.75, 6);
    g = stick(chestW, chestPlates, [s * 0.65, 5, -0.95], [0, -1, 0], { up: [0, 0, 1] });
    if (g) radiator(g, M, 0.45, 0.55, 6);
    g = stick(chestW, chestPlates, [s * 5, 0.72, -0.35], [-s, 0, 0]);
    if (g) radiator(g, M, 0.75, 0.3, 10);
    g = stick(chestW, chestPlates, [s * 5, 0.82, 1.6], [-s, 0, 0]);
    if (g) panel(g, M, 0.4, 0.26);
    g = stick(chestW, chestPlates, [s * 0.45, 5, 2.3], [0, -1, 0], { up: [0, 0, 1] });
    if (g) sensor(g, M, 0.045, 0.07);
    g = stick(chestW, chestPlates, [s * 5, 0.45, -1.2], [-s, 0, 0]);
    if (g) pipes(g, M, 0.7, 3, { r: 0.022, gap: 0.06 });
    g = stick(chestW, chestPlates, [s * 5, 1.7, 0.6], [-s, 0, 0]);
    if (g) hatch(g, M, 0.4, 0.22);
    // 白い板の段差
    step(stick(chestW, chestPlates, [s * 5, 1.6, -1.1], [-s, 0, 0]), 0.5, 0.55);
    step(stick(chestW, chestPlates, [s * 5, 0.6, 0.75], [-s, 0, 0]), 0.5, 0.24);
    step(stick(chestW, chestPlates, [s * 5, 0.95, 2.3], [-s, 0, 0]), 0.38, 0.2, 0.025);
    step(stick(chestW, chestPlates, [s * 1.3, 5, 0.6], [0, -1, 0], { up: [0, 0, 1] }), 0.5, 0.3);
    // くちばしの上の小さな放熱器と、溝の両側の板の前寄りに浮いた板
    g = stick(chestW, chestPlates, [s * 0.32, 5, 2.45], [0, -1, 0], { up: [0, 0, 1] });
    if (g) radiator(g, M, 0.18, 0.32, 3, { depth: 0.06, frame: 0.03 });
    g = stick(chestW, chestPlates, [s * 1.1, 5, 1.75], [0, -1, 0], { up: [0, 0, 1] });
    if (g) panel(g, M, 0.36, 0.26);
    // 継ぎ目に沿ったボルト列（背の上、前後の板の境目の後ろ）
    g = stick(chestW, chestPlates, [s * 1.05, 5, -0.12], [0, -1, 0], { up: [0, 0, 1] });
    if (g) boltRow(g, M, 0.7, 5, 0.022);
    // 胸の下面: 下向きの姿勢制御ノズル
    g = stick(chestW, chestPlates, [s * 0.75, -5, 1.55], [0, 1, 0], { up: [0, 0, 1] });
    if (g) nozzleRow(g, M, 2, 0.05, 0.14);
  }
  // 背の上の点検口と、左後ろの細いアンテナ
  const hatchTop = part(chestW, cbox(0.9, 0.05, 0.6, { c: 0.012 }), M.frame, [0, 2.41, -0.5]);
  bolts(hatchTop, M.metal, [[-0.38, 0.03, 0.24], [0.38, 0.03, 0.24], [-0.38, 0.03, -0.24], [0.38, 0.03, -0.24]], 0.025, "y");
  const ant = stick(chestW, chestPlates, [1.12, 5, -1.3], [0, -1, 0], { up: [0, 0, 1] });
  if (ant) {
    part(ant, cbox(0.14, 0.14, 0.1, { c: 0.02 }), M.frame, [0, 0, 0.02]);
    part(ant, cyl(0.012, 0.022, 0.9, 6, "z"), M.metal, [0, -0.19, 0.44], [0.45, 0, 0]);
  }
  // 下面の紺の竜骨（腹の芯の下）
  part(chestW, shell([[0.1, -0.66], [1.0, -0.05], [1.45, 0.18], [1.4, 0.42], [0.9, 0.3], [0.05, -0.25]], { depth: 0.7, bevel: 0.05 }), M.sub);
  for (const s of [-1, 1]) {
    // 腹の芯の側面: 吸気口
    vents(chestW, M, 0.7, 0.2, 5, capX(chestO, s, [1.0, 0.27], 0.9, 0.02), [0, s * Math.PI / 2, 0], "x");
    // 脇の板の継ぎ目に沿った留めボルト
    bolts(chestW, M.metal, [0.2, 0.7, 1.2].map(u => surfX(chestPlates, s, [u, 0.9 - u * 0.05], -0.006)), 0.035, "x");
    // 上の後ろの板の側面: 排気グリル
    vents(chestW, M, 0.6, 0.32, 4, capX(chestO, s, [-0.55, 1.75], 1.05, -0.01), [0, s * Math.PI / 2, 0]);
    // 後ろへ跳ぶためのクイックブースト（前向き）
    part(chestW, cbox(0.32, 0.22, 0.3, { c: 0.03 }), M.frame, [s * 0.5, -0.3, 0.45]);
    addNozzle(chestW, [s * 0.5, -0.3, 0.58], [-Math.PI / 2 - 0.3, 0, 0], 0.06, 0.13, { group: "qbPz" });
  }

  // ================= 頭（首はない。胸の上の溝に収まる低く鋭い頭。前は暗いバイザー）=================
  const neck = J.neck = joint(chestW, "neck", [0, 2.12, 1.0], [0.12, 0, 0]);
  const head = J.head = joint(neck, "head", [0, 0, 0]);
  const hg = new THREE.Group();
  hg.scale.setScalar(1.45);
  head.add(hg);
  // 台座（溝の底の旋回リングに載る）
  part(hg, cbox(0.6, 0.3, 0.7, { c: 0.04 }), M.frame, [0, -0.25, -0.15]);
  part(hg, cyl(0.22, 0.22, 0.12, 16), M.metal, [0, -0.43, -0.12]);
  for (const s of [-1, 1]) cab({ obj: chestW, pos: [s * 0.35, 1.5, 0.45], dir: [0, 1, -0.2] }, { obj: head, pos: [s * 0.28, -0.15, -0.75], dir: [0, -0.4, -1] }, { r: 0.04, sag: 0.15, mat: s > 0 ? M.rubber : M.cable });
  // 兜・バイザー・顎の 3 枚。兜は前へ張り出してバイザーの上に庇を作る
  const headO = { depth: 0.8, bevel: 0.06, width: u => u > 0.3 ? mix(1, 0.45, (u - 0.3) / 0.75) : 1, core: 0.8 };
  const Lvb = line([-1, -0.01], [1.2, 0.03]), Lv1 = line([0.3, -1], [0.3, 1]);
  const hdP = plated(hg, [[-0.55, -0.2], [-0.55, 0.1], ["q", -0.2, 0.32], [0.3, 0.28], ["q", 0.8, 0.2], [1.05, 0.02], [0.7, -0.02], [0.62, -0.2], [0.2, -0.28]], headO, [
    { cut: [[Lvb, 1]], lift: 1.05, name: "helmet" },
    { cut: [[Lvb, -1], [Lv1, -1]], mat: M.lens, lift: 0.97, gap: 0.02 },
    { cut: [[Lvb, -1], [Lv1, 1]], mat: M.sub, lift: 0.94 },
  ]);
  for (const s of [-1, 1]) {
    const g = stick(hg, hdP, [s * 5, 0.14, 0.05], [-s, 0, 0]);
    if (g) { sensor(g, M, 0.03, 0.045); boltRow(g, M, 0.3, 3, 0.014).position.set(-0.1 * s, -0.07, 0); }
  }
  // 兜の上の白いとさか（後ろへ向けて少し立ち上がる）と、後ろへ流れるアンテナ
  part(hg, shell([[-0.35, 0.26], [0.3, 0.26], [0.88, 0.07], [0.91, 0.11], [0.35, 0.31], [-0.12, 0.39], [-0.3, 0.38]], { depth: 0.05, bevel: 0.015 }), M.main).name = "crest";
  for (const s of [-1, 1]) {
    part(hg, shell([[-0.15, 0.18], [-1.0, 0.55], [-1.05, 0.48], [-0.4, 0.04]], { depth: 0.04, bevel: 0.012 }), M.main, [s * 0.36, 0, 0], [0, 0, -s * 0.35]);
    // 横のセンサー
    const pod = part(hg, cyl(0.07, 0.08, 0.36, 12, "z"), M.frame, [s * 0.4, -0.12, -0.05]);
    part(pod, cyl(0.05, 0.05, 0.02, 12, "z"), M.lens, [0, 0, 0.18]);
  }
  part(hg, cbox(0.42, 0.012, 0.004), M.eyeDim, [0, -0.03, 0.705]).castShadow = false;
  const eyes = [];
  for (const s of [-1, 1]) {
    const cam = joint(hg, s > 0 ? "eyeL" : "eyeR", [s * 0.13, -0.11, 0.66]);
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
    part(shoulder, cyl(0.42, 0.42, 0.1, 18, "x"), M.metal, [s * 0.12, 0, 0]);
    part(chestW, cbox(0.6, 0.6, 0.7, { c: 0.04 }), M.frame, [s * 1.95, 1.05, -0.05]);
    // 肩の殻は肩の振りを打ち消して、構えの向きで書く
    const pauldron = J[`pauldron${side}`] = joint(shoulder, `pauldron${side}`, [0, 0, 0], [-SHOULDER_X, 0, -s * 0.06]);
    if (s > 0) {
      // 左肩の盾: 後ろへ流れる大きな曲面の殻（外へふくらむ）。上・下・尾の 3 枚。紺の板に金のエンブレム
      part(pauldron, cbox(0.8, 0.8, 0.8, { c: 0.05 }), M.frame, [0.45, 0.0, -0.1]);
      const bulge = (u, v) => 0.8 + 0.22 * (1 - Math.min(1, ((v - 0.1) / 1.05) ** 2));
      const Ls1 = line([-0.45, -2], [-0.5, 2]), Ls2 = line([-2, 0.12], [1, 0.22]);
      const sdP = plated(pauldron, [[0.75, -0.2], ["q", 0.6, 0.85], [-0.3, 1.05], ["q", -1.3, 0.8], [-2.1, -0.45], ["q", -1.15, -0.35], [-0.45, -0.9], [0.4, -0.65]],
        { depth: 0.46, bevel: 0.08, width: u => u < -0.45 ? mix(1, 0.5, (-u - 0.45) / 1.65) : 1, bend: bulge, core: 0.6 }, [
          { cut: [[Ls1, -1], [Ls2, 1]], name: "shield" },
          { cut: [[Ls1, -1], [Ls2, -1]], lift: 0.9 },
          { cut: [[Ls1, 1]], lift: 0.8 },
        ]);
      // 盾を支える腕（肩の骨格 → 盾の内側）
      part(pauldron, cbox(0.3, 0.3, 0.9, { c: 0.03 }), M.frame, [0.7, -0.55, -0.35]);
      makePiston(M, pistons, pauldron, [0.62, -0.7, 0.15], pauldron, [0.7, -0.3, -1.0], 0.05, 0.5);
      const boss = part(pauldron, cbox(0.1, 0.8, 0.8, { c: 0.04 }), M.sub, [1.26, 0.1, -0.3]);
      deco(boss, drawEmblem(pal), 0.68, 0.68, [0.051, 0, 0], [0, Math.PI / 2, 0], 512);
      bolts(boss, M.metal, [[0.05, 0.36, 0.36], [0.05, -0.36, 0.36], [0.05, 0.36, -0.36], [0.05, -0.36, -0.36]], 0.03, "x");
      deco(pauldron, drawText("AQL-01", pal.mark, { sub: "VANGUARD" }), 0.7, 0.28, [1.16, -0.45, -1.05], [0, Math.PI / 2, 0]);
      // 盾の細部: 上に浮いた板とセンサー、尾の先に後ろ向きの小さなノズル、下の縁に配管
      let g = stick(pauldron, sdP, [5, 0.62, -1.1], [-1, 0, 0]);
      if (g) panel(g, M, 0.5, 0.28);
      g = stick(pauldron, sdP, [5, 0.7, 0.3], [-1, 0, 0]);
      if (g) sensor(g, M, 0.05, 0.08);
      g = stick(pauldron, sdP, [0.95, -0.25, -5], [0, 0, 1]);
      if (g) nozzleRow(g, M, 2, 0.06, 0.16);
      g = stick(pauldron, sdP, [5, -0.62, -0.1], [-1, 0, 0], { up: [0, 0, 1] });
      if (g) pipes(g, M, 0.6, 2, { r: 0.025, gap: 0.07 });
      step(stick(pauldron, sdP, [5, -0.35, -1.65], [-1, 0, 0]), 0.35, 0.3);
      g = stick(pauldron, sdP, [5, 0.2, 0.55], [-1, 0, 0]);
      if (g) boltRow(g, M, 0.5, 4, 0.02).rotation.z = Math.PI / 2;
    } else {
      // 右肩: 上外へ尖り、後ろへ流れる殻。上の板が一段浮き、尾は沈む
      part(pauldron, cbox(0.6, 0.6, 0.7, { c: 0.04 }), M.frame, [s * 0.3, 0.15, 0]);
      const Lr1 = line([-0.3, -2], [-0.35, 2]), Lr2 = line([-2, 0.5], [1, 0.68]);
      const prP = plated(pauldron, [[0.75, -0.05], ["q", 0.65, 1.0], [-0.25, 1.25], ["q", -1.3, 1.05], [-2.0, -0.1], ["q", -0.9, 0.05], [-0.3, -0.45], [0.45, -0.35]],
        { depth: 1.25, bevel: 0.08, width: u => u < -0.3 ? mix(1, 0.35, (-u - 0.3) / 1.7) : 1, bend: (u, v) => s * (0.3 + 0.2 * v) }, [
          { cut: [[Lr1, -1], [Lr2, 1]], lift: 1.04, name: "pauldronShell" },
          { cut: [[Lr1, -1], [Lr2, -1]] },
          { cut: [[Lr1, 1]], lift: 0.88 },
        ]);
      vents(pauldron, M, 0.36, 0.3, 4, [s * 0.97, 0.15, 0.1], [0, s * Math.PI / 2, 0]);
      // 右肩の細部: 上に放熱器、尾の先に後ろ向きのノズル、外側に浮いた板
      let g = stick(pauldron, prP, [s * 0.55, 5, 0.05], [0, -1, 0], { up: [0, 0, 1] });
      if (g) radiator(g, M, 0.5, 0.6, 7);
      g = stick(pauldron, prP, [s * 0.75, 0.2, -5], [0, 0, 1]);
      if (g) nozzleRow(g, M, 3, 0.055, 0.15);
      g = stick(pauldron, prP, [s * 5, 0.7, -0.75], [-s, 0, 0]);
      if (g) panel(g, M, 0.45, 0.3);
      step(stick(pauldron, prP, [s * 5, -0.15, -0.35], [-s, 0, 0]), 0.5, 0.3);
      g = stick(pauldron, prP, [s * 5, 0.55, 0.45], [-s, 0, 0]);
      if (g) sensor(g, M, 0.045, 0.07);
    }

    const upper = J[`upperArm${side}`] = joint(shoulder, `upperArm${side}`, [0, -0.22, 0]);
    part(upper, cbox(0.42, 1.6, 0.46), M.frame, [0, -0.8, 0]);
    part(upper, cbox(0.56, 0.95, 0.6, { b: { x: 0.86, z: 0.86 }, c: 0.05 }), M.sub, [0, -0.85, 0]);
    part(upper, cbox(0.6, 0.08, 0.64, { c: 0.02 }), M.metal, [0, -0.4, 0]);
    part(upper, cbox(0.6, 0.06, 0.64, { c: 0.02 }), M.frame, [0, -1.3, 0]);
    bolts(upper, M.metal, [[s * 0.25, -0.7, 0.28], [s * 0.25, -1.0, 0.28], [-s * 0.25, -0.7, 0.28], [-s * 0.25, -1.0, 0.28]], 0.022);
    // 外に出した油圧シリンダー（上腕 → 前腕）
    part(upper, cbox(0.2, 0.22, 0.22), M.frame, [s * 0.36, -0.42, -0.05]);

    const elbow = J[`elbow${side}`] = joint(upper, `elbow${side}`, [0, -1.67, 0], [ELBOW_X, 0, 0]);
    part(elbow, cyl(0.27, 0.27, 0.56, 16, "x"), M.metal);
    // 前腕: 大きく長い殻。肘の覆い（浮く）・前の板・後ろの板。後ろの板は手首の手前で終わり、中の手首の駆動部が見える
    const faO = { depth: 0.86, bevel: 0.08, width: (u, v) => mix(1, 0.82, -v / 1.5) };
    const Lft = line([-1, -0.22], [1, -0.12]), Lff = line([0.12, -2], [0.17, 1]), Lfw = line([-1, -1.12], [1, -1.04]);
    faO.cores = [[[Lff, -1]], [[Lfw, 1]]];
    const faP = plated(elbow, [[-0.72, 0.42], [0.1, 0.25], ["q", 0.8, -0.45], [0.5, -1.42], [-0.05, -1.55], ["q", -0.6, -0.7], [-0.55, 0.05]], faO, [
      { cut: [[Lft, 1]], lift: 1.05 },
      { cut: [[Lft, -1], [Lff, -1]], name: "forearmShell" },
      { cut: [[Lft, -1], [Lff, 1], [Lfw, 1]], lift: 0.95 },
    ]);
    bolts(elbow, M.metal, [capX(faO, -s, [-0.1, 0.05], 1.05, 0.0), ...[-0.45, -0.85].map(v => capX(faO, -s, [-0.05, v], 1, 0.0))], 0.028, "x");
    // 前腕の細部: 外側に放熱器、内側に配管、肘の覆いに点検口。手首に蛇腹
    let fg = stick(elbow, faP, [s * 5, -0.62, 0.2], [-s, 0, 0]);
    if (fg) radiator(fg, M, 0.34, 0.5, 5, { depth: 0.07, frame: 0.035 });
    fg = stick(elbow, faP, [-s * 5, -0.75, 0.3], [s, 0, 0]);
    if (fg) pipes(fg, M, 0.75, 2, { r: 0.025, gap: 0.07 });
    fg = stick(elbow, faP, [s * 5, 0.12, -0.35], [-s, 0, 0]);
    if (fg) hatch(fg, M, 0.28, 0.16);
    bellows(elbow, M, 0.2, 0.18, 4, [0, -1.62, 0.0]);
    step(stick(elbow, faP, [0, -0.7, 5], [0, 0, -1]), 0.4, 0.45);
    step(stick(elbow, faP, [s * 5, -1.05, 0.25], [-s, 0, 0]), 0.3, 0.18, 0.025);
    fg = stick(elbow, faP, [0, 5, -0.2], [0, -1, 0], { up: [0, 0, 1] });
    if (fg) boltRow(fg, M, 0.5, 4, 0.02);
    // 手首の駆動部（前腕の後ろ下に見える）
    part(elbow, cyl(0.13, 0.13, 0.5, 14, "x"), M.frame, [0, -1.42, -0.22]);
    part(elbow, cyl(0.09, 0.09, 0.56, 14, "x"), M.metal, [0, -1.42, -0.22]);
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
  // 背負いもの: 骨格の箱に、上下 2 枚の紺の覆い
  part(back, cbox(1.4, 1.3, 0.7, { c: 0.04 }), M.frame);
  const bpA = part(back, cbox(1.6, 0.6, 0.8, { b: { x: 0.85 }, c: 0.06 }), M.sub, [0, 0.34, 0]);
  const bpB = part(back, cbox(1.5, 0.58, 0.76, { t: { x: 0.9 }, c: 0.06 }), M.sub, [0, -0.34, -0.02]);
  for (const s of [-1, 1]) {
    const g = stick(back, [bpA], [s * 5, 0.34, 0.05], [-s, 0, 0]);
    if (g) radiator(g, M, 0.5, 0.36, 6, { depth: 0.07 });
    const h = stick(back, [bpA, bpB], [s * 0.45, 5, 0.05], [0, -1, 0], { up: [0, 0, 1] });
    if (h) panel(h, M, 0.4, 0.5);
  }
  vents(back, M, 0.8, 0.4, 5, [0, 0.36, -0.41], [0, Math.PI, 0]);
  bolts(back, M.metal, [[-0.68, 0.55, -0.41], [0.68, 0.55, -0.41], [-0.6, -0.12, -0.39], [0.6, -0.12, -0.39]], 0.035);
  deco(back, drawText("CAUTION", pal.mark, { sub: "WING HINGE", frame: true }), 0.5, 0.2, [0, -0.38, -0.395], [0, Math.PI, 0]);
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    // メインブースター: 背中から後ろ下へ大きく突き出す筒。上に白い装甲、横に吸気口、先に大きなノズル
    // 筒の向き: 局所の -y が後ろ下（ノズルは -y へ噴く）
    const nac = joint(back, `booster${side}`, [s * 0.95, -0.35, -0.75], [0.8, 0, s * 0.3]);
    const nacBody = part(nac, cyl(0.38, 0.46, 1.6, 20, "y"), M.sub, [0, 0.1, 0]);
    // 筒の下面に燃料の配管
    const ng = stick(nac, [nacBody], [0, 0.0, 5], [0, 0, -1]);
    if (ng) pipes(ng, M, 1.2, 3, { r: 0.028, gap: 0.075, clamps: 2 });
    for (const y of [-0.55, 0.0, 0.55]) part(nac, cyl(0.48, 0.48, 0.08, 20, "y"), M.frame, [0, y, 0]);
    part(nac, cyl(0.42, 0.36, 0.25, 20, "y"), M.frame, [0, -0.78, 0]);
    // 上の白い装甲（2 枚。後ろの板は一段沈む）。局所の -z が上
    const nacO = { axis: "y", depth: 0.9, bevel: 0.06 };
    const Ln = line([-1, -0.15], [1, -0.15]);
    plated(nac, [[-0.3, 0.75], [0.3, 0.75], [0.36, -0.2], [0.25, -0.85], [-0.25, -0.85], [-0.36, -0.2]].map(([x, y]) => [x, y]),
      { ...nacO, core: 0.75 }, [
        { cut: [[Ln, 1]] },
        { cut: [[Ln, -1]], lift: 0.88 },
      ], [0, 0, -0.42], [-Math.PI / 2, 0, 0]);
    const nacTop = nac.children.filter(c => c.isMesh && c.position.z === -0.42 && c.material === M.main);
    { const g = stick(nac, nacTop, [0, 0.3, -5], [0, 0, 1], { up: [0, 1, 0] }); if (g) radiator(g, M, 0.36, 0.5, 5, { depth: 0.07 }); }
    { const g = stick(nac, nacTop, [0, -0.55, -5], [0, 0, 1], { up: [0, 1, 0] }); if (g) boltRow(g, M, 0.4, 4, 0.02); }
    vents(nac, M, 0.5, 0.36, 4, [s * 0.47, 0.35, 0], [0, s * Math.PI / 2, 0]);
    addNozzle(nac, [0, -0.9, 0], [0, 0, 0], 0.27, 0.6, { big: true, group: "main" });
    trailFrom.push(new THREE.Object3D());
    trailFrom.at(-1).position.set(0, -1.9, 0);
    nac.add(trailFrom.at(-1));
    // V 字翼: 後ろへ大きく流れる刃。y 軸で 180° 回してあるので、z の回転を足すと外へ開き、x の回転を引くと後ろへ倒れる
    // 翼の外側（-s x）が前下の縁で、曲線にする。内側（+s x）は直線で、ここは板がなく骨（桁）が見える。羽根は 3 枚、先ほど沈む
    const wing = J[`wing${side}`] = joint(back, `wing${side}`, [s * 0.6, 0.45, -0.1], [-0.83, Math.PI, s * 0.535]);
    part(wing, cbox(0.55, 0.6, 0.55, { c: 0.04 }), M.frame);
    part(wing, cyl(0.22, 0.22, 0.75, 14, "x"), M.metal);
    const o2x = pts => pts.map(p => p[0] === "q" ? ["q", -s * p[1], p[2]] : [-s * p[0], p[1]]);
    const Lspar = line([s * 0.2, 0.15], [-s * 0.04, 3.9]), Lw1 = line([-3, 1.35], [3, 1.45]), Lw2 = line([-3, 2.65], [3, 2.75]);
    const wgP = plated(wing, o2x([[0.5, 0.15], ["q", 0.8, 2.4], [0.08, 4.3], [-0.12, 3.9], ["q", -0.35, 1.9], [-0.4, 0.15]]),
      { axis: "z", depth: 0.36, bevel: 0.06, width: (u, v) => mix(1, 0.45, v / 4.3), core: 0.6 }, [
        { cut: [[Lspar, s], [Lw1, -1]], name: "wing" },
        { cut: [[Lspar, s], [Lw1, 1], [Lw2, -1]], lift: 0.9 },
        { cut: [[Lspar, s], [Lw2, 1]], lift: 0.8 },
      ]);
    // 羽根の付け根に浮いた板と、先の羽根に点検口（翼の両面）
    for (const f of [-1, 1]) {
      let g = stick(wing, wgP, [-s * 0.15, 0.8, f * 5], [0, 0, -f]);
      if (g) panel(g, M, 0.3, 0.6, { t: 0.025 });
      g = stick(wing, wgP, [-s * 0.15, 2.0, f * 5], [0, 0, -f]);
      if (g) hatch(g, M, 0.18, 0.4);
    }
    for (const f of [-1, 1]) {
      const g = stick(wing, wgP, [-s * 0.35, 0.8, f * 5], [0, 0, -f], { up: [-s * 0.13, 1, 0] });
      if (g) { boltRow(g, M, 0.7, 5, 0.018).rotation.z = Math.PI / 2; }
      step(stick(wing, wgP, [-s * 0.2, 3.3, f * 5], [0, 0, -f]), 0.16, 0.5, 0.02);
    }
    // 翼を開く駆動部（背中 → 翼の付け根）
    makePiston(M, pistons, back, [s * 0.35, 0.1, -0.42], wing, [0, 0.75, 0.0], 0.06, 0.4);
  }

  // ================= 露出した配線 =================
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    // 手首の外側から銃の機関部へ: 給弾ケーブル
    cab({ obj: guns[side], pos: [s * 0.24, 0.42, -0.1], dir: [s, 0.3, -0.5] }, { obj: J[`elbow${side}`], pos: [s * 0.36, -1.25, 0.15], dir: [s * 0.6, -0.5, 0.4] }, { r: 0.07, sag: 0.35, tension: 0.35, segs: 26 });
    cab({ obj: J[`elbow${side}`], pos: [s * 0.25, 0.0, -0.42], dir: [0, 1, -0.4] }, { obj: J[`upperArm${side}`], pos: [s * 0.18, -1.3, -0.25], dir: [0, -1, -0.4] }, { r: 0.035, sag: 0.18, mat: M.cable });
    cab({ obj: chestW, pos: [s * 0.45, -0.3, -0.6], dir: [s * 0.2, -1, -0.3] }, { obj: pelvis, pos: [s * 0.45, 0.4, -0.62], dir: [0, 1, -0.4] }, { r: 0.045, sag: 0.25, mat: s > 0 ? M.rubber : M.cable });
    cab({ obj: pelvis, pos: [s * 0.55, -0.25, -0.45], dir: [s * 0.3, -1, -0.4] }, { obj: J[`hip${side}`], pos: [s * 0.2, -0.6, -0.3], dir: [0, 1, -0.5] }, { r: 0.04, sag: 0.2 });
    cab({ obj: J[`hip${side}`], pos: [s * 0.22, -(THIGH - 0.5), -0.3], dir: [0, -1, -0.4] }, { obj: J[`knee${side}`], pos: [s * 0.22, -0.45, -0.3], dir: [0, 1, -0.4] }, { r: 0.04, sag: 0.2, mat: M.cable });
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
