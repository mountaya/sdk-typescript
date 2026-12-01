/**
 * A pan lock written in one of MapLibre's own shapes, or as a `BoundingBox`, read into the lock
 * the renderer's `setMaxBounds` takes, and refused in words that quote the lock as written.
 *
 * Apart from `panLock.ts`, which reads a box alone and names no renderer at run time: a lock in
 * one of MapLibre's shapes is read the way MapLibre reads it, through its own `LngLatBounds`, so
 * this module loads the renderer.
 */

import type { LngLatBoundsLike } from "maplibre-gl";
import * as maplibregl from "maplibre-gl";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { printValue } from "../../errors/rules/print.js";
import { refuseMaxBoundsWithNoArea } from "../../geo/rules/camera.js";
import type { BoundingBox } from "../../geo/rules/types.js";
import { isBoundingBox, readBoxLock, wholeWorldLongitudes } from "./panLock.js";

/**
 * The four edges of a pan lock, in the order `setMaxBounds` reads a box. An east edge west of the
 * west edge is a lock across the antimeridian, which is how MapLibre reads a pair of corners
 * written that way.
 */
type LockEdges = readonly [west: number, south: number, east: number, north: number];

/**
 * quoteBounds writes bounds the way a refusal quotes them: the value the caller wrote, as
 * {@link printValue} writes it, and an `LngLatBounds` as its two corners.
 *
 * An `LngLatBounds` that holds no corner is quoted as the expression that builds one,
 * `new LngLatBounds()`. It has no corners to write, and its own `toArray` throws.
 */
export const quoteBounds = (written: BoundingBox | LngLatBoundsLike): string => {
  if (!(written instanceof maplibregl.LngLatBounds)) {
    return printValue(written);
  }

  return written.isEmpty() ? "new LngLatBounds()" : printValue(written.toArray());
};

/**
 * readLockEdges reads a pan lock in one of MapLibre's own shapes into its four edges, as
 * `LngLatBounds.convert` reads it, and throws when MapLibre cannot read it.
 *
 * MapLibre refuses a corner holding NaN and a latitude past a pole from inside its `LngLat`, with
 * an `Error` that names no option. The refusal here quotes the lock and carries MapLibre's own
 * sentence, with its error as the `cause`.
 *
 * @param written The lock as the caller wrote it.
 * @returns The lock's west, south, east and north edges.
 * @throws {MountayaElementsError} When MapLibre cannot read the lock.
 */
const readLockEdges = (written: LngLatBoundsLike): LockEdges => {
  try {
    const lock = maplibregl.LngLatBounds.convert(written);

    return [lock.getWest(), lock.getSouth(), lock.getEast(), lock.getNorth()];
  } catch (cause) {
    const said = cause instanceof Error ? ` (MapLibre: ${cause.message})` : "";

    throw new MountayaElementsError(
      `The maxBounds ${quoteBounds(written)} cannot be read as a pan lock${said}. Pass bounds ` +
        "MapLibre reads, or null to lift the lock.",
      { cause },
    );
  }
};

/**
 * refuseLockWithNoArea throws for a pan lock that encloses no area: one with an edge at no
 * finite coordinate, one with no width, and one with no height.
 *
 * The refusal itself is {@link refuseMaxBoundsWithNoArea}, the rule the editor's client refuses a
 * lock through too, so one lock is refused in the same words by both. This adds the one thing
 * that rule cannot read: the quote of a lock written in one of MapLibre's own shapes
 * ({@link quoteBounds}). A lock a turn or more wide never arrives here with its edges on one
 * meridian: {@link wholeWorldLongitudes} has already written it a hair under a turn.
 *
 * @param edges The lock's edges as they are about to be handed to MapLibre.
 * @param written The lock as the caller wrote it, which is what the refusal quotes.
 * @throws {MountayaElementsError} When the lock has an edge at no finite coordinate, no width or
 *   no height.
 */
const refuseLockWithNoArea = (edges: LockEdges, written: BoundingBox | LngLatBoundsLike): void =>
  refuseMaxBoundsWithNoArea(edges, isBoundingBox(written) ? written : quoteBounds(written));

/**
 * readMaxBounds writes a pan lock as `setMaxBounds` takes it. A `BoundingBox` is read by the one
 * rule a box lock is read by ({@link readBoxLock}), in canonical form, as `MountayaMap.fitBounds`
 * frames it. Any other shape is read as MapLibre reads it (`LngLatBounds.convert`), corners in the
 * order they are written, so a pair whose west corner lies east of its east corner is a lock across
 * the antimeridian and is handed over untouched.
 *
 * A lock a turn or more wide, of either kind, becomes the whole world as
 * `maxBoundsLongitudes` writes it, a hair under a turn wide and centred on the lock
 * ({@link wholeWorldLongitudes}), so the seam sits opposite what the lock is about. Its
 * latitudes stay as the lock has them: only the longitudes are rewritten.
 *
 * @throws {MountayaElementsError} When MapLibre cannot read the lock ({@link readLockEdges}),
 *   and when the lock has an edge at no finite coordinate, no width or no height
 *   ({@link refuseLockWithNoArea}).
 */
export const readMaxBounds = (bounds: BoundingBox | LngLatBoundsLike): LngLatBoundsLike => {
  if (isBoundingBox(bounds)) {
    return readBoxLock(bounds);
  }

  const [west, south, east, north] = readLockEdges(bounds);
  const world = west <= east ? wholeWorldLongitudes(west, east) : null;
  if (world === null) {
    refuseLockWithNoArea([west, south, east, north], bounds);

    return bounds;
  }

  const lock: BoundingBox = [world[0], south, world[1], north];
  refuseLockWithNoArea(lock, bounds);

  return lock;
};
