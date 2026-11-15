import type { Geometry } from "geojson";
import * as z from "zod";
import type { StateCreator } from "zustand/vanilla";

import {
  type ItinerarySegment,
  SEGMENT_EDIT_MODES,
  type SegmentEditMode,
} from "@mountaya/elements/data";

import { appendHistoryStep } from "../../edit/rules/history.js";
import { substituteLiveSegment } from "../../itinerary/rules/liveSegment.js";
import type { ItinerarySliceState } from "../../itinerary/stores/itinerary.js";
import { mapSegments } from "../../itinerary/stores/itinerary.js";
import { sameHandles, segmentDraftHandles } from "../rules/draft.js";

/**
 * segmentEditModeSchema is how a segment's geometry is authored: `directions` is routed between
 * vias by the API, `linestring` is a freehand drawn line. It is built from `SEGMENT_EDIT_MODES` of
 * `@mountaya/elements/data`, the vocabulary that matches the wire `SegmentMode`, and validates the
 * mode an agent or a control hands the edit-begin tool.
 */
export const segmentEditModeSchema = z.enum(SEGMENT_EDIT_MODES);

/**
 * SegmentViaPrompt is the open ask-the-user prompt for a clicked handle of the segment being
 * edited. The slot holds this or null (no prompt open). The container pixel is projected by the
 * tool that opens it: the same lngLat-plus-pixel pair the right-click context menu carries, so
 * both popups anchor the same way.
 */
export interface SegmentViaPrompt {
  /** Which handle: an index into the current draft coordinates, never negative. */
  index: number;
  /** Where the handle sits, as [lng, lat]. */
  lngLat: [number, number];
  /** The container pixel the popup anchors at. */
  point: [number, number];
}

/**
 * DraftSegmentParams seed the synthetic ItinerarySegment a from-scratch edit
 * surfaces in the sidenav and the elevation panel before any itinerary resolves: id
 * + itinerary scope (so swap-by-id holds), the authoring mode the chain will
 * commit in, and the draft name + color the row renders with.
 */
export interface DraftSegmentParams {
  draftColor: string | null;
  draftName: string | null;
  itineraryId: string;
  mode: SegmentEditMode;
  segmentId: string;
}

/**
 * synthesizeDraftSegment builds the placeholder ItinerarySegment a from-scratch edit surfaces while
 * no itinerary has resolved yet. The id matches the edit's segmentId so the chart and sidenav
 * swap-by-id finds an entry to render; the name + color + mode read out of the draft so the row
 * reads with its real label and hue from the first paint. The group is null: a segment joins a
 * group once it is part of the persisted chain, never while it is still being drawn. Every other
 * field is the neutral seed the schema's non-null requirements need until the itinerary's metrics
 * overwrite them. Geometry stays null: the editor's draft holds the in-flight vertices until the
 * routed line resolves into liveSegment via buildLiveSegment.
 */
export const synthesizeDraftSegment = (params: DraftSegmentParams): ItinerarySegment => ({
  altitude_max: null,
  altitude_min: null,
  ascent: null,
  color: params.draftColor,
  created_at: new Date(0),
  created_by: { id: "" },
  descent: null,
  description: null,
  distance: null,
  duration: null,
  geojson: null,
  gradient_max: null,
  gradient_min: null,
  group_id: null,
  id: params.segmentId,
  itinerary_id: params.itineraryId,
  mode: params.mode,
  name: params.draftName ?? "",
  position: 0,
  revision: 0,
  road_access_info: null,
  slope_info: [],
  speed: null,
  speed_info: [],
  start_at: null,
  steps: [],
  surface_info: [],
  trail_difficulty_info: [],
  way_type_info: [],
});

/**
 * segmentInsertAnchorSchema places a from-scratch segment somewhere OTHER than the tail of the
 * chain: `afterSegmentId` names the segment the new one lands after, and null means it lands at the
 * head, ahead of the current first segment. The field is required rather than optional so
 * "at the head" and "no anchor at all" stay distinguishable: the absence of the whole anchor is
 * what marks a plain append. The segment editBegin tool input takes it.
 */
export const segmentInsertAnchorSchema = z.object({
  afterSegmentId: z.string().nullable(),
});

/**
 * SegmentInsertAnchor places a from-scratch segment inside the chain rather than at
 * its tail, derived from {@link segmentInsertAnchorSchema}.
 */
export type SegmentInsertAnchor = z.infer<typeof segmentInsertAnchorSchema>;

