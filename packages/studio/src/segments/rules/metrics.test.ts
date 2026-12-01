import fc from "fast-check";
import type { Geometry } from "geojson";
import { expect, test } from "vite-plus/test";

import { type LngLat, routeLengthMeters } from "@mountaya/elements/camera";
import { segmentLineCoordinates } from "@mountaya/elements/geo";
import { haversineMeters } from "@mountaya/elements/profile";

import {
  hasFiniteCoordinates,
  pointAtFraction,
  projectOnSegment,
  segmentLengthMeters,
} from "./metrics.js";

/**
 * fractionOf is how far along the line a point projects, as {@link projectOnSegment} answers
 * it.
 */
const fractionOf = (
  geometry: Parameters<typeof projectOnSegment>[0],
  point: Parameters<typeof projectOnSegment>[1],
): number | null => projectOnSegment(geometry, point)?.fraction ?? null;

/** A linestring segment: a GeometryCollection wrapping a single LineString. */
const lineCollection = (coordinates: GeoJSON.Position[]): Geometry => ({
  geometries: [{ coordinates, type: "LineString" }],
  type: "GeometryCollection",
});

/**
 * A directions segment: a GeometryCollection of the routed LineString plus a
 * MultiPoint of via points. The via MultiPoint must be ignored by every reader.
 */
const directionsCollection = (line: GeoJSON.Position[], vias: GeoJSON.Position[]): Geometry => ({
  geometries: [
    { coordinates: line, type: "LineString" },
    { coordinates: vias, type: "MultiPoint" },
  ],
  type: "GeometryCollection",
});

// An equator-aligned line (lat 0) so great-circle distance is proportional to the longitude span:
// cumulative distance maps linearly onto longitude, which makes the fraction interpolation exactly
// predictable.
const equatorLine = lineCollection([
  [0, 0],
  [3, 0],
]);

test("segmentLineCoordinates concatenates leaf LineStrings and drops the via MultiPoint", () => {
  const geometry = directionsCollection(
    [
      [0, 0],
      [1, 0],
    ],
    [
      [0, 0],
      [1, 0],
    ],
  );

  expect(segmentLineCoordinates(geometry)).toEqual([
    [0, 0],
    [1, 0],
  ]);
});

test("segmentLineCoordinates returns an empty list for a geometry with no LineString", () => {
  expect(segmentLineCoordinates(null)).toEqual([]);
  expect(segmentLineCoordinates({ coordinates: [0, 0], type: "Point" })).toEqual([]);
});

test("segmentLengthMeters sums the great-circle length of the line", () => {
  const expected = haversineMeters([0, 0], [3, 0]);

  expect(segmentLengthMeters(equatorLine)).toBeCloseTo(expected, 6);
});

test("segmentLengthMeters ignores the directions via MultiPoint", () => {
  const geometry = directionsCollection(
    [
      [0, 0],
      [3, 0],
    ],
    // Vias far off the line: if they were measured, the length would change.
    [
      [0, 10],
      [3, 10],
    ],
  );

  expect(segmentLengthMeters(geometry)).toBeCloseTo(segmentLengthMeters(equatorLine), 6);
});

test("segmentLengthMeters measures a line as routeLengthMeters does, elevation dropped", () => {
  // The one polyline length the SDK publishes, so a segment's readout and a camera's route
  // length never disagree about the same line.
  const line: GeoJSON.Position[] = [
    [6.8652, 45.9237, 1035],
    [6.8712, 45.9301, 1180],
    [6.8801, 45.9354, 1422],
  ];
  const pairs: LngLat[] = [
    [6.8652, 45.9237],
    [6.8712, 45.9301],
    [6.8801, 45.9354],
  ];

  expect(segmentLengthMeters(lineCollection(line))).toBe(routeLengthMeters(pairs));
  expect(segmentLengthMeters(lineCollection(line))).toBeCloseTo(1_755.7, 0);
});

