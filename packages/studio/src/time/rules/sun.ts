import { getPosition } from "suncalc";

import { DEGREES_TO_RADIANS, RADIANS_TO_DEGREES } from "@mountaya/elements/units";

import type { LngLat } from "../../zones/rules/geometry.js";

/**
 * SolarPosition is where the sun stands, seen from a point on the ground at an instant.
 *
 * Both angles are DEGREES. `azimuth` is clockwise from north (0 = N, 90 = E), which is the same
 * convention a map-anchored hillshade illumination direction uses, so the bearing passes
 * straight through with no conversion.
 *
 * `altitude` is the airless (geometric) altitude above the horizon at every instant, with no
 * refraction added, so it goes negative under the horizon and is never clamped: a caller shading
 * terrain decides for itself what to do with a sun that has set. It is one continuous angle with
 * no step where the sun leaves sight. The sun counts as set once it is under -0.8333 degrees,
 * the standard altitude of its upper limb at rising and setting (34' of refraction and 16' of
 * semi-diameter), and a twilight threshold of 6, 12 or 18 degrees under the horizon reads the
 * airless angle its definition names.
 */
export interface SolarPosition {
  altitude: number;
  azimuth: number;
}

/** The refraction, in radians, the library adds to a sun whose airless altitude is `h` radians. */
const libraryRefraction = (h: number): number => {
  const held = Math.max(h, 0);

  return 2967e-7 / Math.tan(held + 0.00312536 / (held + 0.08901179));
};

/**
 * The airless altitude, in radians, of a sun the library answers at `apparent` radians.
 *
 * The library answers `h + libraryRefraction(h)`, which rises with `h`. Under the refraction it
 * holds at the horizon the answer is the airless one lifted by that constant; above it the
 * airless one is the fixed point of `h = apparent - libraryRefraction(h)`, which contracts, since
 * the refraction changes far more slowly than the altitude.
 */
const airlessOf = (apparent: number): number => {
  const atHorizon = libraryRefraction(0);

  if (!(apparent >= atHorizon)) return apparent - atHorizon;

  let airless = apparent - libraryRefraction(apparent);
  for (let step = 0; step < 8; step += 1) airless = apparent - libraryRefraction(airless);

  return airless;
};

/**
 * solarPosition answers where the sun is, for a point and an instant.
 *
 * It takes the point in the order every other coordinate in this package is written,
 * `[longitude, latitude]`. The underlying library takes latitude first, and a transposed pair
 * does not fail: it returns a plausible angle for somewhere else on Earth, which is the kind of
 * mistake that ships. Reading a viewport centre straight into this call is the common path, and
 * that is a `LngLat`.
 *
 * The altitude is the airless one {@link SolarPosition} describes: the refraction the library
 * adds is taken back off at every altitude.
 *
 * @param at - The instant.
 * @param point - The place, `[longitude, latitude]` in degrees.
 * @returns The sun's airless altitude and its azimuth, in degrees.
 * @example
 * const { altitude, azimuth } = solarPosition(new Date("2026-06-21T11:30:00Z"), [6.87, 45.92]);
 */
export const solarPosition = (at: Date, [lng, lat]: LngLat): SolarPosition => {
  const { altitude, azimuth } = getPosition(at, lat, lng);

  return {
    altitude: airlessOf(altitude * DEGREES_TO_RADIANS) * RADIANS_TO_DEGREES,
    azimuth,
  };
};
