// WebRTC の offer / answer の作成と適用（シグナリングの「運び方」とは独立）
import { waitIceGathering, WebRTCTransport } from "../transport/webrtc";
import { decodeSignal, encodeSignal, randomTag, SdpCodecError } from "./sdp";

export interface PreparedOffer {
  tag: number;
  /** QR やテキストで運ぶ文字列（M… / D…） */
  text: string;
  transport: WebRTCTransport;
  /** ICE 収集がタイムアウトしたか（候補が足りない可能性） */
  gathering: "complete" | "timeout";
}

/** 親機：次の参加者用の offer を作る */
export async function prepareOffer(opts: { iceTimeoutMs: number; forceDeflate?: boolean }): Promise<PreparedOffer> {
  const transport = new WebRTCTransport();
  const pc = transport.pc;
  await pc.setLocalDescription(await pc.createOffer());
  const gathering = await waitIceGathering(pc, opts.iceTimeoutMs);
  const tag = randomTag();
  const text = await encodeSignal({ type: "offer", tag, sdp: pc.localDescription!.sdp }, { forceDeflate: opts.forceDeflate });
  return { tag, text, transport, gathering };
}

export class SignalMismatchError extends Error {}

/** 親機：answer を受け取って接続を始める（開くのは transport.connect() で待つ） */
export async function acceptAnswer(offer: PreparedOffer, answerText: string, connectTimeoutMs = 20000): Promise<void> {
  const blob = await decodeSignal(answerText);
  if (blob.type !== "answer") throw new SignalMismatchError("これは親機の QR（offer）です。スマホに表示された QR を読んでください");
  if (blob.tag !== offer.tag) throw new SignalMismatchError("古い QR への返事です。スマホでもう一度いまの QR を読んでください");
  await offer.transport.pc.setRemoteDescription({ type: "answer", sdp: blob.sdp });
  offer.transport.markConnecting(connectTimeoutMs);
}

export interface PreparedAnswer {
  text: string;
  transport: WebRTCTransport;
  gathering: "complete" | "timeout";
}

/** コントローラ：offer に答える */
export async function answerOffer(offerText: string, opts: { iceTimeoutMs: number; forceDeflate?: boolean; connectTimeoutMs?: number }): Promise<PreparedAnswer> {
  const blob = await decodeSignal(offerText);
  if (blob.type !== "offer") throw new SdpCodecError("これはスマホ側の QR（answer）です。親機の QR を読んでください");
  const transport = new WebRTCTransport();
  const pc = transport.pc;
  try {
    await pc.setRemoteDescription({ type: "offer", sdp: blob.sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    const gathering = await waitIceGathering(pc, opts.iceTimeoutMs);
    const text = await encodeSignal({ type: "answer", tag: blob.tag, sdp: pc.localDescription!.sdp }, { forceDeflate: opts.forceDeflate });
    transport.markConnecting(opts.connectTimeoutMs ?? 60000);
    return { text, transport, gathering };
  } catch (e) {
    transport.close("answer failed");
    throw e;
  }
}
