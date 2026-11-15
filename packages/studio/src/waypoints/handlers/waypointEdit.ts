import type { ItineraryWaypoint } from "@mountaya/client";
import { DEFAULT_WAYPOINT_COLOR, DEFAULT_WAYPOINT_ICON } from "@mountaya/elements/icons";

import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolFailure, ToolResult } from "../../bus/rules/types.js";
import {
  resolveMutationSink,
  sinkCreatedWaypoint,
  type WaypointCommitPayload,
} from "../../data/handlers/mutationSink.js";
import {
  acquireCollabLock,
  editBeginSubject,
  editBeginSubjectLeft,
  guardEditBegin,
  guardEditBeginUnderLock,
  releaseCollabEntity,
  restoreWaypointSessionView,
} from "../../edit/handlers/editLock.js";
import { refuseReadOnlyItinerary } from "../../edit/handlers/editor.js";
import {
  DISPLAY_NAME_MAX_LENGTH,
  DISPLAY_NAME_MIN_LENGTH,
  fitDisplayName,
} from "../../edit/rules/draftMetadata.js";
import { showingDraft } from "../../itinerary/rules/draftSurface.js";
import { POI_GROUP_COUNT } from "../../search/rules/poiGroups.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";
import { entitlementWithheld } from "../../viewer/rules/viewer.js";
import { makeWaypointId } from "../rules/defaults.js";
import { type WaypointPoiSeed, waypointEditSessionMark } from "../stores/waypointEdit.js";
import { poiCategoryWaypointStyle } from "./poiWaypointStyle.js";

/**
 * buildWaypointCommitPayload reads the active waypoint session and shapes the sink's
 * WaypointCommitPayload from it: the resolved Point geometry, the persist intent + mode, and the
 * draft's display attributes. It is the single place that reads the session into a commit (the
 * input stays narrow so a caller cannot inject a draft that bypasses the session's recorded
 * history); the sink then decides where the commit lands (persisted vs. draft). It returns a
 * structured ToolResult failure when there is no matching session or the draft has no position.
 * Kept private to this module since it is only the lifecycle commit's session-reading helper.
 *
 * It is also where a nameless point of interest is refused. A `poi` always carries a name, and the
 * API answers a `poi` created without one with a 400; the panel's own Save fills an unnamed create
 * with the icon's default name before it commits, so a create reaching here without one came from a
 * path that skipped that, and is told why before the request goes out. An update never clears a
 * name (a blank one is left out of the write, keeping the saved name), so only a create is checked.
 */
const buildWaypointCommitPayload = (
  ctx: StudioToolContext,
  itineraryId: string,
  waypointId: string,
): WaypointCommitPayload | ToolFailure => {
  const session = ctx.ui.getState().waypointEditSession;
  if (!session || session.waypointId !== waypointId) {
    return {
      code: "no-session",
      error: "commit waypoint edit: no active session for this waypoint",
      ok: false,
    };
  }

  const { draft } = session;
  if (!draft.lngLat) {
    return {
      code: "invalid-input",
      error:
        "commit waypoint edit: the draft has no position, so place the waypoint on the map first",
      ok: false,
    };
  }

  const geojson = { coordinates: [...draft.lngLat], type: "Point" as const };
  // The draft's mode mirrors the engine: `point` becomes a plain `point` waypoint, `poi-pick`
  // becomes a `poi`-mode waypoint so the API keeps the POI provenance.
  const mode = session.mode === "poi-pick" ? "poi" : "point";

  if (session.intent === "create" && mode === "poi" && draft.name.trim() === "") {
    return {
      code: "invalid-input",
      error: `commit waypoint edit: a point of interest needs a name of ${DISPLAY_NAME_MIN_LENGTH} to ${DISPLAY_NAME_MAX_LENGTH} characters`,
      ok: false,
    };
  }

  return {
    color: draft.color,
    geojson,
    icon: draft.icon,
    intent: session.intent,
    itineraryId,
    mode,
    name: draft.name,
    waypointId,
  };
};

/**
 * applyWaypointDraftFromStore re-seeds the map's waypoint draft marker from the store's current
 * draft after an undo/redo. A draft with no lngLat, a create undone back past its first placement,
 * takes the marker off the map, so the map shows what the store holds: nothing placed. A no-op
 * against a null map.
 */
const applyWaypointDraftFromStore = (ctx: StudioToolContext): void => {
  const draft = ctx.ui.getState().waypointEditSession?.draft;
  if (draft === undefined) {
    return;
  }

  if (draft.lngLat === null) {
    ctx.map?.clearWaypointDraft();

    return;
  }

  ctx.map?.applyWaypointDraft({
    color: draft.color,
    icon: draft.icon,
    lngLat: draft.lngLat,
  });
};

/**
 * recolorWaypoint persists a new color for one persisted waypoint, writing through to the API. The
 * optimistic patch recolors the waypoint in the open itinerary so the sidenav row + (on the next
 * tile refetch) the on-map sprite pick up the change instantly. Operates on a SAVED waypoint:
 * mid-edit color changes go through `studio.itinerary.waypoint.editSetColor` against the active
 * draft. Persisting + editing, so it needs the api seam and the "editor" capability.
 */
export const recolorWaypoint: StudioToolDefinition<"studio.itinerary.waypoint.recolor"> = {
  handler: (ctx, input) =>
    resolveMutationSink(ctx).recolorWaypoint(ctx, {
      color: input.color,
      itineraryId: input.itineraryId,
      waypointId: input.waypointId,
    }),
};

/**
 * setWaypointDetails persists what a saved waypoint says about the place it
 * marks: its services, its cut-off and expected arrivals, how to reach it, its
 * photos and links, the author's own fields and its free-text line.
 *
 * ONE tool over every details member rather than a tool per member: a tool is a
 * contract entry and a registration, and one editing surface saves them together.
 * Each member it is handed replaces its stored value whole, and a member left out
 * is left as it is stored.
 *
 * Operates on a SAVED waypoint. Persisting + editing, so it needs the api seam
 * and the "editor" capability.
 */
