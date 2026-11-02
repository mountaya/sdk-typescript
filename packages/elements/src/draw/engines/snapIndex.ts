import type { Position } from "geojson";

import { type Pixel, projectPointToSegmentPx, sqDist } from "../rules/screenSpace.js";
import type { SnapInput, SnapMap, SnapResult } from "../rules/snap.js";

/**
 * CachedLine holds one segment's screen-space projection, computed once per
 * camera and reused across every cursor query until the cache invalidates.
 *
 * `pixels` interleaves each coordinate's projected `x, y` (index `2*i` and
 * `2*i + 1`) so the hot query loop walks a flat typed array rather than an
 * array of `{x, y}` objects. `valid` marks per-coordinate whether that
 * coordinate projected from a usable (non-nullish) Position: the build skips
 * projecting a nullish coordinate, and the query only forms an edge between
 * indices `i - 1` and `i` when BOTH are valid. That preserves the snap
 * helper's hole semantics exactly: a missing coordinate severs the line at
 * that point and is never bridged into a spanning edge.
 *
 * `bbox` is the screen-space axis-aligned bounds of this line's valid pixels;
 * the query inflates it by the threshold and skips the line outright when the
 * cursor falls outside, sparing the per-edge math for every off-screen or
 * far-away line. A line with fewer than two valid pixels carries no edge and
 * `hasBbox` is false, so it is unsnappable and culled before the loop.
 */
interface CachedLine {
  bbox: { maxX: number; maxY: number; minX: number; minY: number };
  hasBbox: boolean;
  pixels: Float64Array;
  valid: Uint8Array;
}

/**
 * ScreenSpaceSnapIndex caches the screen-space projection of the active
 * itinerary's segment geometries so the waypoint magnet does not re-project
 * every coordinate of every segment on every animation frame. The cost model
 * is the whole point: building the cache projects each coordinate once; each
 * subsequent {@link snap} query projects only the cursor (and unprojects once
 * on a hit). Steady state is therefore O(1) projections per frame plus pure
 * pixel math, where the un-cached helper was O(coordinates) projections per
 * frame. Worst case (a camera animating so the key changes every frame)
 * rebuilds every frame and matches the un-cached cost exactly, never worse.
 *
 * The index is SDK-free: it only ever sees the structural {@link SnapMap}
 * (project/unproject) and plain coordinate data, so it stays inside the map
 * quarantine and is driven by a tiny fake in tests.
 *
 * Immutability assumption: the inner coordinate arrays passed as
 * `segments[i]` must never be mutated in place. The cache keys its per-line
 * validity on the array REFERENCE, so an in-place edit to a cached line's
 * coordinates would not be detected and the cache would serve stale pixels.
 * The studio injects immutable store geometry, which satisfies this; a real
 * geometry change swaps the array reference and the per-line ref compare
 * picks it up.
 */
export class ScreenSpaceSnapIndex {
  // The camera key the cached projection was built under. A query whose key
  // differs has a different projection, so the cache is rebuilt. Null until
  // the first build.
  private cachedCameraKey: string | null = null;
  // The per-line coordinate-array references the cache was built from, held so
  // swapping ONE line's geometry (an immutable store edit) rebuilds while the
  // studio re-wrapping the same inner refs in a fresh outer array does not. The
  // outer array's own identity is deliberately NOT tracked: the studio sync
  // effect mints a fresh outer array on unrelated dependency changes, and the
  // per-line ref + length compare fully captures whether the geometry changed,
  // so keying on the wrapper would force a pointless reprojection on every such
  // re-wrap.
  private cachedLineRefs: readonly Position[][] = [];
  // The built per-line screen-space projection, parallel to cachedLineRefs.
  private cachedLines: CachedLine[] = [];

