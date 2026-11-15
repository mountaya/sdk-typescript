import { failureFromThrown } from "../../bus/rules/handlerErrors.js";
import type { ToolFailure } from "../../bus/rules/types.js";
import { selectImportSession } from "../../chrome/stores/uiStore.js";
import { teardownActiveEditSession } from "../../edit/handlers/editLock.js";
import { selectUnsavedWork } from "../../edit/rules/unsavedWork.js";
import type { ImportGranularity } from "../../rules/types.js";
import { studioSeamAbsences } from "../../seams/rules/seams.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";
import { draftSurfaceNames, holdDraftWrite, holdDuringDraftCommit } from "../rules/draftSurface.js";
import {
  type ImportSession,
  type ImportSubmissionStatus,
  previewToDraft,
} from "../rules/import.js";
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
 * PREVIEW_SETTLE_MS is how long the options of an open import stay unchanged before the preview
 * they ask for is sent, in milliseconds.
 *
 * A preview is the costliest request the API takes and a counted one, and an option is seldom
 * changed once: a reader steps through the choices, and a caller sets two of them in a row.
 * Changes each made within this time of the one before are one request, sent this long after the
 * last of them. A change made later than that comes after the preview of the ones before was
 * sent: it stops that preview if it is still out, and its own is sent this long after it. Longer
 * than the gap between two steps through the choices, and short against a preview, which takes
 * seconds. The session reads `settling` for the wait, so the surface shows it from the change.
 */
const PREVIEW_SETTLE_MS = 750;

/**
 * supersededPreview is what a preview answers once another write of the session replaced it,
 * before it was sent or before it answered: nothing of it was written.
 */
const supersededPreview = {
  code: "no-session",
  error:
    "import preview: a later preview, a change of option or of provider, a step back or a discard replaced this one before it answered",
  ok: false,
} as const;

/**
 * previewFailureStatus is the status a refused preview leaves on the session: an `error` the
 * import's surfaces say. The message is the API's own sentence where the refusal brought one, so
 * a reader is told what to do rather than which operation failed, and a spent budget names its
 * reason, which the surfaces answer with advice the API cannot give.
 */
const previewFailureStatus = (failure: ToolFailure): ImportSubmissionStatus => ({
  kind: "error",
  message: failure.detail ?? failure.error ?? "import preview failed",
  reason: failure.code === "timeout" ? "timeout" : undefined,
});

/**
 * previewAgain previews the open import again from its retained file, once its options have
 * stopped changing. The verbs that change an option a preview depends on (the granularity, the
 * activity) end here, each with its change already on the session.
 *
 * It marks the session `settling` at once, a status object of its own. That replaces whatever the
 * change made stale: a preview in flight answers for options the session no longer holds, so it
 * is told to stop (submitPreview ends a request whose status was replaced), and a change still
 * settling sends nothing. The request itself is sent {@link PREVIEW_SETTLE_MS} after the change,
 * with the options the session holds then, unless another change came first. So a run of changes
 * each made within that time of the one before sends one preview, for where the run stops; a
 * change made after a longer pause stops the preview the run sent, if it is still out, and
 * settles again. A wait is chosen over sending at once and aborting on the next change, because
 * an aborted preview has already been counted against the caller's rate and may have run part of
 * its routing.
 *
 * `settling` is not `previewing`, so a surface can tell a change still open to another from a
 * request already out. Both mean the staged draft is the one the pending preview replaces, and a
 * confirm is refused with `conflict` through both.
 *
 * A change another one followed, or that a step back, a change of provider, another file or a
 * discard overtook, sends nothing and answers `no-session`, as a preview replaced in flight does.
 *
 * The preview is dispatched through the bus, so it is the one submitPreview path (same API call,
 * same draft projection, same map sync) rather than a parallel copy. A preview the bus refuses
 * before its handler runs (a capability the context lacks, an input it refuses, a host's own
 * refusal, a bus that throws) writes nothing, so the refusal is written here as a refused
 * preview is ({@link previewFailureStatus}), while the session still carries this change's own
 * `settling`: a status left pending would hold the confirm for good.
 */
