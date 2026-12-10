// コース（DOM・three.js を使わない計算）。
//
// 平らな地面（x-z 平面。y は上）に置いた、閉じた 1 本の道。
//   制御点（手で置いた点）を、なめらかな曲線（centripetal Catmull-Rom）でつなぎ、約 STEP m ごとの点に区切る。
//   各点に、中心の位置・進む向き・左右の向き・スタートからの距離（s）・道幅を持つ。
// カートの位置は「いちばん近い中心線の点」で、スタートからの距離（s）と中心からの横のずれ（d）に直す。
//   d は進む向きに対して右が +（カートの右と同じ）。
// 道の外は芝（遅くなる）。芝の外は壁（WALL まで）。
export type V2 = [number, number];

/** 中心線の点の間隔（m） */
export const STEP = 1;
/** 道の端から壁までの芝の幅（m） */
export const GRASS = 6;

export interface CourseDef {
  id: string;
  name: string;
  /** 制御点（x, z。m）。この順に走る。最初の点の近くがスタート */
  points: V2[];
  /** 道幅（m） */
  width: number;
  /** スタートの線（制御点 0 からの距離。m） */
  startAt: number;
  /** ニトロの燃料の置き場所（スタートからの距離の割合 0〜1）。それぞれ道幅いっぱいに横 1 列に並べる */
  fuel: number[];
}

export interface TrackPoint {
  p: V2;
  /** 進む向き（単位ベクトル） */
  t: V2;
  /** 右の向き（単位ベクトル） */
  r: V2;
  /** スタートの線からの距離（m） */
  s: number;
  /** 曲がり具合（1/m。右曲がりが +） */
  k: number;
}

export interface FuelSpot {
  id: number;
  p: V2;
  s: number;
}

export class Track {
  readonly pts: TrackPoint[];
  readonly length: number;
  readonly width: number;
  readonly fuel: FuelSpot[];

  constructor(readonly def: CourseDef) {
    this.width = def.width;
    const raw = sampleLoop(def.points, STEP);
    // スタートの線が 0 になるように並べ替える
    const n = raw.length;
    const shift = Math.round(def.startAt / STEP) % n;
    const ordered = [...raw.slice(shift), ...raw.slice(0, shift)];
    this.length = n * STEP;
    this.pts = ordered.map((p, i) => {
      const a = ordered[(i - 1 + n) % n], b = ordered[(i + 1) % n];
      const t = unit([b[0] - a[0], b[1] - a[1]]);
      return { p, t, r: [-t[1], t[0]] as V2, s: i * STEP, k: 0 };
    });
    // 曲がり具合：前後 4m の向きの変わり方
    for (let i = 0; i < n; i++) {
      const a = this.pts[(i - 4 + n) % n].t, b = this.pts[(i + 4) % n].t;
      const turn = Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]);
      this.pts[i].k = turn / (8 * STEP);
    }
    let id = 0;
    this.fuel = [];
    for (const f of def.fuel) {
      const s = f * this.length;
      const tp = this.at(s);
      const cols = 4;
      for (let c = 0; c < cols; c++) {
        const d = ((c + 0.5) / cols - 0.5) * (this.width - 3);
        this.fuel.push({ id: id++, s, p: [tp.p[0] + tp.r[0] * d, tp.p[1] + tp.r[1] * d] });
      }
    }
  }

  /** 中心線の点（s を STEP で丸める） */
  at(s: number): TrackPoint {
    const n = this.pts.length;
    const i = ((Math.round(s / STEP) % n) + n) % n;
    return this.pts[i];
  }

  /** 中心線の上の位置（s の間を補う）と、右へ d m ずらした位置 */
  pos(s: number, d = 0): V2 {
    const n = this.pts.length;
    const f = (((s / STEP) % n) + n) % n;
    const i = Math.floor(f), k = f - i;
    const a = this.pts[i], b = this.pts[(i + 1) % n];
    const x = a.p[0] + (b.p[0] - a.p[0]) * k, z = a.p[1] + (b.p[1] - a.p[1]) * k;
    const r = unit([a.r[0] + (b.r[0] - a.r[0]) * k, a.r[1] + (b.r[1] - a.r[1]) * k]);
    return [x + r[0] * d, z + r[1] * d];
  }

  /**
   * いちばん近い中心線の点を探す。hint（前の番号）があれば、その前後 window 点だけ見る（コースが近くを通っても飛ばない）。
   * 返り値：点の番号・距離 s・右へのずれ d
   */
  locate(p: V2, hint: number | null, window = 40): { i: number; s: number; d: number } {
    const n = this.pts.length;
    let best = -1, bd = Infinity;
    const scan = (i: number) => {
      const q = this.pts[i].p;
      const dd = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2;
      if (dd < bd) (bd = dd), (best = i);
    };
    if (hint == null) for (let i = 0; i < n; i++) scan(i);
    else for (let k = -window; k <= window; k++) scan((((hint + k) % n) + n) % n);
    const tp = this.pts[best];
    const dx = p[0] - tp.p[0], dz = p[1] - tp.p[1];
    // 点と点の間も補う（進む向きの成分）
    const along = dx * tp.t[0] + dz * tp.t[1];
    const s = (((tp.s + along) % this.length) + this.length) % this.length;
    return { i: best, s, d: dx * tp.r[0] + dz * tp.r[1] };
  }

  /** s から少し先までの、いちばん強い曲がり（1/m の絶対値）と、その向き */
  curveAhead(s: number, dist: number): number {
    let worst = 0;
    for (let x = 0; x <= dist; x += 4) {
      const k = this.at(s + x).k;
      if (Math.abs(k) > Math.abs(worst)) worst = k;
    }
    return worst;
  }

  /** 壁までの横の距離（道の端 + 芝） */
  get wall(): number {
    return this.width / 2 + GRASS;
  }
}

