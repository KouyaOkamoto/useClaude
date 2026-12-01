// 惑星の景色を three.js で描く: 地面・水（海・湖・川）・空・雲・山の影。植物や名所は props.js。
// 地面と水はカメラのまわりに「近いほど細かい」格子を何重にも置き、高さはシェーダーで地形のテクスチャから読む。

import * as THREE from "three";
import { mix } from "./planet.js";
import { COMMON, FOG, detailH } from "./shaders.js";
import { createProps } from "./props.js";

export const WORLD = 12000;     // 地形の一辺 (m)

const GRID = 64;                // 1段の格子のマス数
const LEVELS = 8;
const BASE_CELL = 2;            // 一番細かい段のマスの大きさ (m)

// 格子の頂点の位置（地面と水で共通）。外側に近い頂点は一段粗い格子の位置へ寄せて、段の境目をつなぐ
const CLIPMAP_VERTEX = /* glsl */ `
  attribute vec2 grid;
  uniform float uCell;
  uniform float uLevelHalf;
  uniform float uMorph;
  uniform vec2 uCenter;
  vec2 clipmapXZ() {
    vec2 p = uCenter + grid * uCell;
    float d = max(abs(p.x - uCam.x), abs(p.y - uCam.z)) / uLevelHalf;
    return p - mod(grid, 2.0) * uCell * uMorph * smoothstep(0.62, 0.85, d);
  }
`;

const TERRAIN_FRAGMENT = /* glsl */ `
  ${COMMON}
  ${FOG}
  uniform sampler2D uMap;
  uniform sampler2DArray uAlb;
  uniform sampler2DArray uNrm;
  uniform vec3 uMean[6];
  uniform vec3 uGround, uGround2, uRock, uSand, uSnow, uForestCol;
  uniform float uSea, uSnowH, uChroma, uForestAmt, uTexOn;
  uniform vec3 uLayers;   // 平地・崖・平地2 のテクスチャ番号
  varying vec3 vWorld;

  vec3 detailCol(float layer, vec2 uv) {
    vec3 t = texture(uAlb, vec3(uv, layer)).rgb / uMean[int(layer)];
    float l = dot(t, vec3(0.3, 0.55, 0.15));
    return mix(vec3(l), t, uChroma);
  }
  // 同じ模様の繰り返しが目立たないよう、大きさと向きの違う2枚を重ねる
  vec3 planar(float layer, vec2 p) {
    vec3 a = detailCol(layer, p / 7.0);
    vec3 b = detailCol(layer, mat2(0.8, 0.6, -0.6, 0.8) * p / 29.0);
    return mix(a, b, 0.4);
  }
  // 崖は横・縦の3方向から貼る（地層は水平な縞になる）
  vec3 triplanar(float layer, vec3 w, vec3 n, float s) {
    vec3 bw = pow(abs(n), vec3(4.0));
    bw /= dot(bw, vec3(1.0));
    return detailCol(layer, w.zy / s) * bw.x + detailCol(layer, w.xz / s) * bw.y + detailCol(layer, w.xy / s) * bw.z;
  }

  void main() {
    vec2 p = vWorld.xz;
    vec4 m = texture2D(uMap, mapUV(p));
    vec2 nxz = m.rg * 2.0 - 1.0;
    vec3 n = normalize(vec3(nxz.x, sqrt(max(0.0, 1.0 - dot(nxz, nxz))), nxz.y));
    float flow = m.b;
    float slope = 1.0 - n.y;
    float dist = length(vWorld - uCam);
    float n1 = vnoise((p + uSeedOff) * 0.004), n2 = vnoise(p * 0.03), n3 = vnoise(p * 0.3);

    float rock = smoothstep(0.2, 0.34, slope + (n2 - 0.5) * 0.12);
    float beach = 1.0 - smoothstep(uSea + 1.0, uSea + 5.0 + n2 * 6.0, vWorld.y);
    float snow = smoothstep(uSnowH - 30.0, uSnowH + 15.0, vWorld.y + (n1 - 0.5) * 90.0) * (1.0 - smoothstep(0.32, 0.55, slope));
    float flat2 = smoothstep(0.4, 0.6, vnoise(p / 260.0 + 4.0) + (flow - 0.3) * 0.5);

    // 写真のテクスチャ（近くだけ。遠くは色だけで描く）
    float k = uTexOn * (1.0 - smoothstep(900.0, 2600.0, dist));
    vec3 tFlat = vec3(1.0), tCliff = vec3(1.0), tSand = vec3(1.0), tSnow = vec3(1.0);
    if (k > 0.0) {
      tFlat = planar(uLayers.x, p);
      if (uLayers.z != uLayers.x && flat2 > 0.01) tFlat = mix(tFlat, planar(uLayers.z, p), flat2);
      if (rock > 0.01) tCliff = triplanar(uLayers.y, vWorld, n, uLayers.y == 2.0 ? 46.0 : 16.0);
      if (beach > 0.01) tSand = planar(3.0, p);
      if (snow > 0.01) tSnow = planar(4.0, p);
      tFlat = mix(vec3(1.0), tFlat, k);
      tCliff = mix(vec3(1.0), tCliff, k);
      tSand = mix(vec3(1.0), tSand, k);
      tSnow = mix(vec3(1.0), tSnow, k);
      // 凹凸（法線マップ）で光の当たり方に細かい変化をつける
      vec2 dn = texture(uNrm, vec3(p / 7.0, uLayers.x)).xy * 2.0 - 1.0;
      n = normalize(n + vec3(dn.x, 0.0, -dn.y) * 0.45 * k * (1.0 - rock));
    }

    vec3 col = mix(uGround, uGround2, smoothstep(0.3, 0.7, n1)) * tFlat;
    col = mix(col, col * 0.74, smoothstep(0.15, 0.7, flow));            // 水の集まる谷は濃く
    col = mix(col, uRock * (0.85 + 0.3 * n2) * tCliff, rock);
    col = mix(col, uSand * tSand, beach * (1.0 - rock * 0.6));
    col = mix(col, uSnow * tSnow, snow);
    col *= 0.9 + 0.2 * n3;

    // 遠くの森: 1本ずつの木は近くにしか置かないので、遠くは木々の色で塗る
    float fz = forest(p) * uForestAmt * (1.0 - rock) * (1.0 - beach) * (1.0 - snow) * smoothstep(0.9, 0.95, n.y)
      * smoothstep(250.0, 750.0, dist);
    col = mix(col, uForestCol * (0.7 + 0.6 * vnoise(p * 0.08)), fz * 0.85);

    float sh = sunShadow(vWorld);
    float diff = max(dot(n, uSunDir), 0.0);
    float ao = 0.8 + 0.2 * smoothstep(0.5, 1.0, n.y) - flow * 0.15;
    vec3 lit = col * (uSunLight * diff * sh + uAmbient * (0.55 + 0.45 * n.y) * ao);

    // 溶岩: ゆっくりうねる明るい部分と、冷えて固まりかけた黒い膜
    float lava = m.a;
    if (lava > 0.0) {
      float pulse = vnoise(p * 0.05 + uTime * 0.25) * 0.6 + vnoise(p * 0.21 - uTime * 0.4) * 0.4;
      float crust = smoothstep(0.55, 0.72, vnoise(p * 0.11 + uTime * 0.03));
      vec3 hot = mix(vec3(0.75, 0.08, 0.0), vec3(1.0, 0.62, 0.15), pulse) * (1.7 - crust * 1.3);
      lit = mix(lit, hot, smoothstep(0.0, 0.35, lava));
    }
    gl_FragColor = vec4(applyFog(lit, vWorld), 1.0);
  }
`;

