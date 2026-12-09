// チャンバラの CPU（コントローラの代わりに、竹刀の向きと受けを Fight に入れる）。DOM を使わない。
//
//   攻め：少し間をあけて、振りかぶって（ゆっくり。見て受けられるように）→ 速く振る → 構えに戻る。
//         縦の振り下ろし・右から・左からの払いをまぜる。相手がよろめいたら打ちに行く。
//         つよい CPU は、相手が受けていると、その受けを抜ける向き（受けと平行）で振る。
//         鬼つよ は、振りかぶった向きと違う向きから振る（フェイント）こともある
//   受け：相手の振りを見て、その振りの面に直角に竹刀を構える（反応の確率・遅れ・角度のぶれは強さで変える）
import { cross, swingArcDeg, dirToWorld, nlerp, norm, type Fight, type Fighter, type Side, type Vec3 } from "./fight";
import { shortestArc } from "../../core/util/motion";

export type CpuLevel = "easy" | "normal" | "hard" | "oni";

export const CPU_LEVELS: readonly CpuLevel[] = ["easy", "normal", "hard", "oni"];
export const CPU_LEVEL_LABEL: Record<CpuLevel, string> = { easy: "よわい", normal: "ふつう", hard: "つよい", oni: "鬼つよ" };

interface LevelSpec {
  /** 相手の振りに受けで反応する確率と、反応までの秒数 */
  react: number;
  delay: number;
  /** 受けの角度のぶれ（度） */
  aimNoise: number;
  /** 攻めの間隔（秒） */
  gap: [number, number];
  /** 振りかぶる時間（秒）と、振りかぶりの最高速（度/秒。攻撃になる SWING_MIN ≒ 229 より少し下）、振りの速さ（度/秒） */
  windup: number;
  windupSpeed: number;
  speed: number;
  /** 振った後に構えへ戻る時間・受けを解くまでの時間（秒） */
  recover: number;
  release: number;
  /** 振りかぶった後、別の向きから振り直す（フェイント）確率 */
  feint: number;
  /** 振りかぶりの終わりに相手の受けを見直し、受けを抜ける向きへ振り直す */
  adapt: boolean;
  /** フェイント・振り直しで構えを移す速さ（最高速、度/秒）。横へ逃がすので、相手には当たらない */
  switchSpeed: number;
  /** 相手がよろめいたら打ちに行く確率 */
  punish: number;
  /** 相手の受けを抜ける向きで振る確率 */
  exploit: number;
}

const LEVELS: Record<CpuLevel, LevelSpec> = {
  easy: { react: 0.25, delay: 0.12, aimNoise: 45, gap: [1.8, 3.4], windup: 0.6, windupSpeed: 210, speed: 480, recover: 0.4, release: 0.35, feint: 0, adapt: false, switchSpeed: 210, punish: 0.25, exploit: 0 },
  normal: { react: 0.55, delay: 0.04, aimNoise: 25, gap: [1.1, 2.4], windup: 0.45, windupSpeed: 210, speed: 620, recover: 0.4, release: 0.35, feint: 0, adapt: false, switchSpeed: 210, punish: 0.6, exploit: 0.35 },
  hard: { react: 0.85, delay: 0, aimNoise: 10, gap: [0.7, 1.6], windup: 0.32, windupSpeed: 210, speed: 780, recover: 0.4, release: 0.35, feint: 0, adapt: false, switchSpeed: 210, punish: 0.95, exploit: 0.8 },
  // 鬼つよ：ほぼ必ず直角に受け、振りかぶりは攻撃にならない限界の速さ、フェイントあり、受けは必ず抜きに来る
  oni: { react: 0.97, delay: 0, aimNoise: 4, gap: [0.35, 0.9], windup: 0.16, windupSpeed: 210, speed: 950, recover: 0.18, release: 0.2, feint: 0.35, adapt: true, switchSpeed: 650, punish: 1, exploit: 1 },
};

const D = Math.PI / 180;
/** 構え：少し前に倒す */
const STANCE: Vec3 = [0, Math.cos(25 * D), -Math.sin(25 * D)];

type Swing = "down" | "fromRight" | "fromLeft";

type Action =
  | { kind: "idle" }
  | { kind: "windup"; from: Vec3; to: Vec3; t: number; dur: number; swing: Swing; feinted: boolean }
  | { kind: "swing"; path: (k: number) => Vec3; t: number; dur: number }
  | { kind: "recover"; from: Vec3; t: number; dur: number }
  | { kind: "guard"; dir: Vec3; release: number | null };

