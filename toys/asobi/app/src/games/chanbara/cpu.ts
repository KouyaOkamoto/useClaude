// チャンバラの CPU（コントローラの代わりに、竹刀の向きと受けを Fight に入れる）。DOM を使わない。
//
//   攻め：少し間をあけて、振りかぶって（ゆっくり。見て受けられるように）→ 速く振る → 構えに戻る。
//         縦の振り下ろし・右から・左からの払いをまぜる。相手がよろめいたら打ちに行く。
//         つよい CPU は、相手が受けていると、その受けを抜ける向き（受けと平行）で振る
//   受け：相手の振りを見て、その振りの面に直角に竹刀を構える（反応の確率・遅れ・角度のぶれは強さで変える）
import { SWING_MIN, cross, dirToWorld, nlerp, norm, type Fight, type Side, type Vec3 } from "./fight";
import { shortestArc } from "../../core/util/motion";

export type CpuLevel = "easy" | "normal" | "hard";

export const CPU_LEVEL_LABEL: Record<CpuLevel, string> = { easy: "よわい", normal: "ふつう", hard: "つよい" };

interface LevelSpec {
  /** 相手の振りに受けで反応する確率と、反応までの秒数 */
  react: number;
  delay: number;
  /** 受けの角度のぶれ（度） */
  aimNoise: number;
  /** 攻めの間隔（秒） */
  gap: [number, number];
  /** 振りかぶる時間（秒）と、振りの速さ（度/秒） */
  windup: number;
  speed: number;
  /** 相手がよろめいたら打ちに行く確率 */
  punish: number;
  /** 相手の受けを抜ける向きで振る確率 */
  exploit: number;
}

const LEVELS: Record<CpuLevel, LevelSpec> = {
  easy: { react: 0.25, delay: 0.12, aimNoise: 45, gap: [1.8, 3.4], windup: 0.6, speed: 480, punish: 0.25, exploit: 0 },
  normal: { react: 0.55, delay: 0.04, aimNoise: 25, gap: [1.1, 2.4], windup: 0.45, speed: 620, punish: 0.6, exploit: 0.35 },
  hard: { react: 0.85, delay: 0, aimNoise: 10, gap: [0.7, 1.6], windup: 0.32, speed: 780, punish: 0.95, exploit: 0.8 },
};

const D = Math.PI / 180;
/** 構え：少し前に倒す */
const STANCE: Vec3 = [0, Math.cos(25 * D), -Math.sin(25 * D)];

type Swing = "down" | "fromRight" | "fromLeft";

type Action =
  | { kind: "idle" }
  | { kind: "windup"; from: Vec3; to: Vec3; t: number; dur: number; swing: Swing }
  | { kind: "swing"; path: (k: number) => Vec3; t: number; dur: number }
  | { kind: "recover"; from: Vec3; t: number; dur: number }
  | { kind: "guard"; dir: Vec3; release: number | null };

export class Cpu {
  readonly spec: LevelSpec;
  dir: Vec3 = STANCE;
  action: Action = { kind: "idle" };
  private nextAttack: number | null = null;
  /** 相手の振りに反応すると決めた時刻（null なら未定）。同じ振りに何度も判定しない */
  private guardAt: number | null = null;
  private watching = false;
  /** 相手の振りを見ているフレームの数（振りの向きは 2 フレーム目から分かる） */
  private seen = 0;
  private punishDecided = false;
  private lastAt = 0;
  /** 試合の時間（秒） */
  private t = 0;

  constructor(
    readonly side: Side,
    readonly level: CpuLevel,
    private readonly rand: () => number = Math.random,
  ) {
    this.spec = LEVELS[level];
  }

  /** 毎フレーム、fight.step の前に呼ぶ。now は親機の時刻（ms） */
  update(fight: Fight, dt: number, now: number): void {
    this.t += dt;
    const me = fight.fighters[this.side];
    const live = fight.active && fight.winner == null && me.falling == null;
    if (!live) {
      this.action = { kind: "idle" };
      this.nextAttack = null;
      fight.setGuard(this.side, false);
    } else {
      if (this.nextAttack == null) this.nextAttack = this.t + this.between();
      this.watch(fight);
      this.act(fight);
    }
    this.advance(dt);
    // スマホと同じように、向きを入れる（時刻は増やし続ける）
    this.lastAt = Math.max(now, this.lastAt + 1);
    fight.setMotion(this.side, shortestArc([0, 1, 0], this.dir), this.lastAt, now);
  }

  private between(): number {
    const [a, b] = this.spec.gap;
    return a + this.rand() * (b - a);
  }