/**
 * SegmentEditBegin is the input that starts a segment geometry edit: the segment being edited,
 * the authoring mode, the optional draft name + color the synthetic live segment carries until a
 * persisted entry exists for the segment, and the engine arguments the map seam needs to arm the
 * right per-mode engine. A from-scratch edit opened from a seam between two rows also carries the
 * insert anchor that says where in the chain it lands, so the commit writes an insert rather than
 * an append. The draft geometry and its history are not part of it, since they accrue in the
 * slice as the edit proceeds.
 */
export interface SegmentEditBegin {
  /** The activity slug a directions edit routes for. */
  activitySlug?: string | undefined;
  /** The draft color the synthetic live segment carries. */
  draftColor?: string | undefined;
  /** The draft name the synthetic live segment carries. */
  draftName?: string | undefined;
  /** Where in the chain a from-scratch edit lands; absent for an append. */
  insertAnchor?: SegmentInsertAnchor | undefined;
  /** How the geometry is authored. */
  mode: SegmentEditMode;
  /** The [lng, lat] the chain locks the segment's end to, at its next neighbour. */
  pinnedEnd?: [number, number] | undefined;
  /** The [lng, lat] the chain locks the segment's start to, at its previous neighbour. */
  pinnedStart?: [number, number] | undefined;
  /**
   * The handles leaving would not lose: what the segment holds saved. Left out, the seed is, which
   * is right for every edit of a saved segment and for a draw from scratch, whose seed is its pins.
   */
  savedVias?: [number, number][] | undefined;
  /** The [lng, lat] vias the editable handles start from. */
  seedVias?: [number, number][] | undefined;
  /** The segment being edited. */
  segmentId: string;
}

/**
 * SegmentDraftSnapshot is one undo/redo history entry: a draft geometry paired with the routed
 * liveSegment that geometry resolved to when the entry was captured. Pairing the two is what lets
 * undo/redo restore the elevation profile in lockstep with the geometry: the elevation lives on
 * liveSegment, not on the raw draft, so a history that stored geometry alone would leave the
 * profile frozen on the pre-undo itinerary until an async re-route happened to land. Both fields
 * are held by reference (the objects already exist on the session), so a snapshot costs nothing to
 * keep.
 */
export interface SegmentDraftSnapshot {
  draft: Geometry | null;
  liveSegment: ItinerarySegment | null;
}

/**
 * SegmentEditSession is the active segment geometry edit: the segment being edited, the authoring
 * mode, the current draft geometry (null when the edit starts empty, e.g. a from-scratch directions
 * segment with no vias yet), the undo/redo history as past/future stacks of SegmentDraftSnapshot
 * (each pairs a draft geometry with the liveSegment it routed to), and the live segment the
 * elevation panel reads while the edit is open.
 *
 * The history holds one step per gesture. The live frames of a drag move `draft` and record
 * nothing, the first of them keeping the snapshot the gesture started from in `gestureStart`; the
 * settled draft that closes the gesture moves that snapshot (or, for a discrete edit, the current
 * one) onto `past` and clears `future`, and `past` keeps the most recent steps up to the edit
 * history's limit. The empty null seed is a snapshot too, so undo can return to the starting state.
 * Undo moves the current snapshot to `future` and restores the top of `past`, the draft and its
 * liveSegment together, so the elevation profile tracks the restored geometry synchronously instead
 * of waiting on an async re-route; redo does the reverse.
 *
 * The map adapter re-seeds TerraDraw from `draft` whenever it changes (the seam the editor and the
 * agent both drive), so undo/redo expose the geometry to re-apply by writing it back to `draft`.
 * The draft is a GeoJSON Geometry (the single source the itinerary preview and the persisted
 * GeometryCollection are built from); it is not Zod-validated here for the same reason itinerary
 * geometry is cast at the openapi boundary: GeoJSON is structurally large and trusted in-process.
 * `liveSegment` carries an in-memory ItinerarySegment projected from the latest routed response
 * (distance, ascent/descent, surface/way-type/slope analysis + the freshly-routed geometry), so the
 * elevation chart and the characteristics row reflect the in-flight edit instead of the persisted
 * state; null while no itinerary resolves (a linestring edit, a from-scratch directions edit before
 * two vias land, between commits).
 */
