import type { ToolFailure } from "../../bus/rules/types.js";
import type { StudioContent } from "../../chrome/stores/chrome.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import type { ImportSession, ItineraryDraft } from "./import.js";
import type { SuggestionSession } from "./suggest.js";

/**
 * DraftSurface is a sidenav surface that stages a draft: the import's or the suggestion's.
 */
export type DraftSurface = Extract<StudioContent, "import" | "suggest">;

/**
 * draftSurfaceNames words each draft-staging surface, once: the word its open's summary, the
 * back's summary and every refusal that names the surface use for it.
 *
 * Machine narration, as every summary and every `error` of a tool is: a surface renders its own
 * copy for the surface's name, and never this.
 */
export const draftSurfaceNames: { readonly [K in DraftSurface]: string } = Object.freeze({
  import: "import",
  suggest: "suggest-itineraries",
});

/**
 * DraftSurfaceState is the part of the studio's state that says which staged draft answers for
 * the editor: the sessions that can hold one, and the surface the body slot shows.
 */
interface DraftSurfaceState {
  /** The open import session, or null when no import is open. */
  readonly importSession: ImportSession | null;
  /** The surface the sidenav's body slot shows, or null when it shows none. */
  readonly openContent: StudioContent | null;
  /** The open suggest session, or null when none is open. */
  readonly suggestSession: SuggestionSession | null;
}

/**
 * showingDraftSurface reads which draft-staging surface is on screen with its session open:
 * `import`, `suggest`, or null while the body slot shows another surface or none.
 *
 * While either shows, the editor's subject is that surface's draft or nothing: the itinerary
 * behind the surface takes no edit until the surface closes. A slot that names one of them with
 * no session behind it stages nothing, so it answers null.
 */
export const showingDraftSurface = (state: DraftSurfaceState): DraftSurface | null => {
  if (state.openContent === "import") {
    return state.importSession === null ? null : "import";
  }

  if (state.openContent === "suggest") {
    return state.suggestSession === null ? null : "suggest";
  }

  return null;
};

/**
 * showingDraftSession reads the session whose staged draft answers for the editor, or null when
 * none does.
 *
 * A draft answers for the editor only while its surface shows. A session ends as its surface
 * leaves the screen (every way off it asks first over a staged draft), so the one session that
 * stands with no surface is the co-pilot's suggest session, which stages no draft until a
 * start-from mounts its surface. While the import surface shows over that session, the import's
 * draft is the one that answers.
 */
export const showingDraftSession = (
  state: DraftSurfaceState,
): ImportSession | SuggestionSession | null => {
  const surface = showingDraftSurface(state);
  if (surface === null) {
    return null;
  }

  const session = surface === "import" ? state.importSession : state.suggestSession;

  return session?.draft ? session : null;
};

/**
 * showingDraft reads the staged draft that answers for the editor, by
 * {@link showingDraftSession}'s rule, or null when none does.
 */
export const showingDraft = (state: DraftSurfaceState): ItineraryDraft | null =>
  showingDraftSession(state)?.draft ?? null;

/**
 * DraftSessionIdentity names one staged working copy: the open of the shell that holds it, and
 * the draft itself.
 */
interface DraftSessionIdentity {
  /** The working copy the session held, or null when it had staged none. */
  readonly draftId: number | null;
  /** The open of the shell the session is. */
  readonly sessionId: number;
}

/**
 * draftSessionIdentity reads which session sits in the slot `surface` names and which working
 * copy it holds, or null when the slot is empty.
 *
 * A verb that asks the reader before it acts on a session reads it before the question and asks
 * {@link holdsDraftSession} once it is answered: another draft may be staged in the session while
 * the question is open, and the slot's name alone does not tell it apart.
 */
export const draftSessionIdentity = (
  state: DraftSurfaceState,
  surface: DraftSurface,
): DraftSessionIdentity | null => {
  const session = surface === "import" ? state.importSession : state.suggestSession;

  return session === null ? null : { draftId: session.draftId, sessionId: session.sessionId };
};

