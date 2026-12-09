// チャンバラの 1 本（DOM・three.js を使わない計算）。
//
// 舞台：水の上に架けた細長い足場（z 方向）。2 人は足場の上で向かい合い、移動はオート（相手との間合いを詰める）。
// 竹刀の向き：スマホの向き（基底からの回転 q）で、刀の先 = q で (0,1,0) を回した向き。
//   座標は各自の「自分の座標」F：x 右・y 上・-z 前（相手の方）。スマホの座標と同じなので、q をそのまま使える。
// 当たり：前の計算から今までに刀が通った範囲を細かく区切って、相手の頭（球）・胴（カプセル）と当たるかを見る。
//   振りの速さ（スマホの時刻で測った角速度）が SWING_MIN 以上で、その速さのまま同じ向きへ SWING_ARC_DEG 以上
//   回したときだけ攻撃になる（相手に向けたまま小刻みに揺らすのは攻撃にならない）。
//   当たったら相手を KNOCK だけ後ろへ押し、自分はその分前へ出る（間合いは変わらない）。
// 防御：スマホの画面を押している間。竹刀を前後に倒せなくなる（向きの前後の成分を捨てる）。攻撃はできない。
//   攻めの竹刀が通る面（振りの面）と受けの竹刀の角度が
//     PERFECT_DEG 以上（振りに直角。縦の振りを横の竹刀で、横の振りを縦の竹刀で受けた）… 完璧な受け。
//       攻めた側が STAGGER_S 秒よろめく（攻撃できず、受けも効かない）
//     PASS_DEG 以下（振りの面に沿っている＝振りと平行）… 受けそこない。攻撃が通る
//     その間 … 受けた（どちらも少し下がる）
//   よろめいている人が打たれると KNOCK_STAGGER だけ大きくのけぞる。
// 足場の端を越えたら落ちる。水に落ちた人の負け。時間切れなら前に出ている方の勝ち。
import type { Quat } from "../../core/util/motion";
import { rotate } from "../../core/util/motion";

export type Vec3 = [number, number, number];
export type Side = 0 | 1;

/** 好みの間合い（2 人の中心の距離） */
export const GAP = 3.5;
/** 間合いを詰める速さ（単位/秒） */
export const WALK_SPEED = 1.4;
/** 足場の上面の高さは 0。水面 */
export const WATER_Y = -1.8;
/** 足場の幅（見た目用） */
export const STAGE_WIDTH = 2.8;
/** 竹刀を持つ手の位置（自分の座標）。ふだんと受け。アバターの頭が大きいので、頭より前に出す */
export const HAND: Vec3 = [0.36, 1.85, -1.15];
export const GUARD_HAND: Vec3 = [0, 2.55, -1.3];
/** 受けのときは竹刀を軸に沿って手前へずらし、まん中を持つ */
export const GUARD_SHIFT = 1.2;
/** 竹刀の当たる部分（握りの中心からの距離） */
export const BLADE_FROM = 0.45;
export const BLADE_TO = 2.6;
/** 竹刀の太さ（当たりの半径の和に使う） */
const BLADE_R = 0.1;
/** 頭（球）と胴（カプセル） */
export const HEAD: Vec3 = [0, 3.2, 0];
export const HEAD_R = 0.95;
const BODY_A: Vec3 = [0, 0.9, 0];
const BODY_B: Vec3 = [0, 2.3, 0];
const BODY_R = 0.7;

/** 攻撃になる振りの速さ（刀の向きの角速度、ラジアン/秒。約 230°/秒） */
export const SWING_MIN = 4;
/** 攻撃になるのに要る、速く回し始めてから（向きを返したらそこから）の角度 */
export const SWING_ARC_DEG = 40;
export const KNOCK = 0.8;
export const KNOCK_STAGGER = 2.2;
export const STAGGER_S = 1.6;
const HIT_COOLDOWN = 0.45;
const HITSTUN = 0.35;
const BLOCK_PUSH = 0.18;
const CLASH_PUSH = 0.3;
const CLASH_COOLDOWN = 0.35;
export const PERFECT_DEG = 60;
export const PASS_DEG = 25;
const SUBSTEPS = 8;
const GRAVITY = 14;

