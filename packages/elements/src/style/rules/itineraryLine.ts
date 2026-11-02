/**
 * The itinerary stroke, assembled once.
 *
 * An itinerary is drawn in four places that must be indistinguishable: the tiles the Tile API
 * serves, an itinerary this package draws from GeoJSON, a Data API directions result, and a
 * client-side preview of a draft. They share the stops, the caps and the casing through this
 * module. Each rebuilding the same expressions from the same constants is the arrangement where
 * one of them quietly gains a stop table the others do not have and a preview stops matching
 * the itinerary it is one confirm away from becoming.
 *
 * `layers/rules/itineraries.ts` holds the numbers and stays free of MapLibre so it runs
 * anywhere; this holds the expressions, at the boundary that already imports the renderer.
 * Same split as `layers/rules/analysis.ts` and `compose/rules/analysisLayers.ts`.
 */

import type { ExpressionSpecification, LineLayerSpecification } from "maplibre-gl";

import { itineraryLineLayout } from "../../layers/rules/itineraries.js";
import { defaultMapPaint, type MapPaint } from "./paint.js";

/**
 * What every itinerary line layer needs to know, whichever treatment it takes.
 *
 * `color` accepts an expression as well as a literal because two of the four callers paint
 * from a feature property: a source carrying several itineraries needs one layer, not one layer
 * per colour.
 */
export interface ItineraryLineOptions {
  readonly id: string;
  readonly source: string;
  readonly color: string | ExpressionSpecification;
  /** Narrows the layer to part of the source, for a source holding more than one treatment. */
  readonly filter?: ExpressionSpecification | undefined;
  /**
   * The resolved palette the widths, the dash and the casing are read from.
   *
   * Defaults to {@link defaultMapPaint}, so a caller assembling one layer by hand gets exactly
   * what the Tile API's tiles draw. A `MountayaMap` resolves its consumer's patch ONCE at
   * construction and hands the result down, which is why this takes a resolved `MapPaint` and not
   * a partial: folding the same patch at each of the four call sites would be four chances for
   * one of them to be handed a different one.
   */
  readonly paint?: MapPaint | undefined;
  /** The vector source-layer, for a line drawn from tiles rather than from GeoJSON. */
  readonly sourceLayer?: string | undefined;
}

/**
 * zoomInterpolatedWidth turns a flat `[zoom, width, …]` table into the MapLibre expression a
 * `line-width` takes.
 *
 * A fresh mutable array every call, deliberately: the stop tables are `as const`, and
 * MapLibre's expression types are not readonly.
 */
export const zoomInterpolatedWidth = (stops: readonly number[]): ExpressionSpecification =>
  ["interpolate", ["linear"], ["zoom"], ...stops] as ExpressionSpecification;

/** Spread rather than shared, for the same reason the width expression is rebuilt. */
const lineLayout = () => ({ ...itineraryLineLayout });

/** The palette a call was given, or the shipped one. */
const paintOf = (options: Pick<ItineraryLineOptions, "paint">): MapPaint =>
  options.paint ?? defaultMapPaint;

/**
 * Names `filter` and `source-layer` only when held.
 *
 * MapLibre validates a layer against its type, and a raster layer carrying either is
 * rejected outright, but the sharper reason is the same one the camera options carry: a key
 * present and holding `undefined` is not the same as an absent key to every consumer that
 * spreads it.
 *
 * Typed as a partial of the layer specification rather than as a bag. Spreading a
 * `Record<string, unknown>` gives the result an index signature, which makes every property
 * below unchecked: a mistyped `line-widht` would compile, ship, and render a default-styled
 * line, which is the exact class of drift this module exists to prevent.
 */
const optionalFields = (
  options: Pick<ItineraryLineOptions, "filter" | "sourceLayer">,
): Partial<Pick<LineLayerSpecification, "filter" | "source-layer">> => ({
  ...(options.filter === undefined ? {} : { filter: options.filter }),
  ...(options.sourceLayer === undefined ? {} : { "source-layer": options.sourceLayer }),
});

/**
 * itineraryLineSpec is the solid stroke: the shared zoom-interpolated width, round caps and
 * joins, and the colour the caller names.
 */
export const itineraryLineSpec = (options: ItineraryLineOptions): LineLayerSpecification => ({
  ...optionalFields(options),
  id: options.id,
  layout: lineLayout(),
  paint: {
    "line-color": options.color,
    "line-width": zoomInterpolatedWidth(paintOf(options).itinerary.lineWidthStops),
  },
  source: options.source,
  type: "line",
});

/**
 * itineraryDashedLineSpec is the provisional stroke: a suggested alternative, an unchosen
 * candidate, a draft not yet confirmed. Same width and caps as the solid one, muted and
 * dashed so it reads as secondary without reading as a different kind of thing.
 *
 * It is a separate layer rather than a data-driven dash, so every line keeps the dash its tiles
 * were parsed with (the reason `OverlayRenderer.drawEditGhost` gives in full).
 */
export const itineraryDashedLineSpec = (options: ItineraryLineOptions): LineLayerSpecification => ({
  ...optionalFields(options),
  id: options.id,
  layout: lineLayout(),
  paint: {
    "line-color": options.color,
    "line-dasharray": [...paintOf(options).itinerary.dashArray],
    "line-opacity": paintOf(options).itinerary.dashedOpacity,
    "line-width": zoomInterpolatedWidth(paintOf(options).itinerary.lineWidthStops),
  },
  source: options.source,
  type: "line",
});

/**
 * itineraryCasingSpec is the white halo that goes UNDER the stroke, which is what keeps an
 * itinerary legible over a dark hillshade or a busy overlay.
 *
 * Add it before the line: same-rank layers stack in add order.
 */
export const itineraryCasingSpec = (
  options: Omit<ItineraryLineOptions, "color">,
): LineLayerSpecification => ({
  ...optionalFields(options),
  id: options.id,
  layout: lineLayout(),
  paint: {
    "line-color": paintOf(options).itinerary.casingColor,
    "line-opacity": paintOf(options).itinerary.casingOpacity,
    "line-width": zoomInterpolatedWidth(paintOf(options).itinerary.casingWidthStops),
  },
  source: options.source,
  type: "line",
});
