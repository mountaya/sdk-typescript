import { type RefObject, useEffect } from "react";

import type { UiStoreApi } from "@mountaya/studio";

import type { StudioDispatchFn } from "../../headless/hooks/useStudioDispatch.js";

/**
 * useViewerActivation activates the read-only surface's configured itinerary through the bus. Two
 * effects rather than one keyed on a dependency it never reads, and neither covers the other:
 *
 * - the id's effect clears the outgoing itinerary the moment a switch starts, so a viewer
 *   reconfigured to other content stops showing the previous one at once;
 * - the record's effect runs again when the read lands, because the activate handler resolves the
 *   itinerary out of the cache rather than from the dispatch: without it the slot stays empty
 *   and the map frames nothing.
 *
 * A null id clears the active slot, which is what a viewer configured with no itinerary wants.
 * Each effect lists the store beside what it activates, since the store is what an activation
 * writes to: one the host replaces under a mounted viewer holds no itinerary until the configured
 * one is activated into it. The dispatch is read through a ref: a new one the host hands down is
 * not a reason to activate again.
 *
 * @param dispatchRef - The studio's dispatch, read when an effect runs.
 * @param store - The UI store the activation writes to.
 * @param itineraryId - The configured itinerary's id, or null for none.
 * @param landed - The id of the configured itinerary's record once its read lands, or null.
 */
export const useViewerActivation = (
  dispatchRef: RefObject<StudioDispatchFn>,
  store: UiStoreApi,
  itineraryId: string | null,
  landed: { readonly id: string } | null | undefined,
): void => {
  useEffect(() => {
    void dispatchRef.current("studio.itinerary.activate", { itineraryId });
    // oxlint-disable-next-line mountaya/no-extra-effect-deps -- the store is what the dispatch writes to, through the context.
  }, [store, dispatchRef, itineraryId]);

  useEffect(() => {
    if (!landed) {
      return;
    }

    void dispatchRef.current("studio.itinerary.activate", { itineraryId: landed.id });
    // oxlint-disable-next-line mountaya/no-extra-effect-deps -- the store is what the dispatch writes to, through the context.
  }, [store, dispatchRef, landed]);
};