export interface Fighter {
  side: Side;
  /** 足場の中心から自分の側の端へ向かう距離（大きいほど押し込まれている）。target へなめらかに寄せる */
  pos: number;
  target: number;
  /** 最後に届いたスマホの向き（基底から） */
  q: Quat;
  /** 刀の先の向き（受けの前後を捨てた後。自分の座標） */
  dir: Vec3;
  /** 握りの中心（自分の座標） */
  grip: Vec3;
  /** 前の計算のときの dir / grip（振りの範囲） */
  prevDir: Vec3;
  prevGrip: Vec3;
  /** 受けを押しているか・見た目の受けの度合い（0〜1） */
  guard: boolean;
  guardBlend: number;
  /** 振りの速さ（ラジアン/秒）と、それを測ったスマホの時刻 */
  swing: number;
  /** 速く回し始めた（または回す向きを返した）ときの刀の向きと、回している軸。遅くなったら null */
  swingFrom: Vec3 | null;
  swingAxis: Vec3 | null;
  lastSampleAt: number | null;
  /** 基底を取った回数（スマホから。変わったら前の向きとは比べない） */
  base: number | null;
  /** 振りの速さを測った親機の時刻（古ければ止まっているとみなす） */
  swingAt: number;
  cooldown: number;
  hitstun: number;
  stagger: number;
  /** 落ちている（落ち始めてからの秒数）。null なら足場の上 */
  falling: number | null;
  y: number;
  splashed: boolean;
  /** 最後に打たれた・受けた時刻（見た目の揺れ用） */
  hurtAt: number;
  hits: number;
  perfects: number;
}

export type FightEvent =
  | { type: "hit"; by: Side; to: Side; part: "head" | "body"; staggered: boolean; through: boolean; at: Vec3 }
  | { type: "block"; by: Side; from: Side; perfect: boolean; at: Vec3 }
  | { type: "clash"; at: Vec3 }
  | { type: "fall"; who: Side }
  | { type: "splash"; who: Side; at: Vec3 };

export interface FightOptions {
  /** 足場の半分の長さ */
  halfLength: number;
  /** 1 本の制限時間（秒） */
  timeLimit: number;
}

export class Fight {
  readonly fighters: [Fighter, Fighter];
  /** 経過時間（秒） */
  time = 0;
  /** 動けるか（カウントダウン中・決着の後は false。刀の向きと見た目だけ動く） */
  active = false;
  /** 決着（落ちた・時間切れ）。null なら続いている。"draw" は時間切れで同じ位置 */
  winner: Side | "draw" | null = null;
  reason: "fall" | "time" | null = null;

  constructor(readonly opts: FightOptions) {
    this.fighters = [newFighter(0), newFighter(1)];
  }

  get timeLeft(): number {
    return Math.max(0, this.opts.timeLimit - this.time);
  }

  /** スマホの向き。at はスマホの時刻（ms）。now は親機の時刻（ms）。base は基底を取った回数（分かれば） */
  setMotion(s: Side, q: Quat, at: number, now: number, base?: number): void {
    const f = this.fighters[s];
    if (f.lastSampleAt != null && at <= f.lastSampleAt) return; // 古い・重複（input チャネルは順序が入れ替わる）
    const raw = bladeDir(q, false, null);
    const sameBase = base == null || f.base == null || base === f.base;
    if (base != null) f.base = base;
    if (!sameBase) f.swing = 0;
    else if (f.lastSampleAt != null) {
      const dt = Math.max(0.008, (at - f.lastSampleAt) / 1000);
      const prev = bladeDir(f.q, false, null);
      const a = angle(prev, raw);
      // 100ms 以上あいた・1 回で 75° 以上飛んだ（構え直した）なら、速さは測れない（止まっていたとみなす）
      f.swing = at - f.lastSampleAt > 100 || a > 75 * (Math.PI / 180) ? 0 : a / dt;
      f.swingAt = now;
      if (f.swing >= SWING_MIN) {
        const axis = cross(prev, raw);
        // 速くなり始めた・回す向きを返した（揺らした）なら、そこから測り直す
        if (!f.swingFrom || !f.swingAxis || dot(axis, f.swingAxis) < 0) f.swingFrom = prev;
        f.swingAxis = axis;
      }
    }
    if (f.swing < SWING_MIN) f.swingFrom = f.swingAxis = null;
    f.q = q;
    f.lastSampleAt = at;
  }

