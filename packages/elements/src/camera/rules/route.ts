import type { LngLat } from "../../geo/rules/types.js";

export { cumulativeMeters, routeLengthMeters } from "../../geo/rules/geodesy.js";
export type { LngLat } from "../../geo/rules/types.js";

import type { ItineraryWithDetails } from "../../data/rules/itinerary.js";
import { segmentsForSelection } from "../../data/rules/selectors.js";
// The length of a line is declared beside the sphere it is measured on, and published here as
// well, beside the fraction lookups that read it.
import { cumulativeMeters } from "../../geo/rules/geodesy.js";
// The rules module rather than the `./geo` barrel: a barrel import inside one package reaches
// every module it names, and the bundler chunks by which entries reach what.
import { extractLines } from "../../geo/rules/geometry.js";
import { namesPlace } from "../../geo/rules/lineWalk.js";
import { LONGITUDE_LIMIT, longitudeDelta } from "../../geo/rules/longitude.js";
import {
  convertSlope,
  DEGREES_PER_TURN,
  DEGREES_TO_RADIANS,
  RADIANS_TO_DEGREES,
} from "../../units/rules/conversions.js";
import type { RouteGeometry } from "./plan.js";

/**
 * RouteCursor is a sampled position along an itinerary: the interpolated [lng, lat]
 * `point`, the `bearingDeg` of the itinerary's tangent there (the heading the path
 * is travelling, 0..360), and the `index` of the line vertex at or before the
 * point (so a caller can read a per-vertex channel such as elevation without a
 * second search). Produced by cursorAtFraction.
 */
export interface RouteCursor {
  bearingDeg: number;
  index: number;
  point: LngLat;
}

/**
 * continuousLine copies a route's line with its longitudes running on from one vertex to the
 * next: each vertex is written the short way round from the one before it, so a route that
 * crosses the antimeridian continues past 180 (or below -180) where it is written 179.9 then
 * -179.9, or cut in two at the line as the GeoJSON specification asks.
 *
 * Every rule that subtracts, averages or bounds the longitudes of a route reads it through this
 * copy: a centre low-passed across the crossing, the extent a fit zoom frames and the radius an
 * overview opens on are then plain arithmetic over one continuous series. A renderer reads a
 * longitude a turn away as the same place, so a pose or a marker answered past 180 is drawn
 * where the route is.
 *
 * A route that never crosses the line is copied digit for digit, since a vertex is rewritten
 * only by the whole turns it is moved. A vertex whose longitude is no finite number is kept as
 * written, and the vertex after it continues from the last one that was.
 *
 * @param line The route's vertices, `[lng, lat]` in degrees, as they are written.
 * @returns A copy with one vertex per input vertex, the first as written.
 */
export const continuousLine = (line: readonly (readonly [number, number])[]): LngLat[] => {
  const out: LngLat[] = [];
  let turns = 0;
  let previous: number | undefined;

  for (const [lng, lat] of line) {
    if (!Number.isFinite(lng)) {
      out.push([lng, lat]);

      continue;
    }

    if (previous !== undefined) {
      const step = lng - previous;
      // A step longer than half a turn is the short way round written the long way: the vertex
      // is moved by the whole turns that undo it.
      if (Math.abs(step) > LONGITUDE_LIMIT) {
        turns -= Math.round(step / DEGREES_PER_TURN);
      }
    }

    previous = lng;
    out.push([turns === 0 ? lng : lng + turns * DEGREES_PER_TURN, lat]);
  }

  return out;
};

/**
 * findVertexIndex returns the index i such that
 * cumulative[i] <= targetMeters < cumulative[i + 1], the vertex at or before the
 * target. Returns 0 below the first vertex and the last index at or above the
 * end. O(log n) binary search over the ascending cumulative array, so a dense
 * itinerary costs a logarithmic lookup per sampled frame rather than a linear scan.
 */
