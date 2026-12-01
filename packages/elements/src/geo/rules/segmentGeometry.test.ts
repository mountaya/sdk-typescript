import type { LineString, MultiPoint, Position } from "geojson";
import { describe, expect, it } from "vite-plus/test";

import {
  buildSegmentGeometry,
  DIRECTIONS_VIA_COUNTER_THRESHOLD,
  DIRECTIONS_VIA_MAX,
  DIRECTIONS_VIA_MIN,
  SEGMENT_MIN_VIAS,
} from "./segmentGeometry.js";

/** Three distinct lng/lat handles, enough to read back coordinate order. */
const handles: Position[] = [
  [6, 45],
  [6.1, 45.1],
  [6.2, 45.2],
];

/** Builds a Position list of the given length so via-count bounds can be probed. */
const vias = (count: number): Position[] =>
  Array.from({ length: count }, (_, i) => [6 + i * 0.01, 45]);

describe("buildSegmentGeometry", () => {
  /**
   * Directions mode emits the routed shape: a single-level GeometryCollection wrapping one
   * MultiPoint of vias, since the Mountaya API computes the routed line itself.
   */
  describe("directions mode", () => {
    it("wraps the vias in a GeometryCollection holding one MultiPoint", () => {
      const collection = buildSegmentGeometry("directions", handles);

      expect(collection.type).toBe("GeometryCollection");
      expect(collection.geometries).toHaveLength(1);

      const [leaf] = collection.geometries;
      expect(leaf?.type).toBe("MultiPoint");
      expect((leaf as MultiPoint).coordinates).toEqual(handles);
    });

    it("does not emit a LineString, since the routed line is computed server-side", () => {
      const collection = buildSegmentGeometry("directions", handles);

      expect(collection.geometries.map((g) => g.type)).toEqual(["MultiPoint"]);
    });

    it("passes the via coordinates through untouched", () => {
      const collection = buildSegmentGeometry("directions", handles);
      const leaf = collection.geometries[0] as MultiPoint;

      // No reprojection or reordering: the draft handles arrive verbatim.
      expect(leaf.coordinates).toEqual(handles);
    });
  });

  /**
   * Linestring mode emits the freehand shape: a single-level GeometryCollection
   * wrapping one LineString stored as-is, with no routing.
   */
  describe("linestring mode", () => {
    it("wraps the line in a GeometryCollection holding one LineString", () => {
      const collection = buildSegmentGeometry("linestring", handles);

      expect(collection.type).toBe("GeometryCollection");
      expect(collection.geometries).toHaveLength(1);

      const [leaf] = collection.geometries;
      expect(leaf?.type).toBe("LineString");
      expect((leaf as LineString).coordinates).toEqual(handles);
    });

    it("does not emit a MultiPoint", () => {
      const collection = buildSegmentGeometry("linestring", handles);

      expect(collection.geometries.map((g) => g.type)).toEqual(["LineString"]);
    });
  });

  it("emits a different leaf type per mode from the same coordinates", () => {
    const directions = buildSegmentGeometry("directions", handles);
    const linestring = buildSegmentGeometry("linestring", handles);

    expect(directions.geometries[0]?.type).toBe("MultiPoint");
    expect(linestring.geometries[0]?.type).toBe("LineString");
  });

  it("is a pure passthrough that never clamps the via count", () => {
    // The builder wraps whatever it is given: bounds are enforced upstream by the
    // bus schema, not here, so an over-long list still round-trips intact.
    const overlong = vias(DIRECTIONS_VIA_MAX + 5);

    const collection = buildSegmentGeometry("directions", overlong);
    const leaf = collection.geometries[0] as MultiPoint;

    expect(leaf.coordinates).toHaveLength(DIRECTIONS_VIA_MAX + 5);
  });
});

describe("the list a segment is built from", () => {
  it.each(["directions", "linestring"] as const)(
    "is read and not kept in %s mode: a handle the draft gains afterwards is no part of the geometry",
    (mode) => {
      const draft: Position[] = [
        [6, 45],
        [6.1, 45.1],
      ];
      const held: readonly Position[] = draft;

      const collection = buildSegmentGeometry(mode, held);
      draft.push([6.2, 45.2]);

      // Kept as the leaf's own coordinates, the write just built grows with the draft.
      const leaf = collection.geometries[0] as LineString | MultiPoint;
      expect(leaf.coordinates).toEqual([
        [6, 45],
        [6.1, 45.1],
      ]);
      expect(buildSegmentGeometry(mode, Object.freeze([...draft])).geometries).toHaveLength(1);
    },
  );
});

describe("directions via-count bounds", () => {
  it("bounds the via window at 2 and 45 inclusive", () => {
    expect(DIRECTIONS_VIA_MIN).toBe(2);
    expect(DIRECTIONS_VIA_MAX).toBe(45);
  });

  it("floors a directions segment at the count every mode needs to be a line", () => {
    // One declaration: the tooltip's copy switch and the on-map Save read the mode-neutral
    // floor, and a directions floor stated apart from it would let the two disagree.
    expect(DIRECTIONS_VIA_MIN).toBe(SEGMENT_MIN_VIAS);
  });

  it("starts counting headroom inside the window, before the ceiling is reached", () => {
    // Past the ceiling the counter would never show, and at the floor it would replace the
    // sentence that teaches the gesture.
    expect(DIRECTIONS_VIA_COUNTER_THRESHOLD).toBeGreaterThan(DIRECTIONS_VIA_MIN);
    expect(DIRECTIONS_VIA_COUNTER_THRESHOLD).toBeLessThan(DIRECTIONS_VIA_MAX);
  });
});
