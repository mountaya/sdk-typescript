import type { Geometry } from "geojson";
import * as z from "zod";
import type { StateCreator } from "zustand/vanilla";

import type {
  ItinerarySegment,
  ItineraryWaypoint,
  ItineraryWithDetails,
} from "@mountaya/elements/data";

import type { WaypointIcon, WaypointUpdateParams } from "../../rules/types.js";

/**
 * The subset of a waypoint's fields the details patch may set.
 *
 * Derived from the UPDATE PARAMS rather than from the stored record, and the difference is
 * load-bearing: `amenities` is non-nullable on a waypoint you READ (the schema promises `[]`
 * and never null), while a WRITE may send null to clear it. Picking from the response type
 * would make "clear the services" unrepresentable in the one shape whose whole job is to
 * express it.
 *
 * Derived rather than restated, so a field added to the contract is settable here with no
 * second declaration to keep in step, and one removed stops compiling at every call site.
 */
export type WaypointDetailsPatch = Partial<
  Pick<
    WaypointUpdateParams,
    "amenities" | "contact" | "description" | "media" | "properties" | "timing"
  >
>;

/**
 * itinerarySelectionSchema is the focused itinerary entity: a segment (a path)
 * or a waypoint (a point marker), each tagged by `kind` and carrying the
 * entity's id. Zod-first as a discriminated union because the value is shared
 * with the select tools and validated when an agent supplies a selection; a null
 * selection (no entity focused) lives outside the schema as the absence of a
 * value.
 */
export const itinerarySelectionSchema = z.discriminatedUnion("kind", [
  z.object({ id: z.string(), kind: z.literal("segment") }),
  z.object({ id: z.string(), kind: z.literal("waypoint") }),
]);

/**
 * ItinerarySelection is the focused itinerary entity (a segment or a waypoint),
 * derived from itinerarySelectionSchema. The selection slot holds this or null
 * (nothing focused: the whole itinerary shows).
 */
export type ItinerarySelection = z.infer<typeof itinerarySelectionSchema>;

/**
 * Identified is the minimal shape every itinerary list entity shares: a stable
 * id. The segment transforms key off the id alone, never off an index: a segment
 * carries its own zero-based `position`, and the SERVER owns it. Re-shaping the
 * chain (inserting, splitting, merging, removing) renumbers positions chain-wide, so
 * the client reads the chain back in the order the server returns and treats
 * `position` as the authority rather than trusting array order to stay put.
 */
interface Identified {
  id: string;
}

/**
 * Positioned is a waypoint's shape for the reorder helpers: a stable id and a
 * zero-based position within the itinerary. A waypoint is standalone rather than
 * chained, so the CLIENT renumbers its position on a reorder and writes the result
 * back: the mirror of a segment, whose position only ever moves server-side.
 */
interface Positioned extends Identified {
  position: number;
}

/**
 * mapSegments rebuilds the itinerary with transform applied to its segment list.
 * Returns null unchanged.
 */
export const mapSegments = (
  itinerary: ItineraryWithDetails | null,
  transform: (segments: ItinerarySegment[]) => ItinerarySegment[],
): ItineraryWithDetails | null => {
  if (!itinerary) {
    return null;
  }

  return { ...itinerary, segments: transform(itinerary.segments) };
};

/**
 * applyWaypointDetails projects a write-shaped patch onto a read-shaped waypoint.
 *
 * Not a spread, because the two shapes disagree on exactly one field and disagree on purpose:
 * a WRITE may send `amenities: null` to clear the list, while a stored waypoint's `amenities`
 * is never null (the schema promises `[]`). The server applies that same rule, so folding null
 * onto `[]` here is what makes the optimistic row match what the refetch will bring back
 * rather than flickering from an impossible state to a legal one.
 *
 * A key absent from the patch leaves the stored value alone; a key present replaces it whole.
 */
const applyWaypointDetails = (
  waypoint: ItineraryWaypoint,
  details: WaypointDetailsPatch,
): ItineraryWaypoint => {
  const { amenities, ...rest } = details;

  return {
    ...waypoint,
    ...rest,
    ...(amenities === undefined ? {} : { amenities: amenities ?? [] }),
  };
};

/**
 * mapWaypoints rebuilds the itinerary with transform applied to its waypoint
 * list. Returns null unchanged.
 */
export const mapWaypoints = (
  itinerary: ItineraryWithDetails | null,
  transform: (waypoints: ItineraryWaypoint[]) => ItineraryWaypoint[],
): ItineraryWithDetails | null => {
  if (!itinerary) {
    return null;
  }

  return { ...itinerary, waypoints: transform(itinerary.waypoints) };
};

