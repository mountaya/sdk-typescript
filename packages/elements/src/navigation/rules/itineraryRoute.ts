/**
 * The route a traveller follows over a whole itinerary, read from its segments and its waypoints.
 *
 * This is the contract's `geo.navigation.itinerary-route`. A navigation engine follows one route,
 * and an itinerary is a chain of segments, each with its own line and its own steps, so the chain
 * is joined into one: the lines laid end to end, each segment followed as `followedRouteOf` follows
 * a route, and the arrival between two segments said as the waypoint it is, since the traveller
 * arrives only where the route ends. The rule is composed of the published ones
 * (`readItineraryDirectionsSteps`, `followedRouteOf`, the haversine), so a segment reads here as it
 * reads followed alone.
 */

import type { Geometry, LineString, Position } from "geojson";

import type { RestSchema } from "@mountaya/client";

// The rules modules rather than the `./geo` barrel: a barrel import inside one package reaches
// every module it names, and the bundler chunks by which entries reach what.
import { haversineMeters } from "../../geo/rules/geodesy.js";
import { extractPoint, flattenGeometries } from "../../geo/rules/geometry.js";
import { namesPlace } from "../../geo/rules/lineWalk.js";
import { followedRouteOf } from "./followedRoute.js";
import { readItineraryDirectionsSteps, WAYPOINT_MANEUVER, wayName } from "./steps.js";
import type { NavigationRoute, NavigationStep } from "./types.js";

/**
 * WAYPOINT_REACH_METERS is how near a waypoint stands to where a segment's line ends for the
 * waypoint said there to take its name: 60 m, measured as the haversine measures.
 */
export const WAYPOINT_REACH_METERS = 60;

/** One segment holding a line, followed: its line, the steps that tile it, its own duration. */
interface FollowedSegment {
  readonly duration: number | null;
  readonly line: readonly Position[];
  readonly steps: readonly NavigationStep[];
}

/**
 * inChainOrder answers the members in chain order: by `position`, two at one position keeping
 * the order they are listed in, which `Array.prototype.sort` keeps, being stable.
 */
const inChainOrder = <T extends { readonly position: number }>(members: readonly T[]): T[] =>
  [...members].sort((a, b) => a.position - b.position);

/**
 * lineOf reads a segment's line: its geometry where it is a LineString, else the first LineString
 * its collection holds, a MultiPoint beside it left out. A geometry holding no LineString, or one
 * of no vertex, holds no line: null.
 */
const lineOf = (segment: RestSchema.ItinerarySegment): readonly Position[] | null => {
  // The cast names the contract's geometry by the `geojson` package's type. The two state one
  // shape under two names, and the walk reads each member before it uses it.
  const line = flattenGeometries(segment.geojson as Geometry | null).find(
    (leaf): leaf is LineString => leaf.type === "LineString",
  );

  return line === undefined || line.coordinates.length === 0 ? null : line.coordinates;
};

/**
 * followedSegment follows one segment as a route: by its own steps where they tile its line, and
 * otherwise as a departure over the line and an arrival on its last vertex. Null for a segment
 * that holds no line.
 */
const followedSegment = (segment: RestSchema.ItinerarySegment): FollowedSegment | null => {
  const line = lineOf(segment);
  if (line === null) {
    return null;
  }

  const { duration } = segment;
  const { steps } = readItineraryDirectionsSteps(segment.steps, line.length);
  const followed = followedRouteOf({ duration, line, steps });

  return followed === null ? null : { duration, line, steps: followed.steps };
};

/**
 * waypointNameAt answers the name of the waypoint standing at `vertex`: the nearest whose point
 * lies within {@link WAYPOINT_REACH_METERS} of it, of two as near the first in chain order, among
 * the waypoints with a name other than the empty one and `-`. Null where none stands within reach.
 */
const waypointNameAt = (
  vertex: Position | undefined,
  waypoints: readonly RestSchema.ItineraryWaypoint[],
): string | null => {
  if (!namesPlace(vertex)) {
    return null;
  }

  let nearest: { readonly meters: number; readonly name: string } | null = null;

  for (const waypoint of waypoints) {
    const name = wayName(waypoint.name);
    // The cast names the contract's geometry by the `geojson` package's type, as above.
    const point = extractPoint(waypoint.geojson as Geometry | null);
    if (name === null || point === null || !namesPlace(point.coordinates)) {
      continue;
    }

    const meters = haversineMeters(point.coordinates, vertex);
    if (meters <= WAYPOINT_REACH_METERS && (nearest === null || meters < nearest.meters)) {
      nearest = { meters, name };
    }
  }

  return nearest?.name ?? null;
};

