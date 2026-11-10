/**
 * The steps a route is followed by.
 *
 * This is the contract's `geo.navigation.stepless-route`. Every rule after it reads the step a
 * traveller is in, and a `linestring` segment has no steps, nor does a route whose list was
 * refused. Such a route is followed as a departure over its whole geometry and an arrival on its
 * last vertex, so it is told the distance and the time it holds as a route with steps is.
 */

// The rules module rather than the `./geo` barrel: a barrel import inside one package reaches
// every module it names, and the bundler chunks by which entries reach what.
import { routeLengthMeters } from "../../geo/rules/geodesy.js";
import { stepsTile } from "./steps.js";
import type { FollowedRoute, NavigationRoute, NavigationStep } from "./types.js";

/**
 * followedRouteOf answers the route a traveller follows: its geometry, and the steps that tile
 * it.
 *
 * A route whose steps tile its geometry is followed by them, unchanged. One with none is followed
 * as two steps in the same vocabulary: a `depart` from vertex 0 to the last, carrying the route's
 * own duration (none where it states none) and the geometry's great-circle length, a vertex that
 * names no place measured across, then a `goal` on the last vertex, of no distance and no
 * duration. Neither names a way or an exit, so both are
 * said in their `Plain` form. A list that does not tile the geometry is refused, as
 * {@link readDirectionsSteps} refuses one, and the route is followed as one with none.
 *
 * @param route The route as its source answers it.
 * @returns The route followed, or null for a geometry with no vertex, which is no route to follow.
 *
 * @example
 * ```ts
 * import { followedRouteOf } from "@mountaya/elements/navigation";
 *
 * const followed = followedRouteOf({
 *   duration: 6300,
 *   line: [
 *     [6.8652, 45.9237],
 *     [6.9271, 45.9682],
 *   ],
 *   steps: [],
 * });
 * // followed?.steps: a `depart` over the whole line, then a `goal` on its last vertex
 * ```
 */
export const followedRouteOf = (route: NavigationRoute): FollowedRoute | null => {
  const { duration, line, steps } = route;
  const last = line.length - 1;

  if (last < 0) {
    return null;
  }

  if (stepsTile(steps, line.length)) {
    return { line, steps };
  }

  const departure: NavigationStep = {
    distance: routeLengthMeters(line),
    duration,
    exitNumber: null,
    fromIndex: 0,
    maneuver: "depart",
    name: null,
    toIndex: last,
  };
  const arrival: NavigationStep = {
    distance: 0,
    duration: 0,
    exitNumber: null,
    fromIndex: last,
    maneuver: "goal",
    name: null,
    toIndex: last,
  };

  return { line, steps: [departure, arrival] };
};
