import { fc, test } from "@fast-check/vitest";
import { expect } from "vite-plus/test";

import { DEGREES_PER_TURN } from "../../units/rules/conversions.js";
import * as geoEntry from "../index.js";
import {
  LATITUDE_LIMIT,
  LONGITUDE_LIMIT,
  longitudeDelta,
  wrapLongitude,
  wrapLongitudePastRange,
} from "./longitude.js";

test("the two limits are the antimeridian and the poles", () => {
  expect(LONGITUDE_LIMIT).toBe(DEGREES_PER_TURN / 2);
  expect(LATITUDE_LIMIT).toBe(DEGREES_PER_TURN / 4);
});

test.each([
  [0, 0],
  [179.5, 179.5],
  [-180, -180],
  [180, -180],
  [197.5, -162.5],
  [-190, 170],
  [540, -180],
  [-545, 175],
  [917.5, -162.5],
])("wrapLongitude writes %s as %s", (longitude, wrapped) => {
  expect(wrapLongitude(longitude)).toBe(wrapped);
});

test("wrapLongitude answers NaN for a longitude that names no meridian", () => {
  expect(wrapLongitude(Number.NaN)).toBeNaN();
  expect(wrapLongitude(Number.POSITIVE_INFINITY)).toBeNaN();
  expect(wrapLongitude(Number.NEGATIVE_INFINITY)).toBeNaN();
});

test.prop([fc.double({ max: 1e6, min: -1e6, noNaN: true })])(
  "wrapLongitude answers the same meridian within [-180, 180)",
  (longitude) => {
    const wrapped = wrapLongitude(longitude);

    expect(wrapped).toBeGreaterThanOrEqual(-LONGITUDE_LIMIT);
    expect(wrapped).toBeLessThan(LONGITUDE_LIMIT);
    // The same meridian: a whole number of turns apart, to the precision the inputs carry.
    const turns = (longitude - wrapped) / DEGREES_PER_TURN;
    expect(Math.abs(turns - Math.round(turns))).toBeLessThan(1e-6);
  },
);

test.each([
  [0, 0],
  [6.8652, 6.8652],
  [180, 180],
  [-180, -180],
  [179.99999999999997, 179.99999999999997],
  [190, -170],
  [-190, 170],
  [540, -180],
  [917.5, -162.5],
])("wrapLongitudePastRange writes %s as %s", (longitude, written) => {
  expect(wrapLongitudePastRange(longitude)).toBe(written);
});

test("wrapLongitudePastRange answers NaN for a longitude that names no meridian", () => {
  expect(wrapLongitudePastRange(Number.NaN)).toBeNaN();
  expect(wrapLongitudePastRange(Number.POSITIVE_INFINITY)).toBeNaN();
  expect(wrapLongitudePastRange(Number.NEGATIVE_INFINITY)).toBeNaN();
});

test.prop([fc.double({ max: LONGITUDE_LIMIT, min: -LONGITUDE_LIMIT, noNaN: true })])(
  "wrapLongitudePastRange keeps a longitude within the range digit for digit",
  (longitude) => {
    expect(wrapLongitudePastRange(longitude)).toBe(longitude);
  },
);

test.prop([fc.double({ max: 1e6, min: -1e6, noNaN: true })])(
  "wrapLongitudePastRange answers the same meridian within [-180, 180]",
  (longitude) => {
    const written = wrapLongitudePastRange(longitude);

    expect(Math.abs(written)).toBeLessThanOrEqual(LONGITUDE_LIMIT);
    const turns = (longitude - written) / DEGREES_PER_TURN;
    expect(Math.abs(turns - Math.round(turns))).toBeLessThan(1e-6);
  },
);

test("the geo entry publishes the wrap, the wrap past the range and the short way", () => {
  // The studio wraps what it sends the API and interpolates across the antimeridian by these.
  expect(geoEntry.wrapLongitude).toBe(wrapLongitude);
  expect(geoEntry.wrapLongitudePastRange).toBe(wrapLongitudePastRange);
  expect(geoEntry.longitudeDelta).toBe(longitudeDelta);
});

test("the geo entry publishes the world's two limits, so no package states the antimeridian or a pole again", () => {
  // The studio bounds a zone's ring and a camera's centre by these, and reads them here.
  expect(Reflect.get(geoEntry, "LONGITUDE_LIMIT")).toBe(180);
  expect(Reflect.get(geoEntry, "LATITUDE_LIMIT")).toBe(90);
});

test("longitudeDelta answers a difference that is already the short way digit for digit", () => {
  // Wrapping is arithmetic, and arithmetic on a difference that needed none costs its last
  // digits: a line that never crosses the antimeridian is measured as plain subtraction does.
  expect(longitudeDelta(6.86, 6.9)).toBe(6.9 - 6.86);
  expect(longitudeDelta(6.9, 6.86)).toBe(6.86 - 6.9);
  expect(longitudeDelta(-90, 90)).toBe(180);
  expect(longitudeDelta(90, -90)).toBe(-180);
});

test.each([
  [179.9, -179.9, 0.2],
  [-179.9, 179.9, -0.2],
  [190, -170, 0],
  [-170, 190, 0],
  [10, 380, 10],
  [350, 10, 20],
])("longitudeDelta from %s to %s is %s, the short way round", (from, to, delta) => {
  expect(longitudeDelta(from, to)).toBeCloseTo(delta, 9);
});

test("longitudeDelta answers NaN where either longitude names no meridian", () => {
  expect(longitudeDelta(Number.NaN, 5)).toBeNaN();
  expect(longitudeDelta(5, Number.POSITIVE_INFINITY)).toBeNaN();
});

test.prop([
  fc.double({ max: 720, min: -720, noNaN: true }),
  fc.double({ max: 720, min: -720, noNaN: true }),
])(
  "longitudeDelta is never longer than half a turn and lands on the target's meridian",
  (from, to) => {
    const delta = longitudeDelta(from, to);

    expect(Math.abs(delta)).toBeLessThanOrEqual(LONGITUDE_LIMIT);
    const turns = (from + delta - to) / DEGREES_PER_TURN;
    expect(Math.abs(turns - Math.round(turns))).toBeLessThan(1e-9);
  },
);
