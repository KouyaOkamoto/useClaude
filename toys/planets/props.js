// 地面の上に置くもの: 木（カメラのまわりに CPU で並べる）、草と岩（GPU で並べる）、名所（岩の門・遺跡・浮島・巨大結晶）。
// 名所の一覧（ツアーで巡る場所）もここで作る。

import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { hsl, mix, rng, placeName } from "./planet.js";
import { COMMON, FOG, forest, vnoise } from "./shaders.js";
import { loadInfo, loadTree, loadRock, createImpostorMesh } from "./models.js";

const WORLD = 12000;
const TILE = 48;

// 名所の種類（rust/src/lib.rs の F_* と同じ番号。9 からは JS で置くもの）
const K = { peak: 1, volcano: 2, crater: 3, lake: 4, fall: 5, canyon: 6, pillar: 7, mesa: 8, arch: 9, ruins: 10, islands: 11, crystals: 12 };

// 木の種類ごとに使う Poly Haven のモデル（assets/trees/）。h は置くときの高さの範囲 (m)
const MODEL_FLORA = {
  broadleaf: [{ name: "island_tree_02", h: [8, 14] }],
  conifer: [{ name: "fir_sapling_medium_0", h: [11, 20] }, { name: "fir_sapling_medium_1", h: [8, 15] }],
  bush: [{ name: "searsia_lucida_0", h: [1.6, 3.2] }, { name: "searsia_lucida_1", h: [1.3, 2.6] }, { name: "othonna_cerarioides_0", h: [1.0, 2.2] }],
  cactus: [{ name: "quiver_tree_01", h: [4, 8], wind: 0.3 }, { name: "quiver_tree_02", h: [3, 6], wind: 0.3 }],
};
// 星の型ごとに使う岩のモデル（assets/rocks/）
const ROCKS = {
  temperate: ["boulder_01", "rock_moss_set_01", "rock_07", "moon_rock_03"],
  ocean: ["boulder_01", "rock_moss_set_01", "rock_07"],
  desert: ["namaqualand_boulder_04", "stone_01", "rock_09", "boulder_01"],
  alien: ["moon_rock_01", "rock_09", "namaqualand_boulder_04"],
  ice: ["moon_rock_03", "rock_07", "moon_rock_01"],
  volcanic: ["rock_07", "moon_rock_01", "rock_09"],
  barren: ["moon_rock_01", "moon_rock_03", "stone_01"],
};

// --- シェーダー ---

// 木: 風で先の方ほど揺れる。葉は光を少し透かす
const FLORA_VERTEX = /* glsl */ `
  ${COMMON}
  uniform float uWindAmt;
  varying vec3 vColor, vNormal, vWorld;
  void main() {
    vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
    float sway = position.y * position.y * 0.0035 * uWindAmt;
    float ph = uTime * 1.3 + wp.x * 0.05 + wp.z * 0.031;
    wp.x += (sin(ph) + 0.4 * sin(ph * 2.7)) * sway;
    wp.z += cos(ph * 0.83) * sway * 0.7;
    vWorld = wp.xyz;
    vNormal = normalize(mat3(modelMatrix * instanceMatrix) * normal);
    vColor = color;
    #ifdef USE_INSTANCING_COLOR
      vColor *= instanceColor;
    #endif
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;
const FLORA_FRAGMENT = /* glsl */ `
  ${COMMON}
  ${FOG}
  uniform vec3 uEmissive;
  varying vec3 vColor, vNormal, vWorld;
  void main() {
    vec3 n = normalize(vNormal);
    if (!gl_FrontFacing) n = -n;
    float sh = sunShadow(vWorld);
    float diff = max(dot(n, uSunDir) * 0.75 + 0.25, 0.0);
    vec3 col = vColor * (uSunLight * diff * sh + uAmbient * (0.65 + 0.35 * n.y)) + uEmissive * vColor;
    gl_FragColor = vec4(applyFog(col, vWorld), 1.0);
  }
`;

// 草: カメラのまわりの格子に1株ずつ。生える場所（傾き・水辺・雪）はシェーダーで決める
const GRASS_VERTEX = /* glsl */ `
  ${COMMON}
  uniform sampler2D uMap;
  attribute vec2 aCell;
  attribute float aTip;
  uniform float uSpacing, uRadius, uAmount, uSea, uSnowH;
  varying vec3 vWorld;
  varying float vTip, vShade;
  void main() {
    ivec2 ci = ivec2(floor(uCam.xz / uSpacing) + aCell);
    float r1 = hashi(ci), r2 = hashi(ci + ivec2(91, 7)), r3 = hashi(ci + ivec2(13, 57));
    vec2 wp = (vec2(ci) + vec2(r1, r2)) * uSpacing;
    float d = length(wp - uCam.xz);
    vec4 m = texture2D(uMap, mapUV(wp));
    vec2 nxz = m.rg * 2.0 - 1.0;
    float ny = sqrt(max(0.0, 1.0 - dot(nxz, nxz)));
    float h = heightAt(wp) + detailH(wp) * nearK(wp);
    float g = (1.0 - smoothstep(uRadius * 0.55, uRadius, d)) * smoothstep(0.84, 0.92, ny)
      * step(waterAt(wp) + 0.2, h) * smoothstep(uSea + 1.5, uSea + 4.0, h) * (1.0 - smoothstep(uSnowH - 40.0, uSnowH, h))
      * smoothstep(0.25, 0.55, vnoise(wp * 0.045) * 0.7 + r3 * 0.3 + uAmount * 0.35) * (1.0 - m.a);
    // 草の少ない星では、株そのものを間引く
    g *= step(hashi(ci + ivec2(5, 77)), uAmount * uAmount);
    float s = g * (0.55 + 0.7 * r3);
    float a = r1 * 6.2832;
    mat2 rot = mat2(cos(a), sin(a), -sin(a), cos(a));
    vec3 lp = position;
    lp.xz = rot * lp.xz;
    lp *= vec3(1.0, s, 1.0) * (s > 0.01 ? 1.0 : 0.0);
    // 風: 穂先ほど大きくしなる。ときどき強い風が草原を渡る
    float gust = 0.5 + 0.5 * sin(dot(wp, uWind) * 900.0 - uTime * 2.2);
    float bend = aTip * aTip * (0.15 + 0.35 * gust) * s;
    lp.xz += normalize(uWind) * bend + vec2(sin(uTime * 2.5 + wp.x), cos(uTime * 2.1 + wp.y)) * 0.06 * aTip * s;
    vWorld = vec3(wp.x, h - 0.05, wp.y) + lp;
    vTip = aTip;
    vShade = 0.75 + 0.5 * r2;
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  }
`;
const GRASS_FRAGMENT = /* glsl */ `
  ${COMMON}
  ${FOG}
  uniform vec3 uBase, uTipCol;
  varying vec3 vWorld;
  varying float vTip, vShade;
  void main() {
    vec3 col = mix(uBase, uTipCol, vTip) * vShade;
    float sh = sunShadow(vWorld);
    col *= uSunLight * (0.45 + 0.55 * vTip) * sh + uAmbient * (0.7 + 0.3 * vTip);
    gl_FragColor = vec4(applyFog(col, vWorld), 1.0);
  }
