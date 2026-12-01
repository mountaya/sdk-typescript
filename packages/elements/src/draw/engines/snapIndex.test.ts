import type { Position } from "geojson";
import { describe, expect, it } from "vite-plus/test";

import {
  SNAP_THRESHOLD_PX,
  type SnapInput,
  type SnapResult,
  snapToActiveSegments,
} from "../rules/snap.js";
import { ScreenSpaceSnapIndex } from "./snapIndex.js";

/**
 * makeCountingMap returns the same identity-scaled-by-100 `project/unproject`
 * pair the snap unit tests use (lng/lat * 100 = pixel x/y), wrapped with call
 * counters. The counters are the whole point of these tests: they prove the
 * index projects each coordinate exactly once per build and only the cursor on
 * a warm query, where the un-cached helper re-projected every coordinate every
 * call. `project` and `unproject` are tracked separately so the empty-segments
 * short-circuit (zero of both) is observable.
 */
const makeCountingMap = (): {
  map: SnapInput["map"];
  projectCalls: () => number;
  unprojectCalls: () => number;
} => {
  let projects = 0;
  let unprojects = 0;

  return {
    map: {
      project: (input: { lat: number; lng: number }) => {
        projects++;

        return { x: input.lng * 100, y: input.lat * 100 };
      },
      unproject: (point: [number, number]) => {
        unprojects++;

        return { lat: point[1] / 100, lng: point[0] / 100 };
      },
    },
    projectCalls: () => projects,
    unprojectCalls: () => unprojects,
  };
};

/**
 * twoVertexLine is the canonical horizontal segment the snap fixtures snap
 * onto: it runs along pixel y = 1000 from x = 1000 to x = 1100.
 */
const twoVertexLine = (): Position[] => [
  [10, 10],
  [11, 10],
];

/**
 * lineWithHole returns a four-coordinate line whose second coordinate is a
 * runtime hole (an undefined slot, built via index assignment to avoid a
 * sparse-array literal). The snap helper severs the line at the hole and never
 * bridges across it, so only the edge between the two trailing coordinates
 * ([10.5, 10] -> [11, 10]) is snappable. The index must reproduce that exactly.
 */
const lineWithHole = (): Position[] => {
  const line: Position[] = [];
  line[0] = [10, 10];
  // Index 1 is intentionally left as a hole: line[1] is undefined at runtime,
  // mirroring a nullish coordinate the snap helper skips without bridging.
  line[2] = [10.5, 10];
  line[3] = [11, 10];

  return line;
};