export const previewAgain = async (
  ctx: StudioToolContext,
  bus: NonNullable<StudioToolContext["bus"]>,
) => {
  // The store keeps this exact object until something else writes the status, so it says
  // whether this change is still the last one once the wait is over.
  const settling: ImportSubmissionStatus = { kind: "settling" };
  ctx.ui.getState().setImportStatus(settling);

  await new Promise<void>((resolve) => {
    (ctx.clock ?? studioSeamAbsences.clock).after(PREVIEW_SETTLE_MS, resolve);
  });

  const session = selectImportSession(ctx.ui.getState());
  if (session?.status !== settling || !session.file) {
    return supersededPreview;
  }

  const answer = await bus
    .dispatch(ctx, "studio.itinerary.import.submitPreview", {
      activityId: session.activityId,
      file: session.file,
      granularity: session.granularity,
      provider: session.provider,
    })
    .catch(failureFromThrown);

  // A handler that ran wrote its own status, `previewing` and then its answer, and a later write
  // replaced this one: either way the status is no longer this change's, and stays as it is.
  // Still this change's, the preview was refused before anything wrote one. An `error` rather
  // than the status before the change: that one may be a preview this change stopped, which
  // would stand pending for good in its turn, and the reader is told why the change did not
  // land. The draft that stands is confirmed as it is, and the same option set again asks again.
  if (!answer.ok && selectImportSession(ctx.ui.getState())?.status === settling) {
    ctx.ui.getState().setImportStatus(previewFailureStatus(answer));
  }

  return answer;
};

/**
 * ImportOptions are the options of an open import a preview is sent with, and that a staged
 * draft was built from.
 */
interface ImportOptions {
  readonly activityId: string | null;
  readonly granularity: ImportGranularity;
}

/**
 * OptionChange is what setting an option of the open import asks for: `nothing` (no write, no
 * preview), `draft` (written, and the draft on screen stands for it with no preview) or `preview`
 * (written, and previewed again).
 */
type OptionChange = "draft" | "nothing" | "preview";

/**
 * optionChange answers what setting an option of the open import asks for, from `next`, the
 * options the session holds once the value is written.
 *
 * A value both the session and the draft on screen already say asks for nothing. A value the
 * session already holds while a preview of it is pending asks for nothing either: that preview is
 * for it. A value that brings the session back to the options the draft on screen was built from
 * previews nothing: it is written, any preview still pending for the options it replaces ends,
 * and the draft stands as it is, with what the reader changed on it. Any other value previews,
 * and so does a value the session already holds while the draft on screen was built from other
 * options: the draft does not match the choice, which is how a reader retries a refused preview.
 * A refused confirm changes no option, so the same value asks for nothing after it.
 *
 * With no draft staged, the same value asks for nothing, except after a refused first preview,
 * which it retries. The draft's activity is the one it carries, which a session naming none
 * takes as it is; its granularity is the session's `draftGranularity`, and a draft staged
 * without one answers for no granularity.
 */
export const optionChange = (session: ImportSession, next: ImportOptions): OptionChange => {
  const same = next.activityId === session.activityId && next.granularity === session.granularity;
  const draft = session.draft;
  const answered =
    draft !== null &&
    (next.activityId === null || draft.activityId === next.activityId) &&
    session.draftGranularity === next.granularity;

  if (!same) {
    return answered ? "draft" : "preview";
  }

  const pending = session.status.kind === "settling" || session.status.kind === "previewing";
  if (answered || pending || (draft === null && session.status.kind !== "error")) {
    return "nothing";
  }

  return "preview";
};

/**
 * standDraft ends a preview pending for options the session no longer holds, the draft on screen
 * answering for the ones it does: the session reads `ready` again, which stops a preview still
 * settling and one already out, and clears the refusal of one that was refused.
 */
export const standDraft = (ctx: StudioToolContext): void => {
  if (selectImportSession(ctx.ui.getState())?.status.kind !== "ready") {
    ctx.ui.getState().setImportStatus({ kind: "ready" });
  }
};

/**
 * setGranularity sets how the server slices the source into segments (`auto`
 * splits on the source's own structure, `single` collapses to one segment). The
 * granularity changes only the segmentation, not the underlying source, so it
 * RESHAPES rather than erases: it writes the new granularity onto the session, then
 * previews again from the RETAINED file (the name, activity,
 * and privacy on the session survive untouched), replacing only the segment list.
 * That preview is {@link previewAgain}'s: sent once the options have stopped changing, in place
 * of the one in flight. When nothing has been submitted yet (no file) it just
 * records the granularity for the eventual first preview; absent the bus seam (a
 * render-free test) it likewise records the granularity without previewing again,
 * never erasing the upload.
 *
 * Whether a value previews is {@link optionChange}'s rule. A granularity the session and the
 * draft on screen already say answers `ok` and writes nothing, so a preview the session waits on
 * goes on; one that brings the session back to the options the draft was built from is written
 * and previews nothing; one the session holds while the draft was built from others (a refused
 * preview) previews again, as a retry.
 */
