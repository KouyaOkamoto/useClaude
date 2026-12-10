// 人型機械に共通の部品と動きの小道具（ノズル・油圧シリンダー・手・脚の IK・砂ぼこり・ホバー移動）。
// KESTREL から使い始めた。STRIDER / STRIDER Mk-II は作った当時のまま、ここを使っていない。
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
export function createHoverDrive({ maxSpeed = 14, accel = 16, turnRate = 3.2, arena = 24 } = {}) {
  const d = {
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    acc: new THREE.Vector3(),      // なめらかにした加速度
    yaw: 0,
    want: new THREE.Vector3(),     // 目標の速さ（-1..1 の割合）
    dash: 0,                       // クイックブーストの残り時間
    dashDir: new THREE.Vector3(),
    maxSpeed, accel, arena,
  };
  const prev = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  d.steer = (x, z) => {
    d.want.set(x, 0, z);
    if (d.want.lengthSq() > 1) d.want.normalize();
  };
  d.quickBoost = (x, z) => {
    tmp.set(x, 0, z);
    if (tmp.lengthSq() < 1e-6) tmp.set(Math.sin(d.yaw), 0, Math.cos(d.yaw));
    tmp.normalize();
    d.vel.addScaledVector(tmp, maxSpeed * 1.15);
    d.dash = 0.45;
    d.dashDir.copy(tmp);
  };
  /** active: 浮いている度合い (0..1)。浮いていないときは止まる */
  d.update = (dt, active) => {
    prev.copy(d.vel);
    const target = tmp.copy(d.want).multiplyScalar(maxSpeed * active);
    const diff = target.sub(d.vel);
    const a = accel * (active > 0.5 ? 1 : 3);
    if (diff.length() > a * dt) diff.setLength(a * dt);
    d.vel.add(diff);
    // クイックブースト直後は速さの上限を超えてよい。その後はゆっくり戻す
    const lim = maxSpeed * (1 + 1.2 * Math.max(0, d.dash / 0.45));
    if (d.vel.length() > lim) d.vel.setLength(lim);
    d.dash = Math.max(0, d.dash - dt);
    d.pos.addScaledVector(d.vel, dt);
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
      d.yaw += Math.sign(diffYaw) * Math.min(Math.abs(diffYaw), turnRate * dt * Math.min(1, speed / 4));
    }
  };
  /** 機体から見た速度・加速度（x = 左, z = 前） */
  d.local = (v, out) => {
    const c = Math.cos(-d.yaw), s = Math.sin(-d.yaw);
    return out.set(v.x * c + v.z * s, 0, -v.x * s + v.z * c);
  };
  return d;
}
