/**
 * The layers a client-side geometry slot of the map (a preview, a highlight, an emphasis) is
 * drawn with.
 */

import type { AddLayerObject, CircleLayerSpecification } from "maplibre-gl";

import { RESULT_POINT_RADIUS, RESULT_POINT_STROKE_WIDTH } from "../../layers/rules/analysis.js";
import { ITINERARY_CASING_LAYER_SUFFIX } from "../../layers/rules/itineraries.js";
import { itineraryCasingSpec, itineraryLineSpec } from "../../style/rules/itineraryLine.js";
import type { MapPaint } from "../../style/rules/paint.js";

/** The geometry types a point layer draws: over a line or an area it would dot every vertex. */
const POINT_GEOMETRY_TYPES = ["Point", "MultiPoint"];

/**
 * geoJsonLayers builds the layers a client-side geometry slot is drawn with: the itinerary's own
 * casing and line, in the map's resolved paint, and for a slot that draws points a circle over
 * the same source.
 *
 * A line layer paints nothing for a point, so a slot that takes a place from a search (the
 * highlight) needs the circle to draw one at all. The circle is filtered to points, and ringed
 * in the casing's colour so a paint override reaches it with the line it sits beside.
 *
 * @param sourceId The slot's GeoJSON source, which every layer id is derived from.
 * @param color The colour of the line and of the point.
 * @param paint The map's resolved paint.
 * @param drawsPoints Whether a point geometry is drawn, as a circle.
 * @returns The layers in draw order: the casing, the line, then the point when there is one.
 */
export const geoJsonLayers = (
  sourceId: string,
  color: string,
  paint: MapPaint,
  drawsPoints: boolean,
): AddLayerObject[] => {
  const point: CircleLayerSpecification = {
    filter: ["in", ["geometry-type"], ["literal", POINT_GEOMETRY_TYPES]],
    id: `${sourceId}-point`,
    paint: {
      "circle-color": color,
      "circle-radius": RESULT_POINT_RADIUS,
      "circle-stroke-color": paint.itinerary.casingColor,
      "circle-stroke-width": RESULT_POINT_STROKE_WIDTH,
    },
    source: sourceId,
    type: "circle",
  };

  return [
    // The suffix comes from the constant `isItineraryCasingLayer` matches on, not from a
    // literal, so the casing layer is always one the package's own predicate recognizes.
    itineraryCasingSpec({
      id: `${sourceId}${ITINERARY_CASING_LAYER_SUFFIX}`,
      paint,
      source: sourceId,
    }),
    itineraryLineSpec({ color, id: `${sourceId}-line`, paint, source: sourceId }),
    ...(drawsPoints ? [point] : []),
  ];
};