export const setWaypointDetails: StudioToolDefinition<"studio.itinerary.waypoint.setDetails"> = {
  handler: (ctx, input) => {
    const { itineraryId, timing, waypointId, ...details } = input;

    return resolveMutationSink(ctx).setWaypointDetails(ctx, {
      details: {
        ...details,
        // The contract takes `cutoff_at` as an RFC 3339 STRING because that is what a form
        // produces and what an agent writes; the REST client takes a Date, because it parses
        // `date-time` on the way back. One conversion, here, rather than a schema that asks a
        // caller for a Date they do not have.
        ...(timing === undefined
          ? {}
          : {
              timing:
                timing === null
                  ? null
                  : {
                      ...timing,
                      cutoff_at: timing.cutoff_at === null ? null : new Date(timing.cutoff_at),
                    },
            }),
      },
      itineraryId,
      waypointId,
    });
  },
};

/**
 * setWaypointIcon persists a new icon for one persisted waypoint, writing through to the API. The
 * optimistic patch updates the waypoint in the open itinerary so the sidenav row + (on the next
 * tile refetch) the on-map sprite pick up the change instantly. Operates on a SAVED waypoint:
 * mid-edit icon changes go through `studio.itinerary.waypoint.editSetIcon` against the active
 * draft. Persisting + editing, so it needs the api seam and the "editor" capability.
 */
export const setWaypointIcon: StudioToolDefinition<"studio.itinerary.waypoint.setIcon"> = {
  handler: (ctx, input) =>
    resolveMutationSink(ctx).setWaypointIcon(ctx, {
      icon: input.icon,
      itineraryId: input.itineraryId,
      waypointId: input.waypointId,
    }),
};

/**
 * waypointCreate persists a new waypoint at a coordinate in one shot: no authoring session, no map
 * engine. Unlike editBegin → editCommit it never opens the waypointEditSession the interactive
 * engine arms from, so a single-tap add (the right-click menu's "create waypoint here" /
 * "add POI to waypoints") commits straight through without the cursor-hide / POI-reveal /
 * camera-nudge flash an in-flight session would paint during the persist round-trip. It shapes the
 * sink's commit payload from the input, writes through the mutation sink, and refreshes the
 * itinerary tiles so the new waypoint paints without a pan/zoom. It needs the api seam and
 * declares the "editor" capability. ctx is the first positional parameter.
 *
 * Where it writes is {@link resolveMutationSink}'s answer:
 *
 * - With no staged draft showing, it POSTs the waypoint to the itinerary `itineraryId` names.
 * - While an import or a suggestion draft shows, it appends the waypoint to that draft, under an
 *   id the ids seam mints, and the draft's save sends it with the rest. A draft waypoint carries
 *   no color, so `color` is ignored: its marker takes the activity's color. While the draft's save
 *   is out the create answers `conflict` and writes nothing.
 */
export const waypointCreate: StudioToolDefinition<"studio.itinerary.waypoint.create"> = {
  handler: async (ctx, input) => {
    if (!ctx.api) {
      return { code: "no-api", error: "create waypoint: no persistence seam", ok: false };
    }

    const committed = await resolveMutationSink(ctx).commitWaypoint(ctx, {
      color: input.color,
      geojson: { coordinates: [...input.lngLat], type: "Point" },
      icon: input.icon,
      intent: "create",
      itineraryId: input.itineraryId,
      mode: input.mode,
      name: input.name,
      waypointId: makeWaypointId(ctx.ids),
    });

    if (!committed.ok) {
      return committed;
    }

    // The sink skipped the tile bust mid-commit; refresh here so MapLibre refetches the
    // current-viewport tiles and the new waypoint paints without a pan/zoom (mirrors editCommit's
    // post-teardown refresh). This one-shot create runs while the map is already idle, but the
    // settled variant is still correct here (the double-rAF fires on the next frame regardless), so
    // the whole waypoint write surface defers the bust through one seam.
    ctx.map?.refreshItineraryTilesWhenSettled();

    return committed;
  },
};

/**
 * savedWaypoint reads one waypoint from the open itinerary, or undefined when no itinerary is
 * open or the open one does not hold it. A waypoint of an import's or a suggestion's draft is
 * the draft's and is not found here.
 */
const savedWaypoint = (ctx: StudioToolContext, waypointId: string): ItineraryWaypoint | undefined =>
  ctx.ui.getState().activeItinerary?.waypoints.find((entry) => entry.id === waypointId);

/**
 * giveBackWaypointLock releases the soft-lock a waypoint begin was granted and will not use,
 * since what it was asked on changed while the lock was out.
 *
 * One waypoint has one lock. A session armed on that waypoint holds it, and releasing it would
 * leave that session unlocked, so the lock stays with it.
 */
const giveBackWaypointLock = (ctx: StudioToolContext, waypointId: string): void => {
  if (ctx.ui.getState().waypointEditSession?.waypointId !== waypointId) {
    releaseCollabEntity(ctx, "waypoint", waypointId);
  }
};

