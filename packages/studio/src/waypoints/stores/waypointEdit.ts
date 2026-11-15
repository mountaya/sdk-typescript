import * as z from "zod";
import type { StateCreator } from "zustand/vanilla";

import {
  type ItineraryWaypoint,
  WAYPOINT_EDIT_MODES,
  type WaypointEditMode,
} from "@mountaya/elements/data";

import { appendHistoryStep } from "../../edit/rules/history.js";
import {
  type ItinerarySliceState,
  mapWaypoints,
  renumber,
} from "../../itinerary/stores/itinerary.js";
import type { LayersSliceState } from "../../layers/stores/layers.js";
import type { WaypointIcon } from "../../rules/types.js";
import { waypointIconSchema } from "../rules/icons.js";

/**
 * waypointEditModeSchema names the two engines a waypoint authoring session arms: `point` drops a
 * fresh waypoint at the next map click, `poi-pick` captures the POI feature under the next click
 * (icon, color and name default from the POI's category contract). It is built from
 * `WAYPOINT_EDIT_MODES` of `@mountaya/elements/data` and validates the mode an agent or the UI
 * hands the waypoint editBegin tool.
 */
export const waypointEditModeSchema = z.enum(WAYPOINT_EDIT_MODES);

/**
 * waypointEditIntentSchema names what a waypoint authoring session is for: a
 * brand-new waypoint (`create`) or an in-place revision of an existing one
 * (`update`). A cancel of either closes the session and writes nothing: the draft of an
 * `update` never reaches the open itinerary, so the saved waypoint is still what it holds.
 */
export const waypointEditIntentSchema = z.enum(["create", "update"]);

/**
 * WaypointEditIntent names a waypoint authoring intent, derived from
 * waypointEditIntentSchema.
 */
export type WaypointEditIntent = z.infer<typeof waypointEditIntentSchema>;

/**
 * waypointPoiSeedSchema is the POI capture context attached to a waypoint draft
 * when its position came from a POI-pick: the OpenMapTiles category that
 * resolved the click, the picked feature's display name from the tile (null
 * when the tile carries none), and the source feature id (null when the tile
 * carries none, e.g. an auto-emitted feature with no stable id). It rides
 * through the commit so the persisted waypoint records its provenance. A
 * `point`-mode draft carries null.
 *
 * `category` is a plain string rather than the `PoiCategory` enum, deliberately. This schema
 * parses at the BUS boundary, where the value may arrive from an agent or from a tile whose
 * category set has moved ahead of ours; narrowing it here would reject the whole draft over a
 * provenance field nobody reads for logic. A producer that resolves a real tile feature holds
 * the strict type on its own side and the narrowing is theirs to keep.
 */
export const waypointPoiSeedSchema = z.object({
  category: z.string(),
  name: z.string().nullable(),
  sourceFeatureId: z.string().nullable(),
});

/**
 * WaypointPoiSeed is the POI capture context attached to a waypoint draft,
 * derived from waypointPoiSeedSchema.
 */
export type WaypointPoiSeed = z.infer<typeof waypointPoiSeedSchema>;

/**
 * waypointDraftSchema is the current authored shape of a waypoint during an
 * edit session: its dropped coordinate (null until the first placement
 * lands), the rendered icon glyph, the marker hex color, the human-edited
 * name, and the optional POI capture seed. Zod-first so the WaypointDraft type
 * used everywhere downstream and the validator a host parses a stored draft with
 * are one declaration. The studio parses no whole draft with it: the bus
 * validates the input of every verb that writes one (begin, propose, set
 * position, set icon, set color, set name), so each draft a session holds
 * satisfies this schema.
 */
export const waypointDraftSchema = z.object({
  color: z.string(),
  icon: waypointIconSchema,
  lngLat: z.tuple([z.number(), z.number()]).nullable(),
  name: z.string(),
  poiSeed: waypointPoiSeedSchema.nullable(),
});

/**
 * WaypointDraft is the in-flight shape of a waypoint authored in a session,
 * derived from waypointDraftSchema.
 */
export type WaypointDraft = z.infer<typeof waypointDraftSchema>;

/**
 * DraftWaypointParams seed the synthetic ItineraryWaypoint a from-scratch
 * waypoint authoring session surfaces in the sidenav row before the first
 * placement lands: id + itinerary scope (so swap-by-id holds) and the draft
 * attributes the row reads (icon, color, name, optional lngLat).
 */
