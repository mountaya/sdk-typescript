/**
 * How far, and how long, a traveller has left: to the next maneuver and to the arrival.
 *
 * This is the contract's `geo.navigation.progress`. The traveller stands at their foot on the
 * route, read in the local plane on the mean sphere as a corridor is measured, and every distance
 * along the route is the great-circle measurement of `cumulativeMeters`. A step's own `distance`
 * is the API's figure and is never read, so the two remainders are lengths of one line and the
 * second is never shorter than the first. The time is the steps' own durations, which the API
 * derives from the terrain each step crosses and which no speed times a distance reproduces.
 */

import type { Position } from "geojson";

// The rules modules rather than the barrels: a barrel import inside one package reaches every
// module it names, and the bundler chunks by which entries reach what.
import { footAround, metersPerDegreeLngAt } from "../../geo/rules/corridor.js";
import { cumulativeMeters } from "../../geo/rules/geodesy.js";
import { namesPlace } from "../../geo/rules/lineWalk.js";
import type { FollowedRoute, LngLat } from "./types.js";

/** A route's measure, with the line it measured. */
interface RouteMeasure {
  /** The line measured, by identity: a route handed another line is measured again. */
  readonly line: readonly Position[];
  /**
   * The distance along the line to each of its vertices, its `cumulativeMeters`, one entry per
   * vertex, so a line that gains or loses a vertex in place differs from it in length and is
   * measured again.
   */
  readonly meters: readonly number[];
}

/**
 * Each route's measure, by the route it was read along.
 *
 * A position arrives on every fix, and a measurement is a haversine per vertex of the whole route,
 * so a route measured per position pays for its whole length again on the path every fix takes.
 * Weak on the route, which is the object a navigation holds for as long as it follows it, so a
 * route let go takes its measure along. Keyed by the route rather than its line because a route is
 * what `followedRouteOf` answers afresh for every route that lands: a host that hands each answer
 * over in one array it rewrites has every new route measured, whatever its line holds.
 */
const routeMeasures = new WeakMap<FollowedRoute, RouteMeasure>();

/**
 * measureOf answers the measure of `line`, the line `route` holds: the one kept for the route
 * where it still matches the line, and otherwise the line measured and kept.
 */
const measureOf = (route: FollowedRoute, line: readonly Position[]): readonly number[] => {
  const held = routeMeasures.get(route);

  if (held !== undefined && held.line === line && held.meters.length === line.length) {
    return held.meters;
  }

  const meters = cumulativeMeters(line);
  routeMeasures.set(route, { line, meters });

  return meters;
};

/** NavigationRemainder is what is left of a stretch of the route: its length and its time. */
export interface NavigationRemainder {
  /** The measured length left, in meters. */
  readonly distance: number;
  /** The time left in seconds, or null where a step it reads states no duration. */
  readonly duration: number | null;
}

/**
 * NavigationProgress is where a traveller stands on the route they follow, and what is left of
 * it.
 */
export interface NavigationProgress {
  /** How far along the route the traveller stands, in meters from its first vertex. */
  readonly along: number;
  /** The index of the step after the current one, whose maneuver is the next, or null after the last. */
  readonly next: number | null;
  /** The index of the step the traveller is in, into the route's steps. */
  readonly step: number;
  /** What is left to the end of the route. */
  readonly toArrival: NavigationRemainder;
  /** What is left to the end of the current step, where the next maneuver is. */
  readonly toManeuver: NavigationRemainder;
}

