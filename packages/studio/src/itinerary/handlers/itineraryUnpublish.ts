import type { ToolFailure } from "../../bus/rules/types.js";
import { guardNoActiveDraft } from "../../data/handlers/mutationSink.js";
import { invalidateLanded } from "../../data/rules/cache.js";
import { settleLanded } from "../../edit/handlers/draftCommit.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";

/** unpublishWithoutApi is the refusal a context with no persistence seam is answered. */
const unpublishWithoutApi: ToolFailure = {
  code: "no-api",
  error: "unpublish itinerary: no persistence seam",
  ok: false,
};

/**
 * unpublishRefusal answers what `studio.itinerary.unpublish` refuses before it asks: a draft that
 * shows (`draft-open`), then a context with no persistence seam (`no-api`). It reads state and
 * writes nothing, so it is the verb's precondition and the first thing its handler does once the
 * reader has answered.
 */
const unpublishRefusal = (ctx: StudioToolContext): ToolFailure | null =>
  guardNoActiveDraft(ctx, "unpublish itinerary") ?? (ctx.api ? null : unpublishWithoutApi);

/**
 * unpublishItinerary withdraws the itinerary's publication: the share link and the embed
 * stop serving it, and the draft the editor is reading is untouched. It is the exact
 * inverse of `studio.itinerary.publish` and reads as one (same seam, same cache moves),
 * with one asymmetry that is deliberate.
 *
 * **It checks no locks and no open edit session.** Its twin does, because publishing
 * FREEZES the current content and a held lock is an edit that would be frozen
 * half-finished. Withdrawal freezes nothing: it removes the copy the public sees and
 * leaves every draft entity exactly where it was, so an in-flight edit is no reason to
 * refuse. Restating the publish pre-checks here would refuse a legitimate withdrawal for
 * a state it cannot corrupt, which is a gate on the wrong question.
 *
 * It is persisted-itinerary-only for the same reason its twin is: with an import or
 * suggestion draft open it refuses as `draft-open` rather than acting on the stored
 * itinerary behind the proposal the user is reading. A proposal has no publication, so
 * there is nothing here to withdraw. That refusal and a context with no api seam are
 * refused before the prompt ({@link unpublishRefusal}).
 *
 * Destructive, so it asks first: withdrawal breaks every share link and every embed
 * pointing at the itinerary, and that is not visible from the studio. The confirm policy
 * takes the default `destructive` tone; the copy names the consequence rather than the
 * verb.
 *
 * **It carries an `acknowledgeLabel`, so it confirms exactly as a delete does**: the tick
 * box gates the confirm button, and the tick resets on every reopen. The reversibility
 * argument for a lighter prompt does not hold. What withdrawal destroys is not the
 * itinerary but every REFERENCE to it: each share link handed out and each embed placed
 * on someone else's page goes blank at once, and republishing does not tell any of those
 * readers to come back. That blast radius is invisible from the studio, which is the
 * condition this gate exists for, so it reads the same as `studio.itinerary.delete`.
 *
 * Hidden from the LLM manifest, for the same reason its twin is: deciding what the public
 * may no longer see is an editorial act, and the decision stays the user's. It persists,
 * so it needs the api seam. ctx is the first positional parameter.
 */
export const unpublishItinerary: StudioToolDefinition<"studio.itinerary.unpublish"> = {
  agentHidden: true,
  confirmation: {
    acknowledgeLabel: "confirm.unpublishItineraryAcknowledge",
    confirmLabel: "confirm.unpublish",
    descriptionLabel: "confirm.unpublishItinerary.body",
    titleLabel: "confirm.unpublishItinerary.title",
  },
  handler: async (ctx, input) => {
    // Read again after the prompt: a draft may have opened while the reader was asked.
    const refused = unpublishRefusal(ctx);
    if (refused || !ctx.api) {
      return refused ?? unpublishWithoutApi;
    }

    const api = ctx.api;

    const itinerary = await api.persistence.unpublishItinerary(input.itineraryId);

    if (ctx.ui.getState().activeItinerary?.id === input.itineraryId) {
      ctx.ui.getState().setActiveItinerary(itinerary);
    }

    // The write has landed: a cache that fails here fails nothing of it.
    settleLanded(() => api.cache.set({ id: input.itineraryId, kind: "itinerary" }, itinerary));

    // The write above seeds the DRAFT entry only, and the PUBLISHED entry is exactly what
    // this withdrawal changed, so it is the key named here, for the same prefix reason
    // spelled out on the publish twin: invalidating the draft key would reach both by
    // prefix and throw away the authoritative payload seeded two lines above.
    //
    // Not awaited, and never rejecting: the write has landed, whatever the cache makes of it.
    void invalidateLanded(api.cache, {
      id: input.itineraryId,
      kind: "itinerary",
      surface: "published",
    });

    return { ok: true, summary: `Unpublished itinerary ${input.itineraryId}.` };
  },
  precondition: (ctx) => unpublishRefusal(ctx),
  requiresConfirmation: true,
};
