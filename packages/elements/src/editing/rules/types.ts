/**
 * The vocabulary an itinerary editor speaks: what a draft IS, what starts one, and how a route
 * comes back.
 *
 * Every type here is a seam between a surface and an engine. A surface opens a session and reads
 * drafts; an engine puts handles on the canvas and emits them. The engines are built into
 * `MapLibreClient` of `@mountaya/elements/editor`, and a surface reads none of them.
 *
 * Nothing here reaches a drawing library, deliberately: this module is on the package root,
 * where the renderer already lives, and the engines stand on `terra-draw`, an optional peer
 * reached through `@mountaya/elements/editor` alone. A host that only wants to READ drafts (a
 * collaboration mirror, an undo stack, a panel) installs no drawing library.
 */

import type { Polygon, Position } from "geojson";

import type { DataSchema } from "@mountaya/client";

import type { SegmentEditMode, WaypointEditMode } from "../../data/rules/editModes.js";
import type { BoundingBox } from "../../geo/rules/types.js";
import type {
  SegmentAnalyzeFn,
  SegmentRoute,
  SegmentRouteFn,
} from "../../seams/rules/segmentRoute.js";
import type { ZoneEditMode } from "./vocabulary.js";

/**
 * SegmentEditOptions starts an editable segment: the mode that picks the engine, the segment the
 * edit stands for, the handles it opens on, the pins that keep it continuous with its neighbours
 * and the colour it is drawn in. The whole edit render (the draggable handles and the routed
 * line) is drawn in `color`, so the editable copy matches the segment it stands in for while its
 * tile copy is hidden.
 */
export interface SegmentEditOptions {
  /**
   * The slug of the activity the edit routes for: the itinerary's, which every segment shares.
   *
   * A directions edit requires it, and its engine throws `MountayaElementsError` from its
   * constructor when it is missing or empty. The freehand engine hands it to `analyzeFn`.
   */
  activitySlug?: string | undefined;
  /**
   * The elevation/analysis resolver the freehand engine asks for the drawn line's profile, the
   * linestring twin of `routeFn`, so the live elevation panel reflects a freehand edit. The
   * directions engine ignores it and reads `routeFn`.
   *
   * @default undefined, and a freehand edit resolves no profile.
   */
  analyzeFn?: SegmentAnalyzeFn | undefined;
  /**
   * The colour the edit is drawn in, as `#rrggbb` or `#rgb` (hexadecimal digits, either case),
   * the two forms the API stores. `#rgb` is drawn as `#rrggbb`, each digit twice. Any other form
   * is refused by name as the edit opens and as its style is set.
   */
  color: string;
  /**
   * The id of the segment the edit stands for. The edit feature is keyed on it, so a draft maps
   * back to its segment without a translation.
   */
  featureId: string;
  /**
   * The model the segment is edited under, which picks the engine: `directions` routes between
   * vias, `linestring` draws a freehand line.
   */
  mode: SegmentEditMode;
  /**
   * onViaCapRefused fires when an interactive add is declined because the draft
   * already holds the router's maximum vias. The engine reverts the add silently
   * (routing an over-cap set would floor to NoRoute and clear the painted line), so
   * without this seam the click is indistinguishable from a missed one. Directions
   * only; the freehand engine has no cap and never calls it.
   */
  onViaCapRefused?: (() => void) | undefined;
  /**
   * The position the edit's last via is held on, `[longitude, latitude]`: the first via of the
   * segment that follows, for an insert, so the insert meets both neighbours without moving either.
   * An edit with no successor (an append, a reshape) leaves it out.
   *
   * An engine throws `MountayaElementsError` from its constructor for a pin no map can place.
   * The directions engine takes two finite numbers with a latitude from -90 to 90, and names
   * the member and the value. The freehand engine draws the pin as a via, so it holds it to
   * what {@link SegmentEditOptions.seedVias} states of a line.
   *
   * @default No pin: the end is the user's to drag.
   */
  pinnedEnd?: Position | undefined;
  /**
   * The position the edit's first via is held on, `[longitude, latitude]`: the last via of the
   * segment before it, which keeps the chain continuous. The first segment leaves it out. It is
   * read as {@link SegmentEditOptions.pinnedEnd} is.
   *
   * @default No pin: the start is the user's to drag.
   */
  pinnedStart?: Position | undefined;
  /**
   * The router the directions engine computes the routed line from the vias with. A directions
   * edit requires it, and its engine throws `MountayaElementsError` from its constructor when it
   * is not a function. The freehand engine ignores it.
   */
  routeFn?: SegmentRouteFn | undefined;
  /**
   * The handles the edit opens on. Both engines throw `MountayaElementsError` from their
   * constructor for a via no map can place, naming it by its index.
   *
   * The freehand engine draws each via as its longitude and latitude alone, at nine decimals,
   * and throws the same error for a line its drawing library refuses (a longitude past 180). It
   * throws it, naming both members, for a line of two vias or more that does not start at
   * `pinnedStart` or end at `pinnedEnd`, and for two pins that differ with a shorter line: the
   * positions are compared as they are drawn. The directions engine opens a line whose head or
   * tail is further from its pin than the backend's tolerance with the pin in its place.
   */
  seedVias?: Position[] | undefined;
}

