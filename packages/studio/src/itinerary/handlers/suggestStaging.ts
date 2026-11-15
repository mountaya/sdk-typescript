import { failureFromThrown } from "../../bus/rules/handlerErrors.js";
import { selectSuggestionSession } from "../../chrome/rules/agentSelectors.js";
import { persistItineraryDraft } from "../../edit/handlers/draftCommit.js";
import { guardDraftCommit, teardownActiveEditSession } from "../../edit/handlers/editLock.js";
import { displayNameSchema } from "../../edit/rules/draftMetadata.js";
import { selectUnsavedWork } from "../../edit/rules/unsavedWork.js";
import type { StudioToolDefinition } from "../../viewer/rules/context.js";
import { requireWritableScope } from "../../viewer/rules/scope.js";
import type { SuggestionStatus } from "../rules/suggest.js";
import { dropDraftSelection } from "./itinerarySelection.js";
import { requireSuggestSession } from "./suggestParams.js";
import { askToDropDraft, endDraftSession, ownsDraftSurface } from "./surfaceOpen.js";

/**
 * setName sets the editable itinerary name on the open suggest session. The name does not
 * affect what a generation resolves, so it leaves the candidates + draft untouched. It is stored
 * unvalidated: the commit gate enforces the 2–30 character rule at submit time, so the field
 * can hold an in-progress value. Mirrors import.setName.
 */
export const setName: StudioToolDefinition<"studio.itinerary.suggest.setName"> = {
  handler: (ctx, input) => {
    const closed = requireSuggestSession(ctx, "set suggestion name");
    if (closed) {
      return closed;
    }

    ctx.ui.getState().setSuggestName(input.name);

    return { ok: true, summary: "Set the suggested itinerary name." };
  },
};

/**
 * setOrganization sets the organization that will own the committed itinerary on the open
 * suggest session (null lets the server default to the authenticated user's organization). Like
 * the name, the owner does not change what a generation resolves, so it leaves the candidates +
 * draft untouched; the commit persists under it. Mirrors import.setOrganization.
 */
export const setOrganization: StudioToolDefinition<"studio.itinerary.suggest.setOrganization"> = {
  handler: (ctx, input) => {
    const closed = requireSuggestSession(ctx, "set suggestion organization");
    if (closed) {
      return closed;
    }

    // A scope that takes no itinerary is refused here, before the session names it, so the
    // form never shows an owner its commit would be refused for.
    const refused = requireWritableScope(ctx, "itinerary", input.organizationId);
    if (refused) {
      return refused;
    }

    ctx.ui.getState().setSuggestOrganization(input.organizationId);

    return { ok: true, summary: "Set the suggested itinerary owning organization." };
  },
};

/**
 * setPrivate sets whether the commit persists the itinerary as private, on the
 * open suggest session. Like the name, it does not affect what a generation
 * resolves; the commit reads the flag at submit time. Mirrors import.setPrivate.
 */
export const setPrivate: StudioToolDefinition<"studio.itinerary.suggest.setPrivate"> = {
  handler: (ctx, input) => {
    const closed = requireSuggestSession(ctx, "set suggestion privacy");
    if (closed) {
      return closed;
    }

    ctx.ui.getState().setSuggestPrivate(input.isPrivate);

    return { ok: true, summary: `Set the suggested itinerary privacy to ${input.isPrivate}.` };
  },
};

/**
 * setCollections sets which collections the committed itinerary will be added to
 * on the open suggest session. Like the name + privacy + owner, it does not change
 * what a generation resolves; the commit attaches the chosen collections after the
 * create lands. Mirrors import.setCollections.
 */
export const setCollections: StudioToolDefinition<"studio.itinerary.suggest.setCollections"> = {
  handler: (ctx, input) => {
    const closed = requireSuggestSession(ctx, "set suggestion collections");
    if (closed) {
      return closed;
    }

    ctx.ui.getState().setSuggestCollections(input.collectionIds);

    return { ok: true, summary: "Set the suggested itinerary collections." };
  },
};

/**
 * commit persists the suggest session's draft as an itinerary, the suggest counterpart of
 * import.confirm, through {@link persistItineraryDraft}, whose docblock states what a commit
 * settles once the create lands (the activation, the best-effort collection attach, the surface
 * teardown and the navigation). It reports the created id and any failed collection attach.
 *
 * It refuses without a request when the api seam is absent (`no-api`), when no session carries a
 * draft (`no-session`), while a request of the session is out (`conflict`), when the owner the
 * session names takes no itinerary ({@link requireWritableScope}), and when the name is
 * not 2–30 characters or no activity is resolved, the draft's falling back to the session's
 * (`invalid-input`), mirroring import.confirm's validation and error shapes. It marks the
 * session `generating` while the request is in flight. The created itinerary opens in VIEW mode
 * (the commit arms no geometry edit), so a suggestion becomes an itinerary in one click. On a
 * throw it marks the session `error` and returns a failure. It persists, so it needs the api
 * seam.
 *
 * As the import's confirm: an edit armed on the draft ends with the draft, and while the create
 * is out the editor and the session are held. An edit begin answers `edit-in-progress: create`,
 * and a back, a discard, a start-from, a pick and an open of another surface answer `conflict`,
 * so the itinerary created always takes the editor as it lands.
 *
 * The `generating` mark is the commit's own request, and a failure is written on the session
 * while it still carries that mark: a parameter's setter replaces it.
 */
