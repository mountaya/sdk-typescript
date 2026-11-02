import type { Geometry, Position } from "geojson";

import type { ItinerarySegment } from "@mountaya/client";
import {
  buildSegmentGeometry,
  DIRECTIONS_VIA_MAX,
  extractLines,
  extractVias,
  SEGMENT_MIN_VIAS,
} from "@mountaya/elements/geo";
import { DEFAULT_SEGMENT_COLOR, pickLivelyColor } from "@mountaya/elements/style";

import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolFailure, ToolResult } from "../../bus/rules/types.js";
import {
  guardNoActiveDraft,
  resolveMutationSink,
  sinkCreatedSegment,
} from "../../data/handlers/mutationSink.js";
import { writeThrough } from "../../data/handlers/writeThrough.js";
import {
  acquireCollabLock,
  editBeginSubject,
  editBeginSubjectLeft,
  guardCollabLock,
  guardEditBegin,
  guardEditBeginUnderLock,
  releaseCollabEntity,
} from "../../edit/handlers/editLock.js";
import { refuseReadOnlyItinerary } from "../../edit/handlers/editor.js";
import { showingDraft } from "../../itinerary/rules/draftSurface.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";
import { refuseUngrantedItinerary } from "../../viewer/rules/ownership.js";
import { activityForId, clampSeedPoint, defaultEngineForActivity } from "../rules/engine.js";
import {
  type SegmentEditSession,
  type SegmentInsertAnchor,
  segmentEditSessionMark,
} from "../stores/segmentEdit.js";
import {
  activeChain,
  guardNoArmedSegmentEdit,
  notHeldFailure,
  notOpenFailure,
} from "./chainGuards.js";

/**
 * toViaPositions widens validated [lng, lat] tuples to the Position[] the GeoJSON
 * builders and the data-API input expect. The tuple form proves the 2-length at
 * the boundary; Position is the structural array GeoJSON types accept.
 */
const toViaPositions = (vias: [number, number][]): Position[] => vias.map((via) => [...via]);

/**
 * applySegmentDraftFromStore re-seeds the map's editable feature from the
 * store's current edit draft after an undo/redo. The store holds the draft as
 * a GeometryCollection (or null at the empty seed); the map's editable handles
 * are the via/vertex coordinates, so the draft's leaves are flattened back to
 * coordinates and pushed through applySegmentDraft (a programmatic write the
 * draft-change seam flags so it does not loop back into history). A null draft
 * is the start of the edit, so the session's seed is applied: a reshape's saved
 * handles, or none for a segment drawn from scratch. A no-op against a null map
 * and with no session open. ctx is the first positional parameter.
 */
const applySegmentDraftFromStore = (ctx: StudioToolContext): void => {
  const session = ctx.ui.getState().segmentEditSession;
  if (!session) {
    return;
  }

  // The store holds the start of an edit as no draft at all, and the map drew that start from
  // the session's seed: a reshape's saved vias, or nothing for a segment drawn from scratch.
  ctx.map?.applySegmentDraft(
    session.draft ? draftCoordinates(session.draft) : toViaPositions(session.seedVias),
  );
};

/**
 * draftCoordinates extracts the editable handle coordinates from a stored
 * draft geometry: the vias of a directions draft's MultiPoint or the vertices
 * of a linestring draft's LineString, flattening the GeometryCollection. A
 * null/empty draft yields an empty list (the handles clear). It is the inverse
 * of buildSegmentGeometry's wrap, reading the leaf a draft restore must
 * re-apply.
 */
const draftCoordinates = (draft: Geometry | null): Position[] => {
  if (!draft) {
    return [];
  }

  const leaves = draft.type === "GeometryCollection" ? draft.geometries : [draft];
  for (const leaf of leaves) {
    if (leaf.type === "MultiPoint" || leaf.type === "LineString") {
      return leaf.coordinates;
    }
  }

  return [];
};

/**
 * createSegment appends a segment to an itinerary, writing through to the API. It builds the wire
 * GeometryCollection from the draft: a MultiPoint of vias in directions mode (the router routes
 * them, its via range enforced at the boundary), a LineString in linestring mode. The API computes
 * the routed geometry and metrics and snaps the start to the previous segment's end. The append
 * result is only knowable after the API routes and cascades, so it patches nothing optimistically;
 * the refetch fills the new segment in. A 409 is surfaced as a conflict. It persists, so it needs
 * the api seam.
 *
 * The freehand `linestring` branch is a HUMAN path: the user draws the line on the map. The agent
 * has no drawing surface, so an agent-origin dispatch (ctx.origin === "agent") is refused before
 * any write: a `directions` append (routed vias) is the agent's only create. A human draw-engine
 * create leaves ctx.origin unset and is untouched.
 */
export const createSegment: StudioToolDefinition<"studio.itinerary.segment.create"> = {
  handler: (ctx, input) => {
    // Refuse a freehand create on the agent path: the user draws linestrings on
    // the map, the agent proposes routed geometry only. A human draw-engine create
    // (ctx.origin unset) falls straight through to the write.
    if (input.mode === "linestring" && ctx.origin === "agent") {
      return {
        code: "invalid-input",
        error:
          "freehand (linestring) segments are drawn by the user in the studio, not created by the agent; propose a directions segment through routed vias instead",
        ok: false,
      };
    }

    const coordinates =
      input.mode === "directions" ? toViaPositions(input.vias) : toViaPositions(input.line);
    const geojson = buildSegmentGeometry(input.mode, coordinates);

    // Every segment gets a vivid color, distinct from the one it continues. Omitting it falls back
    // to the activity default, so a route built segment by segment would read as one uniformly grey
    // line on the map: the caller may name a color, and when it does not, one is picked rather than
    // skipped.
    const previous = ctx.ui.getState().activeItinerary?.segments?.at(-1)?.color ?? null;
    const color = input.color ?? pickLivelyColor(previous);

    return writeThrough(ctx, {
      itineraryId: input.itineraryId,
      // The API routes and cascades neighbours, so the appended segment's geometry/metrics are only
      // knowable after the refetch: patch nothing.
      optimistic: () => {},
      persist: (api) =>
        api.persistence.createSegment(input.itineraryId, {
          color,
          geojson,
          mode: input.mode,
          name: input.name,
        }),
      summary: (segment) => `Added segment “${segment.name}”.`,
    });
  },
};

/** UpdateSegmentGeometryInput is the parsed input of `studio.itinerary.segment.updateGeometry`. */
type UpdateSegmentGeometryInput = Parameters<
  StudioToolDefinition<"studio.itinerary.segment.updateGeometry">["handler"]
>[1];

/**
 * updateGeometryRefusal answers why a segment's geometry cannot be replaced, from what the studio
 * holds, or null for a replacement that can be sent: a draft that shows, an itinerary that is not
 * the one open, a reader who holds no write grant on it (`forbidden`), a segment the open chain
 * does not hold, a geometry edit of another segment the
 * reader has armed, and a collaborator's lock on the segment or on either neighbour. The API
 * re-routes both neighbours with the segment, so each is read as the merge reads the pair it fuses.
 * An edit armed on this segment is the reader's own and is refused nothing here.
 */
