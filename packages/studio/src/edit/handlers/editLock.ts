import { failureFromThrown } from "../../bus/rules/handlerErrors.js";
import type { ToolFailure, ToolResult } from "../../bus/rules/types.js";
import {
  type ActiveEditEngine,
  selectActiveEditEngine,
} from "../../chrome/rules/agentSelectors.js";
import type { UiState } from "../../chrome/stores/uiStore.js";
import { type CollabLockKind, collabLockKey } from "../../collab/stores/collab.js";
import {
  draftSurfaceNames,
  showingDraft,
  showingDraftSession,
  showingDraftSurface,
} from "../../itinerary/rules/draftSurface.js";
import type { ItineraryDraft } from "../../itinerary/rules/import.js";
import type { CollabSeam, StudioToolContext } from "../../viewer/rules/context.js";
import { SPLIT_PICK_GESTURE, selectEditorTakenBy } from "../rules/editorTaken.js";

/**
 * EDIT_IN_PROGRESS_PREFIX tags every structured failure the one-edit-at-a-time
 * guard returns. A caller (the bus surface, a component dispatch site) branches
 * on the prefix without parsing the rest of the message, so the human-driven
 * surfaces can recognise the rejection and raise the "finish or cancel your
 * current edit first" banner. The kind that follows names the engine already
 * armed (directions / linestring / point / poi-pick / zone), is `split-pick`
 * when what is armed is a split pick and no engine, and is `create` while a
 * create's request holds the editor.
 */
const EDIT_IN_PROGRESS_PREFIX = "edit-in-progress";

/**
 * editInProgressError is the single structured failure the one-session-at-a-time
 * invariant returns when another authoring engine is already armed (segment,
 * waypoint, OR zone). It is the seam every editBegin/select/open gate shares so
 * the policy reads identically across the three authoring families: only the
 * family the caller guards differs. The code is a tagged literal
 * (`edit-in-progress: <kind>`) so a caller can branch on it without parsing the
 * message.
 *
 * A gesture that holds the map as an engine does is refused by it too: a split pick armed with
 * no engine answers under the kind `split-pick`.
 */
export const editInProgressError = (kind: string): ToolFailure => ({
  code: "edit-in-progress",
  error: `${EDIT_IN_PROGRESS_PREFIX}: ${kind}`,
  ok: false,
});

/**
 * isEditInProgressError reports whether a tool result is a one-edit-at-a-time
 * rejection, so a human-driven dispatch site can decide to surface the shared
 * banner. It branches on the structured `edit-in-progress` code rather than the
 * message text. The kind suffix is read by the copy: `refusedForCreate` of
 * `strings/rules/formError.ts` reads `edit-in-progress: create`, and its suites
 * build the refusal through {@link editInProgressError}, so the tag and the
 * `create` kind are held there.
 */
export const isEditInProgressError = (result: ToolResult): boolean =>
  !result.ok && result.code === "edit-in-progress";

/**
 * COLLAB_LOCKED_PREFIX tags the structured failure a lock-aware editBegin returns
 * when a collaborator holds the entity's soft-lock. The peer holder id follows the
 * prefix (`collab-locked: <holderId>`) so the collaboration observer resolves it to
 * a display name without re-deriving the entity; a caller that only needs the
 * reason branches on the `collab-locked` code instead. It is deliberately distinct
 * from EDIT_IN_PROGRESS_PREFIX: that is the LOCAL one-edit-at-a-time gate, this is a
 * REMOTE peer holding the entity.
 */
export const COLLAB_LOCKED_PREFIX = "collab-locked";

/**
 * collabLockedError is the structured failure a lock-aware edit returns when a
 * collaborator holds the entity's soft-lock. It carries the peer holder id in the
 * tagged message so the observer can surface a "{name} is editing this" warning; an
 * unknown holder (a transport failure that resolved as not-acquired with no holder)
 * tags the empty suffix and the observer falls back to a generic phrase.
 */
export const collabLockedError = (holderId?: string): ToolFailure => ({
  code: "collab-locked",
  error: `${COLLAB_LOCKED_PREFIX}: ${holderId ?? ""}`,
  ok: false,
});

/**
 * guardCollabLock is the fast LOCAL soft-lock check a lock-aware editBegin runs
 * before touching the network: it scans the mirrored per-resource collab lock maps
 * and refuses when the entity is held by ANY collaborator other than the local user
 * (a slice only ever holds peers' locks, since the session drops self-echoes, so a
 * present lock is always a peer's). An entity id is unique to its owning resource,
 * so at most one resource's lock map carries the key; the scan stops at the first
 * holder. Returns the structured `collab-locked` failure naming the holder, or null
 * when the entity is free (or held by the local user).
 *
 * The local user id is resolved LAZILY, only once a holder is found, so the
 * overwhelmingly common no-lock path (every collab-off surface, every entity a
 * peer is not touching) never reads identity, and a lock check is inert against a
 * surface that carries no collaboration state. It is the instant fail so a user
 * clicking an entity a teammate is editing learns why without a round-trip; the
 * server acquire (see {@link acquireCollabLock}) is still the authority.
 */