`;

// 岩: 写真の岩肌を3方向から貼る。BOULDER のときはカメラのまわりの格子に GPU で並べる
const ROCK_VERTEX = /* glsl */ `
  ${COMMON}
  attribute float aTop;
  varying vec3 vWorld, vNormal;
  varying float vTop;
  varying vec2 vUv;
  #ifdef BOULDER
    uniform sampler2D uMap;
    attribute vec2 aCell;
    uniform float uSpacing, uRadius, uRockAmt, uIndex, uCount;
  #endif
  void main() {
    vTop = aTop;
    vUv = uv;
    #ifdef BOULDER
      ivec2 ci = ivec2(floor(uCam.xz / uSpacing) + aCell);
      float r1 = hashi(ci + ivec2(3, 1)), r2 = hashi(ci + ivec2(7, 11)), r3 = hashi(ci + ivec2(19, 5)), r4 = hashi(ci + ivec2(23, 29));
      vec2 wp = (vec2(ci) + vec2(r1, r2)) * uSpacing;
      float d = length(wp - uCam.xz);
      vec4 m = texture2D(uMap, mapUV(wp));
      vec2 nxz = m.rg * 2.0 - 1.0;
      float slope = 1.0 - sqrt(max(0.0, 1.0 - dot(nxz, nxz)));
      float want = uRockAmt * (0.04 + smoothstep(0.06, 0.3, slope) * 0.5) * (1.0 - m.a);
      float s = r3 < want ? (1.0 - smoothstep(uRadius * 0.7, uRadius, d)) * (0.5 + 3.5 * pow(r4, 3.0)) : 0.0;
      // 岩の種類ごとに別のメッシュなので、自分の番の場所だけに置く
      if (floor(hashi(ci + ivec2(41, 43)) * uCount) != uIndex) s = 0.0;
      float a = r1 * 6.2832;
      mat3 rot = mat3(cos(a), 0.0, -sin(a), 0.0, 1.0, 0.0, sin(a), 0.0, cos(a));
      vec3 lp = rot * (position * vec3(1.0, 0.75 + 0.4 * r2, 1.0 + 0.5 * r4)) * s;
      float h = heightAt(wp) + detailH(wp) * nearK(wp);
      #ifdef MODEL
        vec4 wpos = vec4(vec3(wp.x, h - s * 0.12, wp.y) + lp, 1.0);
      #else
        vec4 wpos = vec4(vec3(wp.x, h - s * 0.3, wp.y) + lp, 1.0);
      #endif
      vNormal = rot * normal;
    #else
      vec4 wpos = modelMatrix * vec4(position, 1.0);
      vNormal = normalize(mat3(modelMatrix) * normal);
    #endif
    vWorld = wpos.xyz;
    gl_Position = projectionMatrix * viewMatrix * wpos;
  }
`;
const ROCK_FRAGMENT = /* glsl */ `
  ${COMMON}
  ${FOG}
  uniform sampler2DArray uAlb;
  uniform vec3 uMean[6];
  uniform float uLayer, uTexOn, uScale;
  uniform vec3 uTint, uTopTint, uGlow;
  varying vec3 vWorld, vNormal;
  varying float vTop;
  varying vec2 vUv;
  #ifdef MODEL
    uniform sampler2D uDiff, uNrmMap;
    uniform vec3 uDiffMean;
    // 接線を持たないモデルでも法線マップを使えるよう、画面上の微分から向きを作る
    vec3 perturb(vec3 N, vec3 p, vec2 uv, vec3 m) {
      vec3 dp1 = dFdx(p), dp2 = dFdy(p);
      vec2 duv1 = dFdx(uv), duv2 = dFdy(uv);
      vec3 dp2perp = cross(dp2, N), dp1perp = cross(N, dp1);
      vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
      vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
      float inv = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-12));
      return normalize(mat3(T * inv, B * inv, N) * m);
    }
  #endif
  vec3 tex(vec2 uv, float layer) {
    vec3 t = texture(uAlb, vec3(uv, layer)).rgb / uMean[int(layer)];
    return mix(vec3(dot(t, vec3(0.3, 0.55, 0.15))), t, 0.3);
  }
  void main() {
    vec3 n = normalize(vNormal);
    #ifdef MODEL
      vec3 t = texture2D(uDiff, vUv).rgb / uDiffMean;
      t = mix(vec3(dot(t, vec3(0.3, 0.55, 0.15))), t, 0.35);
      n = perturb(n, vWorld, vUv, texture2D(uNrmMap, vUv).rgb * 2.0 - 1.0);
    #else
      vec3 bw = pow(abs(n), vec3(4.0));
      bw /= dot(bw, vec3(1.0));
      vec3 w = vWorld / uScale;
      vec3 t = uTexOn > 0.5 ? tex(w.zy, uLayer) * bw.x + tex(w.xz, uLayer) * bw.y + tex(w.xy, uLayer) * bw.z : vec3(1.0);
    #endif
    vec3 col = uTint * t;
    if (vTop > 0.0) col = mix(col, uTopTint * (uTexOn > 0.5 ? tex(vWorld.xz / 7.0, 0.0) : vec3(1.0)), vTop * smoothstep(0.5, 0.8, n.y));
    // 山の影の地図は地面の高さでの影なので、宙に浮いた物には使わない
    float sh = mix(sunShadow(vWorld), 1.0, smoothstep(4.0, 30.0, vWorld.y - heightAt(vWorld.xz)));
    col *= uSunLight * max(dot(n, uSunDir), 0.0) * sh + uAmbient * (0.75 + 0.35 * n.y) + uSunLight * 0.08;
    col += uGlow;
    gl_FragColor = vec4(applyFog(col, vWorld), 1.0);
  }
`;

// 結晶: 内側から光り、ふちが明るく見える
const CRYSTAL_FRAGMENT = /* glsl */ `
  ${COMMON}
  ${FOG}
  uniform vec3 uTint;
  varying vec3 vWorld, vNormal;
  varying float vTop;
  void main() {
    vec3 n = normalize(vNormal);
    vec3 view = normalize(uCam - vWorld);
    float rim = pow(1.0 - abs(dot(n, view)), 2.5);
    float pulse = 0.7 + 0.3 * sin(uTime * 1.2 + vWorld.y * 0.05);
    float core = 0.5 + 0.5 * vnoise(vec2(vWorld.y * 0.08 - uTime * 0.3, vWorld.x * 0.05 + vWorld.z * 0.05));
    vec3 col = uTint * (uSunLight * max(dot(n, uSunDir), 0.0) * 0.5 + uAmbient * 0.7);
    col += uTint * (0.55 * pulse * core + rim * 1.2) + vec3(1.0) * rim * 0.25;
    col += uSunLight * pow(max(dot(reflect(-view, n), uSunDir), 0.0), 60.0) * 1.5;
    gl_FragColor = vec4(applyFog(col, vWorld), 1.0);
  }
