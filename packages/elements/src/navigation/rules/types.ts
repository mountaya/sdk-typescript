/**
 * The vocabulary every navigation rule reads: a step, a route as its source answers it, and the
 * route as it is followed.
 *
 * One vocabulary, REST's. The Data API writes a step as `DirectionsStep`, with camelCase fields and
 * a SCREAMING_SNAKE maneuver, and REST writes it as `ItineraryDirectionsStep`, with snake_case
 * fields and a kebab-case one. Each surface has its adapter in `./steps.ts`, and every rule after
 * it reads {@link NavigationStep} alone, so a rule is written once whichever surface the route came
 * from. REST's spelling is the contract's canonical one: a REST member is its SDL member lowercased
 * with each underscore turned into a hyphen, with no exception.
 *
 * Type-only imports from `@mountaya/client`, as everywhere in this package: the wire's types are
 * the client's, and the built bundle holds no client code.
 */

import type { Position } from "geojson";

import type { RestSchema } from "@mountaya/client";

export type { LngLat } from "../../geo/rules/types.js";

/**
 * ManeuverType is what a step asks a traveller to do where it starts: the contract's REST
 * `ManeuverType`, and `waypoint`, the arrival at a waypoint a route passes before its end. No
 * surface writes `waypoint`: an itinerary's route says it, where each segment but the last
 * arrives, so a traveller is told an arrival only where the route ends. `unknown` is a real
 * member, the one a maneuver outside the set is read as.
 */
export type ManeuverType = RestSchema.ManeuverType | "waypoint";

/**
 * NavigationStep is one step of a route, in the one vocabulary every navigation rule reads.
 *
 * A step covers the inclusive range of the route's vertices from `fromIndex` to `toIndex`, and
 * its maneuver is the one performed where it starts.
 */
export interface NavigationStep {
  /** The step's length in meters, as its surface states it. No rule here reads it as a distance. */
  readonly distance: number;
  /** The step's duration in seconds, as its surface states it, or null where it states none. */
  readonly duration: number | null;
  /** The roundabout exit to take, as its surface states it, or null where it states none. */
  readonly exitNumber: number | null;
  /** The first vertex the step covers, an index into the route's geometry. */
  readonly fromIndex: number;
  /** What the step asks the traveller to do where it starts. */
  readonly maneuver: ManeuverType;
  /** The name of the way the step follows, or null where the way has none. */
  readonly name: string | null;
  /** The last vertex the step covers, an index into the same geometry. */
  readonly toIndex: number;
}

/**
 * NavigationRoute is a route as its source answers it: the geometry to follow, the route's own
 * duration, and its steps as an adapter read them.
 */
export interface NavigationRoute {
  /** The route's own estimate of its duration in seconds, or null where it states none. */
  readonly duration: number | null;
  /**
   * The route's geometry, as GeoJSON writes a line's positions, `[longitude, latitude]` and an
   * elevation where one is stated: the index basis of its steps.
   */
  readonly line: readonly Position[];
  /**
   * The route's steps, in travel order, as `readDirectionsSteps` or
   * `readItineraryDirectionsSteps` read them: empty where the route has none or its list was
   * refused.
   */
  readonly steps: readonly NavigationStep[];
}

/**
 * FollowedRoute is a route as a traveller follows it: its geometry, and the steps that tile it,
 * which are the route's own or, for a route with none, a departure and an arrival.
 */
export interface FollowedRoute {
  /** The route's geometry, as its source answers it: the index basis of its steps. */
  readonly line: readonly Position[];
  /** The steps followed, in travel order, covering the geometry once. */
  readonly steps: readonly NavigationStep[];
}
