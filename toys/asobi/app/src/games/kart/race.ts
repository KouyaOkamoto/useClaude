// レースの計算（DOM・three.js を使わない）。
//
// カート：地面（x-z）の上の位置・向き（heading。0 で +x、右へ曲がると増える）・速さ（前へ。m/秒）。
//   アクセルは自動（ブレーキを押している間だけ止まる・下がる）。曲がる速さは steer（-1〜1。右が +）で決まる。
// ドリフト：曲がりながらドリフトを押すと、その向きへすべりながら小さく回る。続けるほど火花の色が変わり（1〜3 段）、
//   離した瞬間にその段の分だけ加速する（ミニターボ）。
// ニトロ：燃料（0〜1）があれば、押している間ぐっと加速する（燃料を使う）。燃料はコースに置いたタンクを取ると増える。
// 道の外（芝）は遅い。芝の外は壁（当たると跳ね返って遅くなる）。カートどうしはぶつかると押し合う。
// 順位：スタートの線からの進んだ距離（周回 × 1 周の長さ + s）の大きい順。laps 周したらゴール。
import { Track, unit, type V2 } from "./track";

/** いちばん速い速さ（m/秒。約 94km/h） */
export const VMAX = 26;
/** 加速の強さ（いちばん速い速さとの差 × これ。1/秒） */
const ACCEL_K = 0.85;
const BRAKE = 28;
const REVERSE_MAX = 6;
/** 芝の上のいちばん速い速さ（倍） */
export const GRASS_SLOW = 0.5;
/** ふつうに曲がるときの、いちばん速い曲がる速さ（ラジアン/秒）と、それが出る速さ */
export const TURN_MAX = 1.75;
const TURN_FULL_AT = 9;
/** ドリフト中の曲がる速さ：内へ切ると速く、外へ切ると遅く */
export const DRIFT_TURN_MIN = 0.3;
export const DRIFT_TURN_MAX = 2.1;
/** ドリフトを始められる速さ・切る量 */
const DRIFT_MIN_SPEED = 11;
const DRIFT_MIN_STEER = 0.25;
/** ドリフトの段（溜めた秒） */
export const DRIFT_LEVELS = [0.9, 1.9, 3.1];
/** 段ごとのミニターボの長さ（秒） */
const MINI_TURBO = [0.45, 0.85, 1.3];
/** ミニターボ・ニトロで上がる速さ（m/秒） */
export const TURBO_SPEED = 6.5;
export const NITRO_SPEED = 9;
/** ニトロの燃料を使う速さ（1/秒。満タンで約 3.6 秒） */
export const NITRO_BURN = 0.28;
/** タンク 1 つで増える燃料 */
export const FUEL_GAIN = 0.25;
export const FUEL_START = 0.5;
/** 取ったタンクが戻るまで（秒） */
export const FUEL_RESPAWN = 4;
const FUEL_R = 2.1;
/** カートの当たりの半径（m） */
export const KART_R = 1.15;
/** 壁に当たったときに残る速さ（倍） */
const WALL_KEEP = 0.55;

export interface KartInput {
  steer: number;
  drift: boolean;
  nitro: boolean;
  brake: boolean;
}

export interface Kart {
  id: number;
  p: V2;
  heading: number;
  speed: number;
  input: KartInput;
  /** ドリフト中の向き（右 +1・左 -1）。0 ならしていない */
  drift: number;
  /** ドリフトを溜めた秒 */
  charge: number;
  /** ミニターボの残り（秒） */
  turbo: number;
  /** ニトロを使っているか（燃料があり押している） */
  nitroOn: boolean;
  fuel: number;
  /** 中心線の点の番号（探すときの手がかり） */
  idx: number;
  /** 中心からの横のずれ（右 +） */
  d: number;
  /** スタートの線から進んだ距離（周回を含む。スタート前は負） */
  progress: number;
  /** ゴールした時刻（レースの秒）。null なら走っている */
  finishedAt: number | null;
  /** 順位（1〜） */
  place: number;
  offroad: boolean;
  /** 最後に壁・カートに当たった時刻（見た目・音） */
  bumpAt: number;
  /** 見た目の傾き用：いまの曲がる速さ */
  yawRate: number;
  /** いちばん速い速さの倍率（CPU の強さ。人は 1） */
  pace: number;
}