/**
 * waypointEditBegin opens the store's waypoint authoring session: the single record the map seam
 * and the waypoint editor hook both read to arm the right engine (a TerraDraw point drop or a
 * POI-pick subscriber) and surface the in-flight draft. It enforces mutual exclusion across
 * families: a dispatch while another session (segment OR waypoint) is armed returns
 * `edit-in-progress` and the store stays untouched. On accept it is a pure store write: the
 * waypoint editor hook drives `beginWaypointEdit` on the map from the resulting session, so the
 * engine-arming layer stays inside the map abstraction and the tool never races a not-yet-mounted
 * map. Editing. ctx is the first positional parameter.
 *
 * The soft-lock is a round trip, and the begin arms on what it was asked on
 * ({@link editBeginSubject}): the draft an import or a suggestion holds, else the open itinerary.
 * When another draft or itinerary, or none, is open as the lock answers, or when the open itinerary
 * held the waypoint and does not hold it then, the begin answers `not-found`, arms nothing and
 * gives the lock back. An itinerary that leaves from behind a staged draft leaves the draft open,
 * and the begin arms.
 *
 * A `poi-pick` clicks the points of interest the map draws: a viewer who does not hold `map-pois`
 * is refused one with `upgrade-required` ({@link entitlementWithheld}) before anything else is
 * read, since the map draws no point of interest to click for them. A point drop stays open to
 * every editor.
 */
export const waypointEditBegin: StudioToolDefinition<"studio.itinerary.waypoint.editBegin"> = {
  // Hidden from the LLM manifest: the agent repositions a waypoint through the
  // live editPropose hand-off (which resolves the saved look + cancel snapshot),
  // never the raw human editBegin, and never drives the session lifecycle.
  agentHidden: true,
  handler: async (ctx, input) => {
    // An itinerary the reader may not edit opens read-only, for want of a write role or of a
    // scope that takes the write: refused before anything is armed or locked.
    const readOnly = refuseReadOnlyItinerary(ctx);
    if (readOnly) {
      return readOnly;
    }

    if (input.mode === "poi-pick" && !ctx.viewer.hasEntitlement("map-pois")) {
      return entitlementWithheld("map-pois");
    }

    const requested = { kind: input.mode, waypointId: input.waypointId };
    const blocked = guardEditBegin(ctx.ui.getState(), requested);
    if (blocked) {
      return blocked;
    }

    // What the begin is asked on, read before the lock: the staged draft or the open itinerary,
    // and whether that itinerary holds the waypoint. A create's id is fresh and a draft's
    // waypoint is the draft's, so neither is held, and a begin asked with nothing open names none.
    const askedOn = editBeginSubject(ctx.ui.getState());
    const savedWhenAsked =
      askedOn.itineraryId !== null && savedWaypoint(ctx, input.waypointId) !== undefined;

    // Take the collaboration soft-lock before arming (see segmentEditBegin): a peer
    // authoring this waypoint blocks entry; inert on a personal itinerary.
    const locked = await acquireCollabLock(ctx, "waypoint", input.waypointId);
    if (locked) {
      return locked;
    }

    // The guard is read again in the turn that arms: another begin may have armed while the
    // lock was out, and the store would replace its session.
    const overtaken = guardEditBeginUnderLock(ctx, requested);
    if (overtaken) {
      return overtaken;
    }

    // The same two reads again, in the turn that arms. The reader may have opened another
    // itinerary or dropped the draft while the lock was out, or a collaborator may have deleted
    // the waypoint: the session would be armed over what the begin was never asked on, or on a
    // waypoint that is gone.
    const leftSubject = editBeginSubjectLeft(askedOn, ctx.ui.getState());
    const lostWaypoint = savedWhenAsked && savedWaypoint(ctx, input.waypointId) === undefined;
    if (leftSubject || lostWaypoint) {
      giveBackWaypointLock(ctx, input.waypointId);

      return {
        code: "not-found",
        error: `begin waypoint edit: what waypoint ${input.waypointId} was asked on is not what is open, or does not hold it, so begin again on the itinerary or the draft that is open`,
        ok: false,
      };
    }

    ctx.ui.getState().beginWaypointEdit({
      initialColor: input.initialColor,
      initialIcon: input.initialIcon,
      initialLngLat: input.initialLngLat,
      initialName: input.initialName,
      intent: input.intent,
      mode: input.mode,
      waypointId: input.waypointId,
    });

    // A POI pick needs the POI features on the map to click. Read the visible
    // groups AFTER beginWaypointEdit has captured the pre-session snapshot (so
    // a commit/cancel restores exactly this set), then reconcile the view:
    //   - no group visible  → reveal every group so the pick has something to hit;
    //   - some but not all  → leave the user's filter untouched but flash a
    //     notice (a desired POI may be hidden by their filter);
    //   - every group on    → nothing to do, the full POI set is already clickable.
    if (input.mode === "poi-pick") {
      const visibleGroups = ctx.ui.getState().activePoiGroups;
      if (visibleGroups.length === 0) {
        ctx.ui.getState().setAllPoiGroups(true);
      } else if (visibleGroups.length < POI_GROUP_COUNT) {
        ctx.ui.getState().bumpPoiFilterNotice();
      }
    }

    return { ok: true, summary: `Started ${input.intent} waypoint ${input.waypointId}.` };
  },
};

/**
 * waypointEditPropose is the agent's hand-off reposition of an existing waypoint: rather than
 * persisting and closing, it opens a LIVE `update`-intent `point` session seeded at the agent's
 * proposed position and hands it to the user to drag and Save/Cancel themselves. It resolves the
 * saved color, icon, and name (the draft opens with the existing marker's look, so a drag moves it
 * rather than dropping a fresh one), the same resolution the human "Move on map" action does, only
 * seeded at the new coordinate. It refuses an unknown waypoint and, through guardEditBegin, a
 * second session while another engine is armed.
 *
 * It takes the SAME collaboration soft-lock a human editBegin does, and for the same reason: the
 * draft it opens is a real live edit of a shared entity, so a peer must be blocked from opening a
 * competing one. The lock is held by the driving user, not by "the agent" (they are the one who
 * will save or cancel it), so a peer sees the ordinary "{name} is editing" badge and cannot tell
 * the co-pilot apart from a human edit, which is deliberate. Release is the edit session's, not the
 * run's: the draft outlives the turn that opened it, and teardownActiveEditSession releases on
 * commit, cancel, and navigate-away.
 *
 * The waypoint is read twice: before the lock, so an unknown one takes none, and again in the turn
 * that arms, from the itinerary open then. The session opens on the look saved at that moment. A
 * waypoint gone by then, with another itinerary opened or a collaborator's delete landed during the
 * lock's round trip, is answered `not-found` and the lock is given back.
 *
 * An itinerary the reader may not edit refuses the proposal before anything is armed or locked,
 * as it refuses the human begin ({@link refuseReadOnlyItinerary}).
 *
 * On accept it is otherwise a pure store write that leaves the session OPEN: no persist, no commit.
 * ctx is the first positional parameter.
 */