// ---------------------------------------------------------------- 曲線

/** 閉じた centripetal Catmull-Rom を、ほぼ等間隔（step m）の点に区切る */
export function sampleLoop(points: V2[], step: number): V2[] {
  const n = points.length;
  // まず細かく区切る
  const fine: V2[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n], p1 = points[i], p2 = points[(i + 1) % n], p3 = points[(i + 2) % n];
    const segs = Math.max(8, Math.ceil(dist(p1, p2) / (step / 4)));
    for (let j = 0; j < segs; j++) fine.push(catmull(p0, p1, p2, p3, j / segs));
  }
  // 長さで等間隔に取り直す
  const cum = [0];
  for (let i = 1; i <= fine.length; i++) cum.push(cum[i - 1] + dist(fine[i - 1], fine[i % fine.length]));
  const total = cum[fine.length];
  const count = Math.max(8, Math.round(total / step));
  const out: V2[] = [];
  let j = 0;
  for (let k = 0; k < count; k++) {
    const want = (k / count) * total;
    while (cum[j + 1] < want) j++;
    const a = fine[j], b = fine[(j + 1) % fine.length];
    const f = (want - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
    out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
  }
  return out;
}

function catmull(p0: V2, p1: V2, p2: V2, p3: V2, t: number): V2 {
  // centripetal（alpha = 0.5）：尖りや輪ができにくい
  const tj = (a: V2, b: V2) => Math.max(1e-4, Math.sqrt(dist(a, b)));
  const t0 = 0, t1 = t0 + tj(p0, p1), t2 = t1 + tj(p1, p2), t3 = t2 + tj(p2, p3);
  const u = t1 + (t2 - t1) * t;
  const lerp = (a: V2, b: V2, ta: number, tb: number): V2 => {
    const k = (u - ta) / (tb - ta);
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  };
  const a1 = lerp(p0, p1, t0, t1), a2 = lerp(p1, p2, t1, t2), a3 = lerp(p2, p3, t2, t3);
  const b1 = lerp(a1, a2, t0, t2), b2 = lerp(a2, a3, t1, t3);
  return lerp(b1, b2, t1, t2);
}

export function dist(a: V2, b: V2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function unit(v: V2): V2 {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
}
