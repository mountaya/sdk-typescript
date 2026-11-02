import { useCallback } from "react";

import { extractPoint } from "@mountaya/elements/geo";
import { DEFAULT_WAYPOINT_COLOR, DEFAULT_WAYPOINT_ICON } from "@mountaya/elements/icons";
import type { ItineraryViewSource, ToolResult } from "@mountaya/studio";

/**
 * One saved waypoint, named through the published view source rather than through the wire
 * alias: the contract for a waypoint lives in `@mountaya/client`, and this entry deliberately
 * does not publish a second spelling of it.
 */
type SavedWaypoint = ItineraryViewSource["waypoints"][number];

import { useStudioDispatchUnsafe } from "./useStudioDispatchUnsafe.js";

/**
 * BeginWaypointEdit arms the placement session that REPOSITIONS one saved waypoint: the next
 * click on the map moves the existing marker rather than dropping a fresh one.
 *
 * Resolves to the dispatch's `ToolResult`, so a caller that words a refusal has one to word.
 */
export type BeginWaypointEdit = (waypoint: SavedWaypoint) => Promise<ToolResult>;

/**
 * useBeginWaypointEdit is the ONE assembler of the waypoint move session's begin payload, so
 * every surface that opens one (a row's body click, its "Move on map" item, a click on the
 * marker itself) arms the engine with byte-identical arguments.
 *
 * The session is seeded with the waypoint's CURRENT colour, icon, name and coordinate, so the
 * marker the user drags is the one they already have rather than a default that silently
 * recolours it on save. The payload carries no copy of the saved waypoint: the open itinerary
 * holds it while the edit is open, so a cancel has nothing to put back.
 *
 * The coordinate is read off the waypoint's own geometry rather than passed in, because a
 * caller holding the waypoint already holds it and a second parameter is a second thing to get
 * wrong. It is the geometry's first point, read by `extractPoint`: a waypoint arrives as a
 * collection of one point, and a bare point is read the same way. A waypoint whose geometry
 * carries no point, or one whose longitude and latitude are not two finite numbers, opens
 * unplaced, which is the honest state: the next click places it.
 *
 * The payload is assembled inside the promise, so a throw on the way to the dispatch is a
 * rejection the caller handles and never an error out of a click handler.
 *
 * @returns The {@link BeginWaypointEdit} callback, one function for the caller's life.
 */
export const useBeginWaypointEdit = (): BeginWaypointEdit => {
  // Through the untyped dispatch, because the saved icon is the wire's vocabulary and the begin
  // takes a user's: a waypoint stating an endpoint glyph (`flag-start`, `flag-end`) is refused by
  // the begin's own schema with `invalid-input`, which is the answer a caller words.
  const { dispatch } = useStudioDispatchUnsafe();

  return useCallback(
    async (waypoint: SavedWaypoint) => {
      // The seed is the pair of the geometry's first point, read out here and not by the engine.
      const [longitude, latitude] = extractPoint(waypoint.geojson)?.coordinates ?? [];
      const placed =
        typeof longitude === "number" &&
        typeof latitude === "number" &&
        Number.isFinite(longitude) &&
        Number.isFinite(latitude);

      return dispatch("studio.itinerary.waypoint.editBegin", {
        initialColor: waypoint.color ?? DEFAULT_WAYPOINT_COLOR,
        initialIcon: waypoint.icon ?? DEFAULT_WAYPOINT_ICON,
        initialLngLat: placed ? [longitude, latitude] : null,
        initialName: waypoint.name ?? "",
        intent: "update",
        mode: "point",
        waypointId: waypoint.id,
      });
    },
    [dispatch],
  );
};
