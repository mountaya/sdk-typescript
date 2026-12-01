import type { Position } from "geojson";
import { beforeEach, expect, test } from "vite-plus/test";

import { haversineMeters } from "@mountaya/elements/profile";

import { dataSpies, dataStub } from "../../../test/editorTestHelpers.js";
import {
  cornerRoute,
  keepsInOrder,
  zigzagThenLongEdges,
} from "../../../test/freehandTestHelpers.js";
import {
  densifyFreehandLine,
  densifyLine,
  fitFreehandLines,
  freehandInsertBudget,
  LINESTRING_PROFILE_INTERVAL_METERS,
  LINESTRING_PROFILE_MAX_SAMPLES,
  LINESTRING_PROFILE_MIN_SAMPLES,
  lineLengthMeters,
  MAX_SEGMENT_POSITIONS,
  profileSampleCap,
} from "./densify.js";
import { buildAnalyzeFn } from "./routing.js";

/**
 * The profile of a drawn line: how `densifyLine` samples it and what `buildAnalyzeFn` asks of
 * the analysis and answers from it.
 *
 * `buildAnalyzeFn` reaches `client.data.analyzeGeometry` on the client it is handed, so its seam
 * is `dataStub` and its spy is `dataSpies`: the client, and no module.
 */

beforeEach(() => {
  dataSpies.analyzeGeometry.mockReset();
  dataSpies.analyzeGeometry.mockImplementation(
    // The operation answers with a RESULT carrying the analysis AND the duration, not with
    // the analysis. The envelope is part of the shape under test: buildAnalyzeFn unwraps it,
    // and a fake that returned the analysis bare would let a missing unwrap pass here and
    // fail in production. The duration is deliberately unrelated to the line's length, so an
    // assertion on it cannot be satisfied by a distance/speed estimate computed locally.
    async (params: { activity: string; coordinates: number[][] }) => ({
      analysis: {
        // The advisory block the query always selects, here crossing nothing.
        advisories: {
          restrictedAccess: false,
          roadAccessInfo: [],
          tollway: false,
          tollwayInfo: [],
        },
        elevation: {
          altitude: { max: 1900, min: 1200 },
          ascent: 350,
          descent: 120,
          gradient: { max: 18, min: -9 },
        },
        // One elevation per input coordinate in order: the wire contract buildAnalyzeFn
        // zips onto the line it sent. The count follows the densified sample count, so it
        // is derived from the coordinates the query received rather than a fixed list.
        elevations: params.coordinates.map((_coordinate, index) => 1200 + index),
        slopeInfo: [{ fromIndex: 0, toIndex: 2, value: 12 }],
        speedInfo: [{ fromIndex: 0, toIndex: 2, value: 3.2 }],
        surfaceInfo: [{ fromIndex: 0, toIndex: 2, value: "COMPACTED_GRAVEL" }],
        trailDifficultyInfo: [{ fromIndex: 0, toIndex: 2, value: "MOUNTAIN_HIKING" }],
        wayTypeInfo: [{ fromIndex: 0, toIndex: 2, value: "TRACK" }],
      },
      duration: 18720,
    }),
  );
});

// The drawn freehand line buildAnalyzeFn densifies then analyzes. Its ~1.9km of
// edges densify to dozens of samples at the 50m interval; a fixed 3-tuple so the
// per-vertex assertions can index it without a bounds check.
const freehandLine: [[number, number], [number, number], [number, number]] = [
  [6, 45],
  [6.01, 45.005],
  [6.02, 45.01],
];

