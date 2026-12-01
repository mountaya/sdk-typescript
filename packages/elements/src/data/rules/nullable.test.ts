import { describe, expect, it } from "vite-plus/test";

import { maxOrNull, minOrNull, sumOrNull } from "./nullable.js";

/**
 * The folds published for a consumer's own chain, held one operator at a time.
 *
 * The failure they guard against is not one a type checker sees: every one of them would
 * still compile if it treated `null` as `0`, and the result would render as a plausible
 * number (an ascent of 0 m for a chain with no elevation, an altitude floor of 0 for an
 * itinerary that never drops below 1200). The absent-vs-zero distinction IS the contract, so
 * it is what these assert.
 */

/** Every ordered pairing of the two absent-handling cases, plus the both-present case. */
const CASES = [
  { a: null, b: null, label: "both absent" },
  { a: null, b: 5, label: "left absent" },
  { a: 5, b: null, label: "right absent" },
] as const;

describe("null means absent, not zero", () => {
  for (const fold of [
    { fn: maxOrNull, name: "maxOrNull" },
    { fn: minOrNull, name: "minOrNull" },
    { fn: sumOrNull, name: "sumOrNull" },
  ]) {
    it(`${fold.name} keeps an absent value absent and yields the present one`, () => {
      for (const { a, b, label } of CASES) {
        const expected = a ?? b;
        expect(fold.fn(a, b), `${fold.name}: ${label}`).toBe(expected);
      }
    });

    it(`${fold.name} never treats an absent value as zero`, () => {
      // The specific regression: a negative present value must survive being folded with an
      // absent one. Coercing null to 0 would make maxOrNull(null, -8) answer 0, which reads
      // as a flat gradient where the itinerary actually descends.
      expect(fold.fn(null, -8), fold.name).toBe(-8);
      expect(fold.fn(-8, null), fold.name).toBe(-8);
    });
  }

  it("combines two present values with its own operator", () => {
    expect(maxOrNull(3, 9)).toBe(9);
    expect(minOrNull(3, 9)).toBe(3);
    expect(sumOrNull(3, 9)).toBe(12);
  });

  it("folds a chain left to right the way a metric total is accumulated", () => {
    // The shape every caller uses: seed with null, fold the members, and read the result.
    // A chain where no member carries the metric must stay absent rather than becoming 0.
    const fold = (values: readonly (number | null)[]) =>
      values.reduce<number | null>((total, value) => sumOrNull(total, value), null);

    expect(fold([null, null, null])).toBeNull();
    expect(fold([null, 10, null, 5])).toBe(15);
    expect(fold([])).toBeNull();
  });
});