export type RaceEvent =
  | { type: "fuel"; kart: number; spot: number }
  | { type: "turbo"; kart: number; level: number }
  | { type: "driftLevel"; kart: number; level: number }
  | { type: "wall"; kart: number }
  | { type: "bump"; a: number; b: number }
  | { type: "lap"; kart: number; lap: number }
  | { type: "finish"; kart: number; place: number; time: number };

export interface RaceOptions {
  laps: number;
}

export class Race {
  readonly karts: Kart[] = [];
  /** レースの経過時間（秒。スタートから） */
  time = 0;
  /** 動けるか（カウントダウン中は false） */
  active = false;
  /** 取られたタンク：spot id → 戻る時刻 */
  readonly taken = new Map<number, number>();
  private finishOrder = 0;

  constructor(
    readonly track: Track,
    readonly opts: RaceOptions,
    count: number,
  ) {
    for (let i = 0; i < count; i++) this.karts.push(this.newKart(i));
  }

  /** スタートの並び：2 列、後ろへ 6m ずつ */
  gridSpot(i: number): { p: V2; heading: number; progress: number } {
    const row = Math.floor(i / 2), col = i % 2;
    const back = 8 + row * 6.5 + col * 2;
    const s = this.track.length - back;
    const d = (col ? 1 : -1) * this.track.width * 0.22;
    const tp = this.track.at(s);
    return { p: this.track.pos(s, d), heading: Math.atan2(tp.t[1], tp.t[0]), progress: -back };
  }

  private newKart(id: number): Kart {
    const g = this.gridSpot(id);
    const loc = this.track.locate(g.p, null);
    return {
      id,
      p: g.p,
      heading: g.heading,
      speed: 0,
      input: { steer: 0, drift: false, nitro: false, brake: false },
      drift: 0,
      charge: 0,
      turbo: 0,
      nitroOn: false,
      fuel: FUEL_START,
      idx: loc.i,
      d: loc.d,
      progress: g.progress,
      finishedAt: null,
      place: id + 1,
      offroad: false,
      bumpAt: -Infinity,
      yawRate: 0,
      pace: 1,
    };
  }

  lapOf(k: Kart): number {
    return Math.min(this.opts.laps, Math.max(1, Math.floor(k.progress / this.track.length) + 1));
  }

  /** dt 秒進める */
  step(dt: number): RaceEvent[] {
    const ev: RaceEvent[] = [];
    dt = Math.min(dt, 0.05);
    if (!this.active) return ev;
    this.time += dt;
    for (const k of this.karts) this.drive(k, dt, ev);
    this.collide(ev);
    for (const k of this.karts) this.track1(k, ev);
    this.pickups(ev);
    this.rank();
    return ev;
  }

