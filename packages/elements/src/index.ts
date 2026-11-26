/**
 * @mountaya/elements: render Mountaya data on MapLibre GL JS.
 *
 * ```ts
 * import { Mountaya } from "@mountaya/client";
 * import { MountayaMap } from "@mountaya/elements";
 * import "@mountaya/elements/styles.css";
 *
 * const client = new Mountaya({ credential: { publishableKey: "pk_…" } });
 * const map = new MountayaMap({ container: "map", client, center: [6.86, 45.83], zoom: 12 });
 *
 * await map.setItinerary(itineraryId, { fit: true });   // read through `client`, and framed
 * map.setOverlay("aspectslope");         // exclusive: replaces the previous
 * map.addEnrichment("hillshade");        // additive: stacks, and lands underneath
 * ```
 *
 * **The application installs MapLibre, and this package drives it.** `maplibre-gl` is a peer
 * the application installs beside this package. The package constructs the map, authenticates
 * the requests MapLibre makes for itself, and keeps every layer at its deterministic rank, so
 * an application never imports `maplibre-gl` to draw one. `map.raw` is the instance and the
 * `maplibregl` export below is the namespace, for anything the façade does not wrap.
 *
 * **This package never calls `fetch`.** It holds the client and lets it do that, which is
 * what lets the same rendering code serve data you fetched, cached, or rendered on a
 * server.
 *
 * The lower-level pieces the façade composes (`applySpecification`, `createTransformRequest`,
 * the geometry and camera arithmetic) stay exported, for a consumer driving a MapLibre map they
 * own rather than one this package built.
 *
 * **The map is one element, not the whole package.** `elements` rather than `map` because
 * what ships here is a set of renderable pieces, and the ones that follow the map do not
 * all live on it: an elevation profile reads an itinerary's third coordinate and needs no
 * canvas at all. The maths those pieces share (`src/profile/`) is exported beside the
 * façade for exactly that reason.
 *
 * For React bindings, Mountaya's own map controls and the detached elements, use
 * `@mountaya/elements-react`.
 */

export {
  createTransformRequest,
  type MapCredential,
  type RequestTransform,
  type TransformedRequest,
  type TransformRequestOptions,
} from "./auth/rules/transformRequest.js";
export { MapEventEngine, type MapEvents } from "./compose/engines/events.js";
export {
  MountayaMap,
  maplibregl,
  STREETVIEW_COVERAGE_LAYER,
  STREETVIEW_COVERAGE_SOURCE,
  STREETVIEW_COVERAGE_TILES,
  ZOOM_EASE_MS,
} from "./compose/engines/mountayaMap.js";
export type { GeometrySlot } from "./compose/rules/geometrySlots.js";
export { appendGlyph } from "./compose/rules/glyphNode.js";
export { beforeIdForRank } from "./compose/rules/layerOrder.js";
export type {
  CameraConstraints,
  MapLibreOptions,
  MountayaMapOptions,
  RawMap,
} from "./compose/rules/mapOptions.js";
export type { LayerPatch } from "./compose/rules/patch.js";
export type { TerrainVariant } from "./compose/rules/terrainVariant.js";
/**
 * The Data API vocabulary, re-exported.
 *
 * Aliases of the client's own types, never structural copies, so a consumer types a
 * variable from `@mountaya/elements` alone without also importing `@mountaya/client` for a
 * name they only need in a signature.
 */
export type {
  AnalysisHandle,
  AnalysisId,
  Camera,
  CameraPose,
  CategoryOverlays,
  CollectionDrawOptions,
  DataActivitySlug,
  DataLanguage,
  DataRangeType,
  DirectionsInput,
  DirectionsResult,
  DrawOptions,
  FitBoundsOptions,
  GeocodeInput,
  GeocodeResult,
  IsochronesInput,
  IsochronesResult,
  ItineraryDrawOptions,
  Layers,
  MarkerOptions,
  MatrixDrawOptions,
  MatrixInput,
  MatrixMetric,
  MatrixResult,
  MountayaMapEvent,
  MountayaMapEvents,
  MountedSpecification,
  MountOptions,
  Overlay,
  PoiCategory,
  PoisInput,
  PoisResult,
  QueriedFeature,
  RasterPaint,
  Renderable,
  RouteHazard,
  SearchInput,
  SearchResult,
  SearchTargetsInput,
  SuggestionDrawOptions,
  SuggestionsInput,
  SuggestionsResult,
  Terrain,
  Unsubscribe,
  ZoomRange,
} from "./compose/rules/types.js";
export { currentMapHash } from "./compose/rules/urlHash.js";
/**
 * Published for the one path the façade does not cover: a consumer who constructs
 * `new maplibregl.Map()` themselves, below. `MountayaMap` calls it for you, so a consumer who
 * never reaches past the façade never names it.
 */