test("buildAnalyzeFn densifies the drawn line, analyzes the densified coordinates, and zips them into a 3D LineString", async () => {
  const analyze = buildAnalyzeFn(dataStub);

  const route = await analyze("hiking-and-trail", freehandLine);

  // The drawn line is densified to a ~50m sampling BEFORE the query, so the profile
  // follows the terrain between the sparse drawn vias; the analyze runs for the
  // densified coordinates under the mapped activity enum.
  const call = dataSpies.analyzeGeometry.mock.calls[0];
  expect(call?.[0].activity).toBe("HIKING_AND_TRAIL");
  const sent = call?.[0].coordinates ?? [];
  expect(sent.length).toBeGreaterThan(freehandLine.length);
  // Densifying keeps the drawn endpoints in place (each narrowed to [lng, lat]).
  expect(sent[0]).toEqual([6, 45]);
  expect(sent.at(-1)).toEqual([6.02, 45.01]);

  if (!route) {
    throw new Error("buildAnalyzeFn returned null for a valid line");
  }

  // The geometry is the DENSIFIED line (not a snapped route) zipped 1:1 with the
  // per-coordinate elevations into a 3D LineString, one altitude per sample.
  expect(route.geometry.type).toBe("LineString");
  expect(route.geometry.coordinates).toHaveLength(sent.length);
  expect(route.geometry.coordinates.every((coordinate) => coordinate.length === 3)).toBe(true);
  // The first sample is the drawn head lifted with its altitude (elevations index 0).
  expect(route.geometry.coordinates[0]).toEqual([6, 45, 1200]);

  // Freehand is unrouted, not untimed: the duration is the one the query integrated over
  // the analyzed ground, carried through verbatim rather than re-derived here. 18720 s is
  // unrelated to this line's length, so a locally computed distance/speed estimate could
  // not produce it: the figure can only have come off the response.
  expect(route.duration).toBe(18720);
  // The distance is the densified line's own great-circle length, which equals the drawn
  // line's by construction (densifying inserts points along the same arc).
  const drawnMeters =
    haversineMeters(freehandLine[0], freehandLine[1]) +
    haversineMeters(freehandLine[1], freehandLine[2]);
  expect(route.distance).toBeCloseTo(drawnMeters, 3);

  // The elevation summary maps the GraphQL altitude/gradient ranges onto the
  // flat SegmentRouteElevation shape.
  expect(route.elevation).toEqual({
    altitudeMax: 1900,
    altitudeMin: 1200,
    ascent: 350,
    descent: 120,
    gradientMax: 18,
    gradientMin: -9,
  });

  // The analysis maps onto the snake_case index + lower-case REST enum shape the
  // persisted segment carries, exactly as the directions buildRouteFn does.
  expect(route.analysis).toEqual({
    slopeInfo: [{ from_index: 0, to_index: 2, value: 12 }],
    // The resolved speed rides through as the plain number it is: slope and speed carry no
    // vocabulary, so only the indices are renamed.
    speedInfo: [{ from_index: 0, to_index: 2, value: 3.2 }],
    surfaceInfo: [{ from_index: 0, to_index: 2, value: "compacted-gravel" }],
    trailDifficultyInfo: [{ from_index: 0, to_index: 2, value: "mountain-hiking" }],
    wayTypeInfo: [{ from_index: 0, to_index: 2, value: "track" }],
  });
});

test("buildAnalyzeFn returns null below the two-point floor without issuing a query", async () => {
  const analyze = buildAnalyzeFn(dataStub);

  const route = await analyze("hiking-and-trail", [[6, 45]]);

  expect(route).toBeNull();
  // A single point cannot form a line, so no analyze round-trip is made.
  expect(dataSpies.analyzeGeometry).not.toHaveBeenCalled();
});

test("buildAnalyzeFn absorbs a thrown analyzeGeometry into null", async () => {
  dataSpies.analyzeGeometry.mockRejectedValueOnce(new Error("transport failed"));
  const analyze = buildAnalyzeFn(dataStub);

  const route = await analyze("hiking-and-trail", freehandLine);

  // A thrown query (transport, an unknown slug, a partial response) is absorbed
  // into null so the engine renders a cleared profile rather than surfacing it.
  expect(route).toBeNull();
});

test("buildAnalyzeFn leaves a line whose only edge is under the interval undensified", async () => {
  const analyze = buildAnalyzeFn(dataStub);

  // A ~8m edge is under the ~50m sampling interval, so densifying inserts nothing and
  // the analyze runs for the two drawn coordinates as-is.
  const shortLine: [[number, number], [number, number]] = [
    [6, 45],
    [6.0001, 45],
  ];
  const route = await analyze("hiking-and-trail", shortLine);

  expect(dataSpies.analyzeGeometry).toHaveBeenCalledWith({
    activity: "HIKING_AND_TRAIL",
    coordinates: [
      [6, 45],
      [6.0001, 45],
    ],
  });

  if (!route) {
    throw new Error("buildAnalyzeFn returned null for a valid line");
  }

  // The two coordinates zip with their altitudes into a 3D LineString.
  expect(route.geometry.coordinates).toEqual([
    [6, 45, 1200],
    [6.0001, 45, 1201],
  ]);
});

// The densifyLine tests below bound each inserted sub-edge by its ground distance in meters,
// which `haversineMeters` measures directly.

