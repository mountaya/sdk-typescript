import type { ItineraryWithDetails, Mountaya } from "@mountaya/client";

import { withItineraryAnalysis } from "../rules/analysis.js";
import type { ItinerarySurface } from "../rules/export.js";

/**
 * fetchItineraryRecord loads one itinerary with its segments + waypoints + geometry.
 * The body is read as the client types it (the client decodes the instants the contract
 * declares, so the type is what arrived); no Zod on the response shape.
 * Each segment's analysis arrays are normalized through withItineraryAnalysis, so a null the
 * wire uses for "not computed" or "not entitled" never leaves this function.
 *
 * A "published" surface asks the API for the last publication; a never-published
 * itinerary then 404s exactly as it does for a visitor, which is what lets a caller
 * distinguish "nothing is live yet" from "the draft moved on".
 *
 * A module of its own rather than one of `restItineraries.ts`, because two callers need it: the
 * persistence seam, which reaches the itinerary writes as well, and the import adapter, which
 * reads back a confirm the API made and cannot answer again. The import adapter is on the path
 * of every tool bus, `./testing`'s in-memory one among them, and the writes reach a bus only
 * through the persistence it is handed.
 */
export const fetchItineraryRecord = async (
  client: Mountaya,
  itineraryId: string,
  surface?: ItinerarySurface,
): Promise<ItineraryWithDetails> => {
  // The typed query object: an undefined value is omitted, so the draft surface is
  // spelled by absence exactly as it was by the empty query string.
  const body = await client.studio.itineraries.getItinerary({
    itinerary_id: itineraryId,
    query: surface === "published" ? { surface: "published" } : undefined,
  });

  return withItineraryAnalysis(body.data);
};