export { ensureMapLibreWorker } from "./compose/rules/workerUrl.js";
/**
 * Reading one itinerary, for an element that was handed an id rather than geometry.
 *
 * Republished from `@mountaya/elements/data`, which is where it lives so that a consumer who
 * wants only the mapping takes none of the renderer this root brings. Nothing here fetches:
 * `fetchItinerary` calls a method on a source the caller passed in, and
 * `ItineraryResourceEngine` resolves an id through it once per client, for any binding.
 */
export {
  type ItineraryResource,
  ItineraryResourceEngine,
  type ItineraryResourceEngineOptions,
  invalidateItineraryResource,
} from "./data/engines/itineraryResource.js";
export {
  itineraryCharacteristics,
  itineraryGeometry,
  itinerarySegments,
  itineraryWaypoint,
  itineraryWaypoints,
} from "./data/rules/adapt.js";
export {
  SEGMENT_EDIT_MODES,
  type SegmentEditMode,
  WAYPOINT_EDIT_MODES,
  type WaypointEditMode,
} from "./data/rules/editModes.js";
export {
  type FetchItineraryOptions,
  fetchItinerary,
  type ItinerarySegment,
  type ItinerarySegmentGroup,
  type ItinerarySource,
  type ItineraryWaypoint,
  type ItineraryWithDetails,
} from "./data/rules/itinerary.js";
export { maxOrNull, minOrNull, sumOrNull } from "./data/rules/nullable.js";
export {
  ROAD_ACCESS_KINDS,
  type RoadAccessKind,
  roadAccessFeatures,
  roadAccessKindOf,
} from "./data/rules/roadAccess.js";
export {
  applySegmentGroups,
  groupIdForSegment,
  SEGMENT_GROUP_ID_PREFIX,
  SEGMENT_GROUP_MIN_MEMBERS,
  segmentGroupOptionId,
  segmentIdsForOption,
} from "./data/rules/segmentGroups.js";
export {
  segmentGeometries,
  segmentsForSelection,
  waypointGeometries,
  waypointsForSelection,
} from "./data/rules/selectors.js";
export { ZONE_LEVELS, ZONE_MODES, type ZoneLevel, type ZoneMode } from "./data/rules/zones.js";
/**
 * Editing an itinerary, up to but not including the drawing library.
 *
 * What an edit speaks once you stop asking how handles get onto a canvas: what a draft IS, what
 * opens a session, and the cursors an edit shows. A host that mirrors someone else's drafts reads
 * these and none of a drawing library. The engines that put handles on a canvas are built into
 * `MapLibreClient` of `@mountaya/elements/editor`, an opt-in entry behind optional peers, and no
 * client takes an engine of the host's own.
 */
export {
  CURSOR_LOCK_DATA_ATTRIBUTE,
  EDIT_CROSS_CURSOR,
  EDIT_GRAB_CURSOR,
  EDIT_GRABBING_CURSOR,
  EDIT_MOVE_CURSOR,
  ZONE_CREATE_CURSOR,
} from "./editing/engines/cursor.js";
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
  WaypointPoiSeed,
  ZoneDraft,
  ZoneEditOptions,
} from "./editing/rules/types.js";
/**
 * The errors this package throws.
 *
 * Programming and state errors (an unknown marker id, an empty specification name), never
 * wire errors: this package does not fetch, so a network failure always arrives as the
 * client's own taxonomy. Catching `MountayaElementsError` separates a misuse of this
 * package from every other failure in the calling program.
 */
