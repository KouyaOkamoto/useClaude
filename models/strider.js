// STRIDER — 中量二脚の人型兵器（全高およそ 10 m、単位はメートル）。
// 角ばった装甲を面取りした凸多面体の組み合わせで作る。テクスチャ画像は使わない。
//
//   import { createStrider } from "../../models/strider.js";
//   const robot = createStrider({ palette: "gunmetal" });
//   scene.add(robot.object);
//   // 毎フレーム
//   robot.update(time, dt);
//
// 関節は robot.joints.<名前>（THREE.Group）で、userData.base が既定の姿勢。
import * as THREE from "three";
import { cbox, hull, cyl, lathe, part, joint, decal, vents, bolts, drawStripes, drawText } from "./kit.js";

export const meta = {
  id: "strider",
  name: "STRIDER",
  subtitle: "中量二脚の人型兵器",
  description: "角ばった装甲の二脚ロボット。右手にライフル、左腕にブレード、背中に大型ブースターとミサイルポッド。",
  height: 10,
};

export const PALETTES = {
  gunmetal: { label: "ガンメタル", main: "#5c636a", sub: "#30353a", accent: "#d4a531", frame: "#1c1e21", eye: "#ff4b2b", glow: "#79c8ff", mark: "#e9e4d6" },
  desert:   { label: "砂漠",       main: "#a1916f", sub: "#5a5444", accent: "#c4532a", frame: "#24221e", eye: "#ffb02b", glow: "#ffc27a", mark: "#2a2620" },
  arctic:   { label: "白",         main: "#d2d5d8", sub: "#6e757c", accent: "#2c74c9", frame: "#202326", eye: "#35e2ff", glow: "#8fe4ff", mark: "#25292d" },
  crimson:  { label: "深紅",       main: "#6e1d20", sub: "#29272a", accent: "#d9d9d6", frame: "#18171a", eye: "#ffd23a", glow: "#ff8a5c", mark: "#e8e4dc" },
  olive:    { label: "オリーブ",   main: "#4f5a3c", sub: "#2b2f25", accent: "#d9762b", frame: "#1b1c18", eye: "#7dff6a", glow: "#a8f0ff", mark: "#e2e0cf" },
};

