import type { Geometry, LineString } from "geojson";
import { describe, expect, test } from "vite-plus/test";

import { DEGREES_TO_RADIANS } from "../../units/rules/conversions.js";
import { distanceToSegmentMeters, metersToRoute, routeLines } from "./corridor.js";
import { haversineMeters, METERS_PER_DEGREE_MEAN_SPHERE } from "./geodesy.js";

/** line builds a LineString from a list of [lng, lat] coordinates. */
const line = (coordinates: [number, number][]): LineString => ({
  coordinates,
  type: "LineString",
});

test("metersToRoute is about zero for a point on the line", () => {
  const itinerary = line([
    [6.86, 45.85],
    [6.9, 45.85],
  ]);

  // A point sitting on the segment measures to it as essentially zero.
  expect(metersToRoute([6.88, 45.85], [itinerary])).toBeLessThan(1);
});

test("metersToRoute returns the perpendicular offset in ground meters", () => {
  const itinerary = line([
    [6.86, 45.85],
    [6.9, 45.85],
  ]);

  // The point sits 0.001° of latitude north of the east-west line, and a degree of latitude is
  // about 111,195 m on the mean sphere, so the perpendicular distance is 111.19 m to the
  // centimeter. The Web Mercator degree would read 111.32 m.
  expect(metersToRoute([6.88, 45.851], [itinerary])).toBeCloseTo(111.19, 2);
});

test.each([
  ["on the equator", 0],
  ["at 60 degrees north", 60],
])("metersToRoute measures a corridor's width on the mean sphere %s", (_label, latitude) => {
  const itinerary = line([
    [6.86, latitude],
    [6.9, latitude],
  ]);
  const north: [number, number] = [6.88, latitude + 0.001];
  const east: [number, number] = [6.901, latitude];

  // The sphere a route's length is measured on: a point a thousandth of a degree off the line is
  // as far from it as the great circle says, north of it and past its eastern end alike. On the
  // Web Mercator sphere both would read 0.11 % long, 12 cm over the 111 m of the first.
  const offNorth = metersToRoute(north, [itinerary]);
  const offEast = metersToRoute(east, [itinerary]);

  expect(offNorth).toBeCloseTo(0.001 * METERS_PER_DEGREE_MEAN_SPHERE, 6);
  expect(offNorth).toBeCloseTo(haversineMeters(north, [6.88, latitude]), 3);
  expect(offEast).toBeCloseTo(
    0.001 * METERS_PER_DEGREE_MEAN_SPHERE * Math.cos(latitude * DEGREES_TO_RADIANS),
    6,
  );
  expect(offEast).toBeCloseTo(haversineMeters(east, [6.9, latitude]), 3);
});

test("metersToRoute clamps to the endpoint for a point beyond the segment", () => {
  const itinerary = line([
    [6.86, 45.85],
    [6.9, 45.85],
  ]);

  // The point sits due east of the eastern endpoint, past the segment, so the nearest point
  // on it is that endpoint. At latitude 45.85 a degree of longitude is the degree of latitude
  // times cos(45.85°), about 77,451 m, so 0.001° east of [6.9, 45.85] is 77.45 m to the
  // centimeter. Without the clamp it would measure to a line that keeps going where the
  // itinerary stops.
  const expected = 0.001 * METERS_PER_DEGREE_MEAN_SPHERE * Math.cos(45.85 * DEGREES_TO_RADIANS);

  expect(metersToRoute([6.901, 45.85], [itinerary])).toBeCloseTo(expected, 2);
  expect(expected).toBeCloseTo(77.45, 2);
});

test("metersToRoute measures a point written a whole turn from the line as the place it is", () => {
  const itinerary = line([
    [-170, -17.001],
    [-170, -16.999],
  ]);

  // A map panned across the antimeridian reports 190 for the meridian the line writes as -170.
  expect(metersToRoute([190, -17], [itinerary])).toBeLessThan(1);
  expect(metersToRoute([-530, -17], [itinerary])).toBeLessThan(1);
  expect(metersToRoute([190, -17], [itinerary])).toBeCloseTo(
    metersToRoute([-170, -17], [itinerary]),
    6,
  );
});