  /** 相手の振りを見て受ける */
  private watch(fight: Fight): void {
    const me = fight.fighters[this.side];
    const opp = fight.fighters[1 - this.side];
    const swinging = opp.swing >= SWING_MIN && opp.guardBlend < 0.5 && opp.stagger <= 0 && opp.hitstun <= 0;
    this.seen = swinging ? this.seen + 1 : 0;
    if (swinging && !this.watching) {
      this.watching = true;
      // 自分が振っている途中・よろめき中は受けられない
      const busy = this.action.kind === "swing" || me.stagger > 0;
      this.guardAt = !busy && this.rand() < this.spec.react ? this.t + this.spec.delay : null;
    }
    if (!swinging && this.watching) {
      this.watching = false;
      this.guardAt = null;
      if (this.action.kind === "guard") this.action.release = this.t + 0.35;
    }
    if (this.guardAt != null && this.t >= this.guardAt && this.seen >= 2) {
      this.guardAt = null;
      if (me.stagger > 0) return;
      // 相手の振りの面の法線を自分の座標で見て、その向きに竹刀を構える（前後は使わない）
      const n = dirToWorld(me, dirToWorld(opp, cross(opp.prevDir, opp.dir)));
      let x = n[0], y = n[1];
      if (Math.hypot(x, y) < 0.2) (x = 1), (y = 0);
      if (y < 0 || (Math.abs(y) < 0.1 && x < 0)) (x = -x), (y = -y);
      const a = Math.atan2(x, y) + (this.rand() * 2 - 1) * this.spec.aimNoise * D;
      const dir: Vec3 = [Math.sin(a), Math.cos(a), 0];
      this.action = { kind: "guard", dir, release: null };
      this.dir = dir;
      fight.setGuard(this.side, true);
      fight.snapGuard(this.side);
    }
  }

  /** 攻め・受けの解除 */
  private act(fight: Fight): void {
    const me = fight.fighters[this.side];
    const opp = fight.fighters[1 - this.side];
    const a = this.action;
    if (a.kind === "guard") {
      if (a.release != null && this.t >= a.release) {
        fight.setGuard(this.side, false);
        this.action = { kind: "recover", from: this.dir, t: 0, dur: 0.25 };
      }
      return;
    }
    if (a.kind !== "idle" || me.stagger > 0 || me.hitstun > 0) return;
    // 相手がよろめいたら（よろめきごとに 1 回だけ決める）打ちに行く
    if (opp.stagger <= 0) this.punishDecided = false;
    let punish = false;
    if (opp.stagger > 0.4 && !this.punishDecided) {
      this.punishDecided = true;
      punish = this.rand() < this.spec.punish;
    }
    if (!punish && this.t < (this.nextAttack ?? Infinity)) return;
    this.nextAttack = this.t + this.between();
    const swing = this.chooseSwing(fight);
    const start = swingPath(swing)(0);
    // 振りかぶりは攻撃にならない速さ（150°/秒以下）で
    const slow = angleDeg(this.dir, start) / 150;
    this.action = { kind: "windup", from: this.dir, to: start, t: 0, dur: Math.max(slow, punish ? this.spec.windup * 0.5 : this.spec.windup), swing };
  }

  private chooseSwing(fight: Fight): Swing {
    const opp = fight.fighters[1 - this.side];
    const side: Swing = this.rand() < 0.5 ? "fromRight" : "fromLeft";
    // 受けている相手には、受けと平行な振り（抜ける）。横の受けには横の払い、縦の受けには振り下ろし
    if (opp.guard && this.rand() < this.spec.exploit) return Math.abs(opp.dir[0]) > Math.abs(opp.dir[1]) ? side : "down";
    return this.rand() < 0.5 ? "down" : side;
  }

  private advance(dt: number): void {
    const a = this.action;
    switch (a.kind) {
      case "idle": {
        // 構えたまま少しゆらす（ゆっくり。攻撃にはならない）
        const w = Math.sin(this.t * 1.7) * 6 * D;
        this.dir = norm([Math.sin(w) * 0.4, STANCE[1], STANCE[2]]);
        return;
      }
      case "windup":
        a.t += dt;
        this.dir = nlerp(a.from, a.to, ease(Math.min(1, a.t / a.dur)));
        if (a.t >= a.dur) {
          const path = swingPath(a.swing);
          const deg = a.swing === "down" ? 110 : 140;
          this.action = { kind: "swing", path, t: 0, dur: deg / this.spec.speed };
        }
        return;
      case "swing":
        a.t += dt;
        this.dir = a.path(Math.min(1, a.t / a.dur));
        if (a.t >= a.dur) this.action = { kind: "recover", from: this.dir, t: 0, dur: 0.4 };
        return;
      case "recover":
        a.t += dt;
        this.dir = nlerp(a.from, STANCE, ease(Math.min(1, a.t / a.dur)));
        if (a.t >= a.dur) this.action = { kind: "idle" };
        return;
      case "guard":
        this.dir = a.dir;
        return;
    }
  }
}

/** 振りの道筋（自分の座標。k は 0〜1） */
function swingPath(s: Swing): (k: number) => Vec3 {
  if (s === "down") {
    // 少し後ろに振りかぶった所から、前の下まで
    return (k) => {
      const a = (-15 + k * 110) * D;
      return [0, Math.cos(a), -Math.sin(a)];
    };
  }
  const from = s === "fromRight" ? 1 : -1;
  // 胴の高さで横に払う（右から左、または左から右）
  return (k) => {
    const a = from * (75 - k * 150) * D;
    return norm([Math.sin(a), 0.25, -Math.cos(a)]);
  };
}

function angleDeg(a: Vec3, b: Vec3): number {
  return Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) / D;
}

function ease(k: number): number {
  return k * k * (3 - 2 * k);
}
