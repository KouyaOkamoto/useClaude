// 全員一緒モードの進行（DOM を使わない）。
//   本戦を N 回 → 合計の 1 位が 1 人なら勝者。並んだら、並んだ人だけで再戦（1 回勝負、再戦の点だけで比べる）。
//   再戦でまた並んだら、並んだ人でさらに再戦。最後の 1 人になるまで繰り返す。
import type { PlayerId, RoundResult } from "./round";

export type FfaPhase = "main" | "rematch" | "done";

export interface FfaStanding {
  player: PlayerId;
  /** 本戦の合計 */
  total: number;
  /** 再戦の点（出た再戦ごと） */
  rematch: number[];
  rank: number;
}

export class FreeForAll {
  readonly totals = new Map<PlayerId, number>();
  /** 再戦の点の記録（再戦ごと・出た人だけ） */
  readonly rematches: Map<PlayerId, number>[] = [];
  /** 本戦で終わった回の数 */
  mainPlayed = 0;
  phase: FfaPhase = "main";
  /** いまの再戦に出る人 */
  contenders: PlayerId[] = [];
  winner: PlayerId | null = null;

  constructor(
    readonly players: PlayerId[],
    readonly mainRounds: number,
  ) {
    for (const p of players) this.totals.set(p, 0);
    if (!players.length) this.phase = "done";
  }

  /** 次の回に出る人（切断中の人は呼ぶ側で除く） */
  get shooters(): PlayerId[] {
    return this.phase === "main" ? [...this.players] : this.phase === "rematch" ? [...this.contenders] : [];
  }

  /** 何回目か（表示用） */
  get label(): string {
    if (this.phase === "main") return `第 ${this.mainPlayed + 1} 回（全 ${this.mainRounds} 回）`;
    if (this.phase === "rematch") return `再戦 ${this.rematches.length + 1} 回目`;
    return "終了";
  }

  /** 回の結果を足し、次の段階に進める */
  apply(r: RoundResult): void {
    if (this.phase === "main") {
      for (const [p, pt] of Object.entries(r.points)) if (this.totals.has(p)) this.totals.set(p, this.totals.get(p)! + pt);
      this.mainPlayed++;
      if (this.mainPlayed >= this.mainRounds) this.decide([...this.players], (p) => this.totals.get(p)!);
    } else if (this.phase === "rematch") {
      const m = new Map<PlayerId, number>();
      for (const p of this.contenders) m.set(p, r.points[p] ?? 0);
      this.rematches.push(m);
      this.decide(this.contenders, (p) => m.get(p)!);
    }
  }

  /** 1 位が 1 人なら決着、並んだら再戦 */
  private decide(among: PlayerId[], score: (p: PlayerId) => number): void {
    const best = Math.max(...among.map(score));
    const top = among.filter((p) => score(p) === best);
    if (top.length === 1) {
      this.winner = top[0];
      this.phase = "done";
      this.contenders = [];
    } else {
      this.phase = "rematch";
      this.contenders = top;
    }
  }

  /** 途中で打ち切る（再戦が終わらないときなど）。勝者なしで終わる */
  abort(): void {
    this.phase = "done";
    this.contenders = [];
  }

  /**
   * 最終順位。勝者が 1 位。ほかは本戦の合計の順（同点は同順位）。
   * 再戦で負けた人は、本戦の合計が勝者と同じでも勝者の下（2 位）。再戦で残った深さが深いほど上に並べる。
   */
  standings(): FfaStanding[] {
    const depth = (p: PlayerId) => this.rematches.filter((m) => m.has(p)).length;
    const list = this.players.map((p) => ({ player: p, total: this.totals.get(p)!, rematch: this.rematches.filter((m) => m.has(p)).map((m) => m.get(p)!) }));
    list.sort((a, b) => Number(b.player === this.winner) - Number(a.player === this.winner) || b.total - a.total || depth(b.player) - depth(a.player));
    const out: FfaStanding[] = [];
    list.forEach((x, i) => {
      const prev = out[i - 1];
      const same = prev && prev.player !== this.winner && x.player !== this.winner && prev.total === x.total;
      out.push({ ...x, rank: same ? prev.rank : i + 1 });
    });
    return out;
  }
}
