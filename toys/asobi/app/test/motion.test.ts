import { describe, expect, it } from "vitest";
import { angleBetween, axisAngle, mul, orientationQuat, relativeQuat, rotate, swordAngles } from "../src/core/util/motion";

// 縦に立てて画面を自分に向けた向き（北を向いて立つ）
const UPRIGHT = orientationQuat(0, 90, 0);

describe("ジャイロ：基底からの回転", () => {
  it("基底のままなら回転なし", () => {
    const a = swordAngles(relativeQuat(UPRIGHT, UPRIGHT));
    expect(Math.abs(a.forward) + Math.abs(a.side) + Math.abs(a.twist)).toBeLessThan(1e-6);
  });

  it("前に 30° 倒す（beta 90 → 60）", () => {
    const a = swordAngles(relativeQuat(UPRIGHT, orientationQuat(0, 60, 0)));
    expect(a.forward).toBeCloseTo(30, 3);
    expect(Math.abs(a.side)).toBeLessThan(1e-6);
  });

  it("真正面まで倒すと 90°（刀の先が前を向く）", () => {
    const rel = relativeQuat(UPRIGHT, orientationQuat(0, 0, 0));
    expect(swordAngles(rel).forward).toBeCloseTo(90, 3);
    const tip = rotate(rel, [0, 1, 0]);
    expect(tip[2]).toBeCloseTo(-1, 6);
  });

  it("横に 40° 倒す（自分から見て時計回り → 先が右へ）", () => {
    const now = mul(UPRIGHT, axisAngle([0, 0, 1], (-40 * Math.PI) / 180));
    const a = swordAngles(relativeQuat(UPRIGHT, now));
    expect(a.side).toBeCloseTo(40, 3);
    expect(Math.abs(a.forward)).toBeLessThan(1e-6);
  });

  it("縦のまま体ごと向きを変えると「ねじり」だけ（刀の先は上のまま）", () => {
    const a = swordAngles(relativeQuat(UPRIGHT, orientationQuat(25, 90, 0)));
    expect(Math.abs(a.forward)).toBeLessThan(1e-4);
    expect(Math.abs(a.side)).toBeLessThan(1e-4);
    expect(Math.abs(a.twist)).toBeCloseTo(25, 3);
  });

  it("縦に立てた向き（beta 90）で alpha と gamma の区別がつかなくても、回転は正しい（ジンバルロック）", () => {
    // beta=90 では、alpha を 30 増やすのと gamma を 30 増やすのが同じ回転になる
    const a = orientationQuat(30, 90, 0), b = orientationQuat(0, 90, 30);
    expect(angleBetween(a, b)).toBeLessThan(1e-4);
  });

  it("基底を取った向き（どの方角を向いていても）から同じだけ倒せば、同じ角度になる", () => {
    for (const heading of [0, 90, 200]) {
      const base = orientationQuat(heading, 90, 0);
      const now = mul(base, axisAngle([1, 0, 0], (-50 * Math.PI) / 180)); // 端末の x 軸まわりに、上を奥へ
      expect(swordAngles(relativeQuat(base, now)).forward).toBeCloseTo(50, 3);
    }
  });
});