export const findVertexIndex = (cumulative: readonly number[], targetMeters: number): number => {
  const length = cumulative.length;
  if (length === 0) {
    return 0;
  }

  const first = cumulative[0];
  const last = cumulative[length - 1];
  // Compare against `=== undefined`, not falsy: a legitimate cumulative entry is
  // 0 (the first vertex), and `!0` would pin every lookup to index 0.
  if (first === undefined || last === undefined) {
    return 0;
  }

  if (targetMeters <= first) {
    return 0;
  }

  if (targetMeters >= last) {
    return length - 1;
  }

  let lo = 0;
  let hi = length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    const value = cumulative[mid];
    if (value === undefined) {
      break;
    }

    if (value <= targetMeters) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return lo;
};

/**
 * placedFrom answers the first vertex from `index` that names a place, walking the line by
 * `step`, as a copy: the vertex at `index` itself where it names one, which is every vertex of a
 * line written whole. A line with none answers `[NaN, NaN]`.
 */
const placedFrom = (line: readonly LngLat[], index: number, step: 1 | -1): LngLat => {
  for (let at = index; at >= 0 && at < line.length; at += step) {
    const vertex = line[at];
    if (namesPlace(vertex)) {
      return [vertex[0], vertex[1]];
    }
  }

  return [Number.NaN, Number.NaN];
};

/**
 * pointAtMeters returns the [lng, lat] located at the given arc-length along the
 * line, linearly interpolating between the two vertices whose cumulative
 * distances bracket the target. The target is clamped to the line, so a value
 * below 0 resolves to the first vertex and one past the end to the last. An
 * empty line yields [0, 0]. The optional precomputed `cumulative` avoids
 * re-measuring the line when the caller already holds it (the per-frame path).
 *
 * A vertex that names no place is passed over, as {@link cumulativeMeters} bridges it, so the
 * first vertex is the first that names one. A line none of whose vertices names a place, and a
 * distance that is no number, have no position along the line: the answer is `[NaN, NaN]`.
 *
 * A leg is interpolated the short way round ({@link longitudeDelta}), as its length is
 * measured: on a leg written 179.9 then -179.9 the point halfway is on the antimeridian, never
 * on the prime meridian the two numbers average to. The longitude continues from the leg's
 * first vertex, so it runs past 180 where the leg crosses eastward and below -180 where it
 * crosses westward, which a renderer reads as the same place.
 *
 * @param line The route's vertices, `[lng, lat]` in degrees.
 * @param targetMeters How far along the line, in meters; held to the line's length.
 * @param cumulative The line's {@link cumulativeMeters}. Defaults to measuring the line again.
 */
export const pointAtMeters = (
  line: readonly LngLat[],
  targetMeters: number,
  cumulative: readonly number[] = cumulativeMeters(line),
): LngLat => {
  if (line.length === 0) {
    return [0, 0];
  }

  if (Number.isNaN(targetMeters)) {
    return [Number.NaN, Number.NaN];
  }

  const total = cumulative[cumulative.length - 1] ?? 0;
  if (targetMeters <= 0 || total === 0) {
    return placedFrom(line, 0, 1);
  }

  if (targetMeters >= total) {
    return placedFrom(line, line.length - 1, -1);
  }

  // The bracket's far vertex added length, so it names a place; its near one is the last vertex
  // at or before it that does, at the distance every vertex between them stands at.
  const lo = findVertexIndex(cumulative, targetMeters);
  const a = placedFrom(line, lo, -1);
  const b = line[lo + 1];
  const aMeters = cumulative[lo];
  const bMeters = cumulative[lo + 1];
  if (!namesPlace(a) || !namesPlace(b) || aMeters === undefined || bMeters === undefined) {
    return placedFrom(line, 0, 1);
  }

  const span = bMeters - aMeters;
  const ratio = span === 0 ? 0 : (targetMeters - aMeters) / span;

  return [a[0] + longitudeDelta(a[0], b[0]) * ratio, a[1] + (b[1] - a[1]) * ratio];
};