test("segmentLengthMeters is 0 for a line with fewer than two coordinates", () => {
  expect(segmentLengthMeters(lineCollection([[0, 0]]))).toBe(0);
  expect(segmentLengthMeters(lineCollection([]))).toBe(0);
});

test("pointAtFraction returns the endpoints at 0 and 1", () => {
  expect(pointAtFraction(equatorLine, 0)).toEqual([0, 0]);
  expect(pointAtFraction(equatorLine, 1)).toEqual([3, 0]);
});

test("pointAtFraction interpolates the first and second third along the path", () => {
  // On the equator, longitude is linear in distance, so ⅓ of [0,0]→[3,0] is lng 1
  // and ⅔ is lng 2.
  const firstThird = pointAtFraction(equatorLine, 1 / 3);
  const secondThird = pointAtFraction(equatorLine, 2 / 3);

  expect(firstThird?.[0]).toBeCloseTo(1, 6);
  expect(firstThird?.[1]).toBeCloseTo(0, 6);
  expect(secondThird?.[0]).toBeCloseTo(2, 6);
  expect(secondThird?.[1]).toBeCloseTo(0, 6);
});

test("pointAtFraction walks across multiple legs by cumulative distance", () => {
  // Two equal legs along the equator: the halfway point sits at the shared vertex.
  const twoLegs = lineCollection([
    [0, 0],
    [2, 0],
    [4, 0],
  ]);

  const half = pointAtFraction(twoLegs, 0.5);

  expect(half?.[0]).toBeCloseTo(2, 6);
  expect(half?.[1]).toBeCloseTo(0, 6);
});

test("pointAtFraction weights interpolation by leg length, not by vertex count", () => {
  // A short first leg then a long second leg: fraction 0.5 falls inside the long
  // leg, not at the first vertex (which sits at a tiny fraction of the total).
  const unevenLegs = lineCollection([
    [0, 0],
    [1, 0],
    [11, 0],
  ]);

  const half = pointAtFraction(unevenLegs, 0.5);

  // Total span is 11 (in equatorial lng units); half is lng ~5.5, well past the
  // first vertex at lng 1.
  expect(half?.[0]).toBeCloseTo(5.5, 4);
});

test("pointAtFraction clamps an out-of-range fraction to the endpoints", () => {
  expect(pointAtFraction(equatorLine, -1)).toEqual([0, 0]);
  expect(pointAtFraction(equatorLine, 2)).toEqual([3, 0]);
});

test("pointAtFraction clamps an infinite fraction to the endpoints, as any other out of range", () => {
  expect(pointAtFraction(equatorLine, Number.NEGATIVE_INFINITY)).toEqual([0, 0]);
  expect(pointAtFraction(equatorLine, Number.POSITIVE_INFINITY)).toEqual([3, 0]);
});

test("pointAtFraction answers null for a fraction that is no number, on any line", () => {
  const degenerate = lineCollection([
    [5, 5],
    [5, 5],
  ]);

  // NaN is on neither side of the range, so no end is its answer: clamped, it would compare
  // false against every leg and fall through to the line's last coordinate.
  expect(pointAtFraction(equatorLine, Number.NaN)).toBeNull();
  expect(pointAtFraction(degenerate, Number.NaN)).toBeNull();
});

test("pointAtFraction drops the elevation coordinate", () => {
  const line3d = lineCollection([
    [0, 0, 1000],
    [3, 0, 1200],
  ]);

  const point = pointAtFraction(line3d, 0.5);

  expect(point).toHaveLength(2);
  expect(point?.[0]).toBeCloseTo(1.5, 6);
});

test("pointAtFraction returns null when the segment has no line", () => {
  expect(pointAtFraction(null, 0.5)).toBeNull();
  expect(pointAtFraction({ coordinates: [0, 0], type: "Point" }, 0.5)).toBeNull();
});

