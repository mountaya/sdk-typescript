import { fc, test } from "@fast-check/vitest";
import type { LineString, MultiPoint, Point } from "geojson";
import { expect } from "vite-plus/test";

import {
  boundingBoxToPolygon,
  boundsOf,
  buildGeometryCollection,
  extractLineStrings,
  extractLines,
  extractPoint,
  extractVias,
  flattenGeometries,
  geometriesEqual,
  segmentLineCoordinates,
} from "./geometry.js";
import type { BoundingBox } from "./types.js";

test("boundsOf computes [west, south, east, north] across geometries; null when empty", () => {
  expect(boundsOf([])).toBeNull();

  const line: GeoJSON.Geometry = {
    coordinates: [
      [6, 45],
      [7, 46],
    ],
    type: "LineString",
  };
  expect(boundsOf([line])).toEqual([6, 45, 7, 46]);
});

test("boundsOf takes an array its caller holds readonly", () => {
  const geometries: readonly LineString[] = [
    {
      coordinates: [
        [6, 45],
        [7, 46],
      ],
      type: "LineString",
    },
  ];

  expect(boundsOf(geometries)).toEqual([6, 45, 7, 46]);
});

test("boundsOf unions the extent across multiple geometries", () => {
  const a: GeoJSON.Geometry = { coordinates: [6, 45], type: "Point" };
  const b: GeoJSON.Geometry = {
    coordinates: [
      [4, 47],
      [8, 44],
    ],
    type: "MultiPoint",
  };
  expect(boundsOf([a, b])).toEqual([4, 44, 8, 47]);
});

test("boundsOf walks nested coordinate arrays (Polygon)", () => {
  const polygon: GeoJSON.Geometry = {
    coordinates: [
      [
        [6, 45],
        [7, 45],
        [7, 46],
        [6, 46],
        [6, 45],
      ],
    ],
    type: "Polygon",
  };
  expect(boundsOf([polygon])).toEqual([6, 45, 7, 46]);
});

test("boundsOf descends into GeometryCollection children", () => {
  const collection: GeoJSON.Geometry = {
    geometries: [
      { coordinates: [6, 45], type: "Point" },
      {
        coordinates: [
          [7, 46],
          [8, 47],
        ],
        type: "LineString",
      },
    ],
    type: "GeometryCollection",
  };
  expect(boundsOf([collection])).toEqual([6, 45, 8, 47]);
});

test("boundsOf ignores the elevation (third) coordinate", () => {
  const line: GeoJSON.Geometry = {
    coordinates: [
      [6, 45, 1000],
      [7, 46, 1500],
    ],
    type: "LineString",
  };
  expect(boundsOf([line])).toEqual([6, 45, 7, 46]);
});

test("boundsOf descends into a doubly nested GeometryCollection", () => {
  const nested: GeoJSON.Geometry = {
    geometries: [
      {
        geometries: [
          { coordinates: [6, 45], type: "Point" },
          {
            coordinates: [
              [7, 46],
              [8, 47],
            ],
            type: "LineString",
          },
        ],
        type: "GeometryCollection",
      },
    ],
    type: "GeometryCollection",
  };
  expect(boundsOf([nested])).toEqual([6, 45, 8, 47]);
});

test("boundsOf frames a set that straddles the antimeridian the short way round", () => {
  // Two positions a few kilometers apart on either side of 180 degrees. Read as written they
  // span 358 degrees, and a camera fitted to that shows the whole world.
  const across: GeoJSON.Geometry = {
    coordinates: [
      [179.5, -16.8],
      [-179.5, -16.7],
    ],
    type: "LineString",
  };

  expect(boundsOf([across])).toEqual([179.5, -16.8, 180.5, -16.7]);
});

test("boundsOf frames a geometry cut at the antimeridian as the one piece it is", () => {
  // The GeoJSON specification's own form for a shape that crosses 180 degrees: cut in two, the
  // halves meeting on the line from either side.
  const cut: GeoJSON.Geometry = {
    coordinates: [
      [
        [179.8, -16.8],
        [180, -16.8],
      ],
      [
        [-180, -16.8],
        [-179.8, -16.7],
      ],
    ],
    type: "MultiLineString",
  };

  expect(boundsOf([cut])).toEqual([179.8, -16.8, 180.2, -16.7]);
});

