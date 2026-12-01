import type { Geometry, Position } from "geojson";
import { expect, expectTypeOf, test } from "vite-plus/test";

import type {
  ItinerarySegment,
  ItinerarySegmentGroup,
  ItineraryWaypoint,
} from "../../data/rules/itinerary.js";
import { applySegmentGroups } from "../../data/rules/segmentGroups.js";
import { METERS_PER_KILOMETER } from "../../units/index.js";
import {
  haversineMeters,
  MARKER_PROXIMITY_METERS,
  nearestPointIndexAt as nearestPointIndexAtMeters,
  type ElevationPoint as SdkElevationPoint,
} from "../index.js";
import { buildElevationSeries } from "./elevation.js";
import {
  bandValueAt,
  buildElevationPoints,
  buildInfoBands,
  committedPaceOf,
  haversineKm,
  type IndexedInfo,
  type InfoBand,
  nearestRoutePointIndexAt,
  profileCharacteristics,
  projectWaypoints,
  type RouteProfilePoint,
  WAYPOINT_PROXIMITY_METERS,
} from "./routeProfile.js";

const makeSegment = (id: string, geojson: Geometry | null): ItinerarySegment => ({
  altitude_max: null,
  altitude_min: null,
  ascent: null,
  color: null,
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  descent: null,
  description: null,
  distance: null,
  duration: null,
  geojson,
  gradient_max: null,
  gradient_min: null,
  group_id: null,
  id,
  itinerary_id: "itin-1",
  mode: "directions",
  name: id,
  position: 0,
  revision: 1,
  road_access_info: null,
  slope_info: [],
  speed: null,
  start_at: null,
  steps: [],
  surface_info: [],
  trail_difficulty_info: [],
  speed_info: [],
  way_type_info: [],
});

/** A linestring segment: a GeometryCollection wrapping a single LineString. */
const lineCollection = (coordinates: GeoJSON.Position[]): Geometry => ({
  geometries: [{ coordinates, type: "LineString" }],
  type: "GeometryCollection",
});

/**
 * A directions segment: a GeometryCollection of the itinerary LineString plus a
 * MultiPoint of via points.
 */
const directionsCollection = (
  coordinates: GeoJSON.Position[],
  vias: GeoJSON.Position[],
): Geometry => ({
  geometries: [
    { coordinates, type: "LineString" },
    { coordinates: vias, type: "MultiPoint" },
  ],
  type: "GeometryCollection",
});

test("buildElevationPoints reads the LineString out of a segment's GeometryCollection", () => {
  const segments = [
    makeSegment(
      "a",
      lineCollection([
        [6.0, 45.0, 1000],
        [6.01, 45.0, 1100],
      ]),
    ),
  ];
  const points = buildElevationPoints(segments);
  expect(points).toHaveLength(2);
  expect(points[0]).toMatchObject({ distanceKm: 0, elevation: 1000, segmentId: "a" });
  expect(points[1]).toMatchObject({ elevation: 1100, segmentId: "a" });
  expect(points[1]?.distanceKm).toBeGreaterThan(0);
});

test("buildElevationPoints uses the itinerary line and ignores the via MultiPoint of a directions segment", () => {
  const segments = [
    makeSegment(
      "a",
      directionsCollection(
        [
          [6.0, 45.0, 1000],
          [6.01, 45.0, 1100],
        ],
        [[6.005, 45.0, 1050]],
      ),
    ),
  ];
  const points = buildElevationPoints(segments);
  // Only the two itinerary-line vertices are plotted; the via point is not a sample.
  expect(points).toHaveLength(2);
  expect(points.map((point) => point.elevation)).toEqual([1000, 1100]);
});

test("buildElevationPoints also accepts a bare LineString geometry", () => {
  const segments = [
    makeSegment("a", {
      coordinates: [
        [6.0, 45.0, 1000],
        [6.01, 45.0, 1200],
      ],
      type: "LineString",
    }),
  ];
  const points = buildElevationPoints(segments);
  expect(points.map((point) => point.elevation)).toEqual([1000, 1200]);
});

test("buildElevationPoints skips a segment whose LineString is only 2D", () => {
  const segments = [
    makeSegment(
      "flat",
      lineCollection([
        [6.0, 45.0],
        [6.01, 45.0],
      ]),
    ),
  ];
  expect(buildElevationPoints(segments)).toEqual([]);
});

test("buildElevationPoints contributes no points for a segment with null geometry", () => {
  expect(buildElevationPoints([makeSegment("none", null)])).toEqual([]);
});

/** series builds count synthetic samples whose distance + elevation track the index. */
const series = (count: number): RouteProfilePoint[] =>
  Array.from({ length: count }, (_unused, index) => ({
    distanceKm: index,
    elevation: index * 10,
    lat: 45,
    lng: 6,
    segmentId: "a",
  }));

