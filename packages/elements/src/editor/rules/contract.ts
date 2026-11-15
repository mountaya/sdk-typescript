/**
 * The map client contract as `@mountaya/elements/editor` publishes it, beside the client that
 * implements it.
 *
 * The contract is declared in `@mountaya/elements/map-client`, which carries it as types only and
 * names no renderer, so a package that types a map client without drawing one never installs
 * `maplibre-gl`. For a consumer who already takes the editor, `@mountaya/elements/editor`
 * republishes every name that entry publishes, unchanged, except `Overlay` and `CameraPose`, which
 * the package root publishes. The contract's own names reach it through this module, and the
 * editor's own modules read the contract from here too.
 *
 * The vocabulary the edit families speak is re-exported beside it from the renderer-free homes
 * that declare it, so a consumer reading `ZoneEditOptions` or `SegmentRouteFn` from the editor has
 * one import path for the values their fields accept.
 */

/**
 * How a segment edit treats its geometry, and which engine a waypoint authoring session arms.
 *
 * A segment's mode is a property of the segment, not of the canvas: it is on the wire, it is what
 * the chain commits in, and a surface that never draws still reasons about it. This package picks
 * an engine from it, which is the one consequence on the map's side of a decision made elsewhere.
 * - `directions`: the draggable handles are the vias the router routes through, and the draft the
 *   editor reads is the via array.
 * - `linestring`: the line itself is the geometry, shaped freehand with TerraDraw, and the draft is
 *   the line's own coordinates, with no routing.
 *
 * A waypoint's mode is the engine its authoring session arms:
 * - `point`: the next map click drops a fresh point at the clicked coordinate, drawn through the
 *   shared draft marker in the session's icon and color.
 * - `poi-pick`: the next map click captures the POI feature under it, and the draft inherits the
 *   POI's category icon, color and name. No draft is shown until a POI click lands.
 */
export type { SegmentEditMode, WaypointEditMode } from "../../data/rules/editModes.js";
/**
 * The zone vocabulary, declared in `@mountaya/elements/data`.
 *
 * The two tuples are what a zone IS rather than what an editor does with one, which is why they
 * live where `@mountaya/studio` builds its schemas from them without resolving the renderer. They
 * are re-exported here because the zone edit options are typed in them.
 */
export {
  ZONE_LEVELS,
  ZONE_MODES,
  type ZoneLevel,
  type ZoneMode,
} from "../../data/rules/zones.js";
/**
 * The vocabulary an itinerary editor speaks: what a draft IS, what opens a session, and how a
 * routed answer comes back.
 *
 * None of it is studio-specific: a surface that opens an edit and reads drafts needs exactly these
 * shapes whether the handles are drawn by the editor's engines or by nothing at all, since a
 * collaboration mirror reads drafts it never produced. An engine's options,
 * its draft and the route that answers a drag are read together or not at all, which is why they
 * are republished as a set.
 *
 * `WaypointPoiCapture` is `WaypointPoiSeed` narrowed to a real `PoiCategory`, and it carries the
 * name it does because both ends of that value are published: the producer's, which reads the
 * feature off the tile, and the store's, which parses whatever the bus was handed. `DraftPhase`
 * is the gesture phase every segment and zone draft carries, which a host engine sets on each
 * draft it emits.
 */
export type {
  BoundaryDraft,
  BoundaryEditOptions,
  DraftPhase,
  SegmentDraft,
  SegmentEditOptions,
  SegmentViaPromptEvent,
  WaypointDraftSnapshot,
  WaypointEditOptions,
  WaypointEngineDraftChange,
  WaypointPoiCapture,
  ZoneDraft,
  ZoneEditOptions,
} from "../../editing/rules/types.js";
/**
 * The geometry and viewport vocabulary the camera commands take, declared in
 * `@mountaya/elements/geo`.
 */
export type { BoundingBox, FitBoundsPadding, MapViewport } from "../../geo/rules/types.js";
export type {
  BaseTerrainConfig,
  ContextMenuZone,
  FeatureHit,
  FeatureHoverHandlers,
  FeatureSubscriptionOptions,
  GeolocateResult,
  ItineraryEmphasis,
  ItineraryExclusions,
  ItineraryPreviewLine,
  ItineraryPreviewRender,
  ItineraryPreviewWaypoint,
  MapClient,
  MapConstraints,
  MapContextMenuEvent,
  MapPointerMove,
  MapViewportChange,
  OverlayFeature,
  OverlayZoomRange,
  PeerDraftEntity,
  PeerDraftKind,
  PoiInfo,
  PointPickChange,
  PointPickOptions,
  ProfileMarkerIcon,
  SearchHighlight,
  TileRequest,
  TileRequestTransform,
  VideoSeam,
  WaypointCursorOptions,
} from "../../map-client/rules/mapClient.js";
/** The routing seam a directions edit routes and analyzes a drag through. */
export type {
  SegmentAnalyzeFn,
  SegmentRoute,
  SegmentRouteAnalysis,
  SegmentRouteAnalysisEntry,
  SegmentRouteElevation,
  SegmentRouteFn,
  SegmentRouteOptions,
  SegmentRouteResult,
} from "../../seams/rules/segmentRoute.js";
export { SEGMENT_ROUTE_REFUSED } from "../../seams/rules/segmentRoute.js";