export interface DraftWaypointParams {
  draft: {
    color: string;
    icon: WaypointIcon;
    lngLat: [number, number] | null;
    name: string | null;
  };
  itineraryId: string;
  waypointId: string;
}

/**
 * synthesizeDraftWaypoint builds the placeholder ItineraryWaypoint a from-scratch waypoint
 * authoring session surfaces while no commit has landed yet. The id matches the session's
 * waypointId so the sidenav row keys onto it; icon, color, and name read straight off the draft so
 * the row paints with the user's in-flight choices from the first render. The geojson mirrors the
 * persisted Point when the draft has a coordinate (so a later read can recover the position), or
 * stays null when nothing has been placed: the row never reads geometry, and the geojson field is
 * just there to satisfy the persisted shape. Every other required field is the neutral seed the
 * schema's non-null requirements need (revision 0, position 0, the epoch created_at, an empty user
 * reference) until the commit's refetch overwrites the row with the API's authoritative shape.
 */
export const synthesizeDraftWaypoint = (params: DraftWaypointParams): ItineraryWaypoint => ({
  color: params.draft.color,
  // The enrichment fields take their absent states. A draft states nothing about the place it
  // marks; the commit's refetch replaces this row with the API's, which is where any real
  // enrichment arrives from.
  amenities: [],
  contact: null,
  media: null,
  properties: null,
  timing: null,
  created_at: new Date(0),
  created_by: { id: "" },
  description: null,
  geojson: params.draft.lngLat
    ? { coordinates: [params.draft.lngLat[0], params.draft.lngLat[1]], type: "Point" }
    : null,
  icon: params.draft.icon,
  id: params.waypointId,
  itinerary_id: params.itineraryId,
  mode: "point",
  name: params.draft.name,
  position: 0,
  revision: 0,
});

/**
 * WaypointEditBegin opens a waypoint authoring session: the waypoint id the session is keyed on (a
 * freshly-generated client id on `create`, the existing waypoint id on `update`), the intent
 * (create vs. update), the engine the map seam should arm (a TerraDraw point drop, or a POI-pick),
 * and the initial draft attributes the session opens with: `initialIcon` and `initialColor` default
 * the marker glyph + hue (the activity tint on create, the saved values on update), `initialName`
 * seeds the name field, and `initialLngLat` is the position the draft starts at (null on create
 * until the first placement; the saved coordinate on update). The tool layer resolves each of them
 * before opening the session; they are not derived inside the store.
 *
 * It holds no copy of the waypoint as saved: the open itinerary holds the saved waypoint for as
 * long as the edit is open, and a cancel writes nothing back.
 */
export interface WaypointEditBegin {
  initialColor: string;
  initialIcon: WaypointIcon;
  initialLngLat: [number, number] | null;
  initialName: string;
  intent: WaypointEditIntent;
  mode: WaypointEditMode;
  /**
   * The draft leaving would not lose: what the waypoint holds saved, or null when nothing the
   * session shows is saved. Left out, the draft the session opens with is, which is right for an
   * edit of a saved waypoint and for a create, whose opening draft is its starting point.
   */
  saved?: WaypointDraft | null | undefined;
  waypointId: string;
}

/**
 * WaypointEditSession is the active waypoint authoring edit: the waypoint id the session is keyed
 * on, the intent (`create` for a fresh waypoint, `update` for a revision), the engine mode (`point`
 * for a TerraDraw point drop, `poi-pick` for a click-to-capture POI), the in-flight `draft` the map
 * adapter renders + the side panel reads, and the undo/redo history as past/future stacks of prior
 * draft snapshots. The history shape mirrors the segment session: every draft-mutating action
 * (interactive engine emission AND side-panel attribute change) moves the prior draft onto `past`
 * and clears `future`. `enrichmentSnapshot` + `poiGroupSnapshot` capture `activeEnrichments` and
 * `activePoiGroups` at begin so a commit or cancel restores the user's pre-session view verbatim
 * (the `poi-pick` engine auto-enables every POI group so the user can see the features to click;
 * the two snapshots together are the seam that undoes that on close).
 */
