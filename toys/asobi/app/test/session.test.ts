import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { transition } from "../src/core/session/player-state";
import { ClockEstimator } from "../src/core/session/clock";
import { HostSession, cleanName, type HostPlayer } from "../src/core/session/host-session";
import { ControllerSession } from "../src/core/session/controller-session";
import { createLoopbackPair } from "../src/core/transport/loopback";
import type { TokenStore } from "../src/core/session/token-store";
import type { PlayerStatus } from "../src/core/protocol/messages";
import { DEFAULT_AVATAR } from "../src/core/avatar/schema";

describe("状態遷移", () => {
  it("正常な流れ", () => {
    let s: PlayerStatus = "connecting";
    s = transition(s, "synced")!;
    expect(s).toBe("connected");
    s = transition(s, "lost")!;
    expect(s).toBe("disconnected");
    s = transition(s, "resume")!;
    expect(s).toBe("connecting");
    s = transition(s, "synced")!;
    expect(s).toBe("connected");
    expect(transition(s, "leave")).toBe("left");
  });
  it("起きないはずの出来事は null", () => {
    expect(transition("connected", "expire")).toBeNull();
    expect(transition("disconnected", "synced")).toBeNull();
    expect(transition("left", "resume")).toBeNull();
    expect(transition("connected", "synced")).toBeNull();
  });
  it("どの状態からでも kick で left", () => {
    for (const s of ["connecting", "connected", "disconnected"] as const) expect(transition(s, "kick")).toBe("left");
  });
});

describe("クロック推定", () => {
  it("対称な遅延なら offset を正確に出す", () => {
    const c = new ClockEstimator();
    // コントローラの時計は親機より 500ms 進んでいる。片道 20ms
    c.add({ h0: 1000, c: 1000 + 20 + 500, h1: 1040 });
    expect(c.offset).toBe(500);
    expect(c.toHost(2000)).toBe(1500);
    expect(c.rtt).toBe(40);
  });
  it("RTT が最小の標本を使う（非対称な遅延の影響を減らす）", () => {
    const c = new ClockEstimator();
    c.add({ h0: 0, c: 300 + 150, h1: 200 }); // 行き 150・帰り 50 → offset 推定は 350（誤差 50）
    c.add({ h0: 1000, c: 1300 + 5, h1: 1010 }); // RTT 10、ほぼ正確
    c.add({ h0: 2000, c: 2300 + 80, h1: 2100 });
    expect(c.offset).toBe(300);
    expect(c.uncertainty).toBe(5);
  });
  it("窓からあふれた標本は忘れる", () => {
    const c = new ClockEstimator(2);
    c.add({ h0: 0, c: 5, h1: 10 });
    c.add({ h0: 100, c: 200, h1: 150 });
    c.add({ h0: 200, c: 300, h1: 250 });
    expect(c.count).toBe(2);
    expect(c.uncertainty).toBe(25);
  });
  it("標本がなければ null", () => {
    expect(new ClockEstimator().toHost(1)).toBeNull();
  });
});

function memStore(token: string | null = null, name = "", avatar: TokenStore["avatar"] = null): TokenStore {
  return { token, name, avatar, clear() { this.token = null; } };
}

const CFG = { maxPlayers: 3, holdMs: 10_000, heartbeatMs: 1000, heartbeatTimeoutMs: 3000 };