const updateGeometryRefusal = (
  ctx: StudioToolContext,
  input: UpdateSegmentGeometryInput,
): ToolFailure | null => {
  const drafting = guardNoActiveDraft(ctx, "update segment geometry");
  if (drafting) {
    return drafting;
  }

  const chain = activeChain(ctx, input.itineraryId);
  if (!chain) {
    return notOpenFailure("update segment geometry", input.itineraryId);
  }

  // A reader who holds no write grant on the open itinerary is refused before any request.
  const ungranted = refuseUngrantedItinerary(ctx, input.itineraryId);
  if (ungranted) {
    return ungranted;
  }

  const index = chain.findIndex((segment) => segment.id === input.segmentId);
  if (index === -1) {
    return notHeldFailure("update segment geometry", input.segmentId);
  }

  const own = ctx.ui.getState().segmentEditSession?.segmentId === input.segmentId;
  const editing = own ? null : guardNoArmedSegmentEdit(ctx);
  if (editing) {
    return editing;
  }

  for (const segment of [chain[index - 1], chain[index], chain[index + 1]]) {
    const blocked = segment ? guardCollabLock(ctx, "segment", segment.id) : null;
    if (blocked) {
      return blocked;
    }
  }

  return null;
};

/**
 * updateSegmentGeometry persists a new geometry for one segment, writing through to the API. It
 * builds the same wire GeometryCollection as create (a vias MultiPoint or a freehand LineString)
 * and the API re-routes/re-analyzes the edited segment AND re-routes its prev + next neighbours
 * (the edited segment is the cascade anchor). The neighbour cascade is only knowable after the
 * refetch, so it patches nothing optimistically: the whole itinerary is refetched and the edited
 * segment plus its reshaped neighbours come back together. A 409 (the revision the edit was built
 * on is stale, e.g. a concurrent cascade) is surfaced as a conflict after a reload. It persists, so
 * it needs the api seam.
 *
 * It re-routes both neighbours, so it takes the guards a chain verb takes
 * ({@link updateGeometryRefusal}): `draft-open`, `not-found`, `edit-in-progress` while another
 * segment's geometry edit is armed, and `collab-locked` while a collaborator holds the segment or
 * a neighbour.
 */
export const updateSegmentGeometry: StudioToolDefinition<"studio.itinerary.segment.updateGeometry"> =
  {
    // Hidden from the LLM manifest: the agent reshapes a segment through the live
    // editPropose hand-off (the user saves), never a direct geometry persist.
    agentHidden: true,
    handler: (ctx, input) => {
      const refused = updateGeometryRefusal(ctx, input);
      if (refused) {
        return refused;
      }

      const coordinates =
        input.mode === "directions" ? toViaPositions(input.vias) : toViaPositions(input.line);
      const geojson = buildSegmentGeometry(input.mode, coordinates);

      return writeThrough(ctx, {
        itineraryId: input.itineraryId,
        // The API cascades an edit to the prev/next neighbours; their reshaped geometry is only
        // knowable on the refetch, so patch nothing optimistically.
        optimistic: () => {},
        persist: (api) =>
          api.persistence.updateSegment(input.itineraryId, input.segmentId, {
            geojson,
          }),
        summary: () => `Updated segment ${input.segmentId} geometry.`,
      });
    },
    precondition: updateGeometryRefusal,
  };

/**
 * recolorSegment persists a new color for one segment, writing through to the API. The optimistic
 * patch recolors the segment in the open itinerary so the change shows instantly: on the tile
 * render after the refetch, and live on the editing render when that segment is being edited (a
 * color change mid-edit must recolor the editable draft + routed preview, which the tile copy
 * cannot show because it is hidden during the edit, so it also calls setSegmentDraftStyle). The
 * color carries no neighbour cascade, so the optimistic recolor is exact. Persisting + editing, so
 * it needs the api seam and the "editor" capability.
 */
export const recolorSegment: StudioToolDefinition<"studio.itinerary.segment.recolor"> = {
  handler: (ctx, input) => {
    // Recolor the live editing render when this segment is the one being edited: its
    // tile copy is hidden, so setSegmentDraftStyle recolors the map draft + preview and
    // recolorSegmentEditLive recolors the liveSegment the elevation panel plots. These
    // are edit-state seams, not persistence, so they stay in the tool ahead of the sink
    // write.
    if (ctx.ui.getState().segmentEditSession?.segmentId === input.segmentId) {
      ctx.map?.setSegmentDraftStyle({ color: input.color });
      ctx.ui.getState().recolorSegmentEditLive(input.color);
    }

    return resolveMutationSink(ctx).recolorSegment(ctx, {
      color: input.color,
      itineraryId: input.itineraryId,
      segmentId: input.segmentId,
    });
  },
};

/**
 * setSegmentSpeed sets a new travel speed (km/h, null = the activity default) for one segment,
 * routing the persistence side through the sink: the RestSink writes through to the API (which
 * recomputes the duration, so it patches nothing optimistically), the DraftSink writes the speed
 * onto the import draft, so the SAME tool serves a persisted edit and an import-draft edit.
 * Editing. ctx is the first positional parameter.
 */
export const setSegmentSpeed: StudioToolDefinition<"studio.itinerary.segment.setSpeed"> = {
  handler: (ctx, input) =>
    resolveMutationSink(ctx).setSegmentSpeed(ctx, {
      itineraryId: input.itineraryId,
      segmentId: input.segmentId,
      speed: input.speed,
    }),
};

/**
 * guardDirectionsBegin refuses a directions edit the map's editor cannot route, before a session
 * opens: one that names no activity to route for, and one in a context with no API client to
 * route through.
 *
 * The map client refuses both when it is armed, which is after the session opened and where no
 * result carries the reason. Refused here, the caller reads which of the two is missing and
 * nothing is left to close. A freehand edit routes nothing and is never refused.
 *
 * @returns The refusal, or null when the edit can be routed.
 */
const guardDirectionsBegin = (
  ctx: StudioToolContext,
  activitySlug: string | undefined,
): ToolFailure | null => {
  if (activitySlug === undefined || activitySlug === "") {
    return {
      code: "invalid-input",
      error:
        "begin segment edit: a directions edit routes for one activity and activitySlug names none; pass the slug of the itinerary's activity, or begin the edit in linestring mode",
      ok: false,
    };
  }

  if (!ctx.api) {
    return {
      code: "no-api",
      error:
        "begin segment edit: a directions edit routes through the API client and the context holds none; set the studio's data seam, or begin the edit in linestring mode",
      ok: false,
    };
  }

  return null;
};

/**
 * savedSegment reads one segment from the open itinerary, or undefined when no itinerary is open
 * or the open one does not hold it. A segment drawn from scratch and a segment of an import's or
 * a suggestion's draft are not found here.
 */
const savedSegment = (ctx: StudioToolContext, segmentId: string): ItinerarySegment | undefined =>
  ctx.ui.getState().activeItinerary?.segments.find((entry) => entry.id === segmentId);