/**
 * DraftPhase says whether a draft is a frame of a gesture still under way or a whole change.
 *
 * - `live`: one frame of a drag, while the pointer is still down. The next frame replaces it,
 *   so a subscriber previews it (the shape on the map, the live elevation profile) and records
 *   nothing.
 * - `settled`: a whole change. The draft that closes a drag carries it, and so does every
 *   discrete edit (a click that adds a point) and every programmatic write (a draft applied, an
 *   undo or redo restore, a resolved route). A history subscriber records one step per settled
 *   draft its own gesture produced, which makes a drag of any length one undo step.
 *
 * It says nothing about who made the change; {@link SegmentDraft.programmatic} does. A
 * programmatic draft is always `settled`, and a subscriber skips its own programmatic echo in
 * either phase.
 */
export type DraftPhase = "live" | "settled";

/**
 * SegmentDraft is the current state of the segment being edited, read back for a re-route
 * (directions) or a persist.
 */
export interface SegmentDraft {
  /**
   * Whether the draft is one frame of a drag (`live`) or a whole change (`settled`): the draft
   * that closes a drag and every discrete or programmatic change. See {@link DraftPhase}. An engine
   * sets it on every draft it emits.
   */
  phase: DraftPhase;
  /**
   * Whether the draft arrived programmatically (a draft applied, an undo or redo restore, a route
   * re-apply) rather than from an interactive drag or insert, so a subscriber re-routes on an
   * interactive change and skips its own programmatic echo rather than looping.
   */
  programmatic: boolean;
  /**
   * The latest `routeFn` response the engine resolved for these vias (the 3D geometry, the
   * elevation summary and the surface, way-type and slope analysis), so a downstream consumer such
   * as the live elevation panel sees the freshly routed metrics without a second round-trip. Null
   * when no route resolves (a below-floor via count, a `routeFn` error), undefined when the engine
   * emits a vias-only draft.
   */
  route?: SegmentRoute | null | undefined;
  /**
   * The editable handle coordinates: the via array in directions, the line vertices in freehand.
   */
  vias: Position[];
}

/**
 * SegmentViaPromptEvent is a request to ASK the user what a click on an existing
 * handle should do, emitted instead of acting on it. Clicking a handle is
 * ambiguous (a user closing a loop wants to route through that point again,
 * while another wants it gone) and a segment edit has no undo affordance on the
 * map itself, so neither reading may be assumed. The engine suppresses its own
 * destructive default, emits this, and waits: the host resolves it by rewriting
 * the draft (remove the handle, or append its coordinate so the line passes
 * through it a second time) or by dismissing it.
 *
 * It is the EVENT, not the open prompt: `@mountaya/studio`'s `SegmentViaPrompt` is what the
 * studio's store holds once one is open, and it carries a third field: `point`, the container
 * pixel the popup anchors at. An engine cannot supply that. It knows the draft and the map, not
 * where a host chose to mount its surface, so the projection belongs to whoever opens the
 * prompt. The open prompt is assignable to the event and the event to no prompt, so a value
 * without the pixel never stands where the pixel is read.
 */
