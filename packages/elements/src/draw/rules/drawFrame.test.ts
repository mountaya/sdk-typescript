import { fc, test } from "@fast-check/vitest";
import type { Polygon } from "geojson";
import { describe, expect } from "vite-plus/test";

import {
  frameLongitudeFor,
  intoFrame,
  outOfFrame,
  polygonFrameLongitude,
  shownCopyOffset,
} from "./drawFrame.js";

/** nineDecimals builds a number of at most nine decimals, as a position the library takes. */
const nineDecimals = (limit: number) =>
  fc.integer({ max: limit * 1e9, min: -limit * 1e9 }).map((billionths) => billionths / 1e9);

describe("frameLongitudeFor", () => {
  test.each([
    [[6, 7], 0],
    [[-89, 89], 0],
    [[179.4, 180.6], 180],
    [[-180.6, -179.4], -180],
    [[139.6, 139.8], 180],
    [[-122.5, -122.3], -180],
    [[90, 90], 180],
    [[-90, -90], 0],
    [[359, 361], 360],
  ])("the frame of %j is %s", (longitudes, frame) => {
    expect(frameLongitudeFor(longitudes)).toBe(frame);
  });

  test("a shape nearer the prime meridian is held in the frame at zero, written as zero", () => {
    expect(Object.is(frameLongitudeFor([-40, -20]), 0)).toBe(true);
  });

  test("no longitude at all, and one that is not finite, answer the frame at zero", () => {
    expect(frameLongitudeFor([])).toBe(0);
    expect(frameLongitudeFor([179, Number.NaN])).toBe(0);
    expect(frameLongitudeFor([179, Number.POSITIVE_INFINITY])).toBe(0);
  });

  test.prop([nineDecimals(720), fc.double({ max: 180, min: 0, noNaN: true })])(
    "a span of half a turn or less lies whole inside the range the library holds",
    (west, width) => {
      const east = west + width;
      const frame = frameLongitudeFor([west, east]);

      expect(Number.isInteger(frame / 180)).toBe(true);
      expect(west - frame).toBeGreaterThanOrEqual(-180);
      expect(east - frame).toBeLessThanOrEqual(180);
    },
  );
});

describe("polygonFrameLongitude", () => {
  test("reads the longitudes of every ring", () => {
    const astride: Polygon = {
      coordinates: [
        [
          [179.4, -17],
          [180.6, -17],
          [180.6, -16],
          [179.4, -17],
        ],
      ],
      type: "Polygon",
    };

    expect(polygonFrameLongitude(astride)).toBe(180);
    expect(polygonFrameLongitude({ coordinates: [], type: "Polygon" })).toBe(0);
  });
});

describe("intoFrame and outOfFrame", () => {
  test("a position is held as its longitude less the frame, and read back with the frame added", () => {
    expect(intoFrame([180.6, -17], 180)).toEqual([0.6, -17]);
    expect(outOfFrame([0.6, -17], 180)).toEqual([180.6, -17]);
    expect(intoFrame([-180.6, -17], -180)).toEqual([-0.6, -17]);
    expect(outOfFrame([-0.6, -17], -180)).toEqual([-180.6, -17]);
  });

  test("a third ordinate is left out, and a tenth decimal is rounded away", () => {
    expect(intoFrame([6.1234567891, 45.0000000004, 1200], 0)).toEqual([6.123456789, 45]);
  });

  test.prop([nineDecimals(360), nineDecimals(90), fc.constantFrom(-360, -180, 0, 180, 360)])(
    "a position of nine decimals written into a frame and read out of it is the position written",
    (lng, lat, frame) => {
      expect(outOfFrame(intoFrame([lng, lat], frame), frame)).toEqual([lng, lat]);
    },
  );
});

describe("shownCopyOffset", () => {
  test.each([
    // The frame at zero, on a map whose centre is kept within one turn: no offset at all.
    [0, 0, 0],
    [0, 179.9, 0],
    [0, -180, 0],
    // The frame at 180, with the centre on either side of the line.
    [180, 179.9, 0],
    [180, -179.9, -360],
    [-180, -179.9, 0],
    [-180, 179.9, 360],
  ])("from the frame at %s, a map centred at %s shows the copy at %s", (frame, center, offset) => {
    expect(shownCopyOffset(frame, center)).toBe(offset);
  });

  test("no offset is written as zero", () => {
    expect(Object.is(shownCopyOffset(180, 100), 0)).toBe(true);
  });

  test.prop([fc.constantFrom(-180, 0, 180), fc.double({ max: 179.999, min: -180, noNaN: true })])(
    "the offset is whole turns, and brings the frame within half a turn of the centre",
    (frame, center) => {
      const offset = shownCopyOffset(frame, center);

      expect(Number.isInteger(offset / 360)).toBe(true);
      expect(Math.abs(frame + offset - center)).toBeLessThanOrEqual(180);
    },
  );
});