  /**
   * snap returns the cursor's (possibly snapped) lng/lat plus a `snapped`
   * discriminator, matching {@link snapToActiveSegments} byte-for-byte across
   * its corner cases (empty segments, single-vertex lines, nullish-coordinate
   * holes, and the `>` threshold boundary) while projecting only the cursor
   * in steady state.
   *
   * The flow mirrors the un-cached helper: an empty candidate list short-
   * circuits with the input verbatim and zero project/unproject calls; a
   * non-empty list projects the cursor once, walks every cached edge tracking
   * the best squared distance, rejects when the best exceeds threshold-squared
   * (the `>` comparison admits a point exactly at the bound), and on a hit
   * unprojects the single best pixel back to a coordinate.
   */
  snap(input: SnapInput & { cameraKey: string }): SnapResult {
    const { cameraKey, lngLat, map, segments, thresholdPx } = input;

    // Short-circuit on an empty candidate list, identical to the un-cached
    // helper: the cursor's geographic position rides through verbatim and no
    // projection seam is touched, so a fake map without project/unproject is
    // never called.
    if (segments.length === 0) {
      return { lngLat, snapped: false };
    }

    this.ensureBuilt(cameraKey, map, segments);

    const cursorPx = map.project({ lat: lngLat[1] ?? 0, lng: lngLat[0] ?? 0 });

    let bestDistSq = Number.POSITIVE_INFINITY;
    let bestPx: Pixel | null = null;

    for (const line of this.cachedLines) {
      // Cull the whole line when the cursor falls outside its screen bbox
      // inflated by the threshold: nothing on this line can be within range,
      // so the per-edge loop is skipped. A line with no valid edge has no
      // bbox and is skipped here too.
      if (!line.hasBbox) {
        continue;
      }

      if (
        cursorPx.x < line.bbox.minX - thresholdPx ||
        cursorPx.x > line.bbox.maxX + thresholdPx ||
        cursorPx.y < line.bbox.minY - thresholdPx ||
        cursorPx.y > line.bbox.maxY + thresholdPx
      ) {
        continue;
      }

      const { pixels, valid } = line;
      const count = valid.length;
      for (let i = 1; i < count; i++) {
        // Only form the edge (i - 1, i) when both coordinates projected from a
        // usable Position. A nullish coordinate severs the line here and is
        // never bridged: the exact hole semantics of the un-cached loop.
        if (valid[i - 1] === 0 || valid[i] === 0) {
          continue;
        }

        const a: Pixel = { x: pixels[(i - 1) * 2] ?? 0, y: pixels[(i - 1) * 2 + 1] ?? 0 };
        const b: Pixel = { x: pixels[i * 2] ?? 0, y: pixels[i * 2 + 1] ?? 0 };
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
  }

  /**
   * ensureBuilt rebuilds the cached projection when it is stale and is a no-op
   * when it is current. The cache is stale when (a) the camera key differs from
   * the build key (the projection changed) or (b) any per-line
   * coordinate-array reference differs, including the line count (a line was
   * added, removed, or swapped). The per-line compare is O(lines) and cheap; it
   * is what lets the studio re-wrap the same immutable line refs in a fresh
   * outer array every render without forcing a pointless reprojection, while a
   * real geometry swap (a new inner array) still rebuilds.
   */
  private ensureBuilt(cameraKey: string, map: SnapMap, segments: readonly Position[][]): void {
    if (this.cachedCameraKey === cameraKey && this.lineRefsMatch(segments)) {
      return;
    }

    this.build(cameraKey, map, segments);
  }

  /**
   * lineRefsMatch reports whether every line's coordinate-array reference is
   * identical to the one the cache was built from. A length or reference
   * mismatch means a line was added, removed, or swapped, so the cache must
   * rebuild. The reference compare is the immutability assumption in action:
   * unchanged geometry keeps its array identity, a real edit produces a new
   * array.
   */
  private lineRefsMatch(segments: readonly Position[][]): boolean {
    if (segments.length !== this.cachedLineRefs.length) {
      return false;
    }

    for (let i = 0; i < segments.length; i++) {
      if (segments[i] !== this.cachedLineRefs[i]) {
        return false;
      }
    }

    return true;
  }

  /**
   * build projects every coordinate of every segment once and records, per
   * line, the interleaved pixel array, the per-coordinate validity, and the
   * screen-space bbox of the valid pixels. A nullish coordinate is left
   * invalid (and unprojected) so the query reproduces the hole semantics; a
   * line with fewer than two valid pixels carries no bbox and is unsnappable.
   */
  private build(cameraKey: string, map: SnapMap, segments: readonly Position[][]): void {
    const lines: CachedLine[] = [];

    for (const line of segments) {
      const length = line.length;
      const pixels = new Float64Array(length * 2);
      const valid = new Uint8Array(length);

      let minX = Number.POSITIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      let validCount = 0;

      for (let i = 0; i < length; i++) {
        const coord = line[i];
        if (!coord) {
          // Leave valid[i] = 0 and the pixel slots at 0; the query never reads
          // an invalid index because it skips any edge touching it.
          continue;
        }

        const px = map.project({ lat: coord[1] ?? 0, lng: coord[0] ?? 0 });
        pixels[i * 2] = px.x;
        pixels[i * 2 + 1] = px.y;
        valid[i] = 1;
        validCount++;

        if (px.x < minX) {
          minX = px.x;
        }
        if (px.x > maxX) {
          maxX = px.x;
        }
        if (px.y < minY) {
          minY = px.y;
        }
        if (px.y > maxY) {
          maxY = px.y;
        }
      }

      // A line needs two valid coordinates to define an edge to snap onto; a
      // single-vertex (or all-nullish) line is unsnappable, so it carries no
      // bbox and the query culls it before the per-edge loop.
      const hasBbox = validCount >= 2;

      lines.push({ bbox: { maxX, maxY, minX, minY }, hasBbox, pixels, valid });
    }

    this.cachedCameraKey = cameraKey;
    this.cachedLineRefs = segments.slice();
    this.cachedLines = lines;
  }
}