/**
 * giveBackSegmentLock releases the soft-lock a segment begin was granted and will not use, since
 * what it was asked on changed while the lock was out.
 *
 * One segment has one lock. A session armed on that segment holds it, and releasing it would
 * leave that session unlocked, so the lock stays with it.
 */
const giveBackSegmentLock = (ctx: StudioToolContext, segmentId: string): void => {
  if (ctx.ui.getState().segmentEditSession?.segmentId !== segmentId) {
    releaseCollabEntity(ctx, "segment", segmentId);
  }
};

/**
 * segmentEditBegin opens the store's segment edit session: the single record the map seam and
 * SegmentDraftEngine, which the editor hook drives, read to arm the per-mode engine and surface the
 * in-flight edit. It enforces mutual exclusion across families: a dispatch while another session
 * (segment OR waypoint) is armed returns `edit-in-progress` and the store stays untouched, so the
 * one-engine invariant holds at the bus surface where the invariant tests exercise it. On accept it
 * is a pure store write: the tool persists the segment, the mode, the color the edit renders in,
 * the optional draft name + activity slug + pinned boundaries + seed vias, then returns;
 * SegmentDraftEngine, which the editor hook drives, arms beginSegmentEdit on the map from the
 * resulting session, so the arming layer stays inside the engine abstraction and the tool never
 * races a not-yet-mounted map. Editing. ctx is the first positional parameter.
 *
 * A directions edit the map's editor could not route is refused before anything is taken, as
 * {@link guardDirectionsBegin} sets out. The one-edit guard runs twice, before the lock is asked
 * for and once it is held ({@link guardEditBeginUnderLock}), so two begins in flight open one
 * session.
 *
 * The soft-lock is a round trip, and the begin arms on what it was asked on
 * ({@link editBeginSubject}): the draft an import or a suggestion holds, else the open itinerary.
 * When another draft or itinerary, or none, is open as the lock answers, or when the open
 * itinerary held the segment and does not hold it then, the begin answers `not-found`, arms
 * nothing and gives the lock back. An itinerary that leaves from behind a staged draft leaves
 * the draft open, and the begin arms.
 */
export const segmentEditBegin: StudioToolDefinition<"studio.itinerary.segment.editBegin"> = {
  // Hidden from the LLM manifest: the agent opens a segment edit through
  // editPropose (which resolves color/activity/pinned-start itself), not the raw
  // human editBegin, and never drives the edit-session lifecycle directly.
  agentHidden: true,
  handler: async (ctx, input) => {
    // An itinerary the reader may not edit opens read-only, for want of a write role or of a
    // scope that takes the write: refused before anything is armed or locked.
    const readOnly = refuseReadOnlyItinerary(ctx);
    if (readOnly) {
      return readOnly;
    }

    const unroutable =
      input.mode === "directions" ? guardDirectionsBegin(ctx, input.activitySlug) : null;
    if (unroutable) {
      return unroutable;
    }

    const blocked = guardEditBegin(ctx.ui.getState(), {
      kind: input.mode,
      segmentId: input.segmentId,
    });
    if (blocked) {
      return blocked;
    }

    // What the begin is asked on, read before the lock: the staged draft or the open itinerary,
    // and whether that itinerary holds the segment. A segment drawn from scratch has a fresh id
    // and a draft's segment is the draft's, so neither is held, and a begin asked with nothing
    // open names none.
    const askedOn = editBeginSubject(ctx.ui.getState());
    const savedWhenAsked =
      askedOn.itineraryId !== null && savedSegment(ctx, input.segmentId) !== undefined;

    // Take the collaboration soft-lock before arming: a peer editing this segment blocks entry (the
    // local slice fails fast, then the collaboration seam's authoritative acquire), and a personal
    // itinerary or a collab-off surface has no seam, so this is inert.
    const locked = await acquireCollabLock(ctx, "segment", input.segmentId);
    if (locked) {
      return locked;
    }

    const overtaken = guardEditBeginUnderLock(ctx, {
      kind: input.mode,
      segmentId: input.segmentId,
    });
    if (overtaken) {
      return overtaken;
    }

    // The same two reads again, in the turn that arms. The reader may have opened another
    // itinerary or dropped the draft while the lock was out, or a collaborator may have deleted
    // the segment: the session would be armed over what the begin was never asked on, or on a
    // segment that is gone.
    const leftSubject = editBeginSubjectLeft(askedOn, ctx.ui.getState());
    const lostSegment = savedWhenAsked && savedSegment(ctx, input.segmentId) === undefined;
    if (leftSubject || lostSegment) {
      giveBackSegmentLock(ctx, input.segmentId);

      return {
        code: "not-found",
        error: `begin segment edit: what segment ${input.segmentId} was asked on is not what is open, or does not hold it, so begin again on the itinerary or the draft that is open`,
        ok: false,
      };
    }

    ctx.ui.getState().beginSegmentEdit({
      activitySlug: input.activitySlug,
      draftColor: input.color,
      draftName: input.name,
      insertAnchor: input.insertAnchor,
      mode: input.mode,
      pinnedEnd: input.pinnedEnd,
      pinnedStart: input.pinnedStart,
      seedVias: input.seedVias,
      segmentId: input.segmentId,
    });

    return { ok: true, summary: `Started editing segment ${input.segmentId}.` };
  },
};

/**
 * SegmentProposalTarget is what a proposal arms from, read out of the open itinerary: the segment
 * as it is saved, whether it leads the chain, and the slug of the activity that routes it.
 */
interface SegmentProposalTarget {
  readonly activitySlug: string;
  readonly isFirst: boolean;
  readonly segment: ItinerarySegment;
}

/**
 * resolveSegmentProposal reads what a proposal on `segmentId` arms from, out of the itinerary
 * open now, or answers why none can be armed: the open itinerary does not hold the segment, the
 * segment is not a directions one, or its activity cannot be shown to route.
 */
const resolveSegmentProposal = (
  ctx: StudioToolContext,
  segmentId: string,
): SegmentProposalTarget | ToolFailure => {
  const itinerary = ctx.ui.getState().activeItinerary;
  const segment = savedSegment(ctx, segmentId);
  if (!itinerary || !segment) {
    return {
      code: "not-found",
      error: `propose segment edit: segment ${segmentId} not in the active itinerary`,
      ok: false,
    };
  }

  // The verb reshapes a routed segment by its vias. A segment drawn by hand has none, and
  // opening it in a directions session would save it as a routed one, whatever its activity
  // can route.
  if (segment.mode !== "directions") {
    return {
      code: "invalid-input",
      error: `propose segment edit: segment ${segmentId} is a ${segment.mode} segment, and only a directions segment is reshaped by its vias`,
      ok: false,
    };
  }

  // Resolve the itinerary's activity from the catalog the cache seam holds at
  // `{ kind: "activities" }` (the itinerary carries only the immutable activity_id). The agent
  // edits directions-mode segments only, so a missing catalog (cannot prove routable) or a
  // non-directions activity is refused here rather than opening a session the engine cannot route.
  const categories = ctx.api?.cache.get({ kind: "activities" });
  const activity = categories ? activityForId(categories, itinerary.activity_id) : null;
  if (!activity || defaultEngineForActivity(activity.capabilities) !== "directions") {
    return {
      code: "invalid-input",
      error: `propose segment edit: segment ${segmentId} is not directions-routable`,
      ok: false,
    };
  }

  return {
    activitySlug: activity.slug,
    isFirst: itinerary.segments[0]?.id === segmentId,
    segment,
  };
};