  setGuard(s: Side, on: boolean): void {
    this.fighters[s].guard = on;
  }

  /** 受けの構えをすぐに完成させる（CPU 用。人はスマホの画面を押してから 0.06 秒ほどかかる） */
  snapGuard(s: Side): void {
    this.fighters[s].guardBlend = 1;
  }

  /** 構え直し（基底を取り直した）：振りの速さを測り直す */
  resetMotion(s: Side): void {
    const f = this.fighters[s];
    f.lastSampleAt = null;
    f.swing = 0;
    f.swingFrom = f.swingAxis = null;
  }

  /** dt 秒進める。now は親機の時刻（ms） */
  step(dt: number, now: number): FightEvent[] {
    const ev: FightEvent[] = [];
    dt = Math.min(dt, 0.05);
    for (const f of this.fighters) this.updateFighter(f, dt, now);
    if (this.active && this.winner == null) {
      this.time += dt;
      this.walk(dt);
      this.combat(ev, now);
    }
    for (const f of this.fighters) this.updatePosition(f, dt, ev);
    if (this.active && this.winner == null && this.time >= this.opts.timeLimit) {
      const [a, b] = this.fighters;
      this.winner = Math.abs(a.target - b.target) < 0.05 ? "draw" : a.target < b.target ? 0 : 1;
      this.reason = "time";
    }
    return ev;
  }

  private updateFighter(f: Fighter, dt: number, now: number): void {
    f.cooldown = Math.max(0, f.cooldown - dt);
    f.hitstun = Math.max(0, f.hitstun - dt);
    f.stagger = Math.max(0, f.stagger - dt);
    if (now - f.swingAt > 120) {
      f.swing = 0;
      f.swingFrom = f.swingAxis = null;
    }
    const g = f.guard && f.falling == null;
    f.guardBlend += (g ? 1 : -1) * dt * 8;
    f.guardBlend = Math.min(1, Math.max(0, f.guardBlend));
    f.prevDir = f.dir;
    f.prevGrip = f.grip;
    f.dir = bladeDir(f.q, g, f.dir);
    f.grip = gripOf(f.dir, f.guardBlend);
  }

  /** 間合いが空いていたら、2 人とも前へ歩く */
  private walk(dt: number): void {
    const [a, b] = this.fighters;
    if (a.falling != null || b.falling != null) return;
    const over = a.target + b.target - GAP;
    if (over <= 0.01) return;
    const d = Math.min(WALK_SPEED * dt, over / 2);
    a.target -= d;
    b.target -= d;
  }

  private updatePosition(f: Fighter, dt: number, ev: FightEvent[]): void {
    if (f.falling == null) {
      f.pos += (f.target - f.pos) * (1 - Math.exp(-dt * 12));
      if (f.pos > this.opts.halfLength + 0.25) {
        f.falling = 0;
        ev.push({ type: "fall", who: f.side });
        if (this.winner == null) {
          this.winner = (1 - f.side) as Side;
          this.reason = "fall";
        }
      }
      return;
    }
    // 落ちる：後ろへ流れながら水へ
    f.falling += dt;
    f.pos += dt * 1.6;
    f.target = f.pos;
    // 水に沈んだら止める（落ちた人のカメラが水の下に入らないよう）
    f.y = Math.max(WATER_Y - 2.4, -0.5 * GRAVITY * f.falling * f.falling);
    if (!f.splashed && f.y < WATER_Y) {
      f.splashed = true;
      ev.push({ type: "splash", who: f.side, at: toWorld(f, [0, WATER_Y, 0]) });
    }
  }