export const guardCollabLock = (
  ctx: StudioToolContext,
  kind: CollabLockKind,
  id: string,
): ToolFailure | null => {
  const lockKey = collabLockKey(kind, id);
  let holder: string | undefined;
  for (const resourceState of Object.values(ctx.ui.getState().collabByResource)) {
    const found = resourceState.locks[lockKey];
    if (found !== undefined) {
      holder = found;
      break;
    }
  }

  if (holder === undefined) {
    return null;
  }

  // A lock exists: resolve the local user only now to compare, so a free entity
  // never touches identity.
  if (holder !== ctx.viewer.getUserId()) {
    return collabLockedError(holder);
  }

  return null;
};

/**
 * acquireCollabLock runs the two-stage soft-lock acquisition a lock-aware editBegin
 * performs before arming its session: the fast LOCAL slice check (guardCollabLock)
 * that refuses instantly when a peer already holds the entity, then, when the
 * collaboration seam is present, the authoritative server acquire, refusing with
 * the peer holder the contention named. It returns the structured `collab-locked`
 * failure on either refusal, or null when the lock is the local user's to take (or
 * when there is no collaboration seam at all, the single-editor path). ctx is the
 * first positional parameter.
 *
 * A server acquire that does not settle the question at all (a 400 on a refused
 * write, a 403, a 404, a 5xx, a dropped socket) is classified for what it is by
 * {@link failureFromThrown} rather than reported as contention. The two are not
 * neighbouring shades of the same answer: contention is the lock system working and
 * naming a member, while a transport failure means nobody ever asked. Reporting the
 * second as the first would produce the one message a user can do nothing about and no
 * log will explain: "someone else is editing this" on an itinerary with a single
 * editor, and on the add path against an entity id that did not exist a moment ago.
 * The classified code carries the server's own localized sentence as `detail`, so
 * the alert says what actually went wrong instead of the per-code copy for a
 * contention that is not happening.
 *
 * The studio's own recognizers classify it too, so a lock the seam refuses before asking
 * the server, because the host says the member only watches, answers `forbidden` as the
 * server's 403 for the same lock does, rather than reading as a fault of the studio.
 *
 * @param kind - The entity's family, as the soft-lock keys it.
 * @param id - The entity's id.
 */
export const acquireCollabLock = async (
  ctx: StudioToolContext,
  kind: CollabLockKind,
  id: string,
): Promise<ToolFailure | null> => {
  const localBlock = guardCollabLock(ctx, kind, id);
  if (localBlock) {
    return localBlock;
  }

  const collab = ctx.collab;
  if (!collab) {
    return null;
  }

  let result: Awaited<ReturnType<CollabSeam["acquireLock"]>>;
  try {
    result = await collab.acquireLock({ id, kind });
  } catch (error) {
    // A rejection with no answer, or a 5xx, may have left the lock taken all the same: the
    // collaboration engine gives such a lock back in the background, so nothing is released here.
    return failureFromThrown(error);
  }

  return result.acquired ? null : collabLockedError(result.holderId);
};

/**
 * releaseCollabEntity tears the local user's collaboration hold on an entity down
 * on commit or cancel: it clears the live draft (so a peer's ghost preview drops at
 * once rather than lingering) and releases the soft-lock. It never throws into the
 * teardown path. A release that failed is the seam's to recover, not this caller's: no
 * TTL frees a lock while its member's editor stream stays open, so the collaboration
 * engine asks for it again in the background until the API lets it go or the entity is
 * armed again. A no-op when the collaboration seam is absent (the single-editor path).
 * ctx is the first positional parameter.
 *
 * It returns a promise that settles once the release has, and never rejects. Every teardown
 * fires and forgets it; a caller whose next request must find the lock given back awaits it.
 */
export const releaseCollabEntity = (
  ctx: StudioToolContext,
  kind: CollabLockKind,
  id: string,
): Promise<void> => {
  const collab = ctx.collab;
  if (!collab) {
    return Promise.resolve();
  }

  // Each call stands alone in its own `try`: a seam whose socket has closed may throw before it
  // returns a promise, and a teardown runs after the write it follows has landed. A draft that
  // could not be cleared is no reason to keep the lock, so the release is still asked for.
  try {
    collab.clearDraft({ id, kind });
  } catch {
    // The peer's ghost of this draft ends with the lock, or with the lock's TTL.
  }

  try {
    // A rejection is the seam's to recover: the collaboration engine asks again for a release
    // that failed.
    return Promise.resolve(collab.releaseLock({ id, kind })).catch(() => {});
  } catch {
    // A seam that threw before it asked anything leaves nothing this teardown could ask in its
    // place, and the teardown runs on.
    return Promise.resolve();
  }
};

/**
 * editEngineTargetsSegment reports whether the armed authoring engine is the
 * segment edit keyed on segmentId. Used by the segment-side gates to allow the
 * no-op case: re-selecting or re-beginning the exact segment already under
 * edit stays allowed, while targeting a different segment (or any waypoint) is
 * blocked.
 */
const editEngineTargetsSegment = (engine: ActiveEditEngine, segmentId: string): boolean =>
  (engine.kind === "directions" || engine.kind === "linestring") && engine.segmentId === segmentId;

/**
 * editEngineTargetsWaypoint reports whether the armed authoring engine is the
 * waypoint session keyed on waypointId. The waypoint-side mirror of
 * editEngineTargetsSegment: re-selecting or re-beginning the exact waypoint
 * already under edit stays allowed, anything else is blocked.
 */
