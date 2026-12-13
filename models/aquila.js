// AQUILA — 中量二脚・強襲型（全高およそ 12.9 m、単位はメートル）。
// 「象徴・英雄」の機体。敵陣へ単騎で突っ込み、味方の道を切り開く。両手にロングバレルのショットガン。
// 設計図（三面図とパーツ構成表）を先に描いてから組んだ機体（第3版）。形の原則:
//   - 中心を細く、外側を大きく、間を空ける。胴は小さく締め、重さは背中から斜め上外へ張り出す左右の肩ユニットに置く
//     （肩ユニットの幅は胴幅の 3 倍以上）。輪郭は X 字: 肩ユニットは斜め上外へ、脚と武器は斜め下外へ
//   - 胴 : 脚 : 全高 ≒ 1 : 1.5 : 3。腿は細く、すねは前へ反った 1 枚の板（継ぎ目は 1 本）で、先は尖ったつま先
//   - 細部は肩ユニット（排気口・丸いハードポイント・下面の放熱器・背面のブロック）に集め、胸やすねは広い白い面のまま残す
//   - 本体はほぼ白一色、関節と武器は暗い鉄色。武器は太く、体から離して持つ。差し色の赤は小さな番号だけ
//   - 首なし。胸は前へ尖る小さな楔で、頭は楔の上の溝に収まる低く鋭い形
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
import { stick, radiator } from "./greeble.js";
import { createBiped, glowTexture } from "./biped.js";

export const meta = {
  id: "aquila",
  name: "AQUILA",
  subtitle: "中量二脚・強襲型",
  description: "敵陣へ単騎で突っ込み、味方の道を切り開く英雄の機体。細く締まった胴から、武器を載せた大きな肩ユニットが斜め上外へ張り出す X 字の輪郭。長い脚は前へ反った 1 枚のすねで、尖ったつま先へ細くなる。両手の太いショットガンは前下がりに構え、撃つときに持ち上げる。",
  height: 12.9,
};