export {
  errorFrom,
  MountayaElementsError,
  MountayaElementsForbiddenError,
  MountayaElementsNotFoundError,
  MountayaElementsRejectionError,
} from "./errors/rules/errors.js";
export {
  boundaryToBoundingBox,
  boundingBoxToBoundary,
  selectBoundary,
} from "./geo/rules/boundaries.js";
export {
  boundingBoxSpanMeters,
  boundsWithPixelPadding,
  EFFECTIVE_MIN_ZOOM_FLOOR,
  EFFECTIVE_ZOOM_MIN_SPAN,
  effectiveZoomBounds,
  MAX_BOUNDS_MIN_PAD_DEG,
  MAX_BOUNDS_PAD_FRACTION,
  maxBoundsLongitudes,
  normalizeBoundingBox,
  paddedMaxBounds,
  specificationBounds,
  TILE_ZOOM_MAX,
  TILE_ZOOM_MIN,
  WEB_MERCATOR_MAX_LAT,
  ZOOM_BUFFER,
  type ZoomBounds,
} from "./geo/rules/camera.js";
export { distanceToSegmentMeters, metersToRoute, routeLines } from "./geo/rules/corridor.js";
export {
  decodeElevation,
  type ElevationEncoding,
  type ElevationSource,
  type ElevationTile,
  elevationTilesAt,
  type TerrainReading,
  terrainFromElevationTiles,
} from "./geo/rules/elevationTiles.js";
export { formatLngLat } from "./geo/rules/formatLngLat.js";
export { EARTH_RADIUS_METERS, haversineMeters } from "./geo/rules/geodesy.js";
export {
  boundingBoxToPolygon,
  boundsOf,
  buildGeometryCollection,
  extractLineStrings,
  extractLines,
  extractPoint,
  extractVias,
  flattenGeometries,
  geometriesEqual,
  segmentLineCoordinates,
} from "./geo/rules/geometry.js";
export {
  LATITUDE_LIMIT,
  LONGITUDE_LIMIT,
  longitudeDelta,
  wrapLongitude,
  wrapLongitudePastRange,
} from "./geo/rules/longitude.js";
// Published by `./geo` and by `./search`, and here once, from the module that declares it.
export { SEARCH_LIMIT_MAX } from "./geo/rules/searchLimits.js";
export {
  buildSegmentGeometry,
  DIRECTIONS_VIA_COUNTER_THRESHOLD,
  DIRECTIONS_VIA_MAX,
  DIRECTIONS_VIA_MIN,
  SEGMENT_MIN_VIAS,
} from "./geo/rules/segmentGeometry.js";
export {
  type AspectCardinal,
  aspectCardinal,
  type SlopeAspect,
  slopeAspectFromNeighbours,
  type TerrainNeighbours,
} from "./geo/rules/terrain.js";
export { boundsTuple, pointTuple, viewportBoundsFrom } from "./geo/rules/tuples.js";
export type {
  BoundingBox,
  FitBoundsPadding,
  LngLat,
  MapViewport,
} from "./geo/rules/types.js";
export { ACTIVITY_MARKER_PREFIX, activityMarkerIcon } from "./icons/rules/activities.js";
export {
  AMENITY_GLYPHS,
  type AmenityGlyph,
  amenityGlyph,
  WAYPOINT_AMENITIES,
  WAYPOINT_AMENITY_GROUPS,
  WAYPOINT_PROPERTY_FORMATS,
  type WaypointAmenity,
  type WaypointAmenityGroupId,
  type WaypointPropertyFormat,
} from "./icons/rules/amenities.js";
export { watermarkArtwork } from "./icons/rules/artwork.gen.js";
/**
 * The glyph sets used when none is supplied: markers from the first, controls from the second.
 *
 * Lucide, because it is ISC-licensed and can therefore be redistributed. Mountaya's own studio
 * uses the Nucleo Core family, whose licence does not permit shipping derived path data in a
 * public package, so a licensee substitutes it explicitly with `createIconProvider`, and
 * everyone else gets a working map out of the box.
 *
 * Named for the set rather than for its role. The vendor name is the more useful one: a
 * consumer reading `defaultIconProvider` has to look up what they were given, and the whole
 * reason `IconProvider` is a seam is that the answer is a choice they may want to change.
 */