test("densifyLine inserts points so no sub-edge exceeds the interval and keeps the endpoints", () => {
  const line: Position[] = [
    [6, 45],
    [6, 45.01],
  ];
  const densified = densifyLine(
    line,
    LINESTRING_PROFILE_INTERVAL_METERS,
    LINESTRING_PROFILE_MAX_SAMPLES,
  );

  // A ~1.1km edge splits into many sub-steps, each at or under the 50m interval.
  expect(densified.length).toBeGreaterThan(line.length);
  for (let index = 1; index < densified.length; index += 1) {
    const previous = densified[index - 1];
    const current = densified[index];
    if (!previous || !current) {
      throw new Error("densified line has a gap");
    }

    expect(haversineMeters(previous, current)).toBeLessThanOrEqual(
      LINESTRING_PROFILE_INTERVAL_METERS + 1e-6,
    );
  }

  // The drawn endpoints are preserved (narrowed to 2D) at the ends.
  expect(densified[0]).toEqual([6, 45]);
  expect(densified.at(-1)).toEqual([6, 45.01]);
});

test("densifyLine keeps every original vertex in place", () => {
  const line: Position[] = [
    [6, 45],
    [6.01, 45.005],
    [6.02, 45.01],
  ];
  const densified = densifyLine(
    line,
    LINESTRING_PROFILE_INTERVAL_METERS,
    LINESTRING_PROFILE_MAX_SAMPLES,
  );

  // Every drawn vertex survives the densification, in order (head first, tail last).
  for (const vertex of line) {
    expect(densified.some((point) => point[0] === vertex[0] && point[1] === vertex[1])).toBe(true);
  }

  expect(densified[0]).toEqual([6, 45]);
  expect(densified.at(-1)).toEqual([6.02, 45.01]);
});

test("densifyLine coarsens the interval to hold the sample count near the cap on a long line", () => {
  const line: Position[] = [
    [6, 45],
    [7, 46],
  ];
  const maxSamples = 10;
  const densified = densifyLine(line, LINESTRING_PROFILE_INTERVAL_METERS, maxSamples);

  // Sampling this ~135km line at 50m would be thousands of points; the interval
  // coarsens to lineLength / maxSamples so the count stays near the cap (the drawn
  // endpoints ride along, so it lands a hair above).
  expect(densified.length).toBeGreaterThan(line.length);
  expect(densified.length).toBeLessThanOrEqual(maxSamples + 2);

  // The coarsened spacing is far wider than the requested 50m interval.
  const first = densified[0];
  const second = densified[1];
  if (!first || !second) {
    throw new Error("expected at least two densified points");
  }

  expect(haversineMeters(first, second)).toBeGreaterThan(LINESTRING_PROFILE_INTERVAL_METERS);
});

test("densifyLine inserts nothing when the only edge is already under the interval", () => {
  const line: Position[] = [
    [6, 45],
    [6.0001, 45],
  ];

  // A ~8m edge is under the 50m interval, so the line is returned as its two
  // endpoints with no inserted samples.
  expect(
    densifyLine(line, LINESTRING_PROFILE_INTERVAL_METERS, LINESTRING_PROFILE_MAX_SAMPLES),
  ).toEqual([
    [6, 45],
    [6.0001, 45],
  ]);
});

test("densifyLine narrows a sub-two-point line to 2D without inserting", () => {
  // A line that cannot form an edge is returned narrowed to [lng, lat]: an empty line
  // stays empty, a single 3D point drops its elevation ordinate.
  expect(
    densifyLine([], LINESTRING_PROFILE_INTERVAL_METERS, LINESTRING_PROFILE_MAX_SAMPLES),
  ).toEqual([]);
  expect(
    densifyLine(
      [[6, 45, 1200]],
      LINESTRING_PROFILE_INTERVAL_METERS,
      LINESTRING_PROFILE_MAX_SAMPLES,
    ),
  ).toEqual([[6, 45]]);
});

test("densifyLine preserves the drawn line's great-circle length", () => {
  const line: Position[] = [
    [6, 45],
    [6.02, 45.03],
  ];
  const densified = densifyLine(
    line,
    LINESTRING_PROFILE_INTERVAL_METERS,
    LINESTRING_PROFILE_MAX_SAMPLES,
  );

  const start = line[0];
  const end = line[1];
  if (!start || !end) {
    throw new Error("the fixture line is missing an endpoint");
  }

  let densifiedMeters = 0;
  for (let index = 1; index < densified.length; index += 1) {
    const previous = densified[index - 1];
    const current = densified[index];
    if (previous && current) {
      densifiedMeters += haversineMeters(previous, current);
    }
  }

  // Densifying inserts points along the same great circle, so the summed length is
  // unchanged: the analyze reports the drawn line's own length.
  expect(densifiedMeters).toBeCloseTo(haversineMeters(start, end), 6);
});

