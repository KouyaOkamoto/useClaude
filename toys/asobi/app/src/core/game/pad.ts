// タッチパッド（UI 部品 "pad"）の相対操作を、親機の操作対象の位置に結び付ける。
//
//   指を置いた瞬間：そのときの操作対象の位置を「起点」にする
//   動かしている間：起点 ＋ 指を置いた点からの移動量 × gain を目標の位置にする
//   指を離してまた置く：その時点の操作対象の位置を新しい起点にする（飛ばない）
//
// 目標が動ける範囲の外に出たら、行き過ぎた分は捨てる（起点をずらす）。マウスのカーソルが画面の端で止まるのと同じで、
// 押し込んだ指を戻すとすぐ戻る向きに動く。
// move は順序なし・再送なしのチャネルで届くので、指を置いてからの「合計」の移動量を使う（落ちても次の値で取り戻せる）。
// 指の番号（stroke）で、前の指の遅れて届いた move を見分けて捨てる。start より先に move が届いたときは、そこで指を置いたことにする。
import type { ControlEvent } from "../protocol/messages";

export interface Vec {
  x: number;
  y: number;
}

export interface PadTrackerOptions {
  /** 1 CSS px の指の移動が、操作対象の何単位になるか */
  gain: number;
  /** 動ける範囲に収める（範囲の中ならそのまま返す） */
  clamp?: (p: Vec) => Vec;
}

type PadEvent = Extract<ControlEvent, { kind: "pad" }>;

export class PadTracker {
  /** 指を置いているか */
  active = false;
  private stroke: number | null = null;
  private readonly ended: number[] = [];
  private anchor: Vec = { x: 0, y: 0 };
  private delta: Vec = { x: 0, y: 0 };
  private targetPos: Vec | null = null;
  /** この指で最後に使った move の時刻（順序なしで届くので、古いものは捨てる） */
  private lastAt = -Infinity;

  constructor(public opts: PadTrackerOptions) {}

  /**
   * パッドのイベントを受け取る。current はいまの操作対象の位置（指を置いたときの起点になる）。
   * 目標が変わったら true
   */
  onEvent(ev: PadEvent, current: Vec): boolean {
    if (this.ended.includes(ev.stroke)) return false; // 離した後に遅れて届いた
    if (ev.stroke === this.stroke && ev.phase === "start") return false; // move が先に届いて、もう置いたことにしてある
    if (ev.stroke !== this.stroke) {
      // 新しい指。start が遅れて move が先に届いたときは、いまの移動量の分だけ起点をずらして飛ばないようにする
      this.stroke = ev.stroke;
      this.active = true;
      this.anchor = { x: current.x - ev.dx * this.opts.gain, y: current.y - ev.dy * this.opts.gain };
      this.delta = { x: ev.dx, y: ev.dy };
      this.targetPos = { ...current };
      this.lastAt = -Infinity;
    }
    if (ev.phase === "move") {
      if (ev.at < this.lastAt) return false;
      this.lastAt = ev.at;
    }
    if (ev.phase === "end") {
      this.update(ev.dx, ev.dy);
      this.active = false;
      this.ended.push(ev.stroke);
      if (this.ended.length > 8) this.ended.shift();
      this.stroke = null;
      return true;
    }
    return this.update(ev.dx, ev.dy);
  }

  private update(dx: number, dy: number): boolean {
    this.delta = { x: dx, y: dy };
    const want = { x: this.anchor.x + dx * this.opts.gain, y: this.anchor.y + dy * this.opts.gain };
    const got = this.opts.clamp ? this.opts.clamp(want) : want;
    // 範囲の外に出た分は捨てる
    this.anchor.x += got.x - want.x;
    this.anchor.y += got.y - want.y;
    const changed = !this.targetPos || this.targetPos.x !== got.x || this.targetPos.y !== got.y;
    this.targetPos = got;
    return changed;
  }

  /** 目標の位置（まだ一度も指を置いていなければ null） */
  get target(): Vec | null {
    return this.targetPos;
  }

  /** 操作対象を動かした（サーブの位置に戻した、など）。指を置いたままなら、いまの位置を起点にし直す */
  reset(current: Vec): void {
    this.anchor = { x: current.x - this.delta.x * this.opts.gain, y: current.y - this.delta.y * this.opts.gain };
    this.targetPos = { ...current };
  }
}