test("pointAtFraction resolves every fraction to the one location of a zero-length line", () => {
  const degenerate = lineCollection([
    [5, 5],
    [5, 5],
  ]);

  expect(pointAtFraction(degenerate, 0)).toEqual([5, 5]);
  expect(pointAtFraction(degenerate, 0.5)).toEqual([5, 5]);
  expect(pointAtFraction(degenerate, 1)).toEqual([5, 5]);
});

test("projectOnSegment's fraction locates a point that lies exactly on the line", () => {
  const line = lineCollection([
    [0, 0],
    [4, 0],
  ]);

  expect(fractionOf(line, [1, 0])).toBeCloseTo(0.25, 6);
  expect(fractionOf(line, [2, 0])).toBeCloseTo(0.5, 6);
  expect(fractionOf(line, [3, 0])).toBeCloseTo(0.75, 6);
});

test("projectOnSegment's fraction snaps a point that misses the line onto it", () => {
  const line = lineCollection([
    [0, 0],
    [4, 0],
  ]);

  // A map click lands a few pixels off the itinerary; the split still happens on it.
  expect(fractionOf(line, [2, 0.02])).toBeCloseTo(0.5, 3);
});

test("projectOnSegment's fraction round-trips with pointAtFraction", () => {
  const line = lineCollection([
    [6, 45],
    [6.02, 45.01],
    [6.05, 45.005],
  ]);

  for (const fraction of [0.1, 0.35, 0.6, 0.9]) {
    const point = pointAtFraction(line, fraction);
    expect(point).not.toBeNull();
    expect(fractionOf(line, point as [number, number])).toBeCloseTo(fraction, 4);
  }
});

test("projectOnSegment's fraction clamps a point beyond either end to the endpoint fraction", () => {
  const line = lineCollection([
    [0, 0],
    [4, 0],
  ]);

  expect(fractionOf(line, [-5, 0])).toBe(0);
  expect(fractionOf(line, [9, 0])).toBe(1);
});

test("projectOnSegment's fraction ignores the via MultiPoint of a directions segment", () => {
  const routed = directionsCollection(
    [
      [0, 0],
      [4, 0],
    ],
    [
      [0, 0],
      [40, 40],
    ],
  );

  expect(fractionOf(routed, [2, 0])).toBeCloseTo(0.5, 6);
});

test("projectOnSegment's fraction returns null when there is no line to locate a fraction in", () => {
  expect(fractionOf(null, [0, 0])).toBeNull();
  expect(fractionOf({ coordinates: [0, 0], type: "Point" }, [0, 0])).toBeNull();
  expect(
    fractionOf(
      lineCollection([
        [5, 5],
        [5, 5],
      ]),
      [5, 5],
    ),
  ).toBeNull();
});

test("projectOnSegment reports the location on the line, not the point handed to it", () => {
  // A point a degree north of the equator-aligned line projects straight down onto it:
  // the fraction says where along, and the location is what a preview marker sits at.
  const projection = projectOnSegment(equatorLine, [1, 1]);

  expect(projection?.fraction).toBeCloseTo(1 / 3, 6);
  expect(projection?.point[0]).toBeCloseTo(1, 6);
  expect(projection?.point[1]).toBeCloseTo(0, 6);
});

test("projectOnSegment measures how far off the line the point was", () => {
  // The distance is the whole reason the projection is not the last word: every point
  // on earth projects onto some part of every line, so only this number can say the
  // point was never aimed at it.
  const onLine = projectOnSegment(equatorLine, [2, 0]);
  expect(onLine?.distanceMeters).toBeCloseTo(0, 3);

  // One degree of latitude is ~111 km anywhere.
  const offLine = projectOnSegment(equatorLine, [2, 1]);
  expect(offLine?.distanceMeters).toBeGreaterThan(110_000);
  expect(offLine?.distanceMeters).toBeLessThan(112_000);
});