export interface SegmentEditSession {
  /**
   * acknowledgedRouteHazards are the route hazards the user has already accepted FOR THIS SESSION
   * (a tollway, an access-restricted way), so one of them is put to them once per edit and not once
   * per placement.
   *
   * The entries are OPAQUE occurrence keys, each naming WHERE on the ground a hazard is, not
   * advisory kinds and not via sets: `RouteHazardMemo` sets out why a decision is made at that
   * granularity. The session holds them because it outlives every routing function the segment
   * editor is armed with.
   *
   * Kept as an array rather than a Set so the session stays a plain value the store can compare and
   * a test can assert on.
   */
  acknowledgedRouteHazards: string[];
  /**
   * activitySlug is the activity a directions edit routes for (the itinerary's,
   * every segment shares it). Carried on the session so the map seam can arm a
   * directions engine without the caller re-deriving the slug; null for a
   * linestring edit that needs no router.
   */
  activitySlug: string | null;
  draft: Geometry | null;
  /**
   * draftColor is the color the synthetic live segment renders in until a
   * persisted entry overwrites it. Carried for from-scratch edits so the
   * sidenav row and elevation chart pick up the appended segment's hue before
   * the first itinerary resolves.
   */
  draftColor: string | null;
  /**
   * draftName is the human label the synthetic live segment carries until a
   * persisted entry exists. The auto-create flow seeds a friendly name; an
   * existing-segment edit leaves this null so the persisted name takes over.
   */
  draftName: string | null;
  future: SegmentDraftSnapshot[];
  /**
   * gestureStart is the snapshot a gesture in progress started from: the draft and liveSegment
   * as they stood before its first live frame, which is the step its settled draft records. Null
   * while no gesture is in progress, which is every moment but the frames of a drag. An undo or
   * a redo moves the history under an open gesture, so either one clears it.
   */
  gestureStart: SegmentDraftSnapshot | null;
  /**
   * insertAnchor places a from-scratch segment inside the chain instead of at its tail: the seam
   * between two rows opens its draw with this set, and the commit reads it to write an insert
   * rather than an append. Null for every other edit: an existing-segment reshape and a tail append
   * both leave the chain's shape to the ordinary update/create path.
   */
  insertAnchor: SegmentInsertAnchor | null;
  liveSegment: ItinerarySegment | null;
  mode: SegmentEditMode;
  past: SegmentDraftSnapshot[];
  /**
   * pinnedEnd is the end coordinate an inserted segment locks to the NEXT segment's start (the
   * editor renders it as an immovable seed handle, the mirror of pinnedStart). Set only for an
   * insert, which is the one edit with a successor to meet: pinning it means the drawn line joins
   * the following segment exactly and the API re-seats nothing. Null for an append and for a
   * reshape, whose tail stays the user's to drag.
   */
  pinnedEnd: [number, number] | null;
  /**
   * pinnedStart is the start coordinate the chain locks to the previous segment's
   * end (the editor renders it as an immovable seed handle). Null when starting a
   * new itinerary's first segment, and when inserting at the head of the chain.
   */
  pinnedStart: [number, number] | null;
  /**
   * savedVias are the handles leaving the session would not lose: the ones the segment holds
   * saved, which a save that leaves the session open moves to what it sent. A session whose
   * handles are these holds no change (`isSegmentDraftDirty`).
   */
  savedVias: [number, number][];
  /**
   * seedVias are the editable handle coordinates the engine starts from (a
   * directions edit's vias or a linestring edit's line vertices). Empty when
   * the edit opens with no pre-seeded handles.
   */
  seedVias: [number, number][];
  segmentId: string;
}

/**
 * segmentEditSessionMark answers what tells a segment session from every other one, a later
 * session on the same segment included.
 *
 * `beginSegmentEdit` builds the session's `seedVias` array, and every action that changes the
 * session carries that array over by reference. It is one object for as long as the session is
 * open and another for a session begun since, a proposal that takes the open session's place on
 * its segment included, so it is compared by identity and never read for its content here.
 *
 * A commit keeps the mark while its write is out: the segment id cannot say whether the session
 * open when the write lands is the one the write was sent for.
 */
export const segmentEditSessionMark = (session: SegmentEditSession): object => session.seedVias;

/**
 * SegmentEditSliceState is the active segment geometry edit session and the
 * elevation-model dirty tick.
 */
export interface SegmentEditSliceState {
  /**
   * editDirtyTick increments on every mutation that changes the elevation
   * model's inputs but may not change the array identity React's memo path
   * depends on (rapid undo/redo, throttled live-segment writes, cancel
   * restoring the saved geometry, commit clearing the session). Consumers
   * subscribe to the tick from a memo's deps so the compute re-runs on every
   * dirty event, regardless of reference stability.
   *
   * A live draft frame never increments it. The draft is not an input of the elevation model,
   * and a drag writes one frame per pointer event, so a bump there would put the profile's whole
   * pipeline back on the pointer's rate; the live segment the frames resolve to reaches the tick
   * through its own throttled writes.
   */
  editDirtyTick: number;
  /**
   * segmentEditSession is the active segment geometry edit (null while nothing is being authored).
   * Mutually exclusive with waypointEditSession by tool-layer policy.
   *
   * It is deliberately NOT one generic edit-session type shared with waypointEditSession: the two
   * model genuinely different concerns. A segment session carries routing state (the draft
   * geometry, the past/future draft stacks, the live routed segment the elevation panel reads, the
   * pinned start + seed vias the chain locks to); a waypoint session carries the authoring intent
   * and the enrichment snapshot a `poi-pick` restores on close. Forcing them into one shape would
   * replace clear per-family fields with a union the readers would have to narrow on every access.
   * The parallel that IS shared lives one layer down on the map client's edit engines and one layer
   * up in the tool-bus teardown (`teardownActiveEditSession`), where the behavior, not the data
   * shape, is the thing worth unifying.
   */
  segmentEditSession: SegmentEditSession | null;
  /**
   * segmentViaPrompt is the open ask-the-user prompt for a clicked handle of the segment being
   * edited (null = none open). It sits BESIDE the session rather than inside it so opening and
   * dismissing a prompt never rewrites the session object: the elevation panel, the sidenav rows,
   * and the map seam all subscribe to that, and none of them care about the prompt. Cleared
   * whenever a session begins, commits, or cancels, so a prompt can never outlive the edit it
   * targets.
   */
  segmentViaPrompt: SegmentViaPrompt | null;
}

