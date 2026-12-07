import { describe, expect, it } from "vitest";
import { ManualSignaling } from "../src/core/signaling/manual";
import { AbortedError, type OfferInfo } from "../src/core/signaling/types";

const offer: OfferInfo = { text: "Mabc", url: "https://x/play.html#o=Mabc", tag: 1, seq: 1, gathering: "complete" };

describe("ManualSignaling（親機側）", () => {
  it("offer を表示し、submitAnswer で answer を返す", async () => {
    const s = new ManualSignaling();
    const shown: (OfferInfo | null)[] = [];
    s.offerShown.on((o) => shown.push(o));
    expect(s.submitAnswer("x")).toBe(false); // 待っていない
    const p = s.hostExchange(offer, new AbortController().signal);
    expect(shown).toEqual([offer]);
    expect(s.waitingAnswer).toBe(true);
    expect(s.submitAnswer("Manswer")).toBe(true);
    await expect(p).resolves.toBe("Manswer");
    expect(s.waitingAnswer).toBe(false);
  });

  it("中断すると表示を消して AbortedError", async () => {
    const s = new ManualSignaling();
    const shown: (OfferInfo | null)[] = [];
    s.offerShown.on((o) => shown.push(o));
    const ac = new AbortController();
    const p = s.hostExchange(offer, ac.signal);
    ac.abort();
    await expect(p).rejects.toBeInstanceOf(AbortedError);
    expect(shown).toEqual([offer, null]);
    expect(s.submitAnswer("x")).toBe(false);
  });
});

describe("ManualSignaling（コントローラ側）", () => {
  it("URL で受け取った offer をすぐ返す", async () => {
    const s = new ManualSignaling("Moffer");
    await expect(s.receiveOffer(new AbortController().signal)).resolves.toBe("Moffer");
  });

  it("後から読み取った offer を返し、answer を表示に回す", async () => {
    const s = new ManualSignaling();
    const p = s.receiveOffer(new AbortController().signal);
    s.submitOffer("Mlater");
    await expect(p).resolves.toBe("Mlater");
    const answers: string[] = [];
    s.answerShown.on((a) => answers.push(a));
    await s.sendAnswer("Mans");
    expect(answers).toEqual(["Mans"]);
  });
});