test("projectOnSegment ignores a directions segment's via points", () => {
  // The vias are not the path: a point projecting near a via but far from the routed
  // line must measure against the LINE, the same rule every other reader follows.
  const routed = directionsCollection(
    [
      [0, 0],
      [4, 0],
    ],
    [
      [0, 0],
      [40, 40],
    ],
  );

  expect(projectOnSegment(routed, [2, 0])?.distanceMeters).toBeCloseTo(0, 3);
});

/**
 * A segment drawn as two tracks along the equator, each one degree long, with a jump of eight
 * degrees between them: the `MultiLineString` most GPX converters write.
 */
const twoTracks: Geometry = {
  coordinates: [
    [
      [0, 0],
      [1, 0],
    ],
    [
      [9, 0],
      [10, 0],
    ],
  ],
  type: "MultiLineString",
};

test("segmentLengthMeters sums the lines of a segment and charges nothing for the jump between them", () => {
  const oneDegree = haversineMeters([0, 0], [1, 0]);

  expect(segmentLengthMeters(twoTracks)).toBeCloseTo(2 * oneDegree, 3);
});

test("pointAtFraction walks each line of a segment and never lands in the jump between two", () => {
  const quarter = pointAtFraction(twoTracks, 0.25);
  const threeQuarters = pointAtFraction(twoTracks, 0.75);

  expect(quarter?.[0]).toBeCloseTo(0.5, 6);
  expect(threeQuarters?.[0]).toBeCloseTo(9.5, 6);
  // Half-way is where the first line ends, which is as far as half the length walks.
  expect(pointAtFraction(twoTracks, 0.5)).toEqual([1, 0]);
  expect(pointAtFraction(twoTracks, 0)).toEqual([0, 0]);
  expect(pointAtFraction(twoTracks, 1)).toEqual([10, 0]);
});

test("projectOnSegment projects a point beside the jump onto the nearer line, never onto the jump", () => {
  // Three degrees past the first line's end and five short of the second line's start.
  const projection = projectOnSegment(twoTracks, [4, 0]);

  expect(projection?.point).toEqual([1, 0]);
  expect(projection?.fraction).toBeCloseTo(0.5, 6);
  expect(projection?.distanceMeters).toBeCloseTo(haversineMeters([1, 0], [4, 0]), 3);
});

test("projectOnSegment's fraction and pointAtFraction agree on a segment of several lines", () => {
  for (const fraction of [0.1, 0.4, 0.6, 0.9]) {
    const point = pointAtFraction(twoTracks, fraction);
    expect(point).not.toBeNull();
    if (point) {
      expect(fractionOf(twoTracks, point)).toBeCloseTo(fraction, 6);
    }
  }
});

test("hasFiniteCoordinates passes a line whose every longitude and latitude is finite", () => {
  expect(hasFiniteCoordinates(equatorLine)).toBe(true);
  // A line outside the world is finite all the same: the range is another rule's.
  expect(
    hasFiniteCoordinates(
      lineCollection([
        [720, 400],
        [721, 401],
      ]),
    ),
  ).toBe(true);
});

test.each([
  ["a longitude that is no number", [Number.NaN, 45]],
  ["a latitude that is no number", [6, Number.NaN]],
  ["an infinite longitude", [Number.POSITIVE_INFINITY, 45]],
  ["an infinite latitude", [6, Number.NEGATIVE_INFINITY]],
  ["no latitude", [6]],
  ["no member", []],
])("hasFiniteCoordinates refuses a line holding a coordinate with %s", (_name, bad) => {
  expect(hasFiniteCoordinates(lineCollection([[6, 45], bad, [7, 46]]))).toBe(false);
  expect(hasFiniteCoordinates(lineCollection([bad]))).toBe(false);
});

