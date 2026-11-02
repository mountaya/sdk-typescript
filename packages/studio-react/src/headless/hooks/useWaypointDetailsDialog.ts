import { useCallback, useMemo } from "react";

import { useStudioDispatch } from "./useStudioDispatch.js";
import { useUiStore } from "./useUiStore.js";

/**
 * WaypointDetailsDialog is the one seam every surface that can open a place's details uses.
 *
 * `waypointId` is the open dialog's subject, or null when it is closed: the mount guard the
 * dialog itself reads. `open` and `close` go through the bus like every other studio verb.
 */
interface WaypointDetailsDialog {
  readonly close: () => void;
  readonly open: (waypointId: string) => void;
  readonly waypointId: string | null;
}

/**
 * useWaypointDetailsDialog opens, closes and reads the waypoint details dialog.
 *
 * **The dialog's open state is in the STORE rather than in a component, and that is what makes
 * one click on a waypoint mean the same thing everywhere it can be clicked.** The list row, the
 * marker on the map and the mark on the elevation profile are three separate trees, so a
 * `useState` inside the list is reachable from the row's `…` menu and from
 * nowhere else. A slot every surface dispatches at is the same arrangement the share, export and
 * duplicate dialogs use, and it is the only one under which the map can open a dialog
 * the sidenav owns.
 *
 * It is deliberately NOT the studio selection. Selecting a waypoint is what a hover, an agent
 * call and a URL restore all do, and a dialog that opened on every selection would open on all
 * three.
 */
export const useWaypointDetailsDialog = (): WaypointDetailsDialog => {
  const { dispatch } = useStudioDispatch();

  // Narrow: the id alone, so a surface reading this renders again on the open/close flip and
  // on a reopen against a different place, never on an itinerary mutation.
  const waypointId = useUiStore((state) => state.waypointDetailsDialog?.waypointId ?? null);

  const open = useCallback(
    (id: string) => {
      void dispatch("studio.itinerary.waypoint.detailsOpen", { waypointId: id });
    },
    [dispatch],
  );

  const close = useCallback(() => {
    void dispatch("studio.itinerary.waypoint.detailsClose", {});
  }, [dispatch]);

  return useMemo(() => ({ close, open, waypointId }), [close, open, waypointId]);
};
