import type { Position } from "geojson";

import { wrapLongitudePastRange } from "../../geo/rules/longitude.js";
import { type Pixel, projectPointToSegmentPx, sqDist } from "./screenSpace.js";

/**
 * COORDINATE_PRECISION bounds a written coordinate to nine decimal places
 * (~0.1mm at the equator), the precision TerraDraw's updateFeatureGeometry
 * accepts before it throws "Feature has coordinates with excessive precision"
 * (its default coordinatePrecision). It mirrors `SEED_COORDINATE_PRECISION` /
 * `clampSeedPoint` in `@mountaya/studio` (`segments/rules/engine.ts`), and it is spelled
 * locally rather than imported because this package must not depend on the one above it —
 * the renderer is what a studio is built ON. A stored seed arrives pre-clamped by those
 * rules; this clamps every coordinate the freehand engine writes interactively — a
 * raw click lng/lat, or a spliced foot read back from map.unproject's 13-16 dp
 * doubles — to the same bound so a live-map write never trips that precision throw.
 */
const COORDINATE_PRECISION = 9;

/**
 * clampCoordinatePrecision rounds a [lng, lat] to {@link COORDINATE_PRECISION}
 * decimal places, the renderer-side twin of `@mountaya/studio`'s clampSeedPoint. Every
 * interactively written coordinate passes through it so a segment reshape writes
 * the same 9-dp shape a seeded one does and TerraDraw never rejects a live-map
 * write for excessive precision. A missing ordinate substitutes zero, matching
 * clampSeedPoint.
 */
export const clampCoordinatePrecision = (position: Position): [number, number] => {
  const factor = 10 ** COORDINATE_PRECISION;

  return [
    Math.round((position[0] ?? 0) * factor) / factor,
    Math.round((position[1] ?? 0) * factor) / factor,
  ];
};

/**
 * pointerPosition answers the position a pointer event names, as TerraDraw holds one: its
 * longitude within [-180, 180] and both ordinates at {@link COORDINATE_PRECISION} decimals.
 *
 * A map panned across the antimeridian keeps counting, so a pointer over a copy of the world
 * carries a longitude past 180 (190 for the meridian at -170), and TerraDraw refuses a write
 * that holds one. The meridian is the same one on every copy, so it is written as the range
 * names it. A longitude already in the range is kept as it is, 180 included.
 *
 * @param lngLat The event's position, in degrees.
 */
export const pointerPosition = (lngLat: {
  readonly lat: number;
  readonly lng: number;
}): [number, number] => clampCoordinatePrecision([wrapLongitudePastRange(lngLat.lng), lngLat.lat]);

/**
 * InsertVertexMap is the structural subset of the MapLibre `Map` the insert
 * helper drives. Modelling the dependency structurally lets tests pass a
 * tiny fake and keeps the helper from leaking the SDK type past the map
 * quarantine.
 */
interface InsertVertexMap {
  project: (lngLat: { lat: number; lng: number }) => Pixel;
  unproject: (point: [number, number]) => { lat: number; lng: number };
}

/**
 * InsertVertexInput names the mid-edge insertion's runtime parameters: the
 * live map (for screen-space projection), the cursor's geographic position,
 * the existing line vertices to evaluate, and the screen-space threshold in
 * pixels. The line is read fresh each call — never cached — so a click
 * always evaluates against the latest geometry.
 */
interface InsertVertexInput {
  line: readonly Position[];
  lngLat: Position;
  map: InsertVertexMap;
  thresholdPx: number;
}

/**
 * InsertVertexResult names the helper's outcome on a hit: the index the new
 * vertex should be spliced at (the edge's end-vertex position, so a splice
 * (index, 0, lngLat) pushes the new vertex into the right slot) and the
 * geographic coordinate the click projects onto. `null` from the helper
 * means no edge sits within threshold — the caller falls through to the
 * native TerraDraw append.
 */
interface InsertVertexResult {
  index: number;
  lngLat: Position;
}

/**
 * nearestEdgeInsertion finds the closest edge of `line` to the cursor in
 * screen space; if any edge sits within `thresholdPx` pixels of the cursor,
 * it returns the splice index + the geographic foot of the perpendicular,
 * otherwise it returns null. Same screen-space frame the magnet snap uses,
 * so the threshold reads identically at every zoom.
 *
 * Behaviour at the corner cases:
 * - A line with fewer than two vertices defines no edge to insert onto, so
 *   the result is always null (the caller appends a tail vertex as usual).
 * - A degenerate zero-length edge (two coincident vertices) is admitted but
 *   collapses to the shared endpoint; the threshold check still applies.
 * - The threshold is a hard bound — a click exactly at threshold-squared is
 *   admitted (the `>` comparison), the next pixel out is rejected.
 *
 * The helper is pure: no map state is mutated, no listener is attached.
 */