  /** 1 台を動かす（入力 → 速さ・向き → 位置） */
  private drive(k: Kart, dt: number, ev: RaceEvent[]): void {
    const inp = k.finishedAt != null ? { steer: autoSteer(this.track, k), drift: false, nitro: false, brake: false } : k.input;
    const steer = Math.max(-1, Math.min(1, inp.steer));
    // ドリフト：始める・続ける・終える
    if (k.drift === 0) {
      if (inp.drift && !inp.brake && k.speed >= DRIFT_MIN_SPEED && Math.abs(steer) >= DRIFT_MIN_STEER) {
        k.drift = Math.sign(steer);
        k.charge = 0;
      }
    } else if (!inp.drift || inp.brake || k.speed < DRIFT_MIN_SPEED * 0.7) {
      const level = driftLevel(k.charge);
      if (level > 0 && !inp.brake) {
        k.turbo = Math.max(k.turbo, MINI_TURBO[level - 1]);
        ev.push({ type: "turbo", kart: k.id, level });
      }
      k.drift = 0;
      k.charge = 0;
    } else {
      const before = driftLevel(k.charge);
      // 内へ切っているほど早く溜まる
      k.charge += dt * (0.7 + 0.6 * Math.max(0, steer * k.drift));
      const after = driftLevel(k.charge);
      if (after > before) ev.push({ type: "driftLevel", kart: k.id, level: after });
    }
    // ニトロ
    k.nitroOn = inp.nitro && k.fuel > 0 && !inp.brake && k.finishedAt == null;
    if (k.nitroOn) k.fuel = Math.max(0, k.fuel - NITRO_BURN * dt);
    k.turbo = Math.max(0, k.turbo - dt);
    // 速さ
    const grass = k.offroad && !k.nitroOn && k.turbo <= 0;
    let vmax = VMAX * k.pace * (grass ? GRASS_SLOW : 1);
    if (k.turbo > 0) vmax += TURBO_SPEED;
    if (k.nitroOn) vmax += NITRO_SPEED;
    if (k.finishedAt != null) vmax = VMAX * 0.6;
    if (inp.brake) {
      if (k.speed > 0) k.speed = Math.max(0, k.speed - BRAKE * dt);
      else k.speed = Math.max(-REVERSE_MAX, k.speed - 8 * dt);
    } else if (k.speed < vmax) {
      const boost = k.nitroOn || k.turbo > 0 ? 2.2 : 1;
      k.speed = Math.min(vmax, k.speed + Math.max(2, (vmax - k.speed) * ACCEL_K * boost) * dt);
    } else {
      // 速すぎる（芝に入った・ニトロが切れた）ときは、なめらかに落とす
      k.speed = Math.max(vmax, k.speed - (grass ? 30 : 9) * dt);
    }
    // 曲がる
    let yaw: number;
    if (k.drift !== 0) {
      const into = (steer * k.drift + 1) / 2; // 0（外へいっぱい）〜1（内へいっぱい）
      yaw = k.drift * (DRIFT_TURN_MIN + (DRIFT_TURN_MAX - DRIFT_TURN_MIN) * into);
    } else {
      const grip = Math.min(1, Math.abs(k.speed) / TURN_FULL_AT);
      // 速いほど少しだけ曲がりにくい
      const fast = 1 - 0.18 * Math.max(0, (k.speed - VMAX * 0.6) / (VMAX * 0.6));
      yaw = steer * TURN_MAX * grip * fast * Math.sign(k.speed || 1);
    }
    k.yawRate = yaw;
    k.heading += yaw * dt;
    // ドリフト中は外へ少し流れる
    const slip = k.drift !== 0 ? -k.drift * 0.22 : 0;
    const dir: V2 = [Math.cos(k.heading + slip), Math.sin(k.heading + slip)];
    k.p = [k.p[0] + dir[0] * k.speed * dt, k.p[1] + dir[1] * k.speed * dt];
  }

  /** コースの上の位置・壁・周回 */
  private track1(k: Kart, ev: RaceEvent[]): void {
    const tr = this.track;
    const loc = tr.locate(k.p, k.idx);
    const prevS = ((k.progress % tr.length) + tr.length) % tr.length;
    let ds = loc.s - prevS;
    if (ds > tr.length / 2) ds -= tr.length;
    if (ds < -tr.length / 2) ds += tr.length;
    k.idx = loc.i;
    k.d = loc.d;
    k.offroad = Math.abs(loc.d) > tr.width / 2;
    // 壁
    if (Math.abs(loc.d) > tr.wall - KART_R) {
      const tp = tr.pts[loc.i];
      const side = Math.sign(loc.d);
      const over = Math.abs(loc.d) - (tr.wall - KART_R);
      k.p = [k.p[0] - tp.r[0] * side * over, k.p[1] - tp.r[1] * side * over];
      // 壁に向かう成分を消して、向きを壁に沿わせる
      const along = Math.atan2(tp.t[1], tp.t[0]);
      let diff = wrapAngle(k.heading - along);
      if (Math.abs(diff) > Math.PI / 2) diff = wrapAngle(diff - Math.PI); // 逆走中
      const into = Math.sin(diff) * side; // 壁へ向かっている（+）
      if (into > 0.02) {
        k.heading -= diff * 0.6;
        const keep = 1 - (1 - WALL_KEEP) * Math.min(1, into * 2.5);
        if (k.speed > 8 && into > 0.15) {
          k.bumpAt = this.time;
          ev.push({ type: "wall", kart: k.id });
        }
        k.speed *= keep;
        k.drift = 0;
        k.charge = 0;
      }
      k.d = side * (tr.wall - KART_R);
    }
    const lapBefore = Math.floor(k.progress / tr.length);
    k.progress += ds;
    if (k.finishedAt != null) return;
    const lapAfter = Math.floor(k.progress / tr.length);
    if (lapAfter > lapBefore && lapAfter >= 1) {
      if (lapAfter >= this.opts.laps) {
        k.finishedAt = this.time;
        this.finishOrder++;
        ev.push({ type: "finish", kart: k.id, place: this.finishOrder, time: this.time });
      } else ev.push({ type: "lap", kart: k.id, lap: lapAfter + 1 });
    }
  }

