// SDP を QR に載せるための符号化。
//
// 形式（テキストの1文字目で区別）:
//   "M" + base64url(最小 SDP のバイナリ) … 既定。ufrag / pwd / fingerprint / candidate だけ送り、受信側で SDP を復元する
//   "D" + base64url(deflate-raw(JSON))     … 予備。不要な行を削った SDP をそのまま圧縮する（最小 SDP にできない SDP 用）
//
// どちらも tag（offer ごとの乱数 16bit）を持つ。answer は対応する offer の tag を持ち、
// 親機は「今表示している offer への answer か」を確かめられる。

export type SdpType = "offer" | "answer";

export interface Candidate {
  /** IPv4 / IPv6 の文字列、または mDNS 名（xxx.local） */
  address: string;
  port: number;
  protocol: "udp" | "tcp";
  type: string;
  /** tcp のとき（active / passive / so） */
  tcpType?: string;
}

export interface SdpEssentials {
  type: SdpType;
  ufrag: string;
  pwd: string;
  /** "sha-256" など */
  hashAlg: string;
  /** fingerprint のバイト列 */
  fingerprint: Uint8Array;
  setup: "actpass" | "active" | "passive";
  mid: string;
  sctpPort: number;
  maxMessageSize: number | null;
  candidates: Candidate[];
}

export interface SignalBlob {
  type: SdpType;
  tag: number;
  sdp: string;
}

export class SdpCodecError extends Error {}

// ---------------------------------------------------------------- SDP の読み書き

export function parseSdp(sdp: string, type: SdpType): SdpEssentials {
  const lines = sdp.split(/\r?\n/).filter(Boolean);
  const attr = (name: string) => lines.find((l) => l.startsWith(`a=${name}:`))?.slice(name.length + 3).trim();
  const ufrag = attr("ice-ufrag");
  const pwd = attr("ice-pwd");
  const fp = attr("fingerprint");
  const setup = attr("setup");
  const mid = attr("mid") ?? "0";
  if (!ufrag || !pwd || !fp || !setup) throw new SdpCodecError("SDP に ice-ufrag / ice-pwd / fingerprint / setup がない");
  if (lines.filter((l) => l.startsWith("m=")).length !== 1 || !lines.some((l) => l.startsWith("m=application"))) {
    throw new SdpCodecError("DataChannel だけの SDP ではない");
  }
  const [hashAlg, hex] = fp.split(/\s+/);
  const fingerprint = new Uint8Array(hex.split(":").map((b) => parseInt(b, 16)));
  if (setup !== "actpass" && setup !== "active" && setup !== "passive") throw new SdpCodecError(`setup が不明: ${setup}`);
  const candidates: Candidate[] = [];
  for (const l of lines) {
    if (!l.startsWith("a=candidate:")) continue;
    const c = parseCandidateLine(l.slice(2));
    if (c) candidates.push(c);
  }
  const mms = attr("max-message-size");
  return {
    type,
    ufrag,
    pwd,
    hashAlg: hashAlg.toLowerCase(),
    fingerprint,
    setup,
    mid,
    sctpPort: Number(attr("sctp-port") ?? 5000),
    maxMessageSize: mms ? Number(mms) : null,
    candidates,
  };
}

/** "candidate:..." の1行（a= なし）を読む */
export function parseCandidateLine(line: string): Candidate | null {
  const m = line.replace(/^a=/, "").match(/^candidate:\S+ \d+ (\S+) \d+ (\S+) (\d+) typ (\S+)(.*)$/i);
  if (!m) return null;
  const protocol = m[1].toLowerCase();
  if (protocol !== "udp" && protocol !== "tcp") return null;
  const tcpType = m[5].match(/tcptype (\S+)/)?.[1];
  return { protocol, address: m[2], port: Number(m[3]), type: m[4], ...(tcpType ? { tcpType } : {}) };
}

export function addressKind(address: string): "ipv4" | "ipv6" | "mdns" | "unknown" {
  if (/\.local$/i.test(address)) return "mdns";
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(address)) return "ipv4";
  if (address.includes(":")) return "ipv6";
  return "unknown";
}