`;

// 浮島から落ちる水: 縦に流れる筋と、下へ行くほど霧になって消える
const FALL_VERTEX = /* glsl */ `
  ${COMMON}
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;
const FALL_FRAGMENT = /* glsl */ `
  ${COMMON}
  ${FOG}
  uniform vec3 uTint;
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    float s = vnoise(vec2(vUv.x * 14.0, vUv.y * 6.0 + uTime * 2.2)) * 0.6 + vnoise(vec2(vUv.x * 40.0, vUv.y * 14.0 + uTime * 4.0)) * 0.4;
    float edge = smoothstep(0.0, 0.25, vUv.x) * smoothstep(1.0, 0.75, vUv.x);
    float a = edge * smoothstep(0.0, 0.5, vUv.y) * (0.35 + 0.65 * s) * 0.85;
    vec3 col = mix(uTint, vec3(1.0), 0.6 + 0.4 * s) * (uAmbient + uSunLight * 0.8);
    gl_FragColor = vec4(applyFog(col, vWorld), a);
  }
`;

// 滝つぼの霧: 下からわき上がり、広がりながら消える粒
const MIST_VERTEX = /* glsl */ `
  ${COMMON}
  attribute vec4 aSeed;
  uniform float uSize;
  varying float vAlpha;
  varying vec3 vWorld;
  void main() {
    float life = fract(uTime * 0.12 * (0.6 + aSeed.w) + aSeed.z);
    vec3 p = position + vec3(aSeed.x - 0.5, 0.0, aSeed.y - 0.5) * uSize * (0.6 + life * 1.6) + vec3(0.0, life * uSize * 1.2, 0.0);
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vWorld = wp.xyz;
    vec4 mv = viewMatrix * wp;
    vAlpha = sin(life * 3.1416) * 0.45;
    gl_PointSize = uSize * (1.0 + life) * 260.0 / -mv.z;
    gl_Position = projectionMatrix * mv;
  }
`;
const MIST_FRAGMENT = /* glsl */ `
  ${COMMON}
  ${FOG}
  varying float vAlpha;
  varying vec3 vWorld;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.0, d) * vAlpha;
    gl_FragColor = vec4(applyFog((uAmbient + uSunLight) * 0.95, vWorld), a);
  }
`;

// --- 形 ---

// 部品を頂点色付きで1つにまとめる
function assemble(parts) {
  const count = parts.reduce((s, p) => s + p.geo.attributes.position.count, 0);
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), col = new Float32Array(count * 3);
  let o = 0;
  for (const p of parts) {
    const g = p.geo;
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    for (let i = 0; i < g.attributes.position.count; i++) {
      const y = g.attributes.position.array[i * 3 + 1];
      // 下の方を少し暗く（葉の影）
      const k = p.shadeBottom ? 0.75 + 0.25 * Math.min(1, Math.max(0, (y - p.y0) / p.h)) : 1;
      col.set(p.color.map(v => v * k), (o + i) * 3);
    }
    o += g.attributes.position.count;
    g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return geo;
}

function floraGeometry(kind, leaf, trunk, accent, r) {
  const parts = [];
  // blob: 葉のかたまり。法線を球の外向きにして、やわらかく光を受けるようにする
  const add = (geo, color, { y = 0, sx = 1, sy = 1, sz = 1, x = 0, z = 0, rotZ = 0, rotX = 0, blob = false } = {}) => {
    geo = geo.index ? geo.toNonIndexed() : geo;
    if (blob) {
      const p = geo.attributes.position, n = geo.attributes.normal;
      for (let i = 0; i < p.count; i++) {
        const v = new THREE.Vector3().fromBufferAttribute(p, i);
        const d = 1 + (vnoise(v.x * 1.7 + x * 3, v.y * 1.7 + v.z * 1.3) - 0.5) * 0.35;
        p.setXYZ(i, v.x * d, v.y * d, v.z * d);
        n.setXYZ(i, ...v.normalize().toArray());
      }
    }
    geo.scale(sx, sy, sz);
    if (rotX) geo.rotateX(rotX);
    if (rotZ) geo.rotateZ(rotZ);
    geo.translate(x, y, z);
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    parts.push({ geo, color: color.map(v => v * (0.9 + r() * 0.2)), shadeBottom: blob, y0: bb.min.y, h: bb.max.y - bb.min.y || 1 });
  };
  const ico = (s, d = 1) => new THREE.IcosahedronGeometry(s, d);
  switch (kind) {
    case "broadleaf": {
      add(new THREE.CylinderGeometry(0.22, 0.42, 5, 7), trunk, { y: 2.5 });
      add(new THREE.CylinderGeometry(0.1, 0.18, 2.4, 5), trunk, { y: 4.6, x: 0.6, rotZ: -0.7 });
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + r();
        const d = i === 0 ? 0 : 1.6 + r() * 0.6;
        add(ico(i === 0 ? 2.8 : 2 + r() * 0.6), leaf, { y: 6.4 + (i === 0 ? 0.8 : r() * 1.2 - 0.4), x: Math.cos(a) * d, z: Math.sin(a) * d, sy: 0.8, blob: true });
      }
      break;
    }
    case "conifer":
      add(new THREE.CylinderGeometry(0.18, 0.34, 3, 6), trunk, { y: 1.5 });
      for (let i = 0; i < 4; i++) add(new THREE.ConeGeometry(2.9 - i * 0.6, 3.6 - i * 0.3, 9), leaf.map(v => v * (0.9 + i * 0.05)), { y: 3.4 + i * 2.1 });
      break;
    case "bush":
      add(ico(1.5), leaf, { y: 0.9, sx: 1.3, sy: 0.75, sz: 1.3, blob: true });
      add(ico(1.0), leaf, { y: 1.3, x: 0.9, sy: 0.8, blob: true });
      break;
    case "palm": {
      // 曲がった幹と、垂れ下がる葉
      for (let i = 0; i < 5; i++) add(new THREE.CylinderGeometry(0.2 - i * 0.015, 0.24 - i * 0.015, 2, 6), trunk, { y: 1 + i * 1.9, x: i * i * 0.07, rotZ: -i * 0.04 });
      for (let i = 0; i < 8; i++) {
        const frond = new THREE.PlaneGeometry(0.9, 4.2, 1, 4);
        const p = frond.attributes.position;
        for (let k = 0; k < p.count; k++) {
          const t = (p.getY(k) + 2.1) / 4.2;
          p.setXYZ(k, p.getX(k) * (1 - t * 0.6), p.getY(k) + 2.1, -t * t * 2.2);
        }
        frond.computeVertexNormals();
        frond.rotateX(-Math.PI / 2 + 0.5);
        frond.rotateY((i / 8) * Math.PI * 2);
        add(frond, leaf, { y: 9.6, x: 1.75 });
      }
      break;
    }
    case "mushroom":
      add(new THREE.CylinderGeometry(0.5, 0.75, 6, 9), [0.86, 0.84, 0.78], { y: 3 });
      add(new THREE.SphereGeometry(3.2, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2), accent, { y: 5.8, sy: 0.55 });
      add(new THREE.CylinderGeometry(3.1, 0.6, 0.6, 14), accent.map(v => v * 0.6), { y: 5.6 });
      break;
    case "spire":
      add(new THREE.ConeGeometry(0.9, 10, 6), accent, { y: 5 });
      add(new THREE.ConeGeometry(0.6, 5.5, 5), leaf, { y: 2.7, x: 1.1, rotZ: 0.25 });
      add(new THREE.ConeGeometry(0.5, 4, 5), accent, { y: 2, x: -0.9, rotZ: -0.3 });
      break;
    case "crystal":
      add(new THREE.OctahedronGeometry(1.2, 0), accent, { y: 2.6, sx: 0.55, sy: 2.4, sz: 0.55 });
      add(new THREE.OctahedronGeometry(0.8, 0), accent, { y: 1.4, sx: 0.5, sy: 2, sz: 0.5, x: 0.9, rotZ: 0.5 });
      add(new THREE.OctahedronGeometry(0.7, 0), accent, { y: 1.2, sx: 0.5, sy: 1.8, sz: 0.5, x: -0.7, rotZ: -0.45 });
      break;
    case "cactus":
      add(new THREE.CylinderGeometry(0.5, 0.6, 4.5, 8), leaf, { y: 2.25 });
      add(new THREE.CylinderGeometry(0.32, 0.32, 1.4, 7), leaf, { y: 2.4, x: 0.9, rotZ: Math.PI / 2 });
      add(new THREE.CylinderGeometry(0.3, 0.3, 1.6, 7), leaf, { y: 3.1, x: 1.5 });
      add(new THREE.SphereGeometry(0.5, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), leaf, { y: 4.5 });
      break;
  }
  return assemble(parts);
}

