import type { Geometry, Position } from "geojson";

import {
  extractLines,
  haversineMeters,
  longitudeDelta,
  wrapLongitudePastRange,
} from "@mountaya/elements/geo";
import { DEGREES_TO_RADIANS } from "@mountaya/elements/units";

/**
 * SegmentPoint is a [longitude, latitude] coordinate located along a segment's
 * line at a given cumulative distance, returned by pointAtFraction. It is the 2D
 * lng/lat the map and the Data API speak; any third (elevation) coordinate the
 * source line carried is dropped so the result is a clean horizontal location.
 */
export type SegmentPoint = [number, number];

/**
 * segmentLengthMeters is the great-circle length of a segment's line in meters,
 * summing the haversine distance between each consecutive pair of coordinates.
 * The lines are every line the geometry holds (a directions segment's via
 * MultiPoint is ignored), each measured on its own: the jump from one line's end
 * to the next line's start is ground nobody covers and adds nothing. A segment
 * with fewer than two coordinates has no length and returns 0. It powers the
 * segment length readout and the fraction walk.
 *
 * It measures what it is handed: a line holding a coordinate that is not a finite longitude and
 * latitude, or a leg whose great-circle length is no number, answers no finite number. A caller
 * that states a length tests the answer with `Number.isFinite`.
 *
 * A geometry is walked once: its length, its legs and its ends are kept for as long as the
 * geometry object lives, and every measure of this module reads them. A geometry changed in place
 * after a measure reads as it was, so a changed line is handed as a new object, as the studio's
 * stores hand one.
 */
export const segmentLengthMeters = (geometry: Geometry | null | undefined): number => {
  const walk = segmentWalk(geometry);
  if (walk) {
    return walk.meters;
  }

  let meters = 0;
  for (const line of extractLines(geometry)) {
    meters += lengthMetersOf(line.coordinates);
  }

  return meters;
};

/**
 * isFinitePosition reports whether a position states a finite longitude and a finite latitude.
 * The third member, an elevation, is not read: no measure of a segment's line reads it.
 */
const isFinitePosition = (position: Position): boolean =>
  Number.isFinite(position[0]) && Number.isFinite(position[1]);

/**
 * hasFiniteCoordinates reports whether every coordinate of a segment's lines states a finite
 * longitude and a finite latitude. A geometry with no line holds no coordinate, and answers true.
 *
 * {@link segmentLengthMeters} measures whatever it is handed and answers a number, so a
 * coordinate that is NaN, infinite or missing a member reaches its answer. A read that answers a
 * length asks this first, and tests the length it then measures as well: two finite positions
 * measure a finite length, a latitude past a pole included, unless they lie so far apart that
 * their difference overflows a double. JSON states neither NaN nor an infinite number, and it
 * can state a coordinate with a missing member, so a segment the Data API answers always passes
 * and one a host builds or relays can fail.
 *
 * {@link pointAtFraction} and {@link projectOnSegment} answer null for such a line themselves.
 */
export const hasFiniteCoordinates = (geometry: Geometry | null | undefined): boolean =>
  extractLines(geometry).every((line) => line.coordinates.every(isFinitePosition));

/** SegmentLeg is one leg of a segment's walk: two consecutive coordinates of one line. */
interface SegmentLeg {
  readonly from: Position;
  /** The leg's great-circle length, in meters. */
  readonly meters: number;
  readonly to: Position;
}

/**
 * SegmentWalk is a segment's lines as the path {@link pointAtFraction} and
 * {@link projectOnSegment} walk: its ends, its legs in order, and their summed length.
 */
interface SegmentWalk {
  /** The first coordinate of the first line. */
  readonly first: Position;
  /** The last coordinate of the last line. */
  readonly last: Position;
  readonly legs: readonly SegmentLeg[];
  /**
   * The summed length of the legs, in meters, which is what {@link segmentLengthMeters} answers.
   */
  readonly meters: number;
}

/**
 * walkSegment lays a segment's lines out as legs, or answers null for a geometry with no coordinate
 * to stand on.
 *
 * A leg joins two consecutive coordinates of one line. The jump from one line's end to the next
 * line's start is no leg, so a fraction never lands in it and a point is never projected onto it.
 *
 * A line that cannot be measured is no walk either: one holding a coordinate that is not a finite
 * longitude and latitude ({@link isFinitePosition}), or whose summed length is no finite number. A
 * walk over such a length would compare every leg against NaN and answer the line's last coordinate
 * whatever was asked.
 *
 * {@link segmentWalk} is the read every measure goes through, which keeps each walk.
 */