export interface SegmentViaPromptEvent {
  /**
   * The handle's position in the current draft coordinates, which a host rewrites the draft at.
   */
  index: number;
  /**
   * Where the handle sits, `[longitude, latitude]`, so a surface can anchor its prompt at the
   * handle without querying the map again.
   */
  lngLat: [number, number];
}

/**
 * WaypointDraftSnapshot is the engine-rendered shape of an active waypoint
 * draft: the dropped coordinate the marker sits at and the icon + color the
 * symbol layer paints in. It is what an engine reads back when an undo or redo restores a
 * prior draft, and what applying a draft accepts.
 */
export interface WaypointDraftSnapshot {
  /** The colour the marker is painted in. */
  color: string;
  /** The glyph the marker shows. */
  icon: string;
  /** Where the marker sits, `[longitude, latitude]`. */
  lngLat: [number, number];
}

/**
 * WaypointPoiSeed is the POI capture context attached to a waypoint draft when its position came
 * from a POI-pick. It rides through the commit so the persisted waypoint records its provenance;
 * a `point`-mode draft carries null.
 *
 * This is the shape's one declaration. A package that validates it at a boundary states a
 * schema for it (`@mountaya/studio` parses it as `waypointPoiSeedSchema`), and the interface is
 * exported so that schema can be held to it with `satisfies`: a member added on one side alone
 * then fails to compile on the other.
 */
export interface WaypointPoiSeed {
  /**
   * The OpenMapTiles category that resolved the click.
   *
   * A plain string rather than the `PoiCategory` union, deliberately. The studio parses this at
   * the BUS boundary, where the value may arrive from an agent or from a tile whose category set
   * has moved ahead of ours; narrowing it would reject a whole draft over a provenance field
   * nobody reads for logic. A producer that resolves a real tile feature holds the strict type
   * on its own side, and the narrowing is theirs to keep.
   */
  category: string;
  /** The picked feature's display name from the tile, null when the tile carries none. */
  name: string | null;
  /**
   * The id of the tile feature the click resolved, as a string, or null when the tile carries none
   * (an auto-emitted feature has no stable id).
   */
  sourceFeatureId: string | null;
}

/**
 * WaypointPoiCapture is the POI context an engine carries on a draft-change emission when the
 * click hit a POI feature. A host reads it to re-seed icon + color + name from the POI's
 * category contract: the last POI wins, so manual overrides are discarded on each fresh capture.
 *
 * It is {@link WaypointPoiSeed} narrowed on one field, and the narrowing is the whole
 * difference between the two ends of this value. An engine reads the feature under the click
 * off the tile, so its `category` IS a `PoiCategory` and saying so costs nothing. The seed the
 * store parses is a plain string, because there the value may arrive from an agent or from a
 * tile whose category set has moved ahead of the client's, and rejecting a whole draft over a
 * provenance field nobody reads for logic would be the wrong trade.
 *
 * Expressed as an extension rather than as a second interface so the relation is the one that
 * has to hold (a capture is assignable to a seed, never the reverse) and so a field added to
 * the schema cannot be forgotten here.
 */
export interface WaypointPoiCapture extends WaypointPoiSeed {
  /** The OpenMapTiles category of the feature under the click, as the tile states it. */
  category: DataSchema.PoiCategory;
}

/**
 * WaypointEngineDraftChange is the discrete event a waypoint engine emits on each click that
 * lands a placement.
 */
export interface WaypointEngineDraftChange {
  /** The position the click resolved to, `[longitude, latitude]`. */
  lngLat: [number, number];
  /**
   * The POI the click captured: present only in `poi-pick` mode when a POI feature was under the
   * click, and null otherwise.
   */
  poiSeed: WaypointPoiCapture | null;
}

/**
 * WaypointEditOptions starts an editable waypoint: the id its session is keyed on, the mode that
 * picks the engine, and the glyph, colour and position the draft marker starts from, so the first
 * paint matches the side panel's display.
 */
