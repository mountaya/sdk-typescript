import { failureFromThrown } from "../../bus/rules/handlerErrors.js";
import type { ToolFailure } from "../../bus/rules/types.js";
import { selectImportSession } from "../../chrome/stores/uiStore.js";
import { teardownActiveEditSession } from "../../edit/handlers/editLock.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";
import { draftSurfaceNames, holdDuringDraftCommit } from "../rules/draftSurface.js";
import { type ImportSubmissionStatus, previewToDraft } from "../rules/import.js";
import { dropDraftSelection } from "./itinerarySelection.js";
import { previewItineraryImport } from "./restItineraryImport.js";
import {
  askToDropDraft,
  endDraftSession,
  leaveForSurface,
  openItinerarySurface,
} from "./surfaceOpen.js";

/**
 * open opens the import shell on a provider, seeding a fresh import session and
 * flipping the studio sidenav body to the import surface. The import surface mounts
 * off the store's open-content slot, and the open writes nothing else: the open itinerary's
 * slot and the url's detail keys (`creating`, `itinerary_id`) stand behind the surface as
 * `studio.itinerary.createOpen` leaves them. A discard is then back on the itinerary the reader
 * came from with no click, and a confirm lands on the itinerary it made.
 *
 * Over the import surface that shows it keeps the session as it is, its file, its preview and its
 * draft included: another source is `setProvider`'s to choose. An import session ends as its
 * surface leaves the screen, so every other open seeds a fresh one. Mounting the surface unbinds
 * a zone the body slot was showing.
 *
 * What the slot was showing is left through {@link leaveForSurface}: a suggestion that shows ends
 * with its session, and a staged draft or an armed edit (a zone's create or reshape, or an edit of
 * the itinerary behind) is asked about first. A decline answers `confirmation-denied` and opens
 * nothing, and a draft whose commit is out answers `conflict`.
 */
export const open: StudioToolDefinition<"studio.itinerary.import.open"> = {
  handler: async (ctx, input) => {
    // Re-opening the import that shows keeps it as it is, as the suggest surface does. Seeding a
    // fresh session would drop the file, the preview and the draft under review with no word,
    // and leave an edit of that draft armed on a segment that no longer exists. A caller that
    // wants another source says so with setProvider.
    const session = selectImportSession(ctx.ui.getState());
    if (session !== null && ctx.ui.getState().openContent === "import") {
      const standing = `The ${draftSurfaceNames.import} surface is already open on ${session.provider}`;

      return {
        data: { seeded: false, shown: false },
        ok: true,
        summary:
          input.provider === undefined || input.provider === session.provider
            ? `${standing}.`
            : `${standing}: switch its source with studio.itinerary.import.setProvider.`,
      };
    }

    const kept = await leaveForSurface(ctx, "studio.itinerary.import.open", "import", input);
    if (kept) {
      return kept;
    }

    ctx.ui.getState().openImport(input.provider ?? "gpx");
    openItinerarySurface(ctx, "import");

    return {
      data: { seeded: true, shown: true },
      ok: true,
      summary: `Opened the ${draftSurfaceNames.import} surface on ${input.provider ?? "gpx"}.`,
    };
  },
};

/**
 * requireImportSession is the gate every verb of an open import starts with: null while an
 * import is open and no commit of its draft is out, the `no-session` refusal while none is open,
 * and the `conflict` refusal while its commit is out ({@link holdDuringDraftCommit}).
 *
 * The store's setters write nothing while the shell is closed, so a verb that answered `ok`
 * there told its caller that a write which went nowhere had worked. A verb aimed at a closed
 * import is an ordering mistake, and the refusal names the verb to call first. A write made
 * while the commit is out reaches no itinerary, since the commit sent the session as it stood.
 *
 * @param verb - The verb's own words for the refusal, as in `import preview`.
 */
export const requireImportSession = (ctx: StudioToolContext, verb: string): ToolFailure | null =>
  selectImportSession(ctx.ui.getState()) === null
    ? {
        code: "no-session",
        error: `${verb}: no import is open; open one with studio.itinerary.import.open first`,
        ok: false,
      }
    : holdDuringDraftCommit(ctx, "import", verb);

