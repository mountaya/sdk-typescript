import { failureFromThrown } from "../../bus/rules/handlerErrors.js";
import { selectImportSession } from "../../chrome/stores/uiStore.js";
import { resolveActivityId } from "../../data/handlers/activityResolve.js";
import { persistItineraryDraft } from "../../edit/handlers/draftCommit.js";
import { guardDraftCommit } from "../../edit/handlers/editLock.js";
import { displayNameSchema } from "../../edit/rules/draftMetadata.js";
import type { StudioToolDefinition } from "../../viewer/rules/context.js";
import { requireWritableScope } from "../../viewer/rules/scope.js";
import { holdDuringPreview } from "../rules/draftSurface.js";
import { type ImportSubmissionStatus, misnamedDraftWaypoints } from "../rules/import.js";
import { optionChange, previewAgain, requireImportSession, standDraft } from "./itineraryImport.js";

/**
 * setActivity sets the activity override on the open import session; null clears it, so the
 * preview resolves the source's best-effort activity. An activity the catalog does not hold is
 * refused before anything is stored.
 *
 * The activity scopes routing, so a change RESHAPES rather than erases: it writes the new
 * activity onto the session, then previews again from the RETAINED file under it,
 * replacing only the segment list so every segment routes again under the new activity. The
 * name, the granularity and the privacy on the session stay as they are. That preview is
 * `previewAgain`'s: sent once the options have stopped changing, in place of the one in flight,
 * through the one submitPreview path. It rebuilds the draft from scratch, so a per-segment edit
 * made before the change is discarded, the same trade the granularity toggle makes.
 *
 * It records the activity for the first preview and previews nothing while the activity is null
 * (nothing to route under), while nothing has been submitted (no file), or
 * where the bus seam is absent (a render-free test). It never erases the upload.
 *
 * Whether a value previews is `optionChange`'s rule. An activity the session and the draft on
 * screen already say answers `ok` and writes nothing, so a preview the session waits on goes on;
 * the draft's own activity picked back is written and previews nothing, ending a preview still
 * pending for the one it replaces; the activity the session holds while the draft was built for
 * another (a refused preview) previews again, as a retry. A null activity is only ever recorded.
 */
export const setActivity: StudioToolDefinition<"studio.itinerary.import.setActivity"> = {
  handler: async (ctx, input) => {
    const closed = requireImportSession(ctx, "set import activity");
    if (closed) {
      return closed;
    }

    // Resolve to a catalog id first, exactly as the suggest twin does: an
    // unresolvable activity stored unchecked re-runs the whole preview under a
    // value nothing downstream can route with.
    let activityId = input.activityId;
    if (activityId !== null) {
      const resolved = resolveActivityId(ctx, activityId);
      if ("failure" in resolved) {
        return resolved.failure;
      }

      activityId = resolved.id;
    }

    // Compared once resolved, so a slug naming the activity the session holds is that activity.
    const held = selectImportSession(ctx.ui.getState());
    const change = held
      ? optionChange(held, { activityId, granularity: held.granularity })
      : "preview";
    if (change === "nothing") {
      return {
        ok: true,
        summary: activityId
          ? `The import activity is already ${activityId}.`
          : "The import activity override is already cleared.",
      };
    }

    const ui = ctx.ui.getState();
    ui.setImportActivity(activityId);

    if (activityId !== null && change === "draft") {
      standDraft(ctx);

      return {
        ok: true,
        summary: `Set the import activity to ${activityId}, which the staged draft is built for.`,
      };
    }

    const session = selectImportSession(ctx.ui.getState());
    // Preview again from the retained source under the NEW activity so the upload survives the
    // change and every segment routes again: the held File handle and the session's
    // name/granularity/privacy are kept (submitPreview never touches them), and only the
    // segment list is replaced. A null activity has no profile to route under, so it just
    // records the choice.
    if (activityId !== null && session?.file && ctx.bus) {
      return previewAgain(ctx, ctx.bus);
    }

    return {
      ok: true,
      summary: activityId
        ? `Set the import activity to ${activityId}.`
        : "Cleared the import activity override.",
    };
  },
};

/**
 * setName sets the editable itinerary name on the open import session. The name does not affect
 * what the preview resolves, so it leaves the preview and the draft untouched (no new preview, no
 * map teardown). It is stored unvalidated: the confirm enforces the 2–30 character rule at submit
 * time, so the field can hold an in-progress value.
 */
