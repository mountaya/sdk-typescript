/**
 * Whether a traveller is off the route they follow.
 *
 * This is the contract's `geo.navigation.off-route`: one distance past one threshold. The distance
 * is the corridor's, `metersToRoute`, so a traveller off the route is judged by the measure every
 * other band around an itinerary is judged by.
 *
 * The threshold is one number for every activity and every SDK, never a setting, so two apps
 * following one route agree on where a traveller left it. Fifty meters is about twice the error a
 * phone's position routinely carries under trees or between valley walls: far enough that the
 * noise of an ordinary position never reroutes a traveller, and near enough that a walker who
 * takes a wrong fork at a right angle is told within a minute. A position's reported accuracy,
 * speed and heading are not read, so one position is judged the same wherever it is judged.
 */

import type { LineString } from "geojson";

import { metersToRoute } from "../../geo/rules/corridor.js";
import type { LngLat } from "./types.js";

/** OFF_ROUTE_METERS is the distance from the route past which a traveller is off it, in meters. */
export const OFF_ROUTE_METERS = 50;

/**
 * isOffRoute reports whether a traveller this far from the route is off it: past
 * {@link OFF_ROUTE_METERS}, and on it at the threshold and within it.
 *
 * @param meters The traveller's distance to the route, as `metersToRoute` measures it.
 */
export const isOffRoute = (meters: number): boolean => meters > OFF_ROUTE_METERS;

/**
 * isOffRouteAt reports whether a traveller at `position` is off the route `lines` draw, measured
 * as `metersToRoute` measures a point to a line. A route of one vertex has no segment to be near,
 * so a traveller is off it everywhere.
 *
 * @param position The traveller's `[longitude, latitude]`, in degrees.
 * @param lines The route's geometry.
 */
export const isOffRouteAt = (position: LngLat, lines: readonly LineString[]): boolean =>
  isOffRoute(metersToRoute(position, lines));