/**
 * setProvider switches the chosen provider on the open import session. Switching
 * the provider changes which payload reaches the preview endpoint, so the prior
 * preview + draft are now stale: the handler clears them (status back to idle)
 * and tears down the non-persisted map preview, so the shell shows the fresh
 * provider's input rather than the previous source's draft.
 *
 * A draft that stands is dropped with the change, so it is asked about first, as `clearDraft`
 * asks: the shared unsaved-changes prompt whenever a draft exists and the confirm seam is wired.
 * A decline answers `confirmation-denied` and keeps the provider, the draft and any edit of it.
 * On a yes, or with no seam, an edit armed on the draft is ended before the draft goes, so none
 * stays armed on a segment of a draft that is gone. Setting the provider the session already
 * holds changes no payload: it keeps everything and asks nothing.
 *
 * While a commit of the draft is out the verb answers `conflict`, before the prompt and again
 * once it is answered ({@link holdDuringDraftCommit}).
 */
export const setProvider: StudioToolDefinition<"studio.itinerary.import.setProvider"> = {
  handler: async (ctx, input) => {
    const closed = requireImportSession(ctx, "set import provider");
    if (closed) {
      return closed;
    }

    const session = selectImportSession(ctx.ui.getState());
    if (session?.provider === input.provider) {
      return { ok: true, summary: `The import provider is already ${input.provider}.` };
    }

    if (session?.draft != null) {
      const kept = await askToDropDraft(
        ctx,
        "import",
        "set import provider",
        "studio.itinerary.import.setProvider",
        input,
        `set import provider declined: kept the draft and the ${session.provider} source`,
      );
      if (kept) {
        return kept;
      }

      // An edit armed over the staged draft is an edit of that draft, which goes below.
      teardownActiveEditSession(ctx);
      dropDraftSelection(ctx, session.draft);
    }

    const ui = ctx.ui.getState();
    ui.setImportProvider(input.provider);
    ui.setImportPreview(null);
    ui.setImportDraft(null);
    ui.setImportStatus({ kind: "idle" });
    ctx.map?.setItineraryPreview(null);

    return { ok: true, summary: `Set the import provider to ${input.provider}.` };
  },
};

/**
 * setGranularity sets how the server slices the source into segments (`auto`
 * splits on the source's own structure, `single` collapses to one segment). The
 * granularity changes only the segmentation, not the underlying source, so it
 * RESHAPES rather than erases: it writes the new granularity onto the session, then
 * re-runs the preview against the RETAINED file (the name, activity,
 * and privacy on the session survive untouched), replacing only the segment list.
 * The re-preview is dispatched through the bus so it reuses the one submitPreview
 * path (same API call, same draft projection, same map sync) rather than a parallel
 * copy. When nothing has been submitted yet (no file) it just
 * records the granularity for the eventual first preview; absent the bus seam (a
 * render-free test) it likewise records the granularity without re-previewing,
 * never erasing the upload.
 */
export const setGranularity: StudioToolDefinition<"studio.itinerary.import.setGranularity"> = {
  handler: async (ctx, input) => {
    const closed = requireImportSession(ctx, "set import granularity");
    if (closed) {
      return closed;
    }

    const ui = ctx.ui.getState();
    ui.setImportGranularity(input.granularity);

    const session = selectImportSession(ctx.ui.getState());
    // Re-run the preview from the retained file so the upload survives the
    // toggle. It re-supplies the held File handle and keeps the session's
    // name/activity/privacy (submitPreview never touches them), replacing only the
    // segment list.
    if (session?.file && ctx.bus) {
      return ctx.bus.dispatch(ctx, "studio.itinerary.import.submitPreview", {
        activityId: session.activityId,
        file: session.file,
        granularity: input.granularity,
        provider: session.provider,
      });
    }

    return { ok: true, summary: `Set the import granularity to ${input.granularity}.` };
  },
};