test("profileSampleCap is the floor for a line too short to need more, a length of zero or under included", () => {
  for (const meters of [0, 1, LINESTRING_PROFILE_INTERVAL_METERS, 5_000, -1, -1e9]) {
    expect(profileSampleCap(meters), `${meters} m`).toBe(LINESTRING_PROFILE_MIN_SAMPLES);
  }
});

test("profileSampleCap leaves the floor at the length whose samples at the interval pass it", () => {
  // One sample per interval plus the two ends: the floor stands until that count passes it.
  const atFloor = (LINESTRING_PROFILE_MIN_SAMPLES - 2) * LINESTRING_PROFILE_INTERVAL_METERS;

  expect(profileSampleCap(atFloor)).toBe(LINESTRING_PROFILE_MIN_SAMPLES);
  expect(profileSampleCap(atFloor + LINESTRING_PROFILE_INTERVAL_METERS - 0.001)).toBe(
    LINESTRING_PROFILE_MIN_SAMPLES,
  );
  expect(profileSampleCap(atFloor + LINESTRING_PROFILE_INTERVAL_METERS)).toBe(
    LINESTRING_PROFILE_MIN_SAMPLES + 1,
  );
});

test("profileSampleCap grows by one sample per interval between its floor and its ceiling", () => {
  expect(profileSampleCap(50_000)).toBe(50_000 / LINESTRING_PROFILE_INTERVAL_METERS + 2);
  expect(profileSampleCap(100_000)).toBe(100_000 / LINESTRING_PROFILE_INTERVAL_METERS + 2);
  expect(profileSampleCap(100_049)).toBe(100_000 / LINESTRING_PROFILE_INTERVAL_METERS + 2);
});

test("profileSampleCap stops at the ceiling, for the length that reaches it and for any longer one", () => {
  const atCeiling = (LINESTRING_PROFILE_MAX_SAMPLES - 2) * LINESTRING_PROFILE_INTERVAL_METERS;

  expect(profileSampleCap(atCeiling - LINESTRING_PROFILE_INTERVAL_METERS)).toBe(
    LINESTRING_PROFILE_MAX_SAMPLES - 1,
  );
  expect(profileSampleCap(atCeiling)).toBe(LINESTRING_PROFILE_MAX_SAMPLES);
  expect(profileSampleCap(atCeiling + LINESTRING_PROFILE_INTERVAL_METERS)).toBe(
    LINESTRING_PROFILE_MAX_SAMPLES,
  );
  expect(profileSampleCap(1e12)).toBe(LINESTRING_PROFILE_MAX_SAMPLES);
  expect(profileSampleCap(Number.POSITIVE_INFINITY)).toBe(LINESTRING_PROFILE_MAX_SAMPLES);
});

test("profileSampleCap is the floor for a length that is no number", () => {
  expect(profileSampleCap(Number.NaN)).toBe(LINESTRING_PROFILE_MIN_SAMPLES);
});

test("densifyLine keeps both vertices of a line of no length, and inserts nothing between them", () => {
  const still: Position[] = [
    [6, 45],
    [6, 45],
  ];

  expect(densifyLine(still, LINESTRING_PROFILE_INTERVAL_METERS, 400)).toEqual(still);
  // A repeated vertex inside a longer line is kept too, and the edge after it is still sampled.
  const paused = densifyLine(
    [
      [6, 45],
      [6, 45],
      [6.01, 45],
    ],
    LINESTRING_PROFILE_INTERVAL_METERS,
    400,
  );

  expect(paused.slice(0, 2)).toEqual(still);
  expect(paused.at(-1)).toEqual([6.01, 45]);
  expect(paused.length).toBeGreaterThan(3);
});

test("densifyLine answers an empty line for an empty line", () => {
  expect(densifyLine([], LINESTRING_PROFILE_INTERVAL_METERS, 400)).toEqual([]);
});