/**
 * linearScan is the plain O(P) nearest-distance lookup, kept here as a reference oracle:
 * nearestRoutePointIndexAt must agree with it on the index it picks (nearest by absolute
 * distance gap, the lower index on a tie) across a fuzzed set of queries, so the binary search
 * answers what a scan of every sample answers.
 */
const linearScan = (points: RouteProfilePoint[], distanceKm: number): number => {
  let nearest = -1;
  let nearestGap = Number.POSITIVE_INFINITY;
  for (let index = 0; index < points.length; index += 1) {
    const gap = Math.abs((points[index]?.distanceKm ?? 0) - distanceKm);
    if (gap < nearestGap) {
      nearest = index;
      nearestGap = gap;
    }
  }

  return nearest;
};

test("nearestRoutePointIndexAt returns -1 for an empty series", () => {
  expect(nearestRoutePointIndexAt([], 5)).toBe(-1);
});

test("nearestRoutePointIndexAt clamps a distance before the first or past the last point", () => {
  const points = series(5);
  // Distance 0 (and below) lands on the first point; far past the end lands on the last.
  expect(nearestRoutePointIndexAt(points, -100)).toBe(0);
  expect(nearestRoutePointIndexAt(points, 0)).toBe(0);
  expect(nearestRoutePointIndexAt(points, 1_000)).toBe(points.length - 1);
});

test("nearestRoutePointIndexAt picks the closer of two straddling points", () => {
  // series() spaces points one km apart (distanceKm = index). 2.4 is nearer index 2,
  // 2.6 nearer index 3.
  const points = series(6);
  expect(nearestRoutePointIndexAt(points, 2.4)).toBe(2);
  expect(nearestRoutePointIndexAt(points, 2.6)).toBe(3);
});

test("nearestRoutePointIndexAt favors the lower index on an exact tie", () => {
  // 2.5 is exactly between index 2 (distance 2) and index 3 (distance 3); the lower
  // index wins so the result is deterministic.
  expect(nearestRoutePointIndexAt(series(6), 2.5)).toBe(2);
});

test("nearestRoutePointIndexAt matches the linear-scan oracle across fuzzed queries", () => {
  const points = series(200);
  for (let query = -5; query <= 205; query += 0.37) {
    expect(nearestRoutePointIndexAt(points, query)).toBe(linearScan(points, query));
  }
});

/**
 * The published maths these two functions state in kilometers, and why they are held to it.
 *
 * `@mountaya/elements/profile` measures the great-circle distance and the nearest sample in
 * meters, over its own sample shape. Kilometers are this module's vocabulary all the way through
 * the video pipeline that reads it, and converting at the boundary would allocate a mapped array
 * per exported frame, so `haversineKm` states the meter distance over one factor and
 * `nearestRoutePointIndexAt` runs the search `nearestPointIndexAt` runs, over the route's own
 * samples. The tests below hold the two sides to the same answers over converted fixtures.
 */
const asMeters = (points: RouteProfilePoint[]): SdkElevationPoint[] =>
  points.map((point, index) => ({
    distance: point.distanceKm * METERS_PER_KILOMETER,
    elevation: point.elevation,
    index,
    lngLat: [point.lng, point.lat] as const,
  }));

test("haversineKm states the same distance the published profile maths does", () => {
  // Real legs rather than round numbers: a short alpine hop, a long east-west run, and a
  // pair straddling the antimeridian, which is where a sign error in the delta hides.
  const legs: [Position, Position][] = [
    [
      [6.8652, 45.8326],
      [6.8712, 45.8401],
    ],
    [
      [-1.2, 51.5],
      [12.4, 41.9],
    ],
    [
      [179.9, -16.5],
      [-179.9, -16.6],
    ],
    [
      [6.0, 45.0],
      [6.0, 45.0],
    ],
  ];

  for (const [from, to] of legs) {
    // Exactly, because there is one statement of the formula: kilometers are the published
    // meters over the one factor, not a second haversine over a second radius.
    expect(haversineKm(from, to)).toBe(haversineMeters(from, to) / METERS_PER_KILOMETER);
  }
});

test("WAYPOINT_PROXIMITY_METERS is the radius the profile element projects at", () => {
  // One radius under two names, both published by `./profile`. `WAYPOINT_PROXIMITY_METERS`
  // answers "how close must the line pass for this waypoint to be marked on the profile" and
  // `MARKER_PROXIMITY_METERS` answers it for a marker, which is the same question asked by the
  // two halves of one feature: the studio computes the projection and the element draws it. Two
  // constants that disagreed would put a pin at a distance the studio says has no waypoint, and
  // nothing would fail.
  //
  // Pinned rather than left to the declaration, for the reason the haversine pair above is: the
  // two names are read by surfaces a consumer takes separately, and each reads as a complete
  // statement of its own rule. The pin is what makes them one rule rather than two that match
  // today.
  expect(WAYPOINT_PROXIMITY_METERS).toBe(MARKER_PROXIMITY_METERS);
});

