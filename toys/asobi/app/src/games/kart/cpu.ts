// CPU の運転（DOM を使わないので単体テストできる）。毎フレーム、カートの入力（ハンドル・ドリフト・ニトロ）を決める。
//
//   ハンドル：少し先（速いほど遠く）の、自分の走る線（中心から lane m ずれた線）の点へ向ける。
//   走る線は、ゆっくり左右に揺らす（8 台が 1 本の線に並ばないように）。前のカートが近いと横へよける。
//   ドリフト：この先が強く曲がっていて速いとき、その向きへ。溜まって、曲がりが終わりかけたら離す。
//   ニトロ：燃料があり、この先がまっすぐなとき。
//   強さ：いちばん速い速さ（倍）・ハンドルの正確さ・ドリフトとニトロの使い方。
import { DRIFT_LEVELS, DRIFT_TURN_MAX, DRIFT_TURN_MIN, TURN_MAX, driftLevel, wrapAngle, type Race } from "./race";

/** ドリフトを始める、この先の曲がりに要る曲がる速さ（ラジアン/秒） */
const DRIFT_ON = 0.75;

export type CpuLevel = "easy" | "normal" | "hard" | "oni";
export const CPU_LEVELS: CpuLevel[] = ["easy", "normal", "hard", "oni"];
export const CPU_LEVEL_LABEL: Record<CpuLevel, string> = { easy: "よわい", normal: "ふつう", hard: "つよい", oni: "鬼つよ" };

interface LevelSpec {
  /** いちばん速い速さ（倍。1 で人と同じ）。速さの上限をこの割合で抑える */
  pace: number;
  /** ハンドルのふらつき（ラジアン） */
  wobble: number;
  drift: boolean;
  /** ドリフトをどの段まで溜めるか */
  driftTo: number;
  /** ニトロを使うか・使い始める燃料 */
  nitro: boolean;
  nitroAt: number;
  /** 線を揺らす幅（m） */
  laneSwing: number;
}

const LEVELS: Record<CpuLevel, LevelSpec> = {
  easy: { pace: 0.82, wobble: 0.12, drift: false, driftTo: 0, nitro: false, nitroAt: 1, laneSwing: 3.5 },
  normal: { pace: 0.9, wobble: 0.06, drift: true, driftTo: 1, nitro: true, nitroAt: 0.75, laneSwing: 3 },
  hard: { pace: 0.96, wobble: 0.03, drift: true, driftTo: 2, nitro: true, nitroAt: 0.45, laneSwing: 2.5 },
  oni: { pace: 1, wobble: 0.01, drift: true, driftTo: 3, nitro: true, nitroAt: 0.25, laneSwing: 2 },
};

export class KartCpu {
  readonly spec: LevelSpec;
  private phase: number;
  private t = 0;

  constructor(
    readonly kartId: number,
    readonly level: CpuLevel,
    rand: () => number = Math.random,
  ) {
    this.spec = LEVELS[level];
    this.phase = rand() * Math.PI * 2;
  }

  update(race: Race, dt: number): void {
    this.t += dt;
    const k = race.karts[this.kartId];
    k.pace = this.spec.pace;
    const tr = race.track;
    const s = ((k.progress % tr.length) + tr.length) % tr.length;
    const look = 9 + Math.max(0, k.speed) * 0.42;
    // 走る線：ゆっくり揺らす。この先の曲がりの内側へ寄せる
    const curve = tr.curveAhead(s, 40);
    let lane = Math.sin(this.t * 0.35 + this.phase) * this.spec.laneSwing;
    lane += Math.max(-1, Math.min(1, curve * 25)) * tr.width * 0.18;
    // 前のカートをよける
    for (const o of race.karts) {
      if (o === k) continue;
      const ahead = o.progress - k.progress;
      if (ahead > 0 && ahead < 14 && Math.abs(o.d - k.d) < 2.6) lane = o.d + (o.d > k.d ? -3.2 : 3.2);
    }
    lane = Math.max(-tr.width / 2 + 1.5, Math.min(tr.width / 2 - 1.5, lane));
    const target = tr.pos(s + look, lane);
    const want = Math.atan2(target[1] - k.p[1], target[0] - k.p[0]);
    let err = wrapAngle(want - k.heading) + Math.sin(this.t * 2.3 + this.phase) * this.spec.wobble;
    // 逆を向いていたら、大きく切る
    if (Math.abs(err) > Math.PI / 2) err = Math.sign(err) * Math.PI / 2;
    let steer = Math.max(-1, Math.min(1, err * 2.6));
    // ドリフト：この先の曲がりに要る曲がる速さ（速さ × 曲がり具合）が、ドリフトで曲がれる範囲のとき
    let drift = false;
    const need = (kk: number) => Math.abs(kk) * Math.max(0, k.speed);
    const sharp = tr.curveAhead(s + 2, 20);
    if (this.spec.drift) {
      if (k.drift !== 0) {
        const level = driftLevel(k.charge);
        const enough = level >= Math.min(this.spec.driftTo, DRIFT_LEVELS.length);
        // 曲がりが終わる・逆へ曲がる・内側の端に寄りすぎた・溜めたい段まで溜まって向きが合った → 離す
        const ending = need(sharp) < DRIFT_ON * 0.5 || Math.sign(sharp) !== k.drift;
        const edge = k.d * k.drift > tr.width / 2 - 0.8;
        drift = !(ending || edge || (enough && Math.abs(err) < 0.04 && need(sharp) < 1.1));
        // 要る曲がる速さ（この先の曲がり ＋ 向きのずれを直す分）から、ドリフトの切り方を逆に求める
        const wantYaw = k.speed * tr.curveAhead(s + 3, 8) * 0.9 + err * 3;
        const into = Math.max(0, Math.min(1, (wantYaw * k.drift - DRIFT_TURN_MIN) / (DRIFT_TURN_MAX - DRIFT_TURN_MIN)));
        steer = k.drift * (2 * into - 1);
      } else if (need(sharp) > DRIFT_ON && k.speed > 16 && Math.sign(sharp) === Math.sign(err) && k.d * Math.sign(sharp) < tr.width / 2 - 3) {
        drift = true;
        steer = Math.sign(sharp);
      }
    }
    // 曲がり切れない急な曲がりの手前では、ブレーキで落とす
    const tight = tr.curveAhead(s + 4, 10 + Math.max(0, k.speed) * 0.5);
    const can = k.drift !== 0 || drift ? DRIFT_TURN_MAX * 0.95 : TURN_MAX * 0.85;
    const brake = Math.abs(tight) * k.speed > can && k.speed > 12;
    // ニトロ：この先がまっすぐで、燃料がある
    const nitro = this.spec.nitro && k.fuel >= Math.min(this.spec.nitroAt, 0.99) && Math.abs(tr.curveAhead(s, 70)) < 0.02 && k.drift === 0
      ? true
      : this.spec.nitro && k.nitroOn && k.fuel > 0.02 && Math.abs(tr.curveAhead(s, 40)) < 0.025;
    k.input = { steer, drift: drift && !brake, nitro: nitro && !brake, brake };
  }
}
