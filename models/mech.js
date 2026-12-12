// 人型機械に共通の部品と動きの小道具（ノズル・噴射の粒子・油圧シリンダー・手・脚の IK・砂ぼこり・ホバー移動）。
// KESTREL から使い始めた（GOSHAWK・AQUILA も使う）。STRIDER / STRIDER Mk-II は作った当時のまま、ここを使っていない。
import * as THREE from "three";
import { cbox, cyl, lathe, part, joint } from "./kit.js";

// ---------------- ノズルと噴射炎 ----------------

/**
 * ノズルを付ける関数を作る。炎は group ごとに強さを変えられる（updateNozzles）。
 *   store = { flames: [], heats: [] }
 * flame で炎の長さを何倍にするか決められる（小さいノズルから長い炎を出したいとき）。
 * ノズルの開口は -y 向き。rot で向きを変える。
 */
export function nozzleFactory(M, store) {
  return function addNozzle(parent, pos, rot, throat, len, { big = false, group = "main", flame = 1 } = {}) {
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
    store.heats.push({ mesh: heat, group });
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
    store.flames.push({ fl, len: (big ? 1 : 0.7) * flame, group });
    // 粒子を出す口（開口の中心と噴く向き）
    (store.exits ??= []).push({ g, len, exit, group, big });
    return g;
  };
}

/** levels = { main: 0..1, lift: 0..1, ... } の強さで炎の長さとノズルの赤熱を変える。 */
export function updateNozzles(store, levels) {
  for (const f of store.flames) {
    const L = Math.min(1.6, levels[f.group] ?? 0);
    f.fl.visible = L > 0.02;
    const n = 0.85 + Math.random() * 0.3;
    f.fl.scale.set(0.75 + L * 0.3, L * f.len * n, 0.75 + L * 0.3);
  }
  for (const h of store.heats) h.mesh.material.emissiveIntensity = 0.4 + Math.min(1.2, levels[h.group] ?? 0) * 6;
}

// ---------------- 噴射の粒子 ----------------

/**
 * 噴射口から出る粒子。2 種類ある。
 *   光る粒: 白く芯のある小さい粒。機体の光の色へ冷えながら縮んで消える
 *   火花:   速さの向きに伸びた、太さ数ピクセルの細長い板（画面に向けて張る）。重力で落ちて地面で跳ねる
 *   const ex = createExhaust(root, { count: 1200 });
 *   ex.emit(pos, dir, n, kind, opts)  // pos, dir は parent の座標。kind = "hot" | "spark"
 *   ex.update(dt)
 * 光る粒の大きさは m 単位（カメラから遠いほど小さく見える）。火花の太さは画面上のピクセル数（sparkWidth、CSS ピクセル）。
 */