export interface WaypointEditOptions {
  /** The colour the draft marker is first painted in. */
  initialColor: string;
  /** The glyph the draft marker first shows. */
  initialIcon: string;
  /**
   * The position the marker starts at, `[longitude, latitude]`: the saved coordinate on an
   * `update` session, or `null` for a waypoint not placed yet, which a `create` session opens
   * on and which shows no draft until the first click lands.
   *
   * An engine throws `MountayaElementsError` from its constructor, naming the member and the
   * value, for a position no map can place: it takes two finite numbers with a latitude from
   * -90 to 90.
   */
  initialLngLat: [number, number] | null;
  /**
   * How the waypoint is placed, which picks the engine: `point` drops it at the next click, and
   * `poi-pick` captures the POI feature under the click.
   */
  mode: WaypointEditMode;
  /**
   * Told when the pointer moves onto a POI a click would capture (`true`) and when it moves
   * off it (`false`). Read by a `poi-pick` edit alone.
   *
   * It rides on the options the edit begins with, so the host that begins the edit is the one
   * told, at the call site that began it. The engine reaches no element of the page for it:
   * what the signal becomes (a tooltip's second line, an attribute, a store slot) is the
   * host's to write.
   *
   * It is told of changes only, starting from `false`, at most once per animation frame, and
   * of `false` when the edit ends over a POI. A handler that throws stops neither the edit nor
   * its teardown: its error is handed to the runtime on a microtask.
   *
   * @default undefined, and the edit follows no pointer move for it.
   */
  onPoiHoverChange?: ((isOverPoi: boolean) => void) | undefined;
  /**
   * The id the session is keyed on: a freshly generated client id on a `create`, the waypoint's
   * own id on an `update`.
   */
  waypointId: string;
}

/**
 * ZoneEditOptions starts an editable zone: the primitive it is drawn as, the zone it stands for,
 * the shape it opens on and the colour it is drawn in. `color` is the level color the whole
 * draft renders in (its area + handles), resolved from the zone's level by the caller through
 * zoneLevelColors so the editable copy matches the level it stands for. `seedGeometry` is left
 * out for a fresh create, which has no shape until the first draw gesture lands.
 */
export interface ZoneEditOptions {
  /**
   * The colour the edit is drawn in, as `#rrggbb` or `#rgb` (hexadecimal digits, either case),
   * the two forms the API stores. `#rgb` is drawn as `#rrggbb`, each digit twice. Any other form
   * is refused by name as the edit opens and as its style is set.
   */
  color: string;
  /**
   * The id of the zone the edit stands for. The edit feature is keyed on it, so a draft maps back
   * to its zone without a translation, as {@link SegmentEditOptions.featureId} does.
   */
  featureId: string;
  /**
   * The geometric primitive the zone is drawn as, and so the TerraDraw draw mode the engine arms.
   * It is immutable for the life of an edit (the engine never swaps draw modes mid-session), so a
   * create that picks `circle` and an edit of a `freehand` zone each arm exactly one draw mode.
   */
  mode: ZoneEditMode;
  /**
   * Told whether the edit's latest gesture was refused because the outline it would leave
   * crosses itself, as it is stored or as the map draws it: `true` when a corner, a stretch of a
   * freehand trace, a close or the removal of a corner is refused, and `false` when the next
   * gesture is admitted or the edit ends. It is told only when that changes, so a pointer held
   * where the outline would cross tells it once. A refused gesture changes nothing on the map,
   * so this is how a host says why beside the pointer.
   *
   * A corner dragged where the outline would cross is held where it last stood and tells it
   * nothing. Neither does a gesture on an outline too long to judge as it is drawn, which is
   * left to the API to refuse when the zone is saved, nor a shape the host writes, which is drawn
   * as written.
   */
  onOutlineRefusedChange?: ((refused: boolean) => void) | undefined;
  /**
   * The shape the edit opens on. It is drawn with each position as its longitude and latitude
   * alone, at nine decimals. A zone astride the antimeridian is one continuous ring, its
   * longitudes running past 180 or below -180, and it is drawn and answered as that ring. The
   * engine throws `MountayaElementsError` from its constructor for a shape its drawing library
   * refuses (a hole, an open ring, a ring too wide to hold). A ring whose longitudes are within
   * half a turn of each other is never too wide.
   */
  seedGeometry?: Polygon | undefined;
}

