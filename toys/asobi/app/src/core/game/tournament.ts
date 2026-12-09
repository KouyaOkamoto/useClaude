// トーナメント（1 対 1）の対戦表と試合の進行（DOM を使わない）。早撃ち・チャンバラで使う。
//   対戦表：枠の数は人数以上の 2 の累乗。足りない分はシード（不戦勝）で、上位の枠に当てる（シード同士は当たらない）
//   1 試合：apply … N 回勝負でスコアの多いほうの勝ち。同点ならサドンデス（1 回勝負）を、決着がつくまで繰り返す
//           takePoint … N 本先取（1 本ごとにどちらかに 1 点）
//   3 位決定戦はしない。順位は優勝・準優勝、その後は負けた回戦の順（同じ回戦で負けた人は同順位）
import type { PlayerId } from "../protocol/messages";

export interface Match {
  /** 何回戦か（0 始まり） */
  round: number;
  index: number;
  a: PlayerId | null;
  b: PlayerId | null;
  /** 本戦の合計 */
  scoreA: number;
  scoreB: number;
  /** 本戦で終わった回の数 */
  played: number;
  /** サドンデスの各回の点 [a, b] */
  sudden: [number, number][];
  winner: PlayerId | null;
  /** 不戦勝（相手がシード） */
  bye: boolean;
  /** 不戦敗・手動の判定で決まった */
  decidedBy: "play" | "bye" | "forfeit" | "manual" | null;
}

/** 人数以上の 2 の累乗（2 以上） */
export function bracketSize(n: number): number {
  let s = 2;
  while (s < n) s *= 2;
  return s;
}

/** 枠の並び（枠 i に入るシード番号、1 始まり）。8 なら [1,8,4,5,2,7,3,6] */
export function seedOrder(size: number): number[] {
  let order = [1, 2];
  while (order.length < size) {
    const n = order.length * 2 + 1;
    order = order.flatMap((s) => [s, n - s]);
  }
  return order;
}

/** シード順の人の並びから枠を作る。人数の足りない分は null（シード） */
export function slotsFromSeeds(players: PlayerId[]): (PlayerId | null)[] {
  const size = bracketSize(players.length);
  return seedOrder(size).map((s) => players[s - 1] ?? null);
}

/** ランダムな対戦表 */
export function randomSlots(players: PlayerId[], rand: () => number = Math.random): (PlayerId | null)[] {
  const a = [...players];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return slotsFromSeeds(a);
}

/** 枠の並びが使えるか：2 の累乗の長さ・同じ人が 2 回いない・シード同士の試合がない */
export function validSlots(slots: (PlayerId | null)[]): boolean {
  if (slots.length < 2 || (slots.length & (slots.length - 1)) !== 0) return false;
  const ps = slots.filter((x): x is PlayerId => x != null);
  if (new Set(ps).size !== ps.length) return false;
  for (let i = 0; i < slots.length; i += 2) if (slots[i] == null && slots[i + 1] == null) return false;
  return true;
}

export class Tournament {
  readonly rounds: Match[][] = [];
  started = false;

  constructor(
    public slots: (PlayerId | null)[],
    readonly matchRounds: number,
  ) {
    if (!validSlots(slots)) throw new Error("対戦表が正しくありません");
  }

  /** 枠を入れ替える（開始前だけ）。シード同士の試合になるなら入れ替えない */
  swap(i: number, j: number): boolean {
    if (this.started || i === j) return false;
    const next = [...this.slots];
    [next[i], next[j]] = [next[j], next[i]];
    if (!validSlots(next)) return false;
    this.slots = next;
    return true;
  }

  get roundCount(): number {
    return Math.log2(this.slots.length);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    let n = this.slots.length / 2;
    for (let r = 0; r < this.roundCount; r++, n /= 2) {
      this.rounds.push(Array.from({ length: n }, (_, index) => ({ round: r, index, a: null, b: null, scoreA: 0, scoreB: 0, played: 0, sudden: [], winner: null, bye: false, decidedBy: null })));
    }
    this.rounds[0].forEach((m, i) => {
      m.a = this.slots[i * 2];
      m.b = this.slots[i * 2 + 1];
      if (m.a == null || m.b == null) this.decide(m, (m.a ?? m.b)!, "bye");
    });
  }