export function createExhaust(parent, { count = 1200, sparks = 300, color = "#9fd4ff", sparkWidth = 2.5 } = {}) {
  const glow = new THREE.Color(color);
  let sparksOn = true;
  // --- 光る粒（Points） ---
  const hot = pool(count);
  const hGeo = new THREE.BufferGeometry();
  const hPos = new Float32Array(count * 3), hCol = new Float32Array(count * 3), hSize = new Float32Array(count);
  hGeo.setAttribute("position", new THREE.BufferAttribute(hPos, 3).setUsage(THREE.DynamicDrawUsage));
  hGeo.setAttribute("color", new THREE.BufferAttribute(hCol, 3).setUsage(THREE.DynamicDrawUsage));
  hGeo.setAttribute("size", new THREE.BufferAttribute(hSize, 1).setUsage(THREE.DynamicDrawUsage));
  const hMat = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 600 } },
    vertexShader: `
      attribute float size; attribute vec3 color; varying vec3 vC;
      uniform float uScale;
      void main() {
        vC = color;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        // 遠くても 1 ピクセルは残す（ちらつかないように）。死んだ粒は 0
        gl_PointSize = size > 0.0 ? max(1.0, size * uScale / max(0.1, -mv.z)) : 0.0;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying vec3 vC;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        // くっきりした芯と、うすいにじみ
        float core = 1.0 - smoothstep(0.15, 0.4, d);
        float halo = exp(-d * d * 7.0) * 0.3;
        gl_FragColor = vec4(vC * (core * 1.5 + halo), 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(hGeo, hMat);
  points.frustumCulled = false;
  points.name = "exhaust";
  // 画面の高さと画角から、1 m の粒が何ピクセルになるかを決める
  points.onBeforeRender = (renderer, scene, camera) => {
    hMat.uniforms.uScale.value = renderer.getDrawingBufferSize(tmpSize).y * 0.5 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  };
  // --- 火花（速さの向きに伸びた板。1 本に 4 頂点） ---
  // 頂点ごとに「先の位置」「伸ばす量（速さ×時間）」「角（先 0 / 尾 1、左右 ±1）」を持たせ、
  // 頂点シェーダーで先と尾を画面に写してから、その向きに垂直に太さ分だけ広げる。
  const spk = pool(sparks);
  const sGeo = new THREE.BufferGeometry();
  const sPos = new Float32Array(sparks * 12), sVel = new Float32Array(sparks * 12), sCol = new Float32Array(sparks * 12);
  const corner = new Float32Array(sparks * 8), sIndex = [];
  for (let i = 0; i < sparks; i++) {
    corner.set([0, -1, 0, 1, 1, -1, 1, 1], i * 8);
    const o = i * 4;
    sIndex.push(o, o + 2, o + 1, o + 1, o + 2, o + 3);
  }
  sGeo.setAttribute("position", new THREE.BufferAttribute(sPos, 3).setUsage(THREE.DynamicDrawUsage));
  sGeo.setAttribute("stretch", new THREE.BufferAttribute(sVel, 3).setUsage(THREE.DynamicDrawUsage));
  sGeo.setAttribute("color", new THREE.BufferAttribute(sCol, 3).setUsage(THREE.DynamicDrawUsage));
  sGeo.setAttribute("corner", new THREE.BufferAttribute(corner, 2));
  sGeo.setIndex(sIndex);
  const sMat = new THREE.ShaderMaterial({
    uniforms: { uRes: { value: new THREE.Vector2(1, 1) }, uWidth: { value: sparkWidth } },
    vertexShader: `
      attribute vec3 stretch; attribute vec3 color; attribute vec2 corner;
      uniform vec2 uRes; uniform float uWidth;
      varying vec3 vC; varying float vS;
      void main() {
        mat4 mvp = projectionMatrix * modelViewMatrix;
        vec4 h = mvp * vec4(position, 1.0);
        vec4 t = mvp * vec4(position - stretch, 1.0);
        vC = color * (1.0 - corner.x * 0.85);   // 先は明るく、尾は暗く
        vS = corner.y;
        if (h.w <= 0.05 || t.w <= 0.05 || dot(color, color) == 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        vec2 hs = h.xy / h.w * 0.5 * uRes, ts = t.xy / t.w * 0.5 * uRes;
        vec2 dir = hs - ts;
        float len = length(dir);
        dir = len > 1e-3 ? dir / len : vec2(1.0, 0.0);
        len = max(len, uWidth);                 // 正面から見ても点にならないよう、太さ分は伸ばす
        vec2 n = vec2(-dir.y, dir.x);
        vec2 sp = hs - dir * len * corner.x + dir * uWidth * 0.5 * (1.0 - corner.x) + n * corner.y * uWidth * 0.5;
        vec4 base = corner.x < 0.5 ? h : t;
        gl_Position = vec4(sp / (0.5 * uRes) * base.w, base.z, base.w);
      }`,
    fragmentShader: `
      varying vec3 vC; varying float vS;
      void main() {
        float a = 1.0 - vS * vS;                // 幅の真ん中が明るい
        gl_FragColor = vec4(vC * a, 1.0);
      }`,
    // 板の表裏は画面上の向きで入れ替わるので、両面を描く
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const lines = new THREE.Mesh(sGeo, sMat);
  lines.frustumCulled = false;
  lines.name = "sparks";
  lines.onBeforeRender = renderer => {
    renderer.getDrawingBufferSize(sMat.uniforms.uRes.value);
    sMat.uniforms.uWidth.value = sparkWidth * renderer.getPixelRatio();
  };
  parent.add(points, lines);

  const d = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3();
  const rnd = (a, b) => a + Math.random() * (b - a);
  const HOT0 = new THREE.Color(), HOT1 = new THREE.Color();
  const SPK0 = [2.4, 1.1, 0.35], SPK1 = [0.7, 0.12, 0.02];
  function step(P, dt, drag, grav) {
    for (let i = 0; i < P.n; i++) {
      if (P.life[i] <= 0) continue;
      P.life[i] -= dt;
      const k = Math.exp(-dt * drag);
      P.vel[i * 3] *= k; P.vel[i * 3 + 1] = P.vel[i * 3 + 1] * k - grav * dt; P.vel[i * 3 + 2] *= k;
      for (let c = 0; c < 3; c++) P.pos[i * 3 + c] += P.vel[i * 3 + c] * dt;
      // 地面で跳ねる
      if (P.pos[i * 3 + 1] < 0.02) { P.pos[i * 3 + 1] = 0.02; P.vel[i * 3 + 1] *= -0.35; P.vel[i * 3] *= 0.6; P.vel[i * 3 + 2] *= 0.6; }
    }
  }
  return {
    points,
    lines,
    setColor(c) { glow.set(c); },
    /** 火花を出すかどうか（消すと、もう飛んでいる火花もすぐ消える） */
    setSparks(v) {
      sparksOn = !!v;
      lines.visible = sparksOn;
      if (!sparksOn) spk.life.fill(0);
    },
    /** opts: speed [min, max] (m/s), spread (rad), life [min, max] (s), size (m), inherit (足す速度), jitter (出す位置を後ろへばらす量) */
    emit(p, dir, n, kind = "hot", { speed = [10, 16], spread = 0.12, life: L = [0.18, 0.35], size: S = 0.3, inherit = null, jitter = null } = {}) {
      if (kind === "spark" && !sparksOn) return;
      const P = kind === "spark" ? spk : hot;
      side.set(1, 0, 0);
      if (Math.abs(dir.x) > 0.9) side.set(0, 1, 0);
      side.cross(dir).normalize();
      up.crossVectors(dir, side);
      const whole = Math.floor(n) + (Math.random() < n % 1 ? 1 : 0);
      for (let k = 0; k < whole; k++) {
        const i = P.next;
        P.next = (P.next + 1) % P.n;
        const a = Math.random() * Math.PI * 2, r = Math.tan(spread) * Math.sqrt(Math.random());
        d.copy(dir).addScaledVector(side, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();
        const v = rnd(speed[0], speed[1]);
        const j = jitter ? Math.random() : 0;
        P.pos[i * 3] = p.x - (jitter?.x ?? 0) * j;
        P.pos[i * 3 + 1] = p.y - (jitter?.y ?? 0) * j;
        P.pos[i * 3 + 2] = p.z - (jitter?.z ?? 0) * j;
        P.vel[i * 3] = d.x * v + (inherit?.x ?? 0);
        P.vel[i * 3 + 1] = d.y * v + (inherit?.y ?? 0);
        P.vel[i * 3 + 2] = d.z * v + (inherit?.z ?? 0);
        P.life[i] = P.max[i] = rnd(L[0], L[1]);
        P.size[i] = S * rnd(0.7, 1.2);
      }
    },
    update(dt) {
      step(hot, dt, 4, -1.5);
      step(spk, dt, 0.8, 9.8);
      // 光る粒: 白っぽい芯の色から機体の光の色へ冷え、縮みながら消える
      HOT0.setRGB(1.2 + glow.r, 1.2 + glow.g, 1.2 + glow.b);
      HOT1.setRGB(glow.r * 0.5, glow.g * 0.5, glow.b * 0.5);
      for (let i = 0; i < hot.n; i++) {
        hPos[i * 3] = hot.pos[i * 3]; hPos[i * 3 + 1] = hot.pos[i * 3 + 1]; hPos[i * 3 + 2] = hot.pos[i * 3 + 2];
        if (hot.life[i] <= 0) { hSize[i] = 0; continue; }
        const q = hot.life[i] / hot.max[i], f = q * q;
        hCol[i * 3] = HOT1.r + (HOT0.r - HOT1.r) * f;
        hCol[i * 3 + 1] = HOT1.g + (HOT0.g - HOT1.g) * f;
        hCol[i * 3 + 2] = HOT1.b + (HOT0.b - HOT1.b) * f;
        hSize[i] = hot.size[i] * (0.1 + 0.9 * q);
      }
      // 火花: 速さの向きに伸びた板。橙から赤へ冷える
      for (let i = 0; i < spk.n; i++) {
        const o = i * 12;
        if (spk.life[i] <= 0) { sCol.fill(0, o, o + 12); continue; }
        const q = spk.life[i] / spk.max[i], f = q * q, fade = Math.min(1, q * 4);
        const len = 0.025 + spk.size[i] * 0.2;
        for (let v = 0; v < 4; v++) {
          for (let c = 0; c < 3; c++) {
            sPos[o + v * 3 + c] = spk.pos[i * 3 + c];
            sVel[o + v * 3 + c] = spk.vel[i * 3 + c] * len;
            sCol[o + v * 3 + c] = (SPK1[c] + (SPK0[c] - SPK1[c]) * f) * fade;
          }
        }
      }
      hGeo.attributes.position.needsUpdate = true;
      hGeo.attributes.color.needsUpdate = true;
      hGeo.attributes.size.needsUpdate = true;
      sGeo.attributes.position.needsUpdate = true;
      sGeo.attributes.stretch.needsUpdate = true;
      sGeo.attributes.color.needsUpdate = true;
    },
  };
}
function pool(n) {
  return { n, next: 0, pos: new Float32Array(n * 3), vel: new Float32Array(n * 3), life: new Float32Array(n), max: new Float32Array(n), size: new Float32Array(n) };
}
const tmpSize = new THREE.Vector2();

/** ノズルの開口の位置と噴く向きを、root の座標で求める（store.exits の順） */
export function nozzleExits(store, root, out = []) {
  root.updateMatrixWorld(true);
  inv.copy(root.matrixWorld).invert();
  store.exits.forEach((e, i) => {
    const o = out[i] ??= { pos: new THREE.Vector3(), dir: new THREE.Vector3(), e };
    m4.multiplyMatrices(inv, e.g.matrixWorld);
    o.pos.set(0, -e.len, 0).applyMatrix4(m4);
    o.dir.set(0, -1, 0).transformDirection(m4);
  });
  return out;
}
const inv = new THREE.Matrix4(), m4 = new THREE.Matrix4();

// ---------------- 油圧シリンダー ----------------

/** 2 つの部品をつなぐ油圧シリンダー。aimPistons() で毎フレーム互いの方を向き直す。 */
export function makePiston(M, list, parentA, posA, parentB, posB, r, len = 1.1) {
  const a = new THREE.Group(), b = new THREE.Group();
  a.position.set(...posA);
  b.position.set(...posB);
  parentA.add(a);
  parentB.add(b);
  part(a, cyl(r, r, len, 12, "z"), M.frame, [0, 0, len / 2]);
  part(a, cyl(r * 1.25, r * 1.25, 0.12, 12, "z"), M.metal, [0, 0, len - 0.05]);
  part(a, cyl(r * 1.1, r * 1.1, 0.2, 12, "x"), M.metal, [0, 0, 0]);
  part(b, cyl(r * 0.55, r * 0.55, len * 1.2, 10, "z"), M.piston, [0, 0, len * 0.6]);
  part(b, cyl(r * 1.1, r * 1.1, 0.2, 12, "x"), M.metal, [0, 0, 0]);
  list.push({ a, b });
}
const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3();
export function aimPistons(list) {
  for (const p of list) {
    p.a.getWorldPosition(tmpA);
    p.b.getWorldPosition(tmpB);
    p.a.lookAt(tmpB);
    p.b.lookAt(tmpA);
  }
}

// ---------------- 手 ----------------

/** 指 4 本と親指の手。s は左右（左 = +1）、curl は握り具合。 */
export function buildHand(M, wrist, s, curl, scale = 1) {
  const k = scale;
  part(wrist, cyl(0.15 * k, 0.15 * k, 0.3 * k, 12, "x"), M.metal, [0, 0, 0]);
  part(wrist, cbox(0.34 * k, 0.4 * k, 0.42 * k, { b: { x: 0.85 }, c: 0.04 * k }), M.frame, [0, -0.25 * k, 0]);
  part(wrist, cbox(0.08 * k, 0.34 * k, 0.4 * k, { c: 0.02 * k }), M.main, [s * 0.18 * k, -0.25 * k, 0]);
  for (let i = 0; i < 4; i++) {
    const z = (0.15 - i * 0.1) * k;
    let seg = joint(wrist, `finger${i}`, [s * 0.02 * k, -0.46 * k, z], [0, 0, -s * curl * 0.45]);
    for (let n = 0; n < 3; n++) {
      const L = [0.16, 0.13, 0.1][n] * k;
      part(seg, cyl(0.04 * k, 0.04 * k, 0.09 * k, 8, "z"), M.frame, [0, 0, 0]);
      part(seg, cbox(0.09 * k, L, 0.085 * k, { c: 0.015 * k }), n === 0 ? M.sub : M.frame, [0, -L / 2, 0]);
      seg = joint(seg, `finger${i}_${n}`, [0, -L, 0], [0, 0, -s * curl * 0.55]);
    }
  }
  let th = joint(wrist, "thumb", [-s * 0.12 * k, -0.25 * k, 0.2 * k], [0.6, 0, -s * 0.5]);
  for (let n = 0; n < 2; n++) {
    part(th, cbox(0.1 * k, 0.16 * k, 0.1 * k, { c: 0.015 * k }), n === 0 ? M.sub : M.frame, [0, -0.08 * k, 0]);
    th = joint(th, `thumb_${n}`, [0, -0.16 * k, 0], [0, 0, -s * curl * 0.5]);
  }
}

// ---------------- 脚の IK ----------------

/**
 * 腿の付け根 (hy, hz) から足首を (ty, tz) に置くための腿・膝・足首の角度（x 軸まわり）。
 * 関節は「回転 0 で真下を向き、正の回転で後ろへ振れる」作り。
 */
export function legIK(hy, hz, ty, tz, thigh, shin) {
  const dy = ty - hy, dz = tz - hz;
  const D = Math.min(Math.hypot(dy, dz), thigh + shin - 0.02);
  const at = Math.atan2(-dz, -dy);
  const clamp = v => Math.max(-1, Math.min(1, v));
  const alpha = Math.acos(clamp((thigh * thigh + D * D - shin * shin) / (2 * thigh * D)));
  const gamma = Math.acos(clamp((thigh * thigh + shin * shin - D * D) / (2 * thigh * shin)));
  const hip = at - alpha;
  const knee = Math.PI - gamma;
  return { hip, knee, ankle: -(hip + knee) };
}

// ---------------- 砂ぼこり ----------------

function dustTexture() {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 64;
  const c = cv.getContext("2d");
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,.55)");
  g.addColorStop(0.5, "rgba(255,255,255,.22)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  c.fillStyle = g;
  c.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 地面を這う砂ぼこり。parent の座標で動く（機体と一緒には動かない）。 */
export function createDust(parent, count = 70, color = "#8d8a84") {
  const tex = dustTexture();
  const pool = [];
  for (let i = 0; i < count; i++) {
    const mat = new THREE.SpriteMaterial({ map: tex, color, transparent: true, depthWrite: false, opacity: 0 });
    const s = new THREE.Sprite(mat);
    s.visible = false;
    s.userData = { v: new THREE.Vector3(), life: 0, max: 1, size: 1 };
    s.name = "dust";
    parent.add(s);
    pool.push(s);
  }
  let next = 0;
  return {
    sprites: pool,
    spawn(pos, vel, size = 1.5, life = 1.2) {
      const s = pool[next];
      next = (next + 1) % pool.length;
      s.position.copy(pos);
      s.userData.v.copy(vel);
      s.userData.life = s.userData.max = life * (0.7 + Math.random() * 0.6);
      s.userData.size = size * (0.7 + Math.random() * 0.6);
      s.material.rotation = Math.random() * Math.PI * 2;
      s.visible = true;
    },
    update(dt) {
      for (const s of pool) {
        const u = s.userData;
        if (u.life <= 0) continue;
        u.life -= dt;
        const age = 1 - u.life / u.max;
        u.v.multiplyScalar(Math.exp(-dt * 1.8));
        u.v.y += dt * 0.6;
        s.position.addScaledVector(u.v, dt);
        const sc = u.size * (0.6 + age * 2.2);
        s.scale.set(sc, sc, sc);
        s.material.opacity = Math.sin(Math.PI * Math.min(1, age * 1.1)) * 0.55;
        if (u.life <= 0) s.visible = false;
      }
    },
  };
}

// ---------------- ホバー移動 ----------------

/**
 * 浮いて滑る移動。位置・速度・向きを持ち、加速度から機体の傾きを出す。
 * 座標はモデルの root（親）の座標。
 */
const mix = THREE.MathUtils.lerp;

export function createHoverDrive({
  maxSpeed = 14, accel = 16, turnRate = 3.2, arena = 24, dashPower = 1.15, dashSpeed = 0,
  // 上下の動き: 上昇の速さと加速、落ちているときに踏ん張って止める加速、重力、落ちる速さの上限、上がれる高さ
  climb = 14, climbAccel = 26, brakeAccel = 42, gravity = 15, fallMax = 32, ceiling = 45,
  // ブーストダッシュ: 押している間の速さ・加速・曲がる速さ（0 ならふだんの何倍かで決める）
  bdSpeed = 0, bdAccel = 0, bdTurn = 0,
} = {}) {
  // クイックブースト: 最初の BURST 秒は dashSpeed で一直線に飛び、残りは惰性で滑りながら減速する
  const BURST = 0.16, GLIDE = 0.42;
  const d = {
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    acc: new THREE.Vector3(),      // なめらかにした加速度
    yaw: 0,
    want: new THREE.Vector3(),     // 目標の速さ（-1..1 の割合）
    dash: 0,                       // クイックブーストの残り時間
    dashTime: BURST + GLIDE,
    dashDir: new THREE.Vector3(),
    maxSpeed, accel, arena, climb, fallMax,
    // 上下: pos.y が地面からの高さ。vy が上下の速さ
    vy: 0,
    rise: false,                   // 上昇（押している間）
    hold: false,                   // 高度を保つ（押している間）
    braking: false,                // 落ちている勢いを打ち消している最中
    brakeHold: 0,
    landed: 0,                     // 着地した瞬間の落ちる速さ（使う側で 0 に戻す）
    boostDash: false,              // ブーストダッシュ中（押している間）。高度も保つ
    cap: maxSpeed,                 // 今の速さの上限（ブーストダッシュをやめるとゆっくり戻る）
  };
  const bdV = bdSpeed || maxSpeed * 1.7, bdA = bdAccel || accel * 1.4, bdT = bdTurn || turnRate * 0.55;
  const dashV = dashSpeed || maxSpeed * (1 + dashPower);
  const prev = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  d.steer = (x, z) => {
    d.want.set(x, 0, z);
    if (d.want.lengthSq() > 1) d.want.normalize();
  };
  d.lift = (rise, hold) => { d.rise = !!rise; d.hold = !!hold; };
  d.quickBoost = (x, z) => {
    // 空中でクイックブーストすると、上下の勢いはほとんど消える
    d.vy *= 0.3;
    tmp.set(x, 0, z);
    if (tmp.lengthSq() < 1e-6) tmp.set(Math.sin(d.yaw), 0, Math.cos(d.yaw));
    tmp.normalize();
    d.dash = d.dashTime;
    d.dashDir.copy(tmp);
  };
  /** 一直線に飛んでいる最中か */
  d.bursting = () => d.dash > GLIDE;
  /** active: 浮いている度合い (0..1)。浮いていないときは止まる */
  d.update = (dt, active) => {
    prev.copy(d.vel);
    if (d.dash > GLIDE) {
      // 一直線に飛ぶ: 飛ぶ向きの速さを dashV に固定し、横向きの速さはほぼ消す
      const along = d.vel.dot(d.dashDir);
      tmp.copy(d.vel).addScaledVector(d.dashDir, -along).multiplyScalar(Math.exp(-dt * 12));
      d.vel.copy(tmp).addScaledVector(d.dashDir, Math.max(along, dashV));
    } else {
      // ブーストダッシュ: 向きの入力がなければ前へ、あれば全開でその向きへ
      const bd = d.boostDash && active > 0.5;
      const want = tmp.copy(d.want);
      if (bd) {
        if (want.lengthSq() < 0.01) want.set(Math.sin(d.yaw), 0, Math.cos(d.yaw));
        want.normalize();
      }
      const top = bd ? bdV : maxSpeed;
      // 上限は上げるときはすぐ、下げるときはゆっくり（ブーストダッシュをやめても急に止まらない）
      d.cap = top > d.cap ? top : Math.max(top, d.cap - 22 * dt);
      const target = want.multiplyScalar(top * active);
      const diff = target.sub(d.vel);
      // 滑っている間は操作がほとんど効かない。ブーストダッシュをやめた直後は惰性で滑る
      const a = (bd ? bdA : accel) * (active > 0.5 ? 1 : 3) * (d.dash > 0 ? 0.25 : 1) * (!bd && d.cap > maxSpeed + 0.5 ? 0.45 : 1);
      if (diff.length() > a * dt) diff.setLength(a * dt);
      d.vel.add(diff);
      // 滑っている間は速さの上限を超えてよい。その後はゆっくり戻す
      const lim = mix(d.cap, dashV, d.dash / GLIDE);
      if (d.vel.length() > lim) d.vel.setLength(lim);
    }
    d.dash = Math.max(0, d.dash - dt);
    // 上下: 上昇は落ちる勢いを先に打ち消してから。押していなければ重力で降りる
    const rise = d.rise && active > 0.5, hold = (d.hold || d.boostDash) && active > 0.5;
    // 速く落ちているほど長く踏ん張る（止まってからも少しだけ溜めてから上がる）
    if (rise && !d.braking && d.vy < -3) { d.braking = true; d.brakeHold = 0.22; }
    if (rise && d.braking) {
      d.vy = Math.min(0, d.vy + brakeAccel * dt);
      if (d.vy >= 0) d.brakeHold -= dt;
      if (d.brakeHold <= 0) d.braking = false;
    } else {
      d.braking = false;
      if (rise) d.vy = Math.min(climb, d.vy + climbAccel * dt);
      else if (hold && d.pos.y > 0.01) d.vy += THREE.MathUtils.clamp(-d.vy, -30 * dt, 30 * dt);
      else d.vy = Math.max(-fallMax, d.vy - gravity * dt);
    }
    d.pos.y += d.vy * dt;
    if (d.pos.y <= 0) {
      if (d.vy < -2) d.landed = -d.vy;
      d.pos.y = 0;
      d.vy = Math.max(0, d.vy);
      d.braking = false;
    }
    if (d.pos.y > ceiling) { d.pos.y = ceiling; d.vy = Math.min(0, d.vy); }
    d.pos.x += d.vel.x * dt;
    d.pos.z += d.vel.z * dt;
    // 場外へ出ないよう押し戻す
    const r = Math.hypot(d.pos.x, d.pos.z);
    if (r > arena) {
      d.pos.x *= arena / r;
      d.pos.z *= arena / r;
      const n = tmp.set(d.pos.x, 0, d.pos.z).normalize();
      const out = d.vel.dot(n);
      if (out > 0) d.vel.addScaledVector(n, -out * 1.5);
    }
    // 加速度（傾きに使う）
    const raw = tmp.copy(d.vel).sub(prev).divideScalar(Math.max(dt, 1e-4));
    d.acc.lerp(raw, Math.min(1, dt * 6));
    // 進む向きへ旋回（クイックブースト中は向きを変えない）
    const speed = Math.hypot(d.vel.x, d.vel.z);
    if (speed > 1.5 && d.dash <= 0 && d.want.lengthSq() > 0.01) {
      const goal = Math.atan2(d.want.x, d.want.z);
      let diffYaw = goal - d.yaw;
      diffYaw = Math.atan2(Math.sin(diffYaw), Math.cos(diffYaw));
      const turn = d.boostDash ? bdT : turnRate;
      d.yaw += Math.sign(diffYaw) * Math.min(Math.abs(diffYaw), turn * dt * Math.min(1, speed / 4));
    }
  };
  /** 機体から見た速度・加速度（x = 左, z = 前） */
  d.local = (v, out) => {
    const c = Math.cos(-d.yaw), s = Math.sin(-d.yaw);
    return out.set(v.x * c + v.z * s, 0, -v.x * s + v.z * c);
  };
  return d;
}

// ---------------- 露出した配線 ----------------

/**
 * 2 つの部品をつなぐケーブル。両端は部品に張り付き、間はたるんだ曲線になる。
 * 部品が動くたびに updateCables() で形を作り直す。メッシュは root に置く。
 *   a / b = { obj, pos: [x, y, z], dir: [x, y, z] }  … 部品のローカル座標での端の位置と、出ていく向き
 */
export function makeCable(M, list, root, a, b, { r = 0.04, sag = 0.3, tension = 0.4, mat = M.rubber, segs = 20, radial = 7, plug = true } = {}) {
  const rings = segs + 1;
  const pos = new Float32Array(rings * radial * 3);
  const nor = new Float32Array(rings * radial * 3);
  const idx = [];
  for (let i = 0; i < segs; i++) for (let k = 0; k < radial; k++) {
    const a0 = i * radial + k, a1 = i * radial + (k + 1) % radial;
    const b0 = a0 + radial, b1 = a1 + radial;
    idx.push(a0, b0, a1, a1, b0, b1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.frustumCulled = false;
  mesh.name = "cable";
  root.add(mesh);
  // 端の差し込み口
  if (plug) for (const e of [a, b]) {
    const d = new THREE.Vector3(...e.dir).normalize();
    const g = new THREE.Group();
    g.position.set(...e.pos);
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d);
    e.obj.add(g);
    part(g, cyl(r * 1.7, r * 1.7, r * 2.5, 10), M.metal, [0, r * 0.6, 0]);
    part(g, cyl(r * 1.3, r * 1.3, r * 2, 10), M.frame, [0, r * 2.4, 0]);
  }
  list.push({ a, b, r, sag, tension, segs, radial, geo, root });
}

const cA = new THREE.Vector3(), cB = new THREE.Vector3(), cA2 = new THREE.Vector3(), cB2 = new THREE.Vector3();
const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3(), p3 = new THREE.Vector3();
const cP = new THREE.Vector3(), cT = new THREE.Vector3(), cN = new THREE.Vector3(), cBn = new THREE.Vector3(), cV = new THREE.Vector3();
export function updateCables(list) {
  for (const c of list) {
    const ends = [[c.a, cA, cA2], [c.b, cB, cB2]];
    for (const [e, p, q] of ends) {
      p.set(...e.pos);
      q.set(...e.dir).normalize().multiplyScalar(c.r * 4).add(p);
      e.obj.localToWorld(p);
      e.obj.localToWorld(q);
      c.root.worldToLocal(p);
      c.root.worldToLocal(q);
    }
    // 差し込み口の先から曲線を始める
    const dist = cA2.distanceTo(cB2);
    const hl = dist * c.tension;
    p0.copy(cA2);
    p1.copy(cA2).sub(cA).normalize().multiplyScalar(hl).add(cA2);
    p2.copy(cB2).sub(cB).normalize().multiplyScalar(hl).add(cB2);
    p3.copy(cB2);
    p1.y -= c.sag * dist * 0.5;
    p2.y -= c.sag * dist * 0.5;
    const pos = c.geo.attributes.position.array, nor = c.geo.attributes.normal.array;
    cN.set(0, 1, 0);
    for (let i = 0; i <= c.segs; i++) {
      const t = i / c.segs, u = 1 - t;
      cP.set(0, 0, 0)
        .addScaledVector(p0, u * u * u).addScaledVector(p1, 3 * u * u * t)
        .addScaledVector(p2, 3 * u * t * t).addScaledVector(p3, t * t * t);
      cT.set(0, 0, 0)
        .addScaledVector(p0, -3 * u * u).addScaledVector(p1, 3 * u * u - 6 * u * t)
        .addScaledVector(p2, 6 * u * t - 3 * t * t).addScaledVector(p3, 3 * t * t).normalize();
      // 向きを少しずつ受け継いで、輪がねじれないようにする
      cBn.crossVectors(cT, cN);
      if (cBn.lengthSq() < 1e-6) cBn.set(1, 0, 0).cross(cT);
      cBn.normalize();
      cN.crossVectors(cBn, cT).normalize();
      for (let k = 0; k < c.radial; k++) {
        const ang = k / c.radial * Math.PI * 2;
        cV.copy(cN).multiplyScalar(Math.cos(ang)).addScaledVector(cBn, Math.sin(ang));
        const o = (i * c.radial + k) * 3;
        nor[o] = cV.x; nor[o + 1] = cV.y; nor[o + 2] = cV.z;
        pos[o] = cP.x + cV.x * c.r; pos[o + 1] = cP.y + cV.y * c.r; pos[o + 2] = cP.z + cV.z * c.r;
      }
    }
    c.geo.attributes.position.needsUpdate = true;
    c.geo.attributes.normal.needsUpdate = true;
  }
}

// ---------------- 腕を目標へ伸ばす IK ----------------

const ikP = new THREE.Vector3(), ikE = new THREE.Vector3(), ikA = new THREE.Vector3(), ikB = new THREE.Vector3();
const ikQ = new THREE.Quaternion(), ikW = new THREE.Quaternion(), ikPW = new THREE.Quaternion();
const ikEuler = new THREE.Euler();
/**
 * 関節を先から順に少しずつ回して、effector（手のひらなど）を target（ワールド座標）へ近づける。
 *   chain = [{ j: 肘, hinge: "x", min, max }, { j: 肩 }]（先の関節から）
 * hinge を付けた関節は x 軸まわりにしか曲がらない。
 */
export function reachIK(chain, effector, target, iterations = 10) {
  for (let it = 0; it < iterations; it++) {
    for (const link of chain) {
      const j = link.j;
      j.getWorldPosition(ikP);
      effector.getWorldPosition(ikE);
      ikA.subVectors(ikE, ikP);
      ikB.subVectors(target, ikP);
      if (ikA.lengthSq() < 1e-6 || ikB.lengthSq() < 1e-6) continue;
      ikQ.setFromUnitVectors(ikA.normalize(), ikB.normalize());
      j.getWorldQuaternion(ikW);
      j.parent.getWorldQuaternion(ikPW);
      j.quaternion.copy(ikPW.invert().multiply(ikQ.multiply(ikW)));
      if (link.hinge === "x") {
        ikEuler.setFromQuaternion(j.quaternion, "XYZ");
        j.rotation.set(Math.max(link.min ?? -Math.PI, Math.min(link.max ?? Math.PI, ikEuler.x)), 0, 0);
      }
      j.updateMatrixWorld(true);
    }
  }
}

/**
 * 噴射の軌跡: ノズルの位置を毎フレーム覚えて、光の帯を後ろへ残す。
 * 帯は縦と横の2枚を十字に組むので、どこから見ても細くならない。
 * push(pos, strength) を毎フレーム1回呼ぶ（pos は parent の座標）。
 */
export function createTrail(parent, { count = 30, width = 0.5, color = "#9fd4ff", life = 0.35 } = {}) {
  const pts = Array.from({ length: count }, () => ({ p: new THREE.Vector3(), a: 0 }));
  const pos = new Float32Array(count * 4 * 3);
  const alpha = new Float32Array(count * 4);
  const index = [];
  for (let i = 0; i < count - 1; i++) {
    for (const o of [0, 2]) {
      const a = i * 4 + o, b = a + 1, c = a + 4, d = a + 5;
      index.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute("alpha", new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setIndex(index);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(color) } },
    vertexShader: `attribute float alpha; varying float vA; void main(){ vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec3 uColor; varying float vA; void main(){ gl_FragColor = vec4(uColor * vA * 2.0, vA); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  parent.add(mesh);
  const dir = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  return {
    mesh,
    push(p, strength, dt) {
      const last = pts.pop();
      last.p.copy(p);
      last.a = strength;
      pts.unshift(last);
      const fade = dt / life;
      for (let i = 1; i < count; i++) pts[i].a = Math.max(0, pts[i].a - fade);
      let any = false;
      for (let i = 0; i < count; i++) {
        const q = pts[i], n = pts[Math.min(i + 1, count - 1)], m = pts[Math.max(i - 1, 0)];
        dir.subVectors(m.p, n.p);
        if (dir.lengthSq() < 1e-8) dir.set(0, 0, 1);
        dir.normalize();
        side.crossVectors(dir, up);
        if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
        side.normalize();
        const w = width * (1 - i / count) * Math.min(1, q.a * 2);
        const k = i * 12;
        pos[k] = q.p.x; pos[k + 1] = q.p.y + w; pos[k + 2] = q.p.z;
        pos[k + 3] = q.p.x; pos[k + 4] = q.p.y - w; pos[k + 5] = q.p.z;
        pos[k + 6] = q.p.x + side.x * w; pos[k + 7] = q.p.y; pos[k + 8] = q.p.z + side.z * w;
        pos[k + 9] = q.p.x - side.x * w; pos[k + 10] = q.p.y; pos[k + 11] = q.p.z - side.z * w;
        const al = q.a * (1 - i / count);
        alpha.fill(al, i * 4, i * 4 + 4);
        if (q.a > 0) any = true;
      }
      mesh.visible = any;
      geo.attributes.position.needsUpdate = true;
      geo.attributes.alpha.needsUpdate = true;
    },
  };
}

/**
 * 剣の軌跡: 刃の根元と先の位置を毎フレーム覚えて、その間を帯でつなぐ（振った跡が扇形に残る）。
 * push(base, tip, strength, dt) を毎フレーム1回呼ぶ（parent の座標）。先ほど明るい。
 */
export function createSwordTrail(parent, { count = 18, color = "#9fd4ff", life = 0.11 } = {}) {
  const pts = Array.from({ length: count }, () => ({ a: new THREE.Vector3(), b: new THREE.Vector3(), k: 0 }));
  const pos = new Float32Array(count * 2 * 3), col = new Float32Array(count * 2 * 3);
  const index = [];
  for (let i = 0; i < count - 1; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    index.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setIndex(index);
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.name = "swordTrail";
  parent.add(mesh);
  const c = new THREE.Color(color);
  return {
    mesh,
    setColor(v) { c.set(v); },
    push(base, tip, strength, dt) {
      const last = pts.pop();
      last.a.copy(base); last.b.copy(tip); last.k = strength;
      pts.unshift(last);
      for (let i = 1; i < count; i++) pts[i].k = Math.max(0, pts[i].k - dt / life);
      let any = false;
      for (let i = 0; i < count; i++) {
        const q = pts[i], o = i * 6;
        pos[o] = q.a.x; pos[o + 1] = q.a.y; pos[o + 2] = q.a.z;
        pos[o + 3] = q.b.x; pos[o + 4] = q.b.y; pos[o + 5] = q.b.z;
        const f = q.k * (1 - i / count);
        // 根元側は暗く、先側は明るい
        col[o] = c.r * f * 0.15; col[o + 1] = c.g * f * 0.15; col[o + 2] = c.b * f * 0.15;
        col[o + 3] = (c.r * 0.7 + 0.3) * f; col[o + 4] = (c.g * 0.7 + 0.3) * f; col[o + 5] = (c.b * 0.7 + 0.3) * f;
        if (q.k > 0) any = true;
      }
      mesh.visible = any;
      geo.attributes.position.needsUpdate = true;
      geo.attributes.color.needsUpdate = true;
    },
  };
}