/**
 * segmentEditPropose is the agent's hand-off reshape of an existing directions-mode segment: rather
 * than persisting (updateGeometry) and closing, it opens a LIVE, draggable edit session seeded with
 * the agent's proposed vias and hands it to the user to adjust and Save/Cancel themselves. It
 * resolves the parameters editBegin needs the same way a human "Edit segment" does: the segment's
 * color (its explicit color or the neutral default), the pinned start (the head of a later
 * segment's SAVED geometry, so the chain's continuity is preserved rather than moved by the agent;
 * the first segment has no predecessor, so its start is left unpinned and freely reshapeable), and
 * the itinerary's activity slug, read off the catalog the cache seam holds at
 * `{ kind: "activities" }` (the itinerary carries only the immutable activity_id). It refuses a
 * segment whose activity is not directions-routable (the agent edits directions-mode segments
 * only; linestring reshapes are the user's), an unknown segment, and, through guardEditBegin, a
 * second session while another engine is armed. A segment whose own mode is not `directions` is
 * refused too, whatever its activity can route: a line drawn by hand has no vias to reshape, and
 * saving it from a directions session would store it as a routed segment.
 *
 * It takes the SAME collaboration soft-lock a human editBegin does, and for the same reason: the
 * draft it opens is a real live edit of a shared entity, so a peer must be blocked from opening a
 * competing one. The lock is held by the driving user, not by "the agent" (they are the one who
 * will save or cancel it), so a peer sees the ordinary "{name} is editing" badge and cannot tell
 * the co-pilot apart from a human edit, which is deliberate. Release is the edit session's, not the
 * run's: the draft outlives the turn that opened it, and teardownActiveEditSession releases on
 * commit, cancel, and navigate-away.
 *
 * The segment is read twice ({@link resolveSegmentProposal}): before the lock, so a proposal the
 * open itinerary cannot take holds none, and again in the turn that arms, from the itinerary open
 * then. The session opens in the colour and on the start saved at that moment. A segment that is
 * gone by then, or is not a directions one, with another itinerary opened or a collaborator's
 * change landed during the lock's round trip, is answered as the first read answers it, and the
 * lock is given back.
 *
 * An itinerary the reader may not edit refuses the proposal before anything is armed or locked,
 * as it refuses the human begin ({@link refuseReadOnlyItinerary}).
 *
 * On accept it is otherwise a pure store write that leaves the session OPEN: no persist, no commit.
 * ctx is the first positional parameter.
 */
export const segmentEditPropose: StudioToolDefinition<"studio.itinerary.segment.editPropose"> = {
  handler: async (ctx, input) => {
    // A proposal opens a live edit as a begin does, so an itinerary the reader may not edit
    // refuses it as it refuses the begin: before anything is armed or locked.
    const readOnly = refuseReadOnlyItinerary(ctx);
    if (readOnly) {
      return readOnly;
    }

    // Asked before the lock, so a proposal the open itinerary cannot take holds none.
    const asked = resolveSegmentProposal(ctx, input.segmentId);
    if ("ok" in asked) {
      return asked;
    }

    const blocked = guardEditBegin(ctx.ui.getState(), {
      kind: "directions",
      segmentId: input.segmentId,
    });
    if (blocked) {
      return blocked;
    }

    // Take the collaboration soft-lock before arming, exactly as the human editBegin
    // does: the draft this opens is a live edit of a shared entity, so a peer must be
    // blocked from opening a competing one. guardEditBegin above already allows an
    // idempotent re-propose on the SAME segment, and re-acquiring a lock the driving
    // user already holds is a no-op refresh, so iteration is unaffected.
    const locked = await acquireCollabLock(ctx, "segment", input.segmentId);
    if (locked) {
      return locked;
    }

    const overtaken = guardEditBeginUnderLock(ctx, {
      kind: "directions",
      segmentId: input.segmentId,
    });
    if (overtaken) {
      return overtaken;
    }

    // The segment is read again in the turn that arms, from the itinerary open now. The lock is
    // a round trip: the reader may have opened another itinerary during it, or a collaborator
    // may have deleted or changed the segment. A session armed from the earlier read would edit
    // a segment the editor does not show, or open in a colour and on a start it no longer has.
    const target = resolveSegmentProposal(ctx, input.segmentId);
    if ("ok" in target) {
      giveBackSegmentLock(ctx, input.segmentId);

      return target;
    }

    const { activitySlug, isFirst, segment } = target;

    // pinnedStart is the head of the SAVED geometry (the directions vias, or the routed line when a
    // saved segment carries no via leaf), NOT the agent's new vias: a later segment's start is
    // locked to the previous segment's end and the agent's reshape must not move it. The FIRST
    // segment has no predecessor to anchor to, so it is left unpinned (undefined) and the agent may
    // reshape its start freely, matching a human first-segment edit.
    //
    // A stored position carries an elevation and more decimals than the editor takes, so it passes
    // through the one clamp every begin's coordinates do.
    const savedHead =
      extractVias(segment.geojson)[0] ?? extractLines(segment.geojson)[0]?.coordinates[0];

    ctx.ui.getState().beginSegmentEdit({
      activitySlug,
      draftColor: segment.color ?? DEFAULT_SEGMENT_COLOR,
      mode: "directions",
      pinnedStart: isFirst || !savedHead ? undefined : clampSeedPoint(savedHead),
      seedVias: input.vias,
      segmentId: input.segmentId,
    });

    // Name the hand-off so the run lock's carve-out can find it. The run keeps driving after this
    // returns, and every other control is inert for its duration: without this slot the draft just
    // opened would have no Save, no cancel and no Escape until the run yielded. Raised only here
    // and in the waypoint twin, never by the agent's other editor verbs, so a draft the run is
    // still building stays locked.
    //
    // Deliberately NOT gated on the agent origin. This verb is also the chain behind a user's own
    // suggestion pick, and that pick submits its label as the next message, so the run that would
    // freeze the draft is one the tap itself started. Gating here would open a draft and take its
    // Save away in the same gesture. A slot raised by a human propose cannot leak either: the
    // carve-out is the CONJUNCTION of the slot and the armed engine, and teardownActiveEditSession
    // lowers the slot at every leave site, so a later run can only read it as armed while that same
    // draft is still open in front of the user, where a live Save is the correct answer.
    ctx.ui.getState().setAgentHandoff({ id: input.segmentId, kind: "segment" });

    return {
      ok: true,
      summary: `Opened a live edit of segment ${input.segmentId} for the user to adjust and save.`,
    };
  },
};

