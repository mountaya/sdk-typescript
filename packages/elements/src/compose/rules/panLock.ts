/**
 * A pan lock written as a `BoundingBox`, read into the box the renderer's `setMaxBounds` takes.
 *
 * One rule for every surface of this package that locks a camera to a box: `MountayaMap` reads
 * its lock through it, and so does the map double of `./testing`, so one box reaches the
 * renderer with the same edges, and is refused in the same words, whichever of them writes it.
 */

import type { LngLatBoundsLike } from "maplibre-gl";

import {
  maxBoundsLongitudes,
  normalizeBoundingBox,
  refuseMaxBoundsWithNoArea,
} from "../../geo/rules/camera.js";
import type { BoundingBox } from "../../geo/rules/types.js";

/**
 * The whole world, as `normalizeBoundingBox` writes every box a turn or more wide:
 * `[-180, s, 180, n]`.
 *
 * MapLibre wraps both longitude edges of a pan lock into one world before it measures the lock,
 * so the edges of this one meet, and `setMaxBounds` throws a TypeError from inside its transform
 * rather than locking anything. {@link wholeWorldLongitudes} recognizes it by these two edges.
 */
const WHOLE_WORLD = normalizeBoundingBox([
  Number.NEGATIVE_INFINITY,
  0,
  Number.POSITIVE_INFINITY,
  0,
]);

/**
 * isBoundingBox tells a `BoundingBox`, `[west, south, east, north]`, from the other shapes
 * MapLibre takes for bounds, whose pair form holds two points rather than four numbers.
 */
export const isBoundingBox = (bounds: BoundingBox | LngLatBoundsLike): bounds is BoundingBox =>
  Array.isArray(bounds) && bounds.length === 4 && bounds.every((n) => typeof n === "number");

/**
 * wholeWorldLongitudes answers the longitude edges `setMaxBounds` takes for a pan lock whose west
 * and east edges, in that order, are a turn or more apart: the whole world a hair under a turn
 * wide, centred on the lock, as {@link maxBoundsLongitudes} writes it. A narrower lock answers
 * null, and MapLibre takes it as it is.
 */
export const wholeWorldLongitudes = (west: number, east: number): [number, number] | null => {
  const [canonicalWest, , canonicalEast] = normalizeBoundingBox([west, 0, east, 0]);
  if (canonicalWest !== WHOLE_WORLD[0] || canonicalEast !== WHOLE_WORLD[2]) {
    return null;
  }

  return maxBoundsLongitudes(west, east);
};

/**
 * readBoxLock reads a pan lock written as a `BoundingBox` into the box `setMaxBounds` takes.
 *
 * The box is read in canonical form ({@link normalizeBoundingBox}), so one drawn from its
 * north-east corner is the box between its corners, and one that crosses the antimeridian keeps
 * its east edge past 180. A box a turn or more wide becomes the whole world a hair under a turn
 * wide, centred on the box ({@link wholeWorldLongitudes}), its latitudes kept.
 *
 * @param bounds The lock as the caller wrote it, which is also what a refusal quotes.
 * @returns The lock to hand the renderer.
 * @throws `MountayaElementsError` for a box with an edge at no finite coordinate, no width or
 *   no height ({@link refuseMaxBoundsWithNoArea}).
 */
export const readBoxLock = (bounds: BoundingBox): BoundingBox => {
  const [a, , c] = bounds;
  const box = normalizeBoundingBox(bounds);
  const [, south, , north] = box;
  const world = wholeWorldLongitudes(Math.min(a, c), Math.max(a, c));
  const lock: BoundingBox = world === null ? box : [world[0], south, world[1], north];
  refuseMaxBoundsWithNoArea(lock, bounds);

  return lock;
};