export const commit: StudioToolDefinition<"studio.itinerary.suggest.commit"> = {
  handler: async (ctx, _input) => {
    if (!ctx.api) {
      return { code: "no-api", error: "suggest commit: no persistence seam", ok: false };
    }

    const session = selectSuggestionSession(ctx.ui.getState());
    if (!session?.draft) {
      return { code: "no-session", error: "suggest commit: no draft", ok: false };
    }

    // One request of the session at a time. `generating` is the session's mark for a request
    // of its own in flight, this commit's included, and the commit creates the itinerary: a
    // second one sent while the first is out would create it twice, or meet the first's name
    // as a conflict.
    if (session.status.kind === "generating") {
      return {
        code: "conflict",
        error: "suggest commit: a request of this suggest session is already in flight",
        ok: false,
      };
    }

    // Another create out holds the editor the itinerary this one makes would take.
    const createOut = guardDraftCommit(ctx.ui.getState());
    if (createOut) {
      return createOut;
    }

    // The owner the session names may have stopped taking an itinerary since it was set.
    const refused = requireWritableScope(ctx, "itinerary", session.organizationId);
    if (refused) {
      return refused;
    }

    const name = displayNameSchema.safeParse(session.name);
    if (!name.success) {
      return {
        code: "invalid-input",
        error: "suggest commit: the itinerary name must be 2 to 30 characters",
        ok: false,
      };
    }

    // The resolved activity rides on the DRAFT (routedSegmentToDraft seeds it from
    // the session's activity); the session's own activityId is the same source, so
    // read the draft's first and fall back to the session's so a commit never
    // persists without an activity. Mirrors import.confirm.
    const activityId = session.draft.activityId ?? session.activityId;
    if (!activityId) {
      return {
        code: "invalid-input",
        error:
          "suggest commit: no resolved activity; set one with studio.itinerary.suggest.setActivity",
        ok: false,
      };
    }

    // The mark is this commit's own request, the object itself: the store keeps the status it is
    // handed until something else writes one, so a session that still carries it is one that
    // still waits on this commit. A parameter's setter, a later request and a discard each
    // replace it, and what follows writes the status of no session but that one.
    const committing: SuggestionStatus = { kind: "generating" };
    ctx.ui.getState().setSuggestionStatus(committing);
    const waitsOnCommit = (): boolean =>
      selectSuggestionSession(ctx.ui.getState())?.status === committing;

    try {
      const { failedCollectionIds, itineraryId } = await persistItineraryDraft(ctx, {
        activityId,
        collectionIds: session.collectionIds,
        draft: session.draft,
        isPrivate: session.isPrivate,
        name: name.data,
        organizationId: session.organizationId,
        session: "suggest",
      });

      // persistItineraryDraft has created the itinerary, seeded its detail cache, closed the
      // session, activated the itinerary and navigated to it, so no open follows, which would
      // read again what the store holds.
      return {
        data: { failedCollectionIds, itineraryId },
        ok: true,
        summary:
          itineraryId === ""
            ? "Created the itinerary from the suggestion. Its answer could not be given again, so the itinerary listings are read again and it shows once they answer. It was not opened."
            : `Created itinerary ${itineraryId} from the suggestion and opened it in the editor.`,
      };
    } catch (error) {
      const failure = failureFromThrown(error);

      // The session message is what the staging form renders, so it carries the API's own
      // sentence when the throw brought one, and the technical line stays on the result. It is
      // written on the session that still waits on this commit and on no other: one the reader
      // opened in its place, or one a later request marked, never sent it.
      if (waitsOnCommit()) {
        ctx.ui
          .getState()
          .setSuggestionStatus({ kind: "error", message: failure.detail ?? failure.error });
      }

      return failure;
    }
  },
};

/**
 * discard abandons the open suggest session, mirroring `studio.itinerary.import.discard`: it
 * closes the session, and while the suggest surface shows, ends the edit armed on its draft,
 * drops a selection of one of the draft's entities and frees the body slot
 * ({@link endDraftSession}). The map's preview is the suggestion's to drop unless the import
 * surface shows, whose own draft is painted there. The point pick, if armed, leaves with the
 * session. It is the cancel path the shell's close and the co-pilot both route through.
 *
 * While the surface shows a staged draft, or an edit of it is armed, it first asks with the
 * shared unsaved-changes prompt ({@link askToDropDraft}); a decline answers `confirmation-denied`
 * and keeps the draft, any edit of it and the surface. With no confirm seam it goes on, as the
 * embed's non-interactive contract does.
 *
 * While a commit of the draft is out the verb answers `conflict`, before the prompt and again
 * once it is answered ({@link holdDuringDraftCommit}).
 *
 * It writes nothing to the url: the detail keys the open left standing still name what was
 * behind the surface, so the sidenav falls through to the itinerary the reader came from, or to
 * the list when there was none. The co-pilot's session, which takes no surface, is discarded by
 * closing the session alone, with nothing asked: the edit and the selection of the itinerary the
 * reader works on stand, and the surface that shows stays.
 */