describe("ScreenSpaceSnapIndex build and invalidation", () => {
  it("projects each coordinate once on build, then only the cursor on warm queries", () => {
    const { map, projectCalls, unprojectCalls } = makeCountingMap();
    const index = new ScreenSpaceSnapIndex();
    const segments: readonly Position[][] = [twoVertexLine()];

    // First query builds the cache: two coordinates projected + the cursor
    // projected once = three project calls.
    index.snap({ cameraKey: "k0", lngLat: [10.5, 10.005], map, segments, thresholdPx: 40 });
    expect(projectCalls()).toBe(3);

    const afterBuild = projectCalls();

    // Five more queries with the same cameraKey and the same segments rebuild
    // nothing: each projects ONLY the cursor (one project call apiece), so the
    // counter grows by exactly five and never re-projects a coordinate.
    for (let i = 0; i < 5; i++) {
      index.snap({ cameraKey: "k0", lngLat: [10.5, 10.005], map, segments, thresholdPx: 40 });
    }

    expect(projectCalls()).toBe(afterBuild + 5);
    // Each of the six queries snapped (the cursor is 0.5px off the line), so
    // each unprojected the single best pixel once: six unproject calls total.
    expect(unprojectCalls()).toBe(6);
  });

  it("rebuilds exactly once when the cameraKey changes", () => {
    const { map, projectCalls } = makeCountingMap();
    const index = new ScreenSpaceSnapIndex();
    const segments: readonly Position[][] = [twoVertexLine()];

    index.snap({ cameraKey: "k0", lngLat: [10.5, 10.005], map, segments, thresholdPx: 40 });
    const afterFirstBuild = projectCalls();

    // A new cameraKey means a different projection, so the next query rebuilds:
    // two coordinates re-projected + the cursor = three more project calls.
    index.snap({ cameraKey: "k1", lngLat: [10.5, 10.005], map, segments, thresholdPx: 40 });
    expect(projectCalls()).toBe(afterFirstBuild + 3);

    // A second query at the new key reuses the warm cache: cursor only.
    index.snap({ cameraKey: "k1", lngLat: [10.5, 10.005], map, segments, thresholdPx: 40 });
    expect(projectCalls()).toBe(afterFirstBuild + 3 + 1);
  });

  it("rebuilds exactly once when one inner line reference is swapped", () => {
    const { map, projectCalls } = makeCountingMap();
    const index = new ScreenSpaceSnapIndex();
    const sharedLine = twoVertexLine();
    const segments: readonly Position[][] = [sharedLine];

    index.snap({ cameraKey: "k0", lngLat: [10.5, 10.005], map, segments, thresholdPx: 40 });
    const afterFirstBuild = projectCalls();

    // Swap the single line for a fresh array (a real geometry edit produces a
    // new immutable array). The per-line ref compare detects the swap and
    // rebuilds: two coordinates + the cursor = three more project calls.
    const swapped: readonly Position[][] = [twoVertexLine()];
    index.snap({
      cameraKey: "k0",
      lngLat: [10.5, 10.005],
      map,
      segments: swapped,
      thresholdPx: 40,
    });
    expect(projectCalls()).toBe(afterFirstBuild + 3);
  });

  it("does not rebuild when the outer array is replaced but every inner line ref is identical", () => {
    const { map, projectCalls } = makeCountingMap();
    const index = new ScreenSpaceSnapIndex();
    const sharedLine = twoVertexLine();
    const segments: readonly Position[][] = [sharedLine];

    index.snap({ cameraKey: "k0", lngLat: [10.5, 10.005], map, segments, thresholdPx: 40 });
    const afterFirstBuild = projectCalls();

    // The studio sync effect rebuilds the OUTER array on unrelated dep changes
    // while the inner line refs stay stable. A fresh outer array wrapping the
    // SAME line ref must NOT rebuild: only the cursor is projected.
    const rewrapped: readonly Position[][] = [sharedLine];
    index.snap({
      cameraKey: "k0",
      lngLat: [10.5, 10.005],
      map,
      segments: rewrapped,
      thresholdPx: 40,
    });
    expect(projectCalls()).toBe(afterFirstBuild + 1);
  });

  it("rebuilds when a line is added even though the existing line ref is unchanged", () => {
    const { map, projectCalls } = makeCountingMap();
    const index = new ScreenSpaceSnapIndex();
    const firstLine = twoVertexLine();
    const segments: readonly Position[][] = [firstLine];

    index.snap({ cameraKey: "k0", lngLat: [10.5, 10.005], map, segments, thresholdPx: 40 });
    const afterFirstBuild = projectCalls();

    // Appending a second line changes the outer length, so the ref compare's
    // length check forces a rebuild: four coordinates re-projected + the cursor
    // = five more project calls.
    const grown: readonly Position[][] = [
      firstLine,
      [
        [10, 10.1],
        [11, 10.1],
      ],
    ];
    index.snap({ cameraKey: "k0", lngLat: [10.5, 10.005], map, segments: grown, thresholdPx: 40 });
    expect(projectCalls()).toBe(afterFirstBuild + 5);
  });
});

describe("ScreenSpaceSnapIndex empty-segments short-circuit", () => {
  it("performs zero project and unproject calls when the segments list is empty", () => {
    const { map, projectCalls, unprojectCalls } = makeCountingMap();
    const index = new ScreenSpaceSnapIndex();
    const lngLat: Position = [10.005, 10];

    const result = index.snap({ cameraKey: "k0", lngLat, map, segments: [], thresholdPx: 40 });

    expect(result.snapped).toBe(false);
    expect(result.lngLat).toBe(lngLat);
    expect(projectCalls()).toBe(0);
    expect(unprojectCalls()).toBe(0);
  });
});