/** 相手の振りとみなす、速く回した角度（度）。小刻みに揺らしているだけなら受けない */
const WATCH_ARC = 20;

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
  /** 受けを解いて攻めに出た（この振りが終わるまで受けない） */
  private commit = false;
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

  /** 相手（振りかぶりの終わりに受けを見るため） */
  private opp: Fighter | null = null;

  /** 毎フレーム、fight.step の前に呼ぶ。now は親機の時刻（ms） */
  update(fight: Fight, dt: number, now: number): void {
    this.t += dt;
    this.opp = fight.fighters[1 - this.side];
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
    const swinging = swingArcDeg(opp) >= WATCH_ARC && opp.guardBlend < 0.5 && opp.stagger <= 0 && opp.hitstun <= 0;
    this.seen = swinging ? this.seen + 1 : 0;
    if (swinging && !this.watching) {
      this.watching = true;
      // 自分が振っている途中・よろめき中は受けられない
      const busy = this.action.kind === "swing" || this.commit || me.stagger > 0;
      this.guardAt = !busy && this.rand() < this.spec.react ? this.t + this.spec.delay : null;
    }
    if (!swinging && this.watching) {
      this.watching = false;
      this.guardAt = null;
      if (this.action.kind === "guard") this.action.release = this.t + this.spec.release;
    }
    if (this.guardAt != null && this.t >= this.guardAt && this.seen >= 2) {
      this.guardAt = null;
      if (me.stagger > 0) return;
      // 相手の振りの面の法線を自分の座標で見て、その向きに竹刀を構える（前後は使わない）
      const n = norm(dirToWorld(me, dirToWorld(opp, cross(opp.prevDir, opp.dir))));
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
        return;
      }
      // 攻める時間を過ぎても、相手が小刻みに揺らしているだけなら、受けを解いて攻める（受けたまま止まらない）
      const overdue = this.nextAttack != null && this.t >= this.nextAttack + 0.6;
      if (!overdue || swingArcDeg(opp) >= WATCH_ARC) return;
      fight.setGuard(this.side, false);
      this.action = { kind: "idle" };
      this.commit = true;
    }
    if (a.kind === "recover") this.commit = false;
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
    this.action = { kind: "windup", from: this.dir, to: start, t: 0, dur: this.windupTime(start, punish ? this.spec.windup * 0.5 : this.spec.windup), swing, feinted: false };
  }

  /** 振りかぶりの時間：攻撃にならない速さ（いちばん速い所で windupSpeed 以下。ease の最高速は平均の 1.5 倍）で */
  private windupTime(to: Vec3, min: number): number {
    return Math.max(min, (angleDeg(this.dir, to) * 1.5) / this.spec.windupSpeed);
  }

  private chooseSwing(fight: Fight): Swing {
    const opp = fight.fighters[1 - this.side];
    // 受けている相手には、受けと平行な振り（抜ける）。横の受けには横の払い、縦の受けには振り下ろし
    if (opp.guard && this.rand() < this.spec.exploit) return parallelTo(opp.dir, this.rand);
    const side: Swing = this.rand() < 0.5 ? "fromRight" : "fromLeft";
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
        this.dir = slerp(a.from, a.to, ease(Math.min(1, a.t / a.dur)));
        if (a.t >= a.dur) {
          // 振りかぶりを見て受けを合わせてきたら、その受けを抜ける向き（受けと平行）へ振り直す
          const read = this.spec.adapt && !a.feinted && this.opp?.guard ? parallelTo(this.opp.dir, this.rand) : null;
          // フェイント：別の向きの振りかぶりへ移ってから振る
          if ((read && read !== a.swing && !sameAxis(read, a.swing)) || (!read && !a.feinted && this.spec.feint > 0 && this.rand() < this.spec.feint)) {
            const others = (["down", "fromRight", "fromLeft"] as Swing[]).filter((s) => s !== a.swing);
            const swing = read ?? others[Math.floor(this.rand() * others.length)];
            const to = swingPath(swing)(0);
            this.action = { kind: "windup", from: this.dir, to, t: 0, dur: Math.max(0.1, (angleDeg(this.dir, to) * 1.5) / this.spec.switchSpeed), swing, feinted: true };
            return;
          }
          const path = swingPath(a.swing);
          const deg = a.swing === "down" ? 110 : 140;
          this.action = { kind: "swing", path, t: 0, dur: deg / this.spec.speed };
        }
        return;
      case "swing":
        a.t += dt;
        this.dir = a.path(Math.min(1, a.t / a.dur));
        if (a.t >= a.dur) this.action = { kind: "recover", from: this.dir, t: 0, dur: this.spec.recover };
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

/** 受けの竹刀（相手の座標。前後は 0）と平行になる振り＝受けを抜ける振り */
function parallelTo(guard: Vec3, rand: () => number): Swing {
  if (Math.abs(guard[0]) > Math.abs(guard[1])) return rand() < 0.5 ? "fromRight" : "fromLeft";
  return "down";
}

/** どちらも横の払い（向きが違うだけ）なら、振り直さなくても受けを抜ける */
function sameAxis(a: Swing, b: Swing): boolean {
  return a !== "down" && b !== "down";
}

/** 一定の角速度で回す補間（nlerp は大きな角度だと中ほどで速くなる） */
function slerp(a: Vec3, b: Vec3, t: number): Vec3 {
  const c = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const th = Math.acos(c);
  if (th < 1e-4 || th > Math.PI - 1e-3) return nlerp(a, b, t);
  const s = Math.sin(th), ka = Math.sin((1 - t) * th) / s, kb = Math.sin(t * th) / s;
  return norm([a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb]);
}

function angleDeg(a: Vec3, b: Vec3): number {
  return Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) / D;
}

function ease(k: number): number {
  return k * k * (3 - 2 * k);
}
