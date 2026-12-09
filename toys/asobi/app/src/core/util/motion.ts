// スマホの向き（ジャイロ）。deviceorientation の角度を四元数にして、「基底」（構えたときの向き）からの回転を出す。
//
// 角度（alpha・beta・gamma）のまま扱わない理由：スマホを縦に立てると beta が 90° になり、alpha と gamma の区別が
// つかなくなる（ジンバルロック）。縦に立てた向きを基底にするので、ちょうどその向きで角度が暴れる。
// 四元数なら、どの向きでも回転は正しく表せる。
//
// 座標：スマホ（端末）の座標。x は画面の右、y は画面の上、z は画面から自分の方へ（画面の向きが変わっても同じ）。
// 基底を取ったときの端末の座標で見た回転 relative = conj(基底) ⊗ いま を返す。
//   スマホを縦に立てて画面を自分に向けて基底を取れば、この座標はそのまま「自分から見た」座標（x 右・y 上・z 手前）になる。

/** 四元数 [x, y, z, w] */
export type Quat = [number, number, number, number];
export type Vec3 = [number, number, number];

const D = Math.PI / 180;

export function axisAngle(ax: Vec3, rad: number): Quat {
  const s = Math.sin(rad / 2);
  return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(rad / 2)];
}

export function mul(a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
}

export function conj(q: Quat): Quat {
  return [-q[0], -q[1], -q[2], q[3]];
}

export function normalize(q: Quat): Quat {
  const n = Math.hypot(...q) || 1;
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

/** ベクトルを回す */
export function rotate(q: Quat, v: Vec3): Vec3 {
  const p = mul(mul(q, [v[0], v[1], v[2], 0]), conj(q));
  return [p[0], p[1], p[2]];
}

/** deviceorientation の角度（度）→ 端末の座標から地面の座標への回転（Z-X'-Y'' の順） */
export function orientationQuat(alpha: number, beta: number, gamma: number): Quat {
  return normalize(mul(mul(axisAngle([0, 0, 1], alpha * D), axisAngle([1, 0, 0], beta * D)), axisAngle([0, 1, 0], gamma * D)));
}

/** 基底からの回転（基底を取ったときの端末の座標で） */
export function relativeQuat(base: Quat, now: Quat): Quat {
  return normalize(mul(conj(base), now));
}

/** 2 つの向きの差（度） */
export function angleBetween(a: Quat, b: Quat): number {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return (2 * Math.acos(Math.min(1, d))) / D;
}

/**
 * 縦に立てた基底から見た、分かりやすい角度（度）。刀（スマホの上の向き）の先がどこを向いているか：
 *   forward … 前に倒した角度（先が自分から離れる向きが +。90 で真正面を指す）
 *   side    … 横に倒した角度（先が右へ行くのが +）
 *   twist   … 刀の軸まわりのねじり（右ねじ。画面を右に向けるのが +）
 */
export function swordAngles(rel: Quat): { forward: number; side: number; twist: number } {
  const tip = rotate(rel, [0, 1, 0]);
  // 前後は y-z 面で、左右は先が右へ出た分（asin）で測る（真正面を指したときも暴れない）
  const forward = Math.atan2(-tip[2], tip[1]) / D;
  const side = Math.asin(Math.max(-1, Math.min(1, tip[0]))) / D;
  // ねじり：刀の先を元の向きに戻す最短の回転を除いた残り
  const back = shortestArc(tip, [0, 1, 0]);
  const rest = mul(back, rel);
  const twist = (2 * Math.atan2(rest[1], rest[3])) / D;
  return { forward, side, twist: ((twist + 540) % 360) - 180 };
}

/** a を b に重ねる最短の回転 */
export function shortestArc(a: Vec3, b: Vec3): Quat {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (d < -0.999999) return axisAngle(Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1], Math.PI);
  const c: Vec3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return normalize([c[0], c[1], c[2], 1 + d]);
}

// ---------------------------------------------------------------- ブラウザ

export type MotionPermission = "granted" | "denied" | "unsupported" | "not-needed";

type WithPermission = { requestPermission?: () => Promise<"granted" | "denied"> };

/**
 * 向きと動きのセンサーを使う許可を求める。iOS（Safari）は requestPermission が要り、タップの中で呼ばないと断られる。
 * Android（Chrome）は今は許可が要らない（requestPermission があれば呼ぶ）。HTTPS でないとどちらも動かない。
 * タップの処理の中で、await より前に呼ぶこと（間に await を挟むと「タップの中」でなくなる）
 */
export function requestMotionPermission(): Promise<MotionPermission> {
  if (typeof window === "undefined" || !("DeviceOrientationEvent" in window)) return Promise.resolve("unsupported");
  if (!window.isSecureContext) return Promise.resolve("unsupported");
  const O = window.DeviceOrientationEvent as unknown as WithPermission;
  const M = (window as unknown as { DeviceMotionEvent?: WithPermission }).DeviceMotionEvent;
  const asks = [O.requestPermission?.(), M?.requestPermission?.()].filter((p): p is Promise<"granted" | "denied"> => !!p);
  if (!asks.length) return Promise.resolve("not-needed");
  return Promise.all(asks.map((p) => p.catch(() => "denied" as const))).then((r) => (r.every((x) => x === "granted") ? "granted" : "denied"));
}

export interface MotionSample {
  /** 端末の座標から地面の座標への回転 */
  q: Quat;
  alpha: number;
  beta: number;
  gamma: number;
  at: number;
}

/** deviceorientation を受け取る。返り値で止める */
export function watchOrientation(cb: (s: MotionSample) => void): () => void {
  const on = (e: DeviceOrientationEvent) => {
    if (e.alpha == null || e.beta == null || e.gamma == null) return;
    cb({ q: orientationQuat(e.alpha, e.beta, e.gamma), alpha: e.alpha, beta: e.beta, gamma: e.gamma, at: e.timeStamp || performance.now() });
  };
  window.addEventListener("deviceorientation", on);
  return () => window.removeEventListener("deviceorientation", on);
}

/** devicemotion の回転の速さ（度/秒。端末の座標の x・y・z 軸まわり）と加速度（重力を除く m/s²） */
export function watchMotion(cb: (rate: Vec3, accel: Vec3 | null, at: number, interval: number) => void): () => void {
  const on = (e: DeviceMotionEvent) => {
    const r = e.rotationRate;
    if (!r || r.alpha == null) return;
    const a = e.acceleration;
    // rotationRate の alpha は z 軸、beta は x 軸、gamma は y 軸まわり
    cb([r.beta ?? 0, r.gamma ?? 0, r.alpha ?? 0], a && a.x != null ? [a.x, a.y ?? 0, a.z ?? 0] : null, e.timeStamp || performance.now(), e.interval);
  };
  window.addEventListener("devicemotion", on);
  return () => window.removeEventListener("devicemotion", on);
}
