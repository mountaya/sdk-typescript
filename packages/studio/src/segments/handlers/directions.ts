import { requireOrganizationOwned } from "../../itinerary/handlers/publicationScope.js";
import type { StudioToolDefinition } from "../../viewer/rules/context.js";

/**
 * openDirections opens the turn-by-turn directions modal for one itinerary (optionally scoped to a
 * single segment) by setting the directions target in the UI store. The modal reads the target,
 * asks for the turn-by-turn directions of the in-scope directions-mode segments, and builds a
 * downloadable PDF of the indications. It writes only the UI store (the directions target) and
 * writes nothing the API holds. ctx is the first positional parameter.
 *
 * A personal itinerary produces no printed directions, which are paid output as a file download
 * is, so it is refused with `forbidden` before the target is written
 * ({@link requireOrganizationOwned}).
 */
export const openDirections: StudioToolDefinition<"studio.itinerary.directions.open"> = {
  handler: (ctx, input) => {
    const personal = requireOrganizationOwned(ctx, input.itineraryId, "printed");
    if (personal) {
      return personal;
    }

    ctx.ui.getState().setDirections({
      itineraryId: input.itineraryId,
      segmentId: input.segmentId ?? null,
    });

    return {
      ok: true,
      summary: `Opened the directions dialog for itinerary ${input.itineraryId}.`,
    };
  },
};

/**
 * closeDirections closes the directions modal by clearing the directions target.
 * It writes only the UI store, matching the open path.
 */
export const closeDirections: StudioToolDefinition<"studio.itinerary.directions.close"> = {
  handler: (ctx) => {
    ctx.ui.getState().setDirections(null);

    return { ok: true, summary: "Closed the directions dialog." };
  },
};
