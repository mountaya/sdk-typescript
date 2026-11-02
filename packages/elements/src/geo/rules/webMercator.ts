/**
 * The Web Mercator sphere a renderer resolves pixels on: its circumference, the size of its tile,
 * the length of its degree and its ground resolution at a zoom.
 *
 * It lives under `geo` because a framing is measured in it ({@link groundMetersPerPixel} sizes a
 * box's screen padding in `geo/rules/camera.ts`) and a port implements `geo` before the camera.
 * A distance on the ground is on the mean sphere instead, in `geo/rules/geodesy.ts`.
 */

import { DEGREES_PER_TURN, DEGREES_TO_RADIANS } from "../../units/rules/conversions.js";

/**
 * EQUATORIAL_CIRCUMFERENCE_METERS is the circumference of the Web Mercator sphere at the equator,
 * in meters.
 */
export const EQUATORIAL_CIRCUMFERENCE_METERS = 40_075_016.686;

/** TILE_SIZE_PX is the side of one tile of MapLibre's world, in CSS pixels. */
export const TILE_SIZE_PX = 512;

/**
 * METERS_PER_DEGREE_WEB_MERCATOR is the ground length of one degree of arc on the Web Mercator
 * sphere, about 111,319.49 m: the equatorial circumference over a turn. It is a degree of latitude
 * anywhere and a degree of longitude at the equator, on the sphere {@link groundMetersPerPixel}
 * resolves pixels on.
 *
 * Derived from the circumference rather than written, so the projection and the framing that
 * measures in its degrees cannot disagree. A span the camera projects is measured in it: a
 * framing, a screen padding, the frustum a zoom places. A distance on the ground is on the mean
 * sphere instead: `haversineMeters` in `geo/rules/geodesy.ts` along a line, and its degree,
 * `METERS_PER_DEGREE_MEAN_SPHERE`, across a corridor or a box. Each module reads the degree of the
 * sphere it measures on.
 */
export const METERS_PER_DEGREE_WEB_MERCATOR = EQUATORIAL_CIRCUMFERENCE_METERS / DEGREES_PER_TURN;

/**
 * groundMetersPerPixel returns the Web Mercator ground resolution at a zoom and latitude: how many
 * ground meters one screen pixel spans, `(circumference * cos(lat)) / (tileSize * 2^zoom)`.
 *
 * It is the resolution a camera's zoom inverts, so a framing (how far off-centre a marker sits as
 * a fraction of the frame, how wide a padding is on the ground) reasons in ground meters without
 * deriving the projection again.
 *
 * @param zoom The renderer's zoom.
 * @param latitude The latitude the pixel stands at, in degrees.
 * @returns Ground meters per CSS pixel, or 0 for a zoom that is no finite number (a degenerate
 * span the caller reads as no budget).
 */
export const groundMetersPerPixel = (zoom: number, latitude: number): number => {
  if (!Number.isFinite(zoom)) {
    return 0;
  }

  const circumference = EQUATORIAL_CIRCUMFERENCE_METERS * Math.cos(latitude * DEGREES_TO_RADIANS);

  return circumference / (TILE_SIZE_PX * 2 ** zoom);
};