test("metersToRoute measures across the antimeridian the short way", () => {
  // A line that crosses the antimeridian, written through it and cut at it, and a point on each
  // side of the line 0.001 degrees of latitude north of it.
  const through = line([
    [179.95, -16.8],
    [-179.95, -16.8],
  ]);
  const cut = [
    line([
      [179.95, -16.8],
      [180, -16.8],
    ]),
    line([
      [-180, -16.8],
      [-179.95, -16.8],
    ]),
  ];
  const offset = 0.001 * METERS_PER_DEGREE_MEAN_SPHERE;

  for (const point of [
    [179.98, -16.799],
    [-179.98, -16.799],
    [180.02, -16.799],
  ] as [number, number][]) {
    expect(metersToRoute(point, [through])).toBeCloseTo(offset, 3);
    expect(metersToRoute(point, cut)).toBeCloseTo(offset, 3);
  }

  // A point east of the line's eastern end, across the antimeridian from where the line starts.
  expect(metersToRoute([-179.94, -16.8], [through])).toBeCloseTo(
    haversineMeters([-179.94, -16.8], [-179.95, -16.8]),
    2,
  );
});

test.each([
  [
    "a segment astride the meridian half a turn from the point",
    [10, 0],
    [-171, 0.001],
    [-169, 0.001],
  ],
  ["a segment across the antimeridian", [0, 0], [179, 0.001], [-179, 0.001]],
] as [string, [number, number], [number, number], [number, number]][])(
  "metersToRoute measures %s from the far side of the planet as far away",
  (_label, point, from, to) => {
    // Each end is 179 degrees of longitude from the point, one east of it and one west: placed
    // one by one the short way round, the two ends land either side of the point and the segment
    // between them passes over it, a few meters away.
    const expected = 179 * METERS_PER_DEGREE_MEAN_SPHERE;

    expect(metersToRoute(point, [line([from, to])])).toBeCloseTo(expected, 0);
    expect(metersToRoute(point, [line([to, from])])).toBeCloseTo(expected, 0);
  },
);

test("metersToRoute measures to the end of a long segment that is nearer the other way round", () => {
  // The segment runs 170 degrees east from 170 through the antimeridian to -20, so its east end
  // is 20 degrees west of the point and its west end 170 degrees east of it. Whichever end is
  // written first, the point is 20 degrees from the segment.
  const expected = 20 * METERS_PER_DEGREE_MEAN_SPHERE;
  const eastward = line([
    [170, 0],
    [-20, 0],
  ]);
  const westward = line([
    [-20, 0],
    [170, 0],
  ]);

  expect(metersToRoute([0, 0], [eastward])).toBeCloseTo(expected, 0);
  expect(metersToRoute([0, 0], [westward])).toBeCloseTo(expected, 0);
});

test("metersToRoute leaves out a segment with an end that names no place", () => {
  const near = line([
    [6.86, 45.85],
    [6.9, 45.85],
  ]);
  const broken: LineString = {
    coordinates: [[6.88, 45.85], [Number.NaN, 45.85], [6.88], []],
    type: "LineString",
  };

  expect(metersToRoute([6.88, 45.851], [broken])).toBe(Number.POSITIVE_INFINITY);
  expect(metersToRoute([6.88, 45.851], [broken, near])).toBeCloseTo(111.19, 2);
});

test("metersToRoute measures across a vertex that names no place", () => {
  // The vertex between the two ends is a hole: the segment runs from the vertex before it that
  // names a place to the next one that does, as the profile and the route draw it.
  const bridged = line([
    [6.86, 45.85],
    [Number.NaN, 45.85],
    [6.9, 45.85],
  ]);

  expect(metersToRoute([6.88, 45.851], [bridged])).toBeCloseTo(111.19, 2);
});