/** 最小限の情報から、ブラウザが受け付ける SDP を組み立てる */
export function buildSdp(e: SdpEssentials): string {
  const fpHex = [...e.fingerprint].map((b) => b.toString(16).padStart(2, "0").toUpperCase()).join(":");
  const sessionId = String(Math.floor(Math.random() * 1e15));
  const out = [
    "v=0",
    `o=- ${sessionId} 2 IN IP4 127.0.0.1`,
    "s=-",
    "t=0 0",
    `a=group:BUNDLE ${e.mid}`,
    "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
    "c=IN IP4 0.0.0.0",
  ];
  e.candidates.forEach((c, i) => {
    // 優先度は元の順序を保つように付け直す（host candidate の典型値から 1 ずつ下げる）
    const prio = (c.protocol === "udp" ? 2122260223 : 1518280447) - i;
    const tcp = c.protocol === "tcp" ? ` tcptype ${c.tcpType ?? "passive"}` : "";
    out.push(`a=candidate:${i + 1} 1 ${c.protocol} ${prio} ${c.address} ${c.port} typ ${c.type}${tcp} generation 0`);
  });
  out.push(
    "a=end-of-candidates",
    `a=ice-ufrag:${e.ufrag}`,
    `a=ice-pwd:${e.pwd}`,
    `a=fingerprint:${e.hashAlg} ${fpHex}`,
    `a=setup:${e.setup}`,
    `a=mid:${e.mid}`,
    `a=sctp-port:${e.sctpPort}`,
  );
  if (e.maxMessageSize != null) out.push(`a=max-message-size:${e.maxMessageSize}`);
  return out.join("\r\n") + "\r\n";
}

/** 接続に要らない行を削る（D 形式用。最小 SDP にできないときの予備） */
export function trimSdp(sdp: string): string {
  const drop = [/^a=extmap-allow-mixed/, /^a=msid-semantic/, /^a=ice-options/, /^a=candidate:.* tcp .*tcptype active/i];
  return (
    sdp
      .split(/\r?\n/)
      .filter((l) => l && !drop.some((r) => r.test(l)))
      .map((l) => l.replace(/ generation \d+| network-id \d+| network-cost \d+/g, ""))
      .join("\r\n") + "\r\n"
  );
}

// ---------------------------------------------------------------- 最小 SDP のバイナリ

const HASHES = ["sha-256", "sha-384", "sha-512", "sha-1"] as const;
const HASH_LEN: Record<string, number> = { "sha-256": 32, "sha-384": 48, "sha-512": 64, "sha-1": 20 };
const SETUPS = ["actpass", "active", "passive"] as const;
const FORMAT_VERSION = 1;
const UUID_MDNS = /^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})\.local$/;

// 候補の種類（下位3bit）と付加ビット
const K_IPV4 = 0, K_IPV6 = 1, K_MDNS_UUID = 2, K_NAME = 3;
const F_TCP = 0x08, F_TCP_PASSIVE = 0x10, F_NOT_HOST = 0x20;

/** 最小 SDP にできるか（できなければ D 形式を使う） */
export function canMinimize(e: SdpEssentials): boolean {
  return (
    e.mid === "0" &&
    e.sctpPort === 5000 &&
    HASHES.includes(e.hashAlg as (typeof HASHES)[number]) &&
    e.fingerprint.length === HASH_LEN[e.hashAlg] &&
    e.ufrag.length < 256 &&
    e.pwd.length < 256 &&
    /^[\x21-\x7e]+$/.test(e.ufrag + e.pwd)
  );
}