// 塗装の汚れ・ムラ。部品ごとのローカル座標で 3D ノイズを取り、色と粗さを揺らす。
const GRIME_NOISE = /* glsl */`
varying vec3 vGrimePos;
float gHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float gNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(gHash(i), gHash(i + vec3(1,0,0)), f.x), mix(gHash(i + vec3(0,1,0)), gHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(gHash(i + vec3(0,0,1)), gHash(i + vec3(1,0,1)), f.x), mix(gHash(i + vec3(0,1,1)), gHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float gFbm(vec3 p) { return gNoise(p) * 0.55 + gNoise(p * 2.1) * 0.28 + gNoise(p * 4.3) * 0.17; }
`;
function addGrime(mat, amount) {
  mat.onBeforeCompile = shader => {
    shader.uniforms.uGrime = { value: amount };
    shader.vertexShader = "varying vec3 vGrimePos;\n" + shader.vertexShader.replace(
      "#include <begin_vertex>", "#include <begin_vertex>\nvGrimePos = position;");
    shader.fragmentShader = "uniform float uGrime;\n" + GRIME_NOISE + shader.fragmentShader
      .replace("#include <color_fragment>", `#include <color_fragment>
        float gBlot = gFbm(vGrimePos * 2.3);
        float gStreak = gFbm(vec3(vGrimePos.x * 14.0, vGrimePos.y * 0.9, vGrimePos.z * 14.0));
        float gSpeck = step(0.9, gNoise(vGrimePos * 45.0));
        diffuseColor.rgb *= 1.0 - uGrime * (0.22 * smoothstep(0.35, 0.8, gBlot) + 0.07 * smoothstep(0.55, 0.9, gStreak) + 0.08 * gSpeck);`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + uGrime * (gBlot - 0.45) * 0.35 + uGrime * gSpeck * 0.15, 0.05, 1.0);`);
  };
  mat.customProgramCacheKey = () => "grime";
  return mat;
}

// 噴射炎。円錐の根元ほど明るく、輪郭ほど薄くして、硬い縁が見えないようにする。
function flameMaterial(color, core, power) {
  return new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) }, uCore: { value: new THREE.Color(core) }, uOpacity: { value: 1 }, uPower: { value: power } },
    vertexShader: /* glsl */`
      varying vec2 vUv; varying float vFacing;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vFacing = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; uniform vec3 uCore; uniform float uOpacity; uniform float uPower;
      varying vec2 vUv; varying float vFacing;
      void main() {
        float along = 1.0 - vUv.y;               // 1 = ノズル側, 0 = 先端
        float body = pow(along, uPower) * pow(vFacing, 1.6);
        vec3 col = mix(uColor, uCore, pow(along, 5.0) * vFacing);
        gl_FragColor = vec4(col * body * uOpacity * 1.6, 1.0);
      }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
}

function makeMaterials(p) {
  const std = (color, metalness, roughness, extra = {}) =>
    new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra });
  return {
    main: addGrime(std(p.main, 0.4, 0.5), 1),
    sub: addGrime(std(p.sub, 0.45, 0.52), 0.8),
    accent: addGrime(std(p.accent, 0.25, 0.5), 0.9),
    frame: addGrime(std(p.frame, 0.75, 0.45), 0.6),
    metal: std("#a3a9ae", 0.95, 0.26),
    dark: std("#0c0d0e", 0.5, 0.65),
    rubber: std("#141414", 0.1, 0.85),
    lens: std("#050608", 0.95, 0.06),
    glass: std("#0d1a22", 0.9, 0.05, { emissive: new THREE.Color(p.eye), emissiveIntensity: 0.15 }),
    eye: std("#000000", 0, 0.3, { emissive: new THREE.Color(p.eye), emissiveIntensity: 5 }),
    lamp: std("#000000", 0, 0.3, { emissive: new THREE.Color(p.accent), emissiveIntensity: 2 }),
    heat: std("#000000", 0, 0.5, { emissive: new THREE.Color(p.glow), emissiveIntensity: 0.4 }),
    nozzle: std("#3a3b3d", 0.95, 0.38, { side: THREE.DoubleSide }),
    flameOuter: flameMaterial(p.glow, "#ffffff", 2.2),
    flameInner: flameMaterial("#ffffff", "#ffffff", 3.0),
    blade: new THREE.MeshBasicMaterial({ color: p.glow, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false }),
  };
}

