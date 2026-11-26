import {
  EQUATORIAL_CIRCUMFERENCE_METERS,
  groundMetersPerPixel,
  TILE_SIZE_PX,
} from "../../geo/rules/webMercator.js";
import { DEGREES_TO_RADIANS } from "../../units/rules/conversions.js";

/**
 * CINEMATIC_EYE_HEIGHT_METERS is the height, in meters, the `cinematic` preset's eye flies above
 * the route's surface elevation.
 *
 * Grounded: high enough to read the terrain around the path, low enough that the trail does not
 * shrink to a thread. `generateCinematicPlan` adds it to the surface elevation at each travelling
 * keyframe before it derives the zoom, and `modeEyeHeightMeters.cinematic` is this constant, so a
 * consumer reproducing the preset's framing reads the height the preset flies at.
 */
export const CINEMATIC_EYE_HEIGHT_METERS = 260;

/**
 * POINT_ZOOM is the zoom a camera lands at on a point that names no extent, when the caller
 * names no zoom either: close enough to read the place, wide enough to keep its surroundings.
 *
 * One declaration for every surface that flies to a point: a search result with no bounds, a
 * zone opened on its anchor, a tool call that states a point and no zoom.
 *
 * @example
 * ```ts
 * import { POINT_ZOOM } from "@mountaya/elements/camera";
 *
 * declare const map: { flyTo(target: { center: [number, number]; zoom: number }): void };
 * declare const point: [number, number];
 *
 * map.flyTo({ center: point, zoom: POINT_ZOOM });
 * ```
 */
export const POINT_ZOOM = 13;

/**
 * DEFAULT_VIEWPORT_HEIGHT_PX is the canvas height, in CSS pixels, altitudeToZoom and
 * viewportGroundSpanMeters calibrate against when a caller does not pass the live
 * viewport. The perspective model scales zoom with the actual canvas height; this
 * nominal value keeps the model usable in a render-free context (a generator
 * running without a map). The track resolver's framing budget reads the same
 * nominal height, and so does a consumer that frames shots of its own with no canvas.
 */
export const DEFAULT_VIEWPORT_HEIGHT_PX = 800;

/**
 * FOV_ALTITUDE_FACTOR is `1 / (2 * tan(fov_v / 2))` for MapLibre's default
 * vertical field of view (~36.87°). Multiplying the viewport height in CSS pixels
 * by this factor gives the camera-to-screen distance in screen pixels the
 * perspective model derives zoom from. Re-derive only for a non-default FOV map.
 */
const FOV_ALTITUDE_FACTOR = 1.5;

/**
 * altitudeToZoom converts a camera eye altitude in meters to a MapLibre zoom
 * level, from MapLibre's perspective model: the camera's altitude projects to a
 * screen-pixel distance (viewport height times the FOV factor), and screen pixels
 * map to ground meters by the Web Mercator ground resolution
 * `metersPerPixel = (circumference * cos(lat)) / (tileSize * 2^zoom)`. Solving for
 * zoom gives `2^zoom = (altitudePx * circumference) / (tileSize * altitude)`.
 * `viewportHeightPx` is the live canvas height, so passing the real value yields
 * a zoom that matches what is on screen. A non-positive or non-finite altitude
 * returns a safe mid zoom; the result is clamped to a flight-appropriate [4, 16].
 *
 * @param altitudeMeters The eye's altitude above the ground it looks at, in meters.
 * @param latitude The latitude the ground resolution is read at, in degrees.
 * @param viewportHeightPx The canvas height in CSS pixels. Defaults to
 *   {@link DEFAULT_VIEWPORT_HEIGHT_PX}.
 */
export const altitudeToZoom = (
  altitudeMeters: number,
  latitude: number,
  viewportHeightPx: number = DEFAULT_VIEWPORT_HEIGHT_PX,
): number => {
  if (!Number.isFinite(altitudeMeters) || altitudeMeters <= 0) {
    return 12;
  }

  const circumference = EQUATORIAL_CIRCUMFERENCE_METERS * Math.cos(latitude * DEGREES_TO_RADIANS);
  const safeViewport =
    Number.isFinite(viewportHeightPx) && viewportHeightPx > 0
      ? viewportHeightPx
      : DEFAULT_VIEWPORT_HEIGHT_PX;
  const altitudePx = safeViewport * FOV_ALTITUDE_FACTOR;
  const z = Math.log2((altitudePx * circumference) / (TILE_SIZE_PX * altitudeMeters));
  if (!Number.isFinite(z)) {
    return 12;
  }

  return Math.min(16, Math.max(4, z));
};