const WATER_FRAGMENT = /* glsl */ `
  ${COMMON}
  ${FOG}
  uniform sampler2D uWaterNormal;
  uniform float uFrozen;
  uniform vec3 uShallow, uDeep, uZenith, uHorizon;
  varying vec3 vWorld;
  void main() {
    vec2 p = vWorld.xz;
    float depth = vWorld.y - heightAt(p);
    if (depth < 0.03) discard;
    float cell = uWorld / (uN - 1.0);
    // 水面の傾き: 川は下流へ流れ、急な所は白く泡立つ（早瀬・滝）
    // 岸（隣が乾いた地面）では水面が地面の下へ落ち込むので、両隣とも水のある向きだけで傾きを測る
    vec2 ex = vec2(cell, 0.0), ez = vec2(0.0, cell);
    float wa = waterAt(p + ex), wb = waterAt(p - ex), wc = waterAt(p + ez), wd = waterAt(p - ez);
    float okx = step(heightAt(p + ex) + 0.1, wa) * step(heightAt(p - ex) + 0.1, wb);
    float okz = step(heightAt(p + ez) + 0.1, wc) * step(heightAt(p - ez) + 0.1, wd);
    vec2 g = vec2((wa - wb) * okx, (wc - wd) * okz) / (2.0 * cell);
    float steep = length(g);
    vec2 fdir = steep > 1e-4 ? -g / steep : vec2(1.0, 0.0);
    float run = smoothstep(0.002, 0.03, steep);
    float t = uTime;
    float dist = length(uCam - vWorld);

    vec2 uv1 = p / 41.0 + vec2(t * 0.011, t * 0.007) - fdir * t * 0.3 * run;
    vec2 uv2 = p / 13.0 + vec2(-t * 0.019, t * 0.013) - fdir * t * 0.9 * run;
    vec3 wn = texture2D(uWaterNormal, uv1).rgb * 2.0 - 1.0 + texture2D(uWaterNormal, uv2).rgb * 2.0 - 1.0;
    float k = (1.0 - uFrozen * 0.85) / (1.0 + dist / 500.0);
    vec3 n = normalize(vec3(wn.x * k * 0.5 - g.x, 1.0, wn.y * k * 0.5 - g.y));
    vec3 view = normalize(uCam - vWorld);
    float fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, view), 0.0), 5.0);
    vec3 r = reflect(-view, n);
    vec3 sky = mix(uHorizon, uZenith, pow(clamp(r.y, 0.0, 1.0), 0.5));
    float sh = sunShadow(vWorld);
    vec3 base = mix(uShallow, uDeep, smoothstep(0.0, 30.0, depth)) * (uAmbient + uSunLight * max(uSunDir.y, 0.0) * (0.4 + 0.6 * sh));
    vec3 col = mix(base, sky, fres * mix(0.9, 0.3, uFrozen));
    col += uSunLight * pow(max(dot(r, uSunDir), 0.0), 250.0) * 2.5 * (1.0 - uFrozen) * sh;

    float foam = (1.0 - smoothstep(0.0, 1.2, depth)) * smoothstep(0.5, 0.65, vnoise(p * 0.5 + t * 0.4)) * 0.7;
    vec2 along = vec2(dot(p, fdir), dot(p, vec2(-fdir.y, fdir.x)));
    float streak = vnoise(vec2(along.x * 0.07 - t * (2.0 + steep * 12.0), along.y * 0.7));
    foam = max(foam, smoothstep(0.03, 0.2, steep) * (0.5 + 0.5 * streak));
    foam *= 1.0 - uFrozen;
    col = mix(col, (uAmbient + uSunLight * sh) * 0.95, clamp(foam, 0.0, 1.0) * 0.85);

    float alpha = mix(0.35, 0.95, smoothstep(0.0, 7.0, depth));
    if (uFrozen > 0.5) {
      // 氷: ひび割れの線と、ところどころ青く透ける面
      float crack = 1.0 - smoothstep(0.0, 0.02, abs(vnoise(p * 0.02) - 0.5)) * (1.0 - smoothstep(300.0, 900.0, dist));
      col = mix(col, uDeep * (uAmbient + uSunLight * 0.5), 0.25 * vnoise(p * 0.004));
      col *= 1.0 - crack * 0.3;
      alpha = 1.0;
    }
    gl_FragColor = vec4(applyFog(col, vWorld), max(alpha, clamp(foam, 0.0, 1.0)));
  }
`;

