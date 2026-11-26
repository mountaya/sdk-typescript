/**
 * `@mountaya/elements/geo` is the geographic core, with no renderer attached.
 *
 * Everything here is arithmetic over GeoJSON and zoom levels. Nothing reads a canvas, and
 * nothing imports `maplibre-gl`, which is the reason this entry point exists separately from
 * the package root rather than being a second way to spell the same import.
 *
 * The root entry brings the renderer with it, by design: `@mountaya/elements` installs and
 * constructs MapLibre so a consumer does not have to. That is the right trade for anyone
 * drawing a map, and the wrong one for everyone else (a worker computing bounds, a server
 * render, a store deriving whether two geometries changed, or a package whose barrel is on
 * hundreds of files that will never show a map). Those callers reach for this.
 *
 * The types are structural subsets of MapLibre's own, so a `BoundingBox` computed here still
 * passes straight into `map.fitBounds(...)` with no translation, and adding a map later costs
 * nothing already written.
 */

export {
  boundaryToBoundingBox,
  boundingBoxToBoundary,
  selectBoundary,
} from "./rules/boundaries.js";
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
} from "./rules/camera.js";
export { distanceToSegmentMeters, metersToRoute, routeLines } from "./rules/corridor.js";
export {
  decodeElevation,
  type ElevationEncoding,
  type ElevationSource,
  type ElevationTile,
  elevationTilesAt,
  type TerrainReading,
  terrainFromElevationTiles,
} from "./rules/elevationTiles.js";
export { formatLngLat } from "./rules/formatLngLat.js";
export { EARTH_RADIUS_METERS, haversineMeters } from "./rules/geodesy.js";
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
} from "./rules/geometry.js";
export {
  LATITUDE_LIMIT,
  LONGITUDE_LIMIT,
  longitudeDelta,
  wrapLongitude,
  wrapLongitudePastRange,
} from "./rules/longitude.js";
export { SEARCH_LIMIT_MAX } from "./rules/searchLimits.js";
export {
  buildSegmentGeometry,
  DIRECTIONS_VIA_COUNTER_THRESHOLD,
  DIRECTIONS_VIA_MAX,
  DIRECTIONS_VIA_MIN,
  SEGMENT_MIN_VIAS,
} from "./rules/segmentGeometry.js";
export {
  type AspectCardinal,
  aspectCardinal,
  type SlopeAspect,
  slopeAspectFromNeighbours,
  type TerrainNeighbours,
} from "./rules/terrain.js";
export { boundsTuple, pointTuple, viewportBoundsFrom } from "./rules/tuples.js";
export type {
  BoundingBox,
  FitBoundsPadding,
  LngLat,
  MapViewport,
} from "./rules/types.js";
