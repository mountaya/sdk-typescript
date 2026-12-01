import { fc, test } from "@fast-check/vitest";
import { expect } from "vite-plus/test";

import { boundsTuple, pointTuple, viewportBoundsFrom } from "./tuples.js";

test("pointTuple narrows a two-element finite array to a fixed tuple", () => {
  expect(pointTuple([6.13, 45.9])).toEqual([6.13, 45.9]);
});

test("pointTuple rejects an array too short to name a place", () => {
  expect(pointTuple([6.13])).toBeUndefined();
  expect(pointTuple([])).toBeUndefined();
});

test("pointTuple reads a position with an altitude as the place it names", () => {
  // The altitude is no part of the place, so the pair is the longitude and the latitude alone.
  expect(pointTuple([6.13, 45.9, 1200])).toEqual([6.13, 45.9]);
  expect(pointTuple([6.13, Number.NaN, 1200])).toBeUndefined();
});

test("pointTuple rejects a null or undefined input", () => {
  expect(pointTuple(null)).toBeUndefined();
  expect(pointTuple(undefined)).toBeUndefined();
});

test("pointTuple rejects a non-finite entry", () => {
  // The failure this exists for: NaN passes every length check and flies the camera to
  // nowhere, leaving a blank map with nothing raised.
  expect(pointTuple([Number.NaN, 45.9])).toBeUndefined();
  expect(pointTuple([6.13, Number.POSITIVE_INFINITY])).toBeUndefined();
});

test("boundsTuple narrows a four-element finite array to a bbox tuple", () => {
  expect(boundsTuple([6, 45, 7, 46])).toEqual([6, 45, 7, 46]);
});

test("boundsTuple rejects a wrong-length array, null, or a non-finite entry", () => {
  expect(boundsTuple([6, 45, 7])).toBeUndefined();
  expect(boundsTuple([6, 45, 7, 46, 0])).toBeUndefined();
  expect(boundsTuple(null)).toBeUndefined();
  expect(boundsTuple([6, 45, 7, Number.NaN])).toBeUndefined();
});

test("viewportBoundsFrom returns a bbox centred on the camera centre", () => {
  const [west, south, east, north] = viewportBoundsFrom([6, 45], 10);

  expect(west).toBeLessThan(6);
  expect(east).toBeGreaterThan(6);
  expect(south).toBeLessThan(45);
  expect(north).toBeGreaterThan(45);
  // Longitude is symmetric about the centre.
  expect(6 - west).toBeCloseTo(east - 6);
});

test("viewportBoundsFrom shrinks the span as zoom increases", () => {
  const wide = viewportBoundsFrom([6, 45], 6);
  const tight = viewportBoundsFrom([6, 45], 12);

  expect(tight[2] - tight[0]).toBeLessThan(wide[2] - wide[0]);
});

test("viewportBoundsFrom narrows the latitude span toward the poles", () => {
  // cos(lat) compresses the latitude span: a high-latitude box is shorter than an
  // equatorial one at the same zoom.
  const equator = viewportBoundsFrom([0, 0], 8);
  const high = viewportBoundsFrom([0, 70], 8);

  expect(high[3] - high[1]).toBeLessThan(equator[3] - equator[1]);
});

test("viewportBoundsFrom floors the latitude compression near the pole", () => {
  // cos(89°) is under two hundredths, which would ask about a box with no height in it.
  const polar = viewportBoundsFrom([0, 89], 8);
  const span = 360 / 2 ** 8;

  expect(polar[3] - polar[1]).toBeCloseTo(span * 0.05);
});

test("viewportBoundsFrom caps each axis at the 90 degrees a search box may span", () => {
  // The Data API refuses a box wider or taller than 90 degrees, so a camera zoomed out past
  // that asks about the 90-degree box around its centre rather than one the search refuses.
  const [west, south, east, north] = viewportBoundsFrom([0, 0], 0);

  expect(east - west).toBe(90);
  expect(north - south).toBeLessThanOrEqual(90);
  expect(viewportBoundsFrom([0, 0], 0)).toEqual(viewportBoundsFrom([0, 0], 1));
});

/**
 * The rules the Data API's search holds a `bbox` to: longitudes within [-180, 180], latitudes
 * within [-90, 90], each minimum strictly below its maximum, each axis at most 90 degrees.
 */
const expectSearchableBox = ([west, south, east, north]: readonly number[]) => {
  expect(west).toBeGreaterThanOrEqual(-180);
  expect(east).toBeLessThanOrEqual(180);
  expect(south).toBeGreaterThanOrEqual(-90);
  expect(north).toBeLessThanOrEqual(90);
  expect(west).toBeLessThan(east ?? Number.NaN);
  expect(south).toBeLessThan(north ?? Number.NaN);
  expect((east ?? 0) - (west ?? 0)).toBeLessThanOrEqual(90);
  expect((north ?? 0) - (south ?? 0)).toBeLessThanOrEqual(90);
};

test("viewportBoundsFrom asks a searchable box of a zoomed-out camera near the pole", () => {
  // Read as written this camera asks about [17.5, 64.4, 197.5, 95.6]: a longitude past 180, a
  // latitude past the pole and a 180-degree width, and the search refuses all three.
  expectSearchableBox(viewportBoundsFrom([107.5, 80], 1));
});

test("viewportBoundsFrom wraps a camera centre panned past the antimeridian", () => {
  // A map that pans east across 180 degrees keeps counting: 197.5 is -162.5 on the next world.
  const [west, south, east, north] = viewportBoundsFrom([197.5, 45], 10);

  expect((west + east) / 2).toBeCloseTo(-162.5, 9);
  expect((south + north) / 2).toBeCloseTo(45, 9);
  expectSearchableBox([west, south, east, north]);
});

test("viewportBoundsFrom clamps a box that runs past the antimeridian at 180 degrees", () => {
  const [west, , east] = viewportBoundsFrom([179.9, 0], 5);

  expect(east).toBe(180);
  expect(west).toBeCloseTo(179.9 - 360 / 2 ** 5 / 2, 9);
  expectSearchableBox(viewportBoundsFrom([179.9, 0], 5));
  expectSearchableBox(viewportBoundsFrom([-179.9, 0], 5));
});

test.prop([
  fc.double({ max: 1_000, min: -1_000, noNaN: true }),
  fc.double({ max: 90, min: -90, noNaN: true }),
  fc.double({ max: 24, min: -2, noNaN: true }),
])("viewportBoundsFrom answers a searchable box for any camera", (lng, lat, zoom) => {
  // Every centre a map can report, panned any number of worlds east or west, and every zoom
  // MapLibre allows.
  expectSearchableBox(viewportBoundsFrom([lng, lat], zoom));
});
