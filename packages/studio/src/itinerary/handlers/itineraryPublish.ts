import { selectActiveEditEngine } from "../../chrome/rules/agentSelectors.js";
import { collabResourceKey } from "../../collab/stores/collab.js";
import { guardNoActiveDraft } from "../../data/handlers/mutationSink.js";
import { invalidateLanded } from "../../data/rules/cache.js";
import { settleLanded } from "../../edit/handlers/draftCommit.js";
import { collabLockedError, editInProgressError } from "../../edit/handlers/editLock.js";
import type { StudioToolDefinition } from "../../viewer/rules/context.js";
import { requireOrganizationOwned, requirePublishEntitlement } from "./publicationScope.js";

/**
 * publishItinerary freezes the itinerary's current content into the next publication,
 * which is what the share link and the embed then serve. The studio keeps reading and
 * writing the draft, so publishing changes nothing the editor shows: it changes what
 * everyone else sees.
 *
 * Two preconditions are checked locally before the request, because both describe an
 * edit that has not landed yet and publishing one would freeze a half-finished state:
 *
 * - ANY held collaboration lock on the itinerary, a peer's or the local user's alike,
 *   refuses with the holder named. This is deliberately stricter than every other
 *   verb, which allows the holder's own lock: elsewhere the holder is the one editing,
 *   here their own uncommitted edit is exactly the thing that must not be published.
 * - An open local edit session refuses as `edit-in-progress`, so the answer names the
 *   armed engine rather than a generic failure.
 *
 * Both are courtesy pre-checks that avoid a pointless round-trip; the server runs its
 * own lock snapshot and is the authority.
 *
 * A viewer without the `publish` entitlement is refused with `upgrade-required` before either,
 * and after the personal-scope refusal, the order the API asks the same questions in: the
 * organization's agreement does not include Map Publishing, so nothing would be published.
 *
 * It is persisted-itinerary-only: with an import or suggestion draft open it refuses
 * as `draft-open` rather than publishing the stored itinerary behind the proposal the
 * user is reading. A proposal has no publication (it has not been saved once), so
 * there is nothing here to freeze.
 *
 * Hidden from the LLM manifest. Publishing is an editorial act (deciding that what the
 * public sees should now be this), and its preconditions are precisely the ones a model
 * trips over, so the decision stays the user's. It persists, so it needs the api seam.
 * ctx is the first positional parameter.
 */
export const publishItinerary: StudioToolDefinition<"studio.itinerary.publish"> = {
  agentHidden: true,
  handler: async (ctx, input) => {
    const drafting = guardNoActiveDraft(ctx, "publish itinerary");
    if (drafting) {
      return drafting;
    }

    // A personal itinerary produces no published output, so this never reaches the server. A UX
    // and agent-containment gate, not the security boundary: the server refuses the same
    // act on the same fact, and is what actually stops it.
    const personal = requireOrganizationOwned(ctx, input.itineraryId);
    if (personal) {
      return personal;
    }

    const withheld = requirePublishEntitlement(ctx);
    if (withheld) {
      return withheld;
    }

    if (!ctx.api) {
      return { code: "no-api", error: "publish itinerary: no persistence seam", ok: false };
    }

    const state = ctx.ui.getState();

    // A lock held by ANYONE, the publisher included, means an in-flight edit that
    // has not been committed, so publishing it would freeze a half-finished state.
    const resource =
      state.collabByResource[collabResourceKey({ id: input.itineraryId, kind: "itineraries" })];
    const holder = Object.values(resource?.locks ?? {})[0];
    if (holder !== undefined) {
      return collabLockedError(holder);
    }

    const engine = selectActiveEditEngine(state);
    if (engine) {
      return editInProgressError(engine.kind);
    }

    const api = ctx.api;

    const itinerary = await api.persistence.publishItinerary(input.itineraryId);

    if (ctx.ui.getState().activeItinerary?.id === input.itineraryId) {
      ctx.ui.getState().setActiveItinerary(itinerary);
    }

    // The write has landed: a cache that fails here fails nothing of it.
    settleLanded(() => api.cache.set({ id: input.itineraryId, kind: "itinerary" }, itinerary));

    // The write above seeds the DRAFT entry only. The preview wizards read the
    // itinerary's PUBLISHED entry, which this publish is exactly what changes, so
    // it has to be invalidated or a wizard open on the itinerary keeps rendering
    // the pre-publish state (for a first publish, its unpublished panel).
    //
    // The PUBLISHED key is named, not the draft one, and the distinction is load
    // bearing rather than tidiness. Invalidation matches by PREFIX, and the draft
    // key ["itineraries", id] is a prefix of the published ["itineraries", id,
    // "published"], so invalidating the draft key reaches both and throws away
    // the authoritative payload seeded two lines above, costing a redundant refetch
    // of the itinerary the editor is already showing. The published key is not a
    // prefix of the draft one, so naming it invalidates exactly the entry this
    // publish changed and leaves the seed standing.
    //
    // Not awaited, and never rejecting: the write has landed, whatever the cache makes of it.
    void invalidateLanded(api.cache, {
      id: input.itineraryId,
      kind: "itinerary",
      surface: "published",
    });

    return { ok: true, summary: `Published itinerary ${input.itineraryId}.` };
  },
};
