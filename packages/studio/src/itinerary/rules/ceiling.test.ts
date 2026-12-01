import { describe, expect, it } from "vite-plus/test";

import { itineraryCeiling } from "./ceiling.js";

describe("itineraryCeiling", () => {
  it("answers no ceiling while the limit is unresolved, unlimited or unreadable", () => {
    for (const limit of [
      null,
      -1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      for (const count of [0, 1, 1_000]) {
        expect(itineraryCeiling(limit, count), `${limit} at ${count}`).toEqual({
          full: false,
          limit: null,
        });
      }
    }
  });

  it("is full once the count reaches the ceiling, and stays full past it", () => {
    expect(itineraryCeiling(3, 2)).toEqual({ full: false, limit: 3 });
    expect(itineraryCeiling(3, 3)).toEqual({ full: true, limit: 3 });
    expect(itineraryCeiling(3, 4)).toEqual({ full: true, limit: 3 });
  });

  it("reads a ceiling of zero as full from the start", () => {
    expect(itineraryCeiling(0, 0)).toEqual({ full: true, limit: 0 });
  });
});