/**
 * bearingDegBetween returns the initial great-circle bearing in degrees (0..360)
 * from a to b: the heading to travel to go from the first point to the second.
 * Two identical points have no defined heading and return 0.
 */
export const bearingDegBetween = (a: LngLat, b: LngLat): number => {
  if (a[0] === b[0] && a[1] === b[1]) {
    return 0;
  }

  const lat1 = a[1] * DEGREES_TO_RADIANS;
  const lat2 = b[1] * DEGREES_TO_RADIANS;
  const dLng = (b[0] - a[0]) * DEGREES_TO_RADIANS;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);

  return (Math.atan2(y, x) * RADIANS_TO_DEGREES + DEGREES_PER_TURN) % DEGREES_PER_TURN;
};

/**
 * tangentBearingAtMeters returns the itinerary's heading in degrees (0..360) at the
 * given arc-length, sampled by looking `lookaheadMeters` further along the line
 * and taking the bearing from the cursor to that ahead-point. A larger lookahead
 * yields a steadier heading through dense vertices (the camera anticipates turns
 * rather than twitching); the ahead-point is clamped to the itinerary end. Falls
 * back to the heading of the bracketing leg when the lookahead collapses to the
 * same point (at the very end of the itinerary, or with a lookahead of zero): the
 * leg that starts at the vertex at or before the cursor, or the nearest leg before
 * it that has a length, so a route that writes its last vertex twice keeps the
 * heading it arrived with. Where no leg up to the cursor has a length (a route that
 * writes its first vertex twice), the first leg after the cursor that has one is
 * read: the heading the route leaves on. A line with no leg that has a length answers 0. The
 * optional precomputed `cumulative` is reused on the per-frame path.
 *
 * @param line The route's vertices, `[lng, lat]` in degrees.
 * @param targetMeters Where along the line the heading is read, in meters.
 * @param lookaheadMeters How far ahead of that point the heading aims, in meters.
 * @param cumulative The line's {@link cumulativeMeters}. Defaults to measuring the line again.
 */
export const tangentBearingAtMeters = (
  line: readonly LngLat[],
  targetMeters: number,
  lookaheadMeters: number,
  cumulative: readonly number[] = cumulativeMeters(line),
): number => {
  const total = cumulative[cumulative.length - 1] ?? 0;
  const here = pointAtMeters(line, targetMeters, cumulative);
  const aheadMeters = Math.min(targetMeters + Math.max(0, lookaheadMeters), total);
  const ahead = pointAtMeters(line, aheadMeters, cumulative);
  if (here[0] !== ahead[0] || here[1] !== ahead[1]) {
    return bearingDegBetween(here, ahead);
  }

  // The lookahead has nowhere to go: fall back to the heading of the leg the cursor is on, so
  // the camera keeps its travelling orientation rather than snapping to 0. That leg starts at
  // the vertex at or before the cursor. At the end of the line, and where vertices are written
  // twice, it has no length, and the nearest leg before it that has one is read instead.
  const index = findVertexIndex(cumulative, targetMeters);
  for (let start = Math.min(index, line.length - 2); start >= 0; start -= 1) {
    const heading = legBearingDeg(line, start);
    if (heading !== null) {
      return heading;
    }
  }

  // No leg up to the cursor has a length: the route starts on repeated vertices, and the first
  // leg after them is the one it leaves on.
  for (let start = index + 1; start < line.length - 1; start += 1) {
    const heading = legBearingDeg(line, start);
    if (heading !== null) {
      return heading;
    }
  }

  return 0;
};

/**
 * routeHeadingDeg is a route's overall heading in degrees (0..360): from its first vertex toward
 * its last. It is the heading a `locked` first shot holds, and the one an overview's map frames
 * face.
 *
 * A route that ends where it starts has no first-to-last heading, and answers the heading of
 * its first leg that has a length, the one it sets out on. A line with no such leg answers 0.
 */
export const routeHeadingDeg = (
  line: readonly LngLat[],
  cumulative: readonly number[] = cumulativeMeters(line),
): number => tangentBearingAtMeters(line, 0, cumulative[cumulative.length - 1] ?? 0, cumulative);

