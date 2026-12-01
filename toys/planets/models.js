// Poly Haven のモデルから作った素材を読み込んで描く。
// - 木: 見る方向ごとに撮った写真（八面体インポスター）を、カメラの方を向く板に貼る。どの方向から見ても立体に見える
// - 岩: 三角形を減らしたモデルと、その写真テクスチャ
// 素材は tools/bake/ の作業台で作る（toys/planets/README.md）。

import * as THREE from "three";
import { COMMON, FOG } from "./shaders.js";

const base = new URL("assets/", import.meta.url);

// --- 木（インポスター） ---

const IMPOSTOR_VERTEX = /* glsl */ `
  ${COMMON}
  attribute vec4 aInst;     // x, z, 大きさ, 向き
  attribute vec2 aExtra;    // 地面の高さ, 明るさ
  uniform float uRadius, uCenter, uWindAmt;
  varying vec2 vQuad;
  varying vec3 vDir, vRightL, vUpL, vWorld;
  varying float vShade, vYaw;
  void main() {
    float s = aInst.z, yaw = aInst.w;
    vec3 center = vec3(aInst.x, aExtra.x + uCenter * s, aInst.y);
    vec3 d = normalize(uCam - center);
    vec3 right = abs(d.y) > 0.999 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), d));
    vec3 up = cross(d, right);
    float R = uRadius * s;
    vec3 wp = center + (right * position.x + up * position.y) * R;
    // 風: 上の方ほど揺れる
    float k = clamp((wp.y - aExtra.x) / (2.0 * R), 0.0, 1.0);
    float ph = uTime * 1.1 + aInst.x * 0.05 + aInst.y * 0.031;
    wp.xz += vec2(sin(ph) + 0.3 * sin(ph * 2.3), cos(ph * 0.8)) * k * k * uWindAmt * 0.18 * s;
    // 木そのものの向きに直した視線（写真を撮った向きと比べるため）
    float c = cos(yaw), sn = sin(yaw);
    mat3 toLocal = mat3(c, 0.0, sn, 0.0, 1.0, 0.0, -sn, 0.0, c);
    vDir = toLocal * d;
    vRightL = toLocal * right;
    vUpL = toLocal * up;
    vQuad = position.xy;
    vShade = aExtra.y;
    vYaw = yaw;
    vWorld = wp;
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }
`;
const IMPOSTOR_FRAGMENT = /* glsl */ `
  ${COMMON}
  ${FOG}
  uniform sampler2D uAlbedo, uNormal;
  uniform float uGrid, uTintAmt;
  uniform vec3 uTint;
  varying vec2 vQuad;
  varying vec3 vDir, vRightL, vUpL, vWorld;
  varying float vShade, vYaw;
  vec3 octDecode(vec2 e) {
    vec3 v = vec3((e.x + e.y) * 0.5, 0.0, (e.x - e.y) * 0.5);
    v.y = 1.0 - abs(v.x) - abs(v.z);
    return normalize(v);
  }
  vec2 octEncode(vec3 d) {
    d /= abs(d.x) + abs(d.y) + abs(d.z);
    return vec2(d.x + d.z, d.x - d.z);
  }
  // 近い4方向の写真を重みをつけて混ぜる
  void frame(vec2 cell, vec3 P, float w, inout vec4 col, inout vec4 nrm, inout float sum) {
    vec3 F = octDecode((cell + 0.5) / uGrid * 2.0 - 1.0);
    vec3 up0 = abs(F.y) > 0.999 ? vec3(0.0, 0.0, -1.0) : vec3(0.0, 1.0, 0.0);
    vec3 xF = normalize(cross(up0, F)), yF = cross(F, xF);
    vec2 uv = vec2(dot(P, xF), dot(P, yF)) * 0.5 + 0.5;
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return;
    vec2 a = (cell + uv) / uGrid;
    vec4 c = texture2D(uAlbedo, a);
    col += c * w;
    nrm += texture2D(uNormal, a) * w * c.a;
    sum += w;
  }
  void main() {
    vec3 dir = normalize(vec3(vDir.x, max(vDir.y, 0.0), vDir.z));
    vec3 P = vRightL * vQuad.x + vUpL * vQuad.y;
    vec2 g = (octEncode(dir) * 0.5 + 0.5) * uGrid - 0.5;
    vec2 g0 = clamp(floor(g), 0.0, uGrid - 1.0), g1 = min(g0 + 1.0, uGrid - 1.0);
    vec2 f = clamp(g - g0, 0.0, 1.0);
    vec4 col = vec4(0.0), nrm = vec4(0.0);
    float sum = 0.0;
    frame(g0, P, (1.0 - f.x) * (1.0 - f.y), col, nrm, sum);
    frame(vec2(g1.x, g0.y), P, f.x * (1.0 - f.y), col, nrm, sum);
    frame(vec2(g0.x, g1.y), P, (1.0 - f.x) * f.y, col, nrm, sum);
    frame(g1, P, f.x * f.y, col, nrm, sum);
    if (sum <= 0.0) discard;
    col /= sum;
    if (col.a < 0.45) discard;
    vec3 nl = normalize(nrm.rgb / max(nrm.a > 0.0 ? sum * col.a : 1.0, 1e-3) * 2.0 - 1.0);
    float ao = nrm.a / max(sum * col.a, 1e-3);
    float c = cos(vYaw), sn = sin(vYaw);
    vec3 n = mat3(c, 0.0, -sn, 0.0, 1.0, 0.0, sn, 0.0, c) * nl;
    // 葉は光を少し透かすので、裏からの光も少し入れる
    float diff = max(dot(n, uSunDir) * 0.7 + 0.3, 0.0);
    float sh = sunShadow(vWorld);
    vec3 albedo = col.rgb * mix(vec3(1.0), uTint, uTintAmt) * vShade;
    vec3 lit = albedo * 1.2 * (uSunLight * diff * sh * (0.55 + 0.45 * ao) + uAmbient * (0.8 + 0.2 * n.y) * (0.55 + 0.45 * ao));
    gl_FragColor = vec4(applyFog(lit, vWorld), 1.0);
  }
`;