const walkSegment = (geometry: Geometry | null | undefined): SegmentWalk | null => {
  const legs: SegmentLeg[] = [];
  let first: Position | undefined;
  let last: Position | undefined;
  let meters = 0;

  for (const line of extractLines(geometry)) {
    let previous: Position | undefined;
    for (const current of line.coordinates) {
      if (!isFinitePosition(current)) {
        return null;
      }

      first ??= current;
      last = current;
      if (previous) {
        const leg = haversineMeters(previous, current);
        legs.push({ from: previous, meters: leg, to: current });
        meters += leg;
      }

      previous = current;
    }
  }

  return first && last && Number.isFinite(meters) ? { first, last, legs, meters } : null;
};

/**
 * walks keeps the walk of each geometry a measure has read, by the geometry object.
 *
 * A split pick's preview judges the pointer against one segment on every frame, and a walk is a
 * leg object and a great-circle measure per coordinate. A store replaces a geometry and never
 * mutates one, so the object is the line, and a walk is dropped with the geometry it was made
 * of.
 */
const walks = new WeakMap<Geometry, SegmentWalk | null>();

/**
 * segmentWalk answers the walk of a geometry, as {@link walkSegment} lays it out, from
 * {@link walks} where the geometry has been walked before.
 */
const segmentWalk = (geometry: Geometry | null | undefined): SegmentWalk | null => {
  if (!geometry) {
    return null;
  }

  const kept = walks.get(geometry);
  if (kept !== undefined) {
    return kept;
  }

  const walk = walkSegment(geometry);
  walks.set(geometry, walk);

  return walk;
};

/**
 * pointAtFraction returns the [lng, lat] located at the given fraction (0–1) of a segment's length,
 * measured along the line by cumulative great-circle distance. Fraction 0 is the first coordinate,
 * 1 the last, and an interior fraction is linearly interpolated between the two coordinates whose
 * cumulative distances bracket the target, so "the first third" (⅓) and "the second third" (⅔) land
 * at the true along-path location, not a straight-line midpoint. The fraction is clamped to [0, 1]
 * so an out-of-range value resolves to an endpoint rather than extrapolating off the line. A line
 * with no length (a single coordinate, or one point repeated) answers that point for every
 * fraction. Returns null when the segment has no line (no LineString, or a coordinate that is not
 * a finite position) or the fraction is NaN. The third (elevation) coordinate is dropped: the
 * result is a 2D location the map and Data API consume.
 *
 * A segment drawn as several lines is walked line by line, and the jump from one line's end to the
 * next line's start is no part of the walk: the length is {@link segmentLengthMeters}'s, and a
 * fraction never lands between two lines.
 *
 * It reads the walk {@link segmentLengthMeters} keeps, so a geometry changed in place after a
 * measure is handed as a new object.
 *
 * Null as well for a line that cannot be measured: one holding a coordinate that is not a finite
 * longitude and latitude, or a leg whose great-circle length is no finite number. A segment the
 * Data API answers never holds such a line, and a host that builds or relays its own itinerary can.
 * It has no location to answer at any fraction.
 *
 * Null too for a fraction that is NaN, on any line: it is on neither side of the range, so neither
 * end is its answer. An infinite fraction is out of range and clamps to an end.
 *
 * A leg that crosses the antimeridian is walked across it, the short way: from 179.9 to -179.9 the
 * half is the antimeridian itself, and never Greenwich. The longitude answered is always within
 * [-180, 180].
 */
export const pointAtFraction = (
  geometry: Geometry | null | undefined,
  fraction: number,
): SegmentPoint | null => {
  const walk = segmentWalk(geometry);
  if (!walk || Number.isNaN(fraction)) {
    return null;
  }

  // A zero-length line (a single repeated point) has no interior to interpolate;
  // every fraction resolves to its one location.
  if (walk.meters === 0) {
    return toLngLat(walk.first);
  }

  const clamped = Math.min(1, Math.max(0, fraction));
  const target = clamped * walk.meters;

  // Walk the legs, accumulating distance, until the target falls inside a leg;
  // then interpolate between that leg's endpoints by the leftover distance.
  let walked = 0;
  for (const leg of walk.legs) {
    if (leg.meters === 0) {
      continue;
    }

    if (walked + leg.meters >= target) {
      const ratio = (target - walked) / leg.meters;

      return interpolate(leg.from, leg.to, ratio);
    }

    walked += leg.meters;
  }

  // Floating-point accumulation can leave the target a hair past the last leg;
  // the final coordinate is the exact fraction-1 location.
  return toLngLat(walk.last);
};

