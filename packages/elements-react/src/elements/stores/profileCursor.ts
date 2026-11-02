import type { ElevationPoint } from "@mountaya/elements/profile";

/** ProfileCursor is where a profile's cursor stands: one sample of the series it was set on. */
export interface ProfileCursor {
  /** The sample's position in `points`. */
  readonly index: number;
  /** The sample itself. */
  readonly point: ElevationPoint;
  /**
   * The series `index` counts into. Kept so a reader drawing another series reads no cursor,
   * where a bare index would point at whichever sample the next itinerary holds there.
   */
  readonly points: readonly ElevationPoint[];
}

/**
 * ProfileCursorStore holds a profile's cursor outside React, for the parts that draw it to
 * subscribe to.
 *
 * The cursor moves once per sample a scrub resolves, and what reads it is small: a line, a dot,
 * a card, a strip of figures and two writes to the map. Held as the state of the element's
 * root it would render the root at pointer rate, with everything the root derives. Held here,
 * a move renders its readers and nothing else.
 */
export interface ProfileCursorStore {
  /** The cursor now, or `null`. One object from a move to the next. */
  readonly get: () => ProfileCursor | null;
  /**
   * Moves the cursor to a sample of `points`, or clears it with `null`. An index the series
   * does not hold clears it too.
   *
   * Listeners are told when the cursor moved and never for a call that leaves it where it
   * stood, so a pointer that stays on one sample costs its readers nothing.
   *
   * @returns The cursor after the call.
   */
  readonly set: (points: readonly ElevationPoint[], index: number | null) => ProfileCursor | null;
  /** Calls `listener` after every move. Returns the release of that subscription. */
  readonly subscribe: (listener: () => void) => () => void;
}

/** createProfileCursorStore builds the store of one profile, with no cursor standing. */
export const createProfileCursorStore = (): ProfileCursorStore => {
  let cursor: ProfileCursor | null = null;
  const listeners = new Set<() => void>();

  return {
    get: () => cursor,
    set: (points, index) => {
      const point = index === null ? undefined : points[index];
      const next = index === null || point === undefined ? null : { index, point, points };
      const moved =
        next === null
          ? cursor !== null
          : cursor === null || cursor.index !== next.index || cursor.points !== next.points;

      if (moved) {
        cursor = next;
        // A copy, so a listener that unsubscribes as it is told skips nobody after it.
        for (const listener of [...listeners]) {
          listener();
        }
      }

      return cursor;
    },
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };
};
