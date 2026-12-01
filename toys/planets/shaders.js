// シェーダーで共通に使う部品と、それと同じ計算をする JS 版。
// 地面の細かい凹凸や森の分布は、JS（当たり判定・木の配置）とシェーダー（描画）で同じ値になるよう、
// 整数のハッシュで作る（小数のハッシュは GPU と JS で結果がずれるため）。

export const COMMON = /* glsl */ `
  precision highp sampler2DArray;
  uniform sampler2D uHeight;
  uniform sampler2D uWaterH;
  uniform sampler2D uShadow;
  uniform float uN;
  uniform float uWorld;
  uniform float uTime;
  uniform vec3 uCam;
  uniform vec2 uSeedOff;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSunLight;
  uniform vec3 uAmbient;
  uniform float uCloudCover;
  uniform float uCloudH;
  uniform vec2 uWind;

  vec2 texelOf(vec2 p) { return clamp((p / uWorld + 0.5) * (uN - 1.0), vec2(0.0), vec2(uN - 1.001)); }
  vec2 mapUV(vec2 p) { return (texelOf(p) + 0.5) / uN; }
  float bilinear(sampler2D tex, vec2 p) {
    vec2 t = texelOf(p);
    ivec2 i = ivec2(floor(t));
    vec2 f = t - vec2(i);
    float a = texelFetch(tex, i, 0).r, b = texelFetch(tex, i + ivec2(1, 0), 0).r;
    float c = texelFetch(tex, i + ivec2(0, 1), 0).r, d = texelFetch(tex, i + ivec2(1, 1), 0).r;
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  float heightAt(vec2 p) { return bilinear(uHeight, p); }
  float waterAt(vec2 p) { return bilinear(uWaterH, p); }

  float hashi(ivec2 q) {
    uint h = (uint(q.x) * 1597334677u) ^ (uint(q.y) * 3812015801u);
    h = (h ^ (h >> 16u)) * 2246822519u;
    h ^= h >> 13u;
    return float(h) * (1.0 / 4294967296.0);
  }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = p - i;
    ivec2 c = ivec2(i);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hashi(c), hashi(c + ivec2(1, 0)), u.x), mix(hashi(c + ivec2(0, 1)), hashi(c + ivec2(1, 1)), u.x), u.y);
  }
  // 地形の格子より細かい起伏（カメラの近くだけ）
  float detailH(vec2 p) { return (vnoise(p * 0.12) - 0.5) * 2.4 + (vnoise(p * 0.31 + vec2(17.0, 0.0)) - 0.5) * 0.8; }
  float nearK(vec2 p) { return 1.0 - smoothstep(150.0, 450.0, length(p - uCam.xz)); }
  // 森の茂り具合（0〜1）
  float forest(vec2 p) {
    p += uSeedOff;
    return smoothstep(0.4, 0.62, vnoise(p / 420.0) * 0.7 + vnoise(p / 130.0 + vec2(5.0, 0.0)) * 0.3);
  }
  // 雲の濃さ（0〜1）。雲の影もこれで決める
  float cloudDensity(vec2 p) {
    if (uCloudCover <= 0.0) return 0.0;
    vec2 q = (p + uSeedOff * 3.0) / 2600.0 + uWind * uTime;
    float f = vnoise(q) * 0.5 + vnoise(q * 2.1 + 3.1) * 0.25 + vnoise(q * 4.3 + 7.7) * 0.15 + vnoise(q * 9.1) * 0.1;
    return clamp((f - (0.72 - uCloudCover * 0.4)) * 3.2, 0.0, 1.0);
  }
  float sunShadow(vec3 w) {
    float s = texture2D(uShadow, mapUV(w.xz)).r;
    if (uCloudCover > 0.0 && uSunDir.y > 0.02) {
      vec2 q = w.xz + uSunDir.xz / uSunDir.y * (uCloudH - w.y);
      s *= 1.0 - cloudDensity(q) * 0.7;
    }
    return s;
  }
`;

// 遠くほど大気の色に霞む。谷には低く霧がたまる。太陽の方を見ると霞が明るく色づく
export const FOG = /* glsl */ `
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uMist;
  uniform float uFogBase;
  vec3 applyFog(vec3 col, vec3 world) {
    vec3 d = world - uCam;
    float dist = length(d);
    float f = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
    // 高さで薄くなる霧を、視線に沿って積分したもの
    float b = 1.0 / 260.0;
    float dy = d.y * b;
    float column = exp(-max(uCam.y - uFogBase, 0.0) * b) * (abs(dy) > 1e-3 ? (1.0 - exp(-dy)) / dy : 1.0);
    float mist = 1.0 - exp(-uMist * column * dist * 0.00018);
    f = 1.0 - (1.0 - f) * (1.0 - mist);
    float sun = pow(max(dot(d / dist, uSunDir), 0.0), 8.0);
    return mix(col, uFogColor + uSunColor * sun * 0.25, f);
  }
`;

// --- JS 版 ---

export function hashi(x, y) {
  let h = (Math.imul(x, 1597334677) ^ Math.imul(y, 3812015801 | 0)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 2246822519 | 0) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  return h / 4294967296;
}
export function vnoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hashi(ix, iy), b = hashi(ix + 1, iy), c = hashi(ix, iy + 1), d = hashi(ix + 1, iy + 1);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}
export const detailH = (x, z) => (vnoise(x * 0.12, z * 0.12) - 0.5) * 2.4 + (vnoise(x * 0.31 + 17, z * 0.31) - 0.5) * 0.8;
const smoothstep = (a, b, x) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
export function forest(x, z, off) {
  x += off[0];
  z += off[1];
  return smoothstep(0.4, 0.62, vnoise(x / 420, z / 420) * 0.7 + vnoise(x / 130 + 5, z / 130) * 0.3);
}
