// ゲームモジュール API。ゲームを追加するときの入口。
//
//   src/games/<id>/index.ts       … export default の GameModule（親機側。必須）
//   src/games/<id>/controller.ts  … export default の CustomController（宣言的 UI で足りないときだけ）
//
// ディレクトリを足すだけで自動で登録される（src/games/registry.ts）。
import type { Channel, ControlEvent, PlayerId, PlayerStatus, PlayerView } from "../protocol/messages";
import type { AvatarData } from "../avatar/schema";
import type { Expression } from "../avatar/parts";
import type { TransportStats } from "../transport/types";
import type { UiScreen } from "../ui/types";

export interface GameMeta {
  /** ディレクトリ名と同じにする（英小文字・数字・ハイフン） */
  id: string;
  name: string;
  description: string;
  minPlayers: number;
  maxPlayers: number;
  /** ゲームの途中から参加できるか（既定 false。false なら次のゲームまで待機画面） */
  joinInProgress?: boolean;
  /** 一覧で使う絵文字 */
  icon?: string;
  /** 動作確認用のサンプルなど、一覧で目立たせない */
  sample?: boolean;
}

/** ゲームから見たプレイヤー（読み取り専用。状態は基盤が更新する） */
export interface GamePlayer {
  readonly id: PlayerId;
  readonly name: string;
  readonly color: string;
  /** 文字しか使えない場所用の絵文字。見た目には avatar / ctx.avatar() を使う */
  readonly icon: string;
  /** 正規化済みのアバターのデータ（描くときは ctx.avatar を使うとプレイヤー色も付く） */
  readonly avatar: AvatarData;
  readonly order: number;
  readonly status: PlayerStatus;
}

export interface AvatarDrawOptions {
  /** px。既定 64 */
  size?: number;
  /** 既定 "normal"。勝った人を "joy" に、など */
  expression?: Expression;
  /** 丸い背景と枠（既定）か、なし */
  frame?: "circle" | "none";
}

export interface GameInput {
  player: GamePlayer;
  event: ControlEvent;
  /** event.at（押した瞬間のコントローラの時刻）を親機の時計に直した値。推定できていなければ null */
  hostAt: number | null;
  /** 親機が受け取った時刻 */
  receivedAt: number;
  channel: Channel;
}

export interface GameResult {
  title?: string;
  message?: string;
  /** 上から順位順 */
  ranking?: ResultEntry[];
  /** 大きく表示する勝者（省くと出さない） */
  winner?: PlayerId;
}

export interface ResultEntry {
  player: PlayerId;
  score?: string | number;
  note?: string;
  /** 順位（同順位を表すとき。省くと並び順） */
  rank?: number;
  /** アバターの表情（省くと 1 位は喜び、ほかはふつう） */
  expression?: Expression;
}

export type UiTarget = GamePlayer | GamePlayer[] | "all";

export interface HostGameContext {
  /** 親機の描画先（ゲーム中だけ使う。dispose で空にされる） */
  readonly root: HTMLElement;
  readonly meta: GameMeta;
  /** このゲームの参加者（切断中も含む。left は含まない） */
  players(): GamePlayer[];
  player(id: PlayerId): GamePlayer | undefined;
  /** 画面を送る。関数を渡すとプレイヤーごとに作れる（手番の人だけボタン、など） */
  setUi(target: UiTarget, screen: UiScreen | ((p: GamePlayer) => UiScreen)): void;
  /** カスタムコントローラにデータを送る */
  sendCustom(target: UiTarget, data: unknown): void;
  vibrate(target: UiTarget, pattern: number | number[]): void;
  /** 効果音。target を省くと親機で鳴らす */
  sound(name: string, target?: UiTarget): void;
  /** プレイヤーのアバター（プレイヤー色つき）の <svg>。DOM に置く */
  avatar(p: GamePlayer, opts?: AvatarDrawOptions): SVGSVGElement;
  /** canvas に描く用の画像。初回は読み込み中（img.complete が false）なので、tick で毎回描き直すときに使う */
  avatarImage(p: GamePlayer, opts?: AvatarDrawOptions): HTMLImageElement;
  /** 親機の時計（performance.now と同じ） */
  now(): number;
  /** heartbeat で測った RTT（ms） */
  rtt(p: GamePlayer): number | null;
  /** クロックオフセット（コントローラ − 親機、ms）と誤差の目安 */
  clock(p: GamePlayer): { offset: number | null; uncertainty: number | null };
  /** ゲームを終えて結果画面へ */
  end(result: GameResult): void;
}

export interface HostGame {
  init(ctx: HostGameContext): void | Promise<void>;
  /** 途中参加（meta.joinInProgress のときだけ） */
  onPlayerJoin?(p: GamePlayer): void;
  /** 切断（disconnected：戻ってくるかも）・退室（left） */
  onPlayerLeave?(p: GamePlayer, reason: "disconnected" | "left"): void;
  /** 切断から戻った（画面は基盤が送り直す） */
  onPlayerReturn?(p: GamePlayer): void;
  onInput(input: GameInput): void;
  onCustom?(p: GamePlayer, data: unknown): void;
  /** 毎フレーム（requestAnimationFrame）。dt は秒 */
  tick?(dt: number, now: number): void;
  dispose(): void;
}

export interface GameModule {
  meta: GameMeta;
  create(): HostGame;
}

// ---------------------------------------------------------------- コントローラ側の逃げ道

export interface CustomControllerApi {
  readonly me: PlayerView;
  /** 親機のゲームへ（HostGame.onCustom に届く） */
  send(data: unknown): void;
  /** 親機の ctx.sendCustom から */
  onMessage(cb: (data: unknown) => void): () => void;
  /** 汎用の操作イベントとして送る（HostGame.onInput に届く） */
  sendControl(ev: ControlEvent): void;
  vibrate(pattern: number | number[]): void;
  /** 自分の通信路の状態（診断用） */
  stats(): Promise<TransportStats>;
}

export interface CustomControllerInstance {
  update?(props: unknown): void;
  unmount(): void;
}

export interface CustomController {
  mount(el: HTMLElement, props: unknown, api: CustomControllerApi): CustomControllerInstance;
}
