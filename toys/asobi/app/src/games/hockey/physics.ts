// ホッケーの物理（DOM を使わない。親機だけで計算する）。
//
// リンクは横長（x: 0〜LENGTH、y: 0〜WIDTH）。左チーム（team 0）は x=0 のゴールを守り、右チーム（team 1）は x=LENGTH。
// マレットは自分の陣地（中央線まで）の中だけを動く。パックは 1/240 秒ずつ刻んで動かし、すり抜けないようにする。
// 打った強さはマレットを動かした速さで決まる（マレットは重さ無限大として跳ね返す）。

export const LENGTH = 1.8;
export const WIDTH = 1;
export const PUCK_R = 0.035;
export const MALLET_R = 0.06;
/** ゴールの口の半分の幅 */
export const GOAL_HALF = 0.15;
const STEP = 1 / 240;
const MALLET_MAX_SPEED = 8;
const WALL_E = 0.88;
const MALLET_E = 0.9;
/** 空気の抵抗（1 秒あたりの減り方） */
const FRICTION = 0.25;

export type Team = 0 | 1;

export interface Vec {
  x: number;
  y: number;
}

export interface Mallet {
  id: string;
  team: Team;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** 動かしたい位置（パッドの目標） */
  tx: number;
  ty: number;
}

export interface Puck {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export type WorldEvent =
  | { type: "hit"; id: string; speed: number }
  | { type: "wall"; speed: number }
  /** team が点を取った。by は最後に触った人（相手チームの人ならオウンゴール） */
  | { type: "goal"; team: Team; by: string | null; own: boolean };

export interface WorldOptions {
  /** パックの最高速度（リンクの単位 / 秒） */
  maxPuckSpeed: number;
}

export class World {
  readonly puck: Puck = { x: LENGTH / 2, y: WIDTH / 2, vx: 0, vy: 0 };
  readonly mallets = new Map<string, Mallet>();
  lastTouch: { id: string; team: Team } | null = null;
  /** パックがほとんど動いていない時間（秒） */
  stillFor = 0;
  /** ゴールに入った後、次のサーブまで止める */
  frozen = false;
  private acc = 0;
  private readonly lastHit = new Map<string, number>();
  private time = 0;

  constructor(public opts: WorldOptions) {}

  addMallet(id: string, team: Team, p: Vec): Mallet {
    const c = clampToZone(team, p);
    const m: Mallet = { id, team, x: c.x, y: c.y, vx: 0, vy: 0, tx: c.x, ty: c.y };
    this.mallets.set(id, m);
    return m;
  }

  /** マレットを動かしたい位置（陣地の外なら陣地の端） */
  setTarget(id: string, p: Vec): void {
    const m = this.mallets.get(id);
    if (!m) return;
    const c = clampToZone(m.team, p);
    m.tx = c.x;
    m.ty = c.y;
  }

  /** パックを置く。team の陣地の真ん中（null ならリンクの中央）に止めて置く。重なるマレットはどける */
  serve(team: Team | null): void {
    const p = this.puck;
    p.x = team == null ? LENGTH / 2 : team === 0 ? LENGTH / 4 : (LENGTH * 3) / 4;
    p.y = WIDTH / 2;
    p.vx = p.vy = 0;
    this.lastTouch = null;
    this.stillFor = 0;
    this.frozen = false;
    for (const m of this.mallets.values()) {
      const d = Math.hypot(m.x - p.x, m.y - p.y);
      if (d < MALLET_R + PUCK_R + 0.05) {
        // 自分のゴールの方へどける
        const dir = m.team === 0 ? -1 : 1;
        const c = clampToZone(m.team, { x: p.x + dir * (MALLET_R + PUCK_R + 0.08), y: m.y });
        m.x = m.tx = c.x;
        m.y = m.ty = c.y;
        m.vx = m.vy = 0;
      }
    }
  }

  /** 時間を進める（秒）。起きたこと（打った・壁・ゴール）を返す */
  advance(dt: number): WorldEvent[] {
    const out: WorldEvent[] = [];
    this.acc += Math.min(dt, 0.1); // 止まっていた後に一気に進めない
    while (this.acc >= STEP) {
      this.acc -= STEP;
      this.step(STEP, out);
    }
    return out;
  }

  private step(h: number, out: WorldEvent[]): void {
    this.time += h;
    // マレット：目標へ（速さの上限つき）
    for (const m of this.mallets.values()) {
      let dx = m.tx - m.x, dy = m.ty - m.y;
      const d = Math.hypot(dx, dy), max = MALLET_MAX_SPEED * h;
      if (d > max) (dx *= max / d), (dy *= max / d);
      m.x += dx;
      m.y += dy;
      m.vx = dx / h;
      m.vy = dy / h;
    }
    this.separateTeammates();
    if (this.frozen) return;

    const p = this.puck;
    p.x += p.vx * h;
    p.y += p.vy * h;

    // マレットに当たる
    for (const m of this.mallets.values()) {
      let nx = p.x - m.x, ny = p.y - m.y;
      const d = Math.hypot(nx, ny), min = MALLET_R + PUCK_R;
      if (d >= min) continue;
      if (d < 1e-9) (nx = m.team === 0 ? 1 : -1), (ny = 0);
      else (nx /= d), (ny /= d);
      p.x = m.x + nx * min;
      p.y = m.y + ny * min;
      const rvx = p.vx - m.vx, rvy = p.vy - m.vy;
      const vn = rvx * nx + rvy * ny;
      if (vn < 0) {
        p.vx -= (1 + MALLET_E) * vn * nx;
        p.vy -= (1 + MALLET_E) * vn * ny;
        const speed = -(1 + MALLET_E) * vn;
        if (speed > 0.05 && this.time - (this.lastHit.get(m.id) ?? -1) > 0.08) {
          out.push({ type: "hit", id: m.id, speed });
          this.lastHit.set(m.id, this.time);
        }
      }
      this.lastTouch = { id: m.id, team: m.team };
      // 壁との間に挟まれたら、マレットの方を押し戻す
      if (!this.insideWalls(p)) {
        this.clampPuck(p);
        const c = clampToZone(m.team, { x: p.x - nx * min, y: p.y - ny * min });
        m.x = c.x;
        m.y = c.y;
      }
    }

    // 壁とゴール
    this.walls(p, out);
    if (this.frozen) return;

    // 速さの上限と空気の抵抗
    const sp = Math.hypot(p.vx, p.vy), max = this.opts.maxPuckSpeed;
    if (sp > max) (p.vx *= max / sp), (p.vy *= max / sp);
    const f = Math.exp(-FRICTION * h);
    p.vx *= f;
    p.vy *= f;
    this.stillFor = Math.hypot(p.vx, p.vy) < 0.05 ? this.stillFor + h : 0;
  }

