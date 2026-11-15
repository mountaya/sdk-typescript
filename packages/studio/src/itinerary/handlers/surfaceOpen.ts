import type { StudioToolName } from "../../bus/contracts/studioTools.js";
import type { ToolFailure } from "../../bus/rules/types.js";
import { selectActiveEditEngine } from "../../chrome/rules/agentSelectors.js";
import type { StudioContent } from "../../chrome/stores/chrome.js";
import { teardownActiveEditSession } from "../../edit/handlers/editLock.js";
import { selectUnsavedWork } from "../../edit/rules/unsavedWork.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import {
  type DraftSurface,
  draftSurfaceNames,
  holdDuringDraftCommit,
} from "../rules/draftSurface.js";
import { dropDraftSelection } from "./itinerarySelection.js";

/**
 * ItinerarySurface is one of the itinerary's sidenav surfaces: create, import or suggest.
 */
type ItinerarySurface = Exclude<StudioContent, "zone">;

/**
 * ItinerarySurfaceOpen names a tool that puts one of the itinerary's surfaces on screen, which
 * is the name its confirmation request carries: the opens of the create, import and suggest
 * surfaces, and the suggestion's start-from, whose staging mounts the suggest surface over a
 * session that took none.
 */
type ItinerarySurfaceOpen =
  | "studio.itinerary.createOpen"
  | "studio.itinerary.import.open"
  | "studio.itinerary.suggest.startFrom"
  | "studio.itinerary.suggestOpen";

/**
 * askToDiscard puts the shared unsaved-changes prompt to the reader before a verb drops work they
 * have not saved: an armed edit, or a staged draft.
 *
 * Every verb that drops such work asks with the same `editor.unsavedEdits.*` labels, so the
 * prompt reads the same whichever way the reader leaves. A gate that throws or rejects is read as
 * a "no", as the bus reads its own: a question nobody answered is not consent. With no confirm
 * seam the verb goes on, as every leave path does where nobody can answer.
 *
 * @param name - The verb that asks, as the confirmation request names it.
 * @param input - The verb's own input, handed to the confirmation request.
 * @param declined - The `error` the refusal carries when the reader keeps their work.
 * @returns The `confirmation-denied` refusal when the reader keeps their work, and null when the
 *   verb may drop it.
 */
export const askToDiscard = async (
  ctx: StudioToolContext,
  name: StudioToolName,
  input: object,
  declined: string,
): Promise<ToolFailure | null> => {
  if (!ctx.confirm) {
    return null;
  }

  let approved: boolean;
  try {
    approved = await ctx.confirm({
      cancelLabel: "editor.unsavedEdits.continue",
      confirmLabel: "editor.unsavedEdits.discard",
      description: "",
      descriptionLabel: "editor.unsavedEdits.body",
      input,
      name,
      titleLabel: "editor.unsavedEdits.title",
    });
  } catch {
    // A gate that throws as it is called, or rejects, asked nobody.
    approved = false;
  }

  return approved ? null : { code: "confirmation-denied", error: declined, ok: false };
};

/**
 * askToDropDraft asks through {@link askToDiscard} before a verb drops the draft of `surface`,
 * and answers null when the verb may drop it.
 *
 * A commit sent while the prompt stood holds the session the answer is about, so the hold is read
 * again once the prompt is answered ({@link holdDuringDraftCommit}): a yes given meanwhile answers
 * `conflict` and drops nothing.
 *
 * @param verb - The verb's own words for a refusal, as in `discard import`.
 * @param name - The verb that asks, as the confirmation request names it.
 * @param input - The verb's own input, handed to the confirmation request.
 * @param declined - The `error` the refusal carries when the reader keeps their work.
 */
export const askToDropDraft = async (
  ctx: StudioToolContext,
  surface: DraftSurface,
  verb: string,
  name: StudioToolName,
  input: object,
  declined: string,
): Promise<ToolFailure | null> =>
  (await askToDiscard(ctx, name, input, declined)) ?? holdDuringDraftCommit(ctx, surface, verb);

/** stagesDraft reads whether the import or the suggest session holds a staged draft. */
const stagesDraft = (ctx: StudioToolContext, surface: DraftSurface): boolean => {
  const ui = ctx.ui.getState();
  const session = surface === "import" ? ui.importSession : ui.suggestSession;

  return session?.draft != null;
};

/**
 * askToEndDraftSession asks before a verb ends the session of the draft surface that shows, and
 * answers null when the verb may end it.
 *
 * A staged draft, or unsaved work beside it (`selectUnsavedWork`), is work the reader has not
 * saved, so the verb asks through {@link askToDropDraft}. A session that stages nothing, with
 * nothing changed, is ended with nothing asked. A session whose commit is out is held
 * ({@link holdDuringDraftCommit}), before the prompt and again once it is answered.
 *
 * @param name - The verb that asks, as the confirmation request names it.
 * @param input - The verb's own input, handed to the confirmation request.
 * @param verb - The verb's own words for a refusal, as in `back`.
 * @param declined - The `error` the refusal carries when the reader keeps their work.
 */