  private combat(ev: FightEvent[], now: number): void {
    const [a, b] = this.fighters;
    if (a.falling != null || b.falling != null) return;
    // 竹刀どうしがぶつかった（どちらも攻め）
    if (a.guardBlend < 0.5 && b.guardBlend < 0.5 && a.cooldown <= 0 && b.cooldown <= 0 && (canSwing(a) || canSwing(b))) {
      const sa = bladeWorld(a, a.grip, a.dir), sb = bladeWorld(b, b.grip, b.dir);
      const c = segSeg(sa[0], sa[1], sb[0], sb[1]);
      if (c.dist < BLADE_R * 2 + 0.04) {
        for (const f of this.fighters) {
          f.cooldown = CLASH_COOLDOWN;
          f.target += CLASH_PUSH;
          f.hurtAt = now;
        }
        ev.push({ type: "clash", at: c.mid });
        return;
      }
    }
    const hits: FightEvent[] = [];
    for (const att of this.fighters) {
      const def = this.fighters[1 - att.side];
      if (!canAttack(att)) continue;
      const e = this.sweep(att, def, now);
      if (e) hits.push(e);
    }
    ev.push(...hits);
  }

  /** 攻める側の刀が、前の計算から今までに通った範囲で、相手（または相手の受け）に当たったか */
  private sweep(att: Fighter, def: Fighter, now: number): FightEvent | null {
    const guarding = def.guardBlend > 0.5 && def.stagger <= 0;
    const guardSeg = guarding ? bladeWorld(def, def.grip, def.dir) : null;
    const head = toWorld(def, HEAD), bodyA = toWorld(def, BODY_A), bodyB = toWorld(def, BODY_B);
    for (let i = 1; i <= SUBSTEPS; i++) {
      const t = i / SUBSTEPS;
      const dir = nlerp(att.prevDir, att.dir, t);
      const grip = lerp(att.prevGrip, att.grip, t);
      const [p, q] = bladeWorld(att, grip, dir);
      // 振りの面の向き（前の向きと今の向きの外積）
      const swingN = cross(dirToWorld(att, att.prevDir), dirToWorld(att, att.dir));
      // 受けの竹刀に当たった
      if (guardSeg) {
        const c = segSeg(p, q, guardSeg[0], guardSeg[1]);
        if (c.dist < BLADE_R * 2 + 0.08) return this.blocked(att, def, swingN, dirToWorld(def, def.dir), c.mid, now, false);
      }
      // 頭・胴に当たった
      const dh = segPoint(p, q, head);
      const cb = segSeg(p, q, bodyA, bodyB);
      const part = dh.dist < HEAD_R + BLADE_R ? "head" : cb.dist < BODY_R + BLADE_R ? "body" : null;
      if (!part) continue;
      const at = part === "head" ? dh.point : cb.p;
      if (guardSeg) {
        const r = this.blocked(att, def, swingN, dirToWorld(def, def.dir), at, now, true);
        if (r) return r;
      }
      return this.hit(att, def, part, at, now, !!guardSeg);
    }
    return null;
  }