export const waypointEditPropose: StudioToolDefinition<"studio.itinerary.waypoint.editPropose"> = {
  handler: async (ctx, input) => {
    // A proposal opens a live edit as a begin does, so an itinerary the reader may not edit
    // refuses it as it refuses the begin: before anything is armed or locked.
    const readOnly = refuseReadOnlyItinerary(ctx);
    if (readOnly) {
      return readOnly;
    }

    const notFound: ToolFailure = {
      code: "not-found",
      error: `propose waypoint edit: waypoint ${input.waypointId} not in the active itinerary`,
      ok: false,
    };

    // Asked before the lock, so a proposal on a waypoint the itinerary does not hold takes none.
    if (!savedWaypoint(ctx, input.waypointId)) {
      return notFound;
    }

    const requested = { kind: "point", waypointId: input.waypointId } as const;
    const blocked = guardEditBegin(ctx.ui.getState(), requested);
    if (blocked) {
      return blocked;
    }

    // Take the collaboration soft-lock before arming, exactly as the human editBegin
    // does: the draft this opens is a live edit of a shared entity, so a peer must be
    // blocked from opening a competing one. guardEditBegin above already allows an
    // idempotent re-propose on the SAME waypoint, and re-acquiring a lock the driving
    // user already holds is a no-op refresh, so iteration is unaffected.
    const locked = await acquireCollabLock(ctx, "waypoint", input.waypointId);
    if (locked) {
      return locked;
    }

    // The guard is read again in the turn that arms: another begin may have armed while the
    // lock was out, and the store would replace its session.
    const overtaken = guardEditBeginUnderLock(ctx, requested);
    if (overtaken) {
      return overtaken;
    }

    // The waypoint is read again in the turn that arms, from the itinerary open now. The lock is
    // a round trip: the reader may have opened another itinerary during it, or a collaborator
    // may have deleted or changed the waypoint. A session armed from the earlier read would
    // edit a waypoint the editor does not show, or put back an earlier look on a cancel.
    const waypoint = savedWaypoint(ctx, input.waypointId);
    if (!waypoint) {
      giveBackWaypointLock(ctx, input.waypointId);

      return notFound;
    }

    // Whether a session is already armed on THIS waypoint: the co-pilot iterating on its own open
    // proposal (a first proposal has nothing armed). guardEditBegin has already refused a session
    // on any OTHER entity, so a present session is necessarily this waypoint's. Captured before the
    // re-begin replaces it, so the re-seed below runs only when there is a live engine to move.
    const alreadyArmed = ctx.ui.getState().waypointEditSession?.waypointId === input.waypointId;

    // Open an `update` session seeded at the agent's proposed coordinate. The
    // initial look comes from the saved waypoint: a drag moves the existing
    // marker, never drops a fresh one.
    ctx.ui.getState().beginWaypointEdit({
      initialColor: waypoint.color ?? DEFAULT_WAYPOINT_COLOR,
      initialIcon: waypoint.icon ?? DEFAULT_WAYPOINT_ICON,
      initialLngLat: input.lngLat,
      initialName: waypoint.name ?? "",
      intent: "update",
      mode: "point",
      // A proposal is the co-pilot's change, saved as nothing: leaving it untouched still loses
      // it, so it reads as unsaved work from the moment it opens.
      saved: null,
      waypointId: input.waypointId,
    });

    // On a re-proposal (the session was already armed on this waypoint), the editing hook will NOT
    // re-arm the engine (it keys its arming effect on the session identity, waypoint id + mode, and
    // holds the seed out of its deps), so move the live marker to the new position explicitly. On a
    // first proposal the hook arms the engine from the fresh session, so no re-seed is needed. A
    // render-free context (no map) is a no-op.
    if (alreadyArmed) {
      ctx.map?.reseedWaypointEdit(input.lngLat);
    }

    // Name the hand-off so the run lock's carve-out can find it. The segment twin carries the full
    // reasoning, including why this is NOT gated on the agent origin. The run keeps driving after
    // this returns and every other control is inert, so without this slot the draft just opened
    // would have no Save, no cancel and no Escape until the run yielded.
    ctx.ui.getState().setAgentHandoff({ id: input.waypointId, kind: "waypoint" });

    return {
      ok: true,
      summary: `Opened a live move of waypoint ${input.waypointId} for the user to adjust and save.`,
    };
  },
};

/**
 * WaypointSessionView is the POI view a waypoint session captured at begin, which its teardown
 * restores.
 */
type WaypointSessionView = Parameters<typeof restoreWaypointSessionView>[1];

/** WaypointCommitResult is what one waypoint commit answers: whether its session is closed. */
type WaypointCommitResult = ToolResult<StudioToolOutputs["studio.itinerary.waypoint.editCommit"]>;

/**
 * WaypointCommitInFlight is one waypoint commit whose write has not landed: the session it was
 * sent for, by its mark, the write it sent, and the answer that write will give.
 */
interface WaypointCommitInFlight {
  readonly result: Promise<WaypointCommitResult>;
  readonly sessionMark: object;
  /** What the write sent, as {@link waypointWriteOf} spells it. */
  readonly write: string;
}