test("densifyLine reads an interval of zero or under as the finest spacing its budget allows", () => {
  const drawn: Position[] = [
    [6, 45],
    [6.05, 45.05],
  ];

  // The interval is never finer than the line's length over the budget, so the one edge splits
  // into as many steps as the budget holds and no more, whatever interval was asked.
  for (const interval of [0, -50]) {
    const densified = densifyLine(drawn, interval, 400);

    // A division that lands a hair over a whole number rounds up to one step more, which is
    // the bound the rule states: never more than the budget between the vertices.
    expect(densified.length).toBeGreaterThanOrEqual(drawn.length + 399);
    expect(densified.length).toBeLessThanOrEqual(drawn.length + 400);
    expect(densified[0]).toEqual([6, 45]);
    expect(densified.at(-1)).toEqual([6.05, 45.05]);
  }

  // A line of no length has nothing to sample at any interval.
  expect(
    densifyLine(
      [
        [6, 45],
        [6, 45],
      ],
      0,
      400,
    ),
  ).toHaveLength(2);
});

test("densifyLine drops the altitude a drawn vertex carries: what it answers is the ground line", () => {
  const lifted: Position[] = [
    [6, 45, 1200],
    [6.0001, 45, 1210],
  ];

  expect(densifyLine(lifted, LINESTRING_PROFILE_INTERVAL_METERS, 400)).toEqual([
    [6, 45],
    [6.0001, 45],
  ]);
});

test("densifyLine answers the count the coarsened interval gives when the budget binds: each edge rounds its steps up", () => {
  // Two edges of one degree of meridian each, about 111 km, against a budget of ten samples.
  const long: Position[] = [
    [0, 0],
    [0, 1],
    [0, 2],
  ];

  const densified = densifyLine(long, LINESTRING_PROFILE_INTERVAL_METERS, 10);

  // The interval coarsens to a tenth of the whole, so each edge splits into five steps: four
  // points between its ends. The three vertices are kept beside the eight inserted.
  expect(densified).toHaveLength(long.length + 8);
  expect(densified[5]).toEqual([0, 1]);
  expect(densified.at(-1)).toEqual([0, 2]);
});

test("buildAnalyzeFn leaves a sample flat where the answer holds no elevation for it", async () => {
  // A partial answer: fewer elevations than the coordinates sent.
  dataSpies.analyzeGeometry.mockImplementationOnce(
    async (params: { activity: string; coordinates: number[][] }) => ({
      analysis: {
        advisories: {
          restrictedAccess: false,
          roadAccessInfo: [],
          tollway: false,
          tollwayInfo: [],
        },
        elevation: {
          altitude: { max: 1900, min: 1200 },
          ascent: 0,
          descent: 0,
          gradient: { max: 0, min: 0 },
        },
        elevations: [1200],
        slopeInfo: [],
        speedInfo: [],
        surfaceInfo: [],
        trailDifficultyInfo: [],
        wayTypeInfo: [],
      },
      duration: params.coordinates.length,
    }),
  );
  const analyze = buildAnalyzeFn(dataStub);

  const route = await analyze("hiking-and-trail", [
    [6, 45],
    [6.0001, 45],
  ]);

  // The first pair is lifted by the one elevation answered, and the second stays a pair: no
  // altitude of zero is written where none was read.
  expect(route?.geometry.coordinates).toEqual([
    [6, 45, 1200],
    [6.0001, 45],
  ]);
  expect(route?.duration).toBe(2);
});

test("buildAnalyzeFn answers the drawn line's own length, whatever the answer carries", async () => {
  const analyze = buildAnalyzeFn(dataStub);

  const route = await analyze("hiking-and-trail", freehandLine);

  const drawnMeters =
    haversineMeters(freehandLine[0], freehandLine[1]) +
    haversineMeters(freehandLine[1], freehandLine[2]);
  expect(route?.distance).toBeCloseTo(drawnMeters, 3);
  expect(route?.geometry.coordinates.at(-1)?.slice(0, 2)).toEqual([...freehandLine[2]]);
});

// The position ceiling (D57). The segment-save path densifies a freehand line within its sample
// budget shortened so that the line and the drawn vertices kept beside it fit the positions a
// segment write takes, and the preview densifies within the same budget, so a long line drawn
// with a few thousand vertices is sampled as coarsely live as it is once saved. The fixtures are
// the save path's own (zigzagThenLongEdges), at the same counts and lengths.

/**
 * keptBeside restates the save path's rule for keeping a line's drawn vertices beside it: they
 * number fewer than the sample budget of the line's length as stored, to the centimeter.
 */
const keptBeside = (line: Position[]): boolean =>
  line.length < profileSampleCap(Math.round(lineLengthMeters(line) * 100) / 100);