/**
 * zoomToAltitude is the inverse of altitudeToZoom: it converts a MapLibre zoom
 * level back to the camera eye altitude in meters the perspective model places
 * the camera at. Solving the same relation for altitude gives
 * `altitude = (altitudePx * circumference) / (tileSize * 2^zoom)`, where
 * `altitudePx` is the viewport height in CSS pixels times the FOV factor and the
 * circumference is scaled by `cos(lat)` for the Web Mercator ground resolution.
 * `viewportHeightPx` is the live canvas height, so passing the real value yields
 * the altitude that matches what is on screen. A non-finite zoom returns a safe
 * mid altitude; the altitude is the clearance pass's working unit (it compares
 * eye heights against terrain), and altitudeToZoom clamps the value on the way
 * back to a zoom, so this returns the raw meters without its own clamp.
 *
 * @param zoom The MapLibre zoom level.
 * @param latitude The latitude the ground resolution is read at, in degrees.
 * @param viewportHeightPx The canvas height in CSS pixels. Defaults to
 *   {@link DEFAULT_VIEWPORT_HEIGHT_PX}.
 */
export const zoomToAltitude = (
  zoom: number,
  latitude: number,
  viewportHeightPx: number = DEFAULT_VIEWPORT_HEIGHT_PX,
): number => {
  if (!Number.isFinite(zoom)) {
    return 1_000;
  }

  const circumference = EQUATORIAL_CIRCUMFERENCE_METERS * Math.cos(latitude * DEGREES_TO_RADIANS);
  const safeViewport =
    Number.isFinite(viewportHeightPx) && viewportHeightPx > 0
      ? viewportHeightPx
      : DEFAULT_VIEWPORT_HEIGHT_PX;
  const altitudePx = safeViewport * FOV_ALTITUDE_FACTOR;
  const altitude = (altitudePx * circumference) / (TILE_SIZE_PX * 2 ** zoom);
  if (!Number.isFinite(altitude) || altitude <= 0) {
    return 1_000;
  }

  return altitude;
};

/**
 * viewportGroundSpanMeters returns the ground distance in meters the full
 * viewport height covers at a zoom and latitude: the viewport height in pixels
 * times the per-pixel ground resolution. It is the scale the athlete-framing
 * budget is expressed against (a lead or an off-centre offset is a fraction of
 * this span), so the framing reads the same on screen regardless of the zoom the
 * flight is at. A non-positive or non-finite height falls back to the nominal.
 *
 * @param viewportHeightPx The canvas height in CSS pixels. Defaults to
 *   {@link DEFAULT_VIEWPORT_HEIGHT_PX}, the render-free nominal height, so the value is
 *   usable without a live canvas.
 */
export const viewportGroundSpanMeters = (
  zoom: number,
  latitude: number,
  viewportHeightPx: number = DEFAULT_VIEWPORT_HEIGHT_PX,
): number => {
  const safeViewport =
    Number.isFinite(viewportHeightPx) && viewportHeightPx > 0
      ? viewportHeightPx
      : DEFAULT_VIEWPORT_HEIGHT_PX;

  return safeViewport * groundMetersPerPixel(zoom, latitude);
};

// Published from here, where a camera turns a zoom into ground, and declared in
// `geo/rules/webMercator.ts` beside the sphere it resolves pixels on, so a framing in `geo`
// reaches it without the camera.
export { groundMetersPerPixel } from "../../geo/rules/webMercator.js";

/**
 * ZoomLimitReached is which end of its zoom window a camera stands at: the ceiling, the floor, both
 * (a window of one zoom), or neither.
 */
export type ZoomLimitReached = "both" | "ceiling" | "floor" | "none";

/**
 * zoomLimitReached answers which end of its zoom window a camera stands at.
 *
 * The camera stands at the ceiling at it or above it and at the floor at it or below it, the zoom
 * read unrounded, so a camera a fraction under the ceiling stands at neither end. A renderer holds
 * its camera within the window, and a camera found past an end stands at that end.
 *
 * @param zoom The camera's zoom.
 * @param window The zoom window the camera is held to, its lowest zoom and its highest.
 *
 * @example
 * ```ts
 * import { zoomLimitReached } from "@mountaya/elements/camera";
 *
 * zoomLimitReached(14, { max: 14, min: 10 }); // "ceiling"
 * zoomLimitReached(12, { max: 12, min: 12 }); // "both"
 * ```
 */
export const zoomLimitReached = (
  zoom: number,
  window: { readonly max: number; readonly min: number },
): ZoomLimitReached => {
  const atCeiling = zoom >= window.max;
  const atFloor = zoom <= window.min;
  if (atCeiling && atFloor) {
    return "both";
  }

  return atCeiling ? "ceiling" : atFloor ? "floor" : "none";
};

/**
 * zoomControlsDisabled names the zoom controls disabled at each end a camera stands at: zoom in at
 * the ceiling, zoom out at the floor, and both in a window of one zoom. A control is disabled there
 * whoever answers its press, the map or a handler that takes the press over, since either would
 * move the camera nowhere.
 */
export const zoomControlsDisabled: Readonly<
  Record<ZoomLimitReached, readonly ("zoom-in" | "zoom-out")[]>
> = {
  both: ["zoom-in", "zoom-out"],
  ceiling: ["zoom-in"],
  floor: ["zoom-out"],
  none: [],
};
