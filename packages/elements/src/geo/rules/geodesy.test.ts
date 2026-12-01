import { fc, test } from "@fast-check/vitest";
import { expect } from "vite-plus/test";

import { DEGREES_TO_RADIANS } from "../../units/rules/conversions.js";
import {
  cumulativeMeters,
  EARTH_RADIUS_METERS,
  haversineMeters,
  METERS_PER_DEGREE_MEAN_SPHERE,
  routeLengthMeters,
} from "./geodesy.js";

test("a degree of latitude is the mean sphere's degree, anywhere", () => {
  expect(METERS_PER_DEGREE_MEAN_SPHERE).toBeCloseTo(111_194.926_644_558_73, 6);
  expect(haversineMeters([0, 0], [0, 1])).toBeCloseTo(METERS_PER_DEGREE_MEAN_SPHERE, 6);
  expect(haversineMeters([6.86, 45], [6.86, 46])).toBeCloseTo(METERS_PER_DEGREE_MEAN_SPHERE, 6);
  expect(haversineMeters([-120, -71], [-120, -70])).toBeCloseTo(METERS_PER_DEGREE_MEAN_SPHERE, 6);
});

test("a degree of longitude narrows with the cosine of the latitude", () => {
  const atEquator = haversineMeters([0, 0], [1, 0]);

  expect(atEquator).toBeCloseTo(METERS_PER_DEGREE_MEAN_SPHERE, 6);
  // Half as long at 60 degrees, within a meter: the great circle between the two points bows
  // poleward of the parallel, half a meter shorter than the parallel itself.
  const atSixty = haversineMeters([0, 60], [1, 60]);

  expect(Math.abs(atSixty - atEquator / 2)).toBeLessThan(1);
  expect(atSixty).toBeLessThan(atEquator / 2);
});

test("the distance across the antimeridian is the short way", () => {
  // 179.9 and -179.9 are 0.2 degrees apart on the ground and 359.8 as numbers.
  expect(haversineMeters([179.9, 0], [-179.9, 0])).toBeCloseTo(
    0.2 * METERS_PER_DEGREE_MEAN_SPHERE,
    6,
  );
  expect(haversineMeters([179.9, 0], [-179.9, 0])).toBeCloseTo(
    haversineMeters([-0.1, 0], [0.1, 0]),
    6,
  );
  // A longitude written a turn away is the same place.
  expect(haversineMeters([190, -17], [-170, -17])).toBeCloseTo(0, 6);
});

test("antipodal points are half the circumference apart, never NaN", () => {
  const half = Math.PI * EARTH_RADIUS_METERS;

  // Rounding can push the haversine term a hair past one, where the arcsine has no answer.
  expect(haversineMeters([0, 90], [0, -90])).toBeCloseTo(half, 6);
  expect(haversineMeters([0, 0], [180, 0])).toBeCloseTo(half, 6);
  expect(haversineMeters([37, 12.3], [-143, -12.3])).toBeCloseTo(half, 3);
});

test("a latitude written past a pole measures a distance, never NaN", () => {
  // 91 degrees at longitude 180 is the place 89 degrees names at longitude 0: read as angles the
  // two are one point, and rounding puts the haversine term a hair under zero, where the root
  // has no answer.
  expect(haversineMeters([0, 89], [180, 91])).toBeCloseTo(0, 6);
  expect(haversineMeters([180, 91], [0, 89])).toBeCloseTo(0, 6);
  expect(haversineMeters([0, -89], [180, -91])).toBeCloseTo(0, 6);
  // A degree past the pole is a degree of arc from it.
  expect(haversineMeters([0, 90], [0, 91])).toBeCloseTo(METERS_PER_DEGREE_MEAN_SPHERE, 6);
});

/** A finite position whose latitude may lie outside the world, as a hand-built line can hold. */
const positionPastThePoles = fc.tuple(
  fc.double({ max: 540, min: -540, noNaN: true }),
  fc.double({ max: 270, min: -270, noNaN: true }),
);