export interface WaypointEditSession {
  draft: WaypointDraft;
  /**
   * enrichmentSnapshot holds the `activeEnrichments` slugs at begin so commit
   * + cancel restore exactly the user's pre-session set. The `poi-pick` engine
   * auto-enables the POIs overlay so the user can see the features the click
   * captures; this snapshot is what closes the loop on session end without
   * relying on the engine to remember whether it enabled the slug.
   */
  enrichmentSnapshot: string[];
  future: WaypointDraft[];
  intent: WaypointEditIntent;
  mode: WaypointEditMode;
  past: WaypointDraft[];
  /**
   * poiGroupSnapshot holds the `activePoiGroups` ids at begin so commit +
   * cancel restore the user's pre-session POI visibility verbatim. The
   * `poi-pick` engine enables every group so the full POI set is clickable;
   * this snapshot is the partner to enrichmentSnapshot that returns the
   * grouped per-layer view (e.g. only water + parking visible) on session end.
   */
  poiGroupSnapshot: string[];
  /**
   * savedDraft is the draft leaving the session would not lose: the waypoint as it is saved,
   * which a save that leaves the session open moves to what it sent, or null when nothing the
   * session shows is saved. A session whose draft is this one holds no change
   * (`isWaypointDraftDirty`).
   */
  savedDraft: WaypointDraft | null;
  waypointId: string;
}

/**
 * waypointEditSessionMark answers what tells a waypoint session from every other one, a later
 * session on the same waypoint included.
 *
 * `beginWaypointEdit` builds the session's `enrichmentSnapshot` array, and every action that
 * changes the draft carries that array over by reference. It is one object for as long as the
 * session is open and another for a session begun since, so it is compared by identity and never
 * read for its content here.
 *
 * A commit keeps the mark while its write is out: the waypoint id cannot say whether the session
 * open when the write lands is the one the write was sent for.
 */
export const waypointEditSessionMark = (session: WaypointEditSession): object =>
  session.enrichmentSnapshot;

/**
 * WaypointEditSliceState is the active waypoint authoring session.
 */
export interface WaypointEditSliceState {
  /**
   * waypointEditSession is the active waypoint authoring session (null while nothing is being
   * authored). Mutually exclusive with segmentEditSession by tool-layer policy. Kept a distinct
   * type from segmentEditSession on purpose: see the note there for why the two sessions model
   * different concerns rather than one generic shape.
   */
  waypointEditSession: WaypointEditSession | null;
}

/**
 * WaypointEditSliceActions are the waypoint authoring session lifecycle plus the draft history and
 * attribute setters, reached only through the tool bus. removeWaypoint lives here because removing
 * a waypoint also tears down the authoring session targeting it: it belongs with the session it
 * tears down.
 */