export type { Artwork } from "./icons/rules/artwork.js";
export { placeGlyph } from "./icons/rules/fallback.js";
export { lucideIconProvider } from "./icons/rules/lucideMarkers.gen.js";
export { lucideUiIconProvider } from "./icons/rules/lucideUi.gen.js";
export { glyphPaint, type ShapePaint } from "./icons/rules/paint.js";
export {
  allowedAttributes,
  type GlyphElement,
  parseGlyph,
} from "./icons/rules/parse.js";
export {
  createIconProvider,
  fallbackProvider,
  type GlyphPaint,
  type IconProvider,
  type IconProviderOptions,
} from "./icons/rules/provider.js";
export { WAYPOINT_ICON_PREFIX, waypointIconImageId } from "./icons/rules/sprites.js";
export { UI_GLYPHS, type UiGlyph } from "./icons/rules/ui.js";
export {
  DEFAULT_WAYPOINT_COLOR,
  DEFAULT_WAYPOINT_ICON,
  USER_WAYPOINT_ICONS,
  type UserWaypointIcon,
  WAYPOINT_FALLBACK_GLYPH,
  WAYPOINT_GLYPHS,
  WAYPOINT_ICON_GROUPS,
  type WaypointGlyph,
  type WaypointIconGroupId,
} from "./icons/rules/waypoints.js";
export {
  LayersSelectionEngine,
  type LayersSelectionEngineOptions,
  type LayersSelectionSnapshot,
  type LayersSelectionTarget,
} from "./layers/engines/layersSelection.js";
export {
  ReadoutEngine,
  type ReadoutEngineOptions,
  type ReadoutOpen,
} from "./layers/engines/readoutEngine.js";
/**
 * The analysis palette, exported beside the converters that stamp it into their output.
 *
 * `isochronesToGeoJson` and its siblings already write these colours and widths onto the
 * features they return, so publishing the features while hiding the palette would leave a
 * consumer styling their own layer to eyedrop a screenshot for the values. A caller who
 * draws an isochrone set from their own layer stack, or a legend beside it, reads them here.
 */
