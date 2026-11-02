import type { PartialDeep } from "../../i18n/rules/bundle.js";
import { mergeSection } from "../../i18n/rules/merge.js";
import {
  ITINERARY_CASING_COLOR,
  ITINERARY_CASING_OPACITY,
  ITINERARY_CASING_WIDTH_STOPS,
  ITINERARY_DASHED_OPACITY,
  ITINERARY_LINE_DASHARRAY,
  ITINERARY_LINE_WIDTH_STOPS,
} from "../../layers/rules/itineraries.js";
import { type LayerRank, tileSourceLayerRanks } from "../../layers/rules/order.js";
import { DEFAULT_SEGMENT_COLOR, LIVELY_PALETTE } from "./segmentColors.js";

/**
 * What a consumer may change about how the map PAINTS, without re-assembling a style.
 *
 * With no such seam a consumer could only replace the whole basemap style, or rebuild each layer
 * specification from the published constants, and neither of those is
 * "keep the defaults and change the casing colour", which is the thing a brand actually asks for.
 * The strings have {@link resolveElementsStrings}, the studio's theme has `resolveStudioTheme`,
 * and both fold a {@link PartialDeep} patch over a default with one merge. This is the same seam
 * for paint.
 *
 * **`--mtya-*` can never be the answer here**, and that is worth stating because it is the answer
 * everywhere else in this family. MapLibre evaluates paint expressions itself, inside the WebGL
 * renderer, against no DOM element, so `var(--mtya-accent)` reaches it as an uninterpretable
 * string and the layer draws in MapLibre's own fallback. A custom property themes the chrome
 * AROUND the canvas; a value on this seam themes what is drawn INSIDE it, and there is no one
 * mechanism that can do both.
 *
 * Every colour here is a literal MapLibre parses (a hex value, `rgb()`, a named colour). A layer
 * that paints from a feature property takes an expression through
 * {@link ItineraryLineOptions.color} instead, beside these values.
 */
export interface MapPaint {
  /**
   * The itinerary stroke and the halo under it.
   *
   * One group rather than a flat bag, because an itinerary is drawn in four places that must be
   * indistinguishable (the Tile API's tiles, a GeoJSON itinerary, a Data API directions result,
   * a draft preview), and a consumer changing the casing is changing it in all four at once. The
   * group is what says so.
   */
  readonly itinerary: {
    /**
     * The halo under the stroke. White by default, which is what keeps a line legible on relief.
     */
    readonly casingColor: string;
    readonly casingOpacity: number;
    /**
     * A flat `[zoom, width, …]` table, interpolated linearly. Wider than the stroke at every stop.
     */
    readonly casingWidthStops: readonly number[];
    /** The dash pattern a provisional stroke takes, in line widths. */
    readonly dashArray: readonly number[];
    /** How far a provisional stroke is muted, so it reads as secondary without reading as other. */
    readonly dashedOpacity: number;
    /** The stroke's own `[zoom, width, …]` table. */
    readonly lineWidthStops: readonly number[];
  };
  /**
   * Which band each tile source-layer's layers draw in.
   *
   * Here rather than fixed, because "what paints over what" is the other half of how a map looks.
   * A product whose own overlay has to sit above the itinerary line says so here: a module-level
   * `ReadonlyMap` would be a constant a consumer can READ and not a seam they can answer.
   *
   * Keyed by source-layer name and open, so a patch may add a band for a source-layer this
   * package has never heard of, which is the case that matters, since a consumer's own tiles are
   * exactly the layers with no default. A name absent from the resolved table falls to
   * `LayerRank.OVERLAY`.
   */
  readonly layerRanks: Readonly<Record<string, LayerRank>>;
  /**
   * The colours a SEGMENT is drawn in: the wheel a new one is assigned from, and the neutral a
   * segment with none of its own falls back to.
   *
   * Here rather than as module constants, because a consumer has to be able to answer them, not
   * only read them. A brand with twelve hues of its own would otherwise have two routes: persist
   * a colour per segment from their own picker and never let the studio assign one, or
   * reimplement `pickLivelyColor`, `segmentColorAt` and `assignDistinctColors` against their
   * palette: three rules whose whole value is that everyone gets the same answer.
   *
   * The palette REPLACES rather than merging, which is `mergeSection`'s rule for a list and the
   * right one here: a wheel merged index by index against a shorter override would keep the tail
   * of the default, so a brand's four colours would be followed by eight of Mountaya's.
   *
   * Raw colour literals, not `var(--mtya-*)`: a chosen colour is persisted and painted by
   * MapLibre, and a palette spelled in custom properties renders as nothing on the map while
   * looking correct in the swatch.
   */
  readonly segments: {
    /** The neutral a segment with no colour of its own is drawn in. */
    readonly defaultColor: string;
    /** The wheel a new segment is assigned from. Ordered around the hue circle. */
    readonly palette: readonly string[];
  };
}

/** A patch over {@link MapPaint}, at whatever depth it reaches. */
export type MapPaintOverrides = PartialDeep<MapPaint>;

/**
 * The paint every surface in this family draws with unless a consumer says otherwise.
 *
 * Assembled from the published constants rather than restating them, so the default and the
 * constant can never disagree: `ITINERARY_CASING_COLOR` is still the one place the white is
 * written, and this is the seam that makes it changeable.
 */
export const defaultMapPaint: MapPaint = {
  itinerary: {
    casingColor: ITINERARY_CASING_COLOR,
    casingOpacity: ITINERARY_CASING_OPACITY,
    casingWidthStops: ITINERARY_CASING_WIDTH_STOPS,
    dashArray: ITINERARY_LINE_DASHARRAY,
    dashedOpacity: ITINERARY_DASHED_OPACITY,
    lineWidthStops: ITINERARY_LINE_WIDTH_STOPS,
  },
  layerRanks: tileSourceLayerRanks,
  segments: {
    defaultColor: DEFAULT_SEGMENT_COLOR,
    palette: LIVELY_PALETTE,
  },
};

/**
 * resolveMapPaint folds a consumer's patch over the defaults.
 *
 * Through `mergeSection`, the same merge every strings bundle and the studio's theme resolve
 * through, which is the point: a consumer who has learnt that overriding one control's label
 * leaves its siblings alone has already learnt that overriding the casing colour leaves the width
 * stops alone. A second merge written for paint would be a second depth rule to keep in step.
 *
 * A list replaces rather than merging index by index, which is `mergeSection`'s rule and the right
 * one here for a sharper reason than it is for copy: a width table merged positionally against a
 * shorter override would keep the tail of the default, so `[7, 3]` over `[7, 2, 10, 2, 13, 3]`
 * would render a line that grew correctly to zoom 7 and then used the shipped widths above it.
 *
 * @param overrides The patch, at whatever depth it reaches. Omitted, the answer is
 * {@link defaultMapPaint} itself.
 */
export const resolveMapPaint = (overrides?: MapPaintOverrides): MapPaint =>
  overrides === undefined ? defaultMapPaint : mergeSection(defaultMapPaint, overrides);