/**
 * positionsAtTheFullBudget is what the save path stored for a line before the ceiling shortened
 * its budget: the line densified within its whole sample budget, and the vertices kept beside it.
 * A fixture asserts it passes the ceiling, which is its proof that it reproduces the case.
 */
const positionsAtTheFullBudget = (line: Position[]): number =>
  densifyLine(line, LINESTRING_PROFILE_INTERVAL_METERS, profileSampleCap(lineLengthMeters(line)))
    .length + (keptBeside(line) ? line.length : 0);

test.each([
  ["a sparse drawn line", 2, LINESTRING_PROFILE_MIN_SAMPLES, true, LINESTRING_PROFILE_MIN_SAMPLES],
  ["vertices and a full budget that fit exactly", 3000, LINESTRING_PROFILE_MAX_SAMPLES, true, 4000],
  ["vertices kept beside a line past it", 3900, LINESTRING_PROFILE_MAX_SAMPLES, true, 2200],
  [
    "the most vertices still kept beside the line",
    3999,
    LINESTRING_PROFILE_MAX_SAMPLES,
    true,
    2002,
  ],
  ["a dense track stored bare", 9000, LINESTRING_PROFILE_MAX_SAMPLES, false, 1000],
  ["a dense track the budget fits bare", 6000, LINESTRING_PROFILE_MAX_SAMPLES, false, 4000],
  [
    "a track already at the ceiling",
    MAX_SEGMENT_POSITIONS,
    LINESTRING_PROFILE_MAX_SAMPLES,
    false,
    0,
  ],
  [
    "a line past the ceiling",
    MAX_SEGMENT_POSITIONS + 2000,
    LINESTRING_PROFILE_MAX_SAMPLES,
    false,
    -2000,
  ],
] as const)(
  "freehandInsertBudget leaves room for the vertices kept: %s",
  (_name, drawn, sampleCap, keepsVias, want) => {
    // The save path's own rows: the sample budget where the ceiling leaves room for it, shortened
    // by the drawn vertices, twice over when they are kept beside the line, and nothing to insert
    // once the vertices alone hold the ceiling.
    expect(freehandInsertBudget(drawn, sampleCap, keepsVias)).toBe(want);
  },
);

test("densifyFreehandLine densifies a sparse line within its whole sample budget", () => {
  // Three vertices leave the ceiling all the room the budget asks for, so the line is the one
  // densifying at the full budget answers.
  expect(densifyFreehandLine(freehandLine)).toEqual(
    densifyLine(
      freehandLine,
      LINESTRING_PROFILE_INTERVAL_METERS,
      profileSampleCap(lineLengthMeters(freehandLine)),
    ),
  );
});

test("densifyFreehandLine samples a long line more coarsely, so it and the vertices kept beside it fit the ceiling", () => {
  const line = zigzagThenLongEdges(3900, 5, 70_000);
  expect(keptBeside(line)).toBe(true);
  expect(positionsAtTheFullBudget(line)).toBeGreaterThan(MAX_SEGMENT_POSITIONS);

  const densified = densifyFreehandLine(line);

  expect(densified.length + line.length).toBeLessThanOrEqual(MAX_SEGMENT_POSITIONS);
  // Still resampled, every drawn vertex kept in order, within the budget the save path gives it.
  expect(densified.length).toBeGreaterThan(line.length);
  expect(keepsInOrder(densified, line)).toBe(true);
  expect(densified).toEqual(
    densifyLine(line, LINESTRING_PROFILE_INTERVAL_METERS, MAX_SEGMENT_POSITIONS - 2 * line.length),
  );
});

test("densifyFreehandLine samples a dense track more coarsely, so it fits the ceiling bare", () => {
  const line = zigzagThenLongEdges(9000, 3, 65_000);
  expect(keptBeside(line)).toBe(false);
  expect(positionsAtTheFullBudget(line)).toBeGreaterThan(MAX_SEGMENT_POSITIONS);

  const densified = densifyFreehandLine(line);

  expect(densified.length).toBeLessThanOrEqual(MAX_SEGMENT_POSITIONS);
  expect(densified.length).toBeGreaterThan(line.length);
  expect(keepsInOrder(densified, line)).toBe(true);
  expect(densified).toEqual(
    densifyLine(line, LINESTRING_PROFILE_INTERVAL_METERS, MAX_SEGMENT_POSITIONS - line.length),
  );
});

