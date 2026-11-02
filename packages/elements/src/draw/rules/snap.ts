import type { Position } from "geojson";

import { projectPointToSegmentPx, sqDist } from "./screenSpace.js";

/**
 * SNAP_THRESHOLD_PX is the screen-space magnet radius the waypoint engine
 * snaps within. A constant 40px gives a comfortable target at every zoom
 * (zooming in tightens the meters-per-pixel naturally, so the magnet shrinks
 * in geographic terms exactly when the user is being precise).
 */
export const SNAP_THRESHOLD_PX = 40;

/**
 * SnapMap is the structural subset of the MapLibre `Map` the snap helper
 * drives. Modelling the dependency structurally means tests can pass a tiny
 * fake (the production impl satisfies the same shape) and the helper never
 * leaks the SDK type past the map quarantine.
 */
export interface SnapMap {
  project: (lngLat: { lat: number; lng: number }) => { x: number; y: number };
  unproject: (point: [number, number]) => { lat: number; lng: number };
}

/**
 * SnapInput names the magnet's runtime parameters: the live map (for screen-
 * space projection), the cursor's geographic position, the candidate
 * LineString geometries to snap onto, and the screen-space threshold in
 * pixels. Segments is an immutable list of LineString coordinate arrays — the
 * studio injects the active itinerary's segment geometries, so the magnet
 * locks onto the itinerary the user is editing and ignores every other
 * itinerary's lines.
 */
export interface SnapInput {
  lngLat: Position;
  map: SnapMap;
  segments: readonly Position[][];
  thresholdPx: number;
}

/**
 * SnapResult names the magnet's outcome: the (possibly snapped) lng/lat the
 * caller should use and a discriminator flagging whether a snap happened. The
 * caller (the point engine) reads `snapped` to decide whether to render the
 * marker on the segment (snapped) or under the raw cursor (free).
 */
export interface SnapResult {
  lngLat: Position;
  snapped: boolean;
}

/**
 * snapToActiveSegments projects the cursor's geographic position into screen
 * space, finds the closest point on any of the candidate segments in screen
 * space, and — if the screen distance is within the threshold — unprojects the
 * snapped pixel back to a geographic coordinate. The screen-space frame means
 * the threshold reads identically at every zoom level: zooming in tightens the
 * geographic magnet without the caller needing to convert pixels↔meters.
 *
 * Behaviour at the corner cases:
 * - An empty `segments` list (no active itinerary, or the active itinerary has
 *   no segments) returns the input verbatim with `snapped: false`.
 * - A degenerate single-vertex line is unsnappable: a segment needs two
 *   coordinates to define an edge to project onto.
 * - The threshold is a hard bound — a point exactly at threshold-squared is
 *   admitted (the `>` comparison), the next pixel out is rejected.
 *
 * The helper is pure: no map state is mutated, no listener is attached.
 */
export const snapToActiveSegments = ({
  lngLat,
  map,
  segments,
  thresholdPx,
}: SnapInput): SnapResult => {
  // Short-circuit on an empty candidate list — the magnet has nothing to read
  // against, so the cursor's geographic position rides through verbatim.
  // Calling project/unproject for nothing would also crash a test harness
  // that supplies a map without the projection seam.
  if (segments.length === 0) {
    return { lngLat, snapped: false };
  }

  const cursorPx = map.project({ lat: lngLat[1] ?? 0, lng: lngLat[0] ?? 0 });

  let bestDistSq = Number.POSITIVE_INFINITY;
  let bestPx: { x: number; y: number } | null = null;

  for (const line of segments) {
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
      }
    }
  }

  if (bestPx === null || bestDistSq > thresholdPx * thresholdPx) {
    return { lngLat, snapped: false };
  }

  const snapped = map.unproject([bestPx.x, bestPx.y]);

  return { lngLat: [snapped.lng, snapped.lat], snapped: true };
};