test("metersToRoute picks the nearest of several lines", () => {
  const near = line([
    [6.88, 45.8505],
    [6.89, 45.8505],
  ]);
  const far = line([
    [6.86, 45.9],
    [6.9, 45.9],
  ]);

  // An itinerary is many segments, so the answer is the nearest across all of them rather
  // than the first one that happens to be listed.
  const distance = metersToRoute([6.885, 45.85], [near, far]);

  expect(distance).toBeCloseTo(0.0005 * METERS_PER_DEGREE_MEAN_SPHERE, 0);
  expect(distance).toBeLessThan(100);
});

test("metersToRoute is infinite when there is no segment to measure to", () => {
  // An empty list, and a list whose only line is a single coordinate. Infinity rather than
  // null is what lets every caller keep one comparison against its corridor width instead
  // of a branch for "there was nothing to be near".
  expect(metersToRoute([6.88, 45.85], [])).toBe(Number.POSITIVE_INFINITY);
  expect(metersToRoute([6.88, 45.85], [line([[6.88, 45.85]])])).toBe(Number.POSITIVE_INFINITY);
});

test("distanceToSegmentMeters reduces a zero-length segment to the point-to-point distance", () => {
  // Both ends coincident: there is no direction to project onto, so the nearest point on
  // the segment is its single coordinate. Projecting would divide by zero and answer NaN.
  expect(distanceToSegmentMeters([3, 4], [0, 0], [0, 0])).toBe(5);
});

test("distanceToSegmentMeters measures perpendicular to a segment the foot falls inside", () => {
  expect(distanceToSegmentMeters([50, 30], [0, 0], [100, 0])).toBe(30);
});

describe("routeLines", () => {
  test("takes the lines and leaves the vias, across every segment", () => {
    // A directions segment carries its via POINTS beside the routed line. A corridor built
    // from those bounds to the handles a user dropped rather than to the path between them,
    // which on a long leg is most of the itinerary missing.
    const segments = [
      {
        geojson: {
          geometries: [
            {
              coordinates: [
                [0, 0],
                [1, 1],
              ],
              type: "LineString",
            },
            { coordinates: [0.5, 0.5], type: "Point" },
          ],
          type: "GeometryCollection",
        } as Geometry,
      },
      {
        geojson: {
          coordinates: [
            [2, 2],
            [3, 3],
          ],
          type: "LineString",
        } as Geometry,
      },
    ];

    const lines = routeLines(segments);

    expect(lines.length).toBe(2);
    expect(lines.every((line) => line.type === "LineString")).toBe(true);
  });

  test("takes each line of a MultiLineString, so a corridor bounds a segment drawn as tracks", () => {
    const tracks: Geometry = {
      geometries: [
        {
          coordinates: [
            [
              [6.86, 45.85],
              [6.9, 45.85],
            ],
            [
              [6.9, 45.86],
              [6.94, 45.86],
            ],
          ],
          type: "MultiLineString",
        },
      ],
      type: "GeometryCollection",
    };

    const lines = routeLines([{ geojson: tracks }]);

    // Read as its LineString leaves alone, the segment has no line and nothing is on it.
    expect(lines.map((line) => line.coordinates.length)).toEqual([2, 2]);
    expect(metersToRoute([6.92, 45.86], lines)).toBeLessThan(1);
  });

  test("answers empty for segments carrying no line at all", () => {
    // Every caller reads the empty array as "nothing to bound to" rather than as an error,
    // so an itinerary of unrouted drafts leaves a corridor open instead of refusing one.
    expect(routeLines([])).toEqual([]);
    expect(routeLines([{ geojson: null }, {}])).toEqual([]);
  });
});

describe("distanceToSegmentMeters given a position that names no place", () => {
  test("measures no number for a point or an end short of a coordinate or not finite", () => {
    const start: [number, number] = [6.8652, 45.9237];
    const end: [number, number] = [6.9271, 45.9682];

    expect(distanceToSegmentMeters([Number.POSITIVE_INFINITY, 45.9], start, end)).toBeNaN();
    expect(
      distanceToSegmentMeters([6.9, 45.9], start, [6.9271] as unknown as [number, number]),
    ).toBeNaN();
    expect(distanceToSegmentMeters([6.9, 45.9], [Number.NaN, 45.9], end)).toBeNaN();
  });
});