/**
 * submitPreview previews the import against the server without persisting anything.
 *
 * It records the file handle on the session, marks the
 * session `previewing`, then calls the preview endpoint. The owning `organization_id` is read off
 * the session (the shell's OrganizationSelect set it), not the input, so a preview run again by
 * an activity/granularity change keeps the chosen owner without threading it through every
 * dispatch; a null owner is omitted so the server previews against the caller's organization. On
 * success it stores the raw preview, projects it into the editable draft, and marks the session
 * `ready`; the map paint and the camera fit happen reactively through the studio's preview-sync
 * hook, so the handler never touches the map. On failure it marks the session with the error
 * message and returns a structured failure.
 *
 * It is human-only: an itinerary is imported from a file, and an agent cannot supply a File
 * handle. It calls the server, so it needs the api seam;
 * absent it, it returns a failure rather than dropping the request. It needs an open import
 * session too, and with none it answers `no-session` before any request.
 *
 * Only the latest preview lands. An answer, success or failure, is written only while
 * the session still carries the `previewing` status this request wrote: a later
 * preview writes its own, and a step back, a provider switch or a discard replaces it,
 * so a slow earlier answer can neither put one source's segments beside another's nor
 * undo a cancel. A superseded request writes nothing and answers `no-session`.
 */
export const submitPreview: StudioToolDefinition<"studio.itinerary.import.submitPreview"> = {
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return { code: "no-api", error: "import preview: no persistence seam", ok: false };
    }

    // A preview lands in the open import session, so with none there is nothing to send for.
    const closed = requireImportSession(ctx, "import preview");
    if (closed) {
      return closed;
    }

    const ui = ctx.ui.getState();

    // Persist the file onto the session so the shell reflects what was submitted
    // (and a confirm/retry reads it back) before the request resolves.
    ui.setImportFile(input.file);

    // The store keeps this exact object until something else writes the status, so it is
    // the request's identity: every answer below checks it is still the session's status
    // before writing anything.
    const previewing: ImportSubmissionStatus = { kind: "previewing" };
    const isLatest = () => selectImportSession(ctx.ui.getState())?.status === previewing;
    const superseded = {
      code: "no-session",
      error:
        "import preview: a later preview, a change of provider, a step back or a discard replaced this one before it answered",
      ok: false,
    } as const;

    ui.setImportStatus(previewing);

    // The owning organization rides on the session (the shell's OrganizationSelect wrote
    // it), not the per-call input, so a re-preview keeps the chosen owner; null
    // means the API previews against the caller's own organization.
    const organizationId = selectImportSession(ctx.ui.getState())?.organizationId ?? null;

    try {
      const preview = await previewItineraryImport(ctx.api.client, {
        activityId: input.activityId ?? null,
        file: input.file,
        granularity: input.granularity,
        organizationId,
        provider: input.provider,
      });

      if (!isLatest()) {
        return superseded;
      }

      const after = ctx.ui.getState();
      after.setImportPreview(preview);
      // Staged, never set: a preview read again builds another draft under the same positional
      // ids, and the session's `draftId` is what tells the two apart.
      after.stageImportDraft(previewToDraft(preview));
      after.setImportStatus({ kind: "ready" });

      const segmentCount = preview.segments.length;
      // A fallback is a segment the server recommended freehand over routing: its
      // recommendation_reason names why directions could not be used, and the
      // count surfaces how much of the source could not be routed faithfully.
      const fallbackCount = preview.segments.filter(
        (segment) => segment.recommendation === "linestring",
      ).length;

      return {
        data: { fallbackCount, segmentCount },
        ok: true,
        summary: `Previewed ${segmentCount} segment${segmentCount === 1 ? "" : "s"}${
          fallbackCount > 0 ? ` (${fallbackCount} fell back to a freehand line)` : ""
        }.`,
      };
    } catch (error) {
      if (!isLatest()) {
        return superseded;
      }

      const failure = failureFromThrown(error);

      // The session message is what the input step renders, so it carries the
      // API's own already-localized sentence when the throw brought one. Its
      // absence would leave the technical `postItineraryPreview: 400` on screen,
      // which names an operation rather than telling anyone what to do about it.
      //
      // A spent budget is the exception: its sentence is opaque by construction,
      // so the reason travels alongside and the step answers it with advice the
      // API has no way to give.
      ctx.ui.getState().setImportStatus({
        kind: "error",
        message: failure.detail ?? failure.error ?? "import preview failed",
        reason: failure.code === "timeout" ? "timeout" : undefined,
      });

      return failure;
    }
  },
};