const editEngineTargetsWaypoint = (engine: ActiveEditEngine, waypointId: string): boolean =>
  (engine.kind === "point" || engine.kind === "poi-pick") && engine.waypointId === waypointId;

/**
 * editEngineTargetsZone reports whether the armed authoring engine is the zone
 * edit keyed on zoneId. The zone-family analogue of editEngineTargetsSegment /
 * editEngineTargetsWaypoint: re-arming the exact zone already under edit stays
 * allowed (a no-op the store absorbs), anything else is blocked.
 */
const editEngineTargetsZone = (engine: ActiveEditEngine, zoneId: string): boolean =>
  engine.kind === "zone" && engine.zoneId === zoneId;

/**
 * namesEntityBehind reads whether a begin names a segment or a waypoint the itinerary behind a
 * showing draft holds and the draft does not. An id both hold is the draft's while its surface
 * shows, and an id neither holds is an entity drawn from scratch, which joins the draft.
 */
const namesEntityBehind = (
  state: UiState,
  draft: ItineraryDraft,
  requested: Exclude<ActiveEditEngine, { kind: "zone" }>,
): boolean => {
  const behind = state.activeItinerary;
  if (behind === null) {
    return false;
  }

  if (requested.kind === "directions" || requested.kind === "linestring") {
    const names = (entity: { id: string }): boolean => entity.id === requested.segmentId;

    return behind.segments.some(names) && !draft.segments.some(names);
  }

  const names = (entity: { id: string }): boolean => entity.id === requested.waypointId;

  return behind.waypoints.some(names) && !draft.waypoints.some(names);
};

/**
 * guardBeginBehindSurface refuses a segment's or a waypoint's begin on the itinerary behind a
 * showing import or suggest surface, and answers null otherwise.
 *
 * While one of those surfaces shows, the editor's subject is its draft or nothing. With no draft
 * staged, a begin dispatched then names the itinerary behind the surface (a click on one of its
 * lines does), and an edit armed on it would be handed to the draft the surface stages next: the
 * draft's own edit would answer `edit-in-progress`, and the first edit's writes would reach the
 * draft. With a draft staged, a begin that names an entity the itinerary behind holds and the
 * draft does not would arm it under the draft, and its commit would reach the draft as well. So
 * either begin is refused before anything is armed, with `draft-open` and a sentence that names
 * the surface, and nothing is asked. A zone is no part of that itinerary and is not refused.
 */
const guardBeginBehindSurface = (
  state: UiState,
  requested: ActiveEditEngine,
): ToolFailure | null => {
  const surface = showingDraftSurface(state);
  if (surface === null || requested.kind === "zone") {
    return null;
  }

  const draft = showingDraft(state);
  if (draft === null) {
    return {
      code: "draft-open",
      error: `begin edit: the ${draftSurfaceNames[surface]} surface is showing with no draft staged, so the itinerary behind it takes no edit; stage a draft or close the surface first`,
      ok: false,
    };
  }

  if (!namesEntityBehind(state, draft, requested)) {
    return null;
  }

  return {
    code: "draft-open",
    error: `begin edit: the ${draftSurfaceNames[surface]} surface is showing its draft, and the begin names an entity of the itinerary behind it, which takes no edit; close the surface first`,
    ok: false,
  };
};

/**
 * guardSplitPickBehindSurface refuses a split pick on the itinerary behind a showing import or
 * suggest surface that has staged no draft, with `draft-open`, and answers null otherwise.
 *
 * A pick is a begin as an edit's is, and {@link guardBeginBehindSurface} states why the itinerary
 * behind such a surface takes none: the draft the surface stages next would find a gesture armed,
 * and its own begin would answer `edit-in-progress`. A surface whose draft is staged is the
 * pick's other refusal ({@link guardNoActiveDraft}), which reads the draft that shows.
 */
export const guardSplitPickBehindSurface = (state: UiState): ToolFailure | null => {
  const surface = showingDraftSurface(state);
  if (surface === null || showingDraft(state) !== null) {
    return null;
  }

  return {
    code: "draft-open",
    error: `begin split pick: the ${draftSurfaceNames[surface]} surface is showing with no draft staged, so the itinerary behind it takes no split; stage a draft or close the surface first`,
    ok: false,
  };
};

/**
 * guardEditBegin is the shared mutual-exclusion + idempotency runtime guard the
 * two editBegin tools call before opening a session. It encodes the one-engine
 * invariant as a single rule rather than a per-family inline expression: with no
 * engine armed it returns null (the begin proceeds); when the request re-arms the
 * exact engine already running (the same `kind`, which carries the mode for both
 * families, against the same target id) it also returns null so a re-arm of the
 * identical session is a no-op the store can absorb; otherwise an engine is armed
 * against a different target, mode, or family, and it returns the structured
 * `edit-in-progress` failure naming the armed engine's kind. The `requested` shape
 * is the engine the begin would build, so a caller passes the ActiveEditEngine its
 * input maps onto and the comparison stays a single equality.
 *
 * A split pick armed with no engine refuses every begin as well, as
 * `edit-in-progress: split-pick`: the pick is cancelled or resolved first. So does a create
 * whose request is out, as `edit-in-progress: create`: the itinerary it creates takes the editor
 * as it lands.
 *
 * A segment's or a waypoint's begin on the itinerary behind a showing import or suggest surface
 * is refused first of all, as {@link guardBeginBehindSurface} sets out.
 */