export {
  DIRECTIONS_LINE_COLOR,
  ISOCHRONE_FILL_OPACITY,
  ISOCHRONE_LINE_COLOR,
  ISOCHRONE_LINE_WIDTH,
  ISOCHRONE_RAMP,
  isochroneColor,
  MATRIX_LINE_COLOR,
  MATRIX_LINE_MAX_WIDTH,
  MATRIX_LINE_MIN_WIDTH,
  MATRIX_LINE_OPACITY,
  matrixLineWidth,
  PLACE_POINT_COLOR,
  POI_RESULT_POINT_COLOR,
  RESULT_POINT_RADIUS,
  RESULT_POINT_STROKE_COLOR,
  RESULT_POINT_STROKE_WIDTH,
  SUGGESTION_ALTERNATIVE_COLOR,
  SUGGESTION_ALTERNATIVE_DASHARRAY,
  SUGGESTION_ALTERNATIVE_OPACITY,
  SUGGESTION_CHOSEN_COLOR,
} from "./layers/rules/analysis.js";
export {
  ENRICHMENT_CATEGORY_SLUG,
  isEnrichmentCategory,
  POIS_OVERLAY_SLUG,
} from "./layers/rules/enrichment.js";
export {
  analysisProps,
  directionsToGeoJson,
  isochronesToGeoJson,
  matrixToGeoJson,
  placesToGeoJson,
  poisToGeoJson,
  suggestionsToGeoJson,
} from "./layers/rules/geoJson.js";
export { type HoveredItinerary, hoveredItinerary } from "./layers/rules/hover.js";
export {
  ITINERARY_CASING_COLOR,
  ITINERARY_CASING_LAYER_SUFFIX,
  ITINERARY_CASING_OPACITY,
  ITINERARY_CASING_WIDTH_STOPS,
  ITINERARY_DASHED_OPACITY,
  ITINERARY_ENDPOINT_ICONS,
  ITINERARY_LINE_DASHARRAY,
  ITINERARY_LINE_SOURCE_LAYER,
  ITINERARY_LINE_WIDTH_STOPS,
  ITINERARY_POINT_SOURCE_LAYER,
  ITINERARY_RESTRICTION_SOURCE_LAYER,
  isItineraryCasingLayer,
  itineraryLineLayout,
  roadAccessIconLayerIdOf,
} from "./layers/rules/itineraries.js";
export {
  type LayersPanelCategory,
  type LayersPanelChoice,
  type LayersPanelInput,
  type LayersPanelPress,
  type LayersPanelRow,
  type LayersPanelSection,
  layersPanelPress,
  layersPanelSections,
} from "./layers/rules/layersPanel.js";
export {
  LayerRank,
  POI_SOURCE_LAYER_NAMES,
  poiSourceLayers,
  rankForTileLayer,
  tileSourceLayerRanks,
} from "./layers/rules/order.js";
export { overlayInstant } from "./layers/rules/overlayInstant.js";
export { findOverlay, type OverlayKind } from "./layers/rules/overlays.js";
export {
  type PoiPanelRow,
  type PoiPanelRows,
  type PoiPanelRowsInput,
  poiPanelNoteZoom,
  poiPanelRows,
} from "./layers/rules/poiPanel.js";
export {
  omtCategoryToPoiEnum,
  type PoiCategoryStyle,
  poiCategoryStyles,
} from "./layers/rules/pois.js";
export {
  type ReadoutCategoryLabel,
  type ReadoutInput,
  type ReadoutMeasure,
  type ReadoutReading,
  type ReadoutRow,
  readoutRows,
} from "./layers/rules/readout.js";
export { STREETVIEW_MIN_ZOOM } from "./layers/rules/streetView.js";
export { type TimestampedSource, timestampedSources } from "./layers/rules/tileTimestamp.js";
export {
  type TimeSliderReadout,
  type TimeSliderTick,
  timeSliderReadout,
  timeSliderRelease,
  timeSliderTicks,
} from "./layers/rules/timeSlider.js";
export {
  TIME_WINDOW_FUTURE_HOURS,
  TIME_WINDOW_PAST_HOURS,
  type TimeSliderWindow,
  timeSliderWindow,
} from "./layers/rules/timeWindow.js";
export {
  ZONE_DEFAULT_COLOR,
  ZONE_FILL_SOURCE_LAYER,
  zoneLevelColors,
} from "./layers/rules/zones.js";
export { type PaintedLayers, paintZoomRange, zoomIntoRange } from "./layers/rules/zoom.js";
export { type BadgeSurface, badgeFallback } from "./profile/rules/amenityBadge.js";
export { type AmenityFilter, amenityFilter, toggleAmenity } from "./profile/rules/amenityFilter.js";
export {
  type AmenityStack,
  amenityStacks,
  DEFAULT_AMENITY_STACK_MAX,
} from "./profile/rules/amenityStacks.js";
export { carriesElevation, type ProfileSpan, profileSpans } from "./profile/rules/axis.js";
export {
  type AxisLabelBox,
  cullCrowdedLabels,
} from "./profile/rules/axisCulling.js";
export {
  CLIMB_CATEGORIES,
  type ClimbCategory,
  type ClimbSpan,
  climbAt,
  climbCategoryFor,
  detectClimbs,
} from "./profile/rules/climbs.js";
export {
  CURSOR_MARKER_GLYPH,
  type CursorMarkerMap,
  type CursorMarkerPin,
  type CursorMarkerPoint,
  cursorMarkerIds,
  hideCursorMarker,
  showCursorMarker,
} from "./profile/rules/cursorMarker.js";
export {
  DEFAULT_READOUT_STATS,
  type ProfileReadout,
  type ProfileReadoutOptions,
  profileReadout,
  type ReadoutCell,
  type ReadoutStat,
} from "./profile/rules/cursorReadout.js";
export {
  type PlacedCutoff,
  type PlacedDivider,
  type PlacedWaypointMark,
  type PlaceOnCurveInput,
  type PlaceOnCurveValue,
  placeOnCurve,
} from "./profile/rules/curvePlacement.js";
export {
  EMBED_FIT_BASE_MARGIN,
  EMBED_PROFILE_ANALYSIS_HEIGHT,
  EMBED_PROFILE_ANCHOR_INSET,
  EMBED_PROFILE_CHARACTERISTICS_HEIGHT,
  EMBED_PROFILE_PANEL_CHROME,
  EMBED_PROFILE_SECTION_GAP,
  type EmbedProfileSections,
  embedFitPadding,
  estimateProfileHeight,
  PROFILE_PANEL_MIN_GAP,
  type ProfileVisibility,
  type ProfileVisibilityInput,
  resolveProfileVisibility,
} from "./profile/rules/dock.js";
/**
 * The elevation profile's maths, exported rather than hidden behind the element that draws
 * it. None of it touches MapLibre: a consumer charting an itinerary with their own library gets
 * the same series, the same projections and the same figures Mountaya's own element reads.
 */