test("boundsOf keeps a set that spans the prime meridian as written", () => {
  const alps: GeoJSON.Geometry = {
    coordinates: [
      [-1, 45],
      [1, 46],
    ],
    type: "LineString",
  };

  expect(boundsOf([alps])).toEqual([-1, 45, 1, 46]);
});

test("boundsOf skips a position holding a non-finite coordinate", () => {
  const line: GeoJSON.Geometry = {
    coordinates: [
      [6, 45],
      [Number.NaN, 46.5],
      [6.5, Number.POSITIVE_INFINITY],
      [7, 46],
    ],
    type: "LineString",
  };

  expect(boundsOf([line])).toEqual([6, 45, 7, 46]);
});

test("boundsOf skips a position missing a coordinate rather than reading it as zero", () => {
  // Read as (0, 0), a position with no latitude stretches the box to the equator.
  const line: GeoJSON.Geometry = {
    coordinates: [[6, 45], [7], [7, 46]],
    type: "LineString",
  };

  expect(boundsOf([line])).toEqual([6, 45, 7, 46]);
});

test("boundsOf has nothing to bound when no position is whole", () => {
  const broken: GeoJSON.Geometry = {
    coordinates: [[Number.NaN, 45], [6]],
    type: "MultiPoint",
  };

  expect(boundsOf([broken])).toBeNull();
});

test("flattenGeometries returns a leaf unchanged and unwraps any GeometryCollection depth", () => {
  const leaf: GeoJSON.Geometry = { coordinates: [6, 45], type: "Point" };
  expect(flattenGeometries(leaf)).toEqual([leaf]);

  const nested: GeoJSON.Geometry = {
    geometries: [{ geometries: [leaf], type: "GeometryCollection" }],
    type: "GeometryCollection",
  };
  expect(flattenGeometries(nested)).toEqual([leaf]);

  expect(flattenGeometries(null)).toEqual([]);
});

test("extractLineStrings returns the itinerary line of a directions GeometryCollection, dropping the via MultiPoint", () => {
  const directions: GeoJSON.Geometry = {
    geometries: [
      {
        coordinates: [
          [6, 45],
          [7, 46],
        ],
        type: "LineString",
      },
      { coordinates: [[6.5, 45.5]], type: "MultiPoint" },
    ],
    type: "GeometryCollection",
  };
  const lines = extractLineStrings(directions);
  expect(lines).toHaveLength(1);
  expect(lines[0]?.coordinates).toEqual([
    [6, 45],
    [7, 46],
  ]);
});

test("extractLineStrings reads a linestring segment's bare LineString, as the API sends one", () => {
  const bare: GeoJSON.LineString = {
    coordinates: [
      [6, 45],
      [7, 46],
    ],
    type: "LineString",
  };

  // The line itself, not a copy, and the same answer a collection of it gives.
  expect(extractLineStrings(bare)).toEqual([bare]);
  expect(extractLineStrings(bare)[0]).toBe(bare);
  expect(extractLineStrings({ geometries: [bare], type: "GeometryCollection" })).toEqual([bare]);
  // A bare geometry of another kind holds no line, and nothing holds none.
  expect(extractLineStrings({ coordinates: [6, 45], type: "Point" })).toEqual([]);
  expect(extractLineStrings(undefined)).toEqual([]);
});

test("extractLineStrings reads a resampled linestring segment, its line beside the vertices drawn", () => {
  const line: GeoJSON.LineString = {
    coordinates: [
      [6, 45],
      [6.5, 45.5],
      [7, 46],
    ],
    type: "LineString",
  };
  const resampled: GeoJSON.Geometry = {
    geometries: [
      line,
      {
        coordinates: [
          [6, 45],
          [7, 46],
        ],
        type: "MultiPoint",
      },
    ],
    type: "GeometryCollection",
  };

  expect(extractLineStrings(resampled)).toEqual([line]);
  expect(extractVias(resampled)).toEqual([
    [6, 45],
    [7, 46],
  ]);
});

test("extractVias hands back a list of its own, so a via pushed onto it is no part of the segment", () => {
  const directions: GeoJSON.Geometry = {
    geometries: [
      {
        coordinates: [
          [6, 45],
          [7, 46],
        ],
        type: "LineString",
      },
      { coordinates: [[6.5, 45.5]], type: "MultiPoint" },
    ],
    type: "GeometryCollection",
  };

  const vias = extractVias(directions);
  vias.push([9, 49]);

  // Handed the geometry's own array, the caller has just added a via to the stored segment.
  expect(extractVias(directions)).toEqual([[6.5, 45.5]]);
  expect(vias).toEqual([
    [6.5, 45.5],
    [9, 49],
  ]);
});

