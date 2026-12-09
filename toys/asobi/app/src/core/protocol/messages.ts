// 親機とコントローラで共有するメッセージの型（ここが唯一の定義）。
// 封筒 { v, t, seq, ts, p } の t で判別する判別共用体。
import type { AvatarData } from "../avatar/schema";
import type { UiScreen } from "../ui/types";

/** プロトコルの版。互換性のない変更をしたら上げる（hello で照合し、違えば再読み込みを促す） */
export const PROTOCOL_VERSION = 1;

/** DataChannel の名前。ctrl は信頼性あり・順序保証、input は順序なし・再送なし */
export type Channel = "ctrl" | "input";

export type PlayerId = string;

/** 親機 → コントローラに見せるプレイヤーの情報 */
export interface PlayerView {
  id: PlayerId;
  name: string;
  color: string;
  /** 文字しか使えない場所（通知・ログ）用の絵文字。見た目の表示は avatar を使う */
  icon: string;
  /** 親機で正規化済みのアバター（描くときに color を渡す） */
  avatar: AvatarData;
  order: number;
  status: PlayerStatus;
}

export type PlayerStatus = "connecting" | "connected" | "disconnected" | "left";

export type RejectReason = "full" | "version" | "started" | "kicked";

/** コントローラの操作（汎用コントローラの部品から送る） */
export type ControlEvent =
  | { kind: "press"; id: string; at: number }
  | { kind: "release"; id: string; at: number }
  | { kind: "change"; id: string; value: string | number | string[]; at: number }
  | { kind: "submit"; id: string; value: string | number; at: number }
  | { kind: "dpad"; id: string; dir: DpadDir; at: number }
  | { kind: "stick"; id: string; x: number; y: number; at: number }
  /**
   * タッチパッド。stroke は指を置くたびに増える番号。dx,dy は指を置いた点からの合計の移動量（CSS px）。
   * move は input チャネル（落ちても次の値で取り戻せるよう、差分ではなく合計を送る）
   */
  | { kind: "pad"; id: string; phase: PadPhase; stroke: number; dx: number; dy: number; at: number }
  /**
   * スマホの向き（UI 部品 "motion"）。q は基底（構えたときの向き）からの回転の四元数 [x, y, z, w]（core/util/motion.ts の relativeQuat）。
   * 座標は基底を取ったときの端末の座標（x 右・y 上・z 手前）。input チャネルで送る（落ちても次の値で取り戻せる）。
   * b は基底を取った回数（変わったら前の向きとは比べられない：取り直しの前後で向きが飛ぶ）
   */
  | { kind: "motion"; id: string; q: [number, number, number, number]; at: number; b?: number };

export type PadPhase = "start" | "move" | "end";

export type DpadDir = "up" | "down" | "left" | "right" | "none";

/** コントローラ → 親機 */
export interface ToHost {
  /** 接続直後に必ず送る。token があれば同じプレイヤーとして復帰する */
  hello: { token: string | null; name: string; build: string; protocol: number; avatar?: AvatarData };
  pong: { id: number; h: number; c: number };
  /** 部品の操作。ボタン等は ctrl、スティックは input チャネルで送る */
  control: ControlEvent;
  /** ロビーでの名前などの変更 */
  profile: { name?: string; color?: string; icon?: string };
  /** アバターの変更（ロビーにいる間だけ有効。ゲーム中・結果画面の間に届いたものは親機が無視する） */
  avatar: AvatarData;
  /** カスタムコントローラ画面からのデータ */
  custom: { game: string; data: unknown };
  /** 自分から抜ける（枠を空ける） */
  leave: Record<string, never>;
}

/** 親機 → コントローラ */
export interface ToController {
  welcome: { player: PlayerView; token: string; resumed: boolean; build: string };
  reject: { reason: RejectReason; message: string };
  ping: { id: number; h: number; rtt: number | null };
  /** このプレイヤーに表示する画面（宣言的 UI）。null なら基盤のロビー画面（名前の変更など）を出す */
  ui: { screen: UiScreen | null };
  /** 全員の一覧（ロビーや結果の表示用） */
  roster: { players: PlayerView[]; you: PlayerId };
  vibrate: { pattern: number | number[] };
  sound: { name: string };
  custom: { game: string; data: unknown };
  bye: { reason: string };
}

export type Envelope<M, K extends keyof M = keyof M> = {
  [T in K]: { v: number; t: T; seq: number; ts: number; p: M[T] };
}[K];

export type HostBound = Envelope<ToHost>;
export type ControllerBound = Envelope<ToController>;
export type AnyEnvelope = HostBound | ControllerBound;

const HOST_TYPES: ReadonlySet<string> = new Set<keyof ToHost>(["hello", "pong", "control", "profile", "avatar", "custom", "leave"]);
const CTRL_TYPES: ReadonlySet<string> = new Set<keyof ToController>(["welcome", "reject", "ping", "ui", "roster", "vibrate", "sound", "custom", "bye"]);

export function isHostBound(e: { t: string }): e is HostBound {
  return HOST_TYPES.has(e.t);
}
export function isControllerBound(e: { t: string }): e is ControllerBound {
  return CTRL_TYPES.has(e.t);
}

/** 封筒を作る係（seq を数える）。送る側ごとに1つ持つ */
export class EnvelopeFactory {
  private seq = 0;
  constructor(private readonly now: () => number = () => performance.now()) {}
  make<M, K extends keyof M & string>(t: K, p: M[K]): { v: number; t: K; seq: number; ts: number; p: M[K] } {
    return { v: PROTOCOL_VERSION, t, seq: ++this.seq, ts: this.now(), p };
  }
}
