import { describe, expect, it } from "vitest";
import { jsonSerializer, ProtocolError } from "../src/core/protocol/serializer";
import { EnvelopeFactory, PROTOCOL_VERSION, isControllerBound, isHostBound, type ToHost } from "../src/core/protocol/messages";
import { controllerLink, hostLink } from "../src/core/protocol/link";
import { createLoopbackPair } from "../src/core/transport/loopback";

describe("封筒とシリアライザ", () => {
  it("seq が増え、版と時刻が入る", () => {
    let t = 100;
    const f = new EnvelopeFactory(() => t++);
    const a = f.make<ToHost, "leave">("leave", {});
    const b = f.make<ToHost, "pong">("pong", { id: 1, h: 2, c: 3 });
    expect(a).toEqual({ v: PROTOCOL_VERSION, t: "leave", seq: 1, ts: 100, p: {} });
    expect(b.seq).toBe(2);
    expect(b.ts).toBe(101);
  });

  it("JSON で往復できる（文字列・ArrayBuffer）", () => {
    const e = { v: 1, t: "control", seq: 3, ts: 1.5, p: { kind: "press", id: "a", at: 9 } };
    expect(jsonSerializer.decode(jsonSerializer.encode(e))).toEqual(e);
    const bin = new TextEncoder().encode(JSON.stringify(e)).buffer as ArrayBuffer;
    expect(jsonSerializer.decode(bin)).toEqual(e);
  });

  it("壊れた封筒は ProtocolError", () => {
    expect(() => jsonSerializer.decode("{")).toThrow(ProtocolError);
    expect(() => jsonSerializer.decode("3")).toThrow(ProtocolError);
    expect(() => jsonSerializer.decode('{"v":1,"t":"x","seq":1}')).toThrow(ProtocolError);
  });

  it("向きの判定", () => {
    expect(isHostBound({ t: "hello" })).toBe(true);
    expect(isHostBound({ t: "welcome" })).toBe(false);
    expect(isControllerBound({ t: "ui" })).toBe(true);
    expect(isControllerBound({ t: "pong" })).toBe(false);
  });
});

describe("Link", () => {
  it("型つきで送受信でき、逆向きの型は捨てる", () => {
    const [a, b] = createLoopbackPair();
    const host = hostLink(a);
    const ctl = controllerLink(b);
    const got: string[] = [];
    host.on((e, ch) => got.push(`${ch}:${e.t}`));
    ctl.send("hello", { token: null, name: "a", build: "x", protocol: PROTOCOL_VERSION });
    ctl.send("control", { kind: "stick", id: "s", x: 0.5, y: 0, at: 1 }, "input");
    // 親機宛てでない型を無理に送る
    b.send("ctrl", JSON.stringify({ v: PROTOCOL_VERSION, t: "welcome", seq: 1, ts: 0, p: {} }));
    b.send("ctrl", "garbage");
    expect(got).toEqual(["ctrl:hello", "input:control"]);
    expect(host.stats.dropped).toBe(2);
    expect(host.stats.received).toEqual({ ctrl: 1, input: 1 });
  });

  it("版が違う封筒は hello 以外を捨てる", () => {
    const [a, b] = createLoopbackPair();
    const host = hostLink(a);
    const got: string[] = [];
    host.on((e) => got.push(e.t));
    b.send("ctrl", JSON.stringify({ v: 999, t: "leave", seq: 1, ts: 0, p: {} }));
    b.send("ctrl", JSON.stringify({ v: 999, t: "hello", seq: 2, ts: 0, p: { token: null, name: "", build: "", protocol: 999 } }));
    expect(got).toEqual(["hello"]);
    expect(host.stats.versionMismatch).toBe(2);
  });
});

describe("LoopbackTransport", () => {
  it("片方を閉じると相手も閉じ、onClose が1回呼ばれる", async () => {
    const [a, b] = createLoopbackPair();
    let n = 0;
    b.onClose(() => n++);
    a.close("bye");
    expect(b.state).toBe("closed");
    expect(n).toBe(1);
    await expect(b.connect()).rejects.toThrow();
  });

  it("閉じた後の send は捨てる", () => {
    const [a, b] = createLoopbackPair();
    let n = 0;
    b.onMessage(() => n++);
    a.close();
    a.send("ctrl", "x");
    expect(n).toBe(0);
  });
});
