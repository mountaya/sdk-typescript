import { useMemo } from "react";

import type { ItineraryWaypoint } from "@mountaya/elements/data";
import { substituteLiveWaypoint } from "@mountaya/studio";

import { useUiStore } from "./useUiStore.js";

/**
 * useLiveAwareWaypoints answers the waypoints an itinerary shows with the one being edited as its
 * draft stands, the twin of `useLiveAwareSegments`: the elevation profile's marks and the waypoint
 * list follow a move, a rename, a restyle and every undo and redo, live, rather than waiting for
 * the save.
 *
 * It reads the session's draft by reference, which changes on each change to it and on nothing
 * else, so a profile memoised on the array computes again only then.
 *
 * @param waypoints The waypoints as they are saved.
 * @param itineraryId The itinerary they belong to, which a created draft is filed under.
 */
export const useLiveAwareWaypoints = (
  waypoints: ItineraryWaypoint[],
  itineraryId: string,
): ItineraryWaypoint[] => {
  const draft = useUiStore((state) => state.waypointEditSession?.draft ?? null);
  const intent = useUiStore((state) => state.waypointEditSession?.intent ?? null);
  const waypointId = useUiStore((state) => state.waypointEditSession?.waypointId ?? null);

  return useMemo(
    () =>
      substituteLiveWaypoint(
        waypoints,
        draft === null || intent === null || waypointId === null
          ? null
          : { draft, intent, waypointId },
        itineraryId,
      ),
    [draft, intent, itineraryId, waypointId, waypoints],
  );
};
