/**
 * `@mountaya/elements/layers`: what this package draws, and in what order, with no renderer
 * attached.
 *
 * Everything here is a SPECIFICATION: the source-layer names the tile contract carries, the
 * colours and widths an itinerary, a zone, an isochrone or a search result is painted with, the
 * category table a POI symbol is chosen from, the deterministic stacking order all of them
 * insert at, the zoom window a specification's layers paint over, and which of the layers
 * catalogue's overlay categories stacks rather than replaces. None of it reads a canvas and none
 * of it imports `maplibre-gl`, which is why this is an entry point rather than a second way to
 * spell the package root.
 *
 * The root entry brings the renderer with it, by design. That is the right trade for anyone
 * drawing a map, and the wrong one for a build step assembling a style document, a server
 * deciding what a tile layer should look like, or a package whose barrel reaches files that
 * will never show a map. It is also the entry a second language reads first: a Flutter or
 * Swift SDK reproduces this z-order and these colours against its own renderer, and a rule
 * buried in a facade is a rule that port has to reverse-engineer.
 *
 * The Data API's answers are drawn from here too: each converter turns an answer into the GeoJSON
 * a layer paints, stamped with the colours above, and `findOverlay` reads the layers manifest
 * for the overlay a slug names.
 *
 * The time a map shows is decided here too: the moment a surface shows (`overlayInstant`), the
 * addresses a stamped overlay asks again for it (`timestampedSources`), and the track, ticks, pin
 * and readout of a time slider, each over the clock reading it is handed and none it reads.
 *
 * Resolving a rank into a live map's `beforeId` is the one half that needs a map, and it stays
 * on the root beside the facade that calls it.
 *
 * `LayersSelectionEngine` is the one machine here: the selection a layers picker makes and the
 * instant it pins, driving a map through `LayersSelectionTarget` rather than through the map class,
 * so the entry still names no renderer.
 */

export {
  LayersSelectionEngine,
  type LayersSelectionEngineOptions,
  type LayersSelectionSnapshot,
  type LayersSelectionTarget,
} from "./engines/layersSelection.js";
export {
  ReadoutEngine,
  type ReadoutEngineOptions,
  type ReadoutOpen,
} from "./engines/readoutEngine.js";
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
} from "./rules/analysis.js";
export {
  ENRICHMENT_CATEGORY_SLUG,
  isEnrichmentCategory,
  POIS_OVERLAY_SLUG,
} from "./rules/enrichment.js";
export {
  analysisProps,
  directionsToGeoJson,
  isochronesToGeoJson,
  matrixToGeoJson,
  placesToGeoJson,
  poisToGeoJson,
  suggestionsToGeoJson,
} from "./rules/geoJson.js";
export { type HoveredItinerary, hoveredItinerary } from "./rules/hover.js";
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
} from "./rules/itineraries.js";
export {
  type LayersPanelCategory,
  type LayersPanelChoice,
  type LayersPanelInput,
  type LayersPanelPress,
  type LayersPanelRow,
  type LayersPanelSection,
  layersPanelPress,
  layersPanelSections,
} from "./rules/layersPanel.js";
export {
  LayerRank,
  POI_SOURCE_LAYER_NAMES,
  poiSourceLayers,
  rankForTileLayer,
  tileSourceLayerRanks,
} from "./rules/order.js";
export { overlayInstant } from "./rules/overlayInstant.js";
export { findOverlay, type OverlayKind } from "./rules/overlays.js";
export {
  type PoiPanelRow,
  type PoiPanelRows,
  type PoiPanelRowsInput,
  poiPanelNoteZoom,
  poiPanelRows,
} from "./rules/poiPanel.js";
export { omtCategoryToPoiEnum, type PoiCategoryStyle, poiCategoryStyles } from "./rules/pois.js";
export {
  type ReadoutCategoryLabel,
  type ReadoutInput,
  type ReadoutMeasure,
  type ReadoutReading,
  type ReadoutRow,
  readoutRows,
} from "./rules/readout.js";
export { STREETVIEW_MIN_ZOOM } from "./rules/streetView.js";
export { type TimestampedSource, timestampedSources } from "./rules/tileTimestamp.js";
export {
  type TimeSliderReadout,
  type TimeSliderTick,
  timeSliderReadout,
  timeSliderRelease,
  timeSliderTicks,
} from "./rules/timeSlider.js";
export {
  TIME_WINDOW_FUTURE_HOURS,
  TIME_WINDOW_PAST_HOURS,
  type TimeSliderWindow,
  timeSliderWindow,
} from "./rules/timeWindow.js";
export { ZONE_DEFAULT_COLOR, ZONE_FILL_SOURCE_LAYER, zoneLevelColors } from "./rules/zones.js";
export { type PaintedLayers, paintZoomRange, zoomIntoRange } from "./rules/zoom.js";
