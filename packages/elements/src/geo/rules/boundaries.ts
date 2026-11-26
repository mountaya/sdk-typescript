import type { Boundaries } from "@mountaya/client";

import { LONGITUDE_LIMIT, wrapLongitude } from "./longitude.js";
import type { BoundingBox } from "./types.js";

/**
 * The safety-rule boundary seam: where the wire's boundary box meets the camera's.
 *
 * A `Boundaries` is the shape an embedded studio's safety rules carry (the region a publisher
 * confines a map to), and it is part of the public contract, generated from the description
 * like every other wire shape. The camera speaks `BoundingBox`. They are the same four numbers
 * in the same order and still two distinct types, so the conversion is a named seam rather than
 * an assignment: one is the generated wire shape and one is this package's own.
 */

/**
 * boundaryToBoundingBox reads a safety-rule boundary box as the `BoundingBox` every fit/constrain
 * command speaks.
 *
 * The wire's `[minLongitude, minLatitude, maxLongitude, maxLatitude]` and the camera's
 * `[west, south, east, north]` are the same four numbers in the same order, so this copies
 * rather than reshapes. It stays a named seam because the two are distinct types (one is the
 * generated wire shape, one is this package's own), and because the copy is a box the caller
 * owns rather than an alias into a cached array, which a boundary editor hands on to component
 * state and to the draw engine.
 *
 * @param bbox The boundary's box, as the wire carries it.
 * @returns A new `[west, south, east, north]` box holding the same four numbers.
 */
export const boundaryToBoundingBox = (bbox: Boundaries["bbox"]): BoundingBox => [
  bbox[0],
  bbox[1],
  bbox[2],
  bbox[3],
];

/**
 * boundingBoxToBoundary is the inverse of {@link boundaryToBoundingBox}: it reads a
 * `[west, south, east, north]` `BoundingBox`, the vocabulary every camera and draw seam
 * speaks, back as the safety-rule wire box. The two directions side by side are the one place
 * the wire shape and the camera shape meet, and the one place to change if they diverge.
 *
 * @param bounds The box to write.
 * @returns A new wire box holding the same four numbers.
 */
export const boundingBoxToBoundary = (bounds: BoundingBox): Boundaries["bbox"] => [
  bounds[0],
  bounds[1],
  bounds[2],
  bounds[3],
];

/**
 * selectBoundary picks the boundary whose bbox contains the given center, else
 * the first boundary. Returns null when there are no boundaries to choose from,
 * which the caller reads as "no max-bounds constraint".
 *
 * The center's longitude is read as an angle, and so are a boundary's edges. A map panned across
 * the antimeridian reports 202.5 for the meridian a box writes as -157.5, and a box across the
 * line is written with its east edge past 180, or with its west edge below -180, while a center
 * inside it is written on either side. So a boundary contains the center when the center's
 * meridian lies between its edges going east from the west one, however many turns the center
 * and the edges are written apart. A center already between the edges is compared as written,
 * digit for digit, so a center on an edge stays inside.
 *
 * @param boundaries The boundaries to choose from, in the order the organization lists them.
 * @param center The `[lng, lat]` center, in degrees.
 * @returns The first boundary that contains the center, else the first boundary, else null. A
 * center that names no point (a `NaN` or an infinite coordinate) is contained by none, and a box
 * that is not four numbers holds nothing.
 */
export const selectBoundary = (
  boundaries: readonly Boundaries[],
  center: readonly [number, number],
): Boundaries | null => {
  if (boundaries.length === 0) {
    return null;
  }

  const [lng, lat] = center;
  const containing = boundaries.find((boundary) => {
    // Typed as four numbers, and still whatever the wire held: the first four of five would read
    // as a box.
    if (boundary.bbox.length !== 4) {
      return false;
    }

    const [minLng, minLat, maxLng, maxLat] = boundary.bbox;
    if (!(lat >= minLat && lat <= maxLat)) {
      return false;
    }

    if (lng >= minLng && lng <= maxLng) {
      return true;
    }

    // How far east of the west edge the center's meridian lies, within [0, 360): inside the box
    // when that is no farther than the box is wide.
    const eastOfWestEdge = wrapLongitude(lng - minLng - LONGITUDE_LIMIT) + LONGITUDE_LIMIT;

    return eastOfWestEdge <= maxLng - minLng;
  });

  return containing ?? boundaries[0] ?? null;
};
