import { useCallback, useRef, useState } from "react";

import { DEFAULT_WAYPOINT_COLOR, DEFAULT_WAYPOINT_ICON } from "@mountaya/elements/icons";
import { fitDisplayName, nextWaypointDefaultName, selectActiveDraft } from "@mountaya/studio";
import type { WaypointSeedStyle } from "@mountaya/studio/handlers";
import { failureAlertFor } from "@mountaya/studio/strings";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStoreApi } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";

/** The sections these words come from: this module's own. */
const SECTIONS = ["contextmenu", "failure", "waypointEditor"] as const;

/**
 * ContextMenuWaypointRequest is one waypoint the right-click menu creates: where, on which
 * itinerary, and the point of interest it is seeded from when one sits under the cursor.
 */
interface ContextMenuWaypointRequest {
  /** The open itinerary the waypoint is added to. */
  readonly itineraryId: string;
  /** The clicked point, `[longitude, latitude]`. */
  readonly lngLat: [number, number];
  /**
   * The point of interest under the cursor, when its category maps to the waypoint vocabulary:
   * its name on the map, or null when it carries none, and the style its category seeds. Null
   * for a plain point.
   */
  readonly poi: { readonly name: string | null; readonly style: WaypointSeedStyle } | null;
}

/**
 * ContextMenuWaypoint is what {@link useStudioContextMenuWaypoint} answers: the create, and
 * whether one is out.
 */
interface ContextMenuWaypoint {
  /**
   * create saves one waypoint through `studio.itinerary.waypoint.create` and resolves once the
   * tool has answered: true when this call ran the create, false when it was refused because an
   * earlier one is still out. It never rejects, as the studio's dispatch does not: a host's bus
   * that rejects is told as a create that did not land.
   */
  readonly create: (request: ContextMenuWaypointRequest) => Promise<boolean>;
  /** creating is true from a press until the create it started has answered. */
  readonly creating: boolean;
}

/**
 * useStudioContextMenuWaypoint is the right-click menu's one-tap waypoint create.
 *
 * A point of interest whose category maps to the waypoint vocabulary seeds a `poi` waypoint with
 * the category's icon and color and a name; anything else is a plain `point` with the defaults
 * and no name. The create commits straight through the one-shot create tool, so no authoring
 * session opens and the map's interactive engine never arms.
 *
 * Two things a menu cannot do for itself are done here:
 *
 * - **One create at a time.** Each create mints its own id, so a second press while the first is
 *   out would save a second waypoint at the same point. It is refused at once, before a render
 *   could disable the button.
 * - **A create that does not land is told on the map alert.** The menu closes on the answer
 *   and has nowhere to hold a message, and a silent close reads as a dead button. The alert
 *   names the create (`contextmenu.createWaypointFailed`) ahead of the failure's reason.
 */
export const useStudioContextMenuWaypoint = (): ContextMenuWaypoint => {
  const { dispatch } = useStudioDispatch();
  const uiStore = useUiStoreApi();
  const words = useStudioScopedStrings(SECTIONS);

  // The ref refuses the second press inside the render the first one started, and the state is
  // what the button shows.
  const creatingRef = useRef(false);
  const [creating, setCreating] = useState(false);

  const create = useCallback(
    async ({ itineraryId, lngLat, poi }: ContextMenuWaypointRequest): Promise<boolean> => {
      if (creatingRef.current) {
        return false;
      }

      creatingRef.current = true;
      setCreating(true);

      const icon = poi?.style.icon ?? DEFAULT_WAYPOINT_ICON;
      // A point of interest is always created with a name: the map feature's own when it has
      // one that makes a name (fitted to the name rule, since a map label can be any length),
      // else the icon's default name, numbered past the waypoints with the same icon of what the
      // waypoint joins: the staged draft that shows, else the open itinerary. A plain point
      // stays unnamed.
      const state = uiStore.getState();
      const joined = selectActiveDraft(state)?.waypoints ?? state.activeItinerary?.waypoints ?? [];
      const name = poi
        ? fitDisplayName(poi.name ?? "") ||
          nextWaypointDefaultName(joined, icon, words.waypointEditor.iconName)
        : "";

      const result = await dispatch("studio.itinerary.waypoint.create", {
        color: poi ? poi.style.color : DEFAULT_WAYPOINT_COLOR,
        icon,
        itineraryId,
        lngLat,
        mode: poi ? "poi" : "point",
        name,
      });
      creatingRef.current = false;
      setCreating(false);

      const alert = failureAlertFor(result, words.contextmenu.createWaypointFailed, words.failure);
      if (alert !== null) {
        void dispatch("studio.alert.show", alert);
      }

      return true;
    },
    [dispatch, uiStore, words],
  );

  return { create, creating };
};
