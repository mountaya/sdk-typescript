import type { ElevationPoint } from "@mountaya/elements/profile";

/**
 * ProfileHover holds the point the profile's cursor is on, outside React state.
 *
 * The profile mounts the chart, the header and the analysis bars, and only two of the surfaces
 * under it draw the hovered point: the header readout and the bars' cursor line. Held in the
 * profile's own state, each sample of a scrub renders the profile and every layout shell it
 * mounts. Held here, a write reaches the surfaces that subscribed and nothing else.
 *
 * One per mounted profile, made by {@link createProfileHover} for the life of the mount, and
 * read through `useSyncExternalStore` by the parts of the profile that draw the hovered point.
 */
export interface ProfileHover {
  /** The point the cursor is on, or null when it is on none. */
  readonly read: () => ElevationPoint | null;
  /**
   * Registers a listener told after each write that changed the point, and returns the function
   * that removes it.
   */
  readonly subscribe: (onChange: () => void) => () => void;
  /** Sets the point the cursor is on, or null when it left. A write of the held point tells nobody. */
  readonly write: (point: ElevationPoint | null) => void;
}

/** createProfileHover builds a {@link ProfileHover} that holds no point. */
export const createProfileHover = (): ProfileHover => {
  const listeners = new Set<() => void>();
  let held: ElevationPoint | null = null;

  return {
    read: () => held,
    subscribe: (onChange) => {
      listeners.add(onChange);

      return () => {
        listeners.delete(onChange);
      };
    },
    write: (point) => {
      if (point === held) {
        return;
      }

      held = point;
      for (const listener of listeners) {
        listener();
      }
    },
  };
};

/** readNoHoverPoint is a hover's server snapshot: no point, since no pointer is over a profile there. */
export const readNoHoverPoint = (): null => null;
