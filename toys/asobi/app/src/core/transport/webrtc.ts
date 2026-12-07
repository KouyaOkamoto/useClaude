// RTCDataChannel を使う Transport。
// DataChannel は negotiated（id 固定）で両側が同じものを作るので、ondatachannel を待たずに済む。
//   id 0 "ctrl"  : 信頼性あり・順序保証
//   id 1 "input" : ordered:false, maxRetransmits:0
import type { Channel } from "../protocol/messages";
import type { Wire } from "../protocol/serializer";
import { addressKind, parseCandidateLine } from "../signaling/sdp";
import { BaseTransport } from "./base";
import { emptyStats, type CandidateInfo, type TransportStats } from "./types";

export const RTC_CONFIG: RTCConfiguration = { iceServers: [] };

export class WebRTCTransport extends BaseTransport {
  readonly kind = "webrtc";
  readonly pc: RTCPeerConnection;
  private readonly channels: Record<Channel, RTCDataChannel>;
  /** 接続待ちの上限（ms）。answer を受け取ってから数える */
  private connectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(config: RTCConfiguration = RTC_CONFIG) {
    super("rtc");
    this.pc = new RTCPeerConnection(config);
    this.channels = {
      ctrl: this.pc.createDataChannel("ctrl", { negotiated: true, id: 0, ordered: true }),
      input: this.pc.createDataChannel("input", { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 }),
    };
    for (const [name, dc] of Object.entries(this.channels) as [Channel, RTCDataChannel][]) {
      dc.binaryType = "arraybuffer";
      dc.onopen = () => this.checkOpen();
      dc.onclose = () => this.fail(`${name} channel closed`, "closed");
      dc.onerror = (ev) => console.warn("DataChannel error", name, ev);
      dc.onmessage = (ev) => this.deliver(name, ev.data as Wire);
    }
    this.pc.onconnectionstatechange = () => {
      const s = this.pc.connectionState;
      if (s === "failed") this.fail("ICE/DTLS failed", "failed");
      else if (s === "closed") this.fail("pc closed", "closed");
    };
  }

  /** answer を渡した後などに呼ぶ。timeoutMs 以内に開かなければ failed */
  markConnecting(timeoutMs = 20000): void {
    this.setState("connecting");
    this.connectTimer = setTimeout(() => this.state !== "open" && this.fail("接続がタイムアウトした", "failed"), timeoutMs);
  }

  private checkOpen(): void {
    if (this.channels.ctrl.readyState === "open" && this.channels.input.readyState === "open") {
      if (this.connectTimer) clearTimeout(this.connectTimer);
      this.setState("open");
    }
  }

  protected rawSend(ch: Channel, data: Wire): void {
    const dc = this.channels[ch];
    if (dc.readyState !== "open") return;
    // input は詰まっていたら捨てる（古いスティック値を溜めても意味がない）
    if (ch === "input" && dc.bufferedAmount > 16 * 1024) return;
    try {
      if (typeof data === "string") dc.send(data);
      else dc.send(data);
    } catch (e) {
      console.warn("send failed", e);
    }
  }

  private fail(reason: string, state: "closed" | "failed"): void {
    if (this.state === "closed" || this.state === "failed") return;
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.setState(state, reason);
    try {
      this.pc.close();
    } catch {
      /* ignore */
    }
  }

  override close(reason = "closed"): void {
    this.fail(reason, "closed");
  }

  async stats(): Promise<TransportStats> {
    const out = emptyStats(this.kind);
    out.bytesSent = this.bytesSent;
    out.bytesReceived = this.bytesReceived;
    out.detail = {
      connectionState: this.pc.connectionState,
      iceConnectionState: this.pc.iceConnectionState,
      iceGatheringState: this.pc.iceGatheringState,
      signalingState: this.pc.signalingState,
    };
    // SDP に書いた候補（mDNS か実 IP かは SDP を見るのが確実）
    out.localCandidates = candidatesFromSdp(this.pc.localDescription?.sdp);
    out.remoteCandidates = candidatesFromSdp(this.pc.remoteDescription?.sdp);
    if (this.state === "closed" || this.state === "failed") return out;
    try {
      const report = await this.pc.getStats();
      const byId = new Map<string, Record<string, unknown>>();
      report.forEach((v: Record<string, unknown>) => byId.set(v.id as string, v));
      let pair: Record<string, unknown> | undefined;
      for (const v of byId.values()) {
        if (v.type === "transport" && v.selectedCandidatePairId) pair = byId.get(v.selectedCandidatePairId as string);
      }
      if (!pair) for (const v of byId.values()) if (v.type === "candidate-pair" && (v.selected || (v.nominated && v.state === "succeeded"))) pair = v;
      if (pair) {
        out.iceRtt = typeof pair.currentRoundTripTime === "number" ? pair.currentRoundTripTime * 1000 : null;
        out.selectedLocal = statCandidate(byId.get(pair.localCandidateId as string));
        out.selectedRemote = statCandidate(byId.get(pair.remoteCandidateId as string));
      }
    } catch (e) {
      out.detail.statsError = String(e);
    }
    return out;
  }
}

export function candidatesFromSdp(sdp: string | undefined): CandidateInfo[] {
  if (!sdp) return [];
  return sdp
    .split(/\r?\n/)
    .filter((l) => l.startsWith("a=candidate:"))
    .map((l) => parseCandidateLine(l.slice(2)))
    .filter((c) => c != null)
    .map((c) => ({ type: c.type, address: c.address, addressKind: addressKind(c.address), port: c.port, protocol: c.protocol }));
}

function statCandidate(v: Record<string, unknown> | undefined): CandidateInfo | null {
  if (!v) return null;
  const address = String(v.address ?? v.ip ?? "");
  return { type: String(v.candidateType ?? "?"), address, addressKind: addressKind(address), port: Number(v.port ?? 0), protocol: String(v.protocol ?? "?") };
}

/** ICE 収集の完了（または timeoutMs）まで待つ。trickle は使わない */
export function waitIceGathering(pc: RTCPeerConnection, timeoutMs: number): Promise<"complete" | "timeout"> {
  if (pc.iceGatheringState === "complete") return Promise.resolve("complete");
  return new Promise((resolve) => {
    const done = (r: "complete" | "timeout") => {
      clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", onState);
      pc.removeEventListener("icecandidate", onCand);
      resolve(r);
    };
    const onState = () => pc.iceGatheringState === "complete" && done("complete");
    const onCand = (ev: RTCPeerConnectionIceEvent) => ev.candidate === null && done("complete");
    const timer = setTimeout(() => done("timeout"), timeoutMs);
    pc.addEventListener("icegatheringstatechange", onState);
    pc.addEventListener("icecandidate", onCand);
  });
}