test("nearestRoutePointIndexAt picks the same sample the published search does", () => {
  const points = series(200);
  const published = asMeters(points);

  // Every kind of query the scrub produces: before the start, exactly on a sample, between
  // two, on an exact tie, and past the end. The step is deliberately not a divisor of the
  // spacing, so the sweep lands on all of them rather than repeating one.
  for (let query = -5; query <= 205; query += 0.37) {
    expect(nearestRoutePointIndexAt(points, query), `${query} km`).toBe(
      nearestPointIndexAtMeters(published, query * METERS_PER_KILOMETER),
    );
  }

  // The tie rule is the half of this most likely to diverge silently (a scrub that landed
  // exactly between two samples would flicker between them if the two disagreed), so it is
  // asserted on its own rather than left to the sweep.
  expect(nearestRoutePointIndexAt(points, 2.5)).toBe(
    nearestPointIndexAtMeters(published, 2.5 * METERS_PER_KILOMETER),
  );
  // And the empty series, where both answer -1 rather than throwing or clamping to 0.
  expect(nearestRoutePointIndexAt([], 5)).toBe(nearestPointIndexAtMeters([], 5_000));

  // The positive control: the converted fixture is a real series, so an agreement above is
  // agreement about something. A mapper that produced an empty array would make every
  // assertion compare -1 against -1.
  expect(published.length).toBe(points.length);
  expect(published.at(-1)?.distance).toBeGreaterThan(100_000);
});

/**
 * makeWaypoint is a minimal waypoint: everything absent, which is what the summary's
 * folds have to tolerate. A case adds only the field it is about.
 */
const makeWaypoint = (id: string): ItineraryWaypoint => ({
  amenities: [],
  color: null,
  contact: null,
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  geojson: { geometries: [{ coordinates: [6, 45], type: "Point" }], type: "GeometryCollection" },
  icon: null,
  id,
  itinerary_id: "itin-1",
  media: null,
  mode: "point",
  name: id,
  position: 0,
  properties: null,
  revision: 1,
  timing: null,
});

/**
 * withDuration stamps a duration onto a bare segment, so a case reads as its own
 * distinguishing fact rather than as a wall of nulls.
 */
const withDuration = (id: string, duration: number | null): ItinerarySegment => ({
  ...makeSegment(id, null),
  distance: 1000,
  duration,
});

test("a duration summed over every segment is not flagged partial", () => {
  const summary = profileCharacteristics([
    withDuration("a", 1200),
    withDuration("b", 1800),
    withDuration("c", 600),
  ]);

  expect(summary.duration).toBe(3600);
  expect(summary.durationPartial).toBe(false);
});

test("a duration summed over SOME of the segments is flagged partial", () => {
  // The defect this guards, in the shape it was reported in: three segments, one duration.
  // `sumOrNull` treats a null as absent, so a plain sum states that one leg's 12,252 s
  // ("3h 24min") as the whole of a 56 km route.
  const summary = profileCharacteristics([
    withDuration("a", null),
    withDuration("b", null),
    withDuration("c", 12252),
  ]);

  expect(summary.duration).toBe(12252);
  expect(summary.durationPartial).toBe(true);
});

test("a chain where NO segment carries a duration is null, not partial", () => {
  // Null already reads as absent to every caller, so flagging it partial would put a
  // qualifier on a value that is not being shown at all.
  const summary = profileCharacteristics([withDuration("a", null), withDuration("b", null)]);

  expect(summary.duration).toBeNull();
  expect(summary.durationPartial).toBe(false);
});

test("an empty chain is neither partial nor a total", () => {
  const summary = profileCharacteristics([]);

  expect(summary.duration).toBeNull();
  expect(summary.durationPartial).toBe(false);
});

test("waypoint stop durations fold into their own total, not into the duration", () => {
  // `stop_duration` is summed beside the duration, so a route with three hut stops states
  // them rather than pure moving time with nothing said. It stays APART from the duration:
  // that one is moving time, and a reader comparing two routes wants it separable from how
  // long they plan to sit at the huts.
  const summary = profileCharacteristics(
    [withDuration("a", 3600)],
    [
      { ...makeWaypoint("w1"), timing: { stop_duration: 900 } },
      { ...makeWaypoint("w2"), timing: { stop_duration: 1800 } },
      { ...makeWaypoint("w3"), timing: null },
    ],
  );

  expect(summary.duration).toBe(3600);
  expect(summary.stopDuration).toBe(2700);
});

test("no waypoint planning a stop leaves the stop total null", () => {
  const summary = profileCharacteristics([withDuration("a", 3600)], [makeWaypoint("w1")]);

  expect(summary.stopDuration).toBeNull();
});

