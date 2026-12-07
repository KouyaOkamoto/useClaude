// 1 回の勝負の判定（DOM を使わない。時刻はすべて親機の時計の ms）。
//
// 親機は人影の出現・解禁・退場を、描いた時刻つきで appear / reveal / exit に記録する。
// 撃った時刻（コントローラの時刻を親機の時計に直したもの）が、どの区間に当たるかで判定する：
//   見えている正体がない（人影だけ・人影のない間） → フライング（-1）
//   一般人が見えている間                           → 誤射（-1）
//   不審者が見えている間                           → 命中（いちばん早い人が +1）
//   不審者が逃げた後                               → 遅すぎ（得点なし）
// 届いた順ではなく押した時刻で比べるため、最初の命中が届いてから graceMs 待ってから勝者を決める。
// 1 人 1 発まで。誤射・フライングの人の 2 発目以降は無視する。

export type PlayerId = string;
export type Identity = "civilian" | "suspect";

/** hit: 命中（勝者） / slow: 命中したが勝者より遅い / misfire: 誤射 / flying: フライング / late: 不審者が逃げた後 */
export type ShotKind = "hit" | "slow" | "misfire" | "flying" | "late";

export interface ShotRecord {
  player: PlayerId;
  /** 押した時刻（親機の時計） */
  at: number;
  /** 親機が受け取った時刻 */
  receivedAt: number;
  kind: ShotKind;
  /** 正体が分かってからの反応時間（ms）。フライングは null */
  reaction: number | null;
  /** 撃った相手（figures の添字）。フライングは null */
  figure: number | null;
  points: number;
}

export interface Figure {
  identity: Identity;
  appearAt: number;
  revealAt: number | null;
  exitAt: number | null;
}

export type RoundEnd = "hit" | "timeout" | "allout";

export interface RoundResult {
  end: RoundEnd;
  /** 不審者を最初に撃った人（同着なら複数） */
  winners: PlayerId[];
  /** この回の得点（撃てる人全員。撃たなかった人は 0） */
  points: Record<PlayerId, number>;
  shots: ShotRecord[];
  /** 撃たれた不審者（figures の添字） */
  target: number | null;
}

export interface RoundOptions {
  /** 最初の命中が届いてから勝者を決めるまで待つ時間 */
  graceMs: number;
  /** 不審者が撃たれずに逃げるまでの時間 */
  suspectTimeoutMs: number;
  /** この差より小さければ同着（既定 1ms） */
  tieMs?: number;
}

export class Round {
  readonly figures: Figure[] = [];
  readonly shots: ShotRecord[] = [];
  private readonly shooters: ReadonlySet<PlayerId>;
  private readonly active: Set<PlayerId>;
  private readonly used = new Set<PlayerId>();
  /** 最初の命中が届いた後の締め切り（受信時刻） */
  private closingAt: number | null = null;
  private ended: RoundResult | null = null;

  constructor(
    shooters: PlayerId[],
    private readonly opts: RoundOptions,
    /** この回が始まった時刻。これより前に押したものは数えない */
    readonly startAt: number,
  ) {
    this.shooters = new Set(shooters);
    this.active = new Set(shooters);
  }

  // ---------------------------------------------------------------- 人影の記録（親機が描いた時刻で）

  appear(identity: Identity, at: number): number {
    this.figures.push({ identity, appearAt: at, revealAt: null, exitAt: null });
    return this.figures.length - 1;
  }

  /** いま出ている人影の正体を見せた（解禁） */
  reveal(at: number): void {
    const f = this.current;
    if (f && f.revealAt == null) f.revealAt = at;
  }

  /** 一般人が退場した */
  exit(at: number): void {
    const f = this.current;
    if (f && f.exitAt == null) f.exitAt = at;
  }

  get current(): Figure | undefined {
    return this.figures[this.figures.length - 1];
  }

  /** 不審者が逃げる時刻 */
  private suspectGoneAt(f: Figure): number {
    return f.revealAt! + this.opts.suspectTimeoutMs;
  }

