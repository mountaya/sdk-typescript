/**
 * `@mountaya/elements/editor`: the map client an editor drives.
 *
 * The package root gives you a map: `MountayaMap`, the ranked layer registry, the style swap,
 * the overlay slots. This entry is the command surface a studio issues against one:
 * `MapLibreClient`, which draws an itinerary being edited and builds an edit engine for each
 * edit.
 *
 * It is a separate entry because of what an edit stands on: `terra-draw`, its MapLibre adapter
 * and `@maplibre/maplibre-gl-directions`, optional peers a consumer who only renders never
 * installs. This entry loads all three. A map that is shown and never edited takes
 * `MapLibreViewClient` from `@mountaya/elements/view`, the same client with no edit engine,
 * whose entry loads none of them in a bundle, on a server or in a test runner alike.
 *
 * **Capabilities it does not carry, it takes as seams.** Recording arrives as a `VideoSeam`, so a
 * map that draws a route installs no video encoder. Glyphs arrive on `MountayaMap.icons` and
 * everything here reads them from there, because the markup belongs to whoever licensed it. Each
 * absence has a defined behaviour (a recording that produces no file, a marker that does not
 * draw), never a throw.
 *
 * **The contract it implements is published on its own.** `MapClient` and the shapes its commands
 * take are declared in `@mountaya/elements/map-client`, as types only and with no renderer in their
 * declarations. This entry republishes every name that one publishes, unchanged, except `Overlay`
 * and `CameraPose`, which the package root publishes. A package that types a map client without
 * drawing one takes that entry instead of this one.
 */

export { MapLibreClient } from "./engines/editorClient.js";
export type { MapLibreClientOptions } from "./engines/viewClient.js";
export type {
  RecordingCamera,
  RecordOutput,
  RecordProfile,
  VideoProgress,
  VideoRecordingPhase,
  VideoRecordingResult,
} from "./rules/camera.js";
export type {
  BaseTerrainConfig,
  BoundaryDraft,
  BoundaryEditOptions,
  BoundingBox,
  ContextMenuZone,
  DraftPhase,
  FeatureHit,
  FeatureHoverHandlers,
  FeatureSubscriptionOptions,
  FitBoundsPadding,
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
  MapViewport,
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
  SegmentAnalyzeFn,
  SegmentDraft,
  SegmentEditMode,
  SegmentEditOptions,
  SegmentRoute,
  SegmentRouteAnalysis,
  SegmentRouteAnalysisEntry,
  SegmentRouteElevation,
  SegmentRouteFn,
  SegmentRouteOptions,
  SegmentRouteResult,
  SegmentViaPromptEvent,
  TileRequest,
  TileRequestTransform,
  VideoSeam,
  WaypointCursorOptions,
  WaypointDraftSnapshot,
  WaypointEditMode,
  WaypointEditOptions,
  WaypointEngineDraftChange,
  WaypointPoiCapture,
  ZoneDraft,
  ZoneEditOptions,
  ZoneLevel,
  ZoneMode,
} from "./rules/contract.js";
export { SEGMENT_ROUTE_REFUSED, ZONE_LEVELS, ZONE_MODES } from "./rules/contract.js";
export { blankStyle } from "./rules/style.js";