export const guardEditBegin = (state: UiState, requested: ActiveEditEngine): ToolFailure | null => {
  const behindSurface = guardBeginBehindSurface(state, requested);
  if (behindSurface) {
    return behindSurface;
  }

  // A create holds the editor while its request is out: the itinerary it creates takes the editor
  // as it lands, and an edit armed meanwhile would stand on an itinerary the editor gives up.
  if (state.editorReservation !== null) {
    return editInProgressError(state.editorReservation.kind);
  }

  const active = selectActiveEditEngine(state);
  if (!active) {
    // An armed split pick is a gesture in progress too. It mounts the cursor lock, the base-map
    // block and the pointer tooltip an edit mounts, and none of the three is counted, so an edit
    // armed over it would lose them when the pick ends. The pick's own begin refuses over an
    // edit for the same reason.
    return state.segmentSplitPick === null ? null : editInProgressError(SPLIT_PICK_GESTURE);
  }

  // Whether the armed engine targets the same entity the request names, resolved
  // per family from the requested engine's id. A zone request reads zoneId, a
  // waypoint request waypointId, a segment request segmentId, so the same
  // equality check covers all three families' idempotent re-arm.
  let sameTarget: boolean;
  if (requested.kind === "zone") {
    sameTarget = editEngineTargetsZone(active, requested.zoneId);
  } else if (requested.kind === "directions" || requested.kind === "linestring") {
    sameTarget = editEngineTargetsSegment(active, requested.segmentId);
  } else {
    sameTarget = editEngineTargetsWaypoint(active, requested.waypointId);
  }

  // Re-arming the exact same engine (same family + same id + same mode) is a
  // no-op the store absorbs; anything else is blocked while an engine is armed.
  if (sameTarget && active.kind === requested.kind) {
    return null;
  }

  return editInProgressError(active.kind);
};

/**
 * guardEditorTaken refuses a verb that would put another itinerary in the editor while something
 * holds it ({@link selectEditorTakenBy}), and answers null when the editor is free to take one.
 *
 * An engine armed on a segment, a waypoint or a zone stands on what the editor holds, with its
 * soft-lock: an itinerary swapped in under it leaves the engine on an entity the editor does
 * not show. So the verb is refused with the shared `edit-in-progress` failure, as
 * `studio.itinerary.openForEdit` refuses the same switch, and a split pick armed with no engine
 * refuses it as it refuses a begin. A create whose request is out refuses it too: the itinerary
 * it creates takes the editor as it lands.
 */
export const guardEditorTaken = (state: UiState): ToolFailure | null => {
  const takenBy = selectEditorTakenBy(state);

  return takenBy === null ? null : editInProgressError(takenBy);
};

/**
 * guardDraftCommit refuses the commit of a staged draft while another create is out, and answers
 * null when the commit may post.
 *
 * A commit puts the itinerary it creates in the editor, and so does every create: two out at once
 * would each take the editor from the other as they land. The refusal is the shared
 * `edit-in-progress: create` failure. Whatever else is armed is an edit of the draft itself,
 * since a draft stands only while its surface shows, and the commit ends it with the draft.
 */
export const guardDraftCommit = (state: UiState): ToolFailure | null =>
  state.editorReservation === null ? null : editInProgressError(state.editorReservation.kind);

/**
 * CollabEntity names one entity as the collaboration soft-lock keys it.
 */
interface CollabEntity {
  readonly id: string;
  readonly kind: CollabLockKind;
}

/**
 * editEngineEntity names the entity an authoring engine edits: the segment of a `directions` or a
 * `linestring` engine, the waypoint of a `point` or a `poi-pick` one, the zone of a `zone` one.
 */
const editEngineEntity = (engine: ActiveEditEngine): CollabEntity => {
  switch (engine.kind) {
    case "directions":
    case "linestring":
      return { id: engine.segmentId, kind: "segment" };
    case "point":
    case "poi-pick":
      return { id: engine.waypointId, kind: "waypoint" };
    case "zone":
      return { id: engine.zoneId, kind: "zone" };
  }
};

/**
 * guardEditBeginUnderLock reads the one-edit rule again once a begin's soft-lock has answered, and
 * gives the lock back when another begin armed meanwhile. It answers the refusal, or null when
 * the begin may arm the engine `requested` names.
 *
 * A begin reads {@link guardEditBegin}, awaits {@link acquireCollabLock}, then arms. The acquire
 * is a round trip, and another begin may arm while it is out: the store replaces a session on a
 * second open, so two begins that both passed the first read would both arm, the earlier
 * session gone and its lock held with nothing left to release it. This is the second read.
 *
 * Call it in the turn that arms, with no `await` between the two: an await there is the same
 * window again.
 *
 * A begin refused here gives back the lock it was granted. The one exception is an engine armed
 * meanwhile on the same entity (the same waypoint in the other mode): one entity has one lock,
 * the armed session holds it, and releasing it would leave that session unlocked.
 *
 * The rule read again is the whole of {@link guardEditBegin}, its refusal behind a showing
 * surface included: an import or a suggest surface that opened while the lock was out, or one
 * whose draft was dropped meanwhile, refuses the begin with `draft-open` and the lock is given
 * back.
 */