export {
  activePointAt,
  buildElevationSeries,
  type CumulativeElevation,
  clampRange,
  cumulativeElevation,
  downsampleElevation,
  ELEVATION_NOISE_THRESHOLD_METERS,
  type ElevationPoint,
  type ElevationSeries,
  elevationAt,
  GRADE_WINDOW_METERS,
  gradeAt,
  lineBetween,
  MARKER_BELONGING_METERS,
  MARKER_PROXIMITY_METERS,
  MAX_PROFILE_POINTS,
  type MarkerToProject,
  MIN_RANGE_SPAN_METERS,
  nearestPointIndexAt,
  type ProfileInput,
  type ProfileRange,
  type ProfileTotals,
  type ProjectedMarker,
  profileLength,
  profileLines,
  profileTotals,
  projectMarkers,
  rangeTotals,
} from "./profile/rules/elevation.js";
export { formattedInstant } from "./profile/rules/instant.js";
// The one bounded `Intl` cache this family constructs formatters through. Mirrored here from
// `./profile` like everything else that entry publishes.
export {
  clearIntlCache,
  dateTimeFormat,
  displayNames,
  numberFormat,
  relativeTimeFormat,
} from "./profile/rules/intl.js";
export { type LegEmphasisMap, writeLegEmphasis } from "./profile/rules/legEmphasis.js";
export { surfaceColors, wayTypeColors } from "./profile/rules/profileColors.js";
export {
  distanceToFraction,
  PROFILE_CHART_HEIGHT,
  PROFILE_LABEL_COLUMN,
  PROFILE_PLOT_RIGHT_INSET,
} from "./profile/rules/profileLayout.js";
export {
  buildSlices,
  distanceForSlice,
  HIT_SLICES,
  type HitSlice,
  SLICE_WIDTH,
} from "./profile/rules/profileSlices.js";
export {
  bandValueAt,
  buildElevationPoints,
  buildInfoBands,
  committedPaceOf,
  type IndexedInfo,
  type InfoBand,
  nearestRoutePointIndexAt,
  type ProfileCharacteristics,
  profileCharacteristics,
  projectWaypoints,
  type RouteProfilePoint,
  trailDifficultyRank,
  WAYPOINT_PROXIMITY_METERS,
  type WaypointProjection,
} from "./profile/rules/routeProfile.js";
export { rowAt, rowStandsFor } from "./profile/rules/rowMatch.js";
export {
  anchoredDomain,
  type CurveColor,
  type CurveStop,
  classAt,
  curveSpans,
  curveStops,
  type DistanceTick,
  distanceTicks,
  domainTicks,
  type ElevationDomain,
  PROFILE_BASELINE,
  PROFILE_BOTTOM_INSET,
  PROFILE_TOP_INSET,
  PROFILE_VIEWBOX,
  type ProfileAnchor,
  type ProfileClass,
  profileAreaPath,
  profileDomain,
  profilePolyline,
  profileX,
  profileY,
  SLOPE_COLOR_STOPS,
  type SlopeColorStop,
  slopeColors,
} from "./profile/rules/scale.js";
export {
  DEFAULT_SECTION_CHIP_STATS,
  type SectionChipCell,
  type SectionChipStat,
  sectionChipCells,
  sectionGrade,
} from "./profile/rules/sectionChips.js";
export {
  chainGeometry,
  dividesRoute,
  type ItineraryCharacteristics,
  type ItinerarySegmentInput,
  type ItinerarySegmentRow,
  type ItinerarySegmentRowMetrics,
  type ItinerarySegmentRowOverride,
  type ItineraryWaypointRow,
  type ItineraryWaypointRowMetrics,
  itinerarySegmentRows,
  itineraryWaypointRows,
  type PlacedWaypoint,
  type ResolvedCharacteristics,
  resolveCharacteristics,
  resolveWaypoints,
  type Waypoint,
  type WaypointAt,
  type WaypointContactDetail,
  type WaypointDetails,
  type WaypointLinkDetail,
  type WaypointMediaDetail,
  type WaypointOn,
  type WaypointPhotoDetail,
  type WaypointPropertyDetail,
  type WaypointPropertyFormatDetail,
  type WaypointTimingDetail,
} from "./profile/rules/sections.js";
export {
  ASCENT_RAMP_STOPS,
  DESCENT_RAMP_STOPS,
  type SlopeRampStop,
  slopeRampColor,
} from "./profile/rules/slopeRamp.js";
export {
  DEFAULT_STAT_STRIP_STATS,
  type StatStripCell,
  type StatStripCursor,
  type StatStripStat,
  statStripCells,
} from "./profile/rules/statStrip.js";
export {
  classifySteepness,
  STEEPNESS_OVERLAY_SLUG,
  STEEPNESS_THRESHOLDS,
  type SteepnessClass,
} from "./profile/rules/steepness.js";
export {
  DEFAULT_SEGMENT_TABLE_COLUMNS,
  DEFAULT_WAYPOINT_TABLE_COLUMNS,
  type SegmentRowCell,
  type SegmentTableColumn,
  segmentRowCell,
  type WaypointRowCell,
  type WaypointRowCellOptions,
  type WaypointTableColumn,
  waypointRowCell,
} from "./profile/rules/tableCells.js";
export {
  isSegmentRowLit,
  litSegmentId,
  segmentRowCursor,
  type TableCursor,
  waypointRowCursor,
} from "./profile/rules/tableCursor.js";
export {
  type DurationForSpeedInput,
  defaultUnits,
  displayToKilometersPerHour,
  distanceUnitFor,
  durationForSpeed,
  elevationUnitFor,
  formatAltitudeRange,
  formatDistance,
  formatDuration,
  formatElevation,
  formatHumidity,
  formatNavDistance,
  formatNumber,
  formatPaceClock,
  formatProportion,
  formatSlope,
  formatSnowDepth,
  formatSnowfall,
  formatSpeed,
  formatTemperature,
  kilometersPerHourToDisplay,
  type MeasurementFormatOptions,
  paceClockNumberToMinutes,
  paceMinutesToClockNumber,
  parseAscentToMeters,
  parseDistanceToMeters,
  parsePaceClock,
  parseSpeedToKmh,
  resolveSpeedKmh,
  speedUnitFor,
  splitDuration,
  type UnitFormatOptions,
} from "./profile/rules/units.js";
export {
  amenityName,
  type WaypointCardFacts,
  type WaypointCardField,
  type WaypointCardRow,
  type WaypointCardService,
  type WaypointCardStringsLike,
  type WaypointContactRow,
  type WaypointMediaLink,
  waypointCard,
  waypointContactRows,
  waypointDeclaresNothing,
  waypointHeadline,
  waypointMediaLinkIsLink,
  waypointMediaLinks,
  waypointMediaPhotos,
  waypointPropertyIsLink,
  waypointPropertyValue,
  waypointSummary,
  waypointTimingRows,
} from "./profile/rules/waypointCard.js";
export { isWebAddress } from "./profile/rules/webAddress.js";
export { type PlacedSpan, placeSpans } from "./profile/rules/windowSpans.js";
export { inDevelopment } from "./rules/inDevelopment.js";
export type { TileLayer, TileSource, TileSourceType } from "./rules/types.js";
export {
  GeolocateControlEngine,
  type GeolocateControlEngineOptions,
  type GeolocateControlSnapshot,
  type GeolocateControlTarget,
} from "./seams/engines/geolocateControl.js";
export { type Clock, manualClock, repeatEvery, systemClock } from "./seams/rules/clock.js";
// The device-position seam, its two shipped implementations, and the shapes they answer in.
// Published because a consumer embedding the map in a native shell supplies their own, and
// because `inertGeolocation` is how a product states that it does not locate people.
export {
  browserGeolocation,
  type GeolocationFix,
  type GeolocationFixOptions,
  type GeolocationPermission,
  type GeolocationSeam,
  inertGeolocation,
} from "./seams/rules/geolocation.js";
export {
  SEGMENT_ROUTE_REFUSED,
  type SegmentAnalyzeFn,
  type SegmentRoute,
  type SegmentRouteAnalysis,
  type SegmentRouteAnalysisEntry,
  type SegmentRouteElevation,
  type SegmentRouteFn,
  type SegmentRouteOptions,
  type SegmentRouteResult,
} from "./seams/rules/segmentRoute.js";
/**
 * The search result's row model, exported beside the map for the same reason the elevation
 * maths is: turning the wire shapes into one list is the part every consumer would otherwise
 * write, and would write slightly differently. `MountayaMap.search` answers the wire shapes;
 * these turn one into a titled, described, pickable row. Nothing here renders:
 * `@mountaya/elements-react` draws these rows, and a consumer with their own component library
 * draws them their own way from the same mapping.
 *
 * SearchEngine is the search BOX, with no renderer and no framework attached: type into it,
 * read a snapshot back, subscribe for the next one. It owns the parts every search surface would
 * otherwise own by hand and get subtly wrong: the debounce, the abort of the round a newer
 * keystroke replaced, the viewport refresh a pan triggers and a zoom does not, the one broaden
 * from the visible map to the whole world when the map had nothing.
 *
 * `(subscribe, getSnapshot)` is React's `useSyncExternalStore` contract, which is why the
 * engine reads as idiomatic from a hook that is four lines long. It is also a pair any
 * reactive system can drive, so a Vue `shallowRef` or a Flutter `ValueNotifier` binds the same
 * object rather than reimplementing the state machine behind it.
 */