export function createStrider({ palette = "gunmetal" } = {}) {
  let pal = PALETTES[palette] || PALETTES.gunmetal;
  const M = makeMaterials(pal);
  const root = new THREE.Group();
  root.name = "strider";
  const J = {};
  const flames = [];
  const nozzleHeat = [];
  const decals = [];
  const deco = (...a) => { const d = decal(...a); decals.push(d); return d; };

  // ================= 腰 =================
  const body = joint(root, "body");
  const pelvis = J.pelvis = joint(body, "pelvis", [0, 5.0, 0]);
  part(pelvis, cbox(1.25, 0.55, 0.95, { b: { x: 0.8 } }), M.frame, [0, 0.05, 0]);
  part(pelvis, cbox(1.1, 0.42, 0.9, { t: { x: 0.85 } }), M.sub, [0, 0.38, 0]);
  // 股間の前垂れ
  part(pelvis, cbox(0.62, 0.72, 0.26, { b: { x: 0.45 }, f: { x: 0.85 } }), M.main, [0, -0.12, 0.52], [-0.12, 0, 0]);
  part(pelvis, cbox(0.36, 0.5, 0.1, { f: { x: 0.5 }, b: { x: 0.6 } }), M.sub, [0, -0.08, 0.66], [-0.12, 0, 0]);
  // 尻の装甲
  part(pelvis, cbox(0.9, 0.6, 0.3, { b: { x: 0.7 } }), M.main, [0, 0.0, -0.55], [0.18, 0, 0]);
  for (const s of [-1, 1]) {
    // 股関節の軸
    part(pelvis, cyl(0.2, 0.2, 0.5, 14, "x"), M.metal, [s * 0.5, -0.12, 0]);
    // 腰の側面装甲（スカート）
    const skirt = joint(pelvis, `skirt${s > 0 ? "L" : "R"}`, [s * 0.72, 0.15, 0], [0, 0, s * 0.18]);
    part(skirt, cbox(0.22, 0.95, 1.05, { b: { z: 0.7, dz: -0.05 }, t: { z: 1 } , c: 0.05 }), M.main, [s * 0.12, -0.38, 0]);
    part(skirt, cbox(0.08, 0.6, 0.6), M.sub, [s * 0.25, -0.38, -0.05]);
    part(skirt, cbox(0.05, 0.035, 0.7), M.accent, [s * 0.25, 0.0, -0.02]);
  }

  // ================= 脚 =================
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    const hip = J[`hip${side}`] = joint(pelvis, `hip${side}`, [s * 0.62, -0.15, 0], [-0.24, 0, s * 0.06]);
    // 太もも
    part(hip, cyl(0.24, 0.24, 0.42, 16, "x"), M.frame, [0, 0, 0]);
    part(hip, cbox(0.42, 2.0, 0.48), M.frame, [0, -1.1, -0.02]);
    part(hip, cbox(0.64, 1.6, 0.82, { t: { x: 1.08, z: 1.05 }, b: { x: 0.78, z: 0.82 } }), M.main, [s * 0.04, -0.95, 0.02]);
    part(hip, cbox(0.54, 1.15, 0.22, { b: { x: 0.75 }, f: { x: 0.55 }, c: 0.04 }), M.main, [0, -0.88, 0.47], [0.06, 0, 0]);
    part(hip, cbox(0.03, 0.75, 0.03), M.accent, [s * 0.21, -0.8, 0.53], [0.06, 0, -s * 0.03]);
    part(hip, cbox(0.12, 1.2, 0.5), M.sub, [s * 0.36, -0.95, -0.02]);
    vents(hip, M, 0.4, 0.5, 5, [s * 0.43, -0.75, -0.02], [0, s * Math.PI / 2, 0]);
    // 太もも裏の油圧シリンダー
    part(hip, cyl(0.07, 0.07, 1.2, 10), M.metal, [0, -1.25, -0.38]);
    part(hip, cyl(0.11, 0.11, 0.8, 10), M.frame, [0, -0.75, -0.38]);

    // 膝
    const knee = J[`knee${side}`] = joint(hip, `knee${side}`, [0, -2.2, 0], [0.5, 0, 0]);
    part(knee, cyl(0.26, 0.26, 0.5, 18, "x"), M.metal, [0, 0, 0]);
    part(knee, cyl(0.3, 0.3, 0.2, 18, "x"), M.frame, [s * 0.3, 0, 0]);
    // 膝当て（前と上に張り出す）
    part(knee, cbox(0.66, 0.85, 0.55, { t: { x: 0.75, z: 0.6, dz: 0.18 }, f: { x: 0.8 }, c: 0.07 }), M.main, [0, 0.1, 0.32]);
    part(knee, cbox(0.3, 0.45, 0.12, { t: { x: 0.6 }, f: { x: 0.6 } }), M.sub, [0, 0.0, 0.62], [-0.15, 0, 0]);
    // すね
    part(knee, cbox(0.48, 2.1, 0.55), M.frame, [0, -1.15, -0.05]);
    part(knee, cbox(0.76, 1.9, 0.92, { t: { x: 1.1, z: 1.15, dz: -0.03 }, b: { x: 0.82, z: 0.78 }, c: 0.07 }), M.main, [0, -1.18, -0.06]);
    part(knee, cbox(0.62, 1.4, 0.26, { b: { x: 0.72 }, f: { x: 0.5 }, c: 0.04 }), M.main, [0, -1.0, 0.47], [-0.07, 0, 0]);
    part(knee, cbox(0.4, 0.5, 0.06, { b: { x: 0.6 } }), M.sub, [0, -1.48, 0.56], [-0.07, 0, 0]);
    part(knee, cbox(0.06, 0.18, 0.04), M.lamp, [s * 0.17, -0.42, 0.6], [-0.07, 0, 0]);
    part(knee, cbox(0.16, 1.3, 0.7, { c: 0.04 }), M.sub, [s * 0.42, -1.15, -0.08]);
    vents(knee, M, 0.5, 0.42, 4, [s * 0.51, -1.45, -0.08], [0, s * Math.PI / 2, 0]);
    // ふくらはぎのスラスター
    part(knee, cbox(0.66, 1.25, 0.55, { b: { z: 0.75, dz: 0.06 }, c: 0.06 }), M.main, [0, -0.95, -0.6]);
    part(knee, cbox(0.4, 0.1, 0.4), M.dark, [0, -1.6, -0.58]);
    addNozzle(knee, [0, -1.66, -0.6], [0.35, 0, 0], 0.13, 0.35);
    deco(knee, drawText("CAUTION", pal.mark, { sub: "JET BLAST", frame: true }), 0.4, 0.2, [0, -0.6, -0.877], [0.0, Math.PI, 0]);

    // 足首と足
    const ankle = J[`ankle${side}`] = joint(knee, `ankle${side}`, [0, -2.3, 0], [-0.26, 0, -s * 0.06]);
    part(ankle, cyl(0.22, 0.22, 0.46, 16, "x"), M.metal, [0, 0, 0]);
    part(ankle, cbox(0.62, 0.42, 0.62, { t: { x: 0.8, z: 0.8 } }), M.sub, [0, -0.1, 0.02]);
    part(ankle, cbox(0.78, 0.36, 1.3, { t: { x: 0.7, z: 0.7, dz: 0.08 }, f: { y: 0.75, x: 0.85 }, c: 0.06 }), M.main, [0, -0.36, 0.2]);
    part(ankle, cbox(0.3, 0.14, 0.9, { f: { x: 0.6 }, c: 0.03 }), M.sub, [0, -0.17, 0.32], [0.1, 0, 0]);
    // つま先（2枚に分けて先を細く）
    part(ankle, cbox(0.8, 0.26, 0.62, { f: { y: 0.35, dy: -0.06, x: 0.65 }, t: { z: 0.75, dz: -0.06 }, c: 0.04 }), M.main, [0, -0.43, 1.05]);
    part(ankle, cbox(0.62, 0.1, 0.3, { f: { x: 0.6, y: 0.6 } }), M.frame, [0, -0.5, 1.28]);
    // かかと（後ろへ張り出す蹴爪）
    part(ankle, cbox(0.6, 0.36, 0.55, { t: { z: 0.6, dz: 0.08 }, k: { x: 0.7, y: 0.6, dy: -0.06 }, c: 0.05 }), M.sub, [0, -0.38, -0.6]);
    part(ankle, cbox(0.7, 0.1, 1.85, { f: { x: 0.65 }, c: 0.03 }), M.rubber, [0, -0.56, 0.3]);
    // くるぶしのカバー
    part(ankle, cbox(0.1, 0.45, 0.5, { t: { z: 0.6 } }), M.main, [s * 0.34, -0.05, 0]);
  }

  // ================= 胴 =================
  const waist = J.waist = joint(pelvis, "waist", [0, 0.45, 0], [0.2, 0, 0]);
  // 腹（蛇腹）
  for (let i = 0; i < 3; i++) part(waist, cbox(0.92 - i * 0.04, 0.18, 0.72 - i * 0.03, { c: 0.05 }), M.frame, [0, 0.12 + i * 0.2, 0]);
  part(waist, cyl(0.28, 0.28, 0.7, 14), M.metal, [0, 0.35, -0.05]);
  const chest = J.chest = joint(waist, "chest", [0, 0.65, 0]);
  // 胸の本体
  part(chest, cbox(2.25, 1.4, 1.6, { b: { x: 0.66, z: 0.8 }, f: { x: 0.86, y: 0.92 }, c: 0.12 }), M.main, [0, 0.75, -0.02]);
  // 胸の上の張り出し（鳩胸）
  part(chest, cbox(1.8, 0.66, 0.62, { f: { y: 0.62, dy: -0.06, x: 0.82 }, b: { x: 0.9 }, c: 0.06 }), M.main, [0, 1.12, 0.72], [-0.12, 0, 0]);
  part(chest, cbox(1.1, 0.035, 0.3), M.accent, [0, 0.8, 0.98], [-0.12, 0, 0]);
  part(chest, cbox(0.22, 0.5, 0.2, { f: { x: 0.5 }, c: 0.03 }), M.sub, [0, 1.12, 1.02], [-0.45, 0, 0]);
  for (const s of [-1, 1]) part(chest, cyl(0.06, 0.06, 0.06, 10, "z"), M.lens, [s * 0.62, 1.12, 1.0], [-0.45, 0, 0]);
  // 胸の下の V 字の板
  for (const s of [-1, 1]) {
    part(chest, cbox(0.78, 0.6, 0.22, { b: { x: 0.7, dx: s * 0.08 }, c: 0.04 }), M.sub, [s * 0.4, 0.28, 0.58], [0.25, s * 0.28, 0]);
    part(chest, cbox(0.32, 0.06, 0.04), M.lamp, [s * 0.42, 0.42, 0.7], [0.25, s * 0.28, 0]);
    // 胸の脇の吸気口
    const intake = part(chest, cbox(0.3, 0.7, 0.9, { f: { y: 0.7 }, c: 0.05 }), M.sub, [s * 1.02, 0.7, 0.05]);
    vents(intake, M, 0.6, 0.5, 5, [s * 0.155, 0, 0.02], [0, s * Math.PI / 2, 0]);
  }
  // 襟（頭を囲む）
  part(chest, cbox(1.55, 0.32, 1.1, { t: { x: 0.85, z: 0.8 }, c: 0.06 }), M.sub, [0, 1.5, -0.12]);
  for (const s of [-1, 1]) part(chest, cbox(0.32, 0.45, 0.8, { t: { z: 0.6, dz: -0.05 }, c: 0.05 }), M.main, [s * 0.52, 1.68, -0.15], [0, 0, -s * 0.2]);
  // 背中のジェネレーター
  part(chest, cbox(1.55, 1.15, 0.6, { k: { x: 0.85, y: 0.85 }, c: 0.08 }), M.sub, [0, 0.85, -0.95]);
  vents(chest, M, 0.9, 0.45, 6, [0, 1.15, -1.27], [0, Math.PI, 0]);
  bolts(chest, M.metal, [[-0.62, 1.32, -1.26], [0.62, 1.32, -1.26], [-0.62, 0.4, -1.26], [0.62, 0.4, -1.26]], 0.03);

  // ================= 頭 =================
  const neck = J.neck = joint(chest, "neck", [0, 1.5, 0.12], [-0.2, 0, 0]);
  part(neck, cyl(0.14, 0.18, 0.4, 12), M.metal, [0, 0.12, 0]);
  const head = J.head = joint(neck, "head", [0, 0.3, 0]);
  part(head, cbox(0.52, 0.4, 0.72, { f: { x: 0.62, y: 0.6, dy: -0.04 }, t: { x: 0.8, z: 0.85, dz: -0.04 }, c: 0.05 }), M.main, [0, 0.12, 0.05]);
  // バイザーと目
  part(head, cbox(0.42, 0.14, 0.26, { f: { x: 0.7 }, c: 0.03 }), M.glass, [0, 0.1, 0.36], [0.12, 0, 0]);
  part(head, cbox(0.32, 0.02, 0.04, { c: 0.005 }), M.eye, [0, 0.11, 0.48], [0.12, 0, 0]);
  for (const s of [-1, 1]) {
    part(head, cyl(0.022, 0.022, 0.05, 8, "z"), M.eye, [s * 0.1, 0.055, 0.47]);
    // 頬
    part(head, cbox(0.1, 0.32, 0.5, { f: { y: 0.5 }, c: 0.03 }), M.sub, [s * 0.27, 0.03, 0.05]);
    part(head, cyl(0.07, 0.07, 0.08, 10, "x"), M.lens, [s * 0.32, 0.12, -0.05]);
  }
  // 顎
  part(head, cbox(0.3, 0.12, 0.3, { f: { x: 0.6 } }), M.sub, [0, -0.06, 0.3]);
  // トサカとアンテナ
  part(head, hull([[0, 0.3, 0.2], [0, 0.3, -0.28], [0, 0.62, -0.45], [0, 0.4, -0.3], [0.025, 0.3, 0], [-0.025, 0.3, 0], [0.02, 0.45, -0.35], [-0.02, 0.45, -0.35]]), M.accent, [0, 0, 0]);
  part(head, cyl(0.012, 0.012, 0.7, 6), M.metal, [0.18, 0.45, -0.25], [-0.5, 0, -0.15]);
  part(head, cbox(0.38, 0.28, 0.3, { k: { x: 0.8 } }), M.sub, [0, 0.12, -0.32]);

  // ================= 腕 =================
  for (const s of [-1, 1]) {
    const side = s > 0 ? "L" : "R";
    const rifle = s < 0;
    const shoulder = J[`shoulder${side}`] = joint(chest, `shoulder${side}`, [s * 1.38, 1.05, -0.05],
      rifle ? [-0.42, 0.12, s * 0.05] : [-0.05, 0, s * 0.16]);
    part(shoulder, cyl(0.3, 0.3, 0.5, 18, "x"), M.metal, [s * 0.05, 0, 0]);
    // 肩の装甲（胴に付けて、腕を上げても浮かないように肩ブロックと一緒に回す）
    const pauldron = joint(shoulder, `pauldron${side}`, [0, 0, 0], rifle ? [0.38, 0, 0] : [0.05, 0, 0]);
    part(pauldron, cbox(0.95, 0.68, 1.35, { t: { x: 0.78, z: 0.82, dx: s * 0.05 }, b: { x: 1.0 }, f: { y: 0.75 }, c: 0.1 }), M.main, [s * 0.38, 0.22, 0]);
    part(pauldron, cbox(0.14, 0.8, 1.2, { b: { z: 0.75 }, c: 0.04 }), M.sub, [s * 0.86, -0.18, 0], [0, 0, s * 0.12]);
    const flank = part(pauldron, cbox(0.05, 0.5, 0.8), M.sub, [s * 0.93, -0.12, 0], [0, 0, s * 0.12]);
    if (s > 0) deco(flank, drawEmblem(pal), 0.45, 0.45, [0.03, 0, 0], [0, Math.PI / 2, 0]);
    else deco(flank, drawText("STR-07", pal.mark, { sub: "MID-WEIGHT BIPED" }), 0.7, 0.32, [-0.03, 0, 0], [0, -Math.PI / 2, 0]);
    part(pauldron, cbox(0.07, 0.03, 1.0), M.accent, [s * 0.58, 0.56, 0]);
    const front = part(pauldron, cbox(0.55, 0.3, 0.2, { c: 0.04 }), M.sub, [s * 0.4, 0.0, 0.68]);
    if (s < 0) deco(front, drawText("07", pal.mark), 0.3, 0.2, [0, 0, 0.101]);
    // 肩の小型スラスター
    addNozzle(pauldron, [s * 0.4, 0.1, -0.72], [Math.PI / 2 + 0.15, 0, 0], 0.09, 0.22);

    // 上腕
    const upper = J[`upperArm${side}`] = joint(shoulder, `upperArm${side}`, [s * 0.08, -0.15, 0]);
    part(upper, cbox(0.38, 1.3, 0.42), M.frame, [0, -0.7, 0]);
    part(upper, cbox(0.56, 0.95, 0.6, { b: { x: 0.85, z: 0.85 }, c: 0.06 }), M.main, [s * 0.03, -0.72, 0]);
    part(upper, cbox(0.1, 0.7, 0.42), M.sub, [s * 0.3, -0.7, 0]);

    // 肘と前腕
    const elbow = J[`elbow${side}`] = joint(upper, `elbow${side}`, [0, -1.42, 0], rifle ? [-1.18, 0, 0] : [-0.38, 0, 0]);
    part(elbow, cyl(0.22, 0.22, 0.44, 16, "x"), M.metal, [0, 0, 0]);
    part(elbow, cbox(0.5, 0.45, 0.4, { c: 0.05 }), M.sub, [0, 0.05, -0.22], [0.3, 0, 0]);
    part(elbow, cbox(0.74, 1.45, 0.82, { t: { x: 0.9, z: 0.85 }, b: { x: 0.86, z: 0.9 }, f: { x: 0.85 }, c: 0.08 }), M.main, [0, -0.88, 0.04]);
    part(elbow, cbox(0.16, 1.15, 0.66, { c: 0.04 }), M.sub, [s * 0.42, -0.85, 0.02]);
    part(elbow, cbox(0.5, 0.9, 0.08), M.sub, [0, -0.9, 0.46]);
    const hz = part(elbow, cbox(0.04, 0.22, 0.55), M.dark, [s * 0.505, -0.48, 0.02]);
    deco(hz, drawStripes(pal.accent, "#151515", 5), 0.55, 0.2, [s * 0.021, 0, 0], [0, s * Math.PI / 2, 0]);
    if (!rifle) {
      // 左腕のブレード発振器
      part(elbow, cbox(0.3, 1.05, 0.36, { b: { x: 0.8, z: 0.8 }, c: 0.05 }), M.frame, [s * 0.58, -0.85, 0.05]);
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
      buildRifle(gun);
    }
  }

  // ================= 背中 =================
  const back = J.backpack = joint(chest, "backpack", [0, 0.85, -1.25]);
  part(back, cbox(1.45, 1.0, 0.55, { b: { x: 0.85 }, k: { x: 0.9, y: 0.9 }, c: 0.08 }), M.main, [0, 0.05, -0.2]);
  for (const s of [-1, 1]) {
    // メインブースター
    part(back, cbox(0.55, 0.85, 0.6, { k: { x: 0.85, y: 0.8 }, c: 0.06 }), M.sub, [s * 0.42, -0.2, -0.45]);
    addNozzle(back, [s * 0.42, -0.55, -0.62], [1.15, 0, 0], 0.22, 0.6, true);
    // 翼のような安定板
    part(back, cbox(0.08, 0.4, 1.0, { k: { y: 0.4, dy: 0.1 }, c: 0.02 }), M.main, [s * 0.82, 0.25, -0.35], [0.3, 0, s * 0.5]);
    part(back, cbox(0.07, 0.2, 0.3), M.accent, [s * 0.85, 0.29, -0.6], [0.3, 0, s * 0.5]);
  }
  deco(back, drawText("NO STEP", pal.mark, { frame: true }), 0.5, 0.14, [0, 0.42, -0.478], [0, Math.PI, 0]);

  // 右肩の背負いミサイル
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

  // 左肩のレドーム
  const radar = J.radar = joint(chest, "radar", [0.95, 1.45, -0.95], [0.1, 0, 0.12]);
  part(radar, cbox(0.3, 0.4, 0.3), M.frame, [0, 0.1, 0]);
  part(radar, cyl(0.38, 0.3, 0.18, 20), M.sub, [0, 0.38, 0]);
  part(radar, new THREE.SphereGeometry(0.32, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), M.main, [0, 0.47, 0]);
  part(radar, cyl(0.015, 0.015, 0.9, 6), M.metal, [0.15, 0.9, -0.1], [0, 0, -0.1]);
  part(radar, cyl(0.04, 0.04, 0.04, 8), M.lamp, [0.195, 1.35, -0.1]);

  // ===== 足の裏を y = 0 に合わせる =====
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  body.position.y -= box.min.y;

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
    // 噴射炎（ブースト時のみ）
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

  function buildHand(wrist, s, curl) {
    part(wrist, cyl(0.15, 0.15, 0.3, 12, "x"), M.metal, [0, 0, 0]);
    part(wrist, cbox(0.34, 0.4, 0.42, { b: { x: 0.85 }, c: 0.04 }), M.frame, [0, -0.25, 0]);
    part(wrist, cbox(0.08, 0.34, 0.4, { c: 0.02 }), M.sub, [s * 0.18, -0.25, 0]);
    // 指4本（前後に並べ、内側へ曲げる）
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
    // 親指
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
    part(g, cbox(0.38, 0.05, 0.6), M.accent, [0, 0.4, 0.7]);
    vents(g, M, 0.5, 0.25, 5, [0.18, 0.33, 0.55], [0, Math.PI / 2, 0], "x");
    // 銃身
    part(g, cyl(0.075, 0.075, 1.6, 14, "z"), M.metal, [0, 0.38, 1.9]);
    part(g, cyl(0.13, 0.13, 0.7, 6, "z"), M.frame, [0, 0.38, 1.4]);
    part(g, cbox(0.24, 0.22, 0.35, { c: 0.03 }), M.frame, [0, 0.38, 2.75]);
    for (const s of [-1, 1]) part(g, cbox(0.03, 0.12, 0.18), M.dark, [s * 0.125, 0.38, 2.75]);
    // 弾倉
    part(g, cbox(0.24, 0.6, 0.32, { b: { dz: -0.12 }, c: 0.03 }), M.main, [0, -0.08, 0.6], [0.15, 0, 0]);
    // 照準器
    part(g, cbox(0.18, 0.18, 0.45, { c: 0.03 }), M.frame, [0, 0.82, 0.3]);
    part(g, cyl(0.06, 0.06, 0.04, 12, "z"), M.glass, [0, 0.82, 0.54]);
    // 銃床
    part(g, cbox(0.22, 0.38, 0.6, { k: { y: 0.7 }, c: 0.04 }), M.sub, [0, 0.35, -0.75]);
    part(g, cbox(0.24, 0.42, 0.08), M.rubber, [0, 0.33, -1.08]);
  }

  // ---------------- 動き ----------------
  const state = { boost: 0, boostTarget: 0, idle: true, blade: false };
  const setRot = (j, dx = 0, dy = 0, dz = 0) => {
    const b = j.userData.base;
    j.rotation.set(b.x + dx, b.y + dy, b.z + dz);
  };

  function update(time, dt = 1 / 60) {
    state.boost += (state.boostTarget - state.boost) * Math.min(1, dt * 4);
    const b = state.boost;
    const t = state.idle ? time : 0;
    const breathe = Math.sin(t * 1.3);
    // 呼吸のような上下と、頭の索敵
    pelvis.position.y = 5.0 + breathe * 0.025 + b * 0.05;
    setRot(J.waist, breathe * 0.012 - b * 0.08, Math.sin(t * 0.37) * 0.04);
    setRot(J.chest, -b * 0.05);
    const scan = Math.sin(t * 0.5) * 0.35 + Math.sin(t * 1.7) * 0.05;
    setRot(J.head, Math.sin(t * 0.8) * 0.05, state.idle ? scan : 0);
    for (const side of ["L", "R"]) {
      const s = side === "L" ? 1 : -1;
      setRot(J[`hip${side}`], b * 0.15 - breathe * 0.02);
      setRot(J[`knee${side}`], -b * 0.25 + breathe * 0.04);
      setRot(J[`ankle${side}`], b * 0.25 - breathe * 0.02);
      setRot(J[`shoulder${side}`], -breathe * 0.015 + b * 0.12 * s * 0, 0, s * b * 0.1);
    }
    J.missilePod.rotation.x = -0.25 - Math.max(0, Math.sin(t * 0.21)) * 0.25 * (state.idle ? 1 : 0);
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
      J.blade.scale.set(1, 1, 1);
      M.blade.opacity = 0.6 + Math.random() * 0.25;
    }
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
    // マーキングは描き直さず、明暗だけ塗装に合わせる
    const light = new THREE.Color(pal.main).getHSL({}).l < 0.5;
    for (const d of decals) d.material.color.set(light ? "#ffffff" : "#cfcfcf");
  }

  update(0);
  return {
    object: root,
    joints: J,
    materials: M,
    meta,
    update,
    setPalette,
    setBoost(v) { state.boostTarget = v ? 1 : 0; },
    setIdle(v) { state.idle = !!v; },
    setBlade(v) { state.blade = !!v; },
    /** ブースト炎・ブレードなどの演出用メッシュ（書き出し時に外したいもの） */
    effects: [...flames, ...(J.blade ? [J.blade] : [])],
  };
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
    // 獣の頭を模した山形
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
  };
}
