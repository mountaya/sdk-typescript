/**
 * The MapLibre layers each analysis result is drawn with.
 *
 * The renderer-facing half of `layers/rules/analysis.ts`: that module holds the numbers and the
 * colours, this one turns them into layer specifications. That module stays free of MapLibre
 * types, so it runs in a worker or on a server, and the expressions, which are MapLibre's, belong
 * here.
 *
 * Every layer reads its paint from a FEATURE PROPERTY the converter stamped, not from a
 * value baked into the specification. That is what lets `edit` swap the data on a live
 * source and have the drawing follow, without rebuilding a single layer.
 */

import type { AddLayerObject, ExpressionSpecification } from "maplibre-gl";

import {
  DIRECTIONS_LINE_COLOR,
  ISOCHRONE_FILL_OPACITY,
  ISOCHRONE_LINE_COLOR,
  ISOCHRONE_LINE_WIDTH,
  MATRIX_LINE_COLOR,
  MATRIX_LINE_OPACITY,
  RESULT_POINT_RADIUS,
  RESULT_POINT_STROKE_COLOR,
  RESULT_POINT_STROKE_WIDTH,
} from "../../layers/rules/analysis.js";
import { analysisProps } from "../../layers/rules/geoJson.js";
import {
  ITINERARY_CASING_LAYER_SUFFIX,
  itineraryLineLayout,
} from "../../layers/rules/itineraries.js";
import {
  itineraryCasingSpec,
  itineraryDashedLineSpec,
  itineraryLineSpec,
} from "../../style/rules/itineraryLine.js";
import type { MapPaint } from "../../style/rules/paint.js";

/** Reads a stamped property, so paint follows the data rather than the layer. */
const prop = (name: string): ExpressionSpecification => ["get", name];

/** Filters a layer to one `mtyaKind`, so several kinds can share one source. */
const ofKind = (kind: string): ExpressionSpecification => ["==", ["get", analysisProps.KIND], kind];

/**
 * isochroneLayers draws the bands as fills with an outline.
 *
 * Two layers over one source rather than one: a fill alone leaves adjacent bands
 * indistinguishable where they nest, because two translucent fills of neighbouring ramp
 * stops are nearly the same colour once composited.
 */
export const isochroneLayers = (sourceId: string): AddLayerObject[] => [
  {
    id: `${sourceId}-fill`,
    paint: {
      "fill-color": prop(analysisProps.COLOR),
      "fill-opacity": ISOCHRONE_FILL_OPACITY,
    },
    source: sourceId,
    type: "fill",
  },
  {
    id: `${sourceId}-outline`,
    paint: {
      "line-color": ISOCHRONE_LINE_COLOR,
      "line-width": ISOCHRONE_LINE_WIDTH,
    },
    source: sourceId,
    type: "line",
  },
];

/**
 * directionsLayers draws each returned route as an itinerary is drawn: the casing first, the
 * stroke over it, both in the paint handed in.
 *
 * A directions result is one of the places an itinerary is drawn in, with the Tile API's tiles,
 * a GeoJSON itinerary and a draft preview, and a consumer's paint reaches all of them or reads
 * as two kinds of line.
 *
 * @param sourceId The GeoJSON source the layers draw from, which every layer id is derived from.
 * @param paint The map's resolved paint. Left out, the shipped paint.
 * @returns The casing, then the line.
 */
export const directionsLayers = (sourceId: string, paint?: MapPaint): AddLayerObject[] => [
  itineraryCasingSpec({
    id: `${sourceId}${ITINERARY_CASING_LAYER_SUFFIX}`,
    paint,
    source: sourceId,
  }),
  itineraryLineSpec({
    color: DIRECTIONS_LINE_COLOR,
    id: `${sourceId}-line`,
    paint,
    source: sourceId,
  }),
];

/**
 * suggestionLayers draws the chosen itinerary solid and the alternatives dashed.
 *
 * Two layers filtered on the same `chosen` property, rather than one layer with a
 * data-driven dasharray: a layer whose dash is constant draws every tile with the dash it was
 * parsed with, which a data expression put on it later does not hold (the reason
 * `OverlayRenderer.drawEditGhost` gives in full).
 *
 * @param sourceId The GeoJSON source the layers draw from, which every layer id is derived from.
 * @param paint The map's resolved paint, which the widths and the dash are read from. Left out,
 *   the shipped paint.
 * @returns The dashed alternatives, then the chosen line over them.
 */
export const suggestionLayers = (sourceId: string, paint?: MapPaint): AddLayerObject[] => [
  itineraryDashedLineSpec({
    color: prop(analysisProps.COLOR),
    filter: ["!", ["get", "chosen"]],
    id: `${sourceId}-alternative`,
    paint,
    source: sourceId,
  }),
  itineraryLineSpec({
    color: prop(analysisProps.COLOR),
    filter: ["get", "chosen"],
    id: `${sourceId}-chosen`,
    paint,
    source: sourceId,
  }),
];

/** pointLayers draws place or POI results as circles. */
export const pointLayers = (sourceId: string): AddLayerObject[] => [
  {
    id: `${sourceId}-point`,
    paint: {
      "circle-color": prop(analysisProps.COLOR),
      "circle-radius": RESULT_POINT_RADIUS,
      "circle-stroke-color": RESULT_POINT_STROKE_COLOR,
      "circle-stroke-width": RESULT_POINT_STROKE_WIDTH,
    },
    source: sourceId,
    type: "circle",
  },
];

/**
 * matrixLayers draws the connectors and the locations from one source.
 *
 * Both kinds live in one feature collection, so each layer filters on `mtyaKind`: a
 * circle layer over a LineString renders nothing rather than erroring, which is the kind
 * of silence that costs an afternoon.
 */
export const matrixLayers = (sourceId: string): AddLayerObject[] => [
  {
    filter: ofKind("matrix-connector"),
    id: `${sourceId}-connector`,
    layout: itineraryLineLayout,
    paint: {
      "line-color": MATRIX_LINE_COLOR,
      "line-opacity": MATRIX_LINE_OPACITY,
      "line-width": prop(analysisProps.WIDTH),
    },
    source: sourceId,
    type: "line",
  },
  {
    filter: ofKind("matrix-location"),
    id: `${sourceId}-location`,
    paint: {
      "circle-color": MATRIX_LINE_COLOR,
      "circle-radius": RESULT_POINT_RADIUS,
      "circle-stroke-color": RESULT_POINT_STROKE_COLOR,
      "circle-stroke-width": RESULT_POINT_STROKE_WIDTH,
    },
    source: sourceId,
    type: "circle",
  },
];