/**
 * holdsDraftSession reports whether the slot `surface` names still holds the session and the
 * working copy `sent` names. It is false for a slot read empty, since nothing was sent for it.
 *
 * An edit of the draft keeps its `draftId`, so a draft the reader went on editing is the same
 * working copy. A preview read again and another candidate staged are new ones.
 */
export const holdsDraftSession = (
  state: DraftSurfaceState,
  surface: DraftSurface,
  sent: DraftSessionIdentity | null,
): boolean => {
  const standing = draftSessionIdentity(state, surface);

  return (
    sent !== null &&
    standing !== null &&
    standing.sessionId === sent.sessionId &&
    standing.draftId === sent.draftId
  );
};

/**
 * holdDuringDraftCommit refuses a verb that would write the session of `surface`, end it, or
 * stage another draft in it, while that session's draft is being committed, and answers null
 * otherwise.
 *
 * A draft's commit holds its session for the span of its create (`holdEditorFor` of the edit
 * handlers names the session it commits). The create sends the session and its draft as they
 * stand when it goes out, and the session closes as it lands, so a write made meanwhile reaches
 * no itinerary, and an end or another draft would leave the itinerary it makes with no session to
 * land on. A back, a discard, an open of another surface over it, a verb that stages another
 * draft, a setter of the session and a write to its draft answer `conflict` meanwhile, and are
 * sent again once the commit has settled.
 *
 * @param verb - The verb's own words for the refusal, as in `discard import`.
 */
export const holdDuringDraftCommit = (
  ctx: StudioToolContext,
  surface: DraftSurface,
  verb: string,
): ToolFailure | null =>
  ctx.ui.getState().editorReservation?.session === surface
    ? {
        code: "conflict",
        error: `${verb}: the ${draftSurfaceNames[surface]} draft is being saved; send it again once its commit has settled`,
        ok: false,
      }
    : null;

/**
 * holdDuringPreview refuses a write to the import's staged draft while a preview that replaces it
 * is pending, and answers null otherwise.
 *
 * A change of an option the preview depends on (the activity, the granularity) previews the
 * import again, settling first and then out (`settling`, `previewing`), and the preview rebuilds
 * the draft from scratch as it lands. A write to the draft it replaces would answer `ok` and be
 * gone a moment later, so it answers `conflict` meanwhile, and is sent again once the preview
 * has landed or been refused. A suggestion's draft is never previewed again, so it is never held
 * here.
 *
 * @param verb - The verb's own words for the refusal, as in `toggle import mode`.
 */
export const holdDuringPreview = (
  ctx: StudioToolContext,
  surface: DraftSurface,
  verb: string,
): ToolFailure | null => {
  const status = surface === "import" ? ctx.ui.getState().importSession?.status : undefined;

  return status?.kind === "settling" || status?.kind === "previewing"
    ? {
        code: "conflict",
        error: `${verb}: the ${draftSurfaceNames[surface]} draft is being previewed again for a changed option; send it again once the preview lands`,
        ok: false,
      }
    : null;
};

/**
 * holdDraftWrite refuses a write to the staged draft of `surface` while that draft is being
 * committed ({@link holdDuringDraftCommit}) or replaced by a pending preview
 * ({@link holdDuringPreview}), and answers null otherwise.
 *
 * @param verb - The verb's own words for the refusal, as in `set import segment modes`.
 */
export const holdDraftWrite = (
  ctx: StudioToolContext,
  surface: DraftSurface,
  verb: string,
): ToolFailure | null =>
  holdDuringDraftCommit(ctx, surface, verb) ?? holdDuringPreview(ctx, surface, verb);

/**
 * holdShowingDraft refuses a write to the staged draft that answers for the editor while that
 * draft is being committed or replaced by a pending preview ({@link holdDraftWrite}). It answers
 * null otherwise, and while no draft surface shows.
 *
 * @param verb - The verb's own words for the refusal, as in `rename segment`.
 */
export const holdShowingDraft = (ctx: StudioToolContext, verb: string): ToolFailure | null => {
  const surface = showingDraftSurface(ctx.ui.getState());

  return surface === null ? null : holdDraftWrite(ctx, surface, verb);
};