  /** カートどうし：重なったら押し合い、後ろの方が少し遅くなる */
  private collide(ev: RaceEvent[]): void {
    const ks = this.karts;
    for (let i = 0; i < ks.length; i++) {
      for (let j = i + 1; j < ks.length; j++) {
        const a = ks[i], b = ks[j];
        const dx = b.p[0] - a.p[0], dz = b.p[1] - a.p[1];
        const dd = Math.hypot(dx, dz);
        if (dd >= KART_R * 2 || dd < 1e-6) continue;
        const n: V2 = [dx / dd, dz / dd];
        const push = (KART_R * 2 - dd) / 2;
        a.p = [a.p[0] - n[0] * push, a.p[1] - n[1] * push];
        b.p = [b.p[0] + n[0] * push, b.p[1] + n[1] * push];
        // ぶつかった向きの速さを少し交換する（後ろから当てた方が遅くなり、当てられた方は少し押される）
        const va: V2 = [Math.cos(a.heading) * a.speed, Math.sin(a.heading) * a.speed];
        const vb: V2 = [Math.cos(b.heading) * b.speed, Math.sin(b.heading) * b.speed];
        const rel = (va[0] - vb[0]) * n[0] + (va[1] - vb[1]) * n[1];
        if (rel > 0) {
          const ia = (va[0] * n[0] + va[1] * n[1]), ib = (vb[0] * n[0] + vb[1] * n[1]);
          a.speed -= Math.max(0, ia - ib) * 0.35 * Math.sign(a.speed || 1);
          b.speed = Math.min(b.speed + Math.max(0, ia - ib) * 0.2, Math.max(b.speed, VMAX));
          if (rel > 3) {
            a.bumpAt = b.bumpAt = this.time;
            ev.push({ type: "bump", a: a.id, b: b.id });
          }
        }
      }
    }
  }

  /** ニトロのタンクを取る */
  private pickups(ev: RaceEvent[]): void {
    for (const [id, at] of this.taken) if (this.time >= at) this.taken.delete(id);
    for (const f of this.track.fuel) {
      if (this.taken.has(f.id)) continue;
      for (const k of this.karts) {
        if (k.finishedAt != null) continue;
        if ((k.p[0] - f.p[0]) ** 2 + (k.p[1] - f.p[1]) ** 2 > FUEL_R ** 2) continue;
        k.fuel = Math.min(1, k.fuel + FUEL_GAIN);
        this.taken.set(f.id, this.time + FUEL_RESPAWN);
        ev.push({ type: "fuel", kart: k.id, spot: f.id });
        break;
      }
    }
  }

  /** 順位：ゴールした順、走っている人は進んだ距離の順 */
  private rank(): void {
    const order = [...this.karts].sort((a, b) => {
      if (a.finishedAt != null || b.finishedAt != null) {
        if (a.finishedAt == null) return 1;
        if (b.finishedAt == null) return -1;
        return a.finishedAt - b.finishedAt;
      }
      return b.progress - a.progress;
    });
    order.forEach((k, i) => (k.place = i + 1));
  }

  /** 全員ゴールしたか */
  get allFinished(): boolean {
    return this.karts.every((k) => k.finishedAt != null);
  }
}

export function driftLevel(charge: number): number {
  let l = 0;
  for (const at of DRIFT_LEVELS) if (charge >= at) l++;
  return l;
}

export function wrapAngle(a: number): number {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

/** ゴールの後など、自動で走るときの切り方：少し先の中心へ向ける */
export function autoSteer(track: Track, k: Kart, lane = 0, look = 10): number {
  const s = ((k.progress % track.length) + track.length) % track.length;
  const target = track.pos(s + look + Math.max(0, k.speed) * 0.45, lane);
  const want = Math.atan2(target[1] - k.p[1], target[0] - k.p[0]);
  return Math.max(-1, Math.min(1, wrapAngle(want - k.heading) * 2.4));
}

export { unit };