/**
 * SegmentEditSliceActions are the segment authoring session lifecycle plus the draft history,
 * live-segment and dirty-tick setters. Two callers reach them: the tool bus's handlers, and
 * `SegmentDraftEngine`'s draft subscription (which studio-react's `useStudioSegmentEditing`
 * drives), which writes the draft setters on the store directly (the live frame, the settled push
 * and the live segment) along with the route hazards the user accepts. removeSegment lives here
 * because removing a segment also tears down the authoring session targeting it, so it belongs with
 * the session it tears down.
 */
export interface SegmentEditSliceActions {
  /**
   * acknowledgeRouteHazards records route-hazard occurrence keys as accepted for the REST of
   * the open session, so the same restricted way is never put to the user twice in one edit. A
   * no-op when no session is open (the answer would have nowhere to live), and idempotent:
   * re-acknowledging a key already held leaves the session object untouched, so the map seam
   * and the elevation panel are not re-rendered by a repeat answer.
   */
  acknowledgeRouteHazards: (keys: readonly string[]) => void;
  /**
   * adoptCreatedSegment turns the open session of a segment drawn from scratch into an edit of
   * `saved`, the segment its save created, and leaves its draft, its history and its mark as
   * they are.
   *
   * It is for a session that stays open after its create has landed, since its draft changed
   * while that write was out. The session is keyed on the id the segment was created under (the
   * one the API gave it or, for an append onto a staged draft, the one the draft sink minted)
   * and holds no draft name and no insert anchor, as an edit of a saved segment does, so its
   * next save updates the segment where it would create a second one. Every live segment it
   * holds, the history's included, answers to that id.
   *
   * The open itinerary is given `saved` where it is the segment's itinerary and does not hold
   * it yet, in the place the draw was shown at, so every reader of the chain finds the segment
   * before a refetch brings it. A no-op when no segment session is active.
   *
   * @param saved The created segment as the API answered it or, for an append onto a staged
   *   draft, as the draft holds it.
   */
  adoptCreatedSegment: (saved: ItinerarySegment) => void;
  /**
   * beginSegmentEdit opens a segment edit session from `begin`, with an empty history and no via
   * prompt, and bumps the dirty tick. It clears the itinerary selection, so the emphasis paint does
   * not dim the rest of the chain, and projects a synthetic live segment for a segment drawn from
   * scratch. A begin on the segment, mode and seed already open is a no-op that keeps the live
   * segment; a changed seed replaces the session.
   */
  beginSegmentEdit: (begin: SegmentEditBegin) => void;
  /**
   * bumpEditDirtyTick increments editDirtyTick by one. Every action of this slice that changes the
   * elevation model's inputs bumps the tick inside its own set() call; this public action is the
   * seam for a write that reaches those inputs some other way, so the chart re-syncs without a
   * change to the slice's actions.
   */
  bumpEditDirtyTick: () => void;
  /**
   * cancelSegmentEdit closes the active segment edit session and its via prompt, and bumps the
   * dirty tick. It writes nothing onto the itinerary: the tool path restores the map.
   */
  cancelSegmentEdit: () => void;
  /**
   * commitSegmentEdit closes the active segment edit session and its via prompt once the tool path
   * has persisted it, and bumps the dirty tick.
   */
  commitSegmentEdit: () => void;
  /**
   * markSegmentDraftSaved records `draft` as what the open segment session holds saved: a save
   * that left the session open sent it. A null draft is the seed. The history is left as it is,
   * so an undo after the save is a change again. A no-op when no segment session is active.
   */
  markSegmentDraftSaved: (draft: Geometry | null) => void;
  /**
   * pushSegmentDraft records one undo step and writes the new draft: the settled draft that
   * closes a gesture, or a discrete edit. The step is the snapshot the gesture started from when
   * live frames opened one (`gestureStart`), and the current snapshot otherwise; `future` is
   * cleared, `past` keeps the most recent steps up to the edit history's limit, and the dirty
   * tick bumps. A no-op when no segment session is active.
   */
  pushSegmentDraft: (geometry: Geometry) => void;
  /**
   * redoSegmentDraft moves the head of `future` back onto the current draft and its liveSegment,
   * pushing the current pair onto `past`, and bumps the dirty tick. A no-op when no segment session
   * is active or nothing is ahead.
   */
  redoSegmentDraft: () => void;
  /**
   * removeSegment drops a segment from the active itinerary, AND closes any edit session whose
   * segment was just removed in the same set(): the live slot would otherwise hold a projection of
   * a deleted entry, and the panel's inner segments memo would append that projection as a tail
   * ghost. It lives on the segment-edit slice because the session teardown is the reason the action
   * is more than a plain itinerary patch.
   */
  removeSegment: (segmentId: string) => void;
  /**
   * recolorSegmentEditLive recolors the active segment edit in place: it patches the
   * session's draftColor AND the resolved liveSegment's color, so the elevation panel
   * (which plots liveSegment) tracks a mid-edit recolor and a re-route keeps the new
   * hue. A no-op when no segment session is active.
   */
  recolorSegmentEditLive: (color: string) => void;
  /**
   * setSegmentEditDraft writes the draft as it is, recording no history step and bumping no tick. A
   * no-op when no segment session is active.
   */
  setSegmentEditDraft: (geometry: Geometry | null) => void;
  /**
   * setSegmentEditLiveDraft writes one live frame of a gesture as the draft. The first frame of a
   * gesture keeps the snapshot it started from in `gestureStart`, for the settled draft to record;
   * no frame touches `past` or `future` or bumps the dirty tick, so a drag of any length costs
   * one undo step and no profile rebuild of its own. A no-op when no segment session is active.
   */
  setSegmentEditLiveDraft: (geometry: Geometry) => void;
  /**
   * setSegmentEditLiveSegment writes the live segment the elevation panel plots, or null to show
   * the segment as saved, and bumps the dirty tick. `SegmentDraftEngine` writes it as routes
   * resolve. `routedFor`, when stated, is the handles the segment was routed for: every undo or
   * redo step holding those handles is paired with it, so a route that lands after a later
   * gesture still reaches the step it answers. A no-op when no segment session is active.
   */
  setSegmentEditLiveSegment: (
    segment: ItinerarySegment | null,
    routedFor?: readonly (readonly number[])[] | undefined,
  ) => void;
  /**
   * setSegmentViaPrompt opens (a value) or dismisses (null) the ask-the-user prompt for a clicked
   * handle. Opening is refused when no segment session is armed (a prompt targets a draft that must
   * exist), so a stale emit after a commit lands nowhere; dismissing always applies.
   */
  setSegmentViaPrompt: (prompt: SegmentViaPrompt | null) => void;
  /**
   * undoSegmentDraft restores the top of `past`, the draft and its liveSegment together, moves the
   * current pair onto `future`, and bumps the dirty tick. A no-op when no segment session is active
   * or nothing is behind.
   */
  undoSegmentDraft: () => void;
}