/**
 * snapFixtures pairs a description with a SnapInput drawn straight from the
 * snapToActiveSegments unit tests, covering every corner case the index must
 * reproduce: a snap within threshold, an exact-boundary admit, the next-pixel
 * reject, the empty list, a single-vertex line, a nullish-coordinate hole that
 * must not bridge, and a multi-candidate pick.
 */
const snapFixtures: Array<{ input: Omit<SnapInput, "map">; name: string }> = [
  {
    input: { lngLat: [10.005, 10], segments: [twoVertexLine()], thresholdPx: SNAP_THRESHOLD_PX },
    name: "snaps a point on the segment edge",
  },
  {
    input: {
      lngLat: [10.005, 10.001],
      segments: [twoVertexLine()],
      thresholdPx: SNAP_THRESHOLD_PX,
    },
    name: "snaps a point just inside the threshold",
  },
  {
    input: { lngLat: [10.005, 10.5], segments: [twoVertexLine()], thresholdPx: SNAP_THRESHOLD_PX },
    name: "leaves a point well outside the threshold",
  },
  {
    // 40px off the segment with a 40px threshold: distSq === thresholdSq, which
    // the `>` comparison admits (the boundary is inclusive).
    input: { lngLat: [10.5, 10.4], segments: [twoVertexLine()], thresholdPx: 40 },
    name: "admits a point exactly at the threshold boundary",
  },
  {
    // 40.0001px off with a 40px threshold: the next sliver past the bound is
    // rejected, proving the comparison is `>` and not `>=`.
    input: { lngLat: [10.5, 10.400001], segments: [twoVertexLine()], thresholdPx: 40 },
    name: "rejects a point a sliver past the threshold boundary",
  },
  {
    input: { lngLat: [10.005, 10], segments: [], thresholdPx: SNAP_THRESHOLD_PX },
    name: "returns the input verbatim for an empty segments list",
  },
  {
    input: { lngLat: [10.005, 10], segments: [[[10, 10]]], thresholdPx: SNAP_THRESHOLD_PX },
    name: "treats a single-vertex line as unsnappable",
  },
  {
    // The cursor sits 0.5px off the surviving trailing edge ([10.5,10] ->
    // [11,10]); the severed leading coordinate must not bridge into a spanning
    // edge, so the result matches the helper's hole semantics exactly.
    input: { lngLat: [10.75, 10.005], segments: [lineWithHole()], thresholdPx: SNAP_THRESHOLD_PX },
    name: "preserves the no-bridge hole semantics of a nullish coordinate",
  },
  {
    input: {
      lngLat: [10.5, 10.02],
      segments: [
        twoVertexLine(),
        [
          [10, 10.1],
          [11, 10.1],
        ],
      ],
      thresholdPx: SNAP_THRESHOLD_PX,
    },
    name: "picks the closest of multiple in-threshold candidates",
  },
];

describe("ScreenSpaceSnapIndex parity with snapToActiveSegments oracle", () => {
  for (const { input, name } of snapFixtures) {
    it(name, () => {
      // Drive the oracle and the index from independent maps so neither side's
      // call counters or state can leak into the other.
      const oracleMap = makeCountingMap();
      const indexMap = makeCountingMap();
      const index = new ScreenSpaceSnapIndex();

      const expected: SnapResult = snapToActiveSegments({ ...input, map: oracleMap.map });
      const actual: SnapResult = index.snap({ ...input, cameraKey: "k0", map: indexMap.map });

      expect(actual.snapped).toBe(expected.snapped);
      // Coordinate parity to a tight tolerance: the index walks the identical
      // pixel math as the oracle, so the snapped foot lands on the same point.
      expect(actual.lngLat[0]).toBeCloseTo(expected.lngLat[0] ?? 0, 9);
      expect(actual.lngLat[1]).toBeCloseTo(expected.lngLat[1] ?? 0, 9);

      // When neither side snapped, both must hand back the very same lngLat
      // reference the caller passed: the identity contract the engine relies
      // on to ride the raw cursor through unchanged.
      if (!expected.snapped) {
        expect(actual.lngLat).toBe(input.lngLat);
        expect(expected.lngLat).toBe(input.lngLat);
      }
    });
  }
});