test("densifyFreehandLine inserts nothing into a line that holds the ceiling already, or one past it", () => {
  for (const vertices of [MAX_SEGMENT_POSITIONS, MAX_SEGMENT_POSITIONS + 1]) {
    // Long edges a budget would sample, so an insertion would show.
    const line = zigzagThenLongEdges(vertices - 4, 4, 50_000);

    expect(densifyFreehandLine(line), `${vertices} vertices drawn`).toEqual(line);
  }
});

test("densifyFreehandLine decides whether the vertices are kept on the length as stored, to the centimeter", () => {
  // 3,500 vertices along the equator, 3,498 edges of one meter then one long edge, 174,949.997 m
  // in all. The length measured asks a sample budget of 3,500, the length stored (174,950.00) one
  // of 3,501, so the vertices are kept beside the line only on the stored figure, and keeping them
  // takes the budget down to the 3,000 the ceiling leaves.
  const metersPerDegree = haversineMeters([0, 0], [1, 0]);
  const line: Position[] = [];
  for (let meters = 0; meters <= 3498; meters += 1) {
    line.push([meters / metersPerDegree, 0]);
  }
  line.push([174_949.997 / metersPerDegree, 0]);

  expect(line).toHaveLength(3500);
  expect(profileSampleCap(lineLengthMeters(line))).toBe(3500);
  expect(profileSampleCap(Math.round(lineLengthMeters(line) * 100) / 100)).toBe(3501);

  const kept = densifyLine(line, LINESTRING_PROFILE_INTERVAL_METERS, 3000);
  const bare = densifyLine(line, LINESTRING_PROFILE_INTERVAL_METERS, 3500);
  expect(kept.length).not.toBe(bare.length);

  expect(densifyFreehandLine(line)).toEqual(kept);
});

test("every line densifyFreehandLine answers fits the ceiling with the vertices kept beside it", () => {
  // The save path's sweep: drawn vertex counts on either side of the sample budget and up to the
  // ceiling, each on a line close to the 500 km a freehand line may measure, where the budget is
  // widest. A zigzag edge, between vertices 20 m apart and 20 m off each other, is about 28.3 m.
  const zigzagEdgeMeters = 28.3;
  const longEdges = 4;

  for (const vertices of [
    500,
    2000,
    3000,
    3500,
    3900,
    3990,
    4000,
    5000,
    8000,
    9500,
    MAX_SEGMENT_POSITIONS - longEdges,
  ]) {
    const zigzag = vertices - longEdges;
    const line = zigzagThenLongEdges(
      zigzag,
      longEdges,
      (480_000 - zigzag * zigzagEdgeMeters) / longEdges,
    );

    const densified = densifyFreehandLine(line);
    const stored = densified.length + (keptBeside(line) ? line.length : 0);

    expect(stored, `${vertices} vertices drawn`).toBeLessThanOrEqual(MAX_SEGMENT_POSITIONS);
    expect(keepsInOrder(densified, line), `${vertices} vertices drawn`).toBe(true);
  }
});

test("buildAnalyzeFn analyzes a long line drawn with a few thousand vertices within the budget its save is densified in", async () => {
  const line = zigzagThenLongEdges(3900, 5, 70_000);
  const analyze = buildAnalyzeFn(dataStub);

  const route = await analyze("hiking-and-trail", line);

  // The query carries the line the save will store, not the one the whole sample budget gives,
  // which would sample this line more finely live than once saved.
  const sent = dataSpies.analyzeGeometry.mock.calls[0]?.[0].coordinates ?? [];
  expect(sent).toEqual(densifyFreehandLine(line));
  expect(sent.length + line.length).toBeLessThanOrEqual(MAX_SEGMENT_POSITIONS);
  expect(sent.length).toBeLessThan(
    densifyLine(line, LINESTRING_PROFILE_INTERVAL_METERS, profileSampleCap(lineLengthMeters(line)))
      .length,
  );
  expect(route?.geometry.coordinates).toHaveLength(sent.length);
});

/**
 * indicesUpTo answers 0 to `count - 1`, the indices of a line of `count` positions kept whole.
 */
const indicesUpTo = (count: number): number[] => Array.from({ length: count }, (_, index) => index);

/**
 * alongParallel answers `count` positions along the parallel at `lat`, from `lng` eastward and a
 * hundred-thousandth of a degree apart (about 0.8 m at 45 degrees north), each longitude within
 * [-180, 180].
 */