test("waypoints are optional, so every existing caller keeps its behaviour", () => {
  const summary = profileCharacteristics([withDuration("a", 3600)]);

  expect(summary.duration).toBe(3600);
  expect(summary.stopDuration).toBeNull();
});

/** A place at one coordinate, with nothing else recorded about it. */
const waypointAt = (id: string, coordinate: Position): ItineraryWaypoint => ({
  ...makeWaypoint(id),
  geojson: { geometries: [{ coordinates: coordinate, type: "Point" }], type: "GeometryCollection" },
});

/** Two legs of about 786 m each, the second starting some 3 km east of where the first ends. */
const APART: ItinerarySegment[] = [
  makeSegment(
    "a",
    lineCollection([
      [6, 45, 1000],
      [6.01, 45, 1010],
    ]),
  ),
  makeSegment(
    "b",
    lineCollection([
      [6.05, 45, 1050],
      [6.06, 45, 1060],
    ]),
  ),
];

test("projectWaypoints charges nothing for the jump between two segments, as the points charge nothing", () => {
  // A place halfway along the second leg. The chart's axis is as long as the two legs and no
  // longer, so a projection that added the jump would stand past the end of it.
  const totalKm = buildElevationPoints(APART).at(-1)?.distanceKm ?? 0;
  const projections = projectWaypoints(APART, [waypointAt("hut", [6.055, 45])]);

  expect(projections).toEqual([{ distanceKm: expect.any(Number), waypointId: "hut" }]);
  expect(projections[0]?.distanceKm).toBeLessThan(totalKm);
  expect(projections[0]?.distanceKm).toBeCloseTo(totalKm * 0.75, 6);
});

test("projectWaypoints finds no pass on the jump between two segments", () => {
  expect(projectWaypoints(APART, [waypointAt("gap", [6.03, 45])], 100)).toEqual([]);
});

test("projectWaypoints places a place beside the line once, and once per pass where the line doubles back", () => {
  const outAndBack = [
    makeSegment(
      "a",
      lineCollection([
        [6, 45.0],
        [6, 45.01],
        [6, 45.02],
        [6, 45.03],
        [6, 45.02],
        [6, 45.01],
        [6, 45.0],
      ]),
    ),
  ];
  const stepKm = haversineKm([6, 45.0], [6, 45.01]);
  const projections = projectWaypoints(outAndBack, [
    waypointAt("junction", [6.0002, 45.01]),
    waypointAt("far", [6.5, 45.5]),
  ]);

  expect(projections.map((projection) => projection.waypointId)).toEqual(["junction", "junction"]);
  expect(projections[0]?.distanceKm).toBeCloseTo(stepKm, 6);
  expect(projections[1]?.distanceKm).toBeCloseTo(5 * stepKm, 6);
});

test("projectWaypoints skips a waypoint with no point, and answers nothing for a chain with no line", () => {
  const pointless: ItineraryWaypoint = { ...makeWaypoint("nowhere"), geojson: null };

  expect(projectWaypoints(APART, [pointless])).toEqual([]);
  expect(projectWaypoints([makeSegment("a", null)], [waypointAt("hut", [6, 45])])).toEqual([]);
});

test("buildElevationPoints walks a MultiLineString on the axis the series draws", () => {
  // What most GPX converters write for a file of two tracks. The series expands it, so the
  // route's own points have to: a chart with a curve and no points under it scrubs nothing.
  const tracks: Geometry = {
    coordinates: [
      [
        [6, 45, 1000],
        [6.01, 45, 1010],
      ],
      [
        [6.05, 45, 1050],
        [6.06, 45, 1060],
      ],
    ],
    type: "MultiLineString",
  };
  const points = buildElevationPoints([makeSegment("a", tracks)]);
  const series = buildElevationSeries(tracks);

  expect(points.map((point) => point.elevation)).toEqual([1000, 1010, 1050, 1060]);
  expect(points.map((point) => point.distanceKm * METERS_PER_KILOMETER)).toEqual(
    series.points.map((point) => expect.closeTo(point.distance, 6)),
  );
});

test("buildElevationPoints skips a vertex whose elevation is not a number, as the series does", () => {
  const holed = lineCollection([
    [6, 45, 1000],
    [6.01, 45, Number.NaN],
    [6.02, 45, 1020],
  ]);
  const points = buildElevationPoints([makeSegment("a", holed)]);

  expect(points.map((point) => point.elevation)).toEqual([1000, 1020]);
  // The vertex still advances the distance: a hole in the elevation is no hole in the route.
  expect(points[1]?.distanceKm).toBeCloseTo(
    (buildElevationSeries(holed).points[1]?.distance ?? 0) / METERS_PER_KILOMETER,
    9,
  );
});