  /** 受けた。through（体に届いた後の判定）で平行に近ければ null（受けそこない） */
  private blocked(att: Fighter, def: Fighter, swingN: Vec3, defDir: Vec3, at: Vec3, now: number, through: boolean): FightEvent | null {
    const deg = blockAngle(swingN, defDir);
    if (through && deg != null && deg <= PASS_DEG) return null;
    const perfect = deg != null && deg >= PERFECT_DEG;
    att.cooldown = HIT_COOLDOWN;
    att.hurtAt = now;
    def.hurtAt = now;
    if (perfect) {
      att.stagger = STAGGER_S;
      att.target += BLOCK_PUSH * 2;
      def.perfects++;
    } else {
      att.target += BLOCK_PUSH;
      def.target += BLOCK_PUSH;
    }
    return { type: "block", by: def.side, from: att.side, perfect, at };
  }

  private hit(att: Fighter, def: Fighter, part: "head" | "body", at: Vec3, now: number, through: boolean): FightEvent {
    const staggered = def.stagger > 0;
    const k = staggered ? KNOCK_STAGGER : KNOCK;
    def.target += k;
    att.target -= k;
    def.stagger = 0;
    def.hitstun = HITSTUN;
    def.hurtAt = now;
    att.cooldown = HIT_COOLDOWN;
    att.hits++;
    return { type: "hit", by: att.side, to: def.side, part, staggered, through, at };
  }

  /** 竹刀（当たる部分）の両端（世界の座標）。見た目にも使う */
  blade(s: Side): [Vec3, Vec3] {
    const f = this.fighters[s];
    return bladeWorld(f, f.grip, f.dir);
  }
}

function newFighter(side: Side): Fighter {
  const dir: Vec3 = [0, 1, 0];
  const grip = gripOf(dir, 0);
  return {
    side,
    pos: GAP / 2,
    target: GAP / 2,
    q: [0, 0, 0, 1],
    dir,
    grip,
    prevDir: dir,
    prevGrip: grip,
    guard: false,
    guardBlend: 0,
    swing: 0,
    swingFrom: null,
    swingAxis: null,
    lastSampleAt: null,
    base: null,
    swingAt: -Infinity,
    cooldown: 0,
    hitstun: 0,
    stagger: 0,
    falling: null,
    y: 0,
    splashed: false,
    hurtAt: -Infinity,
    hits: 0,
    perfects: 0,
  };
}

/** 速く回し始めて（向きを返してから）今までに回した角度（度）。速くなければ 0 */
export function swingArcDeg(f: Pick<Fighter, "swing" | "swingFrom" | "q">): number {
  if (f.swing < SWING_MIN || f.swingFrom == null) return 0;
  return (angle(f.swingFrom, bladeDir(f.q, false, null)) * 180) / Math.PI;
}

/** 攻撃になる振りをしている（速く、同じ向きへ SWING_ARC_DEG 以上回した） */
export function canSwing(f: Pick<Fighter, "swing" | "swingFrom" | "q">): boolean {
  return swingArcDeg(f) >= SWING_ARC_DEG;
}

function canAttack(f: Fighter): boolean {
  return canSwing(f) && f.guardBlend < 0.5 && f.cooldown <= 0 && f.hitstun <= 0 && f.stagger <= 0 && f.falling == null;
}

// ---------------------------------------------------------------- 竹刀の向きと位置

/** スマホの向き → 刀の先の向き（自分の座標）。受けのときは前後の成分を捨てる（ほぼ真正面なら前の向きを使う） */
export function bladeDir(q: Quat, guard: boolean, prev: Vec3 | null): Vec3 {
  const d = rotate(q, [0, 1, 0]);
  if (!guard) return norm(d);
  const l = Math.hypot(d[0], d[1]);
  if (l < 0.25) {
    if (prev && Math.hypot(prev[0], prev[1]) > 0.5) return norm([prev[0], prev[1], 0]);
    return [0, 1, 0];
  }
  return [d[0] / l, d[1] / l, 0];
}

/** 握りの中心（自分の座標）。受けのときは手を顔の前へ上げ、竹刀のまん中を持つ */
export function gripOf(dir: Vec3, guardBlend: number): Vec3 {
  const hand = lerp(HAND, GUARD_HAND, guardBlend);
  return [hand[0] - dir[0] * GUARD_SHIFT * guardBlend, hand[1] - dir[1] * GUARD_SHIFT * guardBlend, hand[2] - dir[2] * GUARD_SHIFT * guardBlend];
}