/**
 * toggleMode flips a draft segment's chosen mode between directions and linestring, BUT only
 * when both candidates exist. A segment whose source cannot route carries no directions
 * candidate, so there is nothing to toggle to and the handler returns a structured failure (it
 * never writes a mode the draft cannot render). When both candidates exist it rewrites the
 * segment's mode through setImportDraft; the map preview paints again reactively through the
 * preview-sync hook, so the handler never touches the map. It edits the in-memory draft, not the
 * server.
 */
export const toggleMode: StudioToolDefinition<"studio.itinerary.import.toggleMode"> = {
  handler: (ctx, input) => {
    const session = selectImportSession(ctx.ui.getState());
    if (!session?.draft) {
      return { code: "no-session", error: "toggle import mode: no import draft", ok: false };
    }

    const held = holdDuringDraftCommit(ctx, "import", "toggle import mode");
    if (held) {
      return held;
    }

    const segment = session.draft.segments.find((entry) => entry.id === input.segmentId);
    if (!segment) {
      return {
        code: "not-found",
        error: `toggle import mode: no segment ${input.segmentId}`,
        ok: false,
      };
    }

    // Both candidates must exist for a flip to land a renderable geometry; a
    // segment with no directions candidate has nothing to toggle to.
    if (!segment.directions) {
      return {
        code: "invalid-input",
        error: `toggle import mode: segment ${input.segmentId} has no routed candidate`,
        ok: false,
      };
    }

    const nextMode = segment.mode === "directions" ? "linestring" : "directions";
    ctx.ui.getState().setImportDraft({
      ...session.draft,
      segments: session.draft.segments.map((entry) =>
        entry.id === input.segmentId ? { ...entry, mode: nextMode } : entry,
      ),
    });

    return { ok: true, summary: `Set segment ${input.segmentId} to ${nextMode}.` };
  },
};

/**
 * setSegmentModes assigns each named draft segment its mode in ONE store write.
 *
 * It is the agent's arrangement primitive. The panel offers the choice one row at a
 * time (deliberately, so a reader is never asked the same question twice), and a
 * co-pilot asked to "keep the ridge on my recording" would otherwise have to fire one
 * dispatch per segment, each re-rendering the preview. One call, one write, one paint.
 *
 * A named segment that carries no routed candidate cannot be set to directions: the
 * same rule toggleMode enforces, for the same reason (a mode the draft cannot render).
 * Unknown ids and unroutable assignments both fail the whole call rather than landing
 * half of it, so a restore either returns the draft to where it was or leaves it
 * untouched. Segments the batch does not name keep their mode. It edits the in-memory
 * draft, not the server.
 */
export const setSegmentModes: StudioToolDefinition<"studio.itinerary.import.setSegmentModes"> = {
  handler: (ctx, input) => {
    const session = selectImportSession(ctx.ui.getState());
    if (!session?.draft) {
      return { code: "no-session", error: "set import segment modes: no import draft", ok: false };
    }

    const held = holdDuringDraftCommit(ctx, "import", "set import segment modes");
    if (held) {
      return held;
    }

    const wanted = new Map(input.modes.map((entry) => [entry.segmentId, entry.mode]));
    const known = new Set(session.draft.segments.map((segment) => segment.id));

    for (const segmentId of wanted.keys()) {
      if (!known.has(segmentId)) {
        return {
          code: "not-found",
          error: `set import segment modes: no segment ${segmentId}`,
          ok: false,
        };
      }
    }

    for (const segment of session.draft.segments) {
      if (wanted.get(segment.id) === "directions" && !segment.directions) {
        return {
          code: "invalid-input",
          error: `set import segment modes: segment ${segment.id} has no routed candidate`,
          ok: false,
        };
      }
    }

    // Count the segments the batch actually moves, so the write is skipped when it
    // asks for what the draft already is.
    let changed = 0;
    const segments = session.draft.segments.map((segment) => {
      const mode = wanted.get(segment.id);
      if (mode === undefined || mode === segment.mode) {
        return segment;
      }

      changed += 1;

      return { ...segment, mode };
    });

    if (changed > 0) {
      ctx.ui.getState().setImportDraft({ ...session.draft, segments });
    }

    return {
      ok: true,
      summary:
        changed === 0
          ? "Every named segment already carries that mode."
          : `Set the mode on ${changed} segment${changed === 1 ? "" : "s"}.`,
    };
  },
};