test("hasFiniteCoordinates reads every line of a segment and none of its via points", () => {
  const secondLineBad: Geometry = {
    coordinates: [
      [
        [0, 0],
        [1, 0],
      ],
      [
        [2, 0],
        [Number.NaN, 0],
      ],
    ],
    type: "MultiLineString",
  };
  expect(hasFiniteCoordinates(secondLineBad)).toBe(false);

  // The via MultiPoint is no line, so a via that is no number is not this rule's to refuse.
  expect(
    hasFiniteCoordinates(
      directionsCollection(
        [
          [0, 0],
          [3, 0],
        ],
        [[Number.NaN, 0]],
      ),
    ),
  ).toBe(true);
});

test("hasFiniteCoordinates leaves the elevation unread", () => {
  expect(
    hasFiniteCoordinates(
      lineCollection([
        [0, 0, Number.NaN],
        [3, 0, Number.POSITIVE_INFINITY],
      ]),
    ),
  ).toBe(true);
});

test("hasFiniteCoordinates answers true for a geometry with no line", () => {
  expect(hasFiniteCoordinates(null)).toBe(true);
  expect(hasFiniteCoordinates(undefined)).toBe(true);
  expect(hasFiniteCoordinates({ coordinates: [Number.NaN, 0], type: "Point" })).toBe(true);
  expect(hasFiniteCoordinates(lineCollection([]))).toBe(true);
});

/** Lines the walk cannot stand on: each holds a coordinate that is no finite pair. */
const unwalkableLines: ReadonlyArray<readonly [string, GeoJSON.Position[]]> = [
  [
    "a coordinate that is no number between two that are",
    [
      [6, 45],
      [Number.NaN, 45.1],
      [7, 46],
    ],
  ],
  [
    "an infinite coordinate at its end",
    [
      [6, 45],
      [Number.POSITIVE_INFINITY, 45.1],
    ],
  ],
  ["one coordinate that is no number", [[Number.NaN, 45]]],
  ["a coordinate with no latitude", [[6], [6.1]]],
];

test.each(unwalkableLines)(
  "pointAtFraction answers null for a line that holds %s",
  (_name, coordinates) => {
    const geometry = lineCollection(coordinates);

    // A walk over a length that is no number would answer the line's last coordinate at every
    // fraction, which is a location nobody asked for.
    for (const fraction of [0, 0.5, 1]) {
      expect(pointAtFraction(geometry, fraction)).toBeNull();
    }
  },
);

test.each(unwalkableLines)(
  "projectOnSegment answers null for a line that holds %s",
  (_name, coordinates) => {
    const geometry = lineCollection(coordinates);

    expect(projectOnSegment(geometry, [6.5, 45.5])).toBeNull();
    expect(fractionOf(geometry, [6.5, 45.5])).toBeNull();
  },
);

test("the walk reads no elevation, so a line whose third member is no number is walked", () => {
  const geometry = lineCollection([
    [0, 0, Number.NaN],
    [3, 0, Number.POSITIVE_INFINITY],
  ]);

  expect(pointAtFraction(geometry, 1 / 3)).toEqual([expect.closeTo(1, 4), expect.closeTo(0, 4)]);
  expect(fractionOf(geometry, [1, 0])).toBeCloseTo(1 / 3, 4);
});

// A leg along the equator that crosses the antimeridian the short way: two tenths of a degree,
// from 179.9 east to 179.9 west.
const antimeridianLine = lineCollection([
  [179.9, 0],
  [-179.9, 0],
]);

test("pointAtFraction walks a leg across the antimeridian the short way", () => {
  const middle = pointAtFraction(antimeridianLine, 0.5);
  const beyond = pointAtFraction(antimeridianLine, 0.75);

  // The plain difference of the two longitudes is -359.8, whose half lands on Greenwich.
  expect(Math.abs(middle?.[0] ?? 0)).toBeCloseTo(180, 9);
  expect(middle?.[1]).toBe(0);
  // A longitude past the antimeridian is written inside the range the wire takes.
  expect(beyond?.[0]).toBeCloseTo(-179.95, 9);
  expect(beyond?.[1]).toBe(0);
});