describe("HostSession / ControllerSession", () => {
  let now = 0;
  const clock = () => now;
  let host: HostSession;
  beforeEach(() => {
    vi.useFakeTimers();
    now = 0;
    host = new HostSession(CFG, { build: "b1", now: clock });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function join(store = memStore(), name = "") {
    if (name) store.name = name;
    const [h, c] = createLoopbackPair();
    h.sync = c.sync = false; // 実際の通信路と同じく非同期で届ける
    host.attach(h);
    const ctl = new ControllerSession(c, { build: "b1", store, timeoutMs: 3000, now: clock });
    ctl.start();
    return { ctl, store, h, c };
  }
  const flush = () => vi.advanceTimersByTimeAsync(0);

  it("hello で枠ができ、pong で connected になる。token が保存される", async () => {
    const statuses: string[] = [];
    host.statusChanged.on((_, s) => statuses.push(s));
    const { ctl, store } = join(memStore(), "たろう");
    await flush();
    const [p] = host.list();
    expect(p.name).toBe("たろう");
    expect(p.order).toBe(1);
    expect(p.status).toBe("connected"); // 最初の ping の pong で synced
    expect(statuses).toEqual(["connecting", "connected"]);
    expect(store.token).toBe(p.token);
    expect(ctl.me?.id).toBe(p.id);
    expect(ctl.players.map((x) => x.name)).toEqual(["たろう"]);
  });

  it("色とアイコンは重ならず、名前がなければ番号", async () => {
    join();
    join();
    await flush();
    const [a, b] = host.list();
    expect(a.color).not.toBe(b.color);
    expect(a.icon).not.toBe(b.icon);
    expect(b.name).toBe("プレイヤー2");
  });

  it("満員なら reject", async () => {
    join(); join(); join();
    const rejected: string[] = [];
    const { ctl } = join();
    ctl.rejected.on((r) => rejected.push(r.reason));
    await flush();
    expect(rejected).toEqual(["full"]);
    expect(host.occupied).toBe(3);
  });

  it("プロトコルの版が違えば reject", async () => {
    const [h, c] = createLoopbackPair();
    host.attach(h);
    const got: string[] = [];
    c.onMessage((_, d) => got.push(JSON.parse(String(d)).p.reason));
    c.send("ctrl", JSON.stringify({ v: 1, t: "hello", seq: 1, ts: 0, p: { token: null, name: "", build: "x", protocol: 99 } }));
    await flush();
    expect(got).toEqual(["version"]);
    expect(host.occupied).toBe(0);
  });

  it("heartbeat が途絶えたら disconnected、同じ token で戻れば同じプレイヤー", async () => {
    const { ctl, store, c } = join(memStore(), "はなこ");
    await flush();
    const p = host.list()[0];
    // スリープ：相手に知らせず途切れる
    c.drop();
    now += 4000;
    host.heartbeat();
    expect(p.status).toBe("disconnected");
    ctl.check();
    expect(ctl.closed).toBe(true);
    host.setUi(p, { body: [{ type: "message", text: "あなたの番" }] });

    // 再接続（新しい通信路、保存した token）
    now += 2000;
    const resumed: HostPlayer[] = [];
    host.resumed.on((x) => resumed.push(x));
    const again = join(store);
    const uis: unknown[] = [];
    again.ctl.ui.on((u) => uis.push(u));
    await flush();
    expect(resumed).toEqual([p]);
    expect(host.list()).toEqual([p]);
    expect(p.status).toBe("connected");
    expect(again.ctl.me?.id).toBe(p.id);
    // 切断中に変わった画面が送り直される（welcome の直後）
    expect(uis).toEqual([{ body: [{ type: "message", text: "あなたの番" }] }]);
  });

  it("保持時間を過ぎると left になり、枠が空く", async () => {
    const { c, store } = join();
    await flush();
    const p = host.list()[0];
    const left: string[] = [];
    host.left.on((_, r) => left.push(r));
    c.drop();
    now += 4000;
    host.heartbeat();
    expect(p.status).toBe("disconnected");
    now += CFG.holdMs + 1;
    host.heartbeat();
    expect(left).toEqual(["expired"]);
    expect(host.occupied).toBe(0);
    // 期限切れの token では新しいプレイヤーになる
    join(store);
    await flush();
    expect(host.list()[0].id).not.toBe(p.id);
  });

  it("切断中でも満員判定には数える（枠を保持）", async () => {
    const a = join(); join(); join();
    await flush();
    a.c.drop();
    now += 4000;
    host.heartbeat();
    const rejected: string[] = [];
    const d = join();
    d.ctl.rejected.on((r) => rejected.push(r.reason));
    await flush();
    expect(rejected).toEqual(["full"]);
  });

  it("古い通信路が生きたまま新しい通信路で戻っても、新しい方に置き換わる", async () => {
    const first = join();
    await flush();
    const p = host.list()[0];
    const second = join(first.store);
    await flush();
    expect(first.h.state).toBe("closed");
    expect(p.status).toBe("connected");
    const got: string[] = [];
    host.control.on((x) => got.push(x.event.id));
    first.ctl.sendControl({ kind: "press", id: "old", at: 0 });
    second.ctl.sendControl({ kind: "press", id: "new", at: 0 });
    await flush();
    expect(got).toEqual(["new"]);
  });

  it("leave で枠を空け、token を消す", async () => {
    const { ctl, store } = join();
    await flush();
    ctl.leave();
    await flush();
    expect(host.occupied).toBe(0);
    expect(store.token).toBeNull();
  });

  it("kick されたら token を消す", async () => {
    const { ctl, store } = join();
    await flush();
    const rej: string[] = [];
    ctl.rejected.on((r) => rej.push(r.reason));
    host.kick(host.list()[0]);
    await flush();
    expect(rej).toEqual(["kicked"]);
    expect(store.token).toBeNull();
  });

  it("control の時刻を親機の時計に直す", async () => {
    const { ctl } = join();
    await flush();
    let hostAt: number | null = -1;
    host.control.on((x) => (hostAt = x.hostAt));
    ctl.sendControl({ kind: "press", id: "a", at: 123 });
    await flush();
    // 同じ時計を共有しているので offset 0
    expect(hostAt).toBe(123);
  });

  it("スティックは input チャネルで届く", async () => {
    const { ctl } = join();
    await flush();
    const ch: string[] = [];
    host.control.on((x) => ch.push(x.channel));
    ctl.sendControl({ kind: "stick", id: "s", x: 1, y: 0, at: 0 });
    ctl.sendControl({ kind: "press", id: "b", at: 0 });
    await flush();
    expect(ch).toEqual(["input", "ctrl"]);
  });

  it("profile で名前を変えると一覧が配られる", async () => {
    const a = join();
    const b = join();
    await flush();
    a.ctl.setName("  じろう\n  ");
    await flush();
    expect(host.list()[0].name).toBe("じろう");
    expect(b.ctl.players[0].name).toBe("じろう");
    expect(a.store.name).toBe("  じろう\n  ");
  });

  describe("アバター", () => {
    const A1 = { v: 1, face: 1, skin: 2, hair: 3, hairColor: 4, eyes: 5, brows: 2, mouth: 3, acc: 1, accColor: 2 } as const;
    const A2 = { ...A1, hair: 7, acc: 4 };

    it("参加時に hello でアバターが届き、一覧に載る", async () => {
      const a = join(memStore(null, "", { ...A1 }));
      const b = join();
      await flush();
      expect(host.list()[0].avatar).toEqual(A1);
      expect(b.ctl.players[0].avatar).toEqual(A1);
      expect(a.ctl.me?.avatar).toEqual(A1);
      // アバターを持っていない人は既定のアバター
      expect(host.list()[1].avatar).toEqual(DEFAULT_AVATAR);
    });

    it("不正なアバターは親機で正規化される（落ちない）", async () => {
      const store = memStore(null, "", { ...A1, face: 999, hair: "x" } as never);
      join(store);
      await flush();
      expect(host.list()[0].avatar).toEqual({ ...A1, face: DEFAULT_AVATAR.face, hair: DEFAULT_AVATAR.hair });
      // 直接おかしな値を送っても
      const [h, c] = createLoopbackPair();
      host.attach(h);
      c.send("ctrl", JSON.stringify({ v: 1, t: "hello", seq: 1, ts: 0, p: { token: null, name: "x", build: "b1", protocol: 1, avatar: "壊れた" } }));
      await flush();
      expect(host.list()[1].avatar).toEqual(DEFAULT_AVATAR);
    });

    it("ロビーで変えるとすぐ一覧に反映される。保存もされる", async () => {
      const a = join(memStore(null, "", { ...A1 }));
      const b = join();
      await flush();
      const changes: number[] = [];
      host.rosterChanged.on(() => changes.push(1));
      a.ctl.setAvatar({ ...A2 });
      await flush();
      expect(host.list()[0].avatar).toEqual(A2);
      expect(b.ctl.players[0].avatar).toEqual(A2);
      expect(a.store.avatar).toEqual(A2);
      expect(changes.length).toBe(1);
    });

    it("ゲーム中（画面が出ている間）の変更は無視し、ロビーに戻ったら送り直す", async () => {
      const a = join(memStore(null, "", { ...A1 }));
      await flush();
      const p = host.list()[0];
      host.setUi(p, { body: [{ type: "wait" }] });
      await flush();
      a.ctl.setAvatar({ ...A2 });
      await flush();
      expect(p.avatar).toEqual(A1);
      host.setUi(p, null);
      await flush();
      await flush();
      expect(p.avatar).toEqual(A2);
    });

    it("再接続しても同じアバター（hello に無ければ親機が覚えているもの）", async () => {
      const { store, c } = join(memStore(null, "", { ...A1 }));
      await flush();
      const p = host.list()[0];
      c.drop();
      now += 4000;
      host.heartbeat();
      expect(p.status).toBe("disconnected");
      // 保存が消えた端末で戻っても、親機が覚えているアバターのまま
      const again = join({ ...store, avatar: null, clear() {} });
      await flush();
      expect(p.status).toBe("connected");
      expect(again.ctl.me?.avatar).toEqual(A1);
    });
  });

  it("名前の整形", () => {
    expect(cleanName("  あいうえおかきくけこさしすせそ ")).toBe("あいうえおかきくけこさし");
    expect(cleanName("a\u0000b")).toBe("ab");
  });
});
