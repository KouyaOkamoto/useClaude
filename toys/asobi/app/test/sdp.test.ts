import { describe, expect, it } from "vitest";
import {
  buildSdp, bytesToIpv6, decodeMinimal, decodeSignal, encodeMinimal, encodeSignal, extractSignalText, ipv6ToBytes,
  parseCandidateLine, parseSdp, SdpCodecError, trimSdp, usefulCandidates,
} from "../src/core/signaling/sdp";

// Chromium（headless）で採取した SDP。mDNS の host candidate
const CHROME_OFFER_MDNS =
  "v=0\r\no=- 8948464682924442501 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0\r\na=extmap-allow-mixed\r\na=msid-semantic: WMS\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\nc=IN IP4 0.0.0.0\r\na=candidate:1932438847 1 udp 2113937151 6f4e15d5-6223-469e-a034-a919e1508da9.local 50514 typ host generation 0 network-cost 999\r\na=ice-ufrag:9hTR\r\na=ice-pwd:hQBKrTs8WGl/1Eaa7IN6RcEZ\r\na=ice-options:trickle\r\na=fingerprint:sha-256 49:EF:48:A5:F9:D2:2F:75:23:04:F8:D1:FD:D0:AF:BF:70:5F:F9:82:81:9B:07:96:4A:8E:50:D4:56:7C:8A:0A\r\na=setup:actpass\r\na=mid:0\r\na=sctp-port:5000\r\na=max-message-size:262144\r\n";
const CHROME_ANSWER_MDNS =
  "v=0\r\no=- 4436027104602513301 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0\r\na=extmap-allow-mixed\r\na=msid-semantic: WMS\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\nc=IN IP4 0.0.0.0\r\na=candidate:1314738767 1 udp 2113937151 6f4e15d5-6223-469e-a034-a919e1508da9.local 59029 typ host generation 0 network-cost 999\r\na=ice-ufrag:gYDi\r\na=ice-pwd:QfjJ36Xnhz9CFms+9YIt3560\r\na=ice-options:trickle\r\na=fingerprint:sha-256 4C:D7:F5:A6:9D:7B:EC:63:72:EB:17:C5:00:B6:97:B3:E3:93:AC:80:9B:85:05:86:BD:8B:55:77:E6:0B:96:39\r\na=setup:active\r\na=mid:0\r\na=sctp-port:5000\r\na=max-message-size:262144\r\n";
// カメラ許可ありの Chromium（実 IP、tcp active つき）
const CHROME_OFFER_REAL =
  "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\na=group:BUNDLE 0\r\na=extmap-allow-mixed\r\na=msid-semantic: WMS\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\nc=IN IP4 0.0.0.0\r\na=candidate:1557327700 1 udp 2122260223 192.168.43.1 51968 typ host generation 0 network-id 1\r\na=candidate:4248304929 1 tcp 1518280447 192.168.43.1 9 typ host tcptype active generation 0 network-id 1\r\na=candidate:22 1 udp 2122194687 fe80::1c2b:3ff:fe4a:9 40001 typ host generation 0 network-id 2\r\na=ice-ufrag:Ut5H\r\na=ice-pwd:SHnIWq+lagXXJYXTSjcwhIcx\r\na=ice-options:trickle\r\na=fingerprint:sha-256 04:1E:E7:54:A8:A7:2C:6B:92:F2:0E:6B:A5:D8:67:15:B7:18:7F:7C:AE:15:5D:DA:58:7F:9B:FF:88:36:DB:F8\r\na=setup:actpass\r\na=mid:0\r\na=sctp-port:5000\r\na=max-message-size:262144\r\n";
