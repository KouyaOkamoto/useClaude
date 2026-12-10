// 機械向けの塗装マテリアル。画像テクスチャを使わず、シェーダーの中で質感を足す。
//   - ムラと汚れ（3D ノイズ）
//   - 角の塗装ハゲ（cbox が付ける edge 属性。面取りの面だけ地金が見える）
//   - パネルライン（一定間隔の細い溝）
// 座標は部品ごとのローカル座標なので、関節が動いても模様は部品に張り付いたまま。
import * as THREE from "three";

const NOISE = /* glsl */`
varying vec3 vPaintPos;
varying vec3 vPaintNormal;
varying float vPaintEdge;
float pHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float pNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(pHash(i), pHash(i + vec3(1,0,0)), f.x), mix(pHash(i + vec3(0,1,0)), pHash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(pHash(i + vec3(0,0,1)), pHash(i + vec3(1,0,1)), f.x), mix(pHash(i + vec3(0,1,1)), pHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float pFbm(vec3 p) { return pNoise(p) * 0.55 + pNoise(p * 2.1) * 0.28 + pNoise(p * 4.3) * 0.17; }
`;

/**
 * MeshStandardMaterial に塗装の質感を足す。
 *   grime : 汚れの強さ (0..1)
 *   wear  : 角のハゲの強さ (0..1)
 *   panel : パネルラインの間隔（メートル、0 で無し）
 *   bare  : ハゲたところに見える地金の色
 */
export function paint(mat, { grime = 1, wear = 1, panel = 0, bare = "#8e9398" } = {}) {
  const uniforms = {
    uGrime: { value: grime },
    uWear: { value: wear },
    uPanel: { value: panel },
    uBare: { value: new THREE.Color(bare) },
  };
  mat.userData.paint = uniforms;
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = "attribute float edge;\nvarying vec3 vPaintPos;\nvarying vec3 vPaintNormal;\nvarying float vPaintEdge;\n" +
      shader.vertexShader.replace("#include <begin_vertex>",
        "#include <begin_vertex>\nvPaintPos = position;\nvPaintNormal = normal;\nvPaintEdge = edge;");
    shader.fragmentShader = "uniform float uGrime, uWear, uPanel;\nuniform vec3 uBare;\n" + NOISE + shader.fragmentShader
      .replace("#include <color_fragment>", `#include <color_fragment>
        vec3 pp = vPaintPos;
        float blot = pFbm(pp * 2.3);
        float streak = pFbm(vec3(pp.x * 14.0, pp.y * 0.9, pp.z * 14.0));
        float speck = step(0.9, pNoise(pp * 45.0));
        diffuseColor.rgb *= 1.0 - uGrime * (0.2 * smoothstep(0.35, 0.8, blot) + 0.06 * smoothstep(0.55, 0.9, streak) + 0.07 * speck);
        // 角: 塗装が薄く明るくなり、ところどころ欠けて地金が出る
        float chipN = pFbm(pp * 16.0);
        float edgeLight = vPaintEdge * uWear;
        float chip = edgeLight * smoothstep(0.58, 0.66, chipN);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.2 + 0.02, edgeLight * 0.5);
        diffuseColor.rgb = mix(diffuseColor.rgb, uBare, chip);
        // 小さな傷（面の上にもまばらに）
        float scratch = uWear * step(0.965, pNoise(vec3(pp.x * 60.0, pp.y * 6.0, pp.z * 60.0))) * step(0.6, blot);
        diffuseColor.rgb = mix(diffuseColor.rgb, uBare, scratch * 0.6);
        // パネルライン: 上下を向く面は奥行き方向、それ以外は高さ方向に区切る
        float panelLine = 0.0;
        if (uPanel > 0.0) {
          vec3 an = abs(normalize(vPaintNormal));
          float coord = an.y > 0.7 ? pp.z : pp.y;
          float g = coord / uPanel + 0.37;
          float dist = abs(fract(g) - 0.5);
          float w = fwidth(g);
          panelLine = 1.0 - smoothstep(0.007 / uPanel, 0.007 / uPanel + w, 0.5 - dist);
          panelLine *= (1.0 - vPaintEdge);
          diffuseColor.rgb *= 1.0 - 0.7 * panelLine;
        }`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor + uGrime * (blot - 0.45) * 0.3 + uGrime * speck * 0.12 - chip * 0.15, 0.05, 1.0);`)
      .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, 0.95, max(chip, scratch * 0.6)) * (1.0 - panelLine * 0.8);`);
  };
  mat.customProgramCacheKey = () => "paint";
  return mat;
}

/** 噴射炎。円錐の根元ほど明るく、輪郭ほど薄くして、硬い縁が見えないようにする。 */
export function flameMaterial(color, core = "#ffffff", power = 2.2) {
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
        float along = 1.0 - vUv.y;               // 1 = 根元, 0 = 先端
        float body = pow(along, uPower) * pow(vFacing, 1.6);
        vec3 col = mix(uColor, uCore, pow(along, 5.0) * vFacing);
        gl_FragColor = vec4(col * body * uOpacity * 1.6, 1.0);
      }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
}
