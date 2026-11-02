import { guardNoActiveDraft } from "../../data/handlers/mutationSink.js";
import { invalidateLanded } from "../../data/rules/cache.js";
import { settleLanded } from "../../edit/handlers/draftCommit.js";
import { isContiguousRun } from "../../segments/rules/chain.js";
import type { StudioToolDefinition } from "../../viewer/rules/context.js";
import { requireWritableScope } from "../../viewer/rules/scope.js";

/**
 * duplicateItinerary copies an itinerary (a contiguous run of its segments plus any subset of
 * its waypoints) into a new one, optionally in another organization the caller can write to.
 *
 * It is a PURE copy: the stored geometry and metrics are reused verbatim and nothing
 * is re-routed, so a duplicate is exact and costs no routing. The copy is always
 * private, never carries the source's share link, and starts unpublished; a source
 * group carries over only when at least two of its members were kept.
 *
 * The segment selection must be one unbroken run of the source's chain, which is what
 * keeps the copy a connected route: trimming from either end is allowed, dropping an
 * interior segment is not. Waypoints are standalone markers, so any subset is valid: one
 * outside the kept segments' span simply lands in the copy unvisited.
 *
 * A list left out is the whole source, however long: an omitted `segmentIds` copies every
 * segment and an omitted `waypointIds` every waypoint, and neither is sent. An empty
 * `waypointIds` is sent as it is and copies no waypoint, which is why a caller keeping none
 * says so rather than leaving the list out.
 *
 * It is persisted-itinerary-only: with an import or suggestion draft open it refuses
 * as `draft-open`. A proposal has never been saved, so there is no stored itinerary
 * to copy from and no segment ids the copy endpoint would recognise, and copying the
 * itinerary sitting behind the draft is not what "duplicate this" meant.
 *
 * It carries NO confirmation: nothing is destroyed, and the form that raises it is
 * already the deliberate step. It persists, so it needs the api seam. ctx is the first
 * positional parameter.
 *
 * A scope that takes no itinerary ({@link requireWritableScope}) is refused before
 * anything is written: an organization whose agreement does not include Map Studio answers
 * `upgrade-required`.
 *
 * A copy the API made and could not answer again, that nothing names, is saved all the same: the
 * form closes, every itinerary listing is marked stale and the itinerary tiles are asked for
 * again, and the verb answers `ok` with an empty `itineraryId`. It is never sent again.
 */
export const duplicateItinerary: StudioToolDefinition<"studio.itinerary.duplicate"> = {
  handler: async (ctx, input) => {
    const drafting = guardNoActiveDraft(ctx, "duplicate itinerary");
    if (drafting) {
      return drafting;
    }

    const refused = requireWritableScope(ctx, "itinerary", input.organizationId);
    if (refused) {
      return refused;
    }

    if (!ctx.api) {
      return { code: "no-api", error: "duplicate itinerary: no persistence seam", ok: false };
    }

    // The chain is only in the store for the OPEN itinerary; when the source is that
    // itinerary the run is checked here, so an impossible selection is answered
    // instantly instead of costing a round-trip. For any other source the server's
    // own check is the authority.
    const active = ctx.ui.getState().activeItinerary;
    if (
      input.segmentIds !== undefined &&
      active?.id === input.itineraryId &&
      !isContiguousRun(active.segments, input.segmentIds)
    ) {
      return {
        code: "invalid-input",
        error:
          "duplicate itinerary: the chosen segments must form an unbroken run of the itinerary's chain",
        ok: false,
      };
    }

    // A named selection holds one segment at least, which the boundary schema already
    // guarantees; an empty list read here would copy nothing a caller asked for.
    if (input.segmentIds?.length === 0) {
      return {
        code: "invalid-input",
        error: "duplicate itinerary: at least one segment is required",
        ok: false,
      };
    }

    const api = ctx.api;

    // A list left out is left out of the body, never sent empty: the API reads an absent list
    // as the whole source, and an empty one as none.
    const copy = await api.persistence.duplicateItinerary(input.itineraryId, {
      name: input.name,
      organization_id: input.organizationId,
      segment_ids: input.segmentIds,
      waypoint_ids: input.waypointIds,
    });

    if (copy === null) {
      // The copy was saved and nothing names it. The form closes, so its confirm cannot copy it a
      // second time, and the listings and the tiles are read again, so it shows once they answer.
      ctx.ui.getState().setItineraryDuplicate(null);
      settleLanded(() => ctx.map?.refreshItineraryTiles());
      await invalidateLanded(api.cache, { kind: "itineraries" });

      return { data: { itineraryId: "" }, ok: true, summary: DUPLICATED_UNNAMED };
    }

    // Seed the copy's detail cache so opening it is instant, and invalidate every
    // itinerary listing so it appears in the tree. The SOURCE is untouched, so its
    // own cache entry and the open editor are deliberately left alone: duplicating
    // must never disturb the itinerary the user is working on.
    // The copy exists: a cache that fails here fails nothing of it, and the form still closes,
    // so a retry does not copy it twice.
    settleLanded(() => api.cache.set({ id: copy.id, kind: "itinerary" }, copy));
    // Not awaited, and never rejecting: the copy exists, whatever the cache makes of it.
    void invalidateLanded(api.cache, { kind: "itineraries" });

    ctx.ui.getState().setItineraryDuplicate(null);

    return {
      data: { itineraryId: copy.id },
      ok: true,
      summary: `Duplicated itinerary ${input.itineraryId} as “${copy.name}”.`,
    };
  },
};

/**
 * DUPLICATED_UNNAMED is the summary of a copy the API made and could not answer again, whose
 * itinerary nothing names.
 */
const DUPLICATED_UNNAMED =
  "Duplicated the itinerary. Its answer could not be given again, so the itinerary listings are read again and the copy shows once they answer.";

/**
 * openDuplicate opens the duplicate form for an itinerary. It persists nothing: the form's
 * confirm dispatches {@link duplicateItinerary}, which is what writes.
 *
 * It refuses with an open draft for the same reason the verb behind it does: the form
 * lists the segments and waypoints of the itinerary in the store, which is the
 * proposal, while the copy would be made from the persisted rows. Refusing at the
 * click is the only place that mismatch can be stated honestly.
 *
 * Hidden from the LLM manifest: a form is a human surface. The agent expresses the same
 * intent directly through the duplicate verb, which needs no dialog. ctx is the first
 * positional parameter.
 */
export const openDuplicate: StudioToolDefinition<"studio.itinerary.duplicate.open"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    const drafting = guardNoActiveDraft(ctx, "open the duplicate form");
    if (drafting) {
      return drafting;
    }

    ctx.ui.getState().setItineraryDuplicate({ itineraryId: input.itineraryId });

    return { ok: true, summary: `Opened the duplicate form for itinerary ${input.itineraryId}.` };
  },
};

/**
 * closeDuplicate closes the duplicate form without copying anything. A no-op when no
 * form is open, so any teardown site can call it defensively.
 *
 * Hidden from the LLM manifest alongside its open. ctx is the first positional
 * parameter.
 */
export const closeDuplicate: StudioToolDefinition<"studio.itinerary.duplicate.close"> = {
  agentHidden: true,
  handler: (ctx) => {
    ctx.ui.getState().setItineraryDuplicate(null);

    return { ok: true, summary: "Closed the duplicate form." };
  },
};