/**
 * commitsInFlight holds the latest commit in flight for each studio, by its store. A commit of
 * the session that entry names, which would send the write it sent, is answered by that write
 * and makes no request of its own. The entry leaves when the write lands or its session closes,
 * whichever comes first.
 */
const commitsInFlight = new WeakMap<StudioToolContext["ui"], WaypointCommitInFlight>();

/**
 * createsInFlight holds, for each studio by its store, the ids of the waypoints whose create is
 * sent and has not landed. A waypoint id is created once: while its create is out, a commit that
 * the write in flight does not answer is refused, whichever session it comes from. An id leaves
 * when its write lands, whatever that write answers and whether or not its session is still open.
 */
const createsInFlight = new WeakMap<StudioToolContext["ui"], Set<string>>();

/**
 * waypointWriteOf spells a commit payload as one string, so that two commits send one write
 * exactly when their strings are equal.
 *
 * Every payload is built by {@link buildWaypointCommitPayload}, which writes its members in one
 * order, so the serialisation reads every member the sink is handed and compares none by
 * identity: a draft written again with the value it held sends the same write.
 */
const waypointWriteOf = (payload: WaypointCommitPayload): string => JSON.stringify(payload);

/**
 * adoptCreatedWaypoint turns the open `create` session into an `update` of `created`, the waypoint
 * its save created, on the store and in the collaboration session.
 *
 * The store keys the session on the saved id and gives the open itinerary the saved waypoint (the
 * store's `adoptCreatedWaypoint`). The map's edit is left as it is: whoever armed it reads the
 * session, and arms it again under the saved id from the draft the session holds. The soft-lock
 * moves with the id: the hold on the minted one is given back and the saved one is asked for. A
 * lock that is not granted changes nothing here, since the waypoint did not exist a round trip ago
 * and the save of the change is the API's to judge by its revision.
 *
 * @param mintedId The id the client minted, which the session was keyed on.
 */
const adoptCreatedWaypoint = (
  ctx: StudioToolContext,
  mintedId: string,
  created: ItineraryWaypoint,
): void => {
  ctx.ui.getState().adoptCreatedWaypoint(created);

  releaseCollabEntity(ctx, "waypoint", mintedId);
  void acquireCollabLock(ctx, "waypoint", created.id);
};

/**
 * commitWaypointDraft sends one waypoint commit through the sink, then tears down the session it
 * was sent for, unless that session holds a change the write does not.
 *
 * The write is a request, and the reader goes on editing while it is out. The teardown is for the
 * session `sessionMark` tells, the one open when the commit was sent: a commit that lands after
 * that session closed, or after another one took its place on the same waypoint or on another,
 * restores no view, ends no map edit, closes no session and releases no lock, since each belongs
 * to whatever is open then.
 *
 * A session whose draft would no longer send the write that landed ({@link waypointWriteOf}) has
 * been changed since: the waypoint moved, renamed, given another icon or colour. On an `update`
 * the write lands and the session stays open, with its draft, its history, its view and its
 * lock, and the answer is `closed: false`: a commit sent again saves the change, where closing
 * would drop it unsaid.
 *
 * A `create` stays open the same way, as an `update` of the waypoint its write saved
 * ({@link adoptCreatedWaypoint}): the session stands for an id the API never saw, so it is keyed
 * on the saved one, and its next save updates that waypoint where it would create a second.
 * Where the write's answer does not hold the waypoint it created, there is nothing to go on
 * editing and the session closes, whatever its draft holds by then.
 *
 * `onSessionLeft` is told the moment that session is seen gone, which is before the write lands.
 */