  /** その時刻に見えていた正体 */
  classify(at: number): { kind: "flying" } | { kind: "misfire" | "hit" | "late"; figure: number } {
    for (let i = 0; i < this.figures.length; i++) {
      const f = this.figures[i];
      if (f.revealAt == null || at < f.revealAt) continue;
      if (f.identity === "civilian") {
        if (f.exitAt == null || at < f.exitAt) return { kind: "misfire", figure: i };
      } else {
        return { kind: at < this.suspectGoneAt(f) ? "hit" : "late", figure: i };
      }
    }
    return { kind: "flying" };
  }

  // ---------------------------------------------------------------- 撃つ

  /** この回でまだ撃てるか（撃てる人で、まだ撃っておらず、締め切り前） */
  canShoot(p: PlayerId): boolean {
    return !this.ended && this.closingAt == null && this.active.has(p) && !this.used.has(p);
  }

  /** 不審者が撃たれて、入力を締め切った（勝者の確定待ちを含む） */
  get closed(): boolean {
    return this.ended != null || this.closingAt != null;
  }

  /**
   * 撃った。数えないもの（撃てない人・2 発目・締め切り後・回の開始前）は null。
   * 締め切り（最初の命中から graceMs）までに届いたものは、押した時刻で判定する。
   */
  shoot(p: PlayerId, at: number, receivedAt: number): ShotRecord | null {
    if (this.ended || !this.shooters.has(p) || this.used.has(p)) return null;
    if (this.closingAt != null && receivedAt > this.closingAt) return null;
    if (at < this.startAt) return null;
    this.used.add(p);
    const c = this.classify(at);
    const reaction = c.kind === "flying" ? null : at - this.figures[c.figure].revealAt!;
    const shot: ShotRecord = { player: p, at, receivedAt, kind: c.kind, reaction, figure: c.kind === "flying" ? null : c.figure, points: c.kind === "flying" || c.kind === "misfire" ? -1 : 0 };
    this.shots.push(shot);
    if (c.kind === "hit" && this.closingAt == null) this.closingAt = receivedAt + this.opts.graceMs;
    this.checkAllOut();
    return shot;
  }

  /** 切断した人は撃てない人として扱う（戻っても、この回は不参加） */
  setInactive(p: PlayerId): void {
    this.active.delete(p);
    this.checkAllOut();
  }

  /** 撃てる人が全員いなくなった（全員が誤射かフライング・切断）なら終わる */
  private checkAllOut(): void {
    if (this.ended || this.closingAt != null) return;
    if ([...this.active].every((p) => this.used.has(p))) this.finish("allout", []);
  }

  // ---------------------------------------------------------------- 時間で決まること

  /** 毎フレーム呼ぶ。この回が終わったら結果を返す（終わった後も同じ結果を返す） */
  update(now: number): RoundResult | null {
    if (this.ended) return this.ended;
    if (this.closingAt != null && now >= this.closingAt) {
      const hits = this.shots.filter((s) => s.kind === "hit");
      const first = Math.min(...hits.map((s) => s.at));
      const tie = this.opts.tieMs ?? 1;
      const winners: PlayerId[] = [];
      for (const s of hits) {
        if (s.at - first < tie) {
          s.points = 1;
          winners.push(s.player);
        } else s.kind = "slow";
      }
      return this.finish("hit", winners);
    }
    // 不審者が逃げた（逃げる直前に押した分が届くのを graceMs 待つ）
    const f = this.current;
    if (this.closingAt == null && f?.identity === "suspect" && f.revealAt != null && now >= this.suspectGoneAt(f) + this.opts.graceMs) return this.finish("timeout", []);
    return null;
  }

  private finish(end: RoundEnd, winners: PlayerId[]): RoundResult {
    const points: Record<PlayerId, number> = {};
    for (const p of this.shooters) points[p] = 0;
    for (const s of this.shots) points[s.player] += s.points;
    const hit = this.shots.find((s) => s.kind === "hit");
    this.ended = { end, winners, points, shots: [...this.shots], target: hit?.figure ?? null };
    return this.ended;
  }

  get result(): RoundResult | null {
    return this.ended;
  }
}

/** 勝者の確定を待つ時間：参加者の RTT の最大 + 50ms（100〜300ms） */
export function graceFor(rtts: (number | null)[]): number {
  const max = Math.max(0, ...rtts.map((r) => r ?? 0));
  return Math.min(300, Math.max(100, max + 50));
}