/**
 * patchSegment answers the write that applies `patch` to the segment of the active itinerary
 * `segmentId` names.
 *
 * With no itinerary open, or one that holds no such segment, it answers `state` itself. The
 * store reads its own state handed back as no write, so the slot and its lists keep their
 * identity and no listener runs: a patch that names nothing is the no-op each action documents.
 */
const patchSegment = <TState extends ItinerarySliceState>(
  state: TState,
  segmentId: string,
  patch: (segment: ItinerarySegment) => ItinerarySegment,
): TState | Pick<ItinerarySliceState, "activeItinerary"> => {
  if (!state.activeItinerary?.segments.some((segment) => segment.id === segmentId)) {
    return state;
  }

  return {
    activeItinerary: mapSegments(state.activeItinerary, (segments) =>
      segments.map((segment) => (segment.id === segmentId ? patch(segment) : segment)),
    ),
  };
};

/**
 * patchWaypoint is {@link patchSegment} for a waypoint: the write that applies `patch` to the
 * waypoint `waypointId` names, and `state` itself when the active itinerary holds none.
 */
const patchWaypoint = <TState extends ItinerarySliceState>(
  state: TState,
  waypointId: string,
  patch: (waypoint: ItineraryWaypoint) => ItineraryWaypoint,
): TState | Pick<ItinerarySliceState, "activeItinerary"> => {
  if (!state.activeItinerary?.waypoints.some((waypoint) => waypoint.id === waypointId)) {
    return state;
  }

  return {
    activeItinerary: mapWaypoints(state.activeItinerary, (waypoints) =>
      waypoints.map((waypoint) => (waypoint.id === waypointId ? patch(waypoint) : waypoint)),
    ),
  };
};

/** renumber assigns a zero-based position matching array order. */
export const renumber = <T extends Positioned>(items: T[]): T[] =>
  items.map((item, index) => ({ ...item, position: index }));

/**
 * ItinerarySliceState is the active itinerary, the focused entity within it, and
 * the entity the pointer is currently over on the map.
 */
export interface ItinerarySliceState {
  activeItinerary: ItineraryWithDetails | null;
  /**
   * hoveredEntity is the segment or waypoint the pointer is over ON THE MAP, so
   * the editor list can light the matching row and bring it into view. It is a
   * channel of its own rather than a second writer of the map emphasis: the
   * sidenav owns emphasis (a row hover dims every other line), and a map-side
   * write would clobber that dim on every mouseleave. Here the ownership is the
   * mirror image (the map writes, the list reads), so the two hover directions
   * never contend. Null when the pointer is over no itinerary feature.
   */
  hoveredEntity: ItinerarySelection | null;
  selection: ItinerarySelection | null;
}

/**
 * ItinerarySliceActions are the active-itinerary and selection setters plus the
 * optimistic in-place patches (rename/recolor/geometry) the tool handlers run,
 * reached only through the tool bus.
 */
