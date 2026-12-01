import { describe, expect, it } from "vite-plus/test";

import { roundHalfAwayFromZero } from "./rounding.js";

describe("roundHalfAwayFromZero", () => {
  it("rounds the decimal value, not the binary one", () => {
    // 0.85 is held as 0.84999999999999997…, and 2.675 as 2.67499999999999982…: the decimal a
    // reader writes is halfway, so each rounds up, where the binary value would round down.
    expect(roundHalfAwayFromZero(0.85, 1)).toBe(0.9);
    expect(roundHalfAwayFromZero(2.675, 2)).toBe(2.68);
    expect(roundHalfAwayFromZero(1.005, 2)).toBe(1.01);
    expect(roundHalfAwayFromZero(1.15, 1)).toBe(1.2);
    expect(roundHalfAwayFromZero(24.3, 1)).toBe(24.3);
    expect(roundHalfAwayFromZero(0.528, 1)).toBe(0.5);
  });

  it("rounds a half away from zero on both sides", () => {
    expect(roundHalfAwayFromZero(2.5, 0)).toBe(3);
    expect(roundHalfAwayFromZero(-2.5, 0)).toBe(-3);
    expect(roundHalfAwayFromZero(0.5, 0)).toBe(1);
    expect(roundHalfAwayFromZero(-0.85, 1)).toBe(-0.9);
    expect(roundHalfAwayFromZero(2.4999999999999996, 0)).toBe(2);
  });

  it("answers a positive zero for a value that rounds to zero", () => {
    expect(Object.is(roundHalfAwayFromZero(-0.3, 0), 0)).toBe(true);
    expect(Object.is(roundHalfAwayFromZero(-0.04, 1), 0)).toBe(true);
    expect(Object.is(roundHalfAwayFromZero(-0, 0), 0)).toBe(true);
    expect(Object.is(roundHalfAwayFromZero(0.4, 0), 0)).toBe(true);
  });

  it("leaves a value that is not finite, or too large to hold a fraction, as it is", () => {
    expect(roundHalfAwayFromZero(Number.NaN, 1)).toBeNaN();
    expect(roundHalfAwayFromZero(Number.POSITIVE_INFINITY, 0)).toBe(Number.POSITIVE_INFINITY);
    expect(roundHalfAwayFromZero(1e300, 2)).toBe(1e300);
  });

  it("reads the places kept as a whole number from 0 to 20", () => {
    expect(roundHalfAwayFromZero(12, -3)).toBe(12);
    expect(roundHalfAwayFromZero(12.345, 99)).toBe(12.345);
    expect(roundHalfAwayFromZero(0.85, 1.7)).toBe(0.9);
    expect(roundHalfAwayFromZero(0.85, Number.NaN)).toBe(1);
  });
});
