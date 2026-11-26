/**
 * A route's turn-by-turn steps, read from the surface that wrote them into the one vocabulary
 * every navigation rule reads, and refused whole where they do not tile the route.
 *
 * This is the contract's `geo.navigation.steps`. Each surface has its own adapter, and each reads
 * the spelling its own surface writes and no other: a Data API maneuver is SCREAMING_SNAKE and a
 * REST one kebab-case, and a value one surface does not spell reads as `unknown`, the member
 * `ManeuverType` keeps for a maneuver outside the set. So a maneuver the API adds after this build
 * is said as one this build knows, and the step is never dropped.
 *
 * A list is refused rather than repaired. A step's range indexes the route's geometry, and a
 * repair would be a guess at where a maneuver is: a turn announced at the wrong junction is worse
 * than none, while a refused list still leaves the route, its distance and its time.
 */

import type { DataSchema, RestSchema } from "@mountaya/client";

import type { ManeuverType, NavigationStep } from "./types.js";

/**
 * MANEUVER_TYPES is every member of `ManeuverType` a surface writes, REST's spelling, as values:
 * what the adapters recognise a maneuver by. `waypoint`, which no surface writes, is none of them,
 * so a surface that writes it is read as `unknown`.
 */
export const MANEUVER_TYPES = [
  "continue",
  "depart",
  "enter-roundabout",
  "exit-roundabout",
  "goal",
  "keep-left",
  "keep-right",
  "sharp-left",
  "sharp-right",
  "slight-left",
  "slight-right",
  "turn-left",
  "turn-right",
  "unknown",
  "uturn",
] as const satisfies readonly ManeuverType[];

/** The members by their REST spelling, for a lookup that reads no inherited key. */
const restManeuvers: ReadonlyMap<string, ManeuverType> = new Map(
  MANEUVER_TYPES.map((member) => [member, member]),
);

/**
 * maneuverOf reads a maneuver as REST spells it: the member it names, or `unknown` where this
 * build spells no member that way, a member the API added since or another surface's spelling.
 */
export const maneuverOf = (type: string): ManeuverType => restManeuvers.get(type) ?? "unknown";

/**
 * WAYPOINT_MANEUVER is the maneuver an itinerary's route says where a segment but the last
 * arrives: the one member of `ManeuverType` no surface writes.
 */
export const WAYPOINT_MANEUVER = "waypoint" satisfies ManeuverType;

/**
 * NAVIGATION_MANEUVERS is every member of `ManeuverType` a step is said with: each a surface
 * writes, then {@link WAYPOINT_MANEUVER}.
 */
export const NAVIGATION_MANEUVERS = [
  ...MANEUVER_TYPES,
  WAYPOINT_MANEUVER,
] as const satisfies readonly ManeuverType[];

/** The members a step is said with, for a lookup that reads no inherited key. */
const navigationManeuvers: ReadonlyMap<string, ManeuverType> = new Map(
  NAVIGATION_MANEUVERS.map((member) => [member, member]),
);

/**
 * stepManeuverOf reads a step's maneuver as the navigation rules hold it: the member it names,
 * `waypoint` among them, or `unknown` where it names none.
 */
export const stepManeuverOf = (maneuver: string): ManeuverType =>
  navigationManeuvers.get(maneuver) ?? "unknown";

/**
 * The members by their Data API spelling. The transform is the contract's own: a REST member is its
 * SDL member lowercased with each underscore turned into a hyphen, so the SDL member is the REST
 * member uppercased with each hyphen turned into an underscore.
 */
const dataManeuvers: ReadonlyMap<string, ManeuverType> = new Map(
  MANEUVER_TYPES.map((member) => [member.toUpperCase().replaceAll("-", "_"), member]),
);

/**
 * wayName reads the name of the way a step follows, null where the way has none: an empty name
 * and the `-` the API writes for an unnamed way are no name, and any other is kept as written.
 *
 * @param name The name as a surface wrote it, or none.
 * @returns The way's name, or null.
 */
export const wayName = (name: string | null | undefined): string | null =>
  typeof name === "string" && name !== "" && name !== "-" ? name : null;

/**
 * stepsTile reports whether a step list covers a geometry of `coordinateCount` vertices once, in
 * travel order: the first step starts on vertex 0, each later one starts on the vertex the one
 * before it ends on, the last ends on the last vertex, and none ends before it starts, which holds
 * every index within the geometry as well. A step may start and end on one vertex. An index that is
 * no whole number indexes no vertex, and tiles nothing.
 *
 * An empty list tiles nothing and is no refusal either: it is a route with no steps.
 */