test("buildGeometryCollection takes a list its caller holds readonly, and keeps none of it", () => {
  const line: LineString = {
    coordinates: [
      [6, 45],
      [7, 46],
    ],
    type: "LineString",
  };
  const held: LineString[] = [line];
  const leaves: readonly LineString[] = held;

  const collection = buildGeometryCollection(leaves);
  held.push({ coordinates: [], type: "LineString" });

  // Kept as the collection's own list, a leaf the caller adds afterwards joins the collection.
  expect(collection.geometries).toEqual([line]);
  expect(collection.geometries[0]).toBe(line);
  expect(buildGeometryCollection(Object.freeze([line])).geometries).toEqual([line]);
});

/** A segment drawn as two tracks beside a line and a via cloud, the first nested a level down. */
const tracksAndLine: GeoJSON.Geometry = {
  geometries: [
    {
      geometries: [
        {
          coordinates: [
            [
              [6, 45],
              [6.01, 45],
            ],
            [
              [6.02, 45],
              [6.03, 45],
            ],
          ],
          type: "MultiLineString",
        },
      ],
      type: "GeometryCollection",
    },
    {
      coordinates: [
        [6.04, 45],
        [6.05, 45],
      ],
      type: "LineString",
    },
    { coordinates: [[6.5, 45.5]], type: "MultiPoint" },
  ],
  type: "GeometryCollection",
};

test("extractLines returns every line a geometry holds, a MultiLineString's included, in the order written", () => {
  const lines = extractLines(tracksAndLine);

  expect(lines.map((line) => line.type)).toEqual(["LineString", "LineString", "LineString"]);
  expect(lines.map((line) => line.coordinates.map(([lng]) => lng))).toEqual([
    [6, 6.01],
    [6.02, 6.03],
    [6.04, 6.05],
  ]);
  expect(extractLines(null)).toEqual([]);
  expect(extractLines({ coordinates: [6, 45], type: "Point" })).toEqual([]);
});

test("extractLines hands back a LineString leaf as it is, and a track's own coordinates", () => {
  const leaf: LineString = {
    coordinates: [
      [6, 45],
      [7, 46],
    ],
    type: "LineString",
  };
  const tracks: GeoJSON.MultiLineString = {
    coordinates: [
      [
        [6, 45],
        [7, 46],
      ],
    ],
    type: "MultiLineString",
  };

  // No copy: a reader that memoizes on a line's identity keeps the one it had.
  expect(extractLines(leaf)[0]).toBe(leaf);
  expect(extractLines(tracks)[0]?.coordinates).toBe(tracks.coordinates[0]);
});

test("segmentLineCoordinates lays every line end to end, a MultiLineString's included", () => {
  // Read as its LineString leaves alone, the path is the last two vertices and the two tracks
  // are no part of the segment.
  expect(segmentLineCoordinates(tracksAndLine).map(([lng]) => lng)).toEqual([
    6, 6.01, 6.02, 6.03, 6.04, 6.05,
  ]);
  expect(segmentLineCoordinates(null)).toEqual([]);
});

test("extractPoint returns the Point of a waypoint GeometryCollection and tolerates a bare Point", () => {
  const waypoint: GeoJSON.Geometry = {
    geometries: [{ coordinates: [6, 45], type: "Point" }],
    type: "GeometryCollection",
  };
  expect(extractPoint(waypoint)).toEqual({ coordinates: [6, 45], type: "Point" });
  expect(extractPoint({ coordinates: [7, 46], type: "Point" })).toEqual({
    coordinates: [7, 46],
    type: "Point",
  });
  expect(extractPoint(null)).toBeNull();
});

test("extractPoint answers a waypoint's bare Point as itself, and null for a bare geometry holding none", () => {
  const point: GeoJSON.Point = { coordinates: [7, 46, 1200], type: "Point" };

  expect(extractPoint(point)).toBe(point);
  expect(
    extractPoint({
      coordinates: [
        [6, 45],
        [7, 46],
      ],
      type: "LineString",
    }),
  ).toBeNull();
  expect(extractPoint(undefined)).toBeNull();
});