export const setName: StudioToolDefinition<"studio.itinerary.import.setName"> = {
  handler: (ctx, input) => {
    const closed = requireImportSession(ctx, "set import name");
    if (closed) {
      return closed;
    }

    ctx.ui.getState().setImportName(input.name);

    return { ok: true, summary: "Set the import itinerary name." };
  },
};

/**
 * setOrganization sets the organization that will own the imported itinerary on the open import
 * session (null lets the server default to the authenticated user's organization). Like the name
 * and the privacy, the owner does not change what the preview resolves, so it leaves the preview
 * and the draft untouched (no new preview, no map teardown); the next preview reads it off the
 * session and the confirm persists under it. The shell's OrganizationSelect drives it.
 */
export const setOrganization: StudioToolDefinition<"studio.itinerary.import.setOrganization"> = {
  handler: (ctx, input) => {
    const closed = requireImportSession(ctx, "set import organization");
    if (closed) {
      return closed;
    }

    // A scope that takes no itinerary is refused here, before the session names it, so the
    // form never shows an owner its commit would be refused for.
    const refused = requireWritableScope(ctx, "itinerary", input.organizationId);
    if (refused) {
      return refused;
    }

    ctx.ui.getState().setImportOrganization(input.organizationId);

    return { ok: true, summary: "Set the import owning organization." };
  },
};

/**
 * setPrivate sets whether the confirm persists the imported itinerary as private,
 * on the open import session. Like the name, it does not affect what the preview
 * resolves, so it leaves the preview + draft untouched (no re-preview, no map
 * teardown); the confirm reads the flag at submit time.
 */
export const setPrivate: StudioToolDefinition<"studio.itinerary.import.setPrivate"> = {
  handler: (ctx, input) => {
    const closed = requireImportSession(ctx, "set import privacy");
    if (closed) {
      return closed;
    }

    ctx.ui.getState().setImportPrivate(input.isPrivate);

    return { ok: true, summary: `Set the import itinerary privacy to ${input.isPrivate}.` };
  },
};

/**
 * setCollections sets which collections the imported itinerary will be added to on
 * the open import session. Like the name + privacy + owner, it does not change what
 * the preview resolves, so it leaves the preview + draft untouched (no re-preview,
 * no map teardown); the confirm attaches the chosen collections after the create
 * lands. The shell's collection picker drives it.
 */
export const setCollections: StudioToolDefinition<"studio.itinerary.import.setCollections"> = {
  handler: (ctx, input) => {
    const closed = requireImportSession(ctx, "set import collections");
    if (closed) {
      return closed;
    }

    ctx.ui.getState().setImportCollections(input.collectionIds);

    return { ok: true, summary: "Set the import itinerary collections." };
  },
};

/**
 * confirm persists the reviewed import draft as an itinerary through
 * {@link persistItineraryDraft}, whose docblock states what a commit settles once the create
 * lands: the session it was sent for, the editor, the map preview, the url (`creating`
 * cleared), the caches and the chosen collections. A failed attach never fails the import: it
 * is answered in `failedCollectionIds`.
 *
 * It refuses without a request when the api seam is absent (`no-api`), when no session carries a
 * draft (`no-session`), while a preview of a changed option is pending, settling or out
 * (`conflict`: the draft on the session is the one that preview replaces, so it is confirmed once
 * the preview lands, or fails and leaves it standing), while a confirm of the session is out
 * (`conflict`), when the owner the session names takes no itinerary
 * ({@link requireWritableScope}), and when the name is
 * not 2–30 characters, a point of interest is unnamed or no activity is resolved
 * (`invalid-input`). Otherwise it marks the session `confirming` and posts the draft, projected
 * to the wire confirm params. On failure it writes the error on the session and answers the
 * failure.
 *
 * An edit armed on the draft ends with the draft. While the create is out the editor and the
 * session are held: a segment, waypoint or zone edit begin and a split pick answer
 * `edit-in-progress: create`, and a back, a discard, another preview and an open of another
 * surface answer `conflict`. So the itinerary created always takes the editor as it lands.
 *
 * The `confirming` mark is the confirm's own request, and a failure is written on the session
 * while it still carries that mark.
 */