export const stepsTile = (
  steps: readonly Pick<NavigationStep, "fromIndex" | "toIndex">[],
  coordinateCount: number,
): boolean => {
  let expected = 0;

  for (const { fromIndex, toIndex } of steps) {
    if (
      !Number.isInteger(fromIndex) ||
      !Number.isInteger(toIndex) ||
      fromIndex !== expected ||
      toIndex < fromIndex
    ) {
      return false;
    }

    expected = toIndex;
  }

  return steps.length > 0 && expected === coordinateCount - 1;
};

/**
 * NavigationStepsReading is a step list read from its surface: the steps, and whether the list was
 * refused.
 */
export interface NavigationStepsReading {
  /**
   * Whether the list was refused for not tiling the route's geometry. A refused list reads as no
   * steps, and the route is followed as one with none.
   */
  readonly refused: boolean;
  /** The steps in the one vocabulary, in travel order: empty where there were none or refused. */
  readonly steps: readonly NavigationStep[];
}

/** reading holds a list read to the tiling rule, whole. */
const reading = (
  steps: readonly NavigationStep[],
  coordinateCount: number,
): NavigationStepsReading =>
  steps.length === 0 || stepsTile(steps, coordinateCount)
    ? { refused: false, steps }
    : { refused: true, steps: [] };

/**
 * readDirectionsSteps reads the steps of a Data API route into the one vocabulary every navigation
 * rule reads, and refuses the list whole where it does not tile the route's geometry.
 *
 * A maneuver reads as its REST member, and one this build does not spell, REST's kebab-case
 * included, as `unknown`. An empty name and `-` read as no name, and an exit the step does not
 * state as none.
 *
 * @param steps The route's `steps`, as the Data API sends them.
 * @param coordinateCount The number of vertices in the route's geometry, the index basis of the
 * steps.
 * @returns The steps read, and whether the list was refused: a refused list reads as no steps.
 *
 * @example
 * ```ts
 * import type { DataSchema } from "@mountaya/client";
 * import { readDirectionsSteps } from "@mountaya/elements/navigation";
 *
 * declare const route: DataSchema.DirectionsRoute;
 * declare const line: [number, number][];
 *
 * const { refused, steps } = readDirectionsSteps(route.steps, line.length);
 * ```
 */
export const readDirectionsSteps = (
  steps: readonly DataSchema.DirectionsStep[],
  coordinateCount: number,
): NavigationStepsReading =>
  reading(
    steps.map((step) => ({
      distance: step.distance,
      duration: step.duration,
      exitNumber: step.exitNumber ?? null,
      fromIndex: step.fromIndex,
      maneuver: dataManeuvers.get(step.type) ?? "unknown",
      name: wayName(step.name),
      toIndex: step.toIndex,
    })),
    coordinateCount,
  );

/**
 * readItineraryDirectionsSteps reads the steps of a REST directions segment into the one vocabulary
 * every navigation rule reads, and refuses the list whole where it does not tile the segment's
 * geometry.
 *
 * A maneuver is read as written, and one this build does not spell, the Data API's SCREAMING_SNAKE
 * included, as `unknown`. An empty name and `-` read as no name.
 *
 * @param steps The segment's `steps`, as REST sends them: null for a segment with none.
 * @param coordinateCount The number of vertices in the segment's geometry, the index basis of the
 * steps.
 * @returns The steps read, and whether the list was refused: a refused list reads as no steps.
 *
 * @example
 * ```ts
 * import type { RestSchema } from "@mountaya/client";
 * import { readItineraryDirectionsSteps } from "@mountaya/elements/navigation";
 *
 * declare const segment: RestSchema.ItinerarySegment;
 * declare const line: [number, number][];
 *
 * const { steps } = readItineraryDirectionsSteps(segment.steps, line.length);
 * ```
 */
export const readItineraryDirectionsSteps = (
  steps: readonly RestSchema.ItineraryDirectionsStep[] | null,
  coordinateCount: number,
): NavigationStepsReading =>
  reading(
    (steps ?? []).map((step) => ({
      distance: step.distance,
      duration: step.duration,
      exitNumber: step.exit_number,
      fromIndex: step.from_index,
      maneuver: maneuverOf(step.type),
      name: wayName(step.name),
      toIndex: step.to_index,
    })),
    coordinateCount,
  );