/**
 * resolveCommitInsertBefore turns a session's insert anchor
 * ("the new segment lands after this row", or null for the head) into the wire's
 * "it lands before that row". The two spellings name the same gap: the gutter knows the row above
 * it, the endpoint names the row below it. Returns undefined when there is no anchor at all (an
 * ordinary reshape or tail append, both of which leave the chain's shape alone) and when the anchor
 * is the tail, where the gap below it IS the tail and appending is the create path's job.
 *
 * A head anchor over a chain that holds no segment is the tail as well: there is no row to land
 * before, so the draw is appended, which is how an append opens on an empty chain
 * (`studio.itinerary.segment.insertBegin` with a null anchor). The chain is read when the save is
 * asked, so a row that joined meanwhile is the row the draw lands before.
 *
 * An anchor row the chain no longer holds is refused as `not-found`. The draw was pinned to both
 * neighbours of a gap that is gone, and appending it at the tail would store it where it was not
 * drawn for without saying so.
 *
 * The chain is the one the editor shows: the draft's while a staged draft's surface shows, where
 * the commit lands on the draft, and the open itinerary's otherwise.
 */
const resolveCommitInsertBefore = (
  ctx: StudioToolContext,
  anchor: SegmentInsertAnchor | null,
): { segmentId: string } | ToolFailure | undefined => {
  if (!anchor) {
    return undefined;
  }

  const state = ctx.ui.getState();
  const chain: readonly { readonly id: string }[] =
    showingDraft(state)?.segments ?? state.activeItinerary?.segments ?? [];
  if (anchor.afterSegmentId === null) {
    const head = chain[0];

    return head ? { segmentId: head.id } : undefined;
  }

  const index = chain.findIndex((segment) => segment.id === anchor.afterSegmentId);
  if (index === -1) {
    return {
      code: "not-found",
      error: `commit segment edit: segment ${anchor.afterSegmentId}, which this one was drawn to follow, is no longer in the itinerary; cancel the edit and draw the segment where it belongs`,
      ok: false,
    };
  }

  const successor = chain[index + 1];

  return successor ? { segmentId: successor.id } : undefined;
};

/** SegmentCommitPayload is what one segment commit hands the sink. */
type SegmentCommitPayload = Parameters<ReturnType<typeof resolveMutationSink>["commitSegment"]>[1];

/** SegmentCommitResult is what one segment commit answers: whether its session is closed. */
type SegmentCommitResult = ToolResult<StudioToolOutputs["studio.itinerary.segment.editCommit"]>;

/**
 * SegmentCommitInFlight is one segment commit whose write has not landed: the session it was sent
 * for, by its mark, the write it sent, and the answer that write will give.
 */
interface SegmentCommitInFlight {
  /** Whether the write creates the segment, as a commit that names none does. */
  readonly creates: boolean;
  readonly result: Promise<SegmentCommitResult>;
  readonly sessionMark: object;
  /** What the write sent, as {@link segmentWriteOf} spells it. */
  readonly write: string;
}

/**
 * commitsInFlight holds the latest commit in flight for each studio, by its store. A commit of
 * the session that entry names, which would send the write it sent, is answered by that write
 * and makes no request of its own. The entry leaves when the write lands. Until then it answers
 * the session it was sent for and no other: a session begun since carries another mark.
 */
const commitsInFlight = new WeakMap<StudioToolContext["ui"], SegmentCommitInFlight>();

/**
 * segmentWriteOf spells a commit payload as one string, so that two commits send one write
 * exactly when their strings are equal.
 *
 * Every payload is built by {@link segmentEditCommit}, which writes its members in one order, so
 * the serialisation reads every member the sink is handed and compares none by identity: a handle
 * dragged back to where it was sends the same write.
 */
const segmentWriteOf = (payload: SegmentCommitPayload): string => JSON.stringify(payload);

/** sessionMarkOf answers the mark of a segment session, or null for no session. */
const sessionMarkOf = (session: SegmentEditSession | null): object | null =>
  session === null ? null : segmentEditSessionMark(session);

/**
 * sameDraft reports whether two drafts of one session hold the same handles.
 *
 * The same object is the same draft, which is the answer for a session nothing touched and for
 * an undo followed by its redo. Two objects are compared by what they spell, so a handle dragged
 * away and put back where it was reads as no change.
 */