const alongParallel = (count: number, lng: number, lat: number): Position[] =>
  indicesUpTo(count).map((index) => {
    const east = lng + index * 0.00001;

    return [east > 180 ? east - 360 : east, lat];
  });

test("fitFreehandLines keeps lines within the ceiling whole, together or alone", () => {
  expect(fitFreehandLines([])).toBeNull();
  expect(fitFreehandLines([[[6, 45]]])).toBeNull();
  expect(fitFreehandLines([alongParallel(MAX_SEGMENT_POSITIONS, 6, 45)])).toBeNull();
  // Lines held together are counted together, and these hold the ceiling exactly.
  expect(
    fitFreehandLines([
      alongParallel(MAX_SEGMENT_POSITIONS / 2, 6, 45),
      alongParallel(MAX_SEGMENT_POSITIONS / 2, 7, 45),
    ]),
  ).toBeNull();
});

test("fitFreehandLines reduces a route past the ceiling to its ends and its corners", () => {
  // 12,000 positions: two straight legs of 6,000 meeting at a right angle.
  const route = cornerRoute(6000);
  expect(route.length).toBeGreaterThan(MAX_SEGMENT_POSITIONS);

  expect(fitFreehandLines([route])).toEqual([[0, 5999, 11_999]]);
});

test("fitFreehandLines fits lines held together under one ceiling, each keeping its own ends", () => {
  // 6,000 positions each, 12,000 between them: neither passes the ceiling alone.
  const straight = alongParallel(6000, 6, 45);
  const cornered = cornerRoute(3000);

  expect(fitFreehandLines([straight, cornered])).toEqual([
    [0, 5999],
    [0, 2999, 5999],
  ]);
});

test("fitFreehandLines climbs past its first tolerance and stops on the first rung that fits", () => {
  // 3,600 lines of three positions, 10,800 in all: two ends 100 m apart along the equator and a
  // peak midway standing 20 m, 10 m or 5 m off it, 1,200 lines of each. The first rung, 3 m,
  // keeps every peak, which passes the ceiling. The next, 6 m, keeps the 20 m and 10 m peaks and
  // drops the 5 m ones, 9,600 positions, which fits. The rung after it, 12 m, would drop the 10 m
  // peaks too: it fits as well, with fewer positions than the first rung that fits keeps.
  const metersPerDegree = haversineMeters([0, 0], [1, 0]);
  const peaks = [20, 10, 5].flatMap((meters) => indicesUpTo(1200).map(() => meters));
  const lines = peaks.map((meters, at): Position[] => {
    const west = (at * 200) / metersPerDegree;

    return [
      [west, 0],
      [west + 50 / metersPerDegree, meters / metersPerDegree],
      [west + 100 / metersPerDegree, 0],
    ];
  });

  const kept = fitFreehandLines(lines);

  expect(kept).toEqual(peaks.map((meters) => (meters > 6 ? [0, 1, 2] : [0, 2])));
  expect(kept?.flat()).toHaveLength(9600);
});

test("fitFreehandLines keeps the turnaround of an out-and-back, which stands on the line through its ends", () => {
  // East 6,000 positions, then back west along the same parallel to the 1,000th of them. The
  // turnaround stands on the line through the two ends, past the end it walked back to, and is as
  // far from that end as the walk went past it, about 4 km.
  const out = alongParallel(6000, 6, 45);
  const line = [...out, ...out.slice(1000, -1).reverse()];
  expect(line).toHaveLength(10_999);
  expect(line.at(-1)).toEqual(out[1000]);

  expect(fitFreehandLines([line])).toEqual([[0, 5999, 10_998]]);
});

test("fitFreehandLines measures a line across the antimeridian the short way", () => {
  // 12,000 positions along the equator from 179.97 east, across 180 into the western longitudes.
  const line = alongParallel(12_000, 179.97, 0);
  expect(line.at(-1)?.[0]).toBeLessThan(0);

  expect(fitFreehandLines([line])).toEqual([[0, 11_999]]);
});

test("fitFreehandLines answers lines whose ends alone pass the ceiling at their ends", () => {
  // 5,001 lines of two positions: nothing reduces them, and nothing fits them.
  const lines = indicesUpTo(MAX_SEGMENT_POSITIONS / 2 + 1).map((index): Position[] => [
    [6, 45 + index * 0.001],
    [6.001, 45 + index * 0.001],
  ]);

  expect(fitFreehandLines(lines)).toEqual(lines.map(() => [0, 1]));
});