export {
  SEARCH_DEBOUNCE_MS,
  SEARCH_TARGETS,
  SEARCH_VIEWPORT_REFRESH_MS,
  type SearchConfig,
  SearchEngine,
  type SearchEngineOptions,
  type SearchFetch,
  type SearchUnsubscribe,
  type SearchViewport,
} from "./search/engines/search.js";
export {
  describePlace,
  describePoi,
  describeWay,
  describeZone,
  placeTitle,
  poiTitle,
  wayTitle,
} from "./search/rules/describe.js";
export {
  everySectionEmpty,
  type FailedSearchSection,
  firstActiveSection,
  SEARCH_FILTERS,
  type SearchFilter,
  type SearchListState,
  type SearchListStatus,
  searchFilterTargets,
  searchListState,
  sectionHasRows,
  sectionsForFilter,
} from "./search/rules/filters.js";
export {
  type HighlightPart,
  highlightRanges,
  splitByRanges,
} from "./search/rules/highlight.js";
export { pickTarget, type SearchPick, type SearchPickCamera } from "./search/rules/pick.js";
export {
  collectionRow,
  itineraryRow,
  placeRow,
  poiRow,
  wayRow,
  zoneRow,
} from "./search/rules/rows.js";
export {
  createSearchViewport,
  type SearchCameraSource,
} from "./search/rules/searchViewport.js";
export {
  type SearchOwed,
  shownSearchSnapshot,
  unansweredSearchSnapshot,
} from "./search/rules/shown.js";
export {
  type CollectionRow,
  type DataZoneLevel,
  type ItineraryRow,
  type MatchedRange,
  type PlaceRow,
  type PoiRow,
  SECTION_ORDER,
  type SearchHighlight,
  type SearchLabel,
  type SearchLabelResolver,
  type SearchRow,
  type SearchRowPayload,
  type SearchRowPayloadCollection,
  type SearchRowPayloadItinerary,
  type SearchRowPayloadPlace,
  type SearchRowPayloadPoi,
  type SearchRowPayloadWay,
  type SearchRowPayloadZone,
  type SearchRowSecondary,
  type SearchSection,
  type SearchSectionState,
  type SearchSnapshot,
  type SearchTargetName,
  type SearchWording,
  type WayRow,
  type ZoneRow,
} from "./search/rules/types.js";
export { OrganizationReadEngine } from "./style/engines/organizationRead.js";
export {
  type ApplySpecificationOptions,
  applySpecification,
  removeSpecification,
  type StyleTarget,
  type TileSpecification,
  tileLayerSpec,
  tileSourceSpec,
} from "./style/rules/apply.js";
export { BASEMAP_ATTRIBUTION } from "./style/rules/attribution.js";
export {
  type ItineraryLineOptions,
  itineraryCasingSpec,
  itineraryDashedLineSpec,
  itineraryLineSpec,
  zoomInterpolatedWidth,
} from "./style/rules/itineraryLine.js";
export {
  applyLanguageToStyle,
  clampMapLanguage,
  type LanguageStyleTarget,
  languageEndonym,
  MAP_LANGUAGES,
  type MapLanguage,
} from "./style/rules/language.js";
export {
  type OrganizationReadState,
  organizationWatermark,
  type WatermarkPage,
  type WatermarkPlacement,
} from "./style/rules/organization.js";
export {
  defaultMapPaint,
  type MapPaint,
  type MapPaintOverrides,
  resolveMapPaint,
} from "./style/rules/paint.js";
export { type PanelFrame, type PanelLayout, panelLayout } from "./style/rules/panelLayout.js";
export { roadAccessColors, roadAccessGlyph } from "./style/rules/roadAccessColors.js";
export {
  assignDistinctColors,
  DEFAULT_SEGMENT_COLOR,
  LIVELY_PALETTE,
  pickLivelyColor,
  segmentColorAt,
} from "./style/rules/segmentColors.js";
export {
  convertDataSize,
  convertDuration,
  convertLength,
  convertProportion,
  convertSlope,
  convertSpeed,
  convertTemperature,
  type DataSizeUnit,
  DEGREES_PER_TURN,
  DEGREES_TO_RADIANS,
  type DurationUnit,
  isPaceUnit,
  type LengthUnit,
  METERS_PER_KILOMETER,
  MILLISECONDS_PER_SECOND,
  MINUTES_PER_HOUR,
  type ProportionUnit,
  RADIANS_TO_DEGREES,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
  type SlopeUnit,
  type SpeedUnit,
} from "./units/rules/conversions.js";
export {
  type PreferenceChoice,
  type PreferenceField,
  type PreferenceOption,
  type PreferencePress,
  preferenceChoices,
  preferencePress,
} from "./units/rules/preferenceChoices.js";
export {
  UNIT_LENGTHS,
  UNIT_PACES,
  UNIT_SLOPES,
  UNIT_TEMPERATURES,
  type UnitLength,
  type UnitPace,
  type UnitSlope,
  type UnitTemperature,
} from "./units/rules/preferences.js";