export interface ItinerarySliceActions {
  moveWaypoint: (waypointId: string, geometry: Geometry) => void;
  recolorSegment: (segmentId: string, color: string) => void;
  /**
   * recolorWaypoint patches the waypoint color in the active itinerary; null
   * clears the explicit color so the marker falls back to the activity default.
   * The optimistic patch runs in the tool handler; the store action keeps the
   * write atomic and renders instantly. A no-op when the waypoint is not in
   * the active itinerary.
   */
  recolorWaypoint: (waypointId: string, color: string | null) => void;
  /**
   * setWaypointDetails patches what a waypoint says about the place it marks.
   *
   * A PARTIAL patch: only the keys given are replaced, so a caller setting a cut-off does not
   * clear the services. Each key given replaces its stored value wholesale rather than merging
   * into it, which is what the write path promises. A no-op when the waypoint is not in the
   * active itinerary.
   */
  setWaypointDetails: (waypointId: string, details: WaypointDetailsPatch) => void;
  renameActiveItinerary: (name: string) => void;
  renameSegment: (segmentId: string, name: string) => void;
  /**
   * renameWaypoint patches a waypoint's display name in the active itinerary;
   * null clears the explicit name so the list row falls back to the waypoint
   * id placeholder. A no-op when the waypoint is not in the active itinerary.
   */
  renameWaypoint: (waypointId: string, name: string | null) => void;
  select: (selection: ItinerarySelection | null) => void;
  setActiveItinerary: (itinerary: ItineraryWithDetails | null) => void;
  /**
   * setHoveredEntity records which itinerary entity the pointer is over on the
   * map, or null when it is over none. Purely presentational: it focuses nothing
   * and opens no editor, so it never guards against an edit in progress the way
   * {@link ItinerarySliceActions.select} does. A hover of the entity already recorded (the same
   * kind and id) writes nothing, so no listener is told.
   */
  setHoveredEntity: (hovered: ItinerarySelection | null) => void;
  setSegmentGeometry: (segmentId: string, geometry: Geometry) => void;
  /**
   * setSegmentSpeed patches a segment's travel speed AND its derived duration in
   * the active itinerary together (the duration follows from the speed for a fixed
   * geometry), so the elevation profile and duration stat update live before the
   * write-through refetch reconciles them with the server truth. The tool handler
   * computes the new duration; the store action keeps the two-field write atomic.
   * A null speed follows the activity default; a null duration means it could not
   * be derived (the catalog has not resolved). A no-op when the segment is not in
   * the active itinerary.
   */
  setSegmentSpeed: (segmentId: string, speed: number | null, duration: number | null) => void;
  /**
   * setWaypointIcon patches the waypoint icon in the active itinerary; null
   * clears the explicit icon so the marker falls back to the activity default
   * glyph. The icon vocabulary is enforced at the bus boundary (a Zod-typed
   * tool input rejects an out-of-set value before it lands here). A no-op when
   * the waypoint is not in the active itinerary.
   */
  setWaypointIcon: (waypointId: string, icon: WaypointIcon | null) => void;
}

/**
 * itineraryInitialState seeds no active itinerary, no selection, and no hover.
 */
export const itineraryInitialState: ItinerarySliceState = {
  activeItinerary: null,
  hoveredEntity: null,
  selection: null,
};

/**
 * createItinerarySlice builds the active-itinerary and selection setters plus
 * the optimistic in-place patches. Every patch no-ops when the entity is not in
 * the active itinerary.
 */
export const createItinerarySlice: StateCreator<
  ItinerarySliceState & ItinerarySliceActions,
  [],
  [],
  ItinerarySliceActions
> = (set) => ({
  moveWaypoint: (waypointId, geometry) =>
    set((state) =>
      patchWaypoint(state, waypointId, (waypoint) => ({ ...waypoint, geojson: geometry })),
    ),

  recolorSegment: (segmentId, color) =>
    set((state) => patchSegment(state, segmentId, (segment) => ({ ...segment, color }))),

  recolorWaypoint: (waypointId, color) =>
    set((state) => patchWaypoint(state, waypointId, (waypoint) => ({ ...waypoint, color }))),

  setWaypointDetails: (waypointId, details) =>
    set((state) =>
      patchWaypoint(state, waypointId, (waypoint) => applyWaypointDetails(waypoint, details)),
    ),

  renameActiveItinerary: (name) =>
    set((state) =>
      state.activeItinerary ? { activeItinerary: { ...state.activeItinerary, name } } : state,
    ),

  renameSegment: (segmentId, name) =>
    set((state) => patchSegment(state, segmentId, (segment) => ({ ...segment, name }))),

  renameWaypoint: (waypointId, name) =>
    set((state) => patchWaypoint(state, waypointId, (waypoint) => ({ ...waypoint, name }))),

  select: (selection) => set({ selection }),
  setActiveItinerary: (activeItinerary) => set({ activeItinerary }),

  setHoveredEntity: (hoveredEntity) =>
    // The pointer sweeping a line fires enter and leave over the same feature, at pointer rate.
    // An equal write hands the state back as it stands, which tells no listener, rather than
    // reseating the slot and running every selector of the studio.
    set((state) =>
      state.hoveredEntity?.id === hoveredEntity?.id &&
      state.hoveredEntity?.kind === hoveredEntity?.kind
        ? state
        : { hoveredEntity },
    ),

  setSegmentGeometry: (segmentId, geometry) =>
    set((state) =>
      patchSegment(state, segmentId, (segment) => ({ ...segment, geojson: geometry })),
    ),

  setSegmentSpeed: (segmentId, speed, duration) =>
    set((state) => patchSegment(state, segmentId, (segment) => ({ ...segment, duration, speed }))),

  setWaypointIcon: (waypointId, icon) =>
    set((state) => patchWaypoint(state, waypointId, (waypoint) => ({ ...waypoint, icon }))),
});
