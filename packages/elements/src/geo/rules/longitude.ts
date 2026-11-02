/**
 * A longitude is an angle: the range it is written in, the wrap that brings one back into that
 * range, and the short way between two of them.
 *
 * A map that pans across the antimeridian keeps counting, and a line that crosses it is written
 * 179.9 then -179.9, so two spellings of one meridian sit a whole turn apart as numbers. Every
 * rule that subtracts, interpolates or bounds longitudes reads the angle through this module, so
 * a point across the line from a route measures the few meters it is from it and a route across
 * the line is followed the short way.
 *
 * Pure arithmetic. Nothing here touches a renderer.
 */

import { DEGREES_PER_TURN } from "../../units/rules/conversions.js";

/**
 * LONGITUDE_LIMIT is the longitude of the antimeridian, east and west, in degrees: the edge of
 * the range the wire writes a longitude in.
 *
 * A longitude is within the range when its magnitude is at most this. Every `@mountaya/*`
 * package that bounds, wraps or validates a longitude reads it here, so the antimeridian is
 * stated once.
 *
 * @example
 * ```ts
 * import { LATITUDE_LIMIT, LONGITUDE_LIMIT } from "@mountaya/elements/geo";
 *
 * const onTheGlobe = ([lng, lat]: [number, number]): boolean =>
 *   Math.abs(lng) <= LONGITUDE_LIMIT && Math.abs(lat) <= LATITUDE_LIMIT;
 * ```
 */
export const LONGITUDE_LIMIT = 180;

/**
 * LATITUDE_LIMIT is the latitude of each pole, in degrees: the edge of the range a latitude is
 * written in.
 *
 * A latitude is within the range when its magnitude is at most this, and no place lies past
 * it: where a longitude past its limit is the same meridian a turn away, a latitude past this
 * one names nothing.
 */
export const LATITUDE_LIMIT = 90;

/**
 * wrapLongitude brings a longitude into [-180, 180), the range the wire writes one in.
 *
 * A map that pans across the antimeridian keeps counting, so a camera centre can read 197.5
 * where the same place is -162.5, and the wire refuses the first.
 *
 * @param longitude A longitude in degrees, any number of turns from the range.
 * @returns The same meridian within [-180, 180), so the antimeridian is written -180. `NaN` for
 * a longitude that names no meridian: `NaN` or an infinity.
 */
export const wrapLongitude = (longitude: number): number =>
  ((((longitude + LONGITUDE_LIMIT) % DEGREES_PER_TURN) + DEGREES_PER_TURN) % DEGREES_PER_TURN) -
  LONGITUDE_LIMIT;

/**
 * wrapLongitudePastRange writes a longitude within [-180, 180], and keeps one already there as it
 * is written.
 *
 * {@link wrapLongitude}'s arithmetic costs a value already in the range its last digits and
 * writes the antimeridian -180 whichever side it was written on. A position read back for a
 * reader, sent to the API or handed to a drawing engine keeps the digits it holds, so the wrap
 * is taken only where the longitude is past the range.
 *
 * @param longitude A longitude in degrees, any number of turns from the range.
 * @returns `longitude` itself where it is within [-180, 180], 180 included, and
 * {@link wrapLongitude}'s answer otherwise. `NaN` for a longitude that names no meridian.
 *
 * @example
 * ```ts
 * import { wrapLongitudePastRange } from "@mountaya/elements/geo";
 *
 * wrapLongitudePastRange(6.8652); // 6.8652
 * wrapLongitudePastRange(180); // 180
 * wrapLongitudePastRange(190); // -170
 * ```
 */
export const wrapLongitudePastRange = (longitude: number): number =>
  Math.abs(longitude) <= LONGITUDE_LIMIT ? longitude : wrapLongitude(longitude);

/**
 * longitudeDelta is the signed short way from one longitude to another, in degrees: positive
 * eastward, never longer than half a turn.
 *
 * From 179.9 to -179.9 it answers 0.2, where the plain difference reads -359.8 and sends an
 * interpolation or a distance the long way round the planet. A difference that is already the
 * short way is answered as the subtraction gives it, digit for digit, so a line that never
 * crosses the antimeridian is measured exactly as plain arithmetic measures it.
 *
 * @param from The longitude measured from, in degrees.
 * @param to The longitude measured to, in degrees.
 * @returns The difference within [-180, 180]. Two meridians exactly half a turn apart are as far
 * one way as the other: the plain difference is kept where it is half a turn, and a longer one
 * answers -180. `NaN` where either longitude names no meridian.
 */
export const longitudeDelta = (from: number, to: number): number =>
  wrapLongitudePastRange(to - from);