// Firefox 風（ufrag 8 文字、pwd 32 文字、max-message-size が大きい）
const FIREFOX_ANSWER =
  "v=0\r\no=mozilla...THIS_IS_SDPARTA-99.0 6 0 IN IP4 0.0.0.0\r\ns=-\r\nt=0 0\r\na=fingerprint:sha-256 AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99\r\na=group:BUNDLE 0\r\na=ice-options:trickle\r\na=msid-semantic:WMS *\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\nc=IN IP4 0.0.0.0\r\na=candidate:0 1 UDP 2122252543 10.0.0.12 52341 typ host\r\na=candidate:1 1 TCP 2105524479 10.0.0.12 9 typ host tcptype active\r\na=sendrecv\r\na=end-of-candidates\r\na=ice-pwd:0123456789abcdef0123456789abcdef\r\na=ice-ufrag:a1b2c3d4\r\na=mid:0\r\na=setup:active\r\na=sctp-port:5000\r\na=max-message-size:1073741823\r\n";

describe("SDP の読み取り", () => {
  it("必要な項目を取り出す", () => {
    const e = parseSdp(CHROME_OFFER_MDNS, "offer");
    expect(e.ufrag).toBe("9hTR");
    expect(e.pwd).toBe("hQBKrTs8WGl/1Eaa7IN6RcEZ");
    expect(e.hashAlg).toBe("sha-256");
    expect(e.fingerprint.length).toBe(32);
    expect(e.fingerprint[0]).toBe(0x49);
    expect(e.setup).toBe("actpass");
    expect(e.candidates).toEqual([{ address: "6f4e15d5-6223-469e-a034-a919e1508da9.local", port: 50514, protocol: "udp", type: "host" }]);
  });

  it("Firefox の大文字 UDP/TCP も読む", () => {
    const e = parseSdp(FIREFOX_ANSWER, "answer");
    expect(e.candidates.map((c) => c.protocol)).toEqual(["udp", "tcp"]);
    expect(e.candidates[1].tcpType).toBe("active");
  });

  it("候補の行", () => {
    expect(parseCandidateLine("candidate:1 1 udp 1 1.2.3.4 5 typ srflx raddr 0.0.0.0 rport 0")).toEqual({ address: "1.2.3.4", port: 5, protocol: "udp", type: "srflx" });
    expect(parseCandidateLine("candidate:1 1 sctp 1 1.2.3.4 5 typ host")).toBeNull();
  });

  it("DataChannel 以外の SDP は断る", () => {
    expect(() => parseSdp("v=0\r\nm=audio 9 x\r\na=ice-ufrag:a\r\na=ice-pwd:b\r\na=fingerprint:sha-256 00\r\na=setup:active\r\n", "offer")).toThrow(SdpCodecError);
  });

  it("tcp active と重複を捨てる", () => {
    const e = parseSdp(CHROME_OFFER_REAL, "offer");
    expect(usefulCandidates([...e.candidates, e.candidates[0]]).map((c) => c.address)).toEqual(["192.168.43.1", "fe80::1c2b:3ff:fe4a:9"]);
  });
});