const commitWaypointDraft = async (
  ctx: StudioToolContext,
  payload: WaypointCommitPayload,
  sessionMark: object,
  sessionView: WaypointSessionView,
  onSessionLeft: () => void,
): Promise<WaypointCommitResult> => {
  // What the session held when the write went out, which is what it holds saved once the write
  // lands with the session still open.
  const draftWhenSent = ctx.ui.getState().waypointEditSession?.draft ?? null;

  // Whether the session the commit was sent for closed or was replaced while the write was out.
  // Read from every store write and by the session's mark: a proposal or a begin may replace the
  // session in one write, on the same waypoint, and its id alone would read as the one that was
  // committed.
  let left = false;
  const unwatch = ctx.ui.subscribe((state) => {
    if (left) {
      return;
    }

    const open = state.waypointEditSession;
    if (open === null || waypointEditSessionMark(open) !== sessionMark) {
      left = true;
      onSessionLeft();
    }
  });

  // Route the commit through the sink: the RestSink writes through to the API (create or update),
  // the DraftSink writes the attributes onto the import draft. The view restore and the engine
  // teardown below are map state, not persistence, so they stay in the tool.
  let committed: ToolResult<undefined>;
  try {
    committed = await resolveMutationSink(ctx).commitWaypoint(ctx, payload);
  } finally {
    unwatch();
  }

  if (!committed.ok) {
    // Keep the session open so the user can correct against the surfaced error.
    return committed;
  }

  const closed: WaypointCommitResult = {
    data: { closed: true },
    ok: true,
    summary: committed.summary,
  };

  if (left) {
    // The write is saved and the session it came from is gone. With nothing armed the map draws
    // tiles, so they are refreshed for the saved waypoint to show. Under another session the
    // bust waits for that session's own teardown.
    if (ctx.ui.getState().waypointEditSession === null) {
      ctx.map?.refreshItineraryTilesWhenSettled();
    }

    return closed;
  }

  // The session open now is the one the commit was sent for. What its draft would send is
  // spelled again and held against the write that landed, so a change undone since is no change.
  // A draft that can no longer be committed (its position undone away) has changed too.
  const held = buildWaypointCommitPayload(ctx, payload.itineraryId, payload.waypointId);
  const changed = "ok" in held || waypointWriteOf(held) !== waypointWriteOf(payload);
  if (changed && payload.intent === "update") {
    // Saved, and the session holds a change made since. Nothing is torn down: the map goes on
    // editing, the lock stays held, and the tiles are refreshed when the session closes.
    if (draftWhenSent !== null) {
      ctx.ui.getState().markWaypointDraftSaved(draftWhenSent);
    }

    return {
      data: { closed: false },
      ok: true,
      summary: `${committed.summary} The session stays open: its draft changed while the save was out, so commit it again to save the change.`,
    };
  }

  const created = changed ? sinkCreatedWaypoint(committed) : null;
  if (created !== null) {
    // Created, and the session holds a change made since: it goes on as an update of the saved
    // waypoint.
    adoptCreatedWaypoint(ctx, payload.waypointId, created);
    if (draftWhenSent !== null) {
      ctx.ui.getState().markWaypointDraftSaved(draftWhenSent);
    }

    return {
      data: { closed: false },
      ok: true,
      summary: `${committed.summary} The session stays open on the saved waypoint: its draft changed while the save was out, so commit it again to save the change.`,
    };
  }

  // Restore the user's pre-session POI view (enrichment set + grouped
  // visibility) before tearing the engine down so a re-render reflects the
  // closed state.
  restoreWaypointSessionView(ctx, sessionView);
  ctx.map?.endWaypointEdit();
  ctx.ui.getState().commitWaypointEdit();

  // Release the collaboration hold now the waypoint is persisted (see
  // segmentEditCommit): clear the draft ghost + release the soft-lock, only on a
  // successful commit. Best-effort; inert on a personal itinerary.
  releaseCollabEntity(ctx, "waypoint", payload.waypointId);

  // Refresh the itinerary tiles post-teardown (see segmentEditCommit): the sink skipped the bust
  // mid-edit, so it runs here. endWaypointEdit disposes the marker engine synchronously while the
  // map is still mid-render, so the settled variant defers the setTiles bust to the next idle
  // frame, where MapLibre reliably refetches the current-viewport tiles, the saved waypoint shows
  // without a pan/zoom, and the stale tile copy at the old position is evicted (so a moved waypoint
  // never lingers at both positions).
  ctx.map?.refreshItineraryTilesWhenSettled();

  return closed;
};

/**
 * waypointEditCommit persists the active waypoint draft, then tears the session down. On a
 * successful persist it restores the pre-session POI view (the enrichment set and the grouped
 * visibility, so a `poi-pick` that revealed every group returns to the user's filter), ends the
 * map waypoint edit (disposing the engine) and closes the session, unless its draft changed while
 * the write was out (see below); on a failed persist it leaves the session open so the user can
 * correct against the surfaced error. It needs the api seam and declares the "editor"
 * capability. ctx is the first positional parameter.
 *
 * No write is sent twice: a commit dispatched while a write of the open session is in flight,
 * which would send what that write sent, makes no request and answers what that write answers,
 * so a key held down creates a waypoint once. A draft changed since is another save. On an
 * `update` it goes out for itself. On a `create` it is refused with `conflict`, since a second
 * create is a second waypoint and the write in flight does not hold the change. A create begun
 * again on the id of a waypoint whose create is still out is refused the same way.
 *
 * The teardown is the committed session's alone, as {@link commitWaypointDraft} sets out. The
 * answer's `closed` says whether that session is closed once the write has landed. An `update`
 * whose draft changed while its write was out stays open on the change and answers
 * `closed: false`. So does a `create`, whose session then stands for the waypoint its write
 * saved, as an `update`: a commit sent again names that waypoint and updates it.
 */
export const waypointEditCommit: StudioToolDefinition<"studio.itinerary.waypoint.editCommit"> = {
  // Hidden from the LLM manifest: the agent never commits an open authoring session. It hands the
  // live draft to the user, who saves it.
  agentHidden: true,
  handler: (ctx, input) => {
    if (!ctx.api) {
      return { code: "no-api", error: "commit waypoint edit: no persistence seam", ok: false };
    }

    const session = ctx.ui.getState().waypointEditSession;
    if (!session || session.waypointId !== input.waypointId) {
      return {
        code: "no-session",
        error: "commit waypoint edit: no active session for this waypoint",
        ok: false,
      };
    }

    // The itinerary is the one open in the editor, which a commit may leave out. Naming another
    // one while another is open and no staged draft shows names a waypoint list the editor does
    // not hold. While a draft shows, the draft's sink answers and keys on the waypoint's own id.
    const state = ctx.ui.getState();
    if (
      showingDraft(state) === null &&
      input.itineraryId !== undefined &&
      input.itineraryId !== null &&
      state.activeItinerary !== null &&
      input.itineraryId !== state.activeItinerary.id
    ) {
      return {
        code: "not-found",
        error: `commit waypoint edit: itinerary ${input.itineraryId} is not open in the editor`,
        ok: false,
      };
    }

    const itineraryId = input.itineraryId ?? state.activeItinerary?.id ?? "";

    // Shape the commit from the session. A draft the sink would refuse is answered here, with
    // no request and nothing in flight.
    const payload = buildWaypointCommitPayload(ctx, itineraryId, input.waypointId);
    if ("ok" in payload) {
      return payload;
    }

    // A write of this session may be out. The waypoint id cannot say so: a session begun again
    // on the same waypoint is another session, and its commit is its own.
    const sessionMark = waypointEditSessionMark(session);
    const write = waypointWriteOf(payload);
    const inFlight = commitsInFlight.get(ctx.ui);
    if (inFlight?.sessionMark === sessionMark && inFlight.write === write) {
      // This commit would send what that write sent, for the session it was sent for, so the
      // write is its answer too.
      return inFlight.result;
    }

    // A waypoint is created once. Its create is out and is not this commit's answer: the draft
    // changed since, or the session was begun again on the id. The write in flight does not
    // hold what this commit would save, and a create sent again is a second waypoint.
    const creating = createsInFlight.get(ctx.ui) ?? new Set<string>();
    if (payload.intent === "create" && creating.has(payload.waypointId)) {
      return {
        code: "conflict",
        error:
          "commit waypoint edit: the save that creates this waypoint is still out, so change the saved waypoint once it lands",
        ok: false,
      };
    }

    // The write stands for this session for as long as the session is open and the write is
    // out. Once either ends it is forgotten, and a later write of the session takes its place,
    // so a commit is only ever answered by the latest one.
    let flight: WaypointCommitInFlight | null = null;
    const forget = (): void => {
      if (flight !== null && commitsInFlight.get(ctx.ui) === flight) {
        commitsInFlight.delete(ctx.ui);
      }
    };

    // The pre-session view is read before the commit, so the restore reads the values
    // captured at begin and not whatever the commit leaves.
    const result = commitWaypointDraft(
      ctx,
      payload,
      sessionMark,
      {
        enrichmentSnapshot: session.enrichmentSnapshot,
        poiGroupSnapshot: session.poiGroupSnapshot,
      },
      forget,
    );

    flight = { result, sessionMark, write };
    commitsInFlight.set(ctx.ui, flight);
    void result.then(forget, forget);

    if (payload.intent === "create") {
      // Held until the write lands, and not until its session closes: a session cancelled or
      // replaced does not recall the request, and the waypoint it creates is on its way.
      const landed = (): void => {
        creating.delete(payload.waypointId);
      };
      creating.add(payload.waypointId);
      createsInFlight.set(ctx.ui, creating);
      void result.then(landed, landed);
    }

    return result;
  },
};

