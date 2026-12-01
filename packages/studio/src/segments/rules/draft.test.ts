import type { Geometry } from "geojson";
import { expect, test } from "vite-plus/test";

import { draftPositionCount } from "./draft.js";

// The store holds a directions draft as a single-leaf GeometryCollection wrapping
// a MultiPoint of vias, so the count is the via count.
test("counts the vias of a directions draft's MultiPoint leaf", () => {
  const draft: Geometry = {
    geometries: [
      {
        coordinates: [
          [6.5, 45.5],
          [6.6, 45.6],
          [6.7, 45.7],
        ],
        type: "MultiPoint",
      },
    ],
    type: "GeometryCollection",
  };

  expect(draftPositionCount(draft)).toBe(3);
});

// A linestring draft wraps a LineString; the count is its vertex count.
test("counts the vertices of a linestring draft's LineString leaf", () => {
  const draft: Geometry = {
    geometries: [
      {
        coordinates: [
          [6.5, 45.5],
          [6.6, 45.6],
        ],
        type: "LineString",
      },
    ],
    type: "GeometryCollection",
  };

  expect(draftPositionCount(draft)).toBe(2);
});

// A single via/vertex is below the two-point floor: the count reflects it so the caller can disable
// the Save.
test("returns one for a single-coordinate leaf", () => {
  const draft: Geometry = {
    geometries: [{ coordinates: [[6.5, 45.5]], type: "MultiPoint" }],
    type: "GeometryCollection",
  };

  expect(draftPositionCount(draft)).toBe(1);
});

// An empty collection (no leaf yet) yields zero rather than throwing.
test("returns zero for an empty GeometryCollection", () => {
  const draft: Geometry = { geometries: [], type: "GeometryCollection" };

  expect(draftPositionCount(draft)).toBe(0);
});

// A bare leaf geometry (not wrapped in a collection) is still read directly.
test("counts a bare MultiPoint that is not wrapped in a collection", () => {
  const draft: Geometry = {
    coordinates: [
      [6.5, 45.5],
      [6.6, 45.6],
    ],
    type: "MultiPoint",
  };

  expect(draftPositionCount(draft)).toBe(2);
});

// A leaf that is neither a MultiPoint nor a LineString has no via/vertex list to
// count, so the helper yields zero and the Save stays disabled.
test("returns zero for an unexpected leaf geometry", () => {
  const draft: Geometry = {
    geometries: [{ coordinates: [6.5, 45.5], type: "Point" }],
    type: "GeometryCollection",
  };

  expect(draftPositionCount(draft)).toBe(0);
});