// ゴツゴツした岩のかたまり（下は平ら）
function rockGeometry(seed, detail = 2) {
  let geo = new THREE.IcosahedronGeometry(1, detail);
  geo.deleteAttribute("uv");
  geo.deleteAttribute("normal");
  geo = mergeVertices(geo);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(p, i);
    const d = 1 + (vnoise(v.x * 1.6 + seed, v.y * 1.6 + v.z) - 0.5) * 0.55 + (vnoise(v.x * 4 + v.z * 2, v.y * 4 + seed) - 0.5) * 0.18;
    v.multiplyScalar(d);
    if (v.y < -0.2) v.y = -0.2 + (v.y + 0.2) * 0.3;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

// --- 本体 ---

export function createProps(scene, shared, { textures, mobile, heightAt, mapAt, waterAt }) {
  const texUniforms = {
    uAlb: { value: textures?.albedo ?? null },
    uMean: { value: (textures?.means ?? Array(6).fill([1, 1, 1])).map(c => new THREE.Vector3(...c)) },
    uTexOn: { value: textures ? 1 : 0 },
  };
  const own = {
    uMap: { value: null },
    uSea: { value: 0 },
    uSnowH: { value: 1e5 },
  };
  let planet = null, data = null;
  const dispose = [];     // 惑星ごとに作り直すもの

  // --- 木 ---
  // 種類ごとに使う Poly Haven のモデル（h は高さの範囲 m）。ないもの（異星の植物など）は手続きで作った形
  const floraRadius = mobile ? 600 : 1000;
  let flora = [];
  let lastCenter = null;
  const leafColor = p => hsl(p.flora.hue, 0.45, 0.3);
  const infoReady = loadInfo().catch(err => {
    console.warn("モデルの情報を読み込めませんでした", err);
    return null;
  });

  // 次の惑星で使うモデルを先に読み込む（ワープ中に呼ぶ）
  async function prepare(p) {
    const info = await infoReady;
    if (!info) return null;
    // 素材のあるものだけ（ないものは手続きで作った形になる）
    const names = [...new Set(p.flora.kinds.flatMap(k => MODEL_FLORA[k] ?? []).map(v => v.name))].filter(n => info.trees[n]);
    const rocks = (ROCKS[p.typeKey] ?? []).filter(n => info.rocks[n]);
    const [trees, rockModels] = await Promise.all([Promise.all(names.map(loadTree)), Promise.all(rocks.map(loadRock))]);
    return { trees: Object.fromEntries(names.map((n, i) => [n, trees[i]])), rocks: rockModels };
  }

  function buildFlora(assets) {
    const p = planet;
    const r = rng(p.seed ^ 0x51ed);
    const leaf = leafColor(p);
    const trunk = mix(p.rock, [0.3, 0.2, 0.12], 0.6);
    const accent = hsl(p.flora.hue + 40 * (r() - 0.5), 0.6, 0.55);
    const tiles = Math.ceil(Math.PI * (floraRadius / TILE + 1) ** 2);
    const perTile = Math.round(8 * p.flora.density);
    const max = Math.max(1, tiles * perTile);
    // 写真の木は、星の葉の色に少しだけ寄せる
    const tint = hsl(p.flora.hue, 0.55, 0.5);
    const lum = tint[0] * 0.3 + tint[1] * 0.55 + tint[2] * 0.15;
    for (const kind of [...new Set(p.flora.kinds)]) {
      const models = (MODEL_FLORA[kind] ?? []).filter(v => assets?.trees[v.name]);
      let variants;
      if (models.length) {
        variants = models.map(spec => {
          const mesh = createImpostorMesh(shared, assets.trees[spec.name], max, { tint: tint.map(v => v / lum), tintAmt: p.typeKey === "alien" ? 0.8 : 0.22, wind: spec.wind ?? 1 });
          return { spec, mesh, info: assets.trees[spec.name].info };
        });
      } else {
        const glow = kind === "crystal" || kind === "mushroom";
        const material = new THREE.ShaderMaterial({
          uniforms: { ...shared, uWindAmt: { value: kind === "crystal" || kind === "spire" ? 0 : 1 }, uEmissive: { value: new THREE.Color(...(glow ? [0.25, 0.25, 0.25] : [0, 0, 0])) } },
          vertexShader: FLORA_VERTEX,
          fragmentShader: FLORA_FRAGMENT,
          vertexColors: true,
          side: kind === "palm" ? THREE.DoubleSide : THREE.FrontSide,
        });
        const mesh = new THREE.InstancedMesh(floraGeometry(kind, leaf, trunk, accent, r), material, max);
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3).fill(1), 3);
        mesh.count = 0;
        variants = [{ mesh }];
      }
      for (const v of variants) {
        v.mesh.frustumCulled = false;
        scene.add(v.mesh);
        dispose.push(v.mesh);
      }
      flora.push({ kind, variants, perTile });
    }
  }

  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sv = new THREE.Vector3(), pv = new THREE.Vector3(), cv = new THREE.Color();
  const up = new THREE.Vector3(0, 1, 0);
  function placeFlora(cam) {
    if (!flora.length || !flora[0].perTile) return;
    if (lastCenter && Math.hypot(cam.x - lastCenter.x, cam.z - lastCenter.z) < TILE) return;
    lastCenter = { x: cam.x, z: cam.z };
    for (const f of flora) for (const v of f.variants) v.count = 0;
    const tr = Math.ceil(floraRadius / TILE);
    const ctx = Math.floor(cam.x / TILE), ctz = Math.floor(cam.z / TILE);
    const off = [shared.uSeedOff.value.x, shared.uSeedOff.value.y];
    for (let tz = ctz - tr; tz <= ctz + tr; tz++) {
      for (let tx = ctx - tr; tx <= ctx + tr; tx++) {
        const dx = (tx + 0.5) * TILE - cam.x, dz = (tz + 0.5) * TILE - cam.z;
        if (dx * dx + dz * dz > floraRadius * floraRadius) continue;
        const r = rng((planet.seed * 2654435761) ^ (tx * 73856093) ^ (tz * 19349663));
        for (let k = 0; k < flora[0].perTile; k++) {
          const x = (tx + r()) * TILE, z = (tz + r()) * TILE;
          const pick = r() < 0.7 || flora.length === 1 ? 0 : 1;
          const scale = r(), yaw = r() * Math.PI * 2, shade = 0.8 + r() * 0.35, chance = r(), which = r();
          const h = heightAt(x, z);
          if (h < data.waterLevel + 2 || waterAt(x, z) > h - 0.5 || Math.abs(x) > WORLD * 0.45 || Math.abs(z) > WORLD * 0.45) continue;
          const { ny, flow, lava } = mapAt(x, z);
          if (ny < 0.9 || lava > 0) continue;
          const f = flora[pick];
          if (h > data.snowH && f.kind !== "crystal" && f.kind !== "conifer") continue;
          if (chance > (0.2 + flow * 0.9) * (0.08 + 1.25 * forest(x, z, off))) continue;
          const v = f.variants[Math.floor(which * f.variants.length)];
          if (v.spec) {
            if (v.count >= v.mesh.userData.max) continue;
            const height = v.spec.h[0] + (v.spec.h[1] - v.spec.h[0]) * scale;
            const geo = v.mesh.geometry;
            geo.attributes.aInst.array.set([x, z, height / v.info.height, yaw], v.count * 4);
            geo.attributes.aExtra.array.set([h - 0.15, shade], v.count * 2);
          } else {
            if (v.count >= v.mesh.instanceMatrix.count) continue;
            q.setFromAxisAngle(up, yaw);
            m4.compose(pv.set(x, h - 0.3, z), q, sv.setScalar(0.65 + scale * 0.8));
            v.mesh.setMatrixAt(v.count, m4);
            v.mesh.setColorAt(v.count, cv.setScalar(shade));
          }
          v.count++;
        }
      }
    }
    for (const f of flora) {
      for (const v of f.variants) {
        if (v.spec) {
          const geo = v.mesh.geometry;
          geo.instanceCount = v.count;
          geo.attributes.aInst.needsUpdate = true;
          geo.attributes.aExtra.needsUpdate = true;
        } else {
          v.mesh.count = v.count;
          v.mesh.instanceMatrix.needsUpdate = true;
          if (v.mesh.instanceColor) v.mesh.instanceColor.needsUpdate = true;
        }
      }
    }
  }

  // --- 草（GPU で並べる） ---
  const grassSpacing = mobile ? 1.1 : 0.85, grassRadius = mobile ? 45 : 75;
  const grassUniforms = {
    ...shared, ...own,
    uSpacing: { value: grassSpacing },
    uRadius: { value: grassRadius },
    uAmount: { value: 1 },
    uBase: { value: new THREE.Color() },
    uTipCol: { value: new THREE.Color() },
  };
  const grass = (() => {
    const blade = [], tip = [];
    const r = rng(42);
    for (let b = 0; b < 5; b++) {
      const a = r() * Math.PI * 2, ox = (r() - 0.5) * 0.5, oz = (r() - 0.5) * 0.5, w = 0.06 + r() * 0.04, hgt = 0.45 + r() * 0.5;
      const lean = (r() - 0.5) * 0.3;
      const cx = Math.cos(a), cz = Math.sin(a);
      blade.push(ox - cx * w, 0, oz - cz * w, ox + cx * w, 0, oz + cz * w, ox + lean * cz, hgt, oz - lean * cx);
      tip.push(0, 0, 1);
    }
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(blade, 3));
    geo.setAttribute("aTip", new THREE.Float32BufferAttribute(tip, 1));
    const cells = [];
    const g = Math.ceil(grassRadius / grassSpacing);
    for (let j = -g; j <= g; j++) for (let i = -g; i <= g; i++) if (i * i + j * j <= g * g) cells.push(i, j);
    geo.setAttribute("aCell", new THREE.InstancedBufferAttribute(new Float32Array(cells), 2));
    geo.instanceCount = cells.length / 2;
    const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: grassUniforms, vertexShader: GRASS_VERTEX, fragmentShader: GRASS_FRAGMENT, side: THREE.DoubleSide }));
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  })();

  // --- 岩（GPU で並べる） ---
  const rockSpacing = 14, rockRadius = mobile ? 220 : 380;
  const rockUniforms = (tint, extra = {}) => ({
    ...shared, ...texUniforms,
    uLayer: { value: 1 },
    uScale: { value: 6 },
    uTint: { value: new THREE.Color(...tint) },
    uTopTint: { value: new THREE.Color() },
    uGlow: { value: new THREE.Color(0, 0, 0) },
    ...extra,
  });
  const boulderUniforms = rockUniforms([0.5, 0.5, 0.5], { ...own, uSpacing: { value: rockSpacing }, uRadius: { value: rockRadius }, uRockAmt: { value: 1 } });
  const rockCells = (() => {
    const cells = [];
    const g = Math.ceil(rockRadius / rockSpacing);
    for (let j = -g; j <= g; j++) for (let i = -g; i <= g; i++) if (i * i + j * j <= g * g) cells.push(i, j);
    return new THREE.InstancedBufferAttribute(new Float32Array(cells), 2);
  })();
  function boulderMesh(base, extra = {}, defines = {}) {
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    for (const k of ["position", "normal", "uv"]) if (base.attributes[k]) geo.setAttribute(k, base.attributes[k]);
    if (!geo.attributes.uv) geo.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(base.attributes.position.count * 2), 2));
    geo.setAttribute("aTop", new THREE.Float32BufferAttribute(new Float32Array(base.attributes.position.count), 1));
    geo.setAttribute("aCell", rockCells);
    geo.instanceCount = rockCells.count;
    const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({ uniforms: { ...boulderUniforms, uIndex: { value: 0 }, uCount: { value: 1 }, ...extra }, vertexShader: ROCK_VERTEX, fragmentShader: ROCK_FRAGMENT, defines: { BOULDER: 1, ...defines } }));
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  }
  // モデルを読み込めなかったときの、手続きで作った岩
  const fallbackBoulders = boulderMesh(rockGeometry(3.1));
  let boulders = [fallbackBoulders];
  function buildRocks(assets) {
    const models = assets?.rocks ?? [];
    fallbackBoulders.visible = !models.length;
    boulders = models.length ? [] : [fallbackBoulders];
    models.forEach((m, i) => {
      const mesh = boulderMesh(m.geo, {
        uIndex: { value: i },
        uCount: { value: models.length },
        uDiff: { value: m.diffuse },
        uNrmMap: { value: m.normal },
        uDiffMean: { value: new THREE.Vector3(...m.mean) },
      }, { MODEL: 1 });
      // ジオメトリと写真は使い回すので、惑星を離れるときは材質だけ捨てる
      mesh.userData.keepGeometry = true;
      dispose.push(mesh);
      boulders.push(mesh);
    });
  }

  // --- 名所の置物 ---
  let animated = [];
  const withTop = geo => {
    if (!geo.attributes.aTop) geo.setAttribute("aTop", new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count), 1));
    return geo;
  };
  function addMesh(geo, material) {
    const mesh = new THREE.Mesh(withTop(geo), material);
    scene.add(mesh);
    dispose.push(mesh);
    return mesh;
  }
  const rockMaterial = (tint, extra) => new THREE.ShaderMaterial({ uniforms: rockUniforms(tint, extra), vertexShader: ROCK_VERTEX, fragmentShader: ROCK_FRAGMENT });

  // 景色の中で条件に合う場所を探す（陸の上、端から離れた所）
  function findSpot(r, test, tries = 300) {
    let best = null;
    for (let i = 0; i < tries; i++) {
      const x = (r() - 0.5) * WORLD * 0.7, z = (r() - 0.5) * WORLD * 0.7;
      const h = heightAt(x, z);
      const score = test(x, z, h);
      if (score != null && (!best || score > best.score)) best = { x, z, h, score };
    }
    return best;
  }
  const land = (x, z, h) => h > data.waterLevel + 4 && waterAt(x, z) < h - 0.5 && mapAt(x, z).lava === 0;

  function buildArch(r, sights) {
    const coastal = planet.typeKey === "ocean";
    const R = 35 + r() * 45, tube = R * (0.2 + r() * 0.08);
    const yaw = r() * Math.PI;
    const ax = Math.cos(yaw) * R, az = -Math.sin(yaw) * R;
    const spot = findSpot(r, (x, z, h) => {
      const ok = coastal ? h > data.waterLevel - 5 && h < data.waterLevel + 3 : land(x, z, h);
      if (!ok) return null;
      // 両足と真ん中の高さがそろっているほどよい
      const ha = heightAt(x - ax, z - az), hb = heightAt(x + ax, z + az);
      const spread = Math.max(h, ha, hb) - Math.min(h, ha, hb);
      return spread < R * 0.3 ? -spread + r() * 3 : null;
    }, 600);
    if (!spot) return;
    const geo = new THREE.TorusGeometry(R, tube, 12, 48, Math.PI);
    geo.deleteAttribute("uv");
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(p, i);
      const thick = 1 + 0.7 * (1 - Math.max(0, v.y) / R);
      const c = new THREE.Vector3(v.x, v.y, 0).setLength(R);
      const off = v.clone().sub(c).multiplyScalar(thick * (1 + (vnoise(v.x * 0.08 + 3, v.y * 0.08 + v.z * 0.05) - 0.5) * 0.7));
      p.setXYZ(i, c.x + off.x, c.y + off.y, c.z + off.z);
    }
    geo.computeVertexNormals();
    const ground = Math.min(heightAt(spot.x - ax, spot.z - az), heightAt(spot.x + ax, spot.z + az), spot.h);
    const mesh = addMesh(geo, rockMaterial(planet.typeKey === "desert" ? planet.rock : mix(planet.rock, [0.6, 0.58, 0.55], 0.3), { uLayer: { value: planet.layers[1] }, uScale: { value: planet.layers[1] === 2 ? 30 : 12 } }));
    mesh.position.set(spot.x, ground - tube * 0.35, spot.z);
    mesh.rotation.y = yaw;
    const name = placeName(r);
    sights.push({ kind: K.arch, name: `${name}の岩門`, desc: `風と水が削り残した、高さ ${Math.round(R + tube)} m の岩のアーチ`, x: spot.x, z: spot.z, y: ground + R * 0.6, radius: R * 4.5, alt: R * 0.2 });
  }

  function buildRuins(r, sights) {
    // 見晴らしのよい平らな高台
    const spot = findSpot(r, (x, z, h) => (land(x, z, h) && mapAt(x, z).ny > 0.97 && h < data.snowH ? h + r() * 30 : null), 500);
    if (!spot) return;
    const parts = [];
    const stoneCol = [1, 1, 1];
    const box = (w, h, d, x, y, z, ry = 0, rx = 0, rz = 0) => {
      const g = new THREE.BoxGeometry(w, h, d, 2, 3, 1);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * (1 + (r() - 0.5) * 0.12), p.getY(i), p.getZ(i) * (1 + (r() - 0.5) * 0.12));
      g.rotateX(rx);
      g.rotateZ(rz);
      g.rotateY(ry);
      g.translate(x, y, z);
      g.deleteAttribute("uv");
      g.computeVertexNormals();
      parts.push({ geo: g, color: stoneCol });
    };
    const N = 12, RR = 20 + r() * 8;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      const x = Math.cos(a) * RR, z = Math.sin(a) * RR, hgt = 7 + r() * 4;
      if (r() < 0.2) {
        box(3, hgt, 1.6, x * 1.15, 0.8, z * 1.15, -a, Math.PI / 2 - 0.05, 0);   // 倒れた石
      } else {
        box(3, hgt, 1.6, x, hgt / 2 - 0.8, z, -a + Math.PI / 2, (r() - 0.5) * 0.08, (r() - 0.5) * 0.08);
        if (i % 2 === 0 && r() < 0.7) box(1.8, 1.4, 7.5, x, hgt - 0.1, z, -a, 0, 0);   // まぐさ石
      }
    }
    box(5, 1.6, 3, 0, 0.4, 0, r());
    box(2.2, 16, 2.2, 0, 7.5, 0, r() * 2);   // 中央の大きな石柱
    const geo = mergeAll(parts);
    const mesh = addMesh(geo, rockMaterial(mix(planet.rock, [0.72, 0.7, 0.64], 0.55), { uScale: { value: 5 } }));
    mesh.position.set(spot.x, spot.h, spot.z);
    const name = placeName(r);
    sights.push({ kind: K.ruins, name: `${name}遺跡`, desc: "誰が建てたのかわからない、石の環", x: spot.x, z: spot.z, y: spot.h + 6, radius: 85, alt: 22 });
  }

  function buildIslands(r, sights) {
    const spot = findSpot(r, (x, z, h) => (h > data.waterLevel - 20 ? -Math.abs(h - data.waterLevel - 60) + r() * 40 : null));
    if (!spot) return;
    const group = new THREE.Group();
    group.position.set(spot.x, 0, spot.z);
    scene.add(group);
    dispose.push(group);
    const count = 6 + Math.floor(r() * 5);
    let topY = 0;
    const fallMat = new THREE.ShaderMaterial({
      uniforms: { ...shared, uTint: { value: new THREE.Color(...planet.water.shallow) } },
      vertexShader: FALL_VERTEX, fragmentShader: FALL_FRAGMENT, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    const mat = rockMaterial(mix(planet.rock, planet.ground, 0.3).map(v => Math.min(1, v * 1.35)), { uTopTint: { value: new THREE.Color(...planet.ground) }, uLayer: { value: planet.layers[1] }, uScale: { value: 14 } });
    for (let i = 0; i < count; i++) {
      const size = i === 0 ? 70 + r() * 30 : 18 + r() * 40;
      const a = r() * Math.PI * 2, d = i === 0 ? 0 : 120 + r() * 380;
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      const y = Math.max(heightAt(spot.x + x, spot.z + z), data.waterLevel) + 160 + r() * 260 + (i === 0 ? 120 : 0);
      // 上は平らで草が生え、下は尖った岩
      const geo = new THREE.ConeGeometry(1, 1.8, 14, 6);
      geo.deleteAttribute("uv");
      geo.rotateX(Math.PI);
      const p = geo.attributes.position;
      const top = new Float32Array(p.count);
      for (let k = 0; k < p.count; k++) {
        const v = new THREE.Vector3().fromBufferAttribute(p, k);
        const t = (v.y + 0.9) / 1.8;   // 0 = 先端、1 = 上面
        const n = vnoise(v.x * 2.3 + i * 7, v.z * 2.3 + v.y * 1.7);
        const w = 1 + (n - 0.5) * 0.6 * (1 - t * 0.5);
        v.x *= w;
        v.z *= w;
        if (t > 0.99) v.y += (vnoise(v.x * 3 + i, v.z * 3) - 0.5) * 0.15;
        top[k] = t > 0.95 ? 1 : 0;
        p.setXYZ(k, v.x, v.y, v.z);
      }
      geo.setAttribute("aTop", new THREE.BufferAttribute(top, 1));
      geo.scale(size, size * (0.7 + r() * 0.5), size);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.rotation.y = r() * 6;
      group.add(mesh);
      animated.push({ obj: mesh, base: y, amp: 2 + r() * 4, speed: 0.15 + r() * 0.2, phase: r() * 6 });
      if (i === 0) topY = y;
      // 大きな島からは水が流れ落ちる
      if (size > 40 && r() < 0.8) {
        const len = y - Math.max(heightAt(spot.x + x, spot.z + z), data.waterLevel) + 20;
        const fall = new THREE.Mesh(new THREE.PlaneGeometry(size * 0.12, len, 1, 8), fallMat);
        fall.geometry.translate(0, -len / 2, 0);
        const fa = r() * Math.PI * 2;
        fall.position.set(x + Math.cos(fa) * size * 0.8, y + size * 0.1, z + Math.sin(fa) * size * 0.8);
        fall.rotation.y = -fa + Math.PI / 2;
        fall.renderOrder = 4;
        group.add(fall);
      }
    }
    const name = placeName(r);
    sights.push({ kind: K.islands, name: `${name}浮島群`, desc: "宙に浮かんだまま、ゆっくり上下する岩の島", x: spot.x, z: spot.z, y: topY, radius: 650, alt: 30 });
  }

  function buildCrystals(r, sights) {
    const spot = findSpot(r, (x, z, h) => (land(x, z, h) && mapAt(x, z).ny > 0.92 ? r() : null));
    if (!spot) return;
    const parts = [];
    const count = 6 + Math.floor(r() * 6);
    let tallest = 0;
    for (let i = 0; i < count; i++) {
      const hgt = (i === 0 ? 70 : 18) + r() * 50, rad = hgt * (0.09 + r() * 0.05);
      const g = new THREE.CylinderGeometry(rad, rad * 1.1, hgt, 6, 1);
      const tip = new THREE.ConeGeometry(rad, rad * 2.2, 6);
      tip.translate(0, hgt / 2 + rad * 1.1, 0);
      for (const geo of [g, tip]) {
        geo.deleteAttribute("uv");
        geo.translate(0, hgt / 2, 0);
        geo.rotateX((r() - 0.5) * (i === 0 ? 0.2 : 0.9));
        geo.rotateZ((r() - 0.5) * (i === 0 ? 0.2 : 0.9));
        const a = r() * Math.PI * 2, d = i === 0 ? 0 : 8 + r() * 30;
        geo.translate(Math.cos(a) * d, 0, Math.sin(a) * d);
        parts.push({ geo: geo.toNonIndexed(), color: [1, 1, 1] });
      }
      tallest = Math.max(tallest, hgt);
    }
    const geo = mergeAll(parts);
    geo.computeVertexNormals();
    const tint = planet.typeKey === "ice" ? hsl(185 + r() * 40, 0.7, 0.68) : hsl(planet.flora.hue + 180 * (r() < 0.5 ? 0 : 1), 0.75, 0.62);
    const mesh = addMesh(geo, new THREE.ShaderMaterial({ uniforms: { ...shared, uTint: { value: new THREE.Color(...tint) } }, vertexShader: ROCK_VERTEX, fragmentShader: CRYSTAL_FRAGMENT }));
    mesh.position.set(spot.x, spot.h - 3, spot.z);
    const name = placeName(r);
    sights.push({ kind: K.crystals, name: `${name}の結晶林`, desc: `地面から伸びる、高さ ${Math.round(tallest)} m の光る結晶`, x: spot.x, z: spot.z, y: spot.h + tallest * 0.45, radius: 230, alt: 15 });
  }

  // 滝つぼの霧
  function buildMist(x, y, z, size) {
    const n = 60;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
    const seeds = new Float32Array(n * 4);
    for (let i = 0; i < n * 4; i++) seeds[i] = Math.random();
    geo.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 4));
    const pts = new THREE.Points(geo, new THREE.ShaderMaterial({ uniforms: { ...shared, uSize: { value: size } }, vertexShader: MIST_VERTEX, fragmentShader: MIST_FRAGMENT, transparent: true, depthWrite: false }));
    pts.position.set(x, y, z);
    pts.frustumCulled = false;
    pts.renderOrder = 5;
    scene.add(pts);
    dispose.push(pts);
  }

  // --- 名所の一覧 ---
  function buildSights() {
    const p = planet, sea = data.waterLevel;
    const r = rng(p.seed ^ 0x7a11);
    const sights = [];
    const f = data.features;
    const counts = {};
    for (let i = 0; i < f.length; i += 8) {
      const [kind, x, z, rad, h, dx, dz, extra] = f.subarray(i, i + 8);
      if (Math.abs(x) > WORLD * 0.42 || Math.abs(z) > WORLD * 0.42) continue;
      counts[kind] = (counts[kind] ?? 0) + 1;
      const name = placeName(r);
      const ground = heightAt(x, z);
      const elev = v => Math.round(v - sea).toLocaleString("ja-JP");
      switch (kind) {
        case K.peak:
          if (counts[kind] > 2) break;
          sights.push({ kind, name: `${name}${counts[kind] === 1 ? "岳" : "山"}`, desc: `${counts[kind] === 1 ? "この星でいちばん高い山 ・ " : ""}標高 ${elev(h)} m`, x, z, y: h, radius: 1100, alt: 140 });
          break;
        case K.volcano:
          sights.push({ kind, name: `${name}火山`, desc: `${extra > 0 ? "火口に溶岩がたぎる活火山" : "火口をもつ大きな火山"} ・ 標高 ${elev(h)} m`, x, z, y: h - 40, radius: Math.max(rad * 1.1, 700), alt: 260 });
          break;
        case K.crater:
          sights.push({ kind, name: `${name}クレーター`, desc: `隕石が残した直径 ${(rad * 2 / 1000).toFixed(1)} km のくぼみ`, x, z, y: ground, radius: Math.max(rad * 1.5, 350), alt: rad * 0.45 + 60 });
          break;
        case K.lake:
          sights.push({ kind, name: `${name}湖`, desc: `山あいの湖 ・ 広さ ${(extra / 1e6).toFixed(1)} km²`, x, z, y: h, radius: rad + 450, alt: 140 });
          break;
        case K.fall: {
          const tx = x + dx * 40, tz = z + dz * 40;
          sights.push({ kind, name: `${name}の滝`, desc: `落差 ${Math.round(extra)} m の滝`, x: tx, z: tz, y: h - extra * 0.5, radius: 240, alt: extra * 0.4 + 30 });
          buildMist(x + dx * 55, h - extra, z + dz * 55, 14 + extra * 0.15);
          break;
        }
        case K.canyon:
          sights.push({ kind, name: `${name}大峡谷`, desc: "台地を深く刻んだ、切り立った谷", x, z, y: ground, radius: 500, alt: 220 });
          break;
        case K.pillar:
          sights.push({ kind, name: `${name}の石柱群`, desc: `高さ ${Math.round(h)} m の岩の塔が並ぶ`, x, z, y: ground - h * 0.35, radius: 380, alt: 30 });
          break;
        case K.mesa:
          sights.push({ kind, name: `${name}台地`, desc: "まわりから切り離された、平らな高台", x, z, y: ground, radius: 950, alt: 120 });
          break;
      }
    }
    if (p.sights.arch) buildArch(r, sights);
    if (p.sights.ruins) buildRuins(r, sights);
    if (p.sights.islands) buildIslands(r, sights);
    if (p.sights.crystals) buildCrystals(r, sights);
    return sights;
  }

  function setPlanet(p, d, assets) {
    planet = p;
    data = d;
    for (const obj of dispose) {
      scene.remove(obj);
      obj.traverse?.(o => {
        if (!o.userData.keepGeometry) o.geometry?.dispose();
        o.material?.dispose();
      });
    }
    dispose.length = 0;
    flora = [];
    animated = [];
    lastCenter = null;
    buildFlora(assets);
    buildRocks(assets);

    const grassAmt = p.grass.density;
    grass.visible = grassAmt > 0;
    grassUniforms.uAmount.value = grassAmt;
    const gc = hsl(p.grass.hue, 0.5, 0.26);
    grassUniforms.uBase.value.setRGB(...mix(gc, p.ground, 0.4).map(v => v * 0.7));
    grassUniforms.uTipCol.value.setRGB(...mix(hsl(p.grass.hue + 10, 0.45, 0.5), p.ground2, 0.25));
    own.uSea.value = p.waterFraction > 0 ? d.waterLevel : -1e5;
    own.uSnowH.value = d.snowH;
    boulderUniforms.uTint.value.setRGB(...p.rock);
    boulderUniforms.uRockAmt.value = { barren: 2.2, volcanic: 1.8, desert: 1.4, ice: 1.2 }[p.typeKey] ?? 1;
    return buildSights();
  }

  // 地形の模様のテクスチャ（法線・溶岩）は world.js が作るので、それを受け取る
  function setMap(tex) {
    own.uMap.value = tex;
    boulderUniforms.uMap.value = tex;
  }

  function update(camera, time) {
    const cam = camera.position;
    placeFlora(cam);
    const agl = cam.y - heightAt(cam.x, cam.z);
    grass.visible = planet?.grass.density > 0 && agl < 160;
    for (const b of boulders) b.visible = agl < 900;
    for (const a of animated) a.obj.position.y = a.base + Math.sin(time * a.speed + a.phase) * a.amp;
  }

  return { prepare, setPlanet, setMap, update, leafColor };
}

function mergeAll(parts) {
  const geos = parts.map(p => (p.geo.index ? p.geo.toNonIndexed() : p.geo));
  const count = geos.reduce((s, g) => s + g.attributes.position.count, 0);
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3);
  let o = 0;
  for (const g of geos) {
    if (!g.attributes.normal) g.computeVertexNormals();
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    o += g.attributes.position.count;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  return geo;
}