/** 送る価値のある候補だけ残す（tcp active は相手から張れないので捨てる。同じものは1つに） */
export function usefulCandidates(cs: Candidate[]): Candidate[] {
  const seen = new Set<string>();
  return cs.filter((c) => {
    if (c.protocol === "tcp" && c.tcpType !== "passive") return false;
    const k = `${c.protocol}/${c.address}/${c.port}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function encodeMinimal(e: SdpEssentials, tag: number): Uint8Array {
  if (!canMinimize(e)) throw new SdpCodecError("最小 SDP にできない");
  const b: number[] = [];
  const typeBit = e.type === "answer" ? 1 : 0;
  b.push(FORMAT_VERSION);
  b.push(typeBit | (SETUPS.indexOf(e.setup) << 1) | (HASHES.indexOf(e.hashAlg as (typeof HASHES)[number]) << 3));
  b.push((tag >> 8) & 0xff, tag & 0xff);
  pushStr(b, e.ufrag);
  pushStr(b, e.pwd);
  b.push(...e.fingerprint);
  // max-message-size は 2^k の近似で1バイト（0 = 書かない）。小さめに丸める（受け側の上限を超えないため）
  b.push(e.maxMessageSize ? Math.min(255, Math.floor(Math.log2(e.maxMessageSize))) : 0);
  const cands = usefulCandidates(e.candidates).slice(0, 255);
  b.push(cands.length);
  for (const c of cands) {
    let flags = 0;
    if (c.protocol === "tcp") flags |= F_TCP | (c.tcpType === "passive" ? F_TCP_PASSIVE : 0);
    if (c.type !== "host") flags |= F_NOT_HOST;
    const kind = addressKind(c.address);
    const uuid = c.address.toLowerCase().match(UUID_MDNS);
    if (kind === "ipv4") {
      b.push(flags | K_IPV4, ...c.address.split(".").map(Number));
    } else if (kind === "ipv6") {
      b.push(flags | K_IPV6, ...ipv6ToBytes(c.address));
    } else if (uuid) {
      b.push(flags | K_MDNS_UUID, ...hexToBytes(uuid.slice(1).join("")));
    } else {
      b.push(flags | K_NAME);
      pushStr(b, c.address);
    }
    if (c.type !== "host") pushStr(b, c.type);
    b.push((c.port >> 8) & 0xff, c.port & 0xff);
  }
  return new Uint8Array(b);
}

export function decodeMinimal(bytes: Uint8Array): { essentials: SdpEssentials; tag: number } {
  let i = 0;
  const need = (n: number) => {
    if (i + n > bytes.length) throw new SdpCodecError("データが途中で切れている");
  };
  const u8 = () => (need(1), bytes[i++]);
  const str = () => {
    const n = u8();
    need(n);
    const s = String.fromCharCode(...bytes.subarray(i, i + n));
    i += n;
    return s;
  };
  const take = (n: number) => (need(n), bytes.slice(i, (i += n)));

  const ver = u8();
  if (ver !== FORMAT_VERSION) throw new SdpCodecError(`形式の版が違う: ${ver}`);
  const flags = u8();
  const type: SdpType = flags & 1 ? "answer" : "offer";
  const setup = SETUPS[(flags >> 1) & 3];
  const hashAlg = HASHES[(flags >> 3) & 3];
  if (!setup || !hashAlg) throw new SdpCodecError("フラグが不正");
  const tag = (u8() << 8) | u8();
  const ufrag = str();
  const pwd = str();
  const fingerprint = take(HASH_LEN[hashAlg]);
  const mmsLog = u8();
  const n = u8();
  const candidates: Candidate[] = [];
  for (let k = 0; k < n; k++) {
    const f = u8();
    const kind = f & 7;
    let address: string;
    if (kind === K_IPV4) address = [...take(4)].join(".");
    else if (kind === K_IPV6) address = bytesToIpv6(take(16));
    else if (kind === K_MDNS_UUID) {
      const h = bytesToHex(take(16));
      address = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}.local`;
    } else if (kind === K_NAME) address = str();
    else throw new SdpCodecError("候補の種類が不正");
    const ctype = f & F_NOT_HOST ? str() : "host";
    const port = (u8() << 8) | u8();
    const tcp = !!(f & F_TCP);
    candidates.push({ address, port, protocol: tcp ? "tcp" : "udp", type: ctype, ...(tcp ? { tcpType: f & F_TCP_PASSIVE ? "passive" : "active" } : {}) });
  }
  if (i !== bytes.length) throw new SdpCodecError("余分なデータがある");
  return {
    tag,
    essentials: { type, ufrag, pwd, hashAlg, fingerprint, setup, mid: "0", sctpPort: 5000, maxMessageSize: mmsLog ? 2 ** mmsLog : null, candidates },
  };
}

// ---------------------------------------------------------------- テキスト形式（QR の中身）

export async function encodeSignal(blob: SignalBlob, opts: { forceDeflate?: boolean } = {}): Promise<string> {
  if (!opts.forceDeflate) {
    try {
      const e = parseSdp(blob.sdp, blob.type);
      if (canMinimize(e)) return "M" + toBase64Url(encodeMinimal(e, blob.tag));
    } catch (err) {
      if (!(err instanceof SdpCodecError)) throw err;
    }
  }
  const json = JSON.stringify({ y: blob.type === "answer" ? "a" : "o", g: blob.tag, s: trimSdp(blob.sdp) });
  return "D" + toBase64Url(await deflate(new TextEncoder().encode(json)));
}

