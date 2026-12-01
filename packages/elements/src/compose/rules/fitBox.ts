/**
 * The box a fit frames, read from every shape a caller may write one in.
 *
 * MapLibre refuses a box that is none with an `Error` that names no call, whether from inside its
 * `LngLatBounds` or from the flight to the camera a box with no number in it was computed into. So
 * a box is read here before anything moves, and each of those leaves as the one refusal the fits of
 * every Mountaya SDK give (`map.camera.fit-options`).
 */

import type { LngLatBoundsLike } from "maplibre-gl";
import * as maplibregl from "maplibre-gl";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { normalizeBoundingBox } from "../../geo/rules/camera.js";
import type { BoundingBox } from "../../geo/rules/types.js";
import { quoteBounds } from "./maxBounds.js";
import { isBoundingBox } from "./panLock.js";

/**
 * edgesOf reads bounds in one of MapLibre's own shapes by their corners, as MapLibre's own fit
 * reads them: a south-west corner east of the north-east one crosses the antimeridian.
 *
 * @throws What MapLibre throws for bounds it cannot read.
 */
const edgesOf = (bounds: LngLatBoundsLike): BoundingBox => {
  const corners = maplibregl.LngLatBounds.convert(bounds).adjustAntiMeridian();

  return [corners.getWest(), corners.getSouth(), corners.getEast(), corners.getNorth()];
};

/**
 * readFitBox reads the box a fit is asked to frame into the canonical
 * `[west, south, east, north]` the contract's fit reads.
 *
 * A `BoundingBox` is normalized: one drawn from its north-east corner arrives inverted on both
 * axes, and read as written it would frame the complement, which looks like the camera flying
 * to the other side of the world. Any other shape is read by its corners ({@link edgesOf}) and
 * normalized after. Either way a box across the line keeps its east edge past 180, which is how
 * it is framed across the line rather than up to it.
 *
 * @param bounds The box as the caller wrote it.
 * @param operation The call it was handed to, which a refusal names first.
 * @returns The box in canonical form, its four edges finite.
 * @throws {MountayaElementsError} When the box, in canonical form, is not four finite numbers.
 */
export const readFitBox = (
  bounds: BoundingBox | LngLatBoundsLike,
  operation: string,
): BoundingBox => {
  let box: BoundingBox | null = null;
  let cause: unknown;
  try {
    box = normalizeBoundingBox(isBoundingBox(bounds) ? bounds : edgesOf(bounds));
  } catch (refused) {
    cause = refused;
  }

  if (box === null || !box.every((edge) => Number.isFinite(edge))) {
    throw new MountayaElementsError(
      `${operation}: bounds is ${quoteBounds(bounds)}; pass [west, south, east, north] in degrees, ` +
        "each a finite number, or another shape MapLibre takes for bounds.",
      cause === undefined ? undefined : { cause },
    );
  }

  return box;
};
