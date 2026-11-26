/**
 * The services a place offers, stacked above its pin on a profile, as a model before any badge is
 * drawn.
 *
 * A row of a fixed width per place, so two checkpoints a kilometer apart do not run into each
 * other: the first few services are shown and the rest counted. Which are shown, how many are
 * counted and what the one label names are the rule; the badges are the renderer's. It renders
 * nothing.
 */

import type { WaypointDetails } from "./sections.js";

/**
 * DEFAULT_AMENITY_STACK_MAX is how many badges a stack shows before it counts the rest, where its
 * caller names no other: four and a count, narrow enough that two checkpoints a kilometer apart
 * on a long course do not touch.
 */
export const DEFAULT_AMENITY_STACK_MAX = 4;

/** One place's stack: the place, the services shown, how many are counted and what it names. */
export interface AmenityStack<T> {
  /** The place, as the caller gave it. */
  readonly place: T;
  /** The services drawn as badges, the first ones in the order the place states them. */
  readonly shown: readonly string[];
  /** How many services follow the ones shown, drawn as one count. */
  readonly counted: number;
  /** Every service the place offers, in its order: the one label the stack is read by. */
  readonly named: readonly string[];
}

/**
 * amenityStacks answers the stack of services above each pinned place that offers any.
 *
 * The services stack in the order the place states them. The first ones up to the maximum are
 * shown, the maximum rounded down and none shown below zero or for a maximum that is no number,
 * and the rest are counted. Every service is named in the stack's one label, the counted ones
 * included, so a reader hears the whole list once rather than a badge at a time. A place that
 * offers no service takes no stack.
 *
 * @param places The pinned places, in the order they are drawn.
 * @param max How many badges a stack shows before it counts the rest.
 * @default max {@link DEFAULT_AMENITY_STACK_MAX}
 * @returns One stack per place that offers a service, in the order given.
 */
export const amenityStacks = <
  T extends { readonly details?: Pick<WaypointDetails, "amenities"> | undefined },
>(
  places: readonly T[],
  max: number = DEFAULT_AMENITY_STACK_MAX,
): AmenityStack<T>[] => {
  // A count of badges, whatever was passed: `slice` reads a negative end from the list's tail,
  // which would drop badges and leave the count beside them short.
  const shownCount = max >= 0 ? Math.floor(max) : 0;

  return places.flatMap((place) => {
    const services = place.details?.amenities ?? [];
    if (services.length === 0) {
      return [];
    }

    const shown = services.slice(0, shownCount);

    return [{ counted: services.length - shown.length, named: services, place, shown }];
  });
};