export function createWorld(scene, renderer, { textures, mobile }) {
  // 惑星ごとに入れ替える値（すべてのシェーダーで同じオブジェクトを共有する）
  const shared = {
    uHeight: { value: null },
    uWaterH: { value: null },
    uShadow: { value: null },
    uN: { value: 2 },
    uWorld: { value: WORLD },
    uTime: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    uSeedOff: { value: new THREE.Vector2() },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color() },
    uSunLight: { value: new THREE.Color() },
    uAmbient: { value: new THREE.Color() },
    uCloudCover: { value: 0 },
    uCloudH: { value: 1800 },
    uWind: { value: new THREE.Vector2(0.004, 0.002) },
    uFogColor: { value: new THREE.Color() },
    uFogDensity: { value: 0.0002 },
    uMist: { value: 0 },
    uFogBase: { value: 0 },
  };

  // --- 地面 ---
  const terrainUniforms = {
    ...shared,
    uMap: { value: null },
    uAlb: { value: textures?.albedo ?? null },
    uNrm: { value: textures?.normal ?? null },
    uMean: { value: (textures?.means ?? Array(6).fill([1, 1, 1])).map(c => new THREE.Vector3(...c)) },
    uTexOn: { value: textures ? 1 : 0 },
    uGround: { value: new THREE.Color() },
    uGround2: { value: new THREE.Color() },
    uRock: { value: new THREE.Color() },
    uSand: { value: new THREE.Color() },
    uSnow: { value: new THREE.Color() },
    uForestCol: { value: new THREE.Color() },
    uForestAmt: { value: 0 },
    uSea: { value: 0 },
    uSnowH: { value: 1e5 },
    uChroma: { value: 0.5 },
    uLayers: { value: new THREE.Vector3(0, 1, 0) },
  };
  const terrainVertex = /* glsl */ `
    ${COMMON}
    ${CLIPMAP_VERTEX}
    varying vec3 vWorld;
    void main() {
      vec2 p = clipmapXZ();
      float h = heightAt(p) + detailH(p) * nearK(p);
      vWorld = vec3(p.x, h, p.y);
      gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
    }
  `;
  const waterVertex = /* glsl */ `
    ${COMMON}
    ${CLIPMAP_VERTEX}
    varying vec3 vWorld;
    void main() {
      vec2 p = clipmapXZ();
      vWorld = vec3(p.x, waterAt(p), p.y);
      gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
    }
  `;

  // 段ごとの格子。2段目からは真ん中に穴を開ける（内側は一段細かい格子が受け持つ）
  function gridGeometry(hole) {
    const half = GRID / 2;
    const verts = [];
    for (let j = -half; j <= half; j++) for (let i = -half; i <= half; i++) verts.push(i, j);
    const index = [];
    const at = (i, j) => (j + half) * (GRID + 1) + (i + half);
    const inner = GRID / 4 - 1;
    for (let j = -half; j < half; j++) {
      for (let i = -half; i < half; i++) {
        if (hole && i >= -inner && i + 1 <= inner && j >= -inner && j + 1 <= inner) continue;
        index.push(at(i, j), at(i, j + 1), at(i + 1, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1));
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("grid", new THREE.Float32BufferAttribute(verts, 2));
    // three.js が位置を要求するので、形だけの position を入れておく（実際の位置はシェーダーで決める）
    geo.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(verts.length * 1.5), 3));
    geo.setIndex(index);
    return geo;
  }
  const fullGrid = gridGeometry(false), ringGrid = gridGeometry(true);

  // 水: 海・湖・川をひとつの水面で描く（水面の高さもテクスチャから読む）
  const waterUniforms = {
    ...shared,
    uWaterNormal: { value: makeWaterNormals() },
    uShallow: { value: new THREE.Color() },
    uDeep: { value: new THREE.Color() },
    uZenith: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uFrozen: { value: 0 },
  };

  const levels = [];
  for (let l = 0; l < LEVELS; l++) {
    const cell = BASE_CELL * 2 ** l;
    const own = {
      uCell: { value: cell },
      uLevelHalf: { value: (GRID / 2) * cell },
      uMorph: { value: l < LEVELS - 1 ? 1 : 0 },
      uCenter: { value: new THREE.Vector2() },
    };
    const geo = l === 0 ? fullGrid : ringGrid;
    const ground = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: { ...terrainUniforms, ...own },
      vertexShader: terrainVertex,
      fragmentShader: TERRAIN_FRAGMENT,
    }));
    const water = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: { ...waterUniforms, ...own },
      vertexShader: waterVertex,
      fragmentShader: WATER_FRAGMENT,
      transparent: true,
      depthWrite: false,
    }));
    for (const m of [ground, water]) {
      m.frustumCulled = false;
      scene.add(m);
    }
    water.renderOrder = 2;
    levels.push({ cell, own, water });
  }

  // --- 空 ---
  const skyUniforms = {
    ...shared,
    uZenith: waterUniforms.uZenith,
    uHorizon: waterUniforms.uHorizon,
    uSunSize: { value: 0.03 },
    uNight: { value: 0 },
    uMoonDir: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] },
    uMoonColor: { value: [new THREE.Color(), new THREE.Color(), new THREE.Color()] },
    uMoonSize: { value: [0, 0, 0] },
    uMoonCount: { value: 0 },
    uRingOn: { value: 0 },
    uRingNormal: { value: new THREE.Vector3(0, 0, 1) },
    uRingColor: { value: new THREE.Color() },
    uRingRadii: { value: new THREE.Vector2(1.5, 2.5) },
  };
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(40000, 32, 16),
    new THREE.ShaderMaterial({
      uniforms: skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
          gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        ${COMMON}
        uniform vec3 uZenith, uHorizon;
        uniform float uSunSize, uNight;
        uniform vec3 uMoonDir[3];
        uniform vec3 uMoonColor[3];
        uniform float uMoonSize[3];
        uniform int uMoonCount;
        uniform float uRingOn;
        uniform vec3 uRingNormal, uRingColor;
        uniform vec2 uRingRadii;
        varying vec3 vWorld;
        float shash(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        void main() {
          vec3 dir = normalize(vWorld - uCam);
          vec3 col = mix(uHorizon, uZenith, pow(clamp(dir.y, 0.0, 1.0), 0.45));
          if (dir.y < 0.0) col = uHorizon * mix(1.0, 0.8, clamp(-dir.y * 4.0, 0.0, 1.0));
          float sd = max(dot(dir, uSunDir), 0.0);
          col += uSunColor * (pow(sd, 6.0) * 0.18 + pow(sd, 64.0) * 0.35 + pow(sd, 900.0) * 0.6);

          // 星（夜と、大気の薄い惑星）。天の川のような濃い帯もある
          vec3 c = floor(dir * 300.0);
          float band = exp(-pow(dot(dir, normalize(vec3(0.3, 0.5, 0.8))) * 3.0, 2.0));
          float star = step(0.9972 - band * 0.004, shash(c.xy + c.z * 17.31)) * (0.4 + 0.6 * shash(c.yz + 3.7));
          star *= 0.75 + 0.25 * sin(uTime * 3.0 + shash(c.zx) * 40.0);
          col += (star + band * 0.025 * vnoise(dir.xz * 40.0)) * uNight * smoothstep(-0.02, 0.15, dir.y);

          // 環: 足もとの惑星の中心を通る板と、視線が交わる所に帯を描く
          if (uRingOn > 0.5 && dir.y > -0.02) {
            vec3 center = vec3(0.0, -1.0, 0.0);
            float denom = dot(dir, uRingNormal);
            float t = dot(center, uRingNormal) / denom;
            if (t > 0.0) {
              float rr = length(dir * t - center);
              if (rr > uRingRadii.x && rr < uRingRadii.y) {
                float bnd = 0.55 + 0.45 * sin(rr * 41.0) * sin(rr * 13.0 + 1.0);
                float edge = smoothstep(uRingRadii.x, uRingRadii.x + 0.06, rr) * smoothstep(uRingRadii.y, uRingRadii.y - 0.12, rr);
                float lit = 0.35 + 0.65 * max(uSunDir.y + 0.2, 0.0);
                col = mix(col, uRingColor * lit, bnd * edge * 0.65);
              }
            }
          }

          // 衛星: 太陽の向きから満ち欠けを付け、表面に海のような模様
          for (int i = 0; i < 3; i++) {
            if (i >= uMoonCount) break;
            float md = dot(dir, uMoonDir[i]);
            float r = sin(uMoonSize[i]);
            vec3 local = (dir - uMoonDir[i] * md) / r;
            float l2 = dot(local, local);
            if (md > 0.0 && l2 < 1.0) {
              vec3 normal = local + uMoonDir[i] * sqrt(1.0 - l2);
              float lit = smoothstep(-0.05, 0.25, dot(normal, uSunDir));
              float mare = 0.8 + 0.2 * vnoise(local.xy * 4.0 + float(i) * 7.0);
              vec3 moon = uMoonColor[i] * mare * (0.06 + 0.94 * lit);
              col = mix(col, moon, mix(1.0, 0.75, 1.0 - uNight) * smoothstep(1.0, 0.92, l2));
            }
          }

          // 太陽
          float disc = smoothstep(cos(uSunSize), cos(uSunSize * 0.8), dot(dir, uSunDir));
          col = mix(col, uSunColor * 1.5 + 0.2, disc);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    }),
  );
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  scene.add(sky);

  // --- 雲: 高い所にある1枚の層。太陽の側が明るく、裏側が暗い ---
  const cloudUniforms = { ...shared, uCloudLit: { value: new THREE.Color() }, uCloudDark: { value: new THREE.Color() } };
  const clouds = new THREE.Mesh(
    new THREE.PlaneGeometry(70000, 70000).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      uniforms: cloudUniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
          gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        ${COMMON}
        ${FOG}
        uniform vec3 uCloudLit, uCloudDark;
        varying vec3 vWorld;
        void main() {
          float d = cloudDensity(vWorld.xz);
          if (d < 0.01) discard;
          float toward = cloudDensity(vWorld.xz + normalize(uSunDir.xz + 1e-4) * 260.0);
          float lit = clamp(0.65 + (d - toward) * 1.6, 0.0, 1.0);
          float below = step(uCam.y, vWorld.y);
          vec3 col = mix(uCloudDark, uCloudLit, mix(lit, lit * 0.55 + 0.15, below * d));
          float dist = length(vWorld - uCam);
          float a = smoothstep(0.0, 0.55, d) * 0.92 * (1.0 - smoothstep(18000.0, 32000.0, dist));
          gl_FragColor = vec4(applyFog(col, vWorld), a);
        }
      `,
    }),
  );
  clouds.frustumCulled = false;
  clouds.renderOrder = 3;
  scene.add(clouds);

  // --- 山の影: 地形の各点から太陽の方へ歩いて、山にさえぎられるかを調べる（太陽が動いた時だけ計算） ---
  const shadowScene = new THREE.Scene();
  const shadowCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const shadowUniforms = { ...shared, uRT: { value: 1 } };
  shadowScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: shadowUniforms,
    depthTest: false,
    depthWrite: false,
    vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: /* glsl */ `
      ${COMMON}
      uniform float uRT;
      void main() {
        vec2 t = gl_FragCoord.xy / uRT * uN - 0.5;
        vec2 p = (t / (uN - 1.0) - 0.5) * uWorld;
        float vis = smoothstep(-0.06, 0.04, uSunDir.y);
        if (vis > 0.0) {
          float h0 = heightAt(p) + 1.5;
          vec2 dir = normalize(uSunDir.xz + 1e-5);
          float rise = uSunDir.y / max(length(uSunDir.xz), 1e-3);
          float step = uWorld / (uN - 1.0);
          float s = step;
          for (int i = 0; i < 48; i++) {
            float above = h0 + s * rise - heightAt(p + dir * s);
            vis = min(vis, clamp(above / (s * 0.04 + 1.5), 0.0, 1.0));
            if (vis <= 0.0) break;
            s *= 1.13;
          }
        }
        gl_FragColor = vec4(vis, vis, vis, 1.0);
      }
    `,
  })));
  let shadowRT = null;
  const lastShadowSun = new THREE.Vector3();
  function renderShadows(force) {
    if (!shadowRT) return;
    if (!force && lastShadowSun.distanceTo(shared.uSunDir.value) < 0.004) return;
    lastShadowSun.copy(shared.uSunDir.value);
    renderer.setRenderTarget(shadowRT);
    renderer.render(shadowScene, shadowCam);
    renderer.setRenderTarget(null);
  }

  // --- 植物・岩・名所 ---
  const props = createProps(scene, shared, { textures, mobile, heightAt: (x, z) => heightAt(x, z), mapAt: (x, z) => mapAt(x, z), waterAt: (x, z) => waterAt(x, z) });

  // --- 惑星の入れ替え ---
  let planet = null, data = null;
  const texs = [];

  function setPlanet(p, terrain, assets) {
    planet = p;
    const n = Math.round(Math.sqrt(terrain.heights.length));
    let max = -1e9;
    for (let i = 0; i < terrain.heights.length; i += 5) max = Math.max(max, terrain.heights[i]);
    const sea = terrain.sea;
    const snowH = p.snowLine < 0 ? -1e5 : p.snowLine > 1 ? 1e5 : sea + (max - sea) * p.snowLine;
    data = { ...terrain, n, waterLevel: sea, snowH, maxH: max };

    for (const t of texs) t.dispose();
    texs.length = 0;
    const floatTex = arr => {
      const t = new THREE.DataTexture(arr, n, n, THREE.RedFormat, THREE.FloatType);
      t.needsUpdate = true;
      texs.push(t);
      return t;
    };
    shared.uHeight.value = floatTex(terrain.heights);
    shared.uWaterH.value = floatTex(terrain.water);
    const mapTex = new THREE.DataTexture(terrain.map, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
    mapTex.magFilter = THREE.LinearFilter;
    mapTex.minFilter = THREE.LinearMipmapLinearFilter;
    mapTex.generateMipmaps = true;
    mapTex.needsUpdate = true;
    texs.push(mapTex);
    terrainUniforms.uMap.value = mapTex;
    props.setMap(mapTex);
    shared.uN.value = n;
    shared.uSeedOff.value.set((p.seed % 997) * 13.1, ((p.seed >>> 10) % 991) * 11.3);

    shadowRT?.dispose();
    const size = mobile ? Math.min(n, 512) : n;
    shadowRT = new THREE.WebGLRenderTarget(size, size, { format: THREE.RedFormat, type: THREE.UnsignedByteType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    shadowUniforms.uRT.value = size;
    shared.uShadow.value = shadowRT.texture;

    const set = (u, rgb) => u.value.setRGB(...rgb);
    set(terrainUniforms.uGround, p.ground);
    set(terrainUniforms.uGround2, p.ground2);
    set(terrainUniforms.uRock, p.rock);
    set(terrainUniforms.uSand, p.sand);
    set(terrainUniforms.uSnow, p.typeKey === "ice" ? p.ground : [0.93, 0.95, 0.98]);
    terrainUniforms.uSea.value = p.waterFraction > 0 ? sea : -1e5;
    terrainUniforms.uSnowH.value = snowH;
    terrainUniforms.uChroma.value = p.chroma;
    terrainUniforms.uLayers.value.set(...p.layers);
    const kinds = p.flora.kinds;
    terrainUniforms.uForestAmt.value = kinds.some(k => ["broadleaf", "conifer", "palm", "mushroom"].includes(k)) ? Math.min(1, p.flora.density * 1.1) : p.flora.density * 0.4;
    set(terrainUniforms.uForestCol, props.leafColor(p).map(v => v * 0.85));
    set(waterUniforms.uShallow, p.water.shallow);
    set(waterUniforms.uDeep, p.water.deep);
    waterUniforms.uFrozen.value = p.water.frozen ? 1 : 0;
    for (const l of levels) l.water.visible = p.waterFraction > 0 || p.terrain.rivers > 0;

    shared.uCloudCover.value = p.clouds;
    shared.uCloudH.value = Math.max(sea, 0) + 1500 + (p.seed % 7) * 120;
    const wa = (p.seed % 360) * Math.PI / 180;
    shared.uWind.value.set(Math.cos(wa) * 0.004, Math.sin(wa) * 0.004);
    clouds.visible = p.clouds > 0;
    shared.uFogBase.value = sea;

    skyUniforms.uSunSize.value = p.sunSize;
    skyUniforms.uMoonCount.value = p.moons.length;
    p.moons.forEach((m, i) => {
      skyUniforms.uMoonDir.value[i].set(Math.cos(m.el) * Math.sin(m.az), Math.sin(m.el), Math.cos(m.el) * Math.cos(m.az));
      skyUniforms.uMoonColor.value[i].setRGB(...m.color);
      skyUniforms.uMoonSize.value[i] = m.size;
    });
    skyUniforms.uRingOn.value = p.rings ? 1 : 0;
    if (p.rings) {
      const { tilt, turn } = p.rings;
      skyUniforms.uRingNormal.value.set(Math.sin(tilt) * Math.cos(turn), Math.cos(tilt), Math.sin(tilt) * Math.sin(turn)).normalize();
      set(skyUniforms.uRingColor, p.rings.color);
      skyUniforms.uRingRadii.value.set(p.rings.inner, p.rings.inner + p.rings.width);
    }
    const sights = props.setPlanet(p, data, assets);
    renderShadows(true);
    return sights;
  }

  // 地形の高さ（JS 側。カメラの当たり判定と植物の配置に使う）
  function sample(arr, x, z) {
    const { n } = data;
    const tx = Math.min(Math.max((x / WORLD + 0.5) * (n - 1), 0), n - 1.001);
    const tz = Math.min(Math.max((z / WORLD + 0.5) * (n - 1), 0), n - 1.001);
    const i = Math.floor(tx), j = Math.floor(tz), fx = tx - i, fz = tz - j;
    const a = arr[j * n + i], b = arr[j * n + i + 1], c = arr[(j + 1) * n + i], d = arr[(j + 1) * n + i + 1];
    return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz;
  }
  const heightAt = (x, z) => (data ? sample(data.heights, x, z) : 0);
  const waterAt = (x, z) => (data ? sample(data.water, x, z) : -1e9);
  function mapAt(x, z) {
    const { n, map } = data;
    const i = Math.min(Math.max(Math.round((x / WORLD + 0.5) * (n - 1)), 0), n - 1);
    const j = Math.min(Math.max(Math.round((z / WORLD + 0.5) * (n - 1)), 0), n - 1);
    const o = (j * n + i) * 4;
    const nx = map[o] / 127.5 - 1, nz = map[o + 1] / 127.5 - 1;
    return { ny: Math.sqrt(Math.max(0, 1 - nx * nx - nz * nz)), flow: map[o + 2] / 255, lava: map[o + 3] / 255 };
  }
  // 歩く時の足もと（近くの細かい起伏も足す）
  const surfaceAt = (x, z) => heightAt(x, z) + detailH(x, z);

  // --- 時刻と光 ---
  // dayTime: 0 で日の出、0.25 で南中、0.5 で日の入り、0.5〜1 は夜
  const tmp = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  function setTime(dayTime) {
    const p = planet;
    const a = dayTime * Math.PI * 2;
    // 少し持ち上げて、昼が一日の3分の2ほどになるようにする
    tmp.set(Math.cos(a), Math.sin(a) * Math.sin(p.sunTilt) + 0.16, Math.sin(a) * Math.cos(p.sunTilt)).normalize().applyAxisAngle(up, p.sunAzimuth);
    const sunY = tmp.y;
    shared.uSunDir.value.copy(tmp);
    const smooth = (e0, e1, x) => {
      const t = Math.min(Math.max((x - e0) / (e1 - e0), 0), 1);
      return t * t * (3 - 2 * t);
    };
    const day = smooth(-0.12, 0.18, sunY);
    const sunset = smooth(-0.15, 0.02, sunY) * (1 - smooth(0.02, 0.3, sunY));
    const atm = p.atmosphere;
    // 夜も真っ暗にはせず、月明かりの青い薄明かりにする
    const zenith = mix(mix(atm.zenith, [0, 0, 0], 0.9).map((v, i) => v + [0.012, 0.016, 0.04][i]), atm.zenith, day);
    const horizon = mix([0.07, 0.085, 0.14], mix(atm.horizon, atm.sunset, sunset * 0.85), day);
    const sunColor = mix(mix(p.star.color, atm.sunset, 0.6), p.star.color, smooth(0, 0.35, sunY));
    const light = sunColor.map(v => v * smooth(-0.03, 0.12, sunY) * 1.1);
    const moonGlow = 0.11 + p.moons.length * 0.025;
    const ambient = mix([moonGlow * 0.75, moonGlow * 0.9, moonGlow * 1.5], mix(horizon, zenith, 0.5).map(v => v * 0.6), day);

    waterUniforms.uZenith.value.setRGB(...zenith);
    waterUniforms.uHorizon.value.setRGB(...horizon);
    shared.uFogColor.value.setRGB(...horizon);
    shared.uSunColor.value.setRGB(...sunColor.map(v => v * smooth(-0.1, 0.05, sunY)));
    shared.uSunLight.value.setRGB(...light);
    shared.uAmbient.value.setRGB(...ambient);
    shared.uFogDensity.value = 0.000105 * atm.density;
    // 朝と夕方は谷に霧がたまる
    shared.uMist.value = p.thinAir ? 0 : atm.density * (0.5 + 2.5 * (1 - smooth(0.05, 0.45, sunY)) * smooth(-0.2, 0.0, sunY));
    skyUniforms.uNight.value = Math.max(1 - day, (0.8 - atm.density) * 0.35 + (p.thinAir ? 0.4 : 0));

    const cc = p.cloudColor ?? [1, 1, 1];
    cloudUniforms.uCloudLit.value.setRGB(...light.map((v, i) => (v * 0.85 + ambient[i] * 0.9 + 0.02) * cc[i]));
    cloudUniforms.uCloudDark.value.setRGB(...ambient.map((v, i) => (v * 0.9 + light[i] * 0.15) * cc[i]));
    return { sunY, day };
  }

  function update(camera, time, dt) {
    const cam = camera.position;
    shared.uCam.value.copy(cam);
    shared.uTime.value = time;
    for (const { cell, own } of levels) {
      const snap = cell * 2;
      own.uCenter.value.set(Math.round(cam.x / snap) * snap, Math.round(cam.z / snap) * snap);
    }
    sky.position.copy(cam);
    clouds.position.set(cam.x, shared.uCloudH.value, cam.z);
    renderShadows(false);
    props.update(camera, time, dt);
  }

  return {
    prepare: p => props.prepare(p),
    setPlanet,
    setTime,
    update,
    heightAt,
    waterAt,
    surfaceAt,
    mapAt,
    get waterLevel() { return data?.waterLevel ?? -1e9; },
    get maxHeight() { return data?.maxH ?? 0; },
    get data() { return data; },
  };
}

// 水面の細かい波の向き（法線）を、継ぎ目なく並べられる模様として作る
function makeWaterNormals() {
  const S = 256;
  const h = new Float32Array(S * S);
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const waves = Array.from({ length: 28 }, (_, i) => {
    const f = 1 + (i % 9) + Math.floor(rand() * 4);
    const a = rand() * Math.PI * 2;
    return { kx: Math.round(Math.cos(a) * f), ky: Math.round(Math.sin(a) * f), ph: rand() * Math.PI * 2, amp: 1 / (f + 1) };
  });
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let v = 0;
      for (const w of waves) v += Math.sin(((w.kx * x + w.ky * y) / S) * Math.PI * 2 + w.ph) * w.amp;
      h[y * S + x] = v;
    }
  }
  const out = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const at = (i, j) => h[((j + S) % S) * S + ((i + S) % S)];
      const dx = (at(x + 1, y) - at(x - 1, y)) * 2.5, dy = (at(x, y + 1) - at(x, y - 1)) * 2.5;
      const len = Math.hypot(dx, dy, 1);
      const o = (y * S + x) * 4;
      out[o] = (-dx / len * 0.5 + 0.5) * 255;
      out[o + 1] = (-dy / len * 0.5 + 0.5) * 255;
      out[o + 2] = (1 / len * 0.5 + 0.5) * 255;
      out[o + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(out, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

// 地面のテクスチャ（assets/）を読み込んで、層の重なったテクスチャ（配列テクスチャ）にする
export async function loadGroundTextures(size) {
  const load = src => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = new URL(src, import.meta.url).href;
  });
  const COUNT = 6;
  const imgs = await Promise.all(Array.from({ length: COUNT }, (_, i) => [load(`assets/ground${i}.jpg`), load(`assets/ground${i}_n.jpg`)]).flat());
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const albedo = new Uint8Array(size * size * 4 * COUNT), normal = new Uint8Array(size * size * 4 * COUNT);
  const means = [];
  for (let i = 0; i < COUNT; i++) {
    for (const [img, out, isAlbedo] of [[imgs[i * 2], albedo, true], [imgs[i * 2 + 1], normal, false]]) {
      ctx.drawImage(img, 0, 0, size, size);
      const px = ctx.getImageData(0, 0, size, size).data;
      out.set(px, i * size * size * 4);
      if (isAlbedo) {
        const m = [0, 0, 0];
        let c = 0;
        for (let o = 0; o < px.length; o += 4 * 13) {
          m[0] += px[o];
          m[1] += px[o + 1];
          m[2] += px[o + 2];
          c++;
        }
        means.push(m.map(v => Math.max(v / c / 255, 0.02)));
      }
    }
  }
  const make = arr => {
    const t = new THREE.DataArrayTexture(arr, size, size, COUNT);
    t.format = THREE.RGBAFormat;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  return { albedo: make(albedo), normal: make(normal), means };
}