test("pointAtFraction answers a leg that stays on one side digit for digit", () => {
  // The short way is the subtraction where the leg never crosses, so nothing is rounded.
  expect(pointAtFraction(equatorLine, 1 / 3)?.[0]).toBe(0 + (3 - 0) * (1 / 3));
});

test("projectOnSegment projects a click beside a leg across the antimeridian onto that leg", () => {
  // A hundred meters or so north of the leg, three quarters of the way along it.
  const projection = projectOnSegment(antimeridianLine, [-179.95, 0.001]);

  expect(projection?.fraction).toBeCloseTo(0.75, 6);
  expect(projection?.point[0]).toBeCloseTo(-179.95, 9);
  expect(projection?.point[1]).toBeCloseTo(0, 9);
  expect(projection?.distanceMeters).toBeCloseTo(
    haversineMeters([-179.95, 0], [-179.95, 0.001]),
    3,
  );
});

test("projectOnSegment reads a click on the far side of the antimeridian from a leg as near it", () => {
  // The leg stays east of the antimeridian and the click lands just west of it: a twentieth of
  // a degree past the leg's end, and the whole planet away in plain longitude.
  const eastern = lineCollection([
    [179.8, 0],
    [179.9, 0],
  ]);

  const projection = projectOnSegment(eastern, [-179.95, 0]);

  expect(projection?.fraction).toBe(1);
  expect(projection?.point).toEqual([179.9, 0]);
  expect(projection?.distanceMeters).toBeCloseTo(haversineMeters([179.9, 0], [-179.95, 0]), 3);
});

test("projectOnSegment's fraction and pointAtFraction agree across the antimeridian", () => {
  for (const fraction of [0.1, 0.25, 0.5, 0.9]) {
    const point = pointAtFraction(antimeridianLine, fraction);
    expect(point).not.toBeNull();

    expect(fractionOf(antimeridianLine, point ?? [0, 0])).toBeCloseTo(fraction, 6);
  }
});

test("projectOnSegment picks the leg across the antimeridian over a farther one", () => {
  // Two legs: one across the antimeridian on the equator, one a degree north of it.
  const chain = lineCollection([
    [179.9, 0],
    [-179.9, 0],
    [-179.9, 1],
  ]);

  const projection = projectOnSegment(chain, [-179.95, 0.0005]);

  // In plain longitude the first leg spans the planet and the click reads as 359.85 degrees
  // from its start, so the search lands on the wrong end of it.
  expect(projection?.point[0]).toBeCloseTo(-179.95, 9);
  expect(projection?.point[1]).toBeCloseTo(0, 9);
});

test("a line of finite coordinates measures a finite length, any number of turns round the planet", () => {
  // Far past any coordinate a map counts to: a longitude a million turns round, a latitude as far
  // past a pole.
  const degrees = fc.double({ max: 360e6, min: -360e6, noNaN: true });
  const position = fc.tuple(degrees, degrees);

  fc.assert(
    fc.property(fc.array(position, { maxLength: 12 }), (coordinates) => {
      const line = lineCollection(coordinates);

      expect(hasFiniteCoordinates(line)).toBe(true);
      expect(Number.isFinite(segmentLengthMeters(line))).toBe(true);
    }),
  );
});

test("two finite coordinates whose span overflows a double measure no finite length", () => {
  // Each member is a finite number and their difference is not: the largest double, east and
  // west. A read that states a length tests the length too, since the coordinates alone pass.
  const line = lineCollection([
    [-Number.MAX_VALUE, 0],
    [Number.MAX_VALUE, 0],
  ]);

  expect(hasFiniteCoordinates(line)).toBe(true);
  expect(Number.isFinite(segmentLengthMeters(line))).toBe(false);
  expect(pointAtFraction(line, 0.5)).toBeNull();
  expect(projectOnSegment(line, [0, 0])).toBeNull();
});
