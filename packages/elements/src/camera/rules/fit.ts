/**
 * The camera that frames a box, computed rather than asked of a renderer.
 *
 * MapLibre GL JS frames a box itself (`fitBounds`), facing north under the zoom ceiling it is
 * handed. A renderer whose own fit takes no ceiling, or keeps the bearing, would frame the same box
 * elsewhere, so the camera a fit lands on is stated here once, on the Web Mercator world of
 * 512-pixel tiles MapLibre measures it on, and a renderer is handed the camera rather than the box.
 */

import type { BoundingBox, LngLat } from "../../geo/rules/types.js";
import { TILE_SIZE_PX } from "../../geo/rules/webMercator.js";
import {
  DEGREES_PER_TURN,
  DEGREES_TO_RADIANS,
  RADIANS_TO_DEGREES,
} from "../../units/rules/conversions.js";

/** What a fit is framed in: the canvas, the inset kept clear, the ceiling and the zoom window. */
export interface BoundsCameraOptions {
  /** The canvas the camera frames, as `[width, height]` in CSS pixels. */
  readonly canvas: readonly [width: number, height: number];
  /**
   * The inset kept clear between the box and each edge of the canvas, in CSS pixels: one number
   * for every edge, or one per edge, as `FitBoundsPadding` writes it. None where it is left out.
   *
   * Stated by its shape rather than by that name: this entry promises no renderer, and naming
   * the type made the published declarations borrow it from a renderer-bearing entry.
   */
  readonly padding?:
    | number
    | {
        readonly bottom: number;
        readonly left: number;
        readonly right: number;
        readonly top: number;
      }
    | undefined;
  /** The highest zoom the fit lands at. The zoom window's ceiling where it is left out. */
  readonly maxZoom?: number | undefined;
  /** The zoom window the camera is held to, its lowest zoom and its highest. */
  readonly window: { readonly max: number; readonly min: number };
}

/** The camera a fit lands on. It faces north, and keeps the pitch the camera has. */
export interface BoundsCamera {
  /** Always 0: a fit faces north. */
  readonly bearing: number;
  /** The centre, `[longitude, latitude]`. */
  readonly center: LngLat;
  /** The zoom. */
  readonly zoom: number;
}

/** A longitude's place across the Web Mercator world, from 0 at -180 to 1 at 180. */
const worldX = (longitude: number): number => longitude / DEGREES_PER_TURN + 0.5;

/** A latitude's place down the Web Mercator world, from 0 at its north edge to 1 at its south. */
const worldY = (latitude: number): number =>
  0.5 - Math.atanh(Math.sin(latitude * DEGREES_TO_RADIANS)) / (2 * Math.PI);

/** The latitude at a place down the Web Mercator world, the inverse of {@link worldY}. */
const latitudeAt = (y: number): number =>
  Math.asin(Math.tanh(Math.PI * (1 - 2 * y))) * RADIANS_TO_DEGREES;

/**
 * cameraForBounds answers the camera that fits a box in a canvas: facing north, at the highest
 * zoom at which the box's Web Mercator projection on 512-pixel tiles fits the canvas less its
 * padding, held under the fit's ceiling and within the zoom window, and centred on the box's
 * projected middle moved by half the difference of opposite paddings at that zoom.
 *
 * The box is read in canonical form, as `normalizeBoundingBox` of `@mountaya/elements/geo` writes
 * one, the form a map's `fitBounds` reads any box in before it frames it: each axis ordered, one
 * across the antimeridian written with its east edge past 180, and its latitudes within the Web
 * Mercator limit. A box of one point fits at every zoom, so it is framed at the ceiling. The
 * centre of a box across the antimeridian may lie past 180, which a renderer reads as the same
 * meridian.
 *
 * @param bounds The box, `[west, south, east, north]` in canonical form.
 * @param options The canvas, the padding, the ceiling and the zoom window.
 * @returns The camera, or null where the padding leaves the canvas no room to frame anything in.
 *
 * @example
 * ```ts
 * import { cameraForBounds } from "@mountaya/elements/camera";
 *
 * // A valley on an 800 by 600 canvas, 48 pixels clear on every side, no closer than zoom 15.
 * cameraForBounds([6.8, 45.8, 6.95, 45.9], {
 *   canvas: [800, 600],
 *   maxZoom: 15,
 *   padding: 48,
 *   window: { max: 22, min: -2 },
 * }); // { bearing: 0, center: [6.875, 45.85…], zoom: 11.27… }
 * ```
 */
export const cameraForBounds = (
  bounds: BoundingBox,
  options: BoundsCameraOptions,
): BoundsCamera | null => {
  const [west, south, east, north] = bounds;
  const { padding = 0, window } = options;
  const { bottom, left, right, top } =
    typeof padding === "number"
      ? { bottom: padding, left: padding, right: padding, top: padding }
      : padding;
  const [width, height] = options.canvas;
  const roomX = width - left - right;
  const roomY = height - top - bottom;
  if (!(roomX > 0 && roomY > 0)) {
    return null;
  }

  // The box on the world square, which is one tile of 512 pixels at zoom 0.
  const x0 = worldX(west);
  const x1 = worldX(east);
  const y0 = worldY(north);
  const y1 = worldY(south);
  const fits = Math.log2(Math.min(roomX / (x1 - x0), roomY / (y1 - y0)) / TILE_SIZE_PX);
  const ceiling = Math.min(options.maxZoom ?? window.max, window.max);
  const zoom = Math.max(Math.min(fits, ceiling), window.min);

  // The inset an uneven padding leaves on one side moves the middle by half the difference, in
  // pixels at the zoom the camera lands at.
  const worldPixels = TILE_SIZE_PX * 2 ** zoom;
  const x = (x0 + x1) / 2 - (left - right) / 2 / worldPixels;
  const y = (y0 + y1) / 2 - (top - bottom) / 2 / worldPixels;

  return {
    bearing: 0,
    center: [(x - 0.5) * DEGREES_PER_TURN, latitudeAt(y)],
    zoom,
  };
};