/**
 * legBearingDeg is the heading of the leg that starts at a vertex, or null where the leg has no
 * length (both ends written at one place) or the line holds no such leg.
 */
const legBearingDeg = (line: readonly LngLat[], start: number): number | null => {
  const from = line[start];
  const to = line[start + 1];
  if (!from || !to || (from[0] === to[0] && from[1] === to[1])) {
    return null;
  }

  return bearingDegBetween(from, to);
};

/**
 * cursorAtFraction samples an itinerary at a progress fraction (0..1 of total
 * length): it returns the interpolated point, the tangent bearing there (using
 * `lookaheadMeters` for a steady heading), and the index of the vertex at or
 * before the point. The fraction is clamped to [0, 1] so an out-of-range value
 * resolves to an endpoint. This is the single seam the resolver and the
 * generators sample the itinerary through, so progress maps to a position the same
 * way for every consumer.
 *
 * @param line The route's vertices, `[lng, lat]` in degrees.
 * @param fraction The progress along the line, 0 at its start and 1 at its end.
 * @param lookaheadMeters How far ahead of the point the tangent bearing aims, in meters.
 * @param cumulative The line's {@link cumulativeMeters}. Defaults to measuring the line again.
 */
export const cursorAtFraction = (
  line: readonly LngLat[],
  fraction: number,
  lookaheadMeters: number,
  cumulative: readonly number[] = cumulativeMeters(line),
): RouteCursor => {
  const total = cumulative[cumulative.length - 1] ?? 0;
  const clamped = Math.min(1, Math.max(0, fraction));
  const targetMeters = clamped * total;

  return {
    bearingDeg: tangentBearingAtMeters(line, targetMeters, lookaheadMeters, cumulative),
    index: findVertexIndex(cumulative, targetMeters),
    point: pointAtMeters(line, targetMeters, cumulative),
  };
};

/**
 * itineraryToRouteGeometry flattens an itinerary, or one of its segments, into the single
 * {@link RouteGeometry} a camera plan resolves against.
 *
 * Every line a segment holds is laid end to end, in the order the segments and their lines are
 * written: the lines {@link extractLines} answers, a `MultiLineString`'s tracks included, so the
 * flight follows the vertices the profile's points and bands stand on. A directions segment's
 * via `MultiPoint` is no line and is left out. The vertex each line after the first starts on is
 * named in `jumps`, since the camera flies the leg that reaches it and the itinerary's distance
 * axis charges nothing for it. A route read off one line states none.
 *
 * `elevations` is stated only when every vertex kept carries a finite one. A route mixing 2D
 * and 3D vertices, or holding an elevation that is no finite number, is flown as a 2D one: a
 * partial list would not line up with `line`, and {@link elevationAtFraction} reads the two by
 * one index.
 *
 * A vertex that names no place ({@link namesPlace}) is left out, with its elevation: kept, it
 * would turn the route's length into `NaN`, and every pose resolved over it.
 *
 * @param itinerary The itinerary, or null where none is loaded.
 * @param segmentId The one segment to fly, or null for the whole itinerary.
 * @returns The route, or null where fewer than two vertices name a place: no itinerary, an
 * unknown segment, or segments holding no line. A flight needs a direction.
 */