  private walls(p: Puck, out: WorldEvent[]): void {
    const r = PUCK_R;
    const inMouth = Math.abs(p.y - WIDTH / 2) < GOAL_HALF;
    if (p.y < r) {
      p.y = r;
      if (p.vy < 0) this.bounce(out, -p.vy), (p.vy = -p.vy * WALL_E);
    } else if (p.y > WIDTH - r) {
      p.y = WIDTH - r;
      if (p.vy > 0) this.bounce(out, p.vy), (p.vy = -p.vy * WALL_E);
    }
    if (!inMouth) {
      if (p.x < r) {
        p.x = r;
        if (p.vx < 0) this.bounce(out, -p.vx), (p.vx = -p.vx * WALL_E);
      } else if (p.x > LENGTH - r) {
        p.x = LENGTH - r;
        if (p.vx > 0) this.bounce(out, p.vx), (p.vx = -p.vx * WALL_E);
      }
    }
    // ゴールの角（柱）
    for (const cx of [0, LENGTH])
      for (const cy of [WIDTH / 2 - GOAL_HALF, WIDTH / 2 + GOAL_HALF]) {
        let nx = p.x - cx, ny = p.y - cy;
        const d = Math.hypot(nx, ny);
        if (d >= r || d < 1e-9) continue;
        nx /= d;
        ny /= d;
        p.x = cx + nx * r;
        p.y = cy + ny * r;
        const vn = p.vx * nx + p.vy * ny;
        if (vn < 0) {
          p.vx -= (1 + WALL_E) * vn * nx;
          p.vy -= (1 + WALL_E) * vn * ny;
          this.bounce(out, -vn);
        }
      }
    // ゴール：パックが全部ゴールラインを越えた
    if (p.x < -r || p.x > LENGTH + r) {
      const team: Team = p.x < 0 ? 1 : 0;
      const t = this.lastTouch;
      out.push({ type: "goal", team, by: t?.id ?? null, own: !!t && t.team !== team });
      p.vx = p.vy = 0;
      this.frozen = true;
    }
  }

  private bounce(out: WorldEvent[], speed: number): void {
    if (speed > 0.15) out.push({ type: "wall", speed });
  }

  private insideWalls(p: Puck): boolean {
    const r = PUCK_R;
    if (p.y < r || p.y > WIDTH - r) return false;
    if (Math.abs(p.y - WIDTH / 2) < GOAL_HALF) return true;
    return p.x >= r && p.x <= LENGTH - r;
  }

  private clampPuck(p: Puck): void {
    const r = PUCK_R;
    p.y = Math.min(WIDTH - r, Math.max(r, p.y));
    if (Math.abs(p.y - WIDTH / 2) >= GOAL_HALF) p.x = Math.min(LENGTH - r, Math.max(r, p.x));
  }

  /** 同じチームのマレットどうしは重ならない（半分ずつどく） */
  private separateTeammates(): void {
    const list = [...this.mallets.values()];
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        if (a.team !== b.team) continue;
        let nx = b.x - a.x, ny = b.y - a.y;
        const d = Math.hypot(nx, ny), min = MALLET_R * 2;
        if (d >= min) continue;
        if (d < 1e-9) (nx = 0), (ny = 1);
        else (nx /= d), (ny /= d);
        const push = (min - d) / 2;
        const ca = clampToZone(a.team, { x: a.x - nx * push, y: a.y - ny * push });
        const cb = clampToZone(b.team, { x: b.x + nx * push, y: b.y + ny * push });
        a.x = ca.x;
        a.y = ca.y;
        b.x = cb.x;
        b.y = cb.y;
      }
  }
}

/** チームの陣地（マレットの中心が動ける範囲） */
export function zone(team: Team): { x0: number; x1: number; y0: number; y1: number } {
  return team === 0
    ? { x0: MALLET_R, x1: LENGTH / 2 - MALLET_R, y0: MALLET_R, y1: WIDTH - MALLET_R }
    : { x0: LENGTH / 2 + MALLET_R, x1: LENGTH - MALLET_R, y0: MALLET_R, y1: WIDTH - MALLET_R };
}

export function clampToZone(team: Team, p: Vec): Vec {
  const z = zone(team);
  return { x: Math.min(z.x1, Math.max(z.x0, p.x)), y: Math.min(z.y1, Math.max(z.y0, p.y)) };
}

/** 最初の位置（チームの人数に合わせて並べる） */
export function startPosition(team: Team, index: number, count: number): Vec {
  const x = team === 0 ? LENGTH * 0.12 : LENGTH * 0.88;
  const y = count <= 1 ? WIDTH / 2 : WIDTH * (0.3 + (0.4 * index) / (count - 1));
  return { x, y };
}