/**
 * ZoneDraft is the current state of the zone being edited, read back for a persist or a history
 * snapshot.
 */
export interface ZoneDraft {
  /**
   * The drawn shape, the Polygon every zone mode draws (circle, polygon, sector, sensor and
   * freehand), which the backend stores in the `fills` source-layer. A null geometry is not
   * representable: an engine emits a draft only once a shape exists, and reading the draft answers
   * null before that. A shape astride the antimeridian is one continuous ring: its longitudes run
   * past 180 or below -180, and no two consecutive positions sit a turn apart.
   */
  geometry: Polygon;
  /**
   * The authoring mode the shape was drawn under. It is immutable for the session, so it rides
   * every draft for the consumer that persists the zone.
   */
  mode: ZoneEditMode;
  /**
   * `live` for each frame of a drag, `settled` for the draft that closes it, for a completed draw
   * and for every programmatic write (see {@link DraftPhase}). An engine sets it on every draft it
   * emits.
   */
  phase: DraftPhase;
  /**
   * Whether the draft arrived programmatically (a draft applied, an undo or redo restore) rather
   * than from an interactive draw or drag, so a history subscriber records its own interactive
   * edits and skips its own programmatic echo rather than looping, as it does for
   * {@link SegmentDraft.programmatic}.
   */
  programmatic: boolean;
}

/**
 * BoundaryEditOptions starts an editable boundary box: the named region an organization's embed
 * geofence is made of. `color` paints the whole draft (its fill + outline), and `seedBbox` seeds
 * an existing region so an edit opens on it; a fresh draw omits it and the surface starts empty.
 * A seed that crosses the antimeridian is drawn up to the line from the side of its west edge,
 * and one whose west edge is on the line is drawn whole from -180; the seed is not emitted, so
 * the box as drawn reaches the host with the next change.
 *
 * The seam speaks {@link BoundingBox} rather than the safety-rule wire pair or a
 * GeoJSON Polygon, so neither a drawing library's shape nor a wire shape leaks through it:
 * a host converts once at its own boundary.
 */
export interface BoundaryEditOptions {
  /**
   * The colour the edit is drawn in, as `#rrggbb` or `#rgb` (hexadecimal digits, either case),
   * the two forms the API stores. `#rgb` is drawn as `#rrggbb`, each digit twice. Any other form
   * is refused by name as the edit opens and as its style is set.
   */
  color: string;
  /** The id of the boundary the edit stands for, which the edit feature is keyed on. */
  featureId: string;
  /**
   * The box the edit opens on, drawn at nine decimals. The engine throws
   * `MountayaElementsError` from its constructor for a box its drawing library refuses, one
   * that holds `NaN`. A box with an infinite longitude is drawn as wide as the whole world, and
   * a latitude past the Web Mercator limit is drawn at the limit, as `normalizeBoundingBox`
   * writes them. A box with no width or no height is drawn as it is.
   */
  seedBbox?: BoundingBox | undefined;
}

/**
 * BoundaryDraft is the current state of the boundary box being edited.
 */
export interface BoundaryDraft {
  /**
   * The box, or null until a box exists and again after it is cleared for a redraw: a boundary
   * editor is meaningfully empty, unlike a zone draft, which is only ever emitted once a shape has
   * been drawn.
   */
  bbox: BoundingBox | null;
  /**
   * `live` for each frame of a corner drag or a whole-box drag, and `settled` for the draft that
   * closes it on release, for a completed draw, a clear and every programmatic write (see
   * {@link DraftPhase}), so a subscriber records one undo step per drag.
   */
  phase: DraftPhase;
  /**
   * Whether the draft arrived programmatically (a draft applied, a box written onto an empty
   * surface) rather than from the user's own gesture, so a subscriber can skip its own echo, the
   * same posture {@link ZoneDraft.programmatic} takes. The seed the edit opens on is not emitted.
   */
  programmatic: boolean;
}