test("the published route rules read arrays a caller holds as readonly", () => {
  // A store hands out frozen arrays and types them `readonly`. A rule that only reads its
  // input takes one as it is, with no copy at the call site.
  const segments: readonly ItinerarySegment[] = Object.freeze([...APART]);
  const waypoints: readonly ItineraryWaypoint[] = Object.freeze([waypointAt("hut", [6.055, 45])]);
  const entries: readonly IndexedInfo<string>[] = Object.freeze([
    { from_index: 0, to_index: 1, value: "paved" },
  ]);

  const points: readonly RouteProfilePoint[] = Object.freeze(buildElevationPoints(segments));
  const bands: readonly InfoBand<string>[] = Object.freeze(buildInfoBands(segments, () => entries));

  expect(points).toHaveLength(4);
  expect(bands).toHaveLength(1);
  expect(bandValueAt(bands, 0.1)).toBe("paved");
  expect(nearestRoutePointIndexAt(points, 0)).toBe(0);
  expect(projectWaypoints(segments, waypoints)).toHaveLength(1);
  expect(profileCharacteristics(segments, waypoints).distance).toBeNull();

  expectTypeOf(buildElevationPoints).parameter(0).toEqualTypeOf<readonly ItinerarySegment[]>();
  expectTypeOf(nearestRoutePointIndexAt).parameter(0).toEqualTypeOf<readonly RouteProfilePoint[]>();
  expectTypeOf(projectWaypoints).parameter(1).toEqualTypeOf<readonly ItineraryWaypoint[]>();
});

/** A leg of three vertices a hundredth of a degree of longitude apart, about 786 m a step. */
const threeVertexLeg = (id: string): ItinerarySegment =>
  makeSegment(
    id,
    lineCollection([
      [6, 45],
      [6.01, 45],
      [6.02, 45],
    ]),
  );

const STEP_KM = haversineKm([6, 45], [6.01, 45]);

test("buildInfoBands places an index range on the distance axis", () => {
  const bands = buildInfoBands([threeVertexLeg("a")], () => [
    { from_index: 0, to_index: 1, value: "paved" },
    { from_index: 1, to_index: 2, value: "gravel" },
  ]);

  expect(bands).toEqual([
    { endKm: expect.closeTo(STEP_KM, 9), startKm: 0, value: "paved" },
    { endKm: expect.closeTo(2 * STEP_KM, 9), startKm: expect.closeTo(STEP_KM, 9), value: "gravel" },
  ]);
});

test("buildInfoBands merges two butted bands of one value into one stretch", () => {
  const bands = buildInfoBands([threeVertexLeg("a")], () => [
    { from_index: 0, to_index: 1, value: "paved" },
    { from_index: 1, to_index: 2, value: "paved" },
  ]);

  expect(bands).toEqual([{ endKm: expect.closeTo(2 * STEP_KM, 9), startKm: 0, value: "paved" }]);
});

test("buildInfoBands merges two butted bands at no number, which are one value", () => {
  // A value compares as every derived value does: NaN is the same number as NaN.
  const bands = buildInfoBands([threeVertexLeg("a")], () => [
    { from_index: 0, to_index: 1, value: Number.NaN },
    { from_index: 1, to_index: 2, value: Number.NaN },
  ]);

  expect(bands).toEqual([{ endKm: expect.closeTo(2 * STEP_KM, 9), startKm: 0, value: Number.NaN }]);
});

test("buildInfoBands keeps a band of 0 and a band of -0 apart, which are two values", () => {
  const bands = buildInfoBands([threeVertexLeg("a")], () => [
    { from_index: 0, to_index: 1, value: 0 },
    { from_index: 1, to_index: 2, value: -0 },
  ]);

  expect(bands).toHaveLength(2);
  expect(Object.is(bands[0]?.value, 0)).toBe(true);
  expect(Object.is(bands[1]?.value, -0)).toBe(true);
});

test("buildInfoBands keeps two bands of one value apart where a stretch lies between them", () => {
  const leg = makeSegment(
    "a",
    lineCollection([
      [6, 45],
      [6.01, 45],
      [6.02, 45],
      [6.03, 45],
    ]),
  );
  const bands = buildInfoBands([leg], () => [
    { from_index: 0, to_index: 1, value: "paved" },
    { from_index: 2, to_index: 3, value: "paved" },
  ]);

  expect(bands).toHaveLength(2);
  expect(bands[1]?.startKm).toBeCloseTo(2 * STEP_KM, 9);
});

test("buildInfoBands drops a band whose two ends stand on one vertex", () => {
  const bands = buildInfoBands([threeVertexLeg("a")], () => [
    { from_index: 1, to_index: 1, value: "paved" },
    { from_index: 1, to_index: 2, value: "gravel" },
  ]);

  expect(bands.map((band) => band.value)).toEqual(["gravel"]);
});

