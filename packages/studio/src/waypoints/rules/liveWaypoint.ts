import type { ItineraryWaypoint } from "@mountaya/elements/data";

import { synthesizeDraftWaypoint, type WaypointEditSession } from "../stores/waypointEdit.js";

/**
 * substituteLiveWaypoint answers the waypoints an itinerary shows while one of them is being
 * edited: the saved ones, with the edited one as its draft stands. It is the waypoint twin of
 * `substituteLiveSegment`, so the elevation profile's marks and the waypoint list follow a move,
 * a rename, an icon, a colour and an undo or a redo of any of them, as the map does.
 *
 * - An edit of a saved waypoint shows that waypoint at the draft's point, under its name, icon
 *   and colour. A point the draft has not moved keeps the saved geometry, its elevation included.
 * - A create shows its draft after the saved waypoints, as the row the list draws for it, with no
 *   point until one is placed.
 * - With no session, the waypoints come back as they were handed, the same array.
 *
 * @param waypoints The waypoints as they are saved, in their order.
 * @param session The waypoint session open on the itinerary, or null.
 * @param itineraryId The itinerary a created draft belongs to.
 */
export const substituteLiveWaypoint = (
  waypoints: ItineraryWaypoint[],
  session: Pick<WaypointEditSession, "draft" | "intent" | "waypointId"> | null,
  itineraryId: string,
): ItineraryWaypoint[] => {
  if (session === null) {
    return waypoints;
  }

  const { draft, waypointId } = session;
  const name = draft.name === "" ? null : draft.name;
  const index = waypoints.findIndex((waypoint) => waypoint.id === waypointId);
  const saved = waypoints[index];
  if (saved === undefined) {
    return session.intent === "create"
      ? [
          ...waypoints,
          synthesizeDraftWaypoint({
            draft: { color: draft.color, icon: draft.icon, lngLat: draft.lngLat, name },
            itineraryId,
            waypointId,
          }),
        ]
      : waypoints;
  }

  const savedPoint = saved.geojson?.type === "Point" ? saved.geojson.coordinates : null;
  const moved =
    draft.lngLat !== null &&
    (savedPoint === null || savedPoint[0] !== draft.lngLat[0] || savedPoint[1] !== draft.lngLat[1]);
  const live: ItineraryWaypoint = {
    ...saved,
    color: draft.color,
    geojson:
      moved && draft.lngLat !== null
        ? { coordinates: [draft.lngLat[0], draft.lngLat[1]], type: "Point" }
        : saved.geojson,
    icon: draft.icon,
    name,
  };

  return waypoints.map((waypoint, at) => (at === index ? live : waypoint));
};
