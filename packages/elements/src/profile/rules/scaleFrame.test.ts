import { describe, expect, it } from "vite-plus/test";

import * as scale from "./scale.js";
import { distanceTicks, extentDomain } from "./scaleFrame.js";

describe("extentDomain", () => {
  it("anchors the range on the extent's own minimum, rounded outward at both ends", () => {
    // A ridge between 2,400 m and 2,600 m is a ridge, and no flat line up an empty chart.
    expect(extentDomain(2_412, 2_588)).toEqual({ max: 2_590, min: 2_410 });
    expect(extentDomain(900, 2_400)).toEqual({ max: 2_400, min: 900 });
  });

  it("rounds by a step that grows with the span", () => {
    expect(extentDomain(1_003, 1_198)).toEqual({ max: 1_200, min: 1_000 });
    expect(extentDomain(1_003, 1_798)).toEqual({ max: 1_800, min: 1_000 });
    expect(extentDomain(1_003, 2_798)).toEqual({ max: 2_800, min: 1_000 });
  });

  it("never frames an extent narrower than the floor a flat itinerary is drawn against", () => {
    const flat = extentDomain(1_000, 1_004);

    expect(flat.max - flat.min).toBeGreaterThanOrEqual(50);
    expect(flat.min).toBeLessThanOrEqual(1_000);
    expect(flat.max).toBeGreaterThanOrEqual(1_004);
  });

  it("is wider than a point for an extent of one elevation", () => {
    const single = extentDomain(1_000, 1_000);

    expect(single.max).toBeGreaterThan(single.min);
  });

  it("answers a nominal domain for an extent with a bound absent", () => {
    expect(extentDomain(null, null)).toEqual({ max: 50, min: 0 });
    expect(extentDomain(1_000, null)).toEqual({ max: 50, min: 0 });
    expect(extentDomain(null, 1_000)).toEqual({ max: 50, min: 0 });
  });

  it("is the rule the series' own domain is framed by", () => {
    const series = {
      hasElevation: true,
      maxElevation: 2_588,
      minElevation: 2_412,
      points: [],
      totalDistance: 0,
    };

    expect(scale.profileDomain(series)).toEqual(extentDomain(2_412, 2_588));
  });
});

describe("distanceTicks", () => {
  it("ends its stops where a double holds no next multiple of the step", () => {
    // From 2^53 km on, a whole count plus one is the same double, so a lattice laid that far out
    // would push its last stop again for ever: the stops end at the last one a double tells apart.
    const ticks = distanceTicks(
      { from: 9_007_199_254_740_988_000, to: 9_007_199_254_740_994_000 },
      { length: "metric" },
    );

    expect(ticks.map(({ value }) => value)).toEqual([
      2 ** 53 - 4,
      2 ** 53 - 3,
      2 ** 53 - 2,
      2 ** 53 - 1,
      2 ** 53,
    ]);
    expect(ticks.at(-1)).toEqual({ fractionDigits: 0, meters: 2 ** 53 * 1000, value: 2 ** 53 });
  });
});

describe("the scale's rules, wherever they are read from", () => {
  it("are one declaration: the scale's module publishes the ticks declared here", () => {
    expect(scale.distanceTicks).toBe(distanceTicks);
  });
});