test("buildInfoBands clamps an index past the line to its last vertex, and one before it to the first", () => {
  const bands = buildInfoBands([threeVertexLeg("a")], () => [
    { from_index: -4, to_index: 99, value: "paved" },
  ]);

  expect(bands).toEqual([{ endKm: expect.closeTo(2 * STEP_KM, 9), startKm: 0, value: "paved" }]);
});

test("buildInfoBands offsets a segment's bands by the distance of the segments before it", () => {
  const bands = buildInfoBands([threeVertexLeg("a"), threeVertexLeg("b")], (segment) => [
    { from_index: 0, to_index: 1, value: segment.id },
  ]);

  expect(bands).toEqual([
    { endKm: expect.closeTo(STEP_KM, 9), startKm: 0, value: "a" },
    { endKm: expect.closeTo(3 * STEP_KM, 9), startKm: expect.closeTo(2 * STEP_KM, 9), value: "b" },
  ]);
});

test("buildInfoBands starts a segment's bands where its points start, after a segment drawn as a MultiLineString", () => {
  const tracks = makeSegment("a", {
    geometries: [
      {
        coordinates: [
          [
            [6, 45, 1000],
            [6.01, 45, 1010],
          ],
        ],
        type: "MultiLineString",
      },
    ],
    type: "GeometryCollection",
  });
  const leg = makeSegment(
    "b",
    lineCollection([
      [6.01, 45, 1010],
      [6.02, 45, 1020],
    ]),
  );
  const bands = buildInfoBands([tracks, leg], (segment) =>
    segment.id === "b" ? [{ from_index: 0, to_index: 1, value: "asphalt" }] : [],
  );
  const start = buildElevationPoints([tracks, leg]).find((point) => point.segmentId === "b");

  // The points walk the MultiLineString, so the leg after it starts a step along. Its bands
  // start there too, though the segment before it yields none.
  expect(start?.distanceKm).toBeCloseTo(STEP_KM, 9);
  expect(bands).toEqual([
    {
      endKm: expect.closeTo(2 * STEP_KM, 9),
      startKm: expect.closeTo(start?.distanceKm ?? 0, 9),
      value: "asphalt",
    },
  ]);
});

test("buildInfoBands charges nothing for the jump between two lines of one segment, as its points do", () => {
  // What a collapsed group is: its members' lines in one collection, here standing apart.
  const grouped = makeSegment("g", {
    geometries: [
      {
        coordinates: [
          [6, 45, 1000],
          [6.01, 45, 1010],
        ],
        type: "LineString",
      },
      {
        coordinates: [
          [6.05, 45, 1050],
          [6.06, 45, 1060],
        ],
        type: "LineString",
      },
    ],
    type: "GeometryCollection",
  });
  const next = makeSegment(
    "n",
    lineCollection([
      [6.06, 45, 1060],
      [6.07, 45, 1070],
    ]),
  );
  const bands = buildInfoBands([grouped, next], (segment) =>
    segment.id === "g"
      ? [
          { from_index: 0, to_index: 1, value: "first" },
          { from_index: 2, to_index: 3, value: "second" },
        ]
      : [{ from_index: 0, to_index: 1, value: "next" }],
  );
  const at = buildElevationPoints([grouped, next]).map((point) => point.distanceKm);

  expect(bands).toEqual([
    {
      endKm: expect.closeTo(at[1] ?? 0, 9),
      startKm: expect.closeTo(at[0] ?? 0, 9),
      value: "first",
    },
    {
      endKm: expect.closeTo(at[3] ?? 0, 9),
      startKm: expect.closeTo(at[2] ?? 0, 9),
      value: "second",
    },
    { endKm: expect.closeTo(at[5] ?? 0, 9), startKm: expect.closeTo(at[4] ?? 0, 9), value: "next" },
  ]);
  // Nothing is charged for the jump, so the second line starts where the first ends.
  expect(at[2]).toBeCloseTo(at[1] ?? 0, 9);
});

test("buildInfoBands indexes every line a segment holds, a MultiLineString's included, laid end to end", () => {
  const mixed = makeSegment("m", {
    geometries: [
      {
        coordinates: [
          [
            [6, 45, 1000],
            [6.01, 45, 1010],
          ],
        ],
        type: "MultiLineString",
      },
      {
        coordinates: [
          [6.01, 45, 1010],
          [6.02, 45, 1020],
        ],
        type: "LineString",
      },
    ],
    type: "GeometryCollection",
  });
  const bands = buildInfoBands([mixed], () => [
    { from_index: 0, to_index: 1, value: "track" },
    { from_index: 2, to_index: 3, value: "gravel" },
  ]);
  const at = buildElevationPoints([mixed]).map((point) => point.distanceKm);

  // An index addresses the vertices the points walk: the track's two, then the line's two. Read
  // against the LineString leaves alone, index 0 is the third vertex and the track has no band.
  expect(at).toHaveLength(4);
  expect(bands).toEqual([
    {
      endKm: expect.closeTo(at[1] ?? 0, 9),
      startKm: expect.closeTo(at[0] ?? 0, 9),
      value: "track",
    },
    {
      endKm: expect.closeTo(at[3] ?? 0, 9),
      startKm: expect.closeTo(at[2] ?? 0, 9),
      value: "gravel",
    },
  ]);
  expect(bands[1]?.startKm).toBeCloseTo(STEP_KM, 9);
});