describe("最小 SDP", () => {
  for (const [name, sdp, type] of [
    ["Chrome offer（mDNS）", CHROME_OFFER_MDNS, "offer"],
    ["Chrome answer（mDNS）", CHROME_ANSWER_MDNS, "answer"],
    ["Chrome offer（実 IP・IPv6）", CHROME_OFFER_REAL, "offer"],
    ["Firefox answer", FIREFOX_ANSWER, "answer"],
  ] as const) {
    it(`${name} を往復できる`, () => {
      const e = parseSdp(sdp, type);
      const bin = encodeMinimal(e, 0xbeef);
      const { essentials: d, tag } = decodeMinimal(bin);
      expect(tag).toBe(0xbeef);
      expect(d.type).toBe(type);
      expect(d.ufrag).toBe(e.ufrag);
      expect(d.pwd).toBe(e.pwd);
      expect([...d.fingerprint]).toEqual([...e.fingerprint]);
      expect(d.setup).toBe(e.setup);
      expect(d.candidates).toEqual(usefulCandidates(e.candidates));
      // max-message-size は 2^k に切り下げ（受け側の上限は超えない）
      expect(d.maxMessageSize).toBeLessThanOrEqual(e.maxMessageSize!);
      // 復元した SDP をもう一度読むと同じ
      const again = parseSdp(buildSdp(d), type);
      expect(again.ufrag).toBe(e.ufrag);
      expect(again.candidates).toEqual(d.candidates);
      expect(bin.length).toBeLessThan(120);
    });
  }

  it("mDNS 名は 16 バイトに縮む", () => {
    const e = parseSdp(CHROME_OFFER_MDNS, "offer");
    // 1+1+2 + (1+4) + (1+24) + 32 + 1 + 1 + (1+16+2)
    expect(encodeMinimal(e, 1).length).toBe(87);
  });

  it("壊れたデータは SdpCodecError", () => {
    const bin = encodeMinimal(parseSdp(CHROME_OFFER_MDNS, "offer"), 1);
    expect(() => decodeMinimal(bin.slice(0, 20))).toThrow(SdpCodecError);
    expect(() => decodeMinimal(new Uint8Array([...bin, 0]))).toThrow(SdpCodecError);
    expect(() => decodeMinimal(new Uint8Array([9, ...bin.slice(1)]))).toThrow(SdpCodecError);
  });

  it("IPv6 の変換", () => {
    for (const a of ["fe80::1c2b:3ff:fe4a:9", "2001:db8::1", "::1", "1:2:3:4:5:6:7:8", "2001:db8:0:0:1::1"]) {
      const back = bytesToIpv6(new Uint8Array(ipv6ToBytes(a)));
      expect(ipv6ToBytes(back)).toEqual(ipv6ToBytes(a));
    }
    expect(bytesToIpv6(new Uint8Array(ipv6ToBytes("2001:db8:0:0:0:0:0:1")))).toBe("2001:db8::1");
  });
});

describe("テキスト形式（QR の中身）", () => {
  it("M 形式で往復し、answer の tag が残る", async () => {
    const text = await encodeSignal({ type: "answer", tag: 1234, sdp: CHROME_ANSWER_MDNS });
    expect(text[0]).toBe("M");
    expect(text.length).toBeLessThan(130);
    const back = await decodeSignal(text);
    expect(back.type).toBe("answer");
    expect(back.tag).toBe(1234);
    expect(parseSdp(back.sdp, "answer").pwd).toBe("QfjJ36Xnhz9CFms+9YIt3560");
  });

  it("D 形式（deflate）でも往復できる", async () => {
    const text = await encodeSignal({ type: "offer", tag: 7, sdp: CHROME_OFFER_REAL }, { forceDeflate: true });
    expect(text[0]).toBe("D");
    const back = await decodeSignal(text);
    expect(back).toMatchObject({ type: "offer", tag: 7 });
    expect(back.sdp).toBe(trimSdp(CHROME_OFFER_REAL));
    expect(back.sdp).not.toContain("tcptype active");
    expect(back.sdp).not.toContain("extmap-allow-mixed");
  });

  it("最小にできない SDP は自動で D 形式になる", async () => {
    const odd = CHROME_OFFER_MDNS.replace("a=mid:0", "a=mid:data");
    const text = await encodeSignal({ type: "offer", tag: 1, sdp: odd });
    expect(text[0]).toBe("D");
    expect((await decodeSignal(text)).sdp).toContain("a=mid:data");
  });

  it("URL や空白から取り出す", () => {
    expect(extractSignalText("https://x.github.io/useClaude/toys/asobi/play.html#o=MAbc_-1")).toBe("MAbc_-1");
    expect(extractSignalText("  MAb\nc  ")).toBe("MAbc");
    expect(() => extractSignalText("hello")).toThrow(SdpCodecError);
    expect(() => extractSignalText("https://example.com/")).toThrow(SdpCodecError);
  });
});
