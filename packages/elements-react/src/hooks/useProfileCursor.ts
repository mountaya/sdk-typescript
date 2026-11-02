import { useSyncExternalStore } from "react";

import type { ElevationPoint } from "@mountaya/elements/profile";

import type { ProfileCursor, ProfileCursorStore } from "../elements/stores/profileCursor.js";

/** What a reader with no store subscribes with: it subscribes to nothing and releases nothing. */
const subscribeToNothing = (): (() => void) => releaseNothing;

const releaseNothing = (): void => undefined;

/** The cursor of a reader with no store, and of a server render, where no pointer has moved. */
const noCursor = (): null => null;

/**
 * useProfileCursor reads a profile's cursor for one of the parts that draw it, and renders its
 * caller again when the cursor moves.
 *
 * `store` is `null` for a part that does not follow the cursor now: a disabled profile, a stat
 * strip whose hover card owns the readout, a map nobody asked this element to drive. Such a
 * reader subscribes to nothing, so a scrub costs it no render.
 *
 * @param store The profile's cursor, or `null` to read none.
 * @param points The series the caller draws. A cursor set on another series reads as none, so
 *   no render pairs the previous itinerary's cursor with this one's curve.
 * @returns The cursor, or `null` while none stands on `points`.
 */
export const useProfileCursor = (
  store: ProfileCursorStore | null,
  points: readonly ElevationPoint[],
): ProfileCursor | null => {
  const cursor = useSyncExternalStore(
    store?.subscribe ?? subscribeToNothing,
    store?.get ?? noCursor,
    noCursor,
  );

  return cursor !== null && cursor.points === points ? cursor : null;
};
