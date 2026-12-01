import { describe, expect, it } from "vite-plus/test";

import {
  clampCoordinatePrecision,
  nearestEdgeInsertion,
  nearestVertexDistancePx,
  pointerPosition,
} from "./insertVertex.js";

/**
 * makeFakeMap returns a `project/unproject` pair where the mapping is the
 * identity scaled by 100: lng/lat * 100 = pixel x/y. Pixel distance is then
 * trivial to reason about — `[10.5, 10.005]` projects to (1050, 1000.5), so
 * the perpendicular drop to the horizontal segment [[10, 10], [11, 10]]
 * (pixel y = 1000) is 0.5 pixels. The same fake the snap helper's unit
 * tests use, so the two helpers stay reasoning-compatible.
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

describe("nearestEdgeInsertion", () => {
  it("returns the insertion index and projected lngLat for an edge within threshold", () => {
    const map = makeFakeMap();
    const result = nearestEdgeInsertion({
      line: [
        [10, 10],
        [11, 10],
        [12, 12],
      ],
      // Cursor sits 0.5 pixel above the midpoint of the first edge.
      lngLat: [10.5, 10.005],
      map,
      thresholdPx: 40,
    });

    expect(result).not.toBeNull();
    // Edge 0→1 is the closest; the new vertex slots BEFORE the end vertex
    // (index 1), so a splice(index, 0, lngLat) lands the click between
    // vertices 0 and 1.
    expect(result?.index).toBe(1);
    // The projected lng/lat lies on the segment line (lat ≈ 10).
    expect(result?.lngLat[0]).toBeCloseTo(10.5, 3);
    expect(result?.lngLat[1]).toBeCloseTo(10, 3);
  });

  it("returns null when no edge sits within threshold", () => {
    const map = makeFakeMap();
    const result = nearestEdgeInsertion({
      line: [
        [10, 10],
        [11, 10],
      ],
      // 50 pixels above the segment, outside the 40px threshold.
      lngLat: [10.5, 10.5],
      map,
      thresholdPx: 40,
    });

    expect(result).toBeNull();
  });

  it("picks the closest of multiple candidate edges", () => {
    const map = makeFakeMap();
    const result = nearestEdgeInsertion({
      line: [
        [10, 10],
        [11, 10],
        [11, 11],
        [12, 11],
      ],
      // Cursor sits 0.5 pixel above the midpoint of edge 2→3 (lat 11).
      lngLat: [11.5, 11.005],
      map,
      thresholdPx: 40,
    });

    expect(result).not.toBeNull();
    // Edge 2→3 is the third edge; its end-vertex index is 3.
    expect(result?.index).toBe(3);
  });

  it("returns null for a line with fewer than two vertices (no edge to insert onto)", () => {
    const map = makeFakeMap();
    const singleVertex = nearestEdgeInsertion({
      line: [[10, 10]],
      lngLat: [10.5, 10.005],
      map,
      thresholdPx: 40,
    });
    expect(singleVertex).toBeNull();

    const empty = nearestEdgeInsertion({
      line: [],
      lngLat: [10.5, 10.005],
      map,
      thresholdPx: 40,
    });
    expect(empty).toBeNull();
  });

  it("honors the threshold parameter: a tighter threshold rejects a click a looser one accepts", () => {
    const map = makeFakeMap();
    // Cursor sits 30 pixels above the segment midpoint.
    const lngLat = [10.5, 10.3] as const;
    const line = [
      [10, 10],
      [11, 10],
    ] as const;

    const loose = nearestEdgeInsertion({
      line: line.map((point) => [...point]),
      lngLat: [...lngLat],
      map,
      thresholdPx: 40,
    });
    expect(loose).not.toBeNull();

    const tight = nearestEdgeInsertion({
      line: line.map((point) => [...point]),
      lngLat: [...lngLat],
      map,
      thresholdPx: 10,
    });
    expect(tight).toBeNull();
  });

  it("clamps to a vertex when the cursor sits beyond the segment's tail", () => {
    const map = makeFakeMap();
    // (11.005, 10) sits 0.5 pixels past the tail vertex of [[10, 10], [11, 10]].
    const result = nearestEdgeInsertion({
      line: [
        [10, 10],
        [11, 10],
      ],
      lngLat: [11.005, 10],
      map,
      thresholdPx: 40,
    });

    expect(result).not.toBeNull();
    expect(result?.lngLat[0]).toBeCloseTo(11, 3);
    expect(result?.lngLat[1]).toBeCloseTo(10, 3);
  });

  it("clamps the projected foot to nine decimals so the write never trips the precision throw", () => {
    // A map whose unproject returns >9-dp doubles (the live-map case). The foot must
    // come back clamped so updateFeatureGeometry does not reject it for precision.
    const preciseMap = {
      project: (input: { lat: number; lng: number }) => ({ x: input.lng, y: input.lat }),
      unproject: (point: [number, number]) => ({
        lat: point[1] + 1e-12,
        lng: point[0] + 1e-12,
      }),
    };
    const result = nearestEdgeInsertion({
      line: [
        [0, 0],
        [10, 0],
      ],
      lngLat: [5, 0],
      map: preciseMap,
      thresholdPx: 40,
    });

    expect(result).not.toBeNull();
    const foot = result?.lngLat ?? [];
    // Every ordinate rounds cleanly to <= 9 dp (the raw unproject added 1e-12).
    expect(foot[0]).toBe(Math.round((foot[0] ?? 0) * 1e9) / 1e9);
    expect(foot[1]).toBe(Math.round((foot[1] ?? 0) * 1e9) / 1e9);
  });
});

describe("clampCoordinatePrecision", () => {
  it("rounds each ordinate to nine decimal places", () => {
    // Built by arithmetic so the source literal stays within precision (the linter's
    // noPrecisionLoss); the 1e-12 tail is below the 9-dp bound and rounds away.
    const clamped = clampCoordinatePrecision([6.170024872 + 1e-12, 45.5 + 1e-12]);
    expect(clamped).toEqual([6.170024872, 45.5]);
  });

  it("substitutes zero for a missing ordinate", () => {
    expect(clampCoordinatePrecision([6.86])).toEqual([6.86, 0]);
  });
});

describe("pointerPosition", () => {
  it("writes a longitude over a copy of the world as the range names its meridian", () => {
    expect(pointerPosition({ lat: 45, lng: 190 })).toEqual([-170, 45]);
    expect(pointerPosition({ lat: 45, lng: -530 })).toEqual([-170, 45]);
    expect(pointerPosition({ lat: 45, lng: 540.5 })).toEqual([-179.5, 45]);
  });

  it("keeps a longitude already in the range, both of its ends included", () => {
    expect(pointerPosition({ lat: 45, lng: 6.5 })).toEqual([6.5, 45]);
    expect(pointerPosition({ lat: -45, lng: 180 })).toEqual([180, -45]);
    expect(pointerPosition({ lat: 0, lng: -180 })).toEqual([-180, 0]);
  });

  it("writes both ordinates at the precision TerraDraw takes", () => {
    expect(pointerPosition({ lat: 45.00000000049, lng: 366.1234567891 })).toEqual([
      6.123456789, 45,
    ]);
  });
});

describe("nearestVertexDistancePx", () => {
  it("returns the screen-space distance to the closest vertex", () => {
    const map = makeFakeMap();
    // (10.1, 10) projects to (1010, 1000); the nearest vertex [10, 10] sits at
    // (1000, 1000), 10 pixels away.
    const distance = nearestVertexDistancePx({
      line: [
        [10, 10],
        [11, 10],
      ],
      lngLat: [10.1, 10],
      map,
    });
    expect(distance).toBeCloseTo(10, 6);
  });

  it("returns Infinity for a line with no vertex", () => {
    const map = makeFakeMap();
    expect(nearestVertexDistancePx({ line: [], lngLat: [10, 10], map })).toBe(
      Number.POSITIVE_INFINITY,
    );
  });
});