/**
 * SegmentProjection is where a loose [lng, lat] lands on a segment's line: the nearest location ON
 * the line, how far along the line that location sits as a fraction (0–1) of the total length, and
 * how far the original point was from it in meters. The distance is what lets a caller decide the
 * point was never aimed at the line at all: the fraction alone cannot say so, because every point
 * in the world projects onto some part of every line.
 */
export interface SegmentProjection {
  distanceMeters: number;
  fraction: number;
  point: SegmentPoint;
}

/**
 * projectOnSegment is the inverse of {@link pointAtFraction}: it snaps a [lng, lat] to the nearest
 * location on a segment's line and reports that location, how far along the line it sits, and how
 * far the original point was from it. The point does NOT have to lie on the line, which is exactly
 * what a map click needs: the user aims at the itinerary, the pointer lands a few pixels off it,
 * and the split still happens on the line.
 *
 * Nearness is searched in a locally-equirectangular frame (longitudes scaled by cos(latitude)), so
 * a leg is not judged closer merely because longitude degrees are narrower at that latitude. Over
 * an editor-resolution leg that frame and the geodesic agree, and the cumulative walk itself uses
 * the same great-circle distance the length and fraction readers do, so the fraction it returns and
 * the point {@link pointAtFraction} resolves it back to are consistent. Only the WINNING
 * projection's distance is re-measured great-circle: the search compares squared planar distances
 * (cheaper, and the ordering is the same), while the one number a caller thresholds on is a true
 * meter reading.
 *
 * Returns null when the segment has no line to project onto (no LineString, a single coordinate, or
 * a zero-length line, none of which can express a fraction).
 *
 * A segment drawn as several lines is searched leg by leg within each line. The jump between two
 * lines is no leg, so a point beside it projects onto the nearer line's end.
 *
 * It reads the walk {@link segmentLengthMeters} keeps, so a geometry changed in place after a
 * measure is handed as a new object.
 *
 * Null as well for a line that cannot be measured, as {@link pointAtFraction} answers one: a
 * coordinate that is not a finite longitude and latitude, or a leg whose length is no finite
 * number.
 *
 * Every longitude span is measured the short way, so a leg that crosses the antimeridian is
 * searched where it lies, and a point on the far side of the antimeridian from a leg is as near it
 * as it is on the ground.
 */
export const projectOnSegment = (
  geometry: Geometry | null | undefined,
  point: SegmentPoint,
): SegmentProjection | null => {
  const walk = segmentWalk(geometry);
  // A line with no length has no interior to locate a fraction in; every point
  // would project onto the same location, so there is no meaningful answer.
  if (!walk || walk.meters === 0) {
    return null;
  }

  const total = walk.meters;
  let bestDistanceSq = Number.POSITIVE_INFINITY;
  let bestPoint: SegmentPoint | null = null;
  let bestWalked = 0;
  let walked = 0;

  for (const leg of walk.legs) {
    if (leg.meters === 0) {
      continue;
    }

    const ratio = projectionRatio(leg.from, leg.to, point);
    const projected = interpolate(leg.from, leg.to, ratio);
    const distanceSq = planarDistanceSq(projected, point);
    if (distanceSq < bestDistanceSq) {
      bestDistanceSq = distanceSq;
      bestPoint = projected;
      bestWalked = walked + leg.meters * ratio;
    }

    walked += leg.meters;
  }

  // Every leg was degenerate (repeated coordinates) even though the total length is non-zero:
  // unreachable in practice, but the walk must stay total.
  if (!bestPoint) {
    return null;
  }

  return {
    distanceMeters: haversineMeters(bestPoint, point),
    fraction: Math.min(1, Math.max(0, bestWalked / total)),
    point: bestPoint,
  };
};

/**
 * SPLIT_PICK_TOLERANCE_PX is how far, in screen pixels, a click may land from a segment's rendered
 * line and still be read as aimed at it. Beyond it the click is refused rather than projected: an
 * unbounded projection turns a click on the far side of the map into a split at one end of the
 * segment, which is never what the gesture meant. It is deliberately generous (aiming exactly at a
 * two-pixel line is a poor gesture, and the projection is what makes precision unnecessary) and
 * matches the snap engine's own reach so the two affordances feel alike.
 */
export const SPLIT_PICK_TOLERANCE_PX = 40;