/** 自分の座標 → 世界の座標。0 の人は +z 側にいて -z を向く。1 の人は -z 側にいて +z を向く（y 軸まわりに 180°） */
export function toWorld(f: Pick<Fighter, "side" | "pos" | "y">, v: Vec3): Vec3 {
  const s = f.side === 0 ? 1 : -1;
  return [s * v[0], v[1] + f.y, s * (v[2] + f.pos)];
}

/** 向き（位置を足さない）を自分の座標 → 世界の座標へ。y 軸まわりの 180° なので、世界 → 自分の座標も同じ式 */
export function dirToWorld(f: Pick<Fighter, "side">, v: Vec3): Vec3 {
  const s = f.side === 0 ? 1 : -1;
  return [s * v[0], v[1], s * v[2]];
}

function bladeWorld(f: Fighter, grip: Vec3, dir: Vec3): [Vec3, Vec3] {
  return [toWorld(f, add(grip, scale(dir, BLADE_FROM))), toWorld(f, add(grip, scale(dir, BLADE_TO)))];
}

/**
 * 受けの竹刀と振りの面の角度（度。0〜90）。swingN は振りの面の法線（前の刀の向き × 今の向き）。
 * 90 なら振りに直角（縦の振りを横の竹刀で受けた）、0 なら振りの面に沿っている（平行）。
 * 振りがほとんど回っていない（突き・押し）なら null（角度は決めない＝ふつうの受け）
 */
export function blockAngle(swingN: Vec3, guard: Vec3): number | null {
  const ln = Math.hypot(...swingN), lg = Math.hypot(...guard);
  if (ln < 1e-4 || lg < 1e-6) return null;
  const s = Math.abs(dot(swingN, guard)) / (ln * lg);
  return (Math.asin(Math.min(1, s)) * 180) / Math.PI;
}

// ---------------------------------------------------------------- ベクトル

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function scale(a: Vec3, k: number): Vec3 {
  return [a[0] * k, a[1] * k, a[2] * k];
}
export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
export function norm(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}
export function lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
export function nlerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return norm(lerp(a, b, t));
}
function angle(a: Vec3, b: Vec3): number {
  return Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
}

/** 線分と点の最短距離 */
export function segPoint(p: Vec3, q: Vec3, x: Vec3): { dist: number; point: Vec3 } {
  const d = sub(q, p);
  const t = Math.max(0, Math.min(1, dot(sub(x, p), d) / (dot(d, d) || 1)));
  const point = add(p, scale(d, t));
  return { dist: Math.hypot(...sub(x, point)), point };
}

/** 2 本の線分の最短距離（p は 1 本目の上の最も近い点、mid は 2 点の中点） */
export function segSeg(p1: Vec3, q1: Vec3, p2: Vec3, q2: Vec3): { dist: number; p: Vec3; mid: Vec3 } {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
  let s: number, t: number;
  if (a < 1e-9 && e < 1e-9) (s = 0), (t = 0);
  else if (a < 1e-9) (s = 0), (t = clamp01(f / e));
  else {
    const c = dot(d1, r);
    if (e < 1e-9) (t = 0), (s = clamp01(-c / a));
    else {
      const b = dot(d1, d2), den = a * e - b * b;
      s = den > 1e-9 ? clamp01((b * f - c * e) / den) : 0;
      t = (b * s + f) / e;
      if (t < 0) (t = 0), (s = clamp01(-c / a));
      else if (t > 1) (t = 1), (s = clamp01((b - c) / a));
    }
  }
  const c1 = add(p1, scale(d1, s)), c2 = add(p2, scale(d2, t));
  return { dist: Math.hypot(...sub(c1, c2)), p: c1, mid: scale(add(c1, c2), 0.5) };
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}