export const guardEditBeginUnderLock = (
  ctx: StudioToolContext,
  requested: ActiveEditEngine,
): ToolFailure | null => {
  const state = ctx.ui.getState();
  const overtaken = guardEditBegin(state, requested);
  if (!overtaken) {
    return null;
  }

  const entity = editEngineEntity(requested);
  const armed = selectActiveEditEngine(state);
  const armedEntity = armed === null ? null : editEngineEntity(armed);
  if (armedEntity?.kind !== entity.kind || armedEntity.id !== entity.id) {
    releaseCollabEntity(ctx, entity.kind, entity.id);
  }

  return overtaken;
};

/**
 * EditBeginSubject is what a segment or a waypoint begin is asked on: the working copy an import
 * or a suggestion shows, or the open itinerary, or neither. While an import or a suggest surface
 * shows it is that surface's draft or neither, and never the itinerary behind the surface.
 */
interface EditBeginSubject {
  /** The staged draft that takes the edit, as its session names it, or null when none shows. */
  readonly draftId: number | null;
  /** The open itinerary the edit is of, or null when a draft takes the edit or none is open. */
  readonly itineraryId: string | null;
}

/**
 * editBeginSubject reads what a begin dispatched over `state` is asked on.
 *
 * A staged draft takes every segment and waypoint edit while its surface shows, whatever
 * itinerary stands behind that surface, so a begin over one is asked on the draft and never on
 * that itinerary. An import or a suggest surface that shows with no draft staged leaves
 * no subject at all, so a begin asked on the itinerary reads its subject as left once such a
 * surface has opened over it.
 */
export const editBeginSubject = (state: UiState): EditBeginSubject => {
  const draftId = showingDraftSession(state)?.draftId ?? null;
  const behindSurface = showingDraftSurface(state) !== null;

  return { draftId, itineraryId: behindSurface ? null : (state.activeItinerary?.id ?? null) };
};

/**
 * editBeginSubjectLeft reports whether what a begin was asked on has left `state`: another
 * itinerary or none is open where one was, another draft or none is staged where one was.
 *
 * A begin reads {@link editBeginSubject} before its soft-lock and asks this in the turn that
 * arms, since the lock is a round trip. A begin asked on neither a draft nor an itinerary names
 * nothing that could leave, so it answers false. An itinerary that leaves from behind a staged
 * draft leaves the draft open, so it answers false there too.
 */
export const editBeginSubjectLeft = (asked: EditBeginSubject, state: UiState): boolean => {
  if (asked.draftId === null && asked.itineraryId === null) {
    return false;
  }

  const open = editBeginSubject(state);

  return open.draftId !== asked.draftId || open.itineraryId !== asked.itineraryId;
};

/**
 * guardSegmentSelection is the segment-family one-edit-at-a-time gate shared by
 * the select tool and the map-click dispatcher. It returns a structured
 * `edit-in-progress` failure when an authoring engine is armed against anything
 * other than the segment being selected (a different segment, or any waypoint),
 * and null when the selection is allowed (no engine armed, the selection clears,
 * or the selection targets the exact segment under edit). Keeping the predicate
 * here rather than inline in the handler is what makes the segment and waypoint
 * select gates symmetric by construction.
 */
export const guardSegmentSelection = (
  state: UiState,
  segmentId: string | null,
): ToolFailure | null => {
  const engine = selectActiveEditEngine(state);
  if (!engine) {
    return null;
  }

  // Clearing the selection is always allowed; the focus moving off an entity
  // never conflicts with an open edit.
  if (segmentId === null) {
    return null;
  }

  if (editEngineTargetsSegment(engine, segmentId)) {
    return null;
  }

  return editInProgressError(engine.kind);
};

/**
 * guardWaypointSelection is the waypoint-family mirror of guardSegmentSelection:
 * it blocks selecting a different waypoint (or any segment) while an engine is
 * armed, and allows the clear, the no-engine case, and re-selecting the exact
 * waypoint under edit.
 */
export const guardWaypointSelection = (
  state: UiState,
  waypointId: string | null,
): ToolFailure | null => {
  const engine = selectActiveEditEngine(state);
  if (!engine) {
    return null;
  }

  if (waypointId === null) {
    return null;
  }

  if (editEngineTargetsWaypoint(engine, waypointId)) {
    return null;
  }

  return editInProgressError(engine.kind);
};

/**
 * restoreEnrichmentSnapshot rolls activeEnrichments back to the set a waypoint
 * session captured at begin. A `poi-pick` session auto-adds the POIs overlay so
 * the user can see the features to click; restoring the snapshot turns that
 * overlay back off when the session ends, while leaving pre-existing user
 * toggles untouched. The restore is exact: it disables any slug the session
 * added that the snapshot does not carry, and re-enables any slug the snapshot
 * carried that the session has since dropped. The dispatch goes through the
 * canonical setEnrichment store action so the same path covers a human toggle
 * and a lifecycle restore. Shared so the waypoint commit/cancel tools and the
 * cross-family `teardownActiveEditSession` all close the overlay loop one way.
 */