/**
 * waypointEditCancel discards the active waypoint authoring session without
 * persisting: it restores the pre-session POI view (the enrichment set +
 * grouped visibility), ends the map waypoint edit (disposing the engine), and
 * clears the store session. It is the Esc path. A no-op against a null map. ctx is the first
 * positional parameter.
 *
 * Nothing is written onto the open itinerary, for an `update` as for a `create`: the draft
 * never reached it, so it holds the saved waypoint, with whatever a collaborator's change or a
 * refetch brought while the edit was open. The map shows that waypoint again once the edit has
 * ended and the tiles are asked for.
 *
 * The verb takes no waypoint id: it closes the waypoint session open when its handler runs, and
 * gives back that session's lock. A cancel dispatched for one session, which runs after that
 * session closed and another opened, closes the other. With no session open it gives no lock
 * back and answers `ok`: the map's edit is ended and the itinerary's tiles are asked for again
 * all the same.
 */
export const waypointEditCancel: StudioToolDefinition<"studio.itinerary.waypoint.editCancel"> = {
  // Hidden from the LLM manifest: the agent never cancels an open authoring session. It hands the
  // live draft to the user, who saves or discards it.
  agentHidden: true,
  handler: (ctx) => {
    const session = ctx.ui.getState().waypointEditSession;
    const lockedWaypointId = session?.waypointId ?? null;
    if (session) {
      restoreWaypointSessionView(ctx, session);
    }
    ctx.map?.endWaypointEdit();
    ctx.ui.getState().cancelWaypointEdit();

    // Release the collaboration hold: a cancel always tears down, so it releases
    // unconditionally (clear the draft ghost + release the soft-lock).
    if (lockedWaypointId) {
      releaseCollabEntity(ctx, "waypoint", lockedWaypointId);
    }

    // Refresh the itinerary tiles post-teardown, as waypointEditCommit does:
    // ending the edit restores the paint but does not refetch the current-zoom
    // tiles, so without this the waypoint stays hidden until a pan/zoom.
    // endWaypointEdit disposes the engine synchronously, so the settled variant
    // defers the setTiles bust to the next idle frame where MapLibre repaints.
    ctx.map?.refreshItineraryTilesWhenSettled();

    return { ok: true, summary: "Cancelled the waypoint authoring session." };
  },
};

/**
 * waypointEditUndo steps the active waypoint draft history back one entry:
 * it asks the store to undo (moving the current draft onto the redo stack and
 * restoring the previous draft), then re-applies the restored draft to the
 * map's draft marker (applyWaypointDraft is a programmatic write that does
 * not loop back through onWaypointDraftChange, mirroring the segment
 * applySegmentDraft semantics). It is a no-op when there is nothing to undo.
 */
export const waypointEditUndo: StudioToolDefinition<"studio.itinerary.waypoint.editUndo"> = {
  handler: (ctx) => {
    ctx.ui.getState().undoWaypointDraft();
    applyWaypointDraftFromStore(ctx);

    return { ok: true, summary: "Undid the last waypoint edit change." };
  },
};

/**
 * waypointEditRedo steps the active waypoint draft history forward one entry:
 * it asks the store to redo (restoring the draft that was undone), then
 * re-applies the restored draft to the map's draft marker. A no-op when
 * there is nothing to redo.
 */
export const waypointEditRedo: StudioToolDefinition<"studio.itinerary.waypoint.editRedo"> = {
  handler: (ctx) => {
    ctx.ui.getState().redoWaypointDraft();
    applyWaypointDraftFromStore(ctx);

    return { ok: true, summary: "Redid the last waypoint edit change." };
  },
};

/**
 * waypointEditSetIcon updates the active draft's icon: it mutates the store (history-aware) and
 * calls setWaypointDraftStyle on the map so the rendered draft reflects the new glyph live. The
 * exact analogue of the segment side's recolorSegment mid-edit path (which calls
 * setSegmentDraftStyle). A no-op when the target id does not match the active session.
 */
