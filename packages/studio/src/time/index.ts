/**
 * `@mountaya/studio/time`: where the sun is, seen from a point on the ground.
 *
 * One function over one dependency, and it is the dependency that makes it an entry of its own:
 * `suncalc` is a real install, and a consumer reading a segment chain's rules has no use for an
 * ephemeris. Importing this entry is the decision to compute a solar position.
 *
 * Pure, and free of the environment: it reads no clock and no locale, so the caller supplies
 * both the instant and the place. A terrain hillshade asks it which way to point the light.
 */

export { type SolarPosition, solarPosition } from "./rules/sun.js";