const restoreEnrichmentSnapshot = (ctx: StudioToolContext, snapshot: readonly string[]): void => {
  const active = ctx.ui.getState().activeEnrichments;
  const snapshotSet = new Set(snapshot);

  // Disable any slug the session added but the snapshot does not carry.
  for (const slug of active) {
    if (!snapshotSet.has(slug)) {
      ctx.ui.getState().setEnrichment(slug, false);
    }
  }

  // Re-enable any slug the snapshot carried but the session has since dropped
  // (defensive: the session typically only adds, but a flow that turns a slug off
  // still gets an exact restore).
  const activeSet = new Set(active);
  for (const slug of snapshot) {
    if (!activeSet.has(slug)) {
      ctx.ui.getState().setEnrichment(slug, true);
    }
  }
};

/**
 * restoreWaypointSessionView rolls the studio's POI view back to what a waypoint
 * session captured at begin: both the enrichment slugs (restoreEnrichmentSnapshot)
 * and the grouped per-layer visibility (setPoiGroups with the recorded group
 * snapshot). A `poi-pick` session reveals every POI group so the full set is
 * clickable; restoring the group snapshot returns the user's pre-session
 * visibility (e.g. only water + parking) while restoreEnrichmentSnapshot handles
 * any non-POI overlay the session touched. The two converge to the consistent
 * pre-session state: setPoiGroups itself reconciles the `pois` enrichment, so a
 * session that revealed groups (adding `pois`) and a snapshot of zero groups
 * (removing it) settle without the two restores fighting. It is the single
 * waypoint-teardown view-restore the commit, cancel, and navigate-away paths all
 * call, so they cannot drift.
 */
export const restoreWaypointSessionView = (
  ctx: StudioToolContext,
  session: { enrichmentSnapshot: readonly string[]; poiGroupSnapshot: readonly string[] },
): void => {
  restoreEnrichmentSnapshot(ctx, session.enrichmentSnapshot);
  ctx.ui.getState().setPoiGroups([...session.poiGroupSnapshot]);
};

/**
 * teardownSegmentEdit discards the armed segment edit: its map engine, its store session and its
 * soft-lock. A no-op when none is armed.
 */
const teardownSegmentEdit = (ctx: StudioToolContext): void => {
  const session = ctx.ui.getState().segmentEditSession;
  if (session === null) {
    return;
  }

  // Capture the locked segment id before the session clears, so the
  // navigate-away release targets the right entity.
  const lockedSegmentId = session.segmentId;
  // endSegmentEdit releases the map locks the edit held (drag-pan + the
  // base-map-switch block) internally. Then refresh the itinerary tiles on the
  // settled frame (mirroring the zone branch below) so a segment saved during
  // a still-armed edit (a commit kept the session open and never refetched)
  // repaints its CURRENT geometry when the panel closes via navigate-away,
  // rather than the stale tile the cache still holds. The settled variant defers
  // the bust past endSegmentEdit's synchronous paint reapply.
  ctx.map?.endSegmentEdit();
  ctx.map?.refreshItineraryTilesWhenSettled();
  ctx.ui.getState().cancelSegmentEdit();
  // Release the collaboration hold on the navigate-away discard: the editCancel /
  // editCommit tools own the release on their own paths, but a sidenav-back /
  // itinerary switch routes here instead, so the lock must release here too or an
  // abandoned edit would hold the entity until the server TTL. Best-effort; inert
  // without a collab seam.
  releaseCollabEntity(ctx, "segment", lockedSegmentId);
};

/**
 * teardownWaypointEdit discards the armed waypoint session: the POI view it changed, its map
 * engine, its store session and its soft-lock. A no-op when none is armed.
 */
const teardownWaypointEdit = (ctx: StudioToolContext): void => {
  const session = ctx.ui.getState().waypointEditSession;
  if (session === null) {
    return;
  }

  restoreWaypointSessionView(ctx, session);
  // endWaypointEdit disposes the marker engine; refresh the itinerary tiles on
  // the settled frame (the waypoint twin of the segment + zone branches) so a
  // waypoint moved during a still-armed edit lands its current position into the
  // tile on a save-then-navigate-away, and the stale copy at the old position is
  // evicted rather than lingering until a pan/zoom.
  ctx.map?.endWaypointEdit();
  ctx.map?.refreshItineraryTilesWhenSettled();
  ctx.ui.getState().cancelWaypointEdit();
  // Release the collaboration hold on the navigate-away discard (see the segment
  // branch above).
  releaseCollabEntity(ctx, "waypoint", session.waypointId);
};

/**
 * teardownZoneEdit discards the armed zone session: its map engine, its store session and its
 * soft-lock. A no-op when none is armed.
 */