const askToEndDraftSession = async (
  ctx: StudioToolContext,
  surface: DraftSurface,
  name: StudioToolName,
  input: object,
  verb: string,
  declined: string,
): Promise<ToolFailure | null> => {
  const held = holdDuringDraftCommit(ctx, surface, verb);
  if (held) {
    return held;
  }

  if (stagesDraft(ctx, surface) || selectUnsavedWork(ctx.ui.getState())) {
    return askToDropDraft(ctx, surface, verb, name, input, declined);
  }

  return null;
};

/**
 * leaveStagedSurface ends the import or the suggest session whose surface the body slot shows,
 * before another surface takes the slot, and answers null when that surface may open. It answers
 * null at once while neither shows.
 *
 * It is the one way off a staged surface for every open: a session ends as its surface leaves the
 * screen, its draft and an edit armed on it with it ({@link endDraftSession}). A staged draft or
 * unsaved work beside it (`selectUnsavedWork`) is asked about first through {@link askToDiscard},
 * and a decline answers `confirmation-denied` with nothing changed; an edit nobody changed ends
 * unasked. A session whose draft's commit is out answers
 * `conflict` ({@link holdDuringDraftCommit}).
 *
 * @param name - The opening tool, as the confirmation request names it.
 * @param input - The opening tool's own input, handed to the confirmation request.
 * @param content - The surface about to take the slot, as the refusals name it.
 */
export const leaveStagedSurface = async (
  ctx: StudioToolContext,
  name: StudioToolName,
  input: object,
  content: StudioContent,
): Promise<ToolFailure | null> => {
  const shown = ctx.ui.getState().openContent;
  if ((shown !== "import" && shown !== "suggest") || shown === content) {
    return null;
  }

  const kept = await askToEndDraftSession(
    ctx,
    shown,
    name,
    input,
    `open ${content} surface`,
    `open ${content} surface declined: kept the ${draftSurfaceNames[shown]} surface and its draft`,
  );
  if (kept) {
    return kept;
  }

  // The surface that shows once the prompt is answered is the one the open leaves.
  const now = ctx.ui.getState().openContent;
  if ((now === "import" || now === "suggest") && now !== content) {
    endDraftSession(ctx, now);
  }

  return null;
};

/**
 * leaveForSurface asks before one of the itinerary's surfaces takes the body slot from what it
 * shows, and ends what the reader agrees to leave.
 *
 * - Over the import or the suggest surface, the session of the surface that shows ends
 *   ({@link leaveStagedSurface}).
 * - Over any other surface, an edit armed on the map (a segment's, a waypoint's, or a zone's
 *   create or reshape) belongs to what the slot is showing. A surface that took the slot and left
 *   it armed would hide its panel and keep its engine, and the one-edit-at-a-time gate would then
 *   refuse an edit of the surface's own draft with nothing on screen to end the first. So the open
 *   asks through {@link askToDiscard} and tears the session down through
 *   {@link teardownActiveEditSession} on a yes.
 *
 * The surface that is already showing owns whatever is armed (an edit of its own draft), so an
 * open of it asks nothing and ends nothing.
 *
 * @param name - The opening tool, as the confirmation request names it.
 * @param content - The surface about to take the slot.
 * @param input - The opening tool's own input, handed to the confirmation request.
 * @returns The refusal of a declined prompt or of a held session, and null when the surface may
 *   open.
 */
export const leaveForSurface = async (
  ctx: StudioToolContext,
  name: ItinerarySurfaceOpen,
  content: ItinerarySurface,
  input: object,
): Promise<ToolFailure | null> => {
  const ui = ctx.ui.getState();
  if (ui.openContent === content) {
    return null;
  }

  if (ui.openContent === "import" || ui.openContent === "suggest") {
    return leaveStagedSurface(ctx, name, input, content);
  }

  if (selectActiveEditEngine(ui) === null && !selectUnsavedWork(ui)) {
    return null;
  }

  // An edit with nothing changed is closed unasked; one holding unsaved work asks first.
  if (selectUnsavedWork(ui)) {
    const kept = await askToDiscard(
      ctx,
      name,
      input,
      `open ${content} surface declined: kept the open edit and the surface it belongs to`,
    );
    if (kept) {
      return kept;
    }
  }

  teardownActiveEditSession(ctx);

  return null;
};

/**
 * openItinerarySurface mounts one of the itinerary's sidenav surfaces (create, import or
 * suggest) and unbinds the zone its place was showing.
 *
 * The body slot shows one surface at a time, so mounting one of these takes the zone surface
 * down. The zone slot (`activeZone`) and the band preview (`zonePreview`) belong to that
 * surface and leave with it: a bound zone with no zone surface reads as a zone still open to
 * everything that asks the slot, and a band preview left standing is painted over the draft
 * the new surface previews. Every open of these surfaces routes here, so the rule is
 * stated once.
 *
 * The band preview is cleared whether or not the slot holds one: the clear is what supersedes a
 * reachability request that is still out, whose answer would otherwise paint its bands over the
 * surface.
 *
 * What stands behind the surface is kept: the open itinerary's slot and the url's `itinerary_id`
 * are left as they are, so closing the surface shows the itinerary the reader came from, and a
 * commit lands on the itinerary it made by writing that id over them. The url's `creating` key
 * is the create surface's own mirror and stands behind nothing: an import or a suggestion that
 * takes the slot from the create surface takes the key with it, so the url names no surface the
 * store does not show.
 *
 * An edit armed on the map (a zone's among them), and a staged surface the slot shows, are asked
 * about by {@link leaveForSurface} before an open reaches here.
 */
