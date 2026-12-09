// 汎用コントローラの宣言的 UI 定義。親機がこの JSON を送り、スマホが描画する。
// 部品の id は ControlEvent.id として返ってくる。
import type { Expression } from "../avatar/parts";

export type Tone = "normal" | "primary" | "danger" | "success";

export type UiNode =
  /**
   * ボタン。hold:true なら press と release を両方送る（押しっぱなしの判定用）。
   * size "fill" は画面の残りいっぱいに広がる（早撃ちのトリガーなど）。
   * haptic は押したときの振動（ms かパターン。0 で振動なし。既定 12）
   */
  | { type: "button"; id: string; label: string; tone?: Tone; color?: string; size?: "m" | "l" | "xl" | "fill"; disabled?: boolean; hold?: boolean; haptic?: number | number[] }
  /** 十字キー。押した方向と、離したとき none を送る */
  | { type: "dpad"; id: string }
  /** アナログスティック。input チャネルで rate Hz（既定 30）まで送る。x,y は -1〜1 */
  | { type: "stick"; id: string; rate?: number }
  /**
   * タッチパッド（画面の残りいっぱい）。指を置いてからの移動量（CSS px、置いた点からの合計）を送る。
   * 置いた・離したは ctrl、動かしている間は input チャネルで rate Hz（既定 60）まで。
   * 指を置いた瞬間の操作対象の位置と結び付ける「相対操作」は親機側の PadTracker（core/game/pad.ts）で行う
   */
  | { type: "pad"; id: string; rate?: number; label?: string }
  /**
   * スマホの向き（ジャイロ）。センサーの許可（iOS はタップが要る）→「構えた！」で基底を取る → 基底からの回転を
   * ControlEvent "motion" で input チャネルに rate Hz（既定 60）まで送る。
   * 基底を取ると submit（value は calibrate の値か "base"）を送る。calibrate を変えた画面を送ると、もう一度構えから。
   * hold を付けると、画面の残りいっぱいが「押している間」の領域になる（press / release を hold.id で送る）
   */
  | { type: "motion"; id: string; rate?: number; calibrate?: string; prompt?: string; hold?: { id: string; label: string } }
  /** 選択肢。multi なら submit で配列を送る */
  | { type: "choices"; id: string; options: { value: string; label: string; disabled?: boolean }[]; multi?: boolean; submitLabel?: string }
  | { type: "text"; id: string; label?: string; placeholder?: string; value?: string; maxLength?: number; submitLabel?: string }
  | { type: "number"; id: string; label?: string; min?: number; max?: number; step?: number; value?: number; submitLabel?: string }
  | { type: "message"; text: string; size?: "s" | "m" | "l" | "xl"; tone?: Tone }
  /** 待機画面（くるくる＋文言） */
  | { type: "wait"; text?: string }
  /** プレイヤーのアバター。player を省くと自分。label で名前を添える（勝った人を喜び顔で見せる、など） */
  | { type: "avatar"; player?: string; expression?: Expression; size?: "s" | "m" | "l" | "xl"; label?: boolean }
  | { type: "row"; children: UiNode[] }
  | { type: "column"; children: UiNode[] }
  /** 宣言的 UI で足りないときの逃げ道。games/<game>/controller.ts の mount を呼ぶ */
  | { type: "custom"; game: string; props?: unknown };

export interface UiScreen {
  /** 同じ key の画面を再送したときは、入力中の値を残したまま差し替える */
  key?: string;
  title?: string;
  /** 推奨の向き。合わないときは回転の案内を出す */
  orientation?: "portrait" | "landscape" | "any";
  /** 画面の色（プレイヤー色などを渡す） */
  accent?: string;
  body: UiNode[];
}

/** 部品の種類の一覧（検証とテスト用） */
export const UI_NODE_TYPES = ["button", "dpad", "stick", "pad", "motion", "choices", "text", "number", "message", "wait", "avatar", "row", "column", "custom"] as const;