/**
 * seedViasEqual reports whether two seed-via lists are value-equal coordinate by
 * coordinate. beginSegmentEdit compares an incoming re-arm's seed against the
 * armed session's with it: the co-pilot re-proposing NEW vias on the open edit
 * re-seeds (the new proposal supersedes the in-flight draft), while a same-seed
 * re-arm (clicking the already-armed draft row) stays an idempotent no-op that
 * keeps the live elevation profile.
 */
const seedViasEqual = (a: readonly [number, number][], b: readonly [number, number][]): boolean => {
  if (a.length !== b.length) {
    return false;
  }

  return a.every((via, index) => {
    const other = b[index];

    return other !== undefined && via[0] === other[0] && via[1] === other[1];
  });
};

/**
 * pinnedPointsEqual compares two optional pinned boundary coordinates by value
 * (null-safe). A pin is stable for a given segment, so it rarely differs across a
 * re-arm, but both ends are compared alongside the vias so the seed check is
 * complete.
 */
const pinnedPointsEqual = (
  a: readonly [number, number] | null,
  b: readonly [number, number] | null,
): boolean =>
  a === null || b === null ? a === null && b === null : a[0] === b[0] && a[1] === b[1];

/**
 * segmentEditInitialState seeds no active segment edit session and a zero dirty
 * tick.
 */
