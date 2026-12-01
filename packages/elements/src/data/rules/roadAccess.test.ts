import type { LineString } from "geojson";
import { describe, expect, test } from "vite-plus/test";

import { ROAD_ACCESS_KINDS, roadAccessFeatures, roadAccessKindOf } from "./roadAccess.js";

describe("roadAccessKindOf", () => {
  test.each([
    ["no", "forbidden"],
    ["private", "private"],
    ["permit", "permit"],
    ["service", "service"],
    ["destination", "local-access"],
    ["customers", "local-access"],
    ["delivery", "local-access"],
    ["restricted", "restricted"],
    ["unknown", "restricted"],
  ] as const)("%s alone is %s", (value, kind) => {
    expect(roadAccessKindOf([value])).toBe(kind);
  });

  test.each(["permissive", "agricultural", "forestry"])("%s alone names no kind", (value) => {
    expect(roadAccessKindOf([value])).toBeNull();
  });

  test("a stretch with no values names no kind", () => {
    expect(roadAccessKindOf([])).toBeNull();
  });

  test("the most severe kind wins, whatever the order", () => {
    expect(roadAccessKindOf(["destination", "private"])).toBe("private");
    expect(roadAccessKindOf(["private", "destination"])).toBe("private");
    expect(roadAccessKindOf(["permit", "private", "no"])).toBe("forbidden");
    expect(roadAccessKindOf(["customers", "service"])).toBe("service");
    expect(roadAccessKindOf(["unknown", "delivery"])).toBe("local-access");
  });

  test("a value of no kind adds none beside a hazard", () => {
    expect(roadAccessKindOf(["permissive", "permit"])).toBe("permit");
    expect(roadAccessKindOf(["agricultural", "forestry", "permissive"])).toBeNull();
  });

  test("a value the table does not name reads as restricted", () => {
    expect(roadAccessKindOf(["military"])).toBe("restricted");
    expect(roadAccessKindOf(["permissive", "military"])).toBe("restricted");
    expect(roadAccessKindOf(["military", "permit"])).toBe("permit");
    // A name every object inherits is a value like any other.
    expect(roadAccessKindOf(["constructor"])).toBe("restricted");
  });

  test("the Data API spelling reads as the REST one", () => {
    expect(roadAccessKindOf(["PRIVATE"])).toBe("private");
    expect(roadAccessKindOf(["PERMISSIVE", "DESTINATION"])).toBe("local-access");
    expect(roadAccessKindOf(["NO"])).toBe("forbidden");
  });

  test("the kinds are listed most severe first", () => {
    expect(ROAD_ACCESS_KINDS).toStrictEqual([
      "forbidden",
      "private",
      "permit",
      "service",
      "local-access",
      "restricted",
    ]);
  });
});

describe("roadAccessFeatures", () => {
  const line: LineString = {
    coordinates: [
      [6, 45],
      [6.01, 45],
      [6.02, 45],
      [6.03, 45],
    ],
    type: "LineString",
  };

  test("cuts each stretch between its two indexes, inclusive, with its kind", () => {
    expect(
      roadAccessFeatures(line, [
        { from_index: 0, to_index: 1, values: ["private"] },
        { from_index: 2, to_index: 3, values: ["destination", "permissive"] },
      ]),
    ).toStrictEqual([
      {
        geometry: {
          coordinates: [
            [6, 45],
            [6.01, 45],
          ],
          type: "LineString",
        },
        properties: { kind: "private" },
        type: "Feature",
      },
      {
        geometry: {
          coordinates: [
            [6.02, 45],
            [6.03, 45],
          ],
          type: "LineString",
        },
        properties: { kind: "local-access" },
        type: "Feature",
      },
    ]);
  });

  test("leaves out a stretch whose values name no kind", () => {
    expect(
      roadAccessFeatures(line, [{ from_index: 0, to_index: 3, values: ["permissive"] }]),
    ).toStrictEqual([]);
  });

  test("answers no feature without stretches", () => {
    expect(roadAccessFeatures(line, null)).toStrictEqual([]);
    expect(roadAccessFeatures(line, undefined)).toStrictEqual([]);
    expect(roadAccessFeatures(line, [])).toStrictEqual([]);
    expect(
      roadAccessFeatures(null, [{ from_index: 0, to_index: 3, values: ["no"] }]),
    ).toStrictEqual([]);
  });

  test("clamps indexes past either end of the line", () => {
    const [feature] = roadAccessFeatures(line, [{ from_index: -4, to_index: 99, values: ["no"] }]);

    expect(feature?.geometry.coordinates).toStrictEqual(line.coordinates);
    expect(feature?.properties.kind).toBe("forbidden");
  });

  test("leaves out a stretch that keeps fewer than two positions", () => {
    expect(
      roadAccessFeatures(line, [
        { from_index: 2, to_index: 2, values: ["private"] },
        { from_index: 3, to_index: 9, values: ["private"] },
        { from_index: 7, to_index: 9, values: ["private"] },
        { from_index: 3, to_index: 1, values: ["private"] },
      ]),
    ).toStrictEqual([]);
  });

  test("reads the lines of a geometry end to end and never bridges two of them", () => {
    const features = roadAccessFeatures(
      {
        geometries: [
          {
            coordinates: [
              [6, 45],
              [6.01, 45],
              [6.02, 45],
            ],
            type: "LineString",
          },
          {
            coordinates: [
              [6.02, 45],
              [6.02, 45.01],
            ],
            type: "MultiPoint",
          },
          {
            coordinates: [
              [
                [7, 46],
                [7.01, 46],
              ],
              [
                [8, 47],
                [8.01, 47],
                [8.02, 47],
              ],
            ],
            type: "MultiLineString",
          },
        ],
        type: "GeometryCollection",
      },
      [{ from_index: 1, to_index: 5, values: ["service"] }],
    );

    // Positions 0-2 are the first line, 3-4 the second, 5-7 the third: the stretch is cut into
    // its part on each line, and the part on the third keeps one position, so it is left out.
    expect(features.map((feature) => feature.geometry.coordinates)).toStrictEqual([
      [
        [6.01, 45],
        [6.02, 45],
      ],
      [
        [7, 46],
        [7.01, 46],
      ],
    ]);
    expect(features.every((feature) => feature.properties.kind === "service")).toBe(true);
  });
});