const teardownZoneEdit = (ctx: StudioToolContext): void => {
  const session = ctx.ui.getState().zoneEditSession;
  if (session === null) {
    return;
  }

  // Capture the locked zone id before the session clears. A zone lock spans the
  // armed session's whole life (a commit stays armed), so this navigate-away path
  // is the release point for a committed-but-still-armed zone.
  const lockedZoneId = session.zoneId;
  // endZoneEdit disposes the engine and lowers the terrain block internally,
  // restoring the zone's tile copy (dropping the exclusion filter); the store
  // session clears alongside it. Then refresh the zone tiles so a zone saved
  // during a still-armed edit (a reshape commit kept the session armed and never
  // refetched) repaints its CURRENT geometry when the panel closes, rather than
  // the stale tile the cache still holds and would reveal the instant the filter
  // clears. The bust runs AFTER endZoneEdit: the engine is disposed and the map
  // idle, so setTiles reliably refetches (the setTiles-mid-edit constraint).
  // This is the panel-close teardown (the sidenav-back path routes here), so it
  // is the seam that lands a saved reshape into the tile on close; editCommit
  // itself stays armed and never refetches.
  ctx.map?.endZoneEdit();
  ctx.map?.refreshZoneTiles();
  ctx.ui.getState().cancelZoneEdit();
  // Release the collaboration hold on the navigate-away discard (see the segment
  // branch above).
  releaseCollabEntity(ctx, "zone", lockedZoneId);
};

/**
 * teardownActiveEditSession discards whichever authoring session is armed and
 * leaves the studio in the clean, no-edit state: the single navigate-away
 * teardown every family shares. It is the union of the families' teardowns,
 * branching on which session is open:
 *
 * - a segment edit disposes the map engine (`endSegmentEdit`, which releases the
 *   map locks the edit held) and closes the store session (`cancelSegmentEdit`);
 * - a waypoint session restores the pre-session POI view (the enrichment set
 *   AND the grouped per-layer visibility, so a `poi-pick` that revealed every
 *   POI group returns to the user's filter), disposes the map engine
 *   (`endWaypointEdit`), and closes the store session (`cancelWaypointEdit`),
 *   which itself restores the saved waypoint shape on an `update` cancel;
 * - a zone session disposes the map zone engine (`endZoneEdit`, which restores
 *   the zone's hidden tile copy and lowers the terrain block) and closes the
 *   store session (`cancelZoneEdit`). A zone session holds no POI view to
 *   restore, so there is no view-snapshot step.
 *
 * Every branch runs so a (tool-layer-impossible) double-armed state still tears
 * fully down; mutual exclusion is enforced at the editBegin gates, so in
 * practice exactly one branch fires. A no-op when nothing is armed, so a
 * defensive call from any navigate-away site is safe. It is the silent-discard
 * teardown: every leave site (itinerary switch, sidenav back, router exit)
 * routes through it so the three authoring families discard identically by
 * construction, not by parallel code.
 *
 * It also disarms a split pick, which is a gesture on a segment of the itinerary being left, and
 * lowers the hand-off a run named, with a session armed or none.
 */
export const teardownActiveEditSession = (ctx: StudioToolContext): void => {
  // Whatever the run handed over, it is not handed over any more: every leave site routes
  // here, so this is the one place that sees a session end regardless of which family
  // held it. The run-lock carve-out additionally requires the entity to be ARMED, so a
  // slot this misses can never unlock a control: clearing here keeps the state honest
  // rather than load-bearing.
  ctx.ui.getState().setAgentHandoff(null);

  // A split pick is a gesture on a segment of the itinerary being left, and it holds the
  // cursor and the base map as an edit does, so it is disarmed with whatever session is armed.
  ctx.ui.getState().setSegmentSplitPick(null);

  // The three branches carry deliberately different teardown weights because each
  // family's begin reaches a different distance into the studio: a segment edit
  // touches only the map engine + the store session, so its teardown is just the
  // inverse (no studio state to roll back); a waypoint session also mutated the POI
  // view (a poi-pick reveals every POI group + the POIs overlay), so it must
  // restore that snapshot or the reveal leaks past the edit; a zone session left a
  // stale tile copy behind a hidden-zone filter. All three refresh their tiles
  // after the engine disposes so a save-then-navigate-away repaints the current
  // geometry on close (the itinerary families via the settled-frame bust, the zone
  // family via refreshZoneTiles) rather than the stale tile the cache still holds.
  teardownSegmentEdit(ctx);
  teardownWaypointEdit(ctx);
  teardownZoneEdit(ctx);
};

/**
 * returnToStudioList returns the studio sidenav to the itinerary list. It tears
 * down whichever authoring session is armed, navigates the URL back to a bare
 * /studio (the source of truth for "no itinerary, no openContent"), and clears
 * the store slots the secondary surfaces set so the layout collapses back to the
 * tree even when the router seam is absent (render-free tests, the embed). It is
 * the shared leave-the-editor path: the sidenav-back tool runs it after its
 * confirm gate, and the zone delete tool runs it when the deleted zone is the
 * one open, so a delete from inside the editor lands back on the list rather
 * than on a stale, now-empty detail surface. A deleted itinerary takes
 * {@link leaveDeletedItinerary}.
 */
export const returnToStudioList = (ctx: StudioToolContext): void => {
  teardownActiveEditSession(ctx);

  ctx.url?.write({ creating: undefined, itinerary_id: undefined });
  ctx.ui.getState().setOpenContent(null);
  ctx.ui.getState().setActiveItinerary(null);
  ctx.ui.getState().setActiveZone(null);
  // The band preview leaves with the zone, exactly as it does on the zone surface's own
  // path (returnFromZoneSurface): both are leave-the-zone paths. Left in place, a reachability
  // zone's contours and its origin marker stay painted over a map with nothing left to explain
  // them.
  ctx.ui.getState().setZonePreview(null);
  ctx.ui.getState().select(null);
};