export const confirm: StudioToolDefinition<"studio.itinerary.import.confirm"> = {
  handler: async (ctx, _input) => {
    if (!ctx.api) {
      return { code: "no-api", error: "import confirm: no persistence seam", ok: false };
    }

    const session = selectImportSession(ctx.ui.getState());
    if (!session?.draft) {
      return { code: "no-session", error: "import confirm: no import draft", ok: false };
    }

    // The session already holds the changed options and the draft still holds the ones before
    // them: created now, the itinerary would carry an activity or a segmentation the reader has
    // already changed away from. The preview decides, and either lands the draft to confirm or
    // fails and leaves this one standing.
    const replaced = holdDuringPreview(ctx, "import", "import confirm");
    if (replaced) {
      return replaced;
    }

    // One confirm at a time. The request creates the itinerary, so a second one sent while the
    // first is out would create it twice, or meet the first's name as a conflict.
    if (session.status.kind === "confirming") {
      return {
        code: "conflict",
        error: "import confirm: a confirm of this import is already in flight",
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
        error: "import confirm: the itinerary name must be 2 to 30 characters",
        ok: false,
      };
    }

    // A point of interest always carries a name and the API refuses the whole import
    // over one that does not, so a draft waypoint the user left unnamed is refused
    // here, naming the reason, rather than there.
    if (misnamedDraftWaypoints(session.draft).length > 0) {
      return {
        code: "invalid-input",
        error:
          "import confirm: every point of interest needs a name, and every waypoint name is 2 to 30 characters",
        ok: false,
      };
    }

    // The resolved activity rides on the DRAFT (previewToDraft seeds it from the
    // preview, which already honored any user override); the session's own
    // activityId is only the pre-preview override hint. Read the draft's first,
    // falling back to the session override, so a confirm never persists without
    // the activity the preview resolved.
    const activityId = session.draft.activityId ?? session.activityId;
    if (!activityId) {
      return {
        code: "invalid-input",
        error:
          "import confirm: no resolved activity; set one with studio.itinerary.import.setActivity",
        ok: false,
      };
    }

    // The mark is this confirm's own request, the object itself, as the preview's is: the store
    // keeps the status it is handed until something else writes one, so a session that still
    // carries it is one that still waits on this confirm.
    const confirming: ImportSubmissionStatus = { kind: "confirming" };
    ctx.ui.getState().setImportStatus(confirming);
    const waitsOnConfirm = (): boolean =>
      selectImportSession(ctx.ui.getState())?.status === confirming;

    try {
      // The shared commit holds the session while it posts the draft, then closes it, tears the
      // surface down, activates the created itinerary, navigates to it and attaches the
      // collections best-effort. The suggest commit runs the same sequence, so the two flows
      // persist a draft one way.
      const { failedCollectionIds, itineraryId } = await persistItineraryDraft(ctx, {
        activityId,
        collectionIds: session.collectionIds,
        draft: session.draft,
        // The privacy flag rides on the session (the shell's Switch writes it,
        // seeded to the create flow's private default); thread it so a confirm
        // persists the visibility the user chose rather than a hardcoded value.
        isPrivate: session.isPrivate,
        name: name.data,
        // The owning org rides on the session (the shell's OrganizationSelect
        // writes it); thread it so the import persists under the chosen owner.
        organizationId: session.organizationId,
        session: "import",
      });

      // The itinerary is created, cached and active, so the import lands in the editor with no
      // open after it. One saved that nothing names opened nothing, and shows in the listings.
      return {
        data: { failedCollectionIds, itineraryId },
        ok: true,
        summary:
          itineraryId === ""
            ? "Imported the itinerary. Its answer could not be given again, so the itinerary listings are read again and it shows once they answer. It was not opened."
            : `Imported itinerary ${itineraryId} and opened it in the editor.`,
      };
    } catch (error) {
      const failure = failureFromThrown(error);

      // The session message is what the staging step renders, so it carries the API's own
      // sentence when the throw brought one, as the preview step's does: a name another
      // itinerary carries is refused in words a reader can act on, where the technical line
      // names an operation and a status. That line stays on the result's `error`.
      //
      // Confirm recomputes every segment's metrics, so it overruns its budget the
      // same way preview does and the step answers it the same way.
      //
      // The error is written on the session that still waits on this confirm and on no other:
      // a file previewed since, or a session opened in its place, never sent it.
      if (waitsOnConfirm()) {
        ctx.ui.getState().setImportStatus({
          kind: "error",
          message: failure.detail ?? failure.error,
          reason: failure.code === "timeout" ? "timeout" : undefined,
        });
      }

      return failure;
    }
  },
};