export const nearestEdgeInsertion = ({
  line,
  lngLat,
  map,
  thresholdPx,
}: InsertVertexInput): InsertVertexResult | null => {
  // A single vertex (or none) defines no edge to project onto, so the
  // helper short-circuits — the caller falls through to TerraDraw's native
  // click-to-append behaviour for that case.
  if (line.length < 2) {
    return null;
  }

  const cursorPx = map.project({ lat: lngLat[1] ?? 0, lng: lngLat[0] ?? 0 });

  let bestDistSq = Number.POSITIVE_INFINITY;
  let bestPx: Pixel | null = null;
  let bestIndex = -1;

  for (let i = 1; i < line.length; i++) {
    const prev = line[i - 1];
    const next = line[i];
    if (!prev || !next) {
      continue;
    }

    const a = map.project({ lat: prev[1] ?? 0, lng: prev[0] ?? 0 });
    const b = map.project({ lat: next[1] ?? 0, lng: next[0] ?? 0 });
    const projected = projectPointToSegmentPx(cursorPx, a, b);
    const distSq = sqDist(cursorPx, projected);

    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestPx = projected;
      bestIndex = i;
    }
  }

  if (bestPx === null || bestDistSq > thresholdPx * thresholdPx) {
    return null;
  }

  const snapped = map.unproject([bestPx.x, bestPx.y]);

  // Clamp the projected foot to the write precision: map.unproject returns
  // 13-16 dp doubles, and feeding those straight into updateFeatureGeometry
  // trips TerraDraw's excessive-precision throw on a live map.
  return { index: bestIndex, lngLat: clampCoordinatePrecision([snapped.lng, snapped.lat]) };
};

/**
 * VertexDistanceInput names nearestVertexDistancePx's runtime parameters: the
 * live map (for screen-space projection), the cursor's geographic position, and
 * the existing line whose vertices the cursor is measured against. Modelled the
 * same structural way as InsertVertexInput so both helpers drive a real map or a
 * test fake interchangeably.
 */
interface VertexDistanceInput {
  line: readonly Position[];
  lngLat: Position;
  map: InsertVertexMap;
}

/**
 * NearestVertex names the closest existing vertex to a cursor: its screen-space
 * distance in pixels and its index in the line. `index` is -1 exactly when
 * `distancePx` is Infinity (an empty line — nothing to be near), so a caller that
 * only guards on the radius can ignore it.
 */
interface NearestVertex {
  distancePx: number;
  index: number;
}

/**
 * nearestVertex returns the CLOSEST existing vertex of `line` to the cursor — its
 * screen-space distance in pixels and its index — or `{distancePx: Infinity,
 * index: -1}` when the line has no vertex. The freehand click grammar reads it
 * twice over: the distance decides whether a click landed on a handle at all, and
 * the index names WHICH handle, so a click there can raise the ask-the-user prompt
 * for that exact via. Same screen-space frame the edge insertion + magnet snap
 * use, so the radius reads identically at every zoom.
 *
 * The helper is pure: no map state is mutated, no listener is attached.
 */
export const nearestVertex = ({ line, lngLat, map }: VertexDistanceInput): NearestVertex => {
  // With no vertex there is nothing to be near, so the guard never fires — the
  // caller's first-click create path runs. Projecting for an empty line would also
  // waste a round-trip through the map seam.
  if (line.length === 0) {
    return { distancePx: Number.POSITIVE_INFINITY, index: -1 };
  }

  const cursorPx = map.project({ lat: lngLat[1] ?? 0, lng: lngLat[0] ?? 0 });

  let bestDistSq = Number.POSITIVE_INFINITY;
  let bestIndex = -1;
  for (const [index, vertex] of line.entries()) {
    if (!vertex) {
      continue;
    }

    const vertexPx = map.project({ lat: vertex[1] ?? 0, lng: vertex[0] ?? 0 });
    const distSq = sqDist(cursorPx, vertexPx);
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestIndex = index;
    }
  }

  return { distancePx: Math.sqrt(bestDistSq), index: bestIndex };
};

/**
 * nearestVertexDistancePx is the distance-only read of {@link nearestVertex}, for
 * a caller that guards on the snap radius and does not care which vertex matched.
 */
export const nearestVertexDistancePx = (input: VertexDistanceInput): number =>
  nearestVertex(input).distancePx;
