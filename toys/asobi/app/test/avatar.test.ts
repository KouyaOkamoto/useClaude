import { describe, expect, it } from "vitest";
import { AVATAR_FIELDS, AVATAR_VERSION, DEFAULT_AVATAR, avatarEquals, avatarKey, normalizeAvatar, randomAvatar, selectableIds, optionCount } from "../src/core/avatar/schema";
import { avatarSvg } from "../src/core/avatar/render";
import { EXPRESSIONS } from "../src/core/avatar/parts";

const GOOD = { v: 1, face: 2, skin: 1, hair: 5, hairColor: 3, eyes: 4, brows: 1, mouth: 2, acc: 0, accColor: 0 };

describe("アバターの正規化", () => {
  it("正しいデータはそのまま", () => {
    expect(normalizeAvatar(GOOD)).toEqual(GOOD);
  });
  it("オブジェクトでないものは既定のアバター", () => {
    for (const x of [null, undefined, 3, true, [], "", "{壊れた", () => 1]) expect(normalizeAvatar(x)).toEqual(DEFAULT_AVATAR);
  });
  it("JSON の文字列も読める（localStorage から）", () => {
    expect(normalizeAvatar(JSON.stringify(GOOD))).toEqual(GOOD);
  });
  it("範囲外・整数でない・型違いの項目だけ既定値になる", () => {
    const a = normalizeAvatar({ ...GOOD, face: 999, skin: -1, hair: 2.5, eyes: "3", mouth: NaN, acc: Infinity, brows: null });
    expect(a).toEqual({ ...GOOD, face: DEFAULT_AVATAR.face, skin: DEFAULT_AVATAR.skin, hair: DEFAULT_AVATAR.hair, eyes: DEFAULT_AVATAR.eyes, mouth: DEFAULT_AVATAR.mouth, acc: DEFAULT_AVATAR.acc, brows: DEFAULT_AVATAR.brows });
  });
  it("欠けた項目は既定値で埋まる（後から項目を足したときの古いデータ）", () => {
    const { acc, accColor, ...old } = GOOD;
    void acc, accColor;
    expect(normalizeAvatar(old)).toEqual({ ...GOOD, acc: DEFAULT_AVATAR.acc, accColor: DEFAULT_AVATAR.accColor });
  });
  it("版のないデータは版 1 として読む", () => {
    const { v, ...noV } = GOOD;
    void v;
    expect(normalizeAvatar(noV)).toEqual(GOOD);
  });
  it("新しすぎる版は、知っている項目だけ使う", () => {
    const a = normalizeAvatar({ ...GOOD, v: 99, nose: 3, sparkle: true });
    expect(a).toEqual(GOOD);
    expect(a.v).toBe(AVATAR_VERSION);
    expect("nose" in a).toBe(false);
  });
  it("知らない項目は捨てる（__proto__ も）", () => {
    const a = normalizeAvatar(JSON.parse('{"face":1,"__proto__":{"x":1},"extra":"<script>"}'));
    expect(Object.keys(a).sort()).toEqual(["v", ...AVATAR_FIELDS.map((f) => f.key)].sort());
    expect((a as unknown as Record<string, unknown>).x).toBeUndefined();
  });
  it("各項目の最後の ID は有効、その次は無効", () => {
    for (const { key } of AVATAR_FIELDS) {
      const n = optionCount(key);
      expect(normalizeAvatar({ ...GOOD, [key]: n - 1 })[key]).toBe(n - 1);
      expect(normalizeAvatar({ ...GOOD, [key]: n })[key]).toBe(DEFAULT_AVATAR[key]);
    }
  });
  it("パーツは 6〜10 種", () => {
    for (const { key } of AVATAR_FIELDS) {
      expect(optionCount(key)).toBeGreaterThanOrEqual(6);
      expect(optionCount(key)).toBeLessThanOrEqual(10);
    }
  });
});

describe("ランダム・比較", () => {
  it("ランダムなアバターは正規化しても変わらない（範囲内）", () => {
    let seed = 1;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 200; i++) {
      const a = randomAvatar(rand);
      expect(normalizeAvatar(a)).toEqual(a);
      for (const { key } of AVATAR_FIELDS) expect(selectableIds(key)).toContain(a[key]);
    }
  });
  it("avatarEquals と avatarKey", () => {
    expect(avatarEquals(GOOD as never, { ...GOOD } as never)).toBe(true);
    expect(avatarEquals(GOOD as never, { ...GOOD, eyes: 0 } as never)).toBe(false);
    expect(avatarKey(GOOD as never)).toBe("1.2.1.5.3.4.1.2.0.0");
  });
});

describe("SVG", () => {
  it("どの組み合わせ・表情でも SVG になる（パーツごとに総当たり）", () => {
    for (const { key } of AVATAR_FIELDS)
      for (let id = 0; id < optionCount(key); id++)
        for (const expression of EXPRESSIONS) {
          const s = avatarSvg({ ...GOOD, [key]: id } as never, { expression, color: "#3e8ef7" });
          expect(s.startsWith("<svg")).toBe(true);
          expect(s).not.toMatch(/NaN|undefined/);
        }
  });
  it("壊れたデータ・不正な色でも描ける", () => {
    const s = avatarSvg({ face: 999 } as never, { color: 'red" onload="x', title: "<b>" });
    expect(s).not.toContain("onload");
    expect(s).toContain("&lt;b&gt;");
  });
});