  /** 次に行う試合（回戦の順、左から）。全部終わったら null */
  current(): Match | null {
    for (const round of this.rounds) for (const m of round) if (!m.winner && m.a && m.b) return m;
    return null;
  }

  get champion(): PlayerId | null {
    return this.rounds.at(-1)?.[0]?.winner ?? null;
  }

  get done(): boolean {
    return this.champion != null;
  }

  /** サドンデス中か */
  inSudden(m: Match): boolean {
    return m.played >= this.matchRounds;
  }

  /** 回の結果を試合に足す。決着したら勝者を返す */
  apply(m: Match, points: Record<PlayerId, number>): PlayerId | null {
    if (m.winner || !m.a || !m.b) return m.winner;
    const pa = points[m.a] ?? 0, pb = points[m.b] ?? 0;
    if (!this.inSudden(m)) {
      m.scoreA += pa;
      m.scoreB += pb;
      m.played++;
      if (m.played >= this.matchRounds && m.scoreA !== m.scoreB) this.decide(m, m.scoreA > m.scoreB ? m.a : m.b, "play");
    } else {
      m.sudden.push([pa, pb]);
      if (pa !== pb) this.decide(m, pa > pb ? m.a : m.b, "play");
    }
    return m.winner;
  }

  /** N 本先取：1 本取った人に 1 点。matchRounds 本取ったら決着。決着したら勝者を返す */
  takePoint(m: Match, scorer: PlayerId): PlayerId | null {
    if (m.winner || !m.a || !m.b || (scorer !== m.a && scorer !== m.b)) return m.winner;
    if (scorer === m.a) m.scoreA++;
    else m.scoreB++;
    m.played++;
    if (Math.max(m.scoreA, m.scoreB) >= this.matchRounds) this.decide(m, m.scoreA > m.scoreB ? m.a : m.b, "play");
    return m.winner;
  }

  /** 不戦敗（切断して戻らなかった） */
  forfeit(m: Match, loser: PlayerId): void {
    if (m.winner || (m.a !== loser && m.b !== loser)) return;
    this.decide(m, m.a === loser ? m.b! : m.a!, "forfeit");
  }

  /** 親機で勝敗を手動で決める */
  setWinner(m: Match, winner: PlayerId): void {
    if (m.winner || (m.a !== winner && m.b !== winner)) return;
    this.decide(m, winner, "manual");
  }

  private decide(m: Match, winner: PlayerId, by: Match["decidedBy"]): void {
    m.winner = winner;
    m.decidedBy = by;
    m.bye = by === "bye";
    const next = this.rounds[m.round + 1]?.[Math.floor(m.index / 2)];
    if (next) {
      if (m.index % 2 === 0) next.a = winner;
      else next.b = winner;
    }
  }

  /** その人の次の試合と、その前にある試合の数。敗退・優勝なら null */
  nextFor(p: PlayerId): { match: Match; before: number } | null {
    // 試合は回戦の順・左から行うので、それより前にある未決着の試合は先に行われる（相手が未定の試合も数える）
    const order = this.rounds.flat().filter((m) => !m.winner);
    let before = 0;
    for (const m of order) {
      if (m.a === p || m.b === p) return { match: m, before };
      before++;
    }
    return null;
  }

  /** 敗退した試合（まだなら null） */
  lostIn(p: PlayerId): Match | null {
    return this.rounds.flat().find((m) => m.winner && m.winner !== p && (m.a === p || m.b === p)) ?? null;
  }

  /** 最終順位（同じ回戦で負けた人は同順位） */
  standings(): { player: PlayerId; rank: number }[] {
    const R = this.roundCount;
    const out: { player: PlayerId; rank: number }[] = [];
    for (const p of this.slots) {
      if (p == null) continue;
      if (p === this.champion) out.push({ player: p, rank: 1 });
      else {
        const lost = this.lostIn(p);
        out.push({ player: p, rank: lost ? 2 ** (R - 1 - lost.round) + 1 : 1 });
      }
    }
    return out.sort((a, b) => a.rank - b.rank);
  }
}

/** 回戦の名前（決勝・準決勝・準々決勝・N 回戦） */
export function roundName(r: number, count: number): string {
  const fromEnd = count - 1 - r;
  return fromEnd === 0 ? "決勝" : fromEnd === 1 ? "準決勝" : fromEnd === 2 ? "準々決勝" : `${r + 1} 回戦`;
}
