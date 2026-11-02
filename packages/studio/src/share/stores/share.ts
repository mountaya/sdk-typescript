import type { StateCreator } from "zustand/vanilla";

import type { ShareLinkTarget } from "../rules/link.js";

/**
 * ShareSliceState is the open share-link modal slot.
 */
export interface ShareSliceState {
  /**
   * share is the resource the share-link modal is open for, an itinerary or a collection, or
   * null while the modal is closed. It holds only that pointer: the modal mints (and rotates)
   * the share token through the REST layer and keeps it in its own local state. Set only through
   * the tool bus, like every other UiAction.
   */
  share: ShareLinkTarget | null;
}

/**
 * ShareSliceActions is the whole-slot setter that drives the share-link modal,
 * reached only through the tool bus.
 */
export interface ShareSliceActions {
  /**
   * setShare opens the share-link modal for the given resource, or closes it when passed null.
   * The whole-slot setter the open/close tools drive; the modal has no narrower fields in the
   * store (its token lives in the surface's local state), so this is the slice's only action.
   */
  setShare: (share: ShareLinkTarget | null) => void;
}

/**
 * shareInitialState seeds the share-link modal slot closed.
 */
export const shareInitialState: ShareSliceState = {
  share: null,
};

/**
 * createShareSlice builds the share-link modal action. The single whole-slot setter
 * opens the modal for an itinerary or a collection or closes it, mirroring the embed slice's
 * open/close shape without any of the wizard-progress fields (the share modal keeps
 * its minted token in its own local state, not the store).
 */
export const createShareSlice: StateCreator<
  ShareSliceState & ShareSliceActions,
  [],
  [],
  ShareSliceActions
> = (set) => ({
  setShare: (share) => set({ share }),
});

/**
 * selectShare is the resource the share-link modal is open for, or null when it is closed.
 * The mount-guard selector the share modal reads to decide whether to render at all:
 * narrow so the guard re-renders only on the open/close flip, mirroring selectEmbed.
 */
export const selectShare = (state: ShareSliceState): ShareLinkTarget | null => state.share;