/**
 * discard abandons the open import: it closes the session, and while the import surface shows,
 * ends the edit armed on its draft, drops the map's preview and a selection of one of the draft's
 * entities, and frees the body slot ({@link endDraftSession}). It is the cancel path the shell's
 * close and the co-pilot both route through.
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
 * the list when there was none.
 */
export const discard: StudioToolDefinition<"studio.itinerary.import.discard"> = {
  handler: async (ctx) => {
    // With no import open there is nothing of this verb's to abandon, and what follows would
    // end an edit of the open itinerary and close whichever surface stands.
    const closed = requireImportSession(ctx, "discard import");
    if (closed) {
      return closed;
    }

    // A draft on screen, and an edit armed while the import surface shows, are the reader's
    // unsaved work.
    const ui = ctx.ui.getState();
    const unsaved =
      ui.importSession?.draft != null ||
      ui.segmentEditSession !== null ||
      ui.waypointEditSession !== null;

    if (unsaved) {
      const kept = await askToDropDraft(
        ctx,
        "import",
        "discard import",
        "studio.itinerary.import.discard",
        {},
        "discard declined: kept the draft and stayed in the import",
      );
      if (kept) {
        return kept;
      }
    }

    endDraftSession(ctx, "import");

    return { ok: true, summary: "Discarded the itinerary import." };
  },
};

/**
 * clearDraft steps the import surface back from its staging step (the metadata form and the
 * content review the panel shows once a preview lands) to the file step, keeping the open
 * session, its provider, the chosen activity and the held file, so the user can preview again
 * without picking the source again. It is the back affordance of the staging step: where
 * discard abandons the whole import, clearDraft steps back to the provider/file input the
 * preview came from.
 *
 * It raises the shared unsaved-changes confirm whenever a draft EXISTS (not only when a geometry
 * edit is armed) AND the confirm seam is wired: stepping back drops the whole staging draft
 * (name, segments, metadata), so the user is asked before that work is lost, as the router
 * blocker and discard ask. A decline answers `confirmation-denied` and leaves the draft and any
 * armed edit intact. On a yes, or with no draft or no seam, it tears any armed engine down,
 * clears the non-persisted map preview, and clears the import preview and the draft (status
 * back to idle). The input shell shows again at the file step (openContent stays "import", so
 * the surface does not return to the list), and it never navigates.
 *
 * While a commit of the draft is out the verb answers `conflict`, before the prompt and again
 * once it is answered ({@link holdDuringDraftCommit}).
 */
export const clearDraft: StudioToolDefinition<"studio.itinerary.import.clearDraft"> = {
  handler: async (ctx) => {
    // As discard: with no import open the teardown below would end an edit that is not this
    // verb's, with no prompt.
    const closed = requireImportSession(ctx, "clear import draft");
    if (closed) {
      return closed;
    }

    const draft = selectImportSession(ctx.ui.getState())?.draft ?? null;
    const hasDraft = draft !== null;

    // Prompt whenever a draft exists, not only on an armed geometry edit: stepping
    // back to the file step discards the whole staging draft (name, segments,
    // metadata), so it must raise the shared unsaved-changes confirm the one way
    // every leave-an-edit path does when a seam is wired. Absent the seam (embed, a
    // render-free test) proceed with teardown so the surface is never wedged.
    if (hasDraft) {
      const kept = await askToDropDraft(
        ctx,
        "import",
        "clear import draft",
        "studio.itinerary.import.clearDraft",
        {},
        "clear draft declined: kept the draft and stayed in the import staging",
      );
      if (kept) {
        return kept;
      }
    }

    // Drop the non-persisted overlay, then clear the preview + draft back to the
    // file step. The provider, activity, name, and held file all survive on the
    // session so the user re-previews without re-picking the source; the status
    // returns to idle so the file step shows fresh rather than the previous source's
    // draft.
    teardownActiveEditSession(ctx);
    ctx.map?.setItineraryPreview(null);
    dropDraftSelection(ctx, draft);

    const ui = ctx.ui.getState();
    ui.setImportPreview(null);
    ui.setImportDraft(null);
    ui.setImportStatus({ kind: "idle" });

    return { ok: true, summary: "Returned to the import file step." };
  },
};