test("the points, the bands and a collapsed group read one segment's lines as one array", () => {
  // A member drawn as two tracks, grouped with a member drawn as a line: the group's bands
  // stand where the members' own bands stand, walked apart.
  const tracks = makeSegment("a", {
    geometries: [
      {
        coordinates: [
          [
            [6, 45, 1000],
            [6.01, 45, 1010],
          ],
          [
            [6.02, 45, 1020],
            [6.03, 45, 1030],
          ],
        ],
        type: "MultiLineString",
      },
    ],
    type: "GeometryCollection",
  });
  const leg = makeSegment(
    "b",
    lineCollection([
      [6.03, 45, 1030],
      [6.04, 45, 1040],
    ]),
  );
  const members = [
    { ...tracks, group_id: "g", surface_info: [{ from_index: 2, to_index: 3, value: "gravel" }] },
    { ...leg, group_id: "g", surface_info: [{ from_index: 0, to_index: 1, value: "paved" }] },
  ] as ItinerarySegment[];
  // The cast leaves out the members of a stored group a collapse never reads.
  const group = {
    color: "#ff0000",
    created_at: new Date("2024-01-01T00:00:00Z"),
    created_by: { id: "user-1" },
    id: "g",
    itinerary_id: "itin-1",
    name: "Day 1",
    revision: 1,
    speed: 3,
  } as ItinerarySegmentGroup;

  const apart = buildInfoBands(members, (segment) => segment.surface_info);
  const collapsed = applySegmentGroups(members, [group]);

  expect(collapsed).toHaveLength(1);
  expect(buildInfoBands(collapsed, (segment) => segment.surface_info)).toEqual(
    apart.map((band) => ({
      endKm: expect.closeTo(band.endKm, 9),
      startKm: expect.closeTo(band.startKm, 9),
      value: band.value,
    })),
  );
  expect(buildElevationPoints(collapsed).map((point) => point.distanceKm)).toEqual(
    buildElevationPoints(members).map((point) => expect.closeTo(point.distanceKm, 9)),
  );
});

test("buildElevationPoints measures across a vertex that names no place, and reads no point off it", () => {
  const holed = lineCollection([
    [6, 45, 1000],
    [Number.NaN, 45, 1010],
    [6.02, 45, 1020],
    [6.03, 45, 1030],
  ]);
  const points = buildElevationPoints([makeSegment("a", holed)]);

  // Read on, the one vertex turns every later distance into NaN.
  expect(points.map((point) => point.elevation)).toEqual([1000, 1020, 1030]);
  expect(points.map((point) => point.distanceKm)).toEqual([
    0,
    expect.closeTo(2 * STEP_KM, 6),
    expect.closeTo(3 * STEP_KM, 6),
  ]);
});

test("buildInfoBands measures across a vertex that names no place, and keeps its index", () => {
  const holed = makeSegment(
    "a",
    lineCollection([
      [6, 45],
      [Number.NaN, 45],
      [6.02, 45],
      [6.03, 45],
    ]),
  );
  const bands = buildInfoBands([holed], () => [
    { from_index: 0, to_index: 2, value: "paved" },
    { from_index: 2, to_index: 3, value: "gravel" },
  ]);

  expect(bands).toEqual([
    { endKm: expect.closeTo(2 * STEP_KM, 6), startKm: 0, value: "paved" },
    {
      endKm: expect.closeTo(3 * STEP_KM, 6),
      startKm: expect.closeTo(2 * STEP_KM, 6),
      value: "gravel",
    },
  ]);
});

test("buildInfoBands takes nothing from a segment with no line or no analysis", () => {
  expect(
    buildInfoBands([makeSegment("a", null)], () => [{ from_index: 0, to_index: 1, value: "x" }]),
  ).toEqual([]);
  expect(buildInfoBands([threeVertexLeg("a")], () => null)).toEqual([]);
  expect(buildInfoBands([threeVertexLeg("a")], () => undefined)).toEqual([]);
});

test("bandValueAt reads a band from its start up to its end, and hands a shared boundary to the band that starts there", () => {
  const bands: InfoBand<string>[] = [
    { endKm: 1, startKm: 0, value: "paved" },
    { endKm: 2.5, startKm: 1, value: "gravel" },
  ];

  expect(bandValueAt(bands, 0)).toBe("paved");
  expect(bandValueAt(bands, 0.999)).toBe("paved");
  expect(bandValueAt(bands, 1)).toBe("gravel");
});