export const discard: StudioToolDefinition<"studio.itinerary.suggest.discard"> = {
  handler: async (ctx) => {
    // With no suggest surface open there is nothing of this verb's to abandon, and what
    // follows would end an edit of the open itinerary and close whichever surface stands.
    const closed = requireSuggestSession(ctx, "discard suggestion");
    if (closed) {
      return closed;
    }

    // A draft on screen, and a change made while the suggest surface shows, are the reader's
    // unsaved work. With no surface, whatever is armed is their work on their own itinerary.
    const ui = ctx.ui.getState();
    const unsaved =
      ownsDraftSurface(ctx, "suggest") &&
      (ui.suggestSession?.draft != null || selectUnsavedWork(ui));

    if (unsaved) {
      const kept = await askToDropDraft(
        ctx,
        "suggest",
        "discard suggestion",
        "studio.itinerary.suggest.discard",
        {},
        "discard declined: kept the draft and stayed in the suggest surface",
      );
      if (kept) {
        return kept;
      }
    }

    endDraftSession(ctx, "suggest");

    return { ok: true, summary: "Discarded the suggest surface." };
  },
};

/**
 * clearDraft steps the suggest surface back from its draft-editing mode to the candidate list,
 * keeping the generated candidates + the generation inputs so the user can pick another route.
 * It is the back affordance of the draft editor: where import's back affordance discards the
 * whole surface, suggest's steps back to the candidates one shaped a draft from.
 *
 * It raises the shared unsaved-changes confirm whenever a draft EXISTS (not only when a geometry
 * edit is armed) AND the confirm seam is wired: stepping back drops the whole staging draft
 * (name, route, metadata), so the user is asked before that work is lost, as the router blocker
 * and discard ask. A decline answers `confirmation-denied` and leaves the draft (and any armed
 * edit) intact. On a yes, or with no draft or no seam, it tears any armed engine down, clears
 * the non-persisted map preview (the candidate preview-sync hook paints the selected candidate
 * again reactively once the draft is gone), and clears the draft, the editable name, and the
 * ownership choices (owner, collections; privacy returns to the open default) back to the
 * generation view. The session, candidates, and inputs survive.
 *
 * As the discard: the armed edit, the map's preview and a selection of one of the draft's
 * entities are the suggestion's only while its surface shows ({@link ownsDraftSurface}), and are
 * left alone otherwise.
 *
 * While a commit of the draft is out the verb answers `conflict`, before the prompt and again
 * once it is answered ({@link holdDuringDraftCommit}).
 */
export const clearDraft: StudioToolDefinition<"studio.itinerary.suggest.clearDraft"> = {
  handler: async (ctx) => {
    // As discard: with no suggest surface open the teardown below would end an edit that is
    // not this verb's, with no prompt.
    const closed = requireSuggestSession(ctx, "clear suggestion draft");
    if (closed) {
      return closed;
    }

    const owns = ownsDraftSurface(ctx, "suggest");
    const draft = selectSuggestionSession(ctx.ui.getState())?.draft ?? null;
    const hasDraft = draft !== null;

    // Prompt whenever a draft exists, not only on an armed geometry edit: stepping
    // back to the candidates discards the whole staging draft (name, route,
    // metadata), so it must raise the shared unsaved-changes confirm the one way
    // every leave-an-edit path does when a seam is wired. Only prompt when a seam is
    // wired; absent it (embed, render-free test) proceed so the surface is never
    // wedged.
    if (hasDraft) {
      const kept = await askToDropDraft(
        ctx,
        "suggest",
        "clear suggestion draft",
        "studio.itinerary.suggest.clearDraft",
        {},
        "clear draft declined: kept the draft and stayed in the draft editor",
      );
      if (kept) {
        return kept;
      }
    }

    // Clear the draft surface back to the candidate list: drop the non-persisted
    // overlay (the preview-sync hook re-paints the selected candidate reactively),
    // then clear the draft + the ownership/name choices the draft editor set. The
    // candidates, the seen-seed pool, the selection, and the generation inputs all
    // survive so the user picks another route.
    if (owns) {
      teardownActiveEditSession(ctx);
      ctx.map?.setItineraryPreview(null);
      dropDraftSelection(ctx, draft);
    }

    const ui = ctx.ui.getState();
    ui.setSuggestDraft(null);
    ui.setSuggestName("");
    ui.setSuggestOrganization(null);
    ui.setSuggestCollections([]);
    // Private is what an open seeds. Left as the discarded draft had it, the next candidate
    // staged in this session would be created with a visibility nobody chose for it.
    ui.setSuggestPrivate(true);

    return { ok: true, summary: "Returned to the suggested candidates." };
  },
};