export const waypointEditSetIcon: StudioToolDefinition<"studio.itinerary.waypoint.editSetIcon"> = {
  handler: (ctx, input) => {
    const session = ctx.ui.getState().waypointEditSession;
    if (!session || session.waypointId !== input.waypointId) {
      return {
        code: "no-session",
        error: "set waypoint icon: no active session for this waypoint",
        ok: false,
      };
    }

    ctx.ui.getState().setWaypointDraftIcon(input.icon);
    ctx.map?.setWaypointDraftStyle({ color: session.draft.color, icon: input.icon });

    return { ok: true, summary: `Set waypoint draft icon to ${input.icon}.` };
  },
};

/**
 * waypointEditSetColor updates the active draft's color: it mutates the store (history-aware) and
 * calls setWaypointDraftStyle on the map so the rendered draft reflects the new hue live. Mirrors
 * waypointEditSetIcon.
 */
export const waypointEditSetColor: StudioToolDefinition<"studio.itinerary.waypoint.editSetColor"> =
  {
    handler: (ctx, input) => {
      const session = ctx.ui.getState().waypointEditSession;
      if (!session || session.waypointId !== input.waypointId) {
        return {
          code: "no-session",
          error: "set waypoint color: no active session for this waypoint",
          ok: false,
        };
      }

      ctx.ui.getState().setWaypointDraftColor(input.color);
      ctx.map?.setWaypointDraftStyle({ color: input.color, icon: session.draft.icon });

      return { ok: true, summary: `Set waypoint draft color to ${input.color}.` };
    },
  };

/**
 * waypointEditSetName updates the active draft's display name: it mutates the store
 * (history-aware). No map-side seam is needed: the name is not rendered on the draft marker (the
 * marker carries the icon + color only), the side panel reads the store directly.
 */
export const waypointEditSetName: StudioToolDefinition<"studio.itinerary.waypoint.editSetName"> = {
  handler: (ctx, input) => {
    const session = ctx.ui.getState().waypointEditSession;
    if (!session || session.waypointId !== input.waypointId) {
      return {
        code: "no-session",
        error: "set waypoint name: no active session for this waypoint",
        ok: false,
      };
    }

    ctx.ui.getState().setWaypointDraftName(input.name);

    return { ok: true, summary: `Set waypoint draft name to “${input.name}”.` };
  },
};

/**
 * waypointEditSetPosition updates the active draft's position from an engine placement and (when a
 * POI seed is carried) re-seeds the icon + color + name from the POI's category contract. Last POI
 * wins: every POI re-click re-seeds the defaults from the freshly clicked POI, even if the user had
 * manually edited icon/color/name since the previous click. Manual overrides are kept only between
 * POI clicks; the next POI click resets them, matching the user's
 * "every click re-templates the draft" mental model. A point-mode placement carries no seed and
 * only updates the coordinate.
 *
 * The bus boundary validates the seed's category against the PoiCategory enum; the canonical icon
 * mapped from poiCategoryStyles may not be a member of the WaypointIcon vocabulary (the search-only
 * POI categories name map sprites like `plane` / `mountain` the waypoint enum does not carry). When
 * the resolved icon is outside userWaypointIconSchema, the seed's color rides through but the draft
 * icon stays at its previous value: the draft keeps a valid icon rather than failing the write on
 * an out-of-vocabulary sprite.
 */
export const waypointEditSetPosition: StudioToolDefinition<"studio.itinerary.waypoint.editSetPosition"> =
  {
    handler: (ctx, input) => {
      const session = ctx.ui.getState().waypointEditSession;
      if (!session || session.waypointId !== input.waypointId) {
        return {
          code: "no-session",
          error: "set waypoint position: no active session for this waypoint",
          ok: false,
        };
      }

      if (!input.poiSeed) {
        // Point mode (or a poi-pick click off a POI): only update the coordinate.
        const seed: WaypointPoiSeed | null = null;
        ctx.ui.getState().setWaypointDraftPosition(input.lngLat, seed);

        return { ok: true, summary: "Set waypoint draft position." };
      }

      // poiCategoryWaypointStyle is the shared POI→waypoint style mapping (the
      // right-click "add POI to waypoints" path seeds from it too). Its icon is
      // null when the category's canonical glyph is outside the waypoint catalog
      // (the search-only POI categories map onto sprites like `plane`/`mountain`
      // the waypoint enum does not carry); the draft then keeps its current icon,
      // and the color + name still ride through.
      const seedStyle = poiCategoryWaypointStyle(input.poiSeed.category);
      const seedIcon = seedStyle.icon ?? session.draft.icon;
      const seedColor = seedStyle.color;
      // One pick is one history entry: the position, the seed, the icon, the colour and the
      // name are written as one draft, so a single undo restores the draft from before the
      // pick. The dedicated setters each record an entry of their own, and writing through them
      // would leave an undo that takes back the name alone.
      //
      // The picked POI's display name rides on the seed (OpenMapTiles `name`
      // property), fitted to a name the API accepts: a map feature's name can be
      // any length. The tile may carry none, or one too short to be a name, in
      // which case the draft falls back to an empty label, which the Save fills
      // with the icon's default name. Last POI wins: every fresh capture re-seeds
      // the name from the freshly clicked feature.
      ctx.ui.getState().pushWaypointDraft({
        color: seedColor,
        icon: seedIcon,
        lngLat: input.lngLat,
        name: fitDisplayName(input.poiSeed.name ?? ""),
        poiSeed: {
          category: input.poiSeed.category,
          name: input.poiSeed.name,
          sourceFeatureId: input.poiSeed.sourceFeatureId,
        },
      });

      ctx.map?.setWaypointDraftStyle({ color: seedColor, icon: seedIcon });

      return { ok: true, summary: "Set waypoint draft position and reseeded from POI category." };
    },
  };