test("extractVias returns the via MultiPoint of a directions GeometryCollection, dropping the itinerary line", () => {
  const directions: GeoJSON.Geometry = {
    geometries: [
      {
        coordinates: [
          [6, 45],
          [7, 46],
        ],
        type: "LineString",
      },
      {
        coordinates: [
          [6, 45],
          [6.5, 45.5],
          [7, 46],
        ],
        type: "MultiPoint",
      },
    ],
    type: "GeometryCollection",
  };
  expect(extractVias(directions)).toEqual([
    [6, 45],
    [6.5, 45.5],
    [7, 46],
  ]);
});

test("extractVias returns empty for a linestring segment, a waypoint, or an empty input", () => {
  const linestring: GeoJSON.Geometry = {
    geometries: [
      {
        coordinates: [
          [6, 45],
          [7, 46],
        ],
        type: "LineString",
      },
    ],
    type: "GeometryCollection",
  };
  expect(extractVias(linestring)).toEqual([]);
  expect(extractVias({ coordinates: [6, 45], type: "Point" })).toEqual([]);
  expect(extractVias(null)).toEqual([]);
});

test("geometriesEqual compares structurally and isolates null, type, and coordinate differences", () => {
  const a: GeoJSON.Geometry = {
    coordinates: [
      [6, 45],
      [7, 46],
    ],
    type: "LineString",
  };
  const equal: GeoJSON.Geometry = {
    coordinates: [
      [6, 45],
      [7, 46],
    ],
    type: "LineString",
  };
  const different: GeoJSON.Geometry = {
    coordinates: [
      [6, 45],
      [7, 47],
    ],
    type: "LineString",
  };

  // Two nulls are equal (the re-key guard's "no shape either side" floor); a
  // null-vs-present pair is not.
  expect(geometriesEqual(null, null)).toBe(true);
  expect(geometriesEqual(a, null)).toBe(false);
  // Structural value compare, not reference: a re-built equal shape reads equal.
  expect(a).not.toBe(equal);
  expect(geometriesEqual(a, equal)).toBe(true);
  expect(geometriesEqual(a, different)).toBe(false);
  // A differing kind is unequal (type checked before coordinates).
  expect(geometriesEqual(a, { coordinates: [6, 45], type: "Point" })).toBe(false);
});

test("boundingBoxToPolygon draws the closed rectangle a bbox describes", () => {
  const polygon = boundingBoxToPolygon([5, 45, 7, 46]);

  // A GeoJSON ring repeats its first position last to close; the four distinct corners
  // run counter-clockwise from the south-west.
  expect(polygon.type).toBe("Polygon");
  expect(polygon.coordinates[0]).toEqual([
    [5, 45],
    [7, 45],
    [7, 46],
    [5, 46],
    [5, 45],
  ]);
});

test("boundingBoxToPolygon round-trips through the shape's own extent", () => {
  // Within half the world, boundsOf over a drawn rectangle gives back the box it was drawn from.
  expect(boundsOf([boundingBoxToPolygon([5, 45, 7, 46])])).toEqual([5, 45, 7, 46]);
  expect(boundsOf([boundingBoxToPolygon([179.5, -16.8, 180.5, -16.7])])).toEqual([
    179.5, -16.8, 180.5, -16.7,
  ]);
});

test("boundsOf keeps the whole-world rectangle as written rather than as one meridian", () => {
  // Every corner lies on the antimeridian, so the short way round is no width at all, and a
  // camera fitted to that zooms onto a single meridian.
  expect(boundsOf([boundingBoxToPolygon([-180, -85, 180, 85])])).toEqual([-180, -85, 180, 85]);
});

test("boundsOf reads one meridian written a turn apart as that meridian", () => {
  // 181 and -179 are one meridian. Only a set lying on the antimeridian itself keeps the width it
  // spans as written; this one is otherwise a 360-degree box around a line of no width.
  const line: GeoJSON.Geometry = {
    coordinates: [
      [181, 0],
      [-179, 1],
    ],
    type: "LineString",
  };

  expect(boundsOf([line])).toEqual([-179, 0, -179, 1]);
});

test("boundingBoxToPolygon's round trip stops at half the world", () => {
  // Corners alone cannot say which way round a wider box was drawn, so it reads the narrow way:
  // the documented limit, and why a drawn rectangle's reader takes the ring's own corners.
  expect(boundsOf([boundingBoxToPolygon([-170, -10, 170, 10])])).toEqual([170, -10, 190, 10]);
});