test.prop([positionPastThePoles, positionPastThePoles])(
  "two finite positions measure a finite distance, wherever their latitudes lie",
  (a, b) => {
    const there = haversineMeters(a, b);

    expect(Number.isFinite(there)).toBe(true);
    expect(there).toBeGreaterThanOrEqual(0);
    expect(there).toBeLessThanOrEqual(Math.PI * EARTH_RADIUS_METERS + 1e-6);
  },
);

test("a point is no distance from itself", () => {
  expect(haversineMeters([6.8652, 45.9237], [6.8652, 45.9237])).toBe(0);
});

test("the elevation of a position is ignored", () => {
  expect(haversineMeters([6.86, 45.85, 1000], [6.9, 45.86, 2500])).toBe(
    haversineMeters([6.86, 45.85], [6.9, 45.86]),
  );
});

/** A position anywhere on the globe, written within the ranges the wire uses. */
const position = fc.tuple(
  fc.double({ max: 180, min: -180, noNaN: true }),
  fc.double({ max: 90, min: -90, noNaN: true }),
);

test.prop([position, position])(
  "a distance is symmetric, never negative and never longer than half the circumference",
  (a, b) => {
    const there = haversineMeters(a, b);

    expect(there).toBeGreaterThanOrEqual(0);
    expect(there).toBeLessThanOrEqual(Math.PI * EARTH_RADIUS_METERS + 1e-6);
    expect(haversineMeters(b, a)).toBeCloseTo(there, 6);
  },
);

test.prop([position, position, position])(
  "a detour is never shorter than the direct distance",
  (a, b, c) => {
    // A meter of tolerance: within meters of the antipode the arcsine is at its steepest, and
    // the haversine's last digits there are worth decimeters.
    expect(haversineMeters(a, c)).toBeLessThanOrEqual(
      haversineMeters(a, b) + haversineMeters(b, c) + 1,
    );
  },
);

test.prop([position, fc.integer({ max: 3, min: -3 })])(
  "a longitude written whole turns away measures the same distance",
  ([lng, lat], turns) => {
    const here: [number, number] = [6.86, 45.85];

    expect(haversineMeters(here, [lng + turns * 360, lat])).toBeCloseTo(
      haversineMeters(here, [lng, lat]),
      3,
    );
  },
);

test("a small span measured along a meridian and a parallel matches the planar degree", () => {
  // The planar spans the profile, the corridor and a box's label measure are in this degree.
  const latitude = 45.85;

  expect(haversineMeters([6.88, latitude], [6.88, latitude + 0.001])).toBeCloseTo(
    0.001 * METERS_PER_DEGREE_MEAN_SPHERE,
    6,
  );
  expect(haversineMeters([6.88, latitude], [6.881, latitude])).toBeCloseTo(
    0.001 * METERS_PER_DEGREE_MEAN_SPHERE * Math.cos(latitude * DEGREES_TO_RADIANS),
    4,
  );
});

test("a vertex that names no place is measured across, standing where the last one did", () => {
  // As every walk of a line reads it: the vertex keeps its index, and the one after it is
  // measured from the last vertex that named a place, so no distance after it is NaN.
  const across = haversineMeters([6, 45], [7, 46]);

  expect(
    cumulativeMeters([
      [6, 45],
      [Number.NaN, 45],
      [7, 46],
    ]),
  ).toEqual([0, 0, across]);
  expect(cumulativeMeters([[6, 45], [6.5], [7, 46]])).toEqual([0, 0, across]);
  expect(
    cumulativeMeters([
      [Number.NaN, 45],
      [6, 45],
      [7, 46],
    ]),
  ).toEqual([0, 0, across]);
  expect(
    routeLengthMeters([
      [6, 45],
      [7, Number.POSITIVE_INFINITY],
      [7, 46],
    ]),
  ).toBe(across);
});

test("measures no number to or from a position short of a coordinate", () => {
  // A missing latitude is no zero: read as one, [6.8652] would be a place on the equator.
  expect(haversineMeters([6.8652], [6.9271, 45.9682])).toBeNaN();
  expect(haversineMeters([6.8652, 45.9237], [])).toBeNaN();
  expect(haversineMeters([6.8652, 45.9237], [Number.POSITIVE_INFINITY, 45.9682])).toBeNaN();
});