const sameDraft = (a: Geometry | null, b: Geometry | null): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * adoptCreatedSegment turns the open session of a segment drawn from scratch into an edit of
 * `created`, the segment its save created, on the store, on the map and in the collaboration
 * session.
 *
 * The store keys the session on the saved id and gives the open itinerary the saved segment (the
 * store's `adoptCreatedSegment`). A `SegmentDraftEngine` following the store arms the map again
 * under that id as the write lands, from the session's seed, so the draft the session holds is put
 * back on the map. The soft-lock moves with the id: the hold on the minted one is given back and
 * the saved one is asked for. A lock that is not granted changes nothing here, since the segment
 * did not exist a round trip ago and the save of the change is the API's to judge by its revision.
 *
 * For an append onto a staged draft, `created` is the segment as the draft holds it, under the id
 * the draft sink minted, and the session is keyed on that one.
 *
 * @param mintedId The id the client minted, which the session was keyed on.
 */
const adoptCreatedSegment = (
  ctx: StudioToolContext,
  mintedId: string,
  created: ItinerarySegment,
): void => {
  ctx.ui.getState().adoptCreatedSegment(created);
  applySegmentDraftFromStore(ctx);

  releaseCollabEntity(ctx, "segment", mintedId);
  void acquireCollabLock(ctx, "segment", created.id);
};

/**
 * commitSegmentDraft sends one segment commit through the sink, then tears down the session it
 * was sent for, unless that session holds a change the write does not.
 *
 * The write is a request, and the reader goes on editing while it is out. The teardown is for the
 * session `session` is, the one open when the commit was sent and told by its mark: a commit that
 * lands after that session closed, or after another one took its place on the same segment or on
 * another, ends no map edit, closes no session and releases no lock, since each belongs to
 * whatever is open then.
 *
 * A session whose draft is no longer the one it held when the write was sent ({@link sameDraft})
 * has been changed since: a handle dragged, a point added, a step undone. The session's own draft
 * is what is compared, at the two moments, and never the coordinates the commit carried: a
 * caller may commit other coordinates than the store recorded.
 *
 * On a saved segment the write lands and the session stays as it is, with its handles, its
 * history and its lock, and the answer is `closed: false`: a commit sent again saves the change,
 * where closing would drop it unsaid. A route that resolves meanwhile, or a recolour, moves no
 * draft.
 *
 * A segment drawn from scratch stays open the same way, as an edit of the segment its create
 * saved ({@link adoptCreatedSegment}): the session stands for an id the API never saw, so it is
 * keyed on the saved one, and its next save updates that segment where it would create a second.
 * Where the write's answer does not hold the segment it created, there is nothing to go on
 * editing and the session closes, whatever its draft holds by then.
 */
const commitSegmentDraft = async (
  ctx: StudioToolContext,
  payload: SegmentCommitPayload,
  session: SegmentEditSession | null,
): Promise<SegmentCommitResult> => {
  const sessionMark = sessionMarkOf(session);
  const draftWhenSent = session?.draft ?? null;

  // Whether the session the commit was sent for closed or was replaced while the write was out.
  // Read from every store write and by the session's mark: a proposal or a begin may replace the
  // session on the same segment, and its id alone would read as the one that was committed.
  let left = false;
  const unwatch = ctx.ui.subscribe((state) => {
    if (sessionMarkOf(state.segmentEditSession) !== sessionMark) {
      left = true;
    }
  });

  // Route the geometry commit through the sink: the RestSink writes through to the API (update or
  // create), the DraftSink recomputes the candidate on the import draft. The map/session teardown
  // below is map state, not persistence, so it stays in the tool and runs only on a successful
  // commit.
  let committed: ToolResult<undefined>;
  try {
    committed = await resolveMutationSink(ctx).commitSegment(ctx, payload);
  } finally {
    unwatch();
  }

  if (!committed.ok) {
    // Keep the edit open so the user can correct it against the surfaced error.
    return committed;
  }

  const closed: SegmentCommitResult = {
    data: { closed: true },
    ok: true,
    summary: committed.summary,
  };

  if (left) {
    // The write is saved and the edit it came from is gone. With nothing armed the map draws
    // tiles, so they are refreshed for the saved segment to show; under another edit the bust
    // waits for that edit's own teardown.
    if (ctx.ui.getState().segmentEditSession === null) {
      ctx.map?.refreshItineraryTilesWhenSettled();
    }

    return closed;
  }

  // The session open now is the one the commit was sent for.
  const open = ctx.ui.getState().segmentEditSession;
  const changed = open !== null && !sameDraft(open.draft, draftWhenSent);
  if (changed && payload.segmentId !== undefined) {
    // Saved, and the edit holds a change made since. Nothing is torn down: the map goes on
    // editing, the lock stays held, and the tiles are refreshed when the edit closes.
    return {
      data: { closed: false },
      ok: true,
      summary: `${committed.summary} The edit stays open: its draft changed while the save was out, so commit it again to save the change.`,
    };
  }

  const created = changed ? sinkCreatedSegment(committed) : null;
  if (open !== null && created !== null) {
    // Created, and the edit holds a change made since: it goes on as an edit of the saved segment.
    adoptCreatedSegment(ctx, open.segmentId, created);

    return {
      data: { closed: false },
      ok: true,
      summary: `${committed.summary} The edit stays open on the saved segment: its draft changed while the save was out, so commit it again to save the change.`,
    };
  }

  // Committed: tear the edit down. endSegmentEdit releases the base-map-switch
  // block the edit held internally.
  ctx.map?.endSegmentEdit();
  ctx.ui.getState().commitSegmentEdit();

  // Release the collaboration hold now the edit is persisted: clear the live draft (a peer's ghost
  // drops at once) and release the soft-lock. Best-effort; inert on a personal itinerary. Only on a
  // successful commit: a failed persist returned above with the edit still open, so the lock is
  // still needed.
  //
  // The id is the session's and not the input's: a from-scratch create's input carries no segment
  // id, and the session holds the client-minted one the lock was taken on.
  if (session?.segmentId) {
    releaseCollabEntity(ctx, "segment", session.segmentId);
  }

  // Refresh the itinerary tiles now that the engine is disposed and the normal paint is restored:
  // the sink skipped the bust mid-edit (a bust fired during the dual-render does not repaint the
  // saved geometry at the current zoom), so it runs here, post-teardown. endSegmentEdit reapplies
  // paint synchronously, so the map is still mid-render this tick: refreshItineraryTilesWhenSettled
  // defers the setTiles bust to the next settled frame, where MapLibre reliably refetches the
  // current-viewport tiles and the saved segment shows without a pan/zoom.
  ctx.map?.refreshItineraryTilesWhenSettled();

  return closed;
};

/**
 * segmentEditCommit persists the current edit draft, then tears the edit down.
 * It routes the draft to the right write, reusing the same write-through path so
 * the conflict/cascade handling is identical. The segment is the open session's:
 * a commit that names no segment while the session stands for a saved one is
 * that segment's update, a commit that names another segment is refused with
 * `invalid-input`, and a session for a segment drawn from scratch is a create,
 * which needs a name. On a successful persist it ends the
 * map edit (restoring the tile copy), closes the store edit session, and
 * unlocks the map; on a failed persist it leaves the edit open so the user can
 * retry against the surfaced error. It needs the api seam and declares the
 * "editor" capability. ctx is the first positional parameter.
 *
 * No write is sent twice: a commit dispatched while a write of the open session is in flight,
 * which would send what that write sent, makes no request and answers what that write answers,
 * so a key held down saves a new segment once. A draft changed since is another save. On an
 * existing segment it goes out for itself. On a segment drawn from scratch it is refused with
 * `conflict`, since a second create is a second segment and the write in flight does not hold
 * the change.
 *
 * The teardown is the committed session's alone, as {@link commitSegmentDraft} sets out. The
 * answer's `closed` says whether that session is closed once the write has landed. A saved
 * segment whose draft changed while its write was out stays open on the change and answers
 * `closed: false`. So does a segment drawn from scratch, whose session then stands for the
 * segment its create saved: a commit sent again names that segment and updates it.
 */
export const segmentEditCommit: StudioToolDefinition<"studio.itinerary.segment.editCommit"> = {
  // Hidden from the LLM manifest: the agent never commits an open edit session. It hands the live
  // draft to the user, who saves it.
  agentHidden: true,
  handler: (ctx, input) => {
    if (!ctx.api) {
      return { code: "no-api", error: "commit segment edit: no persistence seam", ok: false };
    }

    // The session is read before any teardown clears it: the commit is sent for this one, and
    // its teardown reads the segment id and the draft it holds now.
    const state = ctx.ui.getState();
    const session = state.segmentEditSession;
    const draft = showingDraft(state);

    // A commit names the edit it saves. One that names another segment than the open edit's
    // would write that segment and then close an edit it did not save.
    if (
      session !== null &&
      input.segmentId !== undefined &&
      input.segmentId !== session.segmentId
    ) {
      return {
        code: "invalid-input",
        error: `commit segment edit: segment ${input.segmentId} is not the segment being edited (${session.segmentId}); commit the open edit or cancel it first`,
        ok: false,
      };
    }

    // The itinerary is the one open in the editor, which a commit may leave out. Naming another
    // one while another is open and no staged draft shows names a chain the editor does not
    // hold. While a draft shows, the draft's sink answers and keys on the segment's own id.
    if (
      draft === null &&
      input.itineraryId !== undefined &&
      input.itineraryId !== null &&
      state.activeItinerary !== null &&
      input.itineraryId !== state.activeItinerary.id
    ) {
      return notOpenFailure("commit segment edit", input.itineraryId);
    }

    const itineraryId = input.itineraryId ?? state.activeItinerary?.id ?? "";

    // A commit that names no segment while the open edit stands for a saved one means that
    // segment: a reshape, or a segment drawn from scratch whose create has landed. Its create
    // input was built before the create landed, and sending it would make a second segment.
    const chain: readonly { readonly id: string }[] =
      draft?.segments ?? state.activeItinerary?.segments ?? [];
    const savedSessionId =
      session !== null &&
      input.segmentId === undefined &&
      chain.some((segment) => segment.id === session.segmentId)
        ? session.segmentId
        : undefined;
    const segmentId = input.segmentId ?? savedSessionId;

    // A draw opened from a gutter between two rows carries the anchor naming where in the chain it
    // lands. The session holds it in the "after this row" spelling the gutter has in hand; the wire
    // names the row BELOW the gap, so resolve it here: the sink writes the request, it does not
    // read chain positions.
    const insertBefore = resolveCommitInsertBefore(ctx, session?.insertAnchor ?? null);
    if (insertBefore !== undefined && "ok" in insertBefore) {
      return insertBefore;
    }

    const coordinates =
      input.mode === "directions" ? toViaPositions(input.vias) : toViaPositions(input.line);

    // A from-scratch segment needs a name; an existing-segment update keeps its own.
    if (segmentId === undefined && input.name === undefined) {
      return {
        code: "invalid-input",
        error: "commit segment edit: a new segment needs a name",
        ok: false,
      };
    }

    // The routing graph's distance ceiling is deliberately NOT pre-checked here. A refusal minted
    // client-side would carry a code and no localized sentence, where the commit that travels gets
    // the API's own sentence back on result.detail, which names the limit and what to do about it.
    // A round trip is the cheaper of the two costs.

    // An update sends the geometry alone, so the name and the colour ride on a create only.
    const payload: SegmentCommitPayload = {
      color: segmentId === undefined ? input.color : undefined,
      coordinates,
      insertBefore,
      itineraryId,
      mode: input.mode,
      name: segmentId === undefined ? input.name : undefined,
      segmentId,
    };

    // A write of this session may be out. The segment id cannot say so: a session begun again on
    // the same segment is another session, and its commit is its own. A commit with no session
    // open is a write of its own too, and nothing ties a second one to it.
    const sessionMark = sessionMarkOf(session);
    const write = segmentWriteOf(payload);
    const inFlight = commitsInFlight.get(ctx.ui);
    const ofThisSession =
      sessionMark !== null && inFlight !== undefined && inFlight.sessionMark === sessionMark
        ? inFlight
        : null;
    if (ofThisSession?.write === write) {
      // This commit would send what that write sent, for the session it was sent for, so the
      // write is its answer too.
      return ofThisSession.result;
    }

    // A segment drawn from scratch is created once. Its create is out and is not this commit's
    // answer, since the draft changed since: the write in flight does not hold what this commit
    // would save, and a create sent again is a second segment.
    if (ofThisSession?.creates && payload.segmentId === undefined) {
      return {
        code: "conflict",
        error:
          "commit segment edit: the save that creates this segment is still out, so change the saved segment once it lands",
        ok: false,
      };
    }

    const result = commitSegmentDraft(ctx, payload, session);

    // The write stands for its session until it lands, and a later write of the session takes
    // its place, so a commit is only ever answered by the latest one.
    if (sessionMark !== null) {
      const flight: SegmentCommitInFlight = {
        creates: payload.segmentId === undefined,
        result,
        sessionMark,
        write,
      };
      const forget = (): void => {
        if (commitsInFlight.get(ctx.ui) === flight) {
          commitsInFlight.delete(ctx.ui);
        }
      };
      commitsInFlight.set(ctx.ui, flight);
      void result.then(forget, forget);
    }

    return result;
  },
};

/**
 * segmentEditCancel discards the active segment edit without persisting: it
 * ends the map edit (which restores the segment's tile copy, undoing the
 * dual-render hide), closes the store edit session, and unlocks the base map.
 * It is the Esc path. A no-op against a null map (the store edit still closes
 * so the UI reflects it). ctx is the first positional parameter.
 *
 * The verb takes no segment id: it closes the segment edit open when its handler runs, and gives
 * back that edit's lock. A cancel dispatched for one edit, which runs after that edit closed and
 * another opened, closes the other. With no edit open it gives no lock back and answers `ok`:
 * the map's edit is ended and the itinerary's tiles are asked for again all the same.
 */
export const segmentEditCancel: StudioToolDefinition<"studio.itinerary.segment.editCancel"> = {
  // Hidden from the LLM manifest: the agent never cancels an open edit session. It hands the live
  // draft to the user, who decides to save or discard it.
  agentHidden: true,
  handler: (ctx) => {
    // Capture the locked segment id before cancelSegmentEdit clears the session.
    const lockedSegmentId = ctx.ui.getState().segmentEditSession?.segmentId ?? null;

    // endSegmentEdit releases the base-map-switch block the edit held and restores
    // the segment's tile copy to full opacity.
    ctx.map?.endSegmentEdit();
    ctx.ui.getState().cancelSegmentEdit();

    // Release the collaboration hold: a cancel always tears down, so unlike commit
    // it releases unconditionally (clear the draft ghost + release the soft-lock).
    if (lockedSegmentId) {
      releaseCollabEntity(ctx, "segment", lockedSegmentId);
    }

    // Refresh the itinerary tiles post-teardown, exactly as segmentEditCommit
    // does: ending the edit restores the dual-render paint but does not refetch
    // the current-zoom tiles, so without this the segment stays hidden until a
    // pan/zoom. endSegmentEdit reapplies paint synchronously, so the settled
    // variant defers the setTiles bust to the next idle frame, where MapLibre
    // repaints the saved geometry in place.
    ctx.map?.refreshItineraryTilesWhenSettled();

    return { ok: true, summary: "Cancelled the segment edit." };
  },
};

/**
 * segmentEditUndo steps the active edit's draft-geometry history back one
 * entry: it asks the store to undo (moving the current draft onto the redo
 * stack and restoring the previous draft), then re-applies the restored draft
 * to the map's editable feature (applySegmentDraft re-seeds the handles +
 * re-pins vertex 0). The store's restored draft is the source of truth;
 * applySegmentDraft is a programmatic write the draft-change seam flags so it
 * does not re-enter history. It is a no-op when there is nothing to undo: the
 * map is left as it is. ctx is the first positional parameter.
 */
export const segmentEditUndo: StudioToolDefinition<"studio.itinerary.segment.editUndo"> = {
  handler: (ctx) => {
    const before = ctx.ui.getState().segmentEditSession;
    ctx.ui.getState().undoSegmentDraft();

    // The store writes a session only when it stepped. With no step the map already shows what
    // the store holds, and applying it again would draw the store's empty start over the seed.
    if (ctx.ui.getState().segmentEditSession === before) {
      return { ok: true, summary: "Nothing to undo in the segment edit." };
    }

    applySegmentDraftFromStore(ctx);

    return { ok: true, summary: "Undid the last segment edit change." };
  },
};

/**
 * segmentEditRedo steps the active edit's draft-geometry history forward one
 * entry: it asks the store to redo (restoring the draft that was undone), then
 * re-applies the restored draft to the map's editable feature. Like
 * segmentEditUndo, the store is the source of truth and applySegmentDraft is
 * the programmatic replay. It is a no-op when there is nothing to redo. ctx is
 * the first positional parameter.
 */
export const segmentEditRedo: StudioToolDefinition<"studio.itinerary.segment.editRedo"> = {
  handler: (ctx) => {
    const before = ctx.ui.getState().segmentEditSession;
    ctx.ui.getState().redoSegmentDraft();

    // As for an undo: with no step taken the map is left as it is.
    if (ctx.ui.getState().segmentEditSession === before) {
      return { ok: true, summary: "Nothing to redo in the segment edit." };
    }

    applySegmentDraftFromStore(ctx);

    return { ok: true, summary: "Redid the last segment edit change." };
  },
};

/**
 * openSegmentViaPrompt opens the ask-the-user prompt for a clicked handle of the segment being
 * edited. Clicking a handle is ambiguous (remove that point, or route through it again to close a
 * loop), so the engine refuses its own destructive default and hands the gesture here; this tool
 * projects the coordinate to a container pixel, writes the prompt slot the popup renders from, and
 * suspends the engine's click grammar so the click that dismisses the popup cannot also append the
 * next point.
 *
 * It guards on a mounted map and on an armed session, returning a structured failure rather than
 * throwing, so a stale emit after a commit is a clean no-op. ctx is the first positional parameter.
 */
export const openSegmentViaPrompt: StudioToolDefinition<"studio.itinerary.segment.via.promptOpen"> =
  {
    agentHidden: true,
    handler: (ctx, input) => {
      if (!ctx.map) {
        return { code: "no-map", error: "no map is currently mounted", ok: false };
      }

      if (!ctx.ui.getState().segmentEditSession) {
        return { code: "no-session", error: "no segment edit is active", ok: false };
      }

      ctx.ui.getState().setSegmentViaPrompt({
        index: input.index,
        lngLat: input.lngLat,
        point: ctx.map.project(input.lngLat),
      });
      ctx.map.setSegmentViaPromptPending(true);

      return { ok: true, summary: `Asked what to do with point ${input.index + 1}.` };
    },
  };

/**
 * closeSegmentViaPrompt dismisses the handle prompt without changing the draft (the Escape /
 * click-outside path) and resumes the engine's click grammar. A no-op when nothing is open, so a
 * defensive dispatch is safe. ctx is the first positional parameter.
 */
export const closeSegmentViaPrompt: StudioToolDefinition<"studio.itinerary.segment.via.promptClose"> =
  {
    agentHidden: true,
    handler: (ctx) => {
      ctx.ui.getState().setSegmentViaPrompt(null);
      ctx.map?.setSegmentViaPromptPending(false);

      return { ok: true, summary: "Dismissed the segment point prompt." };
    },
  };

/**
 * resolveViaAction is the shared body of the two prompt resolutions. It reads the live draft off
 * the map, hands `next` the chance to rewrite it, then applies the rewrite and records it:
 *
 * - the map is re-seeded through `applySegmentDraft`, a PROGRAMMATIC write, so the engine's
 *   draft-change seam does not push it into history a second time;
 * - the history entry is written here instead, so the resolution is one undo step: the same shape
 *   `applySegmentDraftFromStore` gives undo/redo, inverted.
 *
 * `next` returns null to refuse (a bound the caller enforces), which surfaces as a structured
 * failure with the caller's reason and leaves the draft untouched. The prompt is dismissed on every
 * path that changes something, so the popup never outlives the geometry it described.
 */
const resolveViaAction = (
  ctx: StudioToolContext,
  index: number,
  next: (vias: Position[]) => { error: string } | { vias: Position[] },
): ToolFailure | null => {
  if (!ctx.map) {
    return { code: "no-map", error: "no map is currently mounted", ok: false };
  }

  const session = ctx.ui.getState().segmentEditSession;
  if (!session) {
    return { code: "no-session", error: "no segment edit is active", ok: false };
  }

  const vias = ctx.map.getSegmentDraft() ?? [];
  if (!vias[index]) {
    return { code: "not-found", error: "that point is no longer part of the segment", ok: false };
  }

  const result = next(vias);
  if ("error" in result) {
    return { code: "invalid-input", error: result.error, ok: false };
  }

  ctx.map.applySegmentDraft(result.vias);
  ctx.ui.getState().pushSegmentDraft(buildSegmentGeometry(session.mode, result.vias));
  ctx.ui.getState().setSegmentViaPrompt(null);
  ctx.map.setSegmentViaPromptPending(false);

  return null;
};

/**
 * removeSegmentVia resolves the handle prompt by dropping the clicked point. It
 * refuses to take the draft below the two-coordinate floor (a single point is not
 * a segment) and refuses to remove either pinned boundary: index 0 while the
 * session carries a pinned start (that coordinate IS the previous segment's end),
 * and the last index while it carries a pinned end (that coordinate IS the next
 * segment's start). The chain's continuity depends on both. ctx is the first
 * positional parameter.
 */
export const removeSegmentVia: StudioToolDefinition<"studio.itinerary.segment.via.remove"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    const session = ctx.ui.getState().segmentEditSession;
    const failure = resolveViaAction(ctx, input.index, (vias) => {
      if (input.index === 0 && session?.pinnedStart) {
        return { error: "the first point continues the previous segment and cannot be removed" };
      }

      if (input.index === vias.length - 1 && session?.pinnedEnd) {
        return { error: "the last point meets the next segment and cannot be removed" };
      }

      if (vias.length - 1 < SEGMENT_MIN_VIAS) {
        return { error: "a segment needs at least two points" };
      }

      return { vias: vias.filter((_via, at) => at !== input.index) };
    });

    return failure ?? { ok: true, summary: `Removed point ${input.index + 1}.` };
  },
};