let treeInfo = null, rockInfo = null;
const textureLoader = new THREE.TextureLoader();
const loadTex = (file, srgbish = true) => new Promise((resolve, reject) => {
  textureLoader.load(new URL(file, base).href, t => {
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = 4;
    t.colorSpace = srgbish ? THREE.NoColorSpace : THREE.NoColorSpace;
    resolve(t);
  }, undefined, reject);
});
const cache = new Map();

export async function loadInfo() {
  [treeInfo, rockInfo] = await Promise.all([
    fetch(new URL("trees/info.json", base)).then(r => r.json()),
    fetch(new URL("rocks/info.json", base)).then(r => r.json()),
  ]);
  return { trees: treeInfo, rocks: rockInfo };
}

// 木の種類ひとつぶん（写真の読み込みは1回だけ）
export function loadTree(name) {
  if (!cache.has(name)) {
    cache.set(name, Promise.all([loadTex(`trees/${name}.webp`), loadTex(`trees/${name}_n.webp`)]).then(([albedo, normal]) => ({ albedo, normal, info: treeInfo[name] })));
  }
  return cache.get(name);
}

// インポスターをたくさん並べるメッシュ。instances は最大数。
// 位置は setInstances で毎回まとめて渡す
export function createImpostorMesh(shared, tree, max, { tint = [1, 1, 1], tintAmt = 0, wind = 1 } = {}) {
  const quad = new THREE.PlaneGeometry(2, 2);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute("position", quad.attributes.position);
  const inst = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
  const extra = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2);
  inst.setUsage(THREE.DynamicDrawUsage);
  extra.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("aInst", inst);
  geo.setAttribute("aExtra", extra);
  geo.instanceCount = 0;
  const { info } = tree;
  const mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uAlbedo: { value: tree.albedo },
      uNormal: { value: tree.normal },
      uGrid: { value: info.grid },
      uRadius: { value: info.radius },
      uCenter: { value: info.center },
      uWindAmt: { value: wind },
      uTint: { value: new THREE.Color(...tint) },
      uTintAmt: { value: tintAmt },
    },
    vertexShader: IMPOSTOR_VERTEX,
    fragmentShader: IMPOSTOR_FRAGMENT,
  }));
  mesh.frustumCulled = false;
  mesh.userData.max = max;
  return mesh;
}

// --- 岩（軽くしたモデル） ---

export function loadRock(name) {
  const key = `rock:${name}`;
  if (!cache.has(key)) {
    cache.set(key, (async () => {
      const info = rockInfo[name];
      const [buf, diffuse, normal] = await Promise.all([
        fetch(new URL(`rocks/${name}.bin`, base)).then(r => r.arrayBuffer()),
        loadTex(`rocks/${name}.jpg`),
        loadTex(`rocks/${name}_n.jpg`),
      ]);
      const v = info.vertices;
      // 大きさをそろえる（いちばん長い辺が 2 になるように）
      const s = 2 / Math.max(...info.size);
      const pos = new Float32Array(buf, 0, v * 3).map(x => x * s);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(buf, v * 12, v * 3), 3));
      geo.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(buf, v * 24, v * 2), 2));
      geo.setIndex(new THREE.BufferAttribute(new Uint16Array(buf, v * 32, info.indices), 1));
      diffuse.wrapS = diffuse.wrapT = normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
      return { geo, diffuse, normal, mean: info.mean ?? [0.5, 0.5, 0.5] };
    })());
  }
  return cache.get(key);
}