export const itineraryToRouteGeometry = (
  itinerary: ItineraryWithDetails | null,
  segmentId: string | null = null,
): RouteGeometry | null => {
  const segments = segmentsForSelection(itinerary, segmentId);
  const line: LngLat[] = [];
  const elevations: number[] = [];
  const jumps: number[] = [];
  let everyVertexHasElevation = true;

  for (const segment of segments) {
    for (const { coordinates } of extractLines(segment.geojson)) {
      let opensLine = true;
      for (const coordinate of coordinates) {
        if (!namesPlace(coordinate)) {
          continue;
        }

        // The first vertex a line contributes is where the flight lands from the line before.
        if (opensLine && line.length > 0) {
          jumps.push(line.length);
        }

        opensLine = false;
        const [lng = 0, lat = 0, elevation] = coordinate;
        line.push([lng, lat]);
        if (elevation === undefined || !Number.isFinite(elevation)) {
          everyVertexHasElevation = false;
        } else {
          elevations.push(elevation);
        }
      }
    }
  }

  if (line.length < 2) {
    return null;
  }

  return {
    // One elevation for every vertex or none: a partial list would not line up with the line.
    ...(everyVertexHasElevation && elevations.length === line.length ? { elevations } : {}),
    ...(jumps.length > 0 ? { jumps } : {}),
    line,
  };
};

/**
 * routeGroundMeters answers, for each vertex of a route's line, the distance covered on the
 * ground to reach it, in meters: the route's own arc length with the jumps before it left out.
 *
 * It is the itinerary's distance axis read at the route's vertices. A flight charges every leg
 * of its line, the leg that joins two lines included, since the camera travels it. The profile
 * a frame is read against charges nothing for that leg, so the vertex a jump lands on stands at
 * the distance of the vertex it left. A route that states no jump answers its
 * {@link cumulativeMeters}.
 *
 * @param route The route, with the jumps it states.
 * @param cumulative The line's own {@link cumulativeMeters}, where the caller already holds it.
 * @returns One distance per vertex of the line, ascending and never past `cumulative`.
 */
export const routeGroundMeters = (
  route: RouteGeometry,
  cumulative: readonly number[] = cumulativeMeters(route.line),
): number[] => {
  const jumps = new Set(route.jumps);
  const ground = new Array<number>(cumulative.length);
  let jumped = 0;

  for (let index = 0; index < cumulative.length; index += 1) {
    const here = cumulative[index] ?? 0;
    // A set holds only the entries the line has a leg for: an index below 1 or past the line is
    // never asked for, and a fraction or `NaN` equals no index.
    if (index > 0 && jumps.has(index)) {
      jumped += here - (cumulative[index - 1] ?? here);
    }

    ground[index] = here - jumped;
  }

  return ground;
};

/**
 * groundMetersAt reads the distance covered on the ground where a flight has travelled
 * `flightMeters` of its line: {@link routeGroundMeters}, interpolated along the leg the flight
 * is on.
 *
 * Over a jump the two ends of the leg stand at one distance, so the answer holds there until the
 * flight is over the next line. The flight's distance is held to the line, so one below zero
 * answers the first vertex and one past the end the last.
 *
 * @param cumulative The line's {@link cumulativeMeters}.
 * @param ground The same route's {@link routeGroundMeters}.
 * @param flightMeters How far along its line the flight is, in meters.
 * @returns The distance in meters, 0 for a route with no vertex.
 */
export const groundMetersAt = (
  cumulative: readonly number[],
  ground: readonly number[],
  flightMeters: number,
): number => {
  const lo = findVertexIndex(cumulative, flightMeters);
  const from = ground[lo];
  if (from === undefined) {
    return 0;
  }

  const to = ground[lo + 1];
  const fromMeters = cumulative[lo];
  const toMeters = cumulative[lo + 1];
  if (to === undefined || fromMeters === undefined || toMeters === undefined) {
    return from;
  }

  const span = toMeters - fromMeters;
  if (span <= 0) {
    return from;
  }

  const ratio = Math.min(1, Math.max(0, (flightMeters - fromMeters) / span));

  return from + (to - from) * ratio;
};

/**
 * elevationAtFraction returns the itinerary's embedded surface elevation in meters at
 * a progress fraction (0..1), interpolating linearly between the two vertices
 * whose arc-length brackets the target. Returns null when the itinerary carries no
 * elevations or the count does not match the line (so a caller falls back to a
 * distance heuristic rather than trusting a mismatched array). The fraction is
 * clamped to [0, 1]. The optional precomputed `cumulative`, the route's own
 * {@link cumulativeMeters}, keeps a caller that reads many fractions of one route
 * (one per frame of a flight) from measuring the whole line again for each.
 *
 * @param itinerary The route, with the elevations it states.
 * @param fraction The progress along the route, 0 at its start and 1 at its end.
 * @param cumulative The route's {@link cumulativeMeters}. Defaults to measuring the line again.
 */