export const segmentEditInitialState: SegmentEditSliceState = {
  editDirtyTick: 0,
  segmentEditSession: null,
  segmentViaPrompt: null,
};

/**
 * createSegmentEditSlice builds the segment authoring session lifecycle plus the draft history,
 * live-segment, and dirty-tick setters. Every action that changes the elevation model's inputs
 * bumps editDirtyTick atomically so the elevation model recomputes; beginSegmentEdit clears the
 * itinerary selection and projects a synthetic live segment for a from-scratch edit. Every draft
 * action no-ops when no segment session is active.
 *
 * It is one literal on purpose: every action is a transition over the one `set` this closure holds,
 * so a split by concern would pass `set` between modules and move no decision out.
 */
export const createSegmentEditSlice: StateCreator<
  SegmentEditSliceState &
    SegmentEditSliceActions &
    Pick<ItinerarySliceState, "activeItinerary" | "selection">,
  [],
  [],
  SegmentEditSliceActions
> = (set) => ({
  acknowledgeRouteHazards: (keys) =>
    set((state) => {
      const session = state.segmentEditSession;
      if (!session) {
        return {};
      }

      const held = new Set(session.acknowledgedRouteHazards);
      const added = [...new Set(keys)].filter((key) => !held.has(key));
      if (added.length === 0) {
        return {};
      }

      return {
        segmentEditSession: {
          ...session,
          acknowledgedRouteHazards: [...session.acknowledgedRouteHazards, ...added],
        },
      };
    }),

  adoptCreatedSegment: (saved) =>
    set((state) => {
      const session = state.segmentEditSession;
      if (!session) {
        return {};
      }

      // A live segment the session holds was projected under the id the client minted, and a
      // reader of the chain swaps it in by id.
      const rekeyed = (segment: ItinerarySegment | null): ItinerarySegment | null =>
        segment ? { ...segment, id: saved.id } : null;
      const rekeyedStep = (step: SegmentDraftSnapshot): SegmentDraftSnapshot => ({
        draft: step.draft,
        liveSegment: rekeyed(step.liveSegment),
      });

      const itinerary = state.activeItinerary;
      const missing =
        itinerary !== null &&
        itinerary.id === saved.itinerary_id &&
        !itinerary.segments.some((segment) => segment.id === saved.id);

      return {
        activeItinerary: missing
          ? {
              ...itinerary,
              segments: substituteLiveSegment(
                itinerary.segments,
                saved,
                session.insertAnchor === null ? undefined : session.insertAnchor.afterSegmentId,
              ),
            }
          : itinerary,
        editDirtyTick: state.editDirtyTick + 1,
        segmentEditSession: {
          ...session,
          draftName: null,
          future: session.future.map(rekeyedStep),
          gestureStart: session.gestureStart && rekeyedStep(session.gestureStart),
          insertAnchor: null,
          liveSegment: rekeyed(session.liveSegment),
          past: session.past.map(rekeyedStep),
          segmentId: saved.id,
        },
      };
    }),

  beginSegmentEdit: (begin) =>
    set((state) => {
      // Re-arming the exact same segment + mode WITH an unchanged seed is idempotent
      // (guardEditBegin permits it as a no-op): rebuilding the session here would reset liveSegment
      // to the synthetic stub and blank the live elevation profile mid-edit (e.g. clicking the
      // already-armed draft row re-dispatches editBegin with the segment's own seed), so absorb the
      // same-seed re-arm as a true no-op: the map engine hook keys on the unchanged session and
      // stays armed with its resolved live segment. A CHANGED seed (the co-pilot re-proposing new
      // vias on the open edit) falls through so the new proposal supersedes the in-flight draft:
      // fresh draft, reset undo/redo stacks, re-seeded handles. The seed is value-compared so a
      // re-dispatch carrying an equal-but-fresh via array still no-ops.
      const active = state.segmentEditSession;
      if (
        active?.segmentId === begin.segmentId &&
        active?.mode === begin.mode &&
        seedViasEqual(active.seedVias, begin.seedVias ?? []) &&
        pinnedPointsEqual(active.pinnedStart, begin.pinnedStart ?? null) &&
        pinnedPointsEqual(active.pinnedEnd, begin.pinnedEnd ?? null)
      ) {
        return {};
      }

      // A from-scratch edit (the segment id is not in the persisted chain yet) projects a synthetic
      // live segment up front so the sidenav row and the elevation panel surface the in-flight
      // segment immediately; the itinerary preview, when it resolves, replaces this stub with the
      // projected one.
      const persisted = state.activeItinerary?.segments?.find(
        (segment) => segment.id === begin.segmentId,
      );
      const liveSegment: ItinerarySegment | null = persisted
        ? null
        : synthesizeDraftSegment({
            draftColor: begin.draftColor ?? null,
            draftName: begin.draftName ?? null,
            itineraryId: state.activeItinerary?.id ?? "",
            mode: begin.mode,
            segmentId: begin.segmentId,
          });

      // Clear any prior selection: the user's focus is on the segment being
      // edited, not on whichever entity was selected before. A lingering
      // selection drives the segment-focused emphasis paint, which dims every
      // other segment of the itinerary while the edit is in flight. Dropping
      // the selection lets the emphasis fall back to the itinerary-wide mode
      // so the existing chain stays at full opacity.
      return {
        editDirtyTick: state.editDirtyTick + 1,
        segmentEditSession: {
          // A fresh session has accepted nothing. Opening a segment that ALREADY crosses a
          // restricted way does not prompt either, but that is the seed pre-acceptance in
          // buildRouteFn rather than a value here: the hazards of the opening shape are not
          // known until it has been routed once.
          acknowledgedRouteHazards: [],
          activitySlug: begin.activitySlug ?? null,
          draft: null,
          draftColor: begin.draftColor ?? null,
          draftName: begin.draftName ?? null,
          future: [],
          gestureStart: null,
          insertAnchor: begin.insertAnchor ?? null,
          liveSegment,
          mode: begin.mode,
          past: [],
          pinnedEnd: begin.pinnedEnd ?? null,
          pinnedStart: begin.pinnedStart ?? null,
          // A copy of its own, never the seed's array, which is the session's mark.
          savedVias: [...(begin.savedVias ?? begin.seedVias ?? [])],
          // A new array at every begin, carried by reference from here on: it is also what
          // segmentEditSessionMark tells this session by.
          seedVias: [...(begin.seedVias ?? [])],
          segmentId: begin.segmentId,
        },
        // A fresh session supersedes any prompt the previous one left open: its index pointed into
        // a draft that is gone.
        segmentViaPrompt: null,
        selection: null,
      };
    }),

  bumpEditDirtyTick: () => set((state) => ({ editDirtyTick: state.editDirtyTick + 1 })),

  // Closing a session drops any open handle prompt with it: the prompt names an
  // index into a draft that no longer exists.
  cancelSegmentEdit: () =>
    set((state) => ({
      editDirtyTick: state.editDirtyTick + 1,
      segmentEditSession: null,
      segmentViaPrompt: null,
    })),

  commitSegmentEdit: () =>
    set((state) => ({
      editDirtyTick: state.editDirtyTick + 1,
      segmentEditSession: null,
      segmentViaPrompt: null,
    })),

  markSegmentDraftSaved: (draft) =>
    set((state) => {
      const session = state.segmentEditSession;
      if (!session) {
        return {};
      }

      const saved = segmentDraftHandles(draft, session.seedVias).map(
        ([lng = 0, lat = 0]): [number, number] => [lng, lat],
      );

      return { segmentEditSession: { ...session, savedVias: saved } };
    }),

  pushSegmentDraft: (geometry) =>
    set((state) => {
      if (!state.segmentEditSession) {
        return {};
      }

      const { draft, gestureStart, liveSegment, past } = state.segmentEditSession;

      return {
        editDirtyTick: state.editDirtyTick + 1,
        segmentEditSession: {
          ...state.segmentEditSession,
          draft: geometry,
          future: [],
          gestureStart: null,
          // Snapshot the prior draft WITH the liveSegment it routed to, so an undo restores
          // the elevation alongside the geometry. A gesture's live frames already moved the
          // draft, so its step is the snapshot it started from. The new draft keeps the
          // current liveSegment until its own itinerary resolves and overwrites it.
          past: appendHistoryStep(past, gestureStart ?? { draft, liveSegment }),
        },
      };
    }),

  recolorSegmentEditLive: (color) =>
    set((state) => {
      const session = state.segmentEditSession;
      if (!session) {
        return {};
      }

      // Recolor patches the live segment AND every history snapshot's liveSegment, so a
      // mid-edit recolor stays applied across undo/redo (the snapshots would otherwise
      // restore the pre-recolor hue).
      const recolor = (segment: ItinerarySegment | null): ItinerarySegment | null =>
        segment ? { ...segment, color } : null;

      return {
        editDirtyTick: state.editDirtyTick + 1,
        segmentEditSession: {
          ...session,
          draftColor: color,
          future: session.future.map((snapshot) => ({
            ...snapshot,
            liveSegment: recolor(snapshot.liveSegment),
          })),
          // The step an open gesture will record is a snapshot like the rest.
          gestureStart: session.gestureStart && {
            ...session.gestureStart,
            liveSegment: recolor(session.gestureStart.liveSegment),
          },
          liveSegment: recolor(session.liveSegment),
          past: session.past.map((snapshot) => ({
            ...snapshot,
            liveSegment: recolor(snapshot.liveSegment),
          })),
        },
      };
    }),

  redoSegmentDraft: () =>
    set((state) => {
      const session = state.segmentEditSession;
      if (!session) {
        return {};
      }

      if (session.future.length === 0) {
        return {};
      }

      const { draft, future, liveSegment, past } = session;
      const [next, ...remaining] = future;
      if (next === undefined) {
        return {};
      }

      return {
        editDirtyTick: state.editDirtyTick + 1,
        segmentEditSession: {
          ...session,
          draft: next.draft,
          future: remaining,
          gestureStart: null,
          liveSegment: next.liveSegment,
          past: appendHistoryStep(past, { draft, liveSegment }),
        },
      };
    }),

  removeSegment: (segmentId) =>
    set((state) => {
      // The store closes any edit session whose segment was just removed in the same set(): the
      // live slot would otherwise hold a projection of a deleted entry, and the panel's inner
      // segments memo would append that projection as a tail ghost. Co-locating the invariant next
      // to the action means every caller inherits it without having to remember an ordering.
      const activeItinerary = mapSegments(state.activeItinerary, (segments) =>
        segments.filter((segment) => segment.id !== segmentId),
      );
      if (state.segmentEditSession?.segmentId !== segmentId) {
        return { activeItinerary };
      }

      // The session's handle prompt goes with it, as on a cancel and a commit: it names an index
      // into a draft that is gone.
      return {
        activeItinerary,
        editDirtyTick: state.editDirtyTick + 1,
        segmentEditSession: null,
        segmentViaPrompt: null,
      };
    }),

  setSegmentEditDraft: (geometry) =>
    set((state) =>
      state.segmentEditSession
        ? { segmentEditSession: { ...state.segmentEditSession, draft: geometry } }
        : {},
    ),

  setSegmentEditLiveDraft: (geometry) =>
    set((state) => {
      const session = state.segmentEditSession;
      if (!session) {
        return {};
      }

      // No history and no dirty tick: the frame only moves the draft. The first frame of a
      // gesture keeps the snapshot it started from, so the settled draft records the gesture
      // as one step.
      return {
        segmentEditSession: {
          ...session,
          draft: geometry,
          gestureStart: session.gestureStart ?? {
            draft: session.draft,
            liveSegment: session.liveSegment,
          },
        },
      };
    }),

  setSegmentEditLiveSegment: (segment, routedFor) =>
    set((state) => {
      const session = state.segmentEditSession;
      if (!session) {
        return {};
      }

      if (routedFor === undefined || segment === null) {
        return {
          editDirtyTick: state.editDirtyTick + 1,
          segmentEditSession: { ...session, liveSegment: segment },
        };
      }

      // A route answers the handles it was computed for, which a later gesture may have left
      // behind by the time it lands: the step that recorded those handles took the route before
      // it, so it is paired with this one now, and an undo back to it restores the profile those
      // handles route to.
      const pair = (step: SegmentDraftSnapshot): SegmentDraftSnapshot =>
        sameHandles(segmentDraftHandles(step.draft, session.seedVias), routedFor)
          ? { ...step, liveSegment: segment }
          : step;

      return {
        editDirtyTick: state.editDirtyTick + 1,
        segmentEditSession: {
          ...session,
          future: session.future.map(pair),
          gestureStart: session.gestureStart && pair(session.gestureStart),
          liveSegment: segment,
          past: session.past.map(pair),
        },
      };
    }),

  setSegmentViaPrompt: (segmentViaPrompt) =>
    set((state) =>
      // A prompt names an index into the armed draft, so it opens only while a
      // session is armed; a dismiss (null) always applies, so a torn-down session
      // can still clear a slot the teardown order left behind.
      segmentViaPrompt !== null && !state.segmentEditSession ? {} : { segmentViaPrompt },
    ),

  undoSegmentDraft: () =>
    set((state) => {
      const session = state.segmentEditSession;
      if (!session) {
        return {};
      }

      if (session.past.length === 0) {
        return {};
      }

      const { draft, future, liveSegment, past } = session;
      const previous = past[past.length - 1];
      if (previous === undefined) {
        return {};
      }

      return {
        editDirtyTick: state.editDirtyTick + 1,
        segmentEditSession: {
          ...session,
          // Restore the draft AND its routed liveSegment together so the elevation profile
          // reflects the restored geometry at once; the current pair moves to `future`.
          draft: previous.draft,
          future: [{ draft, liveSegment }, ...future],
          // A gesture still open started from a snapshot this undo just moved past.
          gestureStart: null,
          liveSegment: previous.liveSegment,
          past: past.slice(0, -1),
        },
      };
    }),
});