/** A box at most half the world wide, its west edge within the wire's range. */
const halfWorldBoxes = fc
  .tuple(
    fc.double({ max: 180, min: -180, noNaN: true }),
    fc.double({ max: 180, min: 0, noNaN: true }),
    fc.double({ max: 90, min: -90, noNaN: true }),
    fc.double({ max: 90, min: -90, noNaN: true }),
  )
  .map(([west, width, a, b]): BoundingBox => [west, Math.min(a, b), west + width, Math.max(a, b)]);

test.prop([halfWorldBoxes])(
  "boundingBoxToPolygon round-trips through boundsOf for a box at most half the world wide",
  (box) => {
    expect(boundsOf([boundingBoxToPolygon(box)])).toEqual(box);
  },
);

/**
 * buildGeometryCollection, and its round-trip against flattenGeometries.
 *
 * The wrap is one object literal, so what is worth pinning is not the wrap but the SHAPE it
 * commits to: a SINGLE level. Itinerary geometry is a GeometryCollection at every position on
 * the wire (a freehand segment is a collection of one LineString, a directions segment a
 * routed LineString plus the MultiPoint it was routed through), and every reader flattens
 * before inspecting types precisely because `geometry.type` is otherwise the same answer
 * every time. A build that nested would still flatten back to the same leaves, and nothing
 * downstream would notice until an API that expects one level rejected the write.
 */

test("buildGeometryCollection wraps a freehand segment's single LineString leaf", () => {
  const leaf: LineString = {
    coordinates: [
      [6, 45],
      [7, 46],
    ],
    type: "LineString",
  };

  expect(buildGeometryCollection([leaf])).toEqual({
    geometries: [leaf],
    type: "GeometryCollection",
  });
});

test("buildGeometryCollection wraps a directions segment's itinerary line beside its via MultiPoint", () => {
  const routed: LineString = {
    coordinates: [
      [6, 45],
      [6.5, 45.5],
      [7, 46],
    ],
    type: "LineString",
  };
  const vias: MultiPoint = { coordinates: [[6.5, 45.5]], type: "MultiPoint" };

  // Leaf ORDER is preserved, which extractLineStrings and extractVias both rely on to pull
  // their own leaf back out of a two-leaf collection.
  expect(buildGeometryCollection([routed, vias])).toEqual({
    geometries: [routed, vias],
    type: "GeometryCollection",
  });
});

test("buildGeometryCollection wraps a waypoint's single Point leaf", () => {
  const leaf: Point = { coordinates: [8, 47], type: "Point" };

  expect(buildGeometryCollection([leaf])).toEqual({
    geometries: [leaf],
    type: "GeometryCollection",
  });
});

test("buildGeometryCollection is the inverse of flattenGeometries over flat leaves", () => {
  const leaves: (LineString | MultiPoint)[] = [
    {
      coordinates: [
        [6, 45],
        [7, 46],
      ],
      type: "LineString",
    },
    { coordinates: [[6.5, 45.5]], type: "MultiPoint" },
  ];

  // The round trip is what says the wrap adds exactly one level and no more: a nested build
  // would flatten back to these same leaves, so only asserting the pair together catches it.
  expect(flattenGeometries(buildGeometryCollection(leaves))).toEqual(leaves);
});

/** A position anywhere on the globe, written within the ranges the wire uses. */
const positions = fc.array(
  fc.tuple(
    fc.double({ max: 180, min: -180, noNaN: true }),
    fc.double({ max: 90, min: -90, noNaN: true }),
  ),
  { maxLength: 12, minLength: 1 },
);

test.prop([positions])(
  "boundsOf contains every position, never wider than the positions span as written",
  (points) => {
    const bounds = boundsOf([{ coordinates: points, type: "MultiPoint" }]);
    const longitudes = points.map(([lng]) => lng);
    const writtenSpan = Math.max(...longitudes) - Math.min(...longitudes);

    expect(bounds).not.toBeNull();
    const [west, south, east, north] = bounds ?? [0, 0, 0, 0];

    expect(west).toBeGreaterThanOrEqual(-180);
    expect(west).toBeLessThanOrEqual(180);
    expect(east).toBeGreaterThanOrEqual(west);
    expect(east - west).toBeLessThanOrEqual(writtenSpan);

    for (const [lng, lat] of points) {
      // Inside as written, or one turn east of it for a box that crosses the antimeridian.
      const inside = (lng >= west && lng <= east) || (lng + 360 >= west && lng + 360 <= east);

      expect(inside, `${lng} outside [${west}, ${east}]`).toBe(true);
      expect(lat).toBeGreaterThanOrEqual(south);
      expect(lat).toBeLessThanOrEqual(north);
    }
  },
);
