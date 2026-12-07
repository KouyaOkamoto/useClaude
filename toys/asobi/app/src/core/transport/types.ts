// Transport 層の抽象。1本の Transport は「親機 ⇔ コントローラ1台」の通信路。
// ctrl: 信頼性あり・順序保証 / input: 順序なし・再送なし（高頻度の入力用）
import type { Channel } from "../protocol/messages";
import type { Wire } from "../protocol/serializer";
import type { Unsubscribe } from "../util/emitter";

export type TransportState = "new" | "connecting" | "open" | "closed" | "failed";

export interface CandidateInfo {
  /** host / srflx / prflx / relay */
  type: string;
  /** 実 IP か、mDNS（xxx.local）で隠されたものか */
  address: string;
  addressKind: "ipv4" | "ipv6" | "mdns" | "unknown";
  port: number;
  protocol: string;
}

export interface TransportStats {
  kind: string;
  /** ICE が測った RTT（ms）。分からなければ null */
  iceRtt: number | null;
  localCandidates: CandidateInfo[];
  remoteCandidates: CandidateInfo[];
  selectedLocal: CandidateInfo | null;
  selectedRemote: CandidateInfo | null;
  bytesSent: number;
  bytesReceived: number;
  /** 状態の詳細（connectionState / iceConnectionState など） */
  detail: Record<string, string>;
}

export interface Transport {
  /** この通信路の id（ログ・診断用） */
  readonly id: string;
  /** "webrtc" / "broadcast" / "loopback" */
  readonly kind: string;
  readonly state: TransportState;
  /** 開くまで待つ（すでに開いていればすぐ返る）。失敗したら例外 */
  connect(): Promise<void>;
  /** 開いていなければ黙って捨てる（input は元々落ちてもよい。ctrl は上位層が再接続で回復する） */
  send(channel: Channel, data: Wire): void;
  onMessage(cb: (channel: Channel, data: Wire) => void): Unsubscribe;
  onStateChange(cb: (state: TransportState) => void): Unsubscribe;
  /** closed / failed になったとき1回だけ呼ばれる */
  onClose(cb: (reason: string) => void): Unsubscribe;
  close(reason?: string): void;
  stats(): Promise<TransportStats>;
}

/** 親機側で新しい通信路を受け付ける口（BroadcastChannel なら自動、WebRTC ならシグナリング経由） */
export interface TransportAcceptor {
  readonly kind: string;
  onConnection(cb: (t: Transport) => void): Unsubscribe;
  close(): void;
}

export function emptyStats(kind: string): TransportStats {
  return { kind, iceRtt: null, localCandidates: [], remoteCandidates: [], selectedLocal: null, selectedRemote: null, bytesSent: 0, bytesReceived: 0, detail: {} };
}
