import type { Position } from "geojson";
import { describe, expect, it } from "vite-plus/test";

import { SNAP_THRESHOLD_PX, snapToActiveSegments } from "./snap.js";

/**
 * makeFakeMap returns a `project/unproject` pair where the mapping is the
 * identity scaled by 100: lng/lat * 100 = pixel x/y. That makes pixel distance
 * easy to reason about in a unit test — `[10.005, 10]` projects to (1000.5,
 * 1000), so the perpendicular distance to the horizontal segment `[[10, 10],
 * [11, 10]]` (pixel y = 1000) is exactly 0 pixels.
 */
const makeFakeMap = () => ({
  project: (input: { lat: number; lng: number }) => ({
    x: input.lng * 100,
    y: input.lat * 100,
  }),
  unproject: (point: [number, number]) => ({
    lat: point[1] / 100,
    lng: point[0] / 100,
  }),
});

describe("snapToActiveSegments", () => {
  it("snaps a point sitting on a segment edge exactly onto the line", () => {
    const map = makeFakeMap();
    const result = snapToActiveSegments({
      lngLat: [10.005, 10],
      map,
      segments: [
        [
          [10, 10],
          [11, 10],
        ],
      ],
      thresholdPx: SNAP_THRESHOLD_PX,
    });

    expect(result.snapped).toBe(true);
    // The lat snaps to the segment's horizontal line (lat = 10); the lng
    // projects onto the perpendicular foot, which sits at the cursor's lng.
    expect(result.lngLat[1]).toBeCloseTo(10, 5);
  });

  it("snaps a point within threshold to the nearest segment foot", () => {
    const map = makeFakeMap();
    // (10.005, 10.001) projects to (1000.5, 1000.1) — 0.1 pixels above the
    // segment, well within the 40px threshold.
    const result = snapToActiveSegments({
      lngLat: [10.005, 10.001],
      map,
      segments: [
        [
          [10, 10],
          [11, 10],
        ],
      ],
      thresholdPx: SNAP_THRESHOLD_PX,
    });

    expect(result.snapped).toBe(true);
    expect(result.lngLat[1]).toBeCloseTo(10, 3);
  });

  it("leaves a point outside the threshold alone and reports snapped=false", () => {
    const map = makeFakeMap();
    // (10.005, 10.5) projects to (1000.5, 1050) — 50 pixels above the segment,
    // outside the 40px threshold.
    const lngLat: Position = [10.005, 10.5];
    const result = snapToActiveSegments({
      lngLat,
      map,
      segments: [
        [
          [10, 10],
          [11, 10],
        ],
      ],
      thresholdPx: SNAP_THRESHOLD_PX,
    });

    expect(result.snapped).toBe(false);
    expect(result.lngLat).toBe(lngLat);
  });

  it("picks the closest segment when multiple candidates are within threshold", () => {
    const map = makeFakeMap();
    // Two parallel lines at lat 10 and lat 10.1 (10 pixels apart).
    // Cursor at (10.5, 10.05) — 5 pixels from the lower line, 5 pixels from
    // the upper; the loop's "best so far" picks the first one that ties.
    const result = snapToActiveSegments({
      lngLat: [10.5, 10.02],
      map,
      segments: [
        [
          [10, 10],
          [11, 10],
        ],
        [
          [10, 10.1],
          [11, 10.1],
        ],
      ],
      thresholdPx: SNAP_THRESHOLD_PX,
    });

    expect(result.snapped).toBe(true);
    // (10.5, 10.02) is closer to lat 10 than lat 10.1, so the snap lands on
    // the lower line.
    expect(result.lngLat[1]).toBeCloseTo(10, 2);
  });

  it("snaps to a segment vertex when the cursor sits beyond the segment's tail", () => {
    const map = makeFakeMap();
    // (12, 10) is 100 pixels past the segment's tail at (11, 10) — outside
    // the 40px threshold, so leave it.
    const farResult = snapToActiveSegments({
      lngLat: [12, 10],
      map,
      segments: [
        [
          [10, 10],
          [11, 10],
        ],
      ],
      thresholdPx: SNAP_THRESHOLD_PX,
    });
    expect(farResult.snapped).toBe(false);

    // (11.005, 10) is 0.5 pixels past the tail — clamps onto the tail vertex,
    // within threshold.
    const nearResult = snapToActiveSegments({
      lngLat: [11.005, 10],
      map,
      segments: [
        [
          [10, 10],
          [11, 10],
        ],
      ],
      thresholdPx: SNAP_THRESHOLD_PX,
    });
    expect(nearResult.snapped).toBe(true);
    expect(nearResult.lngLat[0]).toBeCloseTo(11, 3);
  });

  it("returns the input unchanged when the segments list is empty", () => {
    const map = makeFakeMap();
    const lngLat: Position = [10.005, 10];
    const result = snapToActiveSegments({
      lngLat,
      map,
      segments: [],
      thresholdPx: SNAP_THRESHOLD_PX,
    });

    expect(result.snapped).toBe(false);
    expect(result.lngLat).toBe(lngLat);
  });

  it("handles a degenerate single-point segment as an unsnappable input", () => {
    const map = makeFakeMap();
    const lngLat: Position = [10.005, 10];
    const result = snapToActiveSegments({
      lngLat,
      map,
      segments: [[[10, 10]]],
      thresholdPx: SNAP_THRESHOLD_PX,
    });

    expect(result.snapped).toBe(false);
    expect(result.lngLat).toBe(lngLat);
  });

  it("honors the threshold parameter: a tighter threshold rejects a point a looser one would accept", () => {
    const map = makeFakeMap();
    // 30 pixels off the segment.
    const point: Position = [10.5, 10.3];

    const looseResult = snapToActiveSegments({
      lngLat: point,
      map,
      segments: [
        [
          [10, 10],
          [11, 10],
        ],
      ],
      thresholdPx: 40,
    });
    expect(looseResult.snapped).toBe(true);

    const tightResult = snapToActiveSegments({
      lngLat: point,
      map,
      segments: [
        [
          [10, 10],
          [11, 10],
        ],
      ],
      thresholdPx: 10,
    });
    expect(tightResult.snapped).toBe(false);
  });
});
