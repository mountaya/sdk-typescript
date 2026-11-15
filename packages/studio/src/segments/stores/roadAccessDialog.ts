import * as z from "zod";
import type { StateCreator } from "zustand/vanilla";

import { ROAD_ACCESS_KINDS } from "@mountaya/elements/data";

/**
 * roadAccessDialogTargetSchema is the restricted stretch the road-access dialog tells about: its
 * kind, and the segment and the itinerary it lies on, as the tiles state them on the stretch's
 * icon.
 */
export const roadAccessDialogTargetSchema = z.object({
  itineraryId: z.string(),
  kind: z.enum(ROAD_ACCESS_KINDS),
  segmentId: z.string(),
});

/**
 * RoadAccessDialogTarget is the restricted stretch whose dialog is open.
 *
 * The kind is held rather than read back from the itinerary: the tiles state it on the stretch,
 * and the stretch is a piece of the segment's route that no row of the itinerary names. The
 * segment's id is what the dialog names the stretch by, read out of the open itinerary so a
 * rename landing while it is open is reflected.
 */
export type RoadAccessDialogTarget = z.infer<typeof roadAccessDialogTargetSchema>;

/** RoadAccessDialogSliceState is the open road-access dialog slot. */
export interface RoadAccessDialogSliceState {
  /**
   * roadAccessDialog is the open road-access dialog (null = closed). Set only through the tool
   * bus, like every other UiAction.
   */
  roadAccessDialog: RoadAccessDialogTarget | null;
}

/** RoadAccessDialogSliceActions is the whole-slot setter the open and close tools drive. */
export interface RoadAccessDialogSliceActions {
  /** setRoadAccessDialog opens the dialog on a restricted stretch, or closes it on null. */
  setRoadAccessDialog: (target: RoadAccessDialogTarget | null) => void;
}

/** roadAccessDialogInitialState seeds the dialog closed. */
export const roadAccessDialogInitialState: RoadAccessDialogSliceState = {
  roadAccessDialog: null,
};

/**
 * createRoadAccessDialogSlice builds the dialog's one action, on the waypoint details slot's
 * shape: a whole-slot setter that opens it on a stretch or closes it.
 */
export const createRoadAccessDialogSlice: StateCreator<
  RoadAccessDialogSliceState & RoadAccessDialogSliceActions,
  [],
  [],
  RoadAccessDialogSliceActions
> = (set) => ({
  setRoadAccessDialog: (roadAccessDialog) => set({ roadAccessDialog }),
});