export const PALETTES = {
  // 本体はほぼ白一色、関節と武器は暗い鉄色。差し色の赤は小さなマーキングだけ
  hero:    { label: "白×鉄", main: "#e3e3df", sub: "#3d3b39", accent: "#b3352c", frame: "#1b1c1e", eye: "#8fe3ff", glow: "#a8d8ff", mark: "#2a2a2a", glass: "#1d3340" },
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

// 脚は長い（胴 : 脚 : 全高 ≒ 1 : 1.5 : 3）。腿は細く、すねは前へ反った 1 枚の板
const THIGH = 2.4, SHIN = 3.7;
const PELVIS_Y = 6.4;
// 標準の構え: 腿を前へ 26°、膝を 47° 曲げ、足首で足を水平に戻す。上体は腰から 12° 前へ
const HIP_X = -0.45, KNEE_X = 0.82, ANKLE_X = -(KNEE_X + HIP_X), LEAN = 0.2;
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
  //     芯は { cut, core } と書くと、その芯だけ厚みを変えられる（放熱器の奥を深くするなど）
  //   板に fins: { n, from, to, t } を書くと、その区画は板の代わりに放熱フィンの束になる。
  //     from → to の向きに n 枚、厚み 2t の薄い板を並べる（区画の輪郭どおりに切った薄板なので、装甲の形の一部になる）
  function plated(parent, profile, o, plates, pos = [0, 0, 0], rot = null) {
    const w = o.width || (() => 1), k = o.core ?? 0.86;
    for (const c of o.cores ?? [[]]) {
      const cc = Array.isArray(c) ? c : c.cut, kk = Array.isArray(c) ? k : c.core;
      part(parent, shell(profile, { ...o, bevel: o.bevel * 0.4, inset: 0.035, clip: cut(cc, 0), width: (u, v) => w(u, v) * kk }), M.frame, pos, rot);
    }
    return plates.flatMap(pl => {
      const lift = pl.lift ?? 1, base = cut(pl.cut, pl.gap ?? 0.03);
      const clips = !pl.fins ? [base] : (() => {
        const { n, from, to, t = 0.022 } = pl.fins, d = [to[0] - from[0], to[1] - from[1]], L = Math.hypot(...d), e = [d[0] / L, d[1] / L];
        return Array.from({ length: n }, (_, i) => {
          const c = e[0] * (from[0] + d[0] * (i + 0.5) / n) + e[1] * (from[1] + d[1] * (i + 0.5) / n);
          return [...base, [e[0], e[1], -c + t], [-e[0], -e[1], c + t]];
        });
      })();
      // split: 板を左右 2 枚に分け、真ん中に幅 2 * split の溝を空ける（溝に頭などを収める）
      const shapes = pl.split ? [-1, 1].map(sd => ({
        width: (u, v) => Math.max(0.02, w(u, v) * lift / 2 - pl.split / o.depth),
        bend: (u, v) => sd * (o.depth * w(u, v) * lift / 2 + pl.split) / 2,
      })) : [{ width: (u, v) => w(u, v) * lift }];
      const fo = pl.fins ? { bevel: 0.008, inset: 0.04 } : {};
      return clips.flatMap(clip => shapes.map(sh => {
        const m = part(parent, shell(profile, { ...o, ...fo, clip, ...sh }), pl.mat ?? (pl.fins ? M.metal : M.main), pos, rot);
        if (pl.name) m.name = pl.name;
        return m;
      }));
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
    plated(skirt, [[-0.5, 0.25], [0.45, 0.25], ["q", 0.62, -0.25], [0.15, -0.6], [-0.42, -0.5], ["q", -0.62, -0.1], [-0.5, 0.25]], { depth: 0.24, bevel: 0.05, core: 0.6 }, [
      { cut: [[Lsk, -1]], mat: M.sub },
      { cut: [[Lsk, 1]], mat: M.sub, lift: 0.8 },
    ], [s * 0.52, -0.15, 0]);
    bolts(skirt, M.metal, [[s * 0.65, 0.0, 0.2], [s * 0.65, -0.3, 0.12]], 0.03, "x");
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
  // 腿は細い骨格に前の板 2 枚。すねは前へ反った大きな 1 枚の板（継ぎ目は 1 本だけ）で、後ろは骨格とシリンダーが見える
  const KA = HIP_X + KNEE_X;
  const T = along([Math.sin(-HIP_X), -Math.cos(HIP_X)]);  // 腿の骨（股関節 → 膝）
  const S = along([-Math.sin(KA), -Math.cos(KA)]);        // すねの骨（膝 → 足首）
  const KNEE_AT = T(THIGH, 0), ANKLE_AT = S(SHIN, 0);
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    // 両脚の間を空ける: 股を少し開き、足首で戻す
    const hip = J[`hip${side}`] = joint(pelvis, `hip${side}`, [s * 0.98, -0.25, 0], [HIP_X, 0, s * 0.13]);
    part(hip, cyl(0.3, 0.3, 0.6, 18, "x"), M.frame);
    part(hip, cbox(0.42, THIGH - 0.35, 0.42, { c: 0.05 }), M.frame, [0, -THIGH / 2, 0]);
    // 太もも: 腰の覆い（一段浮く）と前の板。後ろは板がなく、骨格とシリンダーが見える
    const thighW = joint(hip, `thighW${side}`, [0, 0, 0], [-HIP_X, 0, 0]);
    const thighO = { depth: 0.78, bevel: 0.08, width: (u, v) => mix(1, 0.78, -v / 2.2) };
    const Lhip = line(T(0.75, -1), T(0.75, 1)), Lrear = line(T(-1, 0.12), T(3, 0.12));
    thighO.cores = [[[Lrear, 1]]];
    plated(thighW, [T(-0.35, -0.28), ["q", ...T(0.9, -0.5)], T(THIGH - 0.35, -0.3), T(THIGH - 0.05, -0.05), T(THIGH - 0.35, 0.18), T(0.6, 0.3), ["q", ...T(-0.3, 0.4)], T(-0.35, -0.28)], thighO, [
      { cut: [[Lhip, 1]], lift: 1.06, name: "thighShell" },
      { cut: [[Lhip, -1], [Lrear, 1]] },
    ], [s * 0.04, 0, 0]);

    const knee = J[`knee${side}`] = joint(hip, `knee${side}`, [0, -THIGH, 0], [KNEE_X, 0, 0]);
    part(knee, cyl(0.26, 0.26, 0.62, 20, "x"), M.metal);
    for (const t of [-1, 1]) part(knee, cyl(0.31, 0.31, 0.1, 20, "x"), M.frame, [t * 0.3, 0, 0]);
    part(knee, cbox(0.4, SHIN - 0.35, 0.4, { c: 0.04 }), M.frame, [0, -SHIN / 2 + 0.07, -0.05]);
    const kneeW = joint(knee, `kneeW${side}`, [0, 0, 0], [-KA, 0, 0]);
    // 腿の後ろのシリンダー（腿の骨の後ろ → 膝の後ろ）
    const ta = T(0.35, 0.36), tb = T(THIGH - 0.45, 0.36);
    part(thighW, cbox(0.26, 0.24, 0.26, { c: 0.03 }), M.frame, X(0, T(0.35, 0.26)));
    makePiston(M, pistons, thighW, X(0, ta), kneeW, X(0, [tb[0] - KNEE_AT[0], tb[1] - KNEE_AT[1]]), 0.075, 0.6);
    // 膝の装甲: 前上へ尖る 1 枚
    part(kneeW, shell([[-0.2, -0.3], [0.3, -0.5], ["q", 0.85, 0.0], [0.7, 0.72], ["q", 0.38, 0.3], [-0.12, 0.2]],
      { depth: 0.9, bevel: 0.07, width: (u, v) => mix(1, 0.45, (v + 0.3) / 1.0) }), M.main).name = "kneeArmor";
    // すね: 前へ反った大きな 1 枚の板。膝の下でいちばん前へふくらみ、足首へ向けて細くなる。
    // 継ぎ目は 1 本（ふくらはぎ側の板が一段沈む）。骨より後ろは板がなく、足首のシリンダーが見える
    const shinO = { depth: 0.95, bevel: 0.09, width: (u, v) => mix(1, 0.62, (-v - 0.4) / 2.8) };
    const Lcalf = line(S(-1, 0.02), S(4, 0.02));
    shinO.cores = [[[Lcalf, -1]]];
    plated(kneeW, [S(-0.1, -0.35), ["q", ...S(0.9, -0.95)], S(SHIN * 0.55, -0.62), ["q", ...S(SHIN - 0.35, -0.42)], S(SHIN - 0.15, -0.2), S(SHIN - 0.4, 0.16), ["q", ...S(1.4, 0.3)], S(0.2, 0.22)], shinO, [
      { cut: [[Lcalf, -1]], name: "shinBlade" },
      { cut: [[Lcalf, 1]], lift: 0.9 },
    ]);
    const sa = S(0.5, 0.42), sb = S(SHIN - 0.45, 0.42);
    part(kneeW, cbox(0.26, 0.22, 0.26, { c: 0.03 }), M.frame, X(0, S(0.42, 0.3)));
    makePiston(M, pistons, kneeW, X(0, sa), J[`ankle${side}`] = joint(knee, `ankle${side}`, [0, -SHIN, 0], [ANKLE_X, 0, -s * 0.13]),
      X(0, [sb[0] - ANKLE_AT[0], sb[1] - ANKLE_AT[1]]), 0.075, 1.0);
    // すねの外側に小さな赤い番号（差し色はこれくらいに留める）
    deco(kneeW, drawText(s > 0 ? "01" : "02", pal.accent), 0.22, 0.14, capX(shinO, s, S(0.9, -0.45), 1, 0.012), [0, s * Math.PI / 2, s * 0.06]);

    // 足首と足（構えで水平。前へ伸びて尖るつま先と、後ろの短い蹴爪）
    const ankle = J[`ankle${side}`];
    part(ankle, cyl(0.24, 0.24, 0.5, 16, "x"), M.metal);
    part(ankle, cbox(0.44, 0.36, 0.46, { c: 0.04 }), M.frame, [0, -0.18, 0]);
    part(ankle, shell([[-0.35, 0.05], [0.45, 0.0], [0.5, -0.62], [-0.45, -0.72], ["q", -0.85, -0.82], [-1.05, -0.92], ["q", -0.7, -0.3], [-0.35, 0.05]],
      { depth: 0.56, bevel: 0.06, width: u => u < -0.5 ? mix(1, 0.4, (-u - 0.5) / 0.55) : 1 }), M.main).name = "heel";
    const toe = J[`toe${side}`] = joint(ankle, `toe${side}`, [0, -0.45, 0.45]);
    part(toe, cyl(0.11, 0.11, 0.6, 12, "x"), M.frame);
    // つま先: 前へ長く伸びて尖る 1 枚（継ぎ目 1 本で先が一段沈む）
    const Lt1 = line([0.75, -1], [0.85, 1]);
    plated(toe, [[-0.15, 0.4], [0.25, 0.36], ["q", 1.3, 0.05], [2.05, -0.5], ["q", 1.1, -0.32], [-0.05, -0.3], [-0.2, 0.0]],
      { depth: 0.56, bevel: 0.06, width: u => mix(1, 0.25, u / 2.05) }, [
        { cut: [[Lt1, 1]], name: "talon" },
        { cut: [[Lt1, -1]], lift: 0.9 },
      ]);
    for (const z of [0.15, -0.45]) addNozzle(ankle, [0, -0.6, z], [0, 0, 0], 0.1, 0.12, { group: "lift", flame: 3 });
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
  // 胸: 小さく締まった楔。前へ尖り、先端は鷲のくちばしのように少し下へ曲がる（重さは胴ではなく外側の肩ユニットに置く）
  // 板は 3 枚だけ: 背中・上の前（左右に分かれ、間の溝に頭が収まる）・腹。面は広く残し、細部は肩ユニットに集める
  const chestW_v = table([[-0.45, 1.0], [0.4, 1.65], [1.2, 2.25], [1.7, 2.05], [2.0, 1.3]]);
  const chestW_u = u => u < 0.4 ? 1 : mix(1, 0.3, (u - 0.4) / 1.4);
  const wedge = [[0.1, -0.45], [0.9, 0.2], [1.6, 0.7], [1.8, 0.95], [1.25, 1.45], ["q", 0.5, 1.92], [-0.5, 1.95], ["q", -1.05, 1.82], [-1.12, 1.1], [-0.9, 0.2], [-0.5, -0.4]];
  const chestO = { depth: 1, bevel: 0.12, width: (u, v) => chestW_v(v) * chestW_u(u), core: 0.9 };
  const Lbk = line([-0.55, -1], [-0.68, 3]), Lmid = line([-1.5, 0.98], [2, 0.9]);
  const chestPlates = plated(chestW, wedge, chestO, [
    { cut: [[Lbk, 1]] },
    { cut: [[Lbk, -1], [Lmid, 1]], lift: 1.04, split: 0.55, name: "chestWedge" },
    { cut: [[Lbk, -1], [Lmid, -1]], lift: 0.97 },
  ]);
  // 溝の底: 頭を載せる台と旋回リング
  part(chestW, cbox(1.0, 0.4, 1.0, { c: 0.04 }), M.frame, [0, 1.35, 0.55]);
  part(chestW, cyl(0.36, 0.36, 0.08, 24), M.metal, [0, 1.58, 0.55]);
  // 左後ろの細いアンテナ
  const ant = stick(chestW, chestPlates, [0.5, 5, -0.7], [0, -1, 0], { up: [0, 0, 1] });
  if (ant) {
    part(ant, cbox(0.12, 0.12, 0.1, { c: 0.02 }), M.frame, [0, 0, 0.02]);
    part(ant, cyl(0.012, 0.02, 0.9, 6, "z"), M.metal, [0, -0.19, 0.44], [0.45, 0, 0]);
  }
  // 下面の暗い竜骨（腹の芯の下）
  part(chestW, shell([[0.1, -0.55], [0.8, 0.0], [1.15, 0.25], [0.85, 0.3], [0.05, -0.2]], { depth: 0.6, bevel: 0.05 }), M.sub);
  for (const s of [-1, 1]) {
    // 後ろへ跳ぶためのクイックブースト（前向き）
    part(chestW, cbox(0.3, 0.2, 0.28, { c: 0.03 }), M.frame, [s * 0.45, -0.25, 0.35]);
    addNozzle(chestW, [s * 0.45, -0.25, 0.47], [-Math.PI / 2 - 0.3, 0, 0], 0.06, 0.13, { group: "qbPz" });
  }

  // ================= 頭（首はない。胸の上の溝に収まる低く鋭い頭。前は暗いバイザー）=================
  const neck = J.neck = joint(chestW, "neck", [0, 2.08, 0.6], [0.12, 0, 0]);
  const head = J.head = joint(neck, "head", [0, 0, 0]);
  const hg = new THREE.Group();
  hg.scale.setScalar(1.15);
  head.add(hg);
  // 台座（溝の底の旋回リングに載る）
  part(hg, cbox(0.6, 0.3, 0.7, { c: 0.04 }), M.frame, [0, -0.25, -0.15]);
  part(hg, cyl(0.22, 0.22, 0.12, 16), M.metal, [0, -0.43, -0.12]);
  for (const s of [-1, 1]) cab({ obj: chestW, pos: [s * 0.3, 1.6, 0.1], dir: [0, 1, -0.2] }, { obj: head, pos: [s * 0.28, -0.15, -0.75], dir: [0, -0.4, -1] }, { r: 0.04, sag: 0.15, mat: s > 0 ? M.rubber : M.cable });
  // 兜・バイザー・顎の 3 枚。兜は前へ張り出してバイザーの上に庇を作る
  const headO = { depth: 0.8, bevel: 0.06, width: u => u > 0.3 ? mix(1, 0.45, (u - 0.3) / 0.75) : 1, core: 0.8 };
  const Lvb = line([-1, -0.01], [1.2, 0.03]), Lv1 = line([0.3, -1], [0.3, 1]);
  plated(hg, [[-0.55, -0.2], [-0.55, 0.1], ["q", -0.2, 0.32], [0.3, 0.28], ["q", 0.8, 0.2], [1.05, 0.02], [0.7, -0.02], [0.62, -0.2], [0.2, -0.28]], headO, [
    { cut: [[Lvb, 1]], lift: 1.05, name: "helmet" },
    { cut: [[Lvb, -1], [Lv1, -1]], mat: M.lens, lift: 0.97, gap: 0.02 },
    { cut: [[Lvb, -1], [Lv1, 1]], mat: M.sub, lift: 0.94 },
  ]);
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
    // 肩は胴のすぐ脇。腕を少し外へ開いて、銃を体から離して持つ
    const shoulder = J[`shoulder${side}`] = joint(chestW, `shoulder${side}`, [s * 1.55, 1.0, -0.05], [SHOULDER_X, 0, s * 0.12]);
    part(shoulder, cyl(0.34, 0.34, 0.62, 18, "x"), M.frame, [-s * 0.1, 0, 0]);
    part(shoulder, cyl(0.38, 0.38, 0.1, 18, "x"), M.metal, [s * 0.1, 0, 0]);
    part(chestW, cbox(0.55, 0.55, 0.6, { c: 0.04 }), M.frame, [s * 1.2, 1.0, -0.05]);
    // 肩の殻は肩の振りを打ち消して、構えの向きで書く。白い小さな丸い覆い（上の板と、一段沈む後ろの板）
    const pauldron = J[`pauldron${side}`] = joint(shoulder, `pauldron${side}`, [0, 0, 0], [-SHOULDER_X, 0, -s * 0.12]);
    const Lr1 = line([-0.35, -2], [-0.4, 2]);
    plated(pauldron, [[0.6, -0.25], ["q", 0.62, 0.55], [0.0, 0.62], ["q", -0.75, 0.55], [-0.9, -0.2], ["q", -0.4, -0.45], [0.3, -0.45]],
      { depth: 0.82, bevel: 0.1, bend: (u, v) => s * (0.18 + 0.12 * v), core: 0.7 }, [
        { cut: [[Lr1, -1]], name: "pauldronShell" },
        { cut: [[Lr1, 1]], lift: 0.9 },
      ], [s * 0.12, 0.05, 0]);

    const upper = J[`upperArm${side}`] = joint(shoulder, `upperArm${side}`, [0, -0.22, 0]);
    part(upper, cbox(0.42, 1.6, 0.46), M.frame, [0, -0.8, 0]);
    part(upper, cbox(0.56, 0.95, 0.6, { b: { x: 0.86, z: 0.86 }, c: 0.05 }), M.sub, [0, -0.85, 0]);
    part(upper, cbox(0.6, 0.08, 0.64, { c: 0.02 }), M.metal, [0, -0.4, 0]);
    // 外に出した油圧シリンダー（上腕 → 前腕）
    part(upper, cbox(0.2, 0.22, 0.22), M.frame, [s * 0.36, -0.42, -0.05]);

    const elbow = J[`elbow${side}`] = joint(upper, `elbow${side}`, [0, -1.67, 0], [ELBOW_X, 0, 0]);
    part(elbow, cyl(0.27, 0.27, 0.56, 16, "x"), M.metal);
    // 前腕: 大きく長い殻。肘の覆い（浮く）・前の板・後ろの板。後ろの板は手首の手前で終わり、中の手首の駆動部が見える
    const faO = { depth: 0.86, bevel: 0.08, width: (u, v) => mix(1, 0.82, -v / 1.5) };
    const Lft = line([-1, -0.22], [1, -0.12]), Lff = line([0.12, -2], [0.17, 1]), Lfw = line([-1, -1.12], [1, -1.04]);
    faO.cores = [{ cut: [[Lff, -1]], core: 0.66 }, [[Lfw, 1]]];
    plated(elbow, [[-0.72, 0.42], [0.1, 0.25], ["q", 0.8, -0.45], [0.5, -1.42], [-0.05, -1.55], ["q", -0.6, -0.7], [-0.55, 0.05]], faO, [
      { cut: [[Lft, 1]], lift: 1.05 },
      { cut: [[Lft, -1], [Lff, -1]], name: "forearmShell" },
      { cut: [[Lft, -1], [Lff, 1], [Lfw, 1]], lift: 0.95 },
    ]);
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
  // 背負いものは小さく、重さは左右の肩ユニットに置く。輪郭は X 字: 肩ユニットは斜め上外へ、脚と武器は斜め下外へ
  const back = J.backpack = joint(chestW, "backpack", [0, 1.15, -1.15]);
  part(back, cbox(1.2, 1.1, 0.6, { c: 0.04 }), M.frame);
  part(back, cbox(1.1, 0.55, 0.7, { b: { x: 0.9 }, c: 0.05 }), M.main, [0, 0.3, -0.02]);
  part(back, cbox(1.3, 0.5, 0.66, { t: { x: 0.9 }, c: 0.06 }), M.main, [0, -0.3, -0.04]);
  vents(back, M, 0.7, 0.32, 5, [0, 0.3, -0.38], [0, Math.PI, 0]);
  deco(back, drawText("CAUTION", pal.mark, { sub: "JET BLAST", frame: true }), 0.46, 0.18, [0, -0.32, -0.375], [0, Math.PI, 0]);
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    // メインブースター: 背中から後ろ下へ突き出す暗い筒（局所の -y が後ろ下。ノズルは -y へ噴く）
    const nac = joint(back, `booster${side}`, [s * 0.42, -0.45, -0.45], [0.85, 0, s * 0.18]);
    part(nac, cyl(0.3, 0.36, 1.2, 20, "y"), M.sub, [0, 0.1, 0]);
    for (const y of [-0.4, 0.35]) part(nac, cyl(0.38, 0.38, 0.07, 20, "y"), M.frame, [0, y, 0]);
    part(nac, cyl(0.34, 0.3, 0.2, 20, "y"), M.frame, [0, -0.6, 0]);
    addNozzle(nac, [0, -0.7, 0], [0, 0, 0], 0.22, 0.5, { big: true, group: "main" });
    trailFrom.push(new THREE.Object3D());
    trailFrom.at(-1).position.set(0, -1.6, 0);
    nac.add(trailFrom.at(-1));

    // 肩ユニット: 背中の付け根から斜め上外へ大きく張り出す白い腕。胴とのあいだは空ける。
    // 局所の座標: s * x が外、y が上、z が前。z を回して上へ 23° 起こし、y を回して少し後ろへ流す
    const wing = J[`wing${side}`] = joint(back, `wing${side}`, [s * 0.55, 0.0, 0.1], [0, s * 0.2, s * 0.4]);
    part(wing, cbox(0.7, 0.7, 0.7, { c: 0.05 }), M.frame);
    part(wing, cyl(0.26, 0.26, 0.85, 16, "z"), M.metal);
    part(wing, cbox(1.6, 0.5, 0.5, { c: 0.04 }), M.frame, [s * 0.8, 0, 0]);
    // 白い外装: 付け根の細い腕 → 外側でふくらむ大きな箱 → 先で細る。板は 3 枚（真ん中の箱が一段浮く）
    const ox = pts => pts.map(p => p[0] === "q" ? ["q", s * p[1], p[2]] : [s * p[0], p[1]]);
    const wingO = { axis: "z", depth: 1.2, bevel: 0.1, width: (x, y) => mix(1, 0.7, (Math.abs(x) - 1.2) / 3.2) * (Math.abs(x) < 1.2 ? 0.75 : 1), core: 0.8 };
    const Lw1 = line([s * 1.5, -2], [s * 1.6, 2]), Lw2 = line([s * 3.45, -2], [s * 3.35, 2]);
    plated(wing, ox([[0.55, 0.4], [1.5, 0.5], [1.75, 0.78], [4.1, 0.85], [4.6, 0.45], [4.6, -0.35], [4.2, -0.72], [1.75, -0.7], [1.5, -0.42], [0.55, -0.34]]), wingO, [
      { cut: [[Lw1, s]], lift: 0.95 },
      { cut: [[Lw1, -s], [Lw2, s]], lift: 1.05, name: "wing" },
      { cut: [[Lw2, -s]] },
    ]);
    // 細部はここに集める: 上の面の排気口、前の面の丸いハードポイント 2 つ、下の面の放熱フィン
    const front = x => wingO.depth / 2 * wingO.width(s * x, 0);
    vents(wing, M, 1.2, 0.42, 7, [s * 2.6, 0.55, front(2.55) + 0.01], null, "y");
    for (const x of [1.1, 4.0]) {
      const hp = part(wing, cyl(0.17, 0.17, 0.1, 18, "z"), M.frame, [s * x, -0.12, front(x) + 0.03]);
      part(hp, cyl(0.1, 0.1, 0.04, 18, "z"), M.metal, [0, 0, 0.05]);
    }
    const fins = new THREE.Group();
    fins.position.set(s * 2.7, -0.7, 0);
    fins.rotation.x = Math.PI / 2;
    wing.add(fins);
    radiator(fins, M, 1.3, 0.6, 9, { depth: 0.12, frame: 0.04 });
    // 背面: 面取りの大きいブロックを 2 段に並べた増加装甲（後ろから見たときの見せ場）
    for (let i = 0; i < 4; i++) for (const y of [0.38, -0.32]) {
      const x = 1.95 + i * 0.62 + (y < 0 ? 0.31 : 0);
      if (x > 4.1) continue;
      part(wing, cbox(0.56, 0.62, 0.22, { c: 0.16, f: { x: 0.8, y: 0.8 } }), M.main, [s * x, y, -front(x) - 0.06], [0, Math.PI, 0]);
    }
    // 先端: 暗い支柱が上へ立ち、その上に武器の板（暗い鉄色で太く、肩ユニットから離して載せる）
    const pod = joint(wing, `pod${side}`, [s * 4.15, 0.6, -0.1], [0, 0, -s * 0.4]);
    part(pod, cbox(0.42, 1.15, 0.5, { c: 0.04 }), M.frame, [0, 0.45, 0]);
    part(pod, cyl(0.2, 0.2, 0.6, 14, "z"), M.metal, [0, 0.82, 0]);
    const slab = joint(pod, `podSlab${side}`, [s * 0.3, 0.95, -0.1], [0, 0, s * 0.18]);
    part(slab, cbox(2.1, 0.34, 1.5, { t: { x: 0.94, z: 0.94 }, c: 0.06 }), M.sub);
    part(slab, cbox(1.7, 0.12, 1.2, { c: 0.03 }), M.gun, [s * 0.05, 0.22, 0]);
    for (let i = 0; i < 3; i++) part(slab, cbox(0.04, 0.1, 1.1), M.dark, [s * (-0.55 + i * 0.5), 0.24, 0]);
    part(slab, cbox(0.5, 0.24, 1.3, { c: 0.03 }), M.gun, [-s * 0.95, -0.1, 0]);
    // 肩ユニットを起こす駆動部（背中 → 付け根の腕の下）
    makePiston(M, pistons, back, [s * 0.4, -0.1, 0.1], wing, [s * 1.3, -0.3, 0.0], 0.06, 0.5);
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
    cab({ obj: back, pos: [s * 0.4, 0.5, -0.3], dir: [s * 0.3, 1, -0.4] }, { obj: J[`wing${side}`], pos: [s * 0.9, 0.0, -0.3], dir: [-s, 0, -0.3] }, { r: 0.05, sag: 0.25, mat: M.rubber });
  }

  // ロングバレルのショットガン（銃の座標系: 銃身が +z、上が +y、握る位置が原点）。光る部品は使わない
  function buildShotgun(g0, primary) {
    // 銃は太く見せる: 断面だけ 1.35 倍（長さはそのまま）。弾倉は差し替えるので外に付ける
    const g = new THREE.Group();
    g.scale.set(1.35, 1.35, 1);
    g0.add(g);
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
    const mag = joint(g0, primary ? "battery" : "drumL", [0, -0.16, 0.55]);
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
    muzzle: [0, 0.57, 4.5],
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
