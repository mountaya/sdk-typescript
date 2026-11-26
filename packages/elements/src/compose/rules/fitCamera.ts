/**
 * Where a fit lands on a map: the camera the contract's fit computes, on the canvas the renderer
 * draws.
 *
 * MapLibre GL JS frames a box itself, and measures the shift an uneven padding gives the centre at
 * the zoom it computes before its zoom window holds that zoom. A fit past the window's floor, or
 * under a fit ceiling above the window's, then lands its centre away from the camera
 * `cameraForBounds` states, which is where every SDK lands it. So a map computes that camera and
 * flies there, as MapLibre flies its own fit, and reads here the one input only the renderer holds.
 */

import type { Map as MapLibreMap } from "maplibre-gl";

import {
  type BoundsCamera,
  type BoundsCameraOptions,
  cameraForBounds,
} from "../../camera/rules/fit.js";
import type { BoundingBox } from "../../geo/rules/types.js";

/**
 * The canvas MapLibre lays a map out on when its container lays out at none, `[width, height]` in
 * CSS pixels: MapLibre's own, so a map in a frame nobody shows yet frames as MapLibre would.
 */
const UNLAID_CANVAS_PX = [400, 300] as const;

/**
 * fitCameraOn answers the camera a fit of a box lands on, on a map: `cameraForBounds` over the
 * canvas MapLibre measures its own fit on.
 *
 * That canvas is the map's container in whole CSS pixels, read as MapLibre reads it each time it
 * resizes the canvas. MapLibre resizes behind an observer of the container, so a fit asked while
 * a resize waits for it frames the canvas the map is resizing to.
 *
 * @param map The map the box is framed on.
 * @param box The box, `[west, south, east, north]` in canonical form.
 * @param options The padding, the ceiling and the zoom window the fit frames with.
 * @returns The camera, or null where the padding leaves the canvas no room to frame anything in.
 */
export const fitCameraOn = (
  map: MapLibreMap,
  box: BoundingBox,
  options: Omit<BoundsCameraOptions, "canvas">,
): BoundsCamera | null => {
  const { clientHeight, clientWidth } = map.getContainer();

  return cameraForBounds(box, {
    ...options,
    canvas: [
      Math.floor(clientWidth) || UNLAID_CANVAS_PX[0],
      Math.floor(clientHeight) || UNLAID_CANVAS_PX[1],
    ],
  });
};
