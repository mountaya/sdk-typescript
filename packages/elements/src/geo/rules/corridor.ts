/**
 * How far a point lies from an itinerary, in meters.
 *
 * The measure behind a corridor: the band around an itinerary inside which something is
 * "on the itinerary". A Street View drop is the case it serves: a panorama may open where the
 * itinerary goes and nowhere else, so the gate is a distance and a threshold rather than a hit
 * test against a drawn shape.
 *
 * The threshold itself is not here, because it is a product decision rather than geometry.
 * A hundred meters is generous on a trail and meaningless in a city; the caller owns the
 * number and this owns the arithmetic.
 *
 * Pure planar maths over GeoJSON. Nothing here touches a renderer.
 */

import type { Geometry, LineString, Position } from "geojson";

import { DEGREES_PER_TURN, DEGREES_TO_RADIANS } from "../../units/rules/conversions.js";
import { METERS_PER_DEGREE_MEAN_SPHERE } from "./geodesy.js";
import { extractLines } from "./geometry.js";
import { namesPlace, type PlacedPosition } from "./lineWalk.js";
import { LONGITUDE_LIMIT, longitudeDelta } from "./longitude.js";

/**
 * SegmentFoot is where a point's projection lands on a segment: how far along the segment it
 * stands, and how far the point is from it.
 */
interface SegmentFoot {
  /** The distance from the point to its foot, in meters. */
  readonly distance: number;
  /** Where the foot stands along the segment, from 0 at its first end to 1 at its second. */
  readonly fraction: number;
}

/**
 * footOnSegment projects `point` onto the segment between `start` and `end`, with all three
 * already expressed in a meter plane, and answers the foot: the projection parameter clamped to
 * [0, 1], and the distance from the point to it.
 *
 * The one statement of the projection {@link distanceToSegmentMeters} measures and a traveller's
 * progress along a route stands on, so the two read one foot. A degenerate segment has its foot
 * on its one coordinate, at fraction 0.
 */
const footOnSegment = (
  point: readonly [number, number],
  start: readonly [number, number],
  end: readonly [number, number],
): SegmentFoot => {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const lengthSquared = dx * dx + dy * dy;

  if (lengthSquared === 0) {
    return { distance: Math.hypot(point[0] - start[0], point[1] - start[1]), fraction: 0 };
  }

  const t = ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / lengthSquared;
  const clamped = Math.max(0, Math.min(1, t));
  const footX = start[0] + clamped * dx;
  const footY = start[1] + clamped * dy;

  return { distance: Math.hypot(point[0] - footX, point[1] - footY), fraction: clamped };
};

/**
 * distanceToSegmentMeters returns the distance from `point` to the segment between `start`
 * and `end`, with all three already expressed in a meter plane.
 *
 * The point is projected onto the infinite line through the segment, and the projection
 * parameter is clamped to [0, 1], so a foot that lands past either end measures to that
 * end instead. Without the clamp a point beyond a segment measures to a line that continues
 * past where the itinerary stops, and reads as on-itinerary when it is nowhere near it.
 *
 * A degenerate segment, both ends coincident, has no direction to project onto and reduces
 * to the distance to that single coordinate.
 *
 * @param point The `[x, y]` point, in meters.
 * @param start The segment's first end, in meters on the same plane.
 * @param end The segment's second end, in meters on the same plane.
 * @returns The distance, in meters, or NaN where the point or an end names no place: short of a
 *   coordinate, or with one that is not finite.
 */
export const distanceToSegmentMeters = (
  point: [number, number],
  start: [number, number],
  end: [number, number],
): number =>
  namesPlace(point) && namesPlace(start) && namesPlace(end)
    ? footOnSegment(point, start, end).distance
    : Number.NaN;

/**
 * metersPerDegreeLngAt is the ground length of one degree of longitude in the local plane placed
 * around `point`: the mean sphere's degree times the cosine of the point's latitude.
 */
export const metersPerDegreeLngAt = (point: readonly [number, number]): number =>
  METERS_PER_DEGREE_MEAN_SPHERE * Math.cos(point[1] * DEGREES_TO_RADIANS);

/**
 * footAround places the segment from `from` to `to` in the local plane around `point`, as
 * {@link metersToRoute} places every segment it measures, and answers the point's foot on it.
 *
 * A longitude is read as an angle, and the segment is kept in one piece: its first end is placed
 * the short way round from the point ({@link longitudeDelta}) and its second end the short way
 * round from the first. Where the segment runs past the meridian half a turn from the point, the
 * stretch beyond it is nearer the point written a whole turn that way, and the foot there is the
 * one answered where it is the nearer.
 *
 * @param point The `[lng, lat]` point the plane is placed around, in degrees.
 * @param metersPerDegreeLng The plane's degree of longitude, {@link metersPerDegreeLngAt} of the
 * point, handed in so a walk over many segments reads the cosine once.
 * @param from The segment's first end, `[lng, lat]` in degrees.
 * @param to The segment's second end, `[lng, lat]` in degrees.
 * @returns The foot: the fraction of the segment it stands at, from `from`, and its distance from
 * the point in ground meters.
 */