export const elevationAtFraction = (
  itinerary: RouteGeometry,
  fraction: number,
  cumulative: readonly number[] = cumulativeMeters(itinerary.line),
): number | null => {
  const elevations = itinerary.elevations;
  const line = itinerary.line;
  if (!elevations || elevations.length !== line.length || elevations.length === 0) {
    return null;
  }

  const total = cumulative[cumulative.length - 1] ?? 0;
  const clamped = Math.min(1, Math.max(0, fraction));
  const targetMeters = clamped * total;
  const lo = findVertexIndex(cumulative, targetMeters);
  const aElev = elevations[lo];
  const bElev = elevations[lo + 1];
  const aMeters = cumulative[lo];
  const bMeters = cumulative[lo + 1];
  if (aElev === undefined) {
    return null;
  }

  if (bElev === undefined || aMeters === undefined || bMeters === undefined) {
    return aElev;
  }

  const span = bMeters - aMeters;
  if (span <= 0) {
    return aElev;
  }

  const ratio = Math.min(1, Math.max(0, (targetMeters - aMeters) / span));

  return aElev + (bElev - aElev) * ratio;
};

/**
 * slopeDegAtFraction returns the itinerary's local slope in degrees at a progress
 * fraction (positive climbing, negative descending), measured as the rise over
 * the run across a `lookaheadMeters` window starting at the fraction. Returns 0
 * when the itinerary has no usable elevations (a flat default the smart preset then
 * frames level), which includes a window whose elevations are no finite numbers.
 * The slope drives the smart mode's per-keyframe pitch.
 *
 * The window never runs past the route's end. Within one window of the finish it slides back
 * to end there, so the slope is the grade of the last `lookaheadMeters` of the route, and on a
 * route shorter than the window it is the grade of the whole route. The run the rise is divided
 * by is the window's real length, so a route that ends on a climb reads that climb at its last
 * point. A window that is zero, negative or no finite number is floored at a meter. The floor
 * is the window's and not the route's: a route shorter than a meter is read over its own
 * length, so two elevations a few centimeters apart read as steep a grade as they make.
 *
 * @param itinerary The route, with the elevations it states.
 * @param fraction The progress along the route the window starts at, 0 to 1.
 * @param lookaheadMeters The length of the window the grade is measured over, in meters.
 */
export const slopeDegAtFraction = (
  itinerary: RouteGeometry,
  fraction: number,
  lookaheadMeters: number,
): number => {
  // Measured once for the three lookups below.
  const cumulative = cumulativeMeters(itinerary.line);
  if (elevationAtFraction(itinerary, fraction, cumulative) === null) {
    return 0;
  }

  const total = cumulative[cumulative.length - 1] ?? 0;
  if (!(total > 0)) {
    return 0;
  }

  const window = Number.isFinite(lookaheadMeters) ? Math.max(1, lookaheadMeters) : 1;
  const run = Math.min(window, total);
  // Slid back where the route has less than a window left, so the window ends at the finish.
  const startMeters = Math.min(Math.min(1, Math.max(0, fraction)) * total, total - run);
  const here = elevationAtFraction(itinerary, startMeters / total, cumulative);
  const ahead = elevationAtFraction(itinerary, (startMeters + run) / total, cumulative);
  if (here === null || ahead === null) {
    return 0;
  }

  // The run is the window's real length, always positive, so the rise over it is the tangent
  // `Math.atan2(rise, run)` would read. An elevation that is no finite number is no usable
  // elevation, and reads as the flat default.
  const slopeDeg = convertSlope((ahead - here) / run, "ratio", "degrees");

  return Number.isFinite(slopeDeg) ? slopeDeg : 0;
};
