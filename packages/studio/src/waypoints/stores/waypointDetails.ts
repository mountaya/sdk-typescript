import type { StateCreator } from "zustand/vanilla";

/**
 * WaypointDetailsTarget is the waypoint whose details dialog is open.
 *
 * The id ALONE, on the share slot's precedent: the dialog reads the waypoint itself out of the
 * open itinerary, so a peer's rename or the co-pilot's edit landing while it is open is reflected
 * rather than frozen at the moment of the click, and a waypoint deleted underneath it resolves to
 * nothing and closes.
 */
export interface WaypointDetailsTarget {
  /** waypointId is the waypoint whose details are being read or edited. */
  waypointId: string;
}

/** WaypointDetailsSliceState is the open waypoint-details dialog slot. */
export interface WaypointDetailsSliceState {
  /**
   * waypointDetailsDialog is the open details dialog (null = closed). A pointer rather than a
   * mirror: the dialog's own working copy of the form lives in its local state, because it is
   * abandoned on Cancel and only the Save crosses the bus. Set only through the tool bus, like
   * every other UiAction.
   */
  waypointDetailsDialog: WaypointDetailsTarget | null;
}

/** WaypointDetailsSliceActions is the whole-slot setter the open/close tools drive. */
export interface WaypointDetailsSliceActions {
  /**
   * setWaypointDetailsDialog opens the details dialog on a waypoint, or closes it when passed null.
   * The slice's only action, mirroring the share slot: the dialog has no narrower fields here.
   */
  setWaypointDetailsDialog: (target: WaypointDetailsTarget | null) => void;
}

/** waypointDetailsInitialState seeds the details dialog closed. */
export const waypointDetailsInitialState: WaypointDetailsSliceState = {
  waypointDetailsDialog: null,
};

/**
 * createWaypointDetailsSlice builds the details dialog action: one whole-slot setter that opens it
 * on a waypoint or closes it, on the share slice's shape.
 */
export const createWaypointDetailsSlice: StateCreator<
  WaypointDetailsSliceState & WaypointDetailsSliceActions,
  [],
  [],
  WaypointDetailsSliceActions
> = (set) => ({
  setWaypointDetailsDialog: (waypointDetailsDialog) => set({ waypointDetailsDialog }),
});

/**
 * selectWaypointDetails is the open details dialog, or null when it is closed.
 *
 * The mount-guard selector the dialog reads to decide whether to render at all, narrow so the guard
 * re-renders on the open/close flip rather than on every itinerary mutation, mirroring selectShare.
 */
export const selectWaypointDetails = (
  state: WaypointDetailsSliceState,
): WaypointDetailsTarget | null => state.waypointDetailsDialog;