export interface WaypointEditSliceActions {
  /**
   * adoptCreatedWaypoint turns the open `create` session into an `update` of `saved`, the
   * waypoint its save created, and leaves its draft, its history, the view it captured at begin
   * and its mark as they are.
   *
   * It is for a session that stays open after its create has landed, since its draft changed
   * while that write was out. The session is keyed on the id the API gave the waypoint and its
   * intent is `update`, so its next save updates the waypoint where it would create a second
   * one.
   *
   * The open itinerary is given `saved` where it is the waypoint's itinerary and does not hold
   * it yet, after the waypoints it holds, so every reader finds the waypoint before a refetch
   * brings it. A no-op when no waypoint session is active.
   *
   * @param saved The created waypoint as the API answered it.
   */
  adoptCreatedWaypoint: (saved: ItineraryWaypoint) => void;
  /**
   * beginWaypointEdit opens a waypoint authoring session. The tool layer resolves the initial
   * defaults (activity-tinted color, map-pin glyph on `create`; the saved values on `update`), then
   * dispatches; the store seeds the draft from those inputs. A second open replaces the previous
   * session: mutual exclusion across families is enforced one level up at the tool layer, so the
   * store action itself is trustful.
   */
  beginWaypointEdit: (begin: WaypointEditBegin) => void;
  /**
   * cancelWaypointEdit closes the active waypoint authoring session and writes nothing onto the
   * open itinerary, whatever the session's intent.
   *
   * A draft never reaches the itinerary: every change of an edit is held by the session until
   * its commit persists it. So the itinerary holds the saved waypoint while an `update` is open,
   * with whatever a collaborator's change or a refetch brought meanwhile, and a cancel that put
   * the shape captured at begin back would overwrite the newer of the two. A no-op when no
   * waypoint session is active, so a defensive call from a navigation guard is safe.
   */
  cancelWaypointEdit: () => void;
  /**
   * commitWaypointEdit closes the active waypoint authoring session. The tool
   * layer takes care of the persistence (POST/PATCH) before this action runs;
   * the store action's only job is to clear the session so the engine can tear
   * down. A no-op when no waypoint session is active.
   */
  commitWaypointEdit: () => void;
  /**
   * markWaypointDraftSaved records `draft` as what the open waypoint session holds saved: a save
   * that left the session open sent it. The history is left as it is, so an undo after the save is
   * a change again. A no-op when no waypoint session is active.
   */
  markWaypointDraftSaved: (draft: WaypointDraft) => void;
  /**
   * pushWaypointDraft records the previous draft on `past`, clears `future`,
   * and writes the new draft whole. It is how a change to several attributes at
   * once records one history entry: a POI pick sets the position, the seed, the
   * icon, the color and the name together, and one undo takes them back together.
   * Each dedicated setter records an entry of its own for the one attribute it
   * writes. A no-op when no waypoint session is active.
   */
  pushWaypointDraft: (draft: WaypointDraft) => void;
  /**
   * redoWaypointDraft moves the head of `future` back onto the current draft,
   * pushing the prior draft onto `past`. A no-op when no waypoint session is
   * active or nothing is ahead.
   */
  redoWaypointDraft: () => void;
  /**
   * removeWaypoint drops a waypoint from the active itinerary and renumbers the remaining ones, AND
   * clears any waypoint authoring session whose target was just removed: the session would
   * otherwise outlive the waypoint it was authoring against, and the engine would arm a draw/pick
   * seam against a now-deleted entity. It lives on the waypoint-edit slice because the session
   * teardown is the reason the action is more than a plain itinerary patch.
   */
  removeWaypoint: (waypointId: string) => void;
  /**
   * setWaypointDraftColor sets the color attribute on the active waypoint draft. Records a history
   * entry: interactive emissions and side-panel edits share the same path so undo/redo work
   * uniformly across both. A no-op when no waypoint session is active.
   */
  setWaypointDraftColor: (color: string) => void;
  /**
   * setWaypointDraftIcon sets the icon attribute on the active waypoint draft.
   * Records a history entry like every other draft-mutating action.
   */
  setWaypointDraftIcon: (icon: WaypointIcon) => void;
  /**
   * setWaypointDraftName sets the name attribute on the active waypoint draft.
   * Records a history entry like every other draft-mutating action.
   */
  setWaypointDraftName: (name: string) => void;
  /**
   * setWaypointDraftPosition sets the dropped coordinate on the active
   * waypoint draft, with the POI capture context it came with, or null for a
   * plain point. A pick that also re-seeds the icon, the color and the name
   * from the POI's category writes the whole draft through pushWaypointDraft,
   * so the pick is one history entry. Records a history entry.
   */
  setWaypointDraftPosition: (lngLat: [number, number], poiSeed: WaypointPoiSeed | null) => void;
  /**
   * undoWaypointDraft moves the current waypoint draft to `future` and
   * restores the top of `past`. A no-op when no waypoint session is active or
   * nothing is behind.
   */
  undoWaypointDraft: () => void;
}

/**
 * waypointEditInitialState seeds no active waypoint authoring session.
 */
export const waypointEditInitialState: WaypointEditSliceState = {
  waypointEditSession: null,
};

/**
 * recordedDraft answers the patch that replaces the active session's draft and records the draft
 * it held as one history entry, which empties `future`. It answers no change when no waypoint
 * session is active.
 *
 * Every draft-mutating action writes through it, so an interactive emission and a side-panel
 * edit leave the same history behind them.
 *
 * @param next The draft to hold, read off the draft the session holds.
 */
const recordedDraft = (
  session: WaypointEditSession | null,
  next: (draft: WaypointDraft) => WaypointDraft,
): Partial<WaypointEditSliceState> => {
  if (!session) {
    return {};
  }

  return {
    waypointEditSession: {
      ...session,
      draft: next(session.draft),
      future: [],
      past: appendHistoryStep(session.past, session.draft),
    },
  };
};

/**
 * createWaypointEditSlice builds the waypoint authoring session lifecycle plus
 * the draft history and attribute setters. beginWaypointEdit clears the
 * itinerary selection and snapshots the pre-session enrichment + POI-group
 * visibility so a commit or cancel restores them; every draft action no-ops when
 * no waypoint session is active.
 *
 * The creator is one object of actions, each a short function of its own with no state shared
 * between them but the store's: its length is the count of actions, and no branch runs through
 * it.
 */
export const createWaypointEditSlice: StateCreator<
  WaypointEditSliceState &
    WaypointEditSliceActions &
    Pick<ItinerarySliceState, "activeItinerary" | "selection"> &
    Pick<LayersSliceState, "activeEnrichments" | "activePoiGroups">,
  [],
  [],
  WaypointEditSliceActions
