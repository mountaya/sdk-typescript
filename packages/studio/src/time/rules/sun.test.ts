import { expect, test } from "vite-plus/test";

import { solarPosition } from "./sun.js";

/** Chamonix, and a summer instant with the sun well up: a case with an unambiguous answer. */
const CHAMONIX: [number, number] = [6.87, 45.92];
/** The contract's tolerance for a solar angle: a tenth of a degree. */
const TOLERANCE_DEGREES = 0.1;
/** Solar noon at 6.87°E in late June, so the sun sits within a couple of degrees of due south. */
const solarNoon = new Date("2026-06-21T11:30:00Z");

/**
 * The argument order is the whole reason this function exists, so it is the thing asserted.
 *
 * A transposed pair does not throw: [45.92, 6.87] is a real place in the Indian Ocean, and the
 * sun is somewhere over it too. The two answers differ, and that difference is the only
 * evidence the order is right.
 */
test("the point is read longitude first, as every coordinate in this package is", () => {
  const alps = solarPosition(solarNoon, CHAMONIX);
  const transposed = solarPosition(solarNoon, [CHAMONIX[1], CHAMONIX[0]]);

  expect(alps.azimuth).not.toBeCloseTo(transposed.azimuth, 0);
  // Anchored, not merely different: at solar noon the sun is due south and high. A wrapper
  // that dropped the point entirely, or halved it, would still be "different".
  expect(alps.altitude).toBeGreaterThan(60);
  expect(alps.azimuth).toBeGreaterThan(170);
  expect(alps.azimuth).toBeLessThan(185);
});

test("the azimuth is degrees clockwise from north, which is what a hillshade takes", () => {
  // Sunrise in the east: the bearing to the sun is near 90, not near -90 (south-based) and not
  // near 1.5 (radians). Each of those three is a real convention some library uses.
  const sunrise = solarPosition(new Date("2026-06-21T04:00:00Z"), CHAMONIX);

  expect(sunrise.azimuth).toBeGreaterThan(45);
  expect(sunrise.azimuth).toBeLessThan(90);
});

test("a sun below the horizon reports a negative altitude rather than a clamp", () => {
  const midnight = solarPosition(new Date("2026-12-21T01:00:00Z"), CHAMONIX);

  expect(midnight.altitude).toBeLessThan(0);
});

/**
 * The figures below are the contract fixture's (`studio.time.solar-position`), computed from the
 * formulas of Meeus's *Astronomical Algorithms* apart from this package and from the library it
 * wraps, and checked against JPL Horizons' airless ephemeris. The altitude is the airless one at
 * every instant: the library's own answer stands above it by the refraction it adds.
 */
test("a sun that has set answers its airless altitude", () => {
  const midnight = solarPosition(new Date("2026-12-21T01:00:00Z"), CHAMONIX);

  expect(Math.abs(midnight.altitude - -61.14)).toBeLessThanOrEqual(TOLERANCE_DEGREES);
});

test("a sun above the horizon answers its airless altitude, with no refraction added", () => {
  // Seen through the air this sun stands at 3.26: the difference is the refraction.
  const evening = solarPosition(new Date("2026-06-21T19:00:00Z"), CHAMONIX);

  expect(Math.abs(evening.altitude - 3.03)).toBeLessThanOrEqual(TOLERANCE_DEGREES);
});

test("a sun refraction still lifts into sight answers its airless altitude under the horizon", () => {
  // Seen at 0.22, this sun stands 0.32 degrees under the airless horizon.
  const lastLight = solarPosition(new Date("2026-06-21T19:23:00Z"), CHAMONIX);

  expect(Math.abs(lastLight.altitude - -0.32)).toBeLessThanOrEqual(TOLERANCE_DEGREES);
});

test.each([
  ["above the cut, which has not set", "2026-06-21T19:25:00Z", -0.6],
  ["under the cut, which has set", "2026-06-21T19:28:00Z", -1.02],
])("a sun just %s answers its airless altitude", (_label, at, altitude) => {
  expect(Math.abs(solarPosition(new Date(at), CHAMONIX).altitude - altitude)).toBeLessThanOrEqual(
    TOLERANCE_DEGREES,
  );
});

test("the altitude is one continuous angle where the sun leaves sight", () => {
  // One reading a second from 19:20 to 19:30, the minutes the sun sets in. The sun sinks a little
  // under a hundredth of a degree a second, and no step between two readings is larger.
  const start = Date.parse("2026-06-21T19:20:00Z");
  const altitudes = Array.from(
    { length: 600 },
    (_, second) => solarPosition(new Date(start + second * 1000), CHAMONIX).altitude,
  );
  const steps = altitudes.slice(1).map((altitude, index) => (altitudes[index] ?? 0) - altitude);

  expect(Math.max(...steps)).toBeLessThan(0.01);
  expect(Math.min(...steps)).toBeGreaterThan(0);
});

test("an instant that is no date answers no angle, and throws nothing", () => {
  // A host reads an instant off a form or a URL, and `new Date` of text it cannot read is a
  // Date all the same. Both angles are then no number: a caller tells by `Number.isNaN`, and
  // one that shades terrain with them draws nothing.
  const position = solarPosition(new Date(Number.NaN), CHAMONIX);

  expect(position.altitude).toBeNaN();
  expect(position.azimuth).toBeNaN();
  expect(solarPosition(new Date("not an instant"), CHAMONIX)).toEqual(position);
});

test("a point that holds no number answers no angle either, whichever member it is", () => {
  expect(solarPosition(solarNoon, [Number.NaN, CHAMONIX[1]])).toEqual({
    altitude: Number.NaN,
    azimuth: Number.NaN,
  });
  expect(solarPosition(solarNoon, [CHAMONIX[0], Number.NaN])).toEqual({
    altitude: Number.NaN,
    azimuth: Number.NaN,
  });
});

test("a longitude written past 180 is the meridian it wraps to", () => {
  const wrapped = solarPosition(solarNoon, [186, 45]);
  const written = solarPosition(solarNoon, [-174, 45]);

  expect(wrapped.altitude).toBeCloseTo(written.altitude, 6);
  expect(wrapped.azimuth).toBeCloseTo(written.azimuth, 6);
});