export const openItinerarySurface = (ctx: StudioToolContext, content: ItinerarySurface): void => {
  const ui = ctx.ui.getState();
  const replacesCreate = ui.openContent === "create" && content !== "create";

  ui.setOpenContent(content);

  if (ui.activeZone !== null) {
    ui.setActiveZone(null);
  }

  ui.setZonePreview(null);

  if (replacesCreate) {
    ctx.url?.write({ creating: undefined });
  }
};

/**
 * ownsDraftSurface reads whether the body slot shows `surface`, which is when the session of
 * that surface owns what the editor holds: the edit armed on the map is an edit of its draft, and
 * the slot is its own to free.
 *
 * A session ends as its surface leaves the screen, so the one session that stands with no surface
 * is the co-pilot's suggest session, which takes none and stages no draft until a start-from
 * mounts its surface. A verb of that session reads this before it ends an edit or frees the slot,
 * since neither is its own: the edit is of the itinerary the reader works on, and the slot shows
 * whatever they opened.
 */
export const ownsDraftSurface = (ctx: StudioToolContext, surface: DraftSurface): boolean =>
  ctx.ui.getState().openContent === surface;

/**
 * endDraftSession ends the import or the suggest session and what of it the studio shows: the
 * end both surfaces' `discard` runs, and every way off a staged surface runs once the reader
 * agrees ({@link leaveDraftSurface}, {@link leaveForSurface}).
 *
 * The armed edit, the map's preview, a selection of one of the draft's entities, a point pick and
 * the body slot are the session's only while its surface shows ({@link ownsDraftSurface}). The
 * co-pilot's suggest session, which takes no surface, is ended by closing the session alone: the
 * edit and the selection of the itinerary the reader works on stand, and the surface that shows
 * stays. The map's preview is the suggestion's to drop even with no surface, unless the import
 * surface shows, whose own draft is painted there.
 */
export const endDraftSession = (ctx: StudioToolContext, surface: DraftSurface): void => {
  const owns = ownsDraftSurface(ctx, surface);
  const ui = ctx.ui.getState();
  const draft = (surface === "import" ? ui.importSession : ui.suggestSession)?.draft ?? null;

  if (owns) {
    teardownActiveEditSession(ctx);
    dropDraftSelection(ctx, draft);
  }

  if (owns || (surface === "suggest" && !ownsDraftSurface(ctx, "import"))) {
    ctx.map?.setItineraryPreview(null);
  }

  if (surface === "import") {
    ctx.ui.getState().closeImport();
  } else {
    ctx.ui.getState().closeSuggest();
  }

  if (owns) {
    ctx.ui.getState().setOpenContent(null);
  }
};

/**
 * leaveDraftSurface is what `studio.sidenav.back` runs from the import or the suggest surface: it
 * ends the session, and asks first over a staged draft, as the back asks over an unsaved segment
 * or waypoint edit.
 *
 * - Over a session that stages a draft, or with an edit of the surface's own armed, it asks
 *   through {@link askToDiscard}, named `studio.sidenav.back`. A decline answers
 *   `confirmation-denied` and changes nothing.
 * - A session whose draft's commit is out is held: the back answers `conflict`
 *   ({@link holdDuringDraftCommit}).
 * - Otherwise the session ends as the surface's `discard` ends it ({@link endDraftSession}). The
 *   session is read again once the prompt is answered, so the summary says whether the draft
 *   that stands then was discarded.
 *
 * Either way the open itinerary's slot and the url are not written, so the sidenav shows the
 * itinerary the reader came from, or the list when there was none.
 *
 * @returns The answer of `studio.sidenav.back`: a refusal, or a summary that says whether a
 *   draft was discarded with the surface.
 */
export const leaveDraftSurface = async (
  ctx: StudioToolContext,
  surface: DraftSurface,
): Promise<ToolFailure | { ok: true; summary: string }> => {
  const name = draftSurfaceNames[surface];

  const kept = await askToEndDraftSession(
    ctx,
    surface,
    "studio.sidenav.back",
    {},
    "back",
    `back declined: kept the ${name} surface and its draft`,
  );
  if (kept) {
    return kept;
  }

  // Read again: a draft staged or cleared while the prompt stood is the one the answer is about.
  const staged = stagesDraft(ctx, surface);
  endDraftSession(ctx, surface);

  return {
    ok: true,
    summary: staged
      ? `Discarded the ${name} surface and its draft.`
      : `Closed the ${name} surface.`,
  };
};
