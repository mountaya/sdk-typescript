/**
 * `@mountaya/elements/map-client`: the command surface a studio drives a map through, and the
 * shapes its commands take and return, as types only.
 *
 * `MapClient` is what a tool bus issues its map commands against. `@mountaya/elements/editor`
 * implements it for MapLibre and publishes every name here but `Overlay`, which the package root
 * publishes. Taking the editor to NAME the interface costs its declarations, though, and those
 * name `maplibre-gl`: a package that types a map client without drawing one (a studio's tool
 * context, a fake in a consumer's test, a native renderer's port) would need the renderer
 * installed to type-check. This entry names no renderer.
 *
 * **Opt-in, and the root barrel does not mirror it.** The interface is the whole command surface
 * of an editor, and a consumer drawing a finished route reads none of it.
 *
 * It holds no value at all, so importing it costs nothing at runtime. Nothing here names a
 * framework or a renderer, which makes it the contract a Dart, Swift or Kotlin map client
 * implements.
 */

export type {
  BaseTerrainConfig,
  BoundaryDraft,
  BoundaryEditOptions,
  BoundingBox,
  CameraPose,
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
  Overlay,
  OverlayFeature,
  OverlayZoomRange,
  PeerDraftEntity,
  PeerDraftKind,
  PoiInfo,
  PointPickChange,
  PointPickOptions,
  ProfileMarkerIcon,
  RecordingCamera,
  RecordOutput,
  RecordProfile,
  SearchHighlight,
  SegmentDraft,
  SegmentEditOptions,
  SegmentViaPromptEvent,
  TileRequest,
  TileRequestTransform,
  VideoProgress,
  VideoRecordingResult,
  VideoSeam,
  WaypointCursorOptions,
  WaypointDraftSnapshot,
  WaypointEditOptions,
  WaypointEngineDraftChange,
  ZoneDraft,
  ZoneEditOptions,
} from "./rules/mapClient.js";
