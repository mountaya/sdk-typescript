import { describe, expect, test } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { maxBoundsLongitudes } from "../../geo/rules/camera.js";
import { isBoundingBox, readBoxLock, wholeWorldLongitudes } from "./panLock.js";

describe("isBoundingBox", () => {
  test("takes four numbers, and no other shape a renderer takes for bounds", () => {
    expect(isBoundingBox([5, 45, 7, 46])).toBe(true);
    expect(
      isBoundingBox([
        [5, 45],
        [7, 46],
      ]),
    ).toBe(false);
    expect(isBoundingBox([5, 45, 7, "46"] as never)).toBe(false);
  });
});

describe("wholeWorldLongitudes", () => {
  test("answers null for a lock under a turn wide, which the renderer takes as it is", () => {
    expect(wholeWorldLongitudes(5, 7)).toBeNull();
    expect(wholeWorldLongitudes(170, 190)).toBeNull();
    expect(wholeWorldLongitudes(-179, 179)).toBeNull();
  });

  test("answers the whole world a hair under a turn wide for a lock a turn or more wide", () => {
    expect(wholeWorldLongitudes(-180, 180)).toEqual(maxBoundsLongitudes(-180, 180));
    expect(wholeWorldLongitudes(-200, 200)).toEqual(maxBoundsLongitudes(-200, 200));
    const [west, east] = wholeWorldLongitudes(-180, 180) ?? [0, 0];
    expect(east - west).toBeLessThan(360);
    expect(east - west).toBeGreaterThan(359.9);
  });
});

describe("readBoxLock", () => {
  test("hands a box under a turn wide over in canonical form", () => {
    expect(readBoxLock([5, 45, 7, 46])).toEqual([5, 45, 7, 46]);
    // Drawn from its north-east corner.
    expect(readBoxLock([7, 46, 5, 45])).toEqual([5, 45, 7, 46]);
    // Across the antimeridian, its east edge past 180.
    expect(readBoxLock([170, -10, 190, 10])).toEqual([170, -10, 190, 10]);
  });

  test("writes a box a turn or more wide as the whole world a hair under a turn, its latitudes kept", () => {
    const [west, east] = maxBoundsLongitudes(-180, 180);

    expect(readBoxLock([-180, -60, 180, 70])).toEqual([west, -60, east, 70]);
    expect(readBoxLock([180, 70, -180, -60])).toEqual([west, -60, east, 70]);
  });

  test("refuses a box with no area, quoting it as it is written", () => {
    expect(() => readBoxLock([5, 45, 5, 46])).toThrow(MountayaElementsError);
    expect(() => readBoxLock([5, 45, 5, 46])).toThrow("The maxBounds [5,45,5,46] has no width");
    expect(() => readBoxLock([5, 45, 7, 45])).toThrow("has no height");
    expect(() => readBoxLock([Number.NaN, 45, 7, 46])).toThrow(
      "The maxBounds [NaN,45,7,46] has an edge at no finite coordinate",
    );
  });
});
