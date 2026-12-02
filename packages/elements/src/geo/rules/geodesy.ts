import type { Position } from "geojson";

import { DEGREES_TO_RADIANS } from "../../units/rules/conversions.js";
import { walkLine } from "./lineWalk.js";

/**
 * The mean Earth sphere, the one formula that measures a great-circle distance on it, and the
 * length of its degree.
 *
 * Not a convenience. A repeated constant is a repeated DECISION: `EARTH_RADIUS_KM = 6371` and
 * `EARTH_RADIUS_METERS = 6371000` are the same sphere until somebody improves one of them, and then
 * a circle drawn by the zone builder and a distance measured by the elevation profile stop agreeing
 * about where a point is. The numeric-literal half of
 * `scripts/check/source/one-declaration.test.mjs` holds the radius to this file.
 *
 * It is the contract's `geo.geodesy.haversine`. A distance along a line (the elevation profile's
 * distance axis, a camera path's arc length, a studio segment's length) is
 * {@link haversineMeters} or a sum of it, and a span measured on the ground across a small
 * area (a leg of the profile, a corridor's width in `metersToRoute`, a box's span in
 * `boundingBoxSpanMeters`) is planar in {@link METERS_PER_DEGREE_MEAN_SPHERE}, so all of them are
 * on this sphere. A span the camera projects (a framing, a screen padding, the frustum a zoom
 * places) is measured in the Web Mercator degree instead, `METERS_PER_DEGREE_WEB_MERCATOR` in
 * `geo/rules/webMercator.ts`, because the projection resolves pixels on its own sphere.
 *
 * It lives under `geo` rather than `profile` because a port implements `geo` straight after
 * `units` and before anything that measures: `profile` and `camera` import it, and
 * `@mountaya/studio` names it at runtime. The unit factors it multiplies by are not geodesy, and
 * it imports them from `./units`.
 */

/**
 * EARTH_RADIUS_METERS is the mean Earth radius, the sphere {@link haversineMeters} and
 * {@link METERS_PER_DEGREE_MEAN_SPHERE} measure on.
 *
 * The IUGG mean radius, which is what a haversine wants: a sphere whose surface area matches the
 * ellipsoid's, so a great-circle distance is right on average in every direction rather than
 * right along one meridian. A port implementing `haversineMeters` uses this number and not a
 * WGS-84 semi-major axis, or its distances will read consistently long.
 */
export const EARTH_RADIUS_METERS = 6_371_000;

/**
 * METERS_PER_DEGREE_MEAN_SPHERE is the ground length of one degree of arc on the sphere
 * {@link EARTH_RADIUS_METERS} describes, about 111,194.93 m: a degree of latitude anywhere, and a
 * degree of longitude at the equator.
 *
 * Derived from the radius rather than written, so the two cannot disagree. Every planar span
 * measured on the ground is in it (a leg of the elevation profile, a corridor's width, a box's
 * span), on the sphere {@link haversineMeters} measures along the line on. The Web Mercator
 * degree, `METERS_PER_DEGREE_WEB_MERCATOR` in `geo/rules/webMercator.ts`, belongs to the sphere the
 * projection resolves pixels on; each module reads the degree of the sphere it measures on.
 */
export const METERS_PER_DEGREE_MEAN_SPHERE = EARTH_RADIUS_METERS * DEGREES_TO_RADIANS;

/**
 * haversineMeters is the great-circle distance between two `[lng, lat]` positions, in meters on
 * the sphere {@link EARTH_RADIUS_METERS} describes.
 *
 * Declared beside the radius so that everything measuring a distance reaches the one formula
 * without the elevation profile's module. `@mountaya/elements/geo` publishes it, and
 * `@mountaya/elements/profile` publishes it as well, beside the distances it measures.
 *
 * Two finite positions always measure a finite distance, between zero and half the
 * circumference. A latitude is read as an angle, so one written past a pole names the place over
 * it: `[180, 91]` is `[0, 89]`. A position that names no place, short of a longitude or a
 * latitude or with either not finite, measures no number: the distance is NaN.
 *
 * @example
 * ```ts
 * import { haversineMeters } from "@mountaya/elements/geo";
 *
 * haversineMeters([0, 0], [1, 0]); // about 111,194.93: one degree of the equator, in meters
 * ```
 */
export const haversineMeters = (a: Position, b: Position): number => {
  // A coordinate a position leaves out is no zero, which would place it on the equator or the
  // prime meridian: it is NaN, and so is the distance. One that is not finite reaches NaN
  // through the sines and cosines below.
  const [lngA = Number.NaN, latA = Number.NaN] = a;
  const [lngB = Number.NaN, latB = Number.NaN] = b;
  const dLat = (latB - latA) * DEGREES_TO_RADIANS;
  const dLng = (lngB - lngA) * DEGREES_TO_RADIANS;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(latA * DEGREES_TO_RADIANS) * Math.cos(latB * DEGREES_TO_RADIANS) * sinLng * sinLng;

  // The term lies in 0 to 1 for any two angles, and rounding can leave it a hair outside: past
  // one for two antipodes, and under zero for one place written on both sides of a pole, where
  // the two cosines differ in sign. The root and the arcsine have no answer out there.
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
};

/**
 * cumulativeMeters returns the running arc-length in meters at each vertex of a
 * line: index 0 is 0, and each later entry adds the great-circle distance from
 * the previous vertex. The result has one entry per input vertex, so the total
 * itinerary length is its last element. A line of fewer than two vertices yields a
 * single 0 (or an empty array for an empty line). This is the one length pass
 * the fraction lookups share, so the itinerary is measured identically everywhere.
 *
 * A vertex that names no place (a hole, a position written short, or a longitude or latitude
 * that is not finite) keeps its index and stands at the distance of the last vertex that did, 0
 * before any, and the vertex after it is measured from that one, as every walk of a line reads
 * it. One such vertex never turns the distances after it into `NaN`.
 */
export const cumulativeMeters = (line: readonly Position[]): number[] => {
  const out = new Array<number>(line.length);
  walkLine(line, 0, haversineMeters, (distance, _vertex, index) => {
    out[index] = distance;
  });

  return out;
};

/**
 * routeLengthMeters is the total great-circle length of a line in meters: the
 * last cumulative-distance entry, or 0 for a line that cannot describe a length.
 */
export const routeLengthMeters = (line: readonly Position[]): number => {
  const cumulative = cumulativeMeters(line);

  return cumulative[cumulative.length - 1] ?? 0;
};