test("bandValueAt gives the last band its own end, and nothing past it or in a gap", () => {
  const bands: InfoBand<string>[] = [
    { endKm: 1, startKm: 0, value: "paved" },
    { endKm: 2.5, startKm: 1.5, value: "gravel" },
  ];

  expect(bandValueAt(bands, 2.5)).toBe("gravel");
  expect(bandValueAt(bands, 2.500_001)).toBeNull();
  // Between the two bands, and on the first band's end, which no band starts at.
  expect(bandValueAt(bands, 1.2)).toBeNull();
  expect(bandValueAt(bands, 1)).toBeNull();
  expect(bandValueAt(bands, -0.1)).toBeNull();
  expect(bandValueAt([], 1)).toBeNull();
});

test("profileCharacteristics sums what adds up and takes the extremes of what does not", () => {
  const summary = profileCharacteristics([
    {
      ...makeSegment("a", null),
      altitude_max: 1800,
      altitude_min: 1200,
      ascent: 600,
      descent: 50,
      distance: 4000,
      gradient_max: 14,
      gradient_min: -6,
    },
    {
      ...makeSegment("b", null),
      altitude_max: 2400,
      altitude_min: 1750,
      ascent: 650,
      descent: 20,
      distance: 5000,
      gradient_max: 22,
      gradient_min: -3,
    },
  ]);

  expect(summary).toMatchObject({
    altitudeMax: 2400,
    altitudeMin: 1200,
    ascent: 1250,
    descent: 70,
    distance: 9000,
    slopeMax: 22,
    slopeMin: -6,
  });
});

test("profileCharacteristics leaves a figure null until a segment states it", () => {
  const summary = profileCharacteristics([
    makeSegment("a", null),
    { ...makeSegment("b", null), ascent: 300 },
  ]);

  expect(summary.ascent).toBe(300);
  expect(summary.descent).toBeNull();
  expect(summary.altitudeMin).toBeNull();
  expect(summary.slopeMax).toBeNull();
});

test("profileCharacteristics spans the easiest and the hardest graded stretch, and skips an ungraded one", () => {
  const graded: ItinerarySegment = {
    ...makeSegment("a", null),
    trail_difficulty_info: [
      { from_index: 0, to_index: 1, value: "unknown" },
      { from_index: 1, to_index: 2, value: "demanding-mountain-hiking" },
      { from_index: 2, to_index: 3, value: "hiking" },
      { from_index: 3, to_index: 4, value: "alpine-hiking" },
    ],
  };
  const summary = profileCharacteristics([graded]);

  expect(summary.trailDifficultyMin).toBe("hiking");
  expect(summary.trailDifficultyMax).toBe("alpine-hiking");
});

test("profileCharacteristics states no difficulty range for a chain graded nowhere", () => {
  const ungraded: ItinerarySegment = {
    ...makeSegment("a", null),
    trail_difficulty_info: [{ from_index: 0, to_index: 1, value: "unknown" }],
  };
  const summary = profileCharacteristics([ungraded]);

  expect(summary.trailDifficultyMin).toBeNull();
  expect(summary.trailDifficultyMax).toBeNull();
});

test("committedPaceOf is the total distance over the total duration, in km/h", () => {
  // 10 km in an hour and 5 km in an hour: 15 km over two hours, not the mean of 10 and 5.
  expect(
    committedPaceOf([
      { distance: 10_000, duration: 3600 },
      { distance: 5000, duration: 3600 },
    ]),
  ).toBeCloseTo(7.5);
});

test("committedPaceOf leaves out a segment with no timing, and answers null where none has any", () => {
  expect(
    committedPaceOf([
      { distance: 10_000, duration: 3600 },
      { distance: 5000, duration: null },
      { distance: null, duration: 1800 },
      { distance: 2000, duration: 0 },
    ]),
  ).toBeCloseTo(10);
  expect(committedPaceOf([{ distance: 1000, duration: null }])).toBeNull();
  expect(committedPaceOf([])).toBeNull();
});

test("committedPaceOf leaves out a segment whose distance or duration is no usable figure", () => {
  // A negative or non-finite distance and a non-finite duration would turn the pace into a
  // number no route reproduces, or into NaN; the segment is left out as one with no timing is.
  expect(
    committedPaceOf([
      { distance: 10_000, duration: 3600 },
      { distance: -5000, duration: 3600 },
      { distance: Number.NaN, duration: 1800 },
      { distance: Number.POSITIVE_INFINITY, duration: 1800 },
      { distance: 3000, duration: Number.POSITIVE_INFINITY },
    ]),
  ).toBeCloseTo(10);
  expect(committedPaceOf([{ distance: Number.NaN, duration: 3600 }])).toBeNull();
});
