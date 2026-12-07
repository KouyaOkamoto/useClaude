// Node にも BroadcastChannel がある（同じプロセス内のチャネル同士で届く）
import { afterEach, describe, expect, it } from "vitest";
import { BroadcastChannelAcceptor, connectBroadcast } from "../src/core/transport/broadcast";
import type { Transport } from "../src/core/transport/types";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((f) => f()));

function room() {
  return `test-${Math.random().toString(36).slice(2)}`;
}

describe("BroadcastChannelTransport", () => {
  it("親1・子2がつながり、宛先どおりに届く", async () => {
    const r = room();
    const acc = new BroadcastChannelAcceptor(r);
    cleanups.push(() => acc.close());
    const hostSide: Transport[] = [];
    acc.onConnection((t) => hostSide.push(t));
    const c1 = await connectBroadcast(r, { timeoutMs: 2000 });
    const c2 = await connectBroadcast(r, { timeoutMs: 2000 });
    expect(hostSide.length).toBe(2);

    const got1: string[] = [];
    const got2: string[] = [];
    c1.onMessage((ch, d) => got1.push(`${ch}:${d}`));
    c2.onMessage((ch, d) => got2.push(`${ch}:${d}`));
    hostSide[0].send("ctrl", "to1");
    hostSide[1].send("input", "to2");
    const atHost: string[] = [];
    hostSide[0].onMessage((ch, d) => atHost.push(`${ch}:${d}`));
    c1.send("ctrl", "from1");
    await wait(30);
    expect(got1).toEqual(["ctrl:to1"]);
    expect(got2).toEqual(["input:to2"]);
    expect(atHost).toEqual(["ctrl:from1"]);
    c1.close();
    c2.close();
  });

  it("コントローラが閉じると親機側も閉じる", async () => {
    const r = room();
    const acc = new BroadcastChannelAcceptor(r);
    cleanups.push(() => acc.close());
    let hostT: Transport | null = null;
    acc.onConnection((t) => (hostT = t));
    const c = await connectBroadcast(r, { timeoutMs: 2000 });
    let reason = "";
    hostT!.onClose((r) => (reason = r));
    c.close("bye");
    await wait(30);
    expect(hostT!.state).toBe("closed");
    expect(reason).toContain("bye");
  });

  it("親機が後から開いてもつながる", async () => {
    const r = room();
    const p = connectBroadcast(r, { timeoutMs: 3000 });
    await wait(50);
    const acc = new BroadcastChannelAcceptor(r);
    cleanups.push(() => acc.close());
    const c = await p;
    expect(c.state).toBe("open");
    c.close();
  });

  it("親機がいなければタイムアウトする", async () => {
    await expect(connectBroadcast(room(), { timeoutMs: 200 })).rejects.toThrow("タイムアウト");
  });
});