/**
 * repeatSegmentVia resolves the handle prompt the other way: it adds the clicked
 * point's coordinate to the END of the draft, so the line runs on and passes
 * through it a second time. Clicking the start point is how a loop is closed. An
 * insert whose end is pinned to the next segment lands the repeat just BEFORE that
 * pin, so the drawn line still finishes on its neighbour. It refuses an append that
 * would push a directions draft past the router's via cap. ctx is the first
 * positional parameter.
 */
export const repeatSegmentVia: StudioToolDefinition<"studio.itinerary.segment.via.repeat"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    const session = ctx.ui.getState().segmentEditSession;
    const failure = resolveViaAction(ctx, input.index, (vias) => {
      const via = vias[input.index];
      if (!via) {
        return { error: "that point is no longer part of the segment" };
      }

      if (session?.mode === "directions" && vias.length + 1 > DIRECTIONS_VIA_MAX) {
        return { error: `a routed segment holds at most ${DIRECTIONS_VIA_MAX} points` };
      }

      // The pinned end is the next segment's start and must stay last, so the repeat
      // is spliced in front of it rather than appended past it.
      if (session?.pinnedEnd) {
        const at = vias.length - 1;

        return { vias: [...vias.slice(0, at), [...via], ...vias.slice(at)] };
      }

      return { vias: [...vias, [...via]] };
    });

    return (
      failure ?? {
        ok: true,
        summary: `Extended the segment back through point ${input.index + 1}.`,
      }
    );
  },
};