/**
 * SPLIT_MIN_END_DISTANCE_METERS is how much segment a split must leave on each side of the cut.
 * Below it the shorter half is not a segment anybody meant to create, so the API refuses the split
 * outright.
 *
 * It is stated here, on the client, because the refusal is worth making BEFORE the confirmation
 * rather than after the write: a cut three meters from a segment's start reads as a normal pick,
 * spends the user's confirmation, and only then comes back rejected. It is the twin of the API's
 * own floor and moves with it.
 */
export const SPLIT_MIN_END_DISTANCE_METERS = 10;

/**
 * lengthMetersOf is the great-circle length of a line in meters: the sum of the haversine measure
 * of each leg, the measure a walk takes of its legs. Fewer than two coordinates have no length.
 * It measures a line no walk can be laid over, whose answer is then no finite number.
 */
const lengthMetersOf = (coordinates: readonly Position[]): number => {
  let meters = 0;
  for (let index = 1; index < coordinates.length; index += 1) {
    const previous = coordinates[index - 1];
    const current = coordinates[index];
    if (previous && current) {
      meters += haversineMeters(previous, current);
    }
  }

  return meters;
};

/**
 * interpolate returns the [lng, lat] a given ratio (0–1) of the way from a to b,
 * linearly on the lng/lat plane. Over an editor-resolution leg the planar and
 * geodesic interpolations agree, and the bracketing leg is already chosen by
 * geodesic distance, so the placement is accurate. The elevation coordinate is
 * dropped.
 *
 * The longitude runs the short way from a to b (`longitudeDelta`), so a leg across the
 * antimeridian is walked across it and never round the planet, and a longitude that lands past
 * the range is written inside it (`wrapLongitudePastRange`). A leg that stays on one side is
 * interpolated as plain arithmetic does, digit for digit.
 */
const interpolate = (a: Position, b: Position, ratio: number): SegmentPoint => {
  const [aLng = 0, aLat = 0] = a;
  const [bLng = 0, bLat = 0] = b;

  return [
    wrapLongitudePastRange(aLng + longitudeDelta(aLng, bLng) * ratio),
    aLat + (bLat - aLat) * ratio,
  ];
};

/** toLngLat narrows a Position to the 2D [lng, lat] pair, dropping any elevation. */
const toLngLat = (position: Position): SegmentPoint => {
  const [lng = 0, lat = 0] = position;

  return [lng, lat];
};

/**
 * lngScaleAt is the factor that makes a longitude degree comparable to a latitude degree at a given
 * latitude: cos(lat), the equirectangular correction. Without it a leg near the poles would look
 * artificially close in raw degrees and win a nearest-leg comparison it should lose. Floored so a
 * point at a pole still produces a finite, ordered comparison rather than collapsing every
 * longitude difference to zero.
 */
const lngScaleAt = (latitude: number): number =>
  Math.max(Math.cos(latitude * DEGREES_TO_RADIANS), 1e-6);

/**
 * projectionRatio returns where along the leg a→b the given point projects,
 * as a ratio clamped to [0, 1] so the projection never leaves the leg. It is the
 * scalar projection in the locally-equirectangular frame, which is what makes the
 * nearest-leg search metric rather than degree-shaped.
 *
 * Both longitude spans are measured the short way from a (`longitudeDelta`): the frame is laid
 * out around the leg's start, so a leg across the antimeridian, and a point on its far side, sit
 * where they are on the ground.
 */
const projectionRatio = (a: Position, b: Position, point: SegmentPoint): number => {
  const [aLng = 0, aLat = 0] = a;
  const [bLng = 0, bLat = 0] = b;
  const scale = lngScaleAt(aLat);

  const legLng = longitudeDelta(aLng, bLng) * scale;
  const legLat = bLat - aLat;
  const lengthSq = legLng * legLng + legLat * legLat;
  if (lengthSq === 0) {
    return 0;
  }

  const pointLng = longitudeDelta(aLng, point[0]) * scale;
  const pointLat = point[1] - aLat;

  return Math.min(1, Math.max(0, (pointLng * legLng + pointLat * legLat) / lengthSq));
};

/**
 * planarDistanceSq is the squared distance between two [lng, lat] pairs in the
 * locally-equirectangular frame. Squared because the nearest-leg search only ever
 * compares distances, and the square root would change nothing but the cost.
 *
 * The longitude span is the short way between the two (`longitudeDelta`), so two points either
 * side of the antimeridian are as near as they are on the ground.
 */
const planarDistanceSq = (a: SegmentPoint, b: SegmentPoint): number => {
  const scale = lngScaleAt(a[1]);
  const lng = longitudeDelta(b[0], a[0]) * scale;
  const lat = a[1] - b[1];

  return lng * lng + lat * lat;
};