export async function decodeSignal(text: string): Promise<SignalBlob> {
  const t = extractSignalText(text);
  const body = t.slice(1);
  if (t[0] === "M") {
    const { essentials, tag } = decodeMinimal(fromBase64Url(body));
    return { type: essentials.type, tag, sdp: buildSdp(essentials) };
  }
  if (t[0] === "D") {
    let o: { y: string; g: number; s: string };
    try {
      o = JSON.parse(new TextDecoder().decode(await inflate(fromBase64Url(body))));
    } catch {
      throw new SdpCodecError("D 形式を読めない");
    }
    if ((o.y !== "o" && o.y !== "a") || typeof o.g !== "number" || typeof o.s !== "string") throw new SdpCodecError("D 形式の中身が不正");
    return { type: o.y === "a" ? "answer" : "offer", tag: o.g, sdp: o.s };
  }
  throw new SdpCodecError("接続用のコードではない");
}

/** URL（…play.html#o=XXXX）や前後の空白が付いていても、符号化した部分だけを取り出す */
export function extractSignalText(text: string): string {
  const s = text.trim();
  const m = s.match(/[#&?]o=([A-Za-z0-9_-]+)/);
  const t = m ? m[1] : s.replace(/\s+/g, "");
  if (!/^[MD][A-Za-z0-9_-]+$/.test(t)) throw new SdpCodecError("接続用のコードではない");
  return t;
}

export function randomTag(): number {
  return (Math.random() * 0x10000) | 0;
}

// ---------------------------------------------------------------- 下回り

function pushStr(b: number[], s: string): void {
  if (s.length > 255) throw new SdpCodecError("文字列が長すぎる");
  b.push(s.length);
  for (let k = 0; k < s.length; k++) {
    const c = s.charCodeAt(k);
    if (c > 0x7e) throw new SdpCodecError("ASCII でない文字");
    b.push(c);
  }
}

function hexToBytes(hex: string): number[] {
  const out: number[] = [];
  for (let k = 0; k < hex.length; k += 2) out.push(parseInt(hex.slice(k, k + 2), 16));
  return out;
}
function bytesToHex(b: Uint8Array): string {
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export function ipv6ToBytes(addr: string): number[] {
  const a = addr.replace(/^\[|\]$/g, "").split("%")[0];
  const [head, tail] = a.includes("::") ? a.split("::") : [a, null];
  const hs = head ? head.split(":") : [];
  const ts = tail ? tail.split(":") : [];
  const groups = tail === null ? hs : [...hs, ...Array(8 - hs.length - ts.length).fill("0"), ...ts];
  if (groups.length !== 8) throw new SdpCodecError(`IPv6 を読めない: ${addr}`);
  return groups.flatMap((g) => {
    const v = parseInt(g || "0", 16);
    return [(v >> 8) & 0xff, v & 0xff];
  });
}

export function bytesToIpv6(b: Uint8Array): string {
  const g: string[] = [];
  for (let k = 0; k < 16; k += 2) g.push(((b[k] << 8) | b[k + 1]).toString(16));
  // 最長の 0 の並びを :: に縮める
  let best = -1, bestLen = 0;
  for (let k = 0; k < 8; ) {
    if (g[k] !== "0") { k++; continue; }
    let j = k;
    while (j < 8 && g[j] === "0") j++;
    if (j - k > bestLen && j - k > 1) { best = k; bestLen = j - k; }
    k = j;
  }
  if (best < 0) return g.join(":");
  return `${g.slice(0, best).join(":")}::${g.slice(best + bestLen).join(":")}`;
}

export function toBase64Url(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  let bin: string;
  try {
    bin = atob(b64);
  } catch {
    throw new SdpCodecError("base64url として読めない");
  }
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}
export function deflate(data: Uint8Array): Promise<Uint8Array> {
  return pipe(data, new CompressionStream("deflate-raw"));
}
export function inflate(data: Uint8Array): Promise<Uint8Array> {
  return pipe(data, new DecompressionStream("deflate-raw"));
}
