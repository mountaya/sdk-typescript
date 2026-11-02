import type { ItineraryWithDetails } from "@mountaya/client";

import type { StudioApi, StudioToolContext } from "../../viewer/rules/context.js";
import { isOlderItinerary } from "../rules/itineraryEcho.js";

/**
 * installItineraryEcho mirrors the itinerary a chain or a group write answered with into the open
 * editor and the detail cache, unless the editor already shows a later copy.
 *
 * Those writes answer with the whole itinerary as it stood when they were applied, and a second
 * write's read-back can land first. An echo older than the view ({@link isOlderItinerary}) is
 * installed nowhere: over the view it would roll back a change the reader has seen, and over the
 * cache it would hand that rollback to the next reader. The detail query is evicted in its place,
 * so the next read settles what neither copy holds whole.
 *
 * The store is written only while `itineraryId` is the itinerary open in the editor. The cache is
 * seeded either way, since a later open reads it.
 *
 * @returns Whether the echo was installed.
 */
export const installItineraryEcho = (
  ctx: StudioToolContext,
  api: StudioApi,
  itineraryId: string,
  itinerary: ItineraryWithDetails,
): boolean => {
  const key = { id: itineraryId, kind: "itinerary" } as const;
  const view = ctx.ui.getState().activeItinerary;
  const open = view?.id === itineraryId ? view : null;

  if (open && isOlderItinerary(itinerary, open)) {
    // Best effort: the write is saved, and an eviction that fails says nothing about it.
    void api.cache.invalidate(key).catch(() => {});

    return false;
  }

  if (open) {
    ctx.ui.getState().setActiveItinerary(itinerary);
  }

  api.cache.set(key, itinerary);

  return true;
};