export const setGranularity: StudioToolDefinition<"studio.itinerary.import.setGranularity"> = {
  handler: async (ctx, input) => {
    const closed = requireImportSession(ctx, "set import granularity");
    if (closed) {
      return closed;
    }

    const held = selectImportSession(ctx.ui.getState());
    const change = held
      ? optionChange(held, { activityId: held.activityId, granularity: input.granularity })
      : "preview";
    if (change === "nothing") {
      return { ok: true, summary: `The import granularity is already ${input.granularity}.` };
    }

    const ui = ctx.ui.getState();
    ui.setImportGranularity(input.granularity);

    if (change === "draft") {
      standDraft(ctx);

      return {
        ok: true,
        summary: `Set the import granularity to ${input.granularity}, which the staged draft was previewed under.`,
      };
    }

    const session = selectImportSession(ctx.ui.getState());
    // Preview again from the retained file so the upload survives the toggle: the held File
    // handle and the session's name/activity/privacy are kept (submitPreview never touches
    // them), and only the segment list is replaced.
    if (session?.file && ctx.bus) {
      return previewAgain(ctx, ctx.bus);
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
 * preview writes its own, and a change of option, a step back, a provider switch or a discard
 * replaces it, so a slow earlier answer can neither put one source's segments beside another's
 * nor undo a cancel. A superseded request writes nothing and answers `no-session`.
 *
 * A superseded request is also told to stop: it is sent under a signal that aborts as soon as
 * its status is replaced, so a preview nothing will read is not left running. The rejection an
 * abort brings is the import's own doing and reads as the request superseded, never as a
 * failure of the import. A late answer the transport still delivers lands nowhere, by the rule
 * above.
 *
 * The request is sent once: a refusal for a spent rate (a 429), a gateway failure or a dropped
 * connection is not waited on or sent again by the client. It comes back at once and is shown as
 * every refusal is, with the API's sentence, and the reader asks again by setting the option
 * again or picking the file again.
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

    ui.setImportStatus(previewing);

    // The request lives as long as the status it wrote. Whatever replaces that status has no use
    // for the answer, so the request is told to stop there, in one place for every way a
    // preview is replaced: a later preview, a change of option or of provider, a step back, a
    // discard, the surface leaving the screen.
    const request = new AbortController();
    const unwatch = ctx.ui.subscribe(() => {
      if (!isLatest()) {
        request.abort();
      }
    });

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
        signal: request.signal,
      });
      unwatch();

      if (!isLatest()) {
        return supersededPreview;
      }

      const after = ctx.ui.getState();
      after.setImportPreview(preview);
      // Staged, never set: a preview read again builds another draft under the same positional
      // ids, and the session's `draftId` is what tells the two apart.
      // The granularity it answers for: the contract reads a request that names none as `auto`.
      after.stageImportDraft(previewToDraft(preview), input.granularity ?? "auto");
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
      unwatch();

      // An aborted request rejects with the signal's reason, and only a replaced status aborts
      // one: it is answered here, before anything reads the rejection as a failure.
      if (!isLatest()) {
        return supersededPreview;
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
      ctx.ui.getState().setImportStatus(previewFailureStatus(failure));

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
 *
 * While the draft is being committed, or a preview that replaces it is pending, it answers
 * `conflict` and writes nothing ({@link holdDraftWrite}).
 */
export const toggleMode: StudioToolDefinition<"studio.itinerary.import.toggleMode"> = {
  handler: (ctx, input) => {
    const session = selectImportSession(ctx.ui.getState());
    if (!session?.draft) {
      return { code: "no-session", error: "toggle import mode: no import draft", ok: false };
    }

    const held = holdDraftWrite(ctx, "import", "toggle import mode");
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
 *
 * While the draft is being committed, or a preview that replaces it is pending, it answers
 * `conflict` and writes nothing ({@link holdDraftWrite}).
 */
export const setSegmentModes: StudioToolDefinition<"studio.itinerary.import.setSegmentModes"> = {
  handler: (ctx, input) => {
    const session = selectImportSession(ctx.ui.getState());
    if (!session?.draft) {
      return { code: "no-session", error: "set import segment modes: no import draft", ok: false };
    }

    const held = holdDraftWrite(ctx, "import", "set import segment modes");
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

    // A draft on screen, and a change made while the import surface shows, are the reader's
    // unsaved work.
    const ui = ctx.ui.getState();
    const unsaved = ui.importSession?.draft != null || selectUnsavedWork(ui);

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
