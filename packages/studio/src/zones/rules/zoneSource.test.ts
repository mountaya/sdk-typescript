import { describe, expect, test } from "vite-plus/test";

import { ZONE_RANGES_MAX, zoneRangeTypeSchema, zoneSourceSchema } from "./zoneSource.js";

/**
 * The reachability query a computed zone is drawn from: a budget of time or of distance from a
 * point, for an activity, and the bands and the pace that may ride beside it.
 */

/** Half an hour on foot from a point above Chamonix. */
const walk = {
  activity: "hiking-and-trail",
  kind: "isochrones",
  location: [6.86, 45.83],
  range: 1800,
  range_type: "time",
};

/** The paths and the messages a refused source is refused with. */
const refusalsOf = (source: object): { message: string; path: PropertyKey[] }[] => {
  const parsed = zoneSourceSchema.safeParse(source);

  return parsed.success
    ? []
    : parsed.error.issues.map(({ message, path }) => ({ message, path: [...path] }));
};

describe("zoneSourceSchema", () => {
  test("takes a budget of time or of distance from a point, for an activity", () => {
    expect(zoneSourceSchema.safeParse(walk).success).toBe(true);
    expect(
      zoneSourceSchema.safeParse({ ...walk, range: 5_000, range_type: "distance" }).success,
    ).toBe(true);
  });

  test("refuses a budget of zero or under, and a kind that is no reachability query", () => {
    expect(zoneSourceSchema.safeParse({ ...walk, range: 0 }).success).toBe(false);
    expect(zoneSourceSchema.safeParse({ ...walk, range: -1800 }).success).toBe(false);
    expect(zoneSourceSchema.safeParse({ ...walk, kind: "isodistance" }).success).toBe(false);
    expect(zoneSourceSchema.safeParse({ ...walk, activity: "teleporting" }).success).toBe(false);
  });

  test("takes bands that hold the budget, and refuses a budget that is none of them, at the budget", () => {
    expect(zoneSourceSchema.safeParse({ ...walk, ranges: [900, 1800, 2700] }).success).toBe(true);
    expect(zoneSourceSchema.safeParse({ ...walk, ranges: [1800] }).success).toBe(true);

    expect(refusalsOf({ ...walk, ranges: [900, 2700] })).toEqual([
      { message: "range must be one of ranges", path: ["range"] },
    ]);
    // No band at all holds no budget either.
    expect(refusalsOf({ ...walk, ranges: [] })).toEqual([
      { message: "range must be one of ranges", path: ["range"] },
    ]);
  });

  test("takes as many bands as the cap, and refuses one more", () => {
    const bands = Array.from({ length: ZONE_RANGES_MAX }, (_, index) => (index + 1) * 600);

    expect(zoneSourceSchema.safeParse({ ...walk, range: 600, ranges: bands }).success).toBe(true);
    expect(
      zoneSourceSchema.safeParse({ ...walk, range: 600, ranges: [...bands, 4_200] }).success,
    ).toBe(false);
  });

  test("refuses a band of zero or under", () => {
    expect(zoneSourceSchema.safeParse({ ...walk, ranges: [0, 1800] }).success).toBe(false);
    expect(zoneSourceSchema.safeParse({ ...walk, ranges: [-600, 1800] }).success).toBe(false);
  });

  test("takes a pace beside a budget of time, and refuses one beside a distance, at the pace", () => {
    expect(zoneSourceSchema.safeParse({ ...walk, speed: 4.5 }).success).toBe(true);

    expect(refusalsOf({ ...walk, range: 5_000, range_type: "distance", speed: 4.5 })).toEqual([
      { message: "speed applies to a time range only", path: ["speed"] },
    ]);
  });

  test("refuses a pace of zero or under, whatever the measure", () => {
    expect(zoneSourceSchema.safeParse({ ...walk, speed: 0 }).success).toBe(false);
    expect(zoneSourceSchema.safeParse({ ...walk, speed: -4.5 }).success).toBe(false);
  });

  test("says both things wrong with a source that is wrong twice", () => {
    expect(
      refusalsOf({ ...walk, range: 5_000, range_type: "distance", ranges: [1_000], speed: 4.5 }),
    ).toEqual([
      { message: "range must be one of ranges", path: ["range"] },
      { message: "speed applies to a time range only", path: ["speed"] },
    ]);
  });
});

describe("zoneRangeTypeSchema", () => {
  test("measures a budget in time or in distance, and in nothing else", () => {
    expect([...zoneRangeTypeSchema.options].sort()).toEqual(["distance", "time"]);
    expect(zoneRangeTypeSchema.safeParse("ascent").success).toBe(false);
  });
});