/**
 * navigationProgressAt reads where a traveller stands on the route they follow, and how far and
 * how long they have left, to the next maneuver and to the arrival.
 *
 * Each segment of the route, from one vertex to the next, is placed around the position in the
 * local plane on the mean sphere, and the position is projected onto it, clamped to its ends. A
 * vertex that names no place ends no segment: the segment runs from the vertex before it that
 * names one to the next that does, as a corridor is measured, and every distance along the route
 * bridges it the same way. Only a segment that ends at or past `previous` is considered, so the
 * return leg of an out-and-back is not mistaken for the way out and a loop's start stays its start
 * until the traveller has come round. Of those, the nearest foot wins, and of feet equally near,
 * the one on the earliest segment, so a traveller standing on a maneuver's vertex is told that
 * maneuver rather than the one after it. Progress never moves back: a foot behind `previous`
 * stands at `previous`.
 *
 * The current step is the one whose range holds the first vertex of the foot's segment, so a step
 * of one vertex is never current, and the next maneuver is the following step's. A route with no
 * segment, one of a single vertex, stands at 0, in its last step. A remainder's duration is the
 * current step's duration times the share of its measured length still ahead (none where it
 * measures nothing), plus, to the arrival, the whole duration of every later step, and it is null
 * where a step it reads states none.
 *
 * A route's line is measured once, the first time a position is read along it, and the measure is
 * kept for as long as the route is, so a position read on every fix is projected onto the route
 * and measures nothing again. The route is read as a value that does not change under its
 * identity, with the exceptions the measure sees for itself: a route handed another line, or one
 * whose line gains or loses a vertex in place, is measured again. A vertex rewritten in place is
 * not seen, since seeing one would mean holding a copy of the line and comparing every vertex on
 * every fix, so a caller that edits one hands a new route.
 *
 * @param route The route followed, as {@link followedRouteOf} answers it: its steps tile its line.
 * @param position The traveller's `[longitude, latitude]`, in degrees. One that names no place has
 * no foot: every figure it measures is `NaN`, in the step holding the first segment ahead of
 * `previous`.
 * @param previous The progress the last position read, in meters along the route: 0 on a route
 * just received. It is held within the route's length, and `NaN` reads as 0.
 * @returns Where the traveller stands, and what is left.
 *
 * @example
 * ```ts
 * import { followedRouteOf, navigationProgressAt } from "@mountaya/elements/navigation";
 *
 * const route = followedRouteOf({
 *   duration: 1200,
 *   line: [
 *     [0, 0],
 *     [0.01, 0],
 *     [0.02, 0],
 *   ],
 *   steps: [],
 * });
 *
 * if (route !== null) {
 *   const { along, toArrival } = navigationProgressAt(route, [0.005, 0.0001], 0);
 *   // along is about 556 m, and toArrival about 1,668 m and 900 s
 * }
 * ```
 */
export const navigationProgressAt = (
  route: FollowedRoute,
  position: LngLat,
  previous: number,
): NavigationProgress => {
  const { line, steps } = route;
  const measured = measureOf(route, line);
  const total = measured[measured.length - 1] ?? 0;
  const behind = Number.isNaN(previous) ? 0 : Math.min(Math.max(previous, 0), total);
  const metersPerDegreeLng = metersPerDegreeLngAt(position);

  // The segment the foot stands on, by the indexes of its two ends: the vertices that name a
  // place, consecutive among themselves, so one that names none between them is measured across.
  let segment = -1;
  let segmentEnd = -1;
  let nearest = Number.POSITIVE_INFINITY;
  let fraction = 0;
  let from = -1;

  for (let index = 0; index < line.length; index += 1) {
    const vertex = line[index];
    if (!namesPlace(vertex)) {
      continue;
    }

    const start = from;
    from = index;
    const startVertex = line[start];
    const ends = measured[index];

    // A stretch already passed is never projected onto.
    if (startVertex === undefined || ends === undefined || ends < behind) {
      continue;
    }

    const foot = footAround(position, metersPerDegreeLng, startVertex, vertex);

    // Strictly nearer, so of feet equally near the earliest segment's stands.
    if (segment < 0 || foot.distance < nearest) {
      segment = start;
      segmentEnd = index;
      nearest = foot.distance;
      fraction = foot.fraction;
    }
  }

  let along = 0;
  if (segment >= 0) {
    const start = measured[segment] ?? 0;
    const end = measured[segmentEnd] ?? start;
    // A foot on a segment's last end stands exactly where the next segment starts, so a traveller
    // on a maneuver's vertex is told no distance to it, rather than a rounding of one.
    const foot = fraction === 1 ? end : start + fraction * (end - start);

    along = Math.max(foot, behind);
  }

  const holding = steps.findIndex(
    ({ fromIndex, toIndex }) => fromIndex <= segment && segment < toIndex,
  );
  const step = holding < 0 ? steps.length - 1 : holding;
  const current = steps[step];
  const stepStart = current === undefined ? 0 : (measured[current.fromIndex] ?? 0);
  const stepEnd = current === undefined ? total : (measured[current.toIndex] ?? total);
  const toManeuverDistance = Math.max(0, stepEnd - along);
  const stepLength = stepEnd - stepStart;
  const share = stepLength > 0 ? toManeuverDistance / stepLength : 0;
  const toManeuverDuration =
    current === undefined || current.duration === null ? null : current.duration * share;

  let toArrivalDuration = toManeuverDuration;
  for (let later = step + 1; later < steps.length; later += 1) {
    const duration = steps[later]?.duration ?? null;

    toArrivalDuration =
      toArrivalDuration === null || duration === null ? null : toArrivalDuration + duration;
  }

  return {
    along,
    next: step + 1 < steps.length ? step + 1 : null,
    step,
    toArrival: { distance: Math.max(0, total - along), duration: toArrivalDuration },
    toManeuver: { distance: toManeuverDistance, duration: toManeuverDuration },
  };
};