> = (set) => ({
  adoptCreatedWaypoint: (saved) =>
    set((state) => {
      const session = state.waypointEditSession;
      if (!session) {
        return {};
      }

      const itinerary = state.activeItinerary;
      const missing =
        itinerary !== null &&
        itinerary.id === saved.itinerary_id &&
        !itinerary.waypoints.some((waypoint) => waypoint.id === saved.id);

      return {
        activeItinerary: missing
          ? { ...itinerary, waypoints: [...itinerary.waypoints, saved] }
          : itinerary,
        waypointEditSession: { ...session, intent: "update", waypointId: saved.id },
      };
    }),

  beginWaypointEdit: (begin) =>
    set((state) => {
      const draft: WaypointDraft = {
        color: begin.initialColor,
        icon: begin.initialIcon,
        lngLat: begin.initialLngLat,
        name: begin.initialName,
        poiSeed: null,
      };

      return {
        // The waypoint session has no live-segment side channel (there is no elevation panel to
        // surface a projection of a single point), so the dirty tick stays on the segment cycle.
        // The waypoint flow is driven by the engine and the side panel directly.
        selection: null,
        waypointEditSession: {
          draft,
          // A new array at every begin, carried by reference from here on: it is also what
          // waypointEditSessionMark tells this session by.
          enrichmentSnapshot: [...state.activeEnrichments],
          future: [],
          intent: begin.intent,
          mode: begin.mode,
          past: [],
          // Capture the pre-session POI visibility alongside the enrichment set
          // (both BEFORE any session mutation) so a commit or cancel restores
          // the grouped per-layer view, not just the whole-source overlay.
          poiGroupSnapshot: [...state.activePoiGroups],
          savedDraft: begin.saved === undefined ? draft : begin.saved,
          waypointId: begin.waypointId,
        },
      };
    }),

  markWaypointDraftSaved: (draft) =>
    set((state) =>
      state.waypointEditSession === null
        ? {}
        : { waypointEditSession: { ...state.waypointEditSession, savedDraft: draft } },
    ),

  // Nothing is put back onto the itinerary: a draft never reaches it, so what it holds for the
  // waypoint is the saved shape, as new as the last read.
  cancelWaypointEdit: () => set({ waypointEditSession: null }),

  commitWaypointEdit: () => set({ waypointEditSession: null }),

  pushWaypointDraft: (draft) =>
    set((state) => recordedDraft(state.waypointEditSession, () => draft)),

  redoWaypointDraft: () =>
    set((state) => {
      const session = state.waypointEditSession;
      if (!session) {
        return {};
      }

      if (session.future.length === 0) {
        return {};
      }

      const [next, ...remaining] = session.future;
      if (!next) {
        return {};
      }

      return {
        waypointEditSession: {
          ...session,
          draft: next,
          future: remaining,
          past: appendHistoryStep(session.past, session.draft),
        },
      };
    }),

  removeWaypoint: (waypointId) =>
    set((state) => {
      const activeItinerary = mapWaypoints(state.activeItinerary, (waypoints) =>
        renumber(waypoints.filter((waypoint) => waypoint.id !== waypointId)),
      );
      // Clear any waypoint authoring session whose target was just removed: the session would
      // otherwise outlive the waypoint it was authoring against, and the engine would arm a
      // draw/pick seam against a now-deleted entity.
      if (state.waypointEditSession?.waypointId !== waypointId) {
        return { activeItinerary };
      }

      return { activeItinerary, waypointEditSession: null };
    }),

  setWaypointDraftColor: (color) =>
    set((state) => recordedDraft(state.waypointEditSession, (draft) => ({ ...draft, color }))),

  setWaypointDraftIcon: (icon) =>
    set((state) => recordedDraft(state.waypointEditSession, (draft) => ({ ...draft, icon }))),

  setWaypointDraftName: (name) =>
    set((state) => recordedDraft(state.waypointEditSession, (draft) => ({ ...draft, name }))),

  setWaypointDraftPosition: (lngLat, poiSeed) =>
    set((state) =>
      recordedDraft(state.waypointEditSession, (draft) => ({ ...draft, lngLat, poiSeed })),
    ),

  undoWaypointDraft: () =>
    set((state) => {
      const session = state.waypointEditSession;
      if (!session) {
        return {};
      }

      if (session.past.length === 0) {
        return {};
      }

      const previous = session.past[session.past.length - 1];
      if (!previous) {
        return {};
      }

      return {
        waypointEditSession: {
          ...session,
          draft: previous,
          future: [session.draft, ...session.future],
          past: session.past.slice(0, -1),
        },
      };
    }),
});