/**
 * leaveDeletedItinerary closes what the studio holds of an itinerary that is deleted, read at the
 * moment of the call, and nothing else the reader has open. It serves a delete made here and one
 * a collaborator made.
 *
 * Each thing an itinerary can hold is asked for by name:
 *
 * - A split pick armed on one of its segments, which is disarmed.
 * - A segment edit or a waypoint session. An import or a suggestion that shows a draft takes
 *   every segment and waypoint edit, so a session armed while one does edits that draft and
 *   stays. Any other session edits the open itinerary: it is torn down with its engine and its
 *   soft-lock, and the hand-off a run named on it is lowered.
 * - The selection, which names a segment or a waypoint under the same rule.
 * - The itinerary slot and the URL's `itinerary_id`, which together show its detail. The slot is
 *   cleared before the URL is written, and the write names that key alone.
 *
 * A surface the reader opened over the itinerary stays as it is. A zone surface keeps its zone,
 * its preview and the reshape armed on it, which is unsaved work on an entity that still exists.
 * A create, an import and a suggestion keep their draft. With the slot and the URL key gone from
 * under it, that surface lands on the list when it closes.
 *
 * {@link returnToStudioList} is not taken: it closes every surface and discards every session,
 * which a reader's own way back asks about first and a delete cannot.
 *
 * Nothing but the split pick is touched when `itineraryId` is not the open itinerary.
 */
export const leaveDeletedItinerary = (ctx: StudioToolContext, itineraryId: string): void => {
  const ui = ctx.ui.getState();

  if (ui.segmentSplitPick?.itineraryId === itineraryId) {
    ui.setSegmentSplitPick(null);
  }

  if (ui.activeItinerary?.id !== itineraryId) {
    return;
  }

  if (showingDraft(ui) === null) {
    ui.setAgentHandoff(null);
    teardownSegmentEdit(ctx);
    teardownWaypointEdit(ctx);
    ctx.ui.getState().select(null);
  }

  // The slot first, then the URL. A host may mirror the write into an activation of no
  // itinerary before the write returns, and an activation that still finds the deleted itinerary
  // in the slot reads a departure and discards every session, the zone's included.
  ctx.ui.getState().setActiveItinerary(null);
  ctx.url?.write({ itinerary_id: undefined });
};

/**
 * returnFromZoneSurface closes the zone surface and reveals whatever the sidenav
 * was showing before it: the itinerary the user was editing when they opened a
 * zone, or the collections tree when there was none.
 *
 * It is deliberately NOT {@link returnToStudioList}. The zone surface renders
 * OVER the url's itinerary detail (the sidenav cascade resolves the open content
 * slot first), so leaving it only needs to clear the zone's own slots: navigating
 * to a bare /studio and nulling the active itinerary would throw away the route
 * the user was working on to close a panel they opened beside it. With the url
 * untouched, the cascade lands on the itinerary detail when a detail key is still
 * present and on the collections tree when none is, which is the same place the
 * full leave-the-editor path lands, for the case where there was nothing behind
 * the zone.
 *
 * The zone's own session is torn down first, with the hand-off a run named on a zone, and no
 * other. A segment edit, a waypoint session or a split pick armed while the surface showed is
 * work on the itinerary behind it, which the close shows again: it stays armed, with its engine,
 * its soft-lock and its hand-off. {@link teardownActiveEditSession} is the leave of the whole
 * editor and is not taken here.
 */
export const returnFromZoneSurface = (ctx: StudioToolContext): void => {
  if (ctx.ui.getState().agentHandoff?.kind === "zone") {
    ctx.ui.getState().setAgentHandoff(null);
  }

  teardownZoneEdit(ctx);

  ctx.ui.getState().setOpenContent(null);
  ctx.ui.getState().setActiveZone(null);
  // The band preview belongs to the surface that was configuring it, so it leaves
  // with it: otherwise a cancelled create leaves its contours painted over a map
  // that no longer has anything to explain them.
  ctx.ui.getState().setZonePreview(null);
  ctx.ui.getState().select(null);
};

/**
 * maybeResetCopilotOnSwitch resets the co-pilot when the studio opens a DIFFERENT
 * editable resource (an itinerary or a zone). The co-pilot's threads live in the tab
 * store for the whole studio session, so without this the prior resource's conversation
 * leaks into the next: the next "Ask the co-pilot" reveals that stale thread rather than
 * a fresh one. It fires only on a real switch (a new non-null id that differs from the
 * previous) and NEVER while the co-pilot is driving: the agent's own edit can change the
 * active id, and a reset then would close the running thread out from under it. Callers
 * capture the pre-switch id, run their setActive* mutation, then pass both ids here; it
 * runs synchronously with that mutation so the panel never flashes the stale thread open.
 *
 * @param previousId - The resource open before the switch, or null for none.
 * @param nextId - The resource the switch opens, or null for none.
 */
export const maybeResetCopilotOnSwitch = (
  ctx: StudioToolContext,
  previousId: string | null,
  nextId: string | null,
): void => {
  if (nextId !== null && nextId !== previousId && !ctx.ui.getState().agentDriving) {
    ctx.tabs?.reset();
  }
};