export const footAround = (
  point: readonly [number, number],
  metersPerDegreeLng: number,
  from: Position,
  to: Position,
): SegmentFoot => {
  // A position written short names no place, and measures as no number.
  const [fromLng = Number.NaN, fromLat = Number.NaN] = from;
  const [toLng = Number.NaN, toLat = Number.NaN] = to;

  // Both ends the short way round from the point, then the second moved by the whole turn
  // that brings it within half a turn of the first, so the segment stays in one piece.
  const startDegrees = longitudeDelta(point[0], fromLng);
  const shortDegrees = longitudeDelta(point[0], toLng);
  const step = shortDegrees - startDegrees;
  const endDegrees =
    Math.abs(step) <= LONGITUDE_LIMIT
      ? shortDegrees
      : shortDegrees - Math.sign(step) * DEGREES_PER_TURN;

  const start: [number, number] = [
    startDegrees * metersPerDegreeLng,
    (fromLat - point[1]) * METERS_PER_DEGREE_MEAN_SPHERE,
  ];
  const end: [number, number] = [
    endDegrees * metersPerDegreeLng,
    (toLat - point[1]) * METERS_PER_DEGREE_MEAN_SPHERE,
  ];

  const foot = footOnSegment([0, 0], start, end);
  // The segment runs past the meridian half a turn from the point: the stretch beyond it is
  // nearer the point written a whole turn that way.
  if (Math.abs(endDegrees) > LONGITUDE_LIMIT) {
    const turned = footOnSegment(
      [Math.sign(endDegrees) * DEGREES_PER_TURN * metersPerDegreeLng, 0],
      start,
      end,
    );

    return turned.distance < foot.distance ? turned : foot;
  }

  return foot;
};

/**
 * metersToRoute returns the shortest distance in meters from a `[lng, lat]` point to any
 * segment of any line given, and `POSITIVE_INFINITY` when there is no segment to measure to:
 * an empty list, or lines of a single coordinate each.
 *
 * Infinity rather than null or a throw, because every caller compares the answer against a
 * corridor width: an itinerary with nothing to be near fails that comparison by arithmetic, with
 * no branch of its own to get wrong.
 *
 * Each coordinate is projected into a local equirectangular meter plane centered on the point,
 * latitude by the length of a degree on the mean sphere ({@link METERS_PER_DEGREE_MEAN_SPHERE})
 * and longitude by that times the cosine of the point's latitude, so the point sits at the origin
 * and the measure is plain 2D distance. It is the sphere a route's length is measured on, so a
 * corridor's width and a distance along the line it surrounds are the same ground meters. The
 * approximation costs a fraction of a meter at corridor scale, which is well inside the tolerance
 * of a threshold chosen in round hundreds.
 *
 * A longitude is read as an angle, and a segment is kept in one piece: its first end is placed
 * the short way round from the point ({@link longitudeDelta}) and its second end the short way
 * round from the first. So a point a map reports as 190 is on a line written at -170, a point
 * across the antimeridian from a line measures the few meters it is from it, and a segment astride
 * the meridian half a turn from the point is half a planet away, never drawn through the point.
 * Where a segment runs past that meridian, the stretch beyond it is nearer the point the other
 * way round and is measured from there, so the answer is the same whichever end is written first.
 *
 * A vertex that names no place ({@link namesPlace}) ends no segment: the segment runs from the
 * vertex before it that names a place to the next one that does, as the line is walked
 * everywhere else.
 *
 * @param point The `[lng, lat]` point measured from, in degrees. Its longitude may be written any
 * number of turns from the lines'.
 * @param lines The lines measured to.
 * @returns The distance in ground meters, or `POSITIVE_INFINITY` with no segment to measure to.
 */
export const metersToRoute = (point: [number, number], lines: readonly LineString[]): number => {
  const metersPerDegreeLng = metersPerDegreeLngAt(point);
  let nearest = Number.POSITIVE_INFINITY;

  for (const line of lines) {
    let previous: PlacedPosition | null = null;
    for (const vertex of line.coordinates) {
      if (!namesPlace(vertex)) {
        continue;
      }
      const from = previous;
      previous = vertex;
      if (from === null) {
        continue;
      }

      const { distance } = footAround(point, metersPerDegreeLng, from, vertex);

      if (distance < nearest) {
        nearest = distance;
      }
    }
  }

  return nearest;
};

/**
 * routeLines returns every line of a list of segments, as the lines a corridor is measured to.
 *
 * Each segment's geometry is a collection: a routed or freehand line, and for a directions
 * segment the via points beside it. Only the lines are an itinerary. The vias are inputs to it,
 * and a corridor built from them would bound to the handles and not to the path between them.
 * The lines are the ones {@link extractLines} answers, so a segment drawn as a
 * `MultiLineString` is bounded along each of its tracks.
 *
 * It is here and not at a call site because every entry point into a corridor has to measure
 * the same one: a drop gate, a walk constraint and a context-menu action that each flattened
 * their own would agree until one of them met a new kind of geometry.
 *
 * @param segments The segments, each with the geometry it holds or none.
 * @returns The lines in segment order, empty where no segment holds one, which every caller
 * reads as nothing to bound to.
 */
export const routeLines = (
  segments: readonly { readonly geojson?: Geometry | null | undefined }[],
): LineString[] => segments.flatMap((segment) => extractLines(segment.geojson));