/**
 * readItineraryRoute joins an itinerary's segments into the one route a traveller follows over
 * all of them.
 *
 * The segments are taken in chain order, by `position`, two at one position in the order they are
 * listed, and so are the waypoints. A segment whose geometry holds no LineString, or one of no
 * vertex, is passed over, its duration with it. Each other segment is followed as
 * `followedRouteOf` follows a route: by its own steps, read as `readItineraryDirectionsSteps` reads
 * them, where they tile its line, and otherwise as a departure over the line and an arrival on its
 * last vertex.
 *
 * The lines are laid end to end, every vertex as written. A line that starts on the very
 * longitude and latitude the one before it ends on drops that first vertex, so the joint is one
 * vertex, the earlier line's, its elevation included; a line that starts anywhere else keeps it,
 * and its first step reaches back to the vertex the line before it ends on. Every step is moved on
 * by the index its line starts at.
 *
 * The arrival of every segment but the last is said as a `waypoint`, since the traveller arrives
 * only where the route ends: the step keeps its range and its figures, and is named by the
 * waypoint standing where the segment's line ends, the nearest named one within 60 m. A first step
 * of the next segment that departs naming no way tells the traveller nothing the waypoint did not,
 * and is folded into it: the waypoint runs on to where the departure ends, its distance and its
 * duration the two summed, the duration null where either is. A departure naming a way is kept.
 *
 * @param segments The itinerary's segments, as REST answers them.
 * @param waypoints The itinerary's waypoints, as REST answers them.
 * @returns The route, its duration the segments' durations summed in chain order, null where a
 *   segment holding a line states none; or null for an itinerary none of whose segments holds a
 *   line, which is no route to follow.
 *
 * @example
 * ```ts
 * import type { RestSchema } from "@mountaya/client";
 * import { NavigationEngine, readItineraryRoute } from "@mountaya/elements/navigation";
 *
 * declare const itinerary: RestSchema.ItineraryWithDetails;
 *
 * const route = readItineraryRoute(itinerary.segments, itinerary.waypoints);
 * const navigation = new NavigationEngine({
 *   route: async () => {
 *     if (route === null) throw new Error("This itinerary holds no line to follow.");
 *
 *     return route;
 *   },
 * });
 * ```
 */
export const readItineraryRoute = (
  segments: readonly RestSchema.ItinerarySegment[],
  waypoints: readonly RestSchema.ItineraryWaypoint[],
): NavigationRoute | null => {
  const followed = inChainOrder(segments).flatMap((segment) => {
    const held = followedSegment(segment);

    return held === null ? [] : [held];
  });

  if (followed.length === 0) {
    return null;
  }

  const named = inChainOrder(waypoints);
  const line: Position[] = [];
  const steps: NavigationStep[] = [];
  let duration: number | null = 0;

  for (const [index, segment] of followed.entries()) {
    const start = line.at(-1);
    const head = segment.line[0];
    // The joint is one vertex where the line starts on the very place the one before it ends on.
    const joins =
      start !== undefined && head !== undefined && head[0] === start[0] && head[1] === start[1];
    const offset = joins ? line.length - 1 : line.length;
    const last = segment.steps.length - 1;

    line.push(...(joins ? segment.line.slice(1) : segment.line));

    for (const [position, step] of segment.steps.entries()) {
      let moved: NavigationStep = {
        ...step,
        // A line that starts away from the one before it is reached across the gap by its first
        // step, from the vertex the line before it ends on.
        fromIndex: position === 0 && index > 0 && !joins ? offset - 1 : step.fromIndex + offset,
        toIndex: step.toIndex + offset,
      };

      if (position === last && index < followed.length - 1 && step.maneuver === "goal") {
        moved = {
          ...moved,
          maneuver: WAYPOINT_MANEUVER,
          name: waypointNameAt(segment.line.at(-1), named),
        };
      }

      const previous = steps.at(-1);
      if (
        position === 0 &&
        previous?.maneuver === WAYPOINT_MANEUVER &&
        moved.maneuver === "depart" &&
        moved.name === null
      ) {
        steps[steps.length - 1] = {
          ...previous,
          distance: previous.distance + moved.distance,
          duration:
            previous.duration === null || moved.duration === null
              ? null
              : previous.duration + moved.duration,
          toIndex: moved.toIndex,
        };

        continue;
      }

      steps.push(moved);
    }

    duration = duration === null || segment.duration === null ? null : duration + segment.duration;
  }

  return { duration, line, steps };
};
