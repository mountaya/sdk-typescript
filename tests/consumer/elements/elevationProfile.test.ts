/**
 * The published elevation derivations, exercised against the shapes an itinerary arrives in.
 *
 * `buildInfoBands`, `profileCharacteristics` and `projectWaypoints` ship on
 * `@mountaya/elements/profile`, and that entry tests them against fixtures built from the types
 * it declares. This suite feeds them `ItinerarySegment` and `ItineraryWaypoint` as
 * `@mountaya/client` publishes them (the contract's own shapes), which is what a caller actually
 * holds. The two shapes agree; the assertion is that they keep agreeing, which is a question
 * neither entry can ask alone. A derivation that only ever meets its author's fixtures has one
 * reader.
 */

import type { Geometry } from "geojson";
import { expect, test } from "vite-plus/test";

import type { ItinerarySegment, ItineraryWaypoint } from "@mountaya/client";
import {
  buildInfoBands,
  profileCharacteristics,
  projectWaypoints,
} from "@mountaya/elements/profile";

/**
 * makeSegment builds a directions segment, overriding only the fields a test asserts.
 * The base seeds every field: a field left to the `Partial` spread alone would widen
 * to `undefined` and stop being an ItinerarySegment.
 */
const makeSegment = (
  id: string,
  geojson: Geometry | null,
  overrides: Partial<ItinerarySegment> = {},
): ItinerarySegment => ({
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
  speed_info: [],
  start_at: null,
  steps: [],
  surface_info: [],
  trail_difficulty_info: [],
  way_type_info: [],
  ...overrides,
});

/** lineCollection wraps a LineString in the GeometryCollection a segment carries. */
const lineCollection = (coordinates: GeoJSON.Position[]): Geometry => ({
  geometries: [{ coordinates, type: "LineString" }],
  type: "GeometryCollection",
});

/** makeWaypoint builds a Point waypoint at one coordinate. */
const makeWaypoint = (id: string, coordinate: GeoJSON.Position): ItineraryWaypoint => ({
  amenities: [],
  color: null,
  contact: null,
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  geojson: { geometries: [{ coordinates: coordinate, type: "Point" }], type: "GeometryCollection" },
  icon: "droplet",
  id,
  itinerary_id: "itin-1",
  media: null,
  mode: "poi",
  name: id,
  position: 0,
  properties: null,
  revision: 1,
  timing: null,
});

test("profileCharacteristics sums distance and ascent and takes the altitude extremes across segments", () => {
  const segments = [
    makeSegment("a", null, {
      altitude_max: 1850,
      altitude_min: 1035,
      ascent: 815,
      descent: 0,
      distance: 4200,
      duration: 3600,
      gradient_max: 18,
      gradient_min: -2,
    }),
    makeSegment("b", null, {
      altitude_max: 1850,
      altitude_min: 1620,
      ascent: 0,
      descent: 230,
      distance: 1500,
      duration: 1200,
      gradient_max: 1,
      gradient_min: -14,
    }),
  ];

  const summary = profileCharacteristics(segments);

  expect(summary.distance).toBe(5700);
  expect(summary.duration).toBe(4800);
  expect(summary.ascent).toBe(815);
  expect(summary.descent).toBe(230);
  expect(summary.altitudeMin).toBe(1035);
  expect(summary.altitudeMax).toBe(1850);
  // The slope range spans the steepest descent (most negative) to steepest ascent.
  expect(summary.slopeMin).toBe(-14);
  expect(summary.slopeMax).toBe(18);
});

test("profileCharacteristics scopes to a single selected segment", () => {
  const summary = profileCharacteristics([
    makeSegment("b", null, {
      altitude_max: 1850,
      altitude_min: 1620,
      ascent: 0,
      descent: 230,
      distance: 1500,
    }),
  ]);

  expect(summary.distance).toBe(1500);
  expect(summary.descent).toBe(230);
  expect(summary.ascent).toBe(0);
});

test("profileCharacteristics yields an all-null summary for a 2D itinerary with no metrics", () => {
  const summary = profileCharacteristics([makeSegment("flat", null)]);

  expect(summary).toEqual({
    altitudeMax: null,
    altitudeMin: null,
    ascent: null,
    descent: null,
    distance: null,
    duration: null,
    // Not partial: no segment contributed a duration at all, so the total is absent
    // rather than a sum over some of them. `stopDuration` is the waypoint side, and
    // this case passes no waypoints.
    durationPartial: false,
    slopeMax: null,
    slopeMin: null,
    stopDuration: null,
    trailDifficultyMax: null,
    trailDifficultyMin: null,
  });
});

test("profileCharacteristics spans the easiest and hardest graded stretch across segments", () => {
  const summary = profileCharacteristics([
    makeSegment("a", null, {
      trail_difficulty_info: [
        { from_index: 0, to_index: 2, value: "mountain-hiking" },
        { from_index: 2, to_index: 4, value: "hiking" },
      ],
    }),
    makeSegment("b", null, {
      trail_difficulty_info: [{ from_index: 0, to_index: 3, value: "alpine-hiking" }],
    }),
  ]);

  // The range is the extremes over the WHOLE selection, so a hard stretch on a
  // later segment still sets the top of the range.
  expect(summary.trailDifficultyMin).toBe("hiking");
  expect(summary.trailDifficultyMax).toBe("alpine-hiking");
});

test("profileCharacteristics ranks the mountain-biking scale on its own terms", () => {
  const summary = profileCharacteristics([
    makeSegment("a", null, {
      trail_difficulty_info: [
        { from_index: 0, to_index: 2, value: "mtb-4" },
        { from_index: 2, to_index: 4, value: "mtb-1" },
        { from_index: 4, to_index: 6, value: "mtb-2" },
      ],
    }),
  ]);

  // A cycling route is graded on the mtb scale end to end; the ranks are ordinals
  // within that scale, so mtb-4 is the hardest and mtb-1 the easiest.
  expect(summary.trailDifficultyMin).toBe("mtb-1");
  expect(summary.trailDifficultyMax).toBe("mtb-4");
});

test("profileCharacteristics skips unknown stretches rather than ranking them as easy", () => {
  const summary = profileCharacteristics([
    makeSegment("a", null, {
      trail_difficulty_info: [
        { from_index: 0, to_index: 2, value: "unknown" },
        { from_index: 2, to_index: 4, value: "demanding-mountain-hiking" },
      ],
    }),
  ]);

  // `unknown` means the way carries no difficulty tag. Ranking it below `hiking`
  // would report this route as spanning easy-to-demanding ground when in fact the
  // only thing known about it is that one stretch is demanding.
  expect(summary.trailDifficultyMin).toBe("demanding-mountain-hiking");
  expect(summary.trailDifficultyMax).toBe("demanding-mountain-hiking");
});

test("profileCharacteristics yields a null difficulty range when nothing is graded", () => {
  const summary = profileCharacteristics([
    makeSegment("a", null, {
      trail_difficulty_info: [{ from_index: 0, to_index: 4, value: "unknown" }],
    }),
    makeSegment("b", null),
  ]);

  // An all-untagged route renders no difficulty cell at all, rather than an
  // "Unclassified – Unclassified" range that reads like a grading claim.
  expect(summary.trailDifficultyMin).toBeNull();
  expect(summary.trailDifficultyMax).toBeNull();
});

test("profileCharacteristics leaves duration null when no segment carries one", () => {
  const summary = profileCharacteristics([
    makeSegment("a", null, { distance: 4200 }),
    makeSegment("b", null, { distance: 1500 }),
  ]);

  expect(summary.duration).toBeNull();
});

test("profileCharacteristics sums only the non-null segment durations", () => {
  const summary = profileCharacteristics([
    makeSegment("a", null, { duration: 3600 }),
    // A segment with no stored duration contributes nothing rather than zeroing the sum.
    makeSegment("b", null, { duration: null }),
    makeSegment("c", null, { duration: 1200 }),
  ]);

  expect(summary.duration).toBe(4800);
});

test("projectWaypoints places a near-line waypoint once at its distance along the line", () => {
  // A 2 km eastward line; a waypoint a few metres off the midpoint projects once.
  const segments = [
    makeSegment(
      "a",
      lineCollection([
        [6.0, 45.0],
        [6.02, 45.0],
      ]),
    ),
  ];
  const waypoints = [makeWaypoint("wp", [6.01, 45.00005])];

  const projections = projectWaypoints(segments, waypoints);

  expect(projections).toHaveLength(1);
  expect(projections[0]?.waypointId).toBe("wp");
  // The foot of the perpendicular sits near the line's midpoint (~0.78 km).
  expect(projections[0]?.distanceKm).toBeGreaterThan(0.5);
  expect(projections[0]?.distanceKm).toBeLessThan(1.1);
});

test("projectWaypoints marks a waypoint once per close pass on a doubling-back route", () => {
  // The route runs east then turns slightly north and runs back west over the same
  // corridor, so a waypoint between the two parallel passes is approached twice.
  const segments = [
    makeSegment(
      "a",
      lineCollection([
        [6.0, 45.0],
        [6.04, 45.0],
        [6.04, 45.0005],
        [6.0, 45.0005],
      ]),
    ),
  ];
  const waypoints = [makeWaypoint("wp", [6.02, 45.00025])];

  const projections = projectWaypoints(segments, waypoints);

  expect(projections).toHaveLength(2);
  expect(projections.every((projection) => projection.waypointId === "wp")).toBe(true);
  // The second pass sits farther along the line than the first.
  expect(projections[1]?.distanceKm).toBeGreaterThan(projections[0]?.distanceKm ?? 0);
});

test("projectWaypoints ignores a waypoint the line never approaches", () => {
  const segments = [
    makeSegment(
      "a",
      lineCollection([
        [6.0, 45.0],
        [6.02, 45.0],
      ]),
    ),
  ];

  expect(projectWaypoints(segments, [makeWaypoint("far", [7.0, 46.0])])).toEqual([]);
});

test("projectWaypoints returns nothing when the itinerary has no line", () => {
  expect(projectWaypoints([makeSegment("none", null)], [makeWaypoint("wp", [6.0, 45.0])])).toEqual(
    [],
  );
});

test("buildInfoBands maps a segment's index ranges onto cumulative distance", () => {
  const segment = makeSegment(
    "a",
    lineCollection([
      [6.0, 45.0],
      [6.01, 45.0],
      [6.02, 45.0],
    ]),
    {
      surface_info: [
        { from_index: 0, to_index: 1, value: "asphalt" },
        { from_index: 1, to_index: 2, value: "gravel" },
      ],
    },
  );

  const bands = buildInfoBands([segment], (s) => s.surface_info);

  expect(bands).toHaveLength(2);
  expect(bands[0]?.value).toBe("asphalt");
  expect(bands[0]?.startKm).toBeCloseTo(0, 3);
  expect(bands[0]?.endKm).toBeCloseTo(0.7863, 3);
  expect(bands[1]?.value).toBe("gravel");
  expect(bands[1]?.startKm).toBeCloseTo(0.7863, 3);
  expect(bands[1]?.endKm).toBeCloseTo(1.5725, 3);
});

test("buildInfoBands offsets a later segment's bands by the preceding itinerary distance", () => {
  const segments = [
    makeSegment(
      "a",
      lineCollection([
        [6.0, 45.0],
        [6.01, 45.0],
        [6.02, 45.0],
      ]),
      { way_type_info: [{ from_index: 0, to_index: 2, value: "path" }] },
    ),
    makeSegment(
      "b",
      lineCollection([
        [6.02, 45.0],
        [6.03, 45.0],
      ]),
      { way_type_info: [{ from_index: 0, to_index: 1, value: "track" }] },
    ),
  ];

  const bands = buildInfoBands(segments, (s) => s.way_type_info);

  expect(bands).toHaveLength(2);
  // Segment a spans the first ~1.57 km; segment b's band starts there.
  expect(bands[1]?.value).toBe("track");
  expect(bands[1]?.startKm).toBeCloseTo(1.5725, 3);
  expect(bands[1]?.endKm).toBeCloseTo(2.3588, 3);
});

test("buildInfoBands carries slope angles through as the band value", () => {
  const segment = makeSegment(
    "a",
    lineCollection([
      [6.0, 45.0],
      [6.01, 45.0],
    ]),
    { slope_info: [{ from_index: 0, to_index: 1, value: -7.5 }] },
  );

  const bands = buildInfoBands([segment], (s) => s.slope_info);

  expect(bands).toHaveLength(1);
  expect(bands[0]?.value).toBe(-7.5);
});

test("buildInfoBands clamps an index past the segment's coordinates to the last vertex", () => {
  const segment = makeSegment(
    "a",
    lineCollection([
      [6.0, 45.0],
      [6.01, 45.0],
    ]),
    // to_index 9 is past the 2-coordinate line; it clamps to the last vertex.
    { surface_info: [{ from_index: 0, to_index: 9, value: "dirt" }] },
  );

  const bands = buildInfoBands([segment], (s) => s.surface_info);

  expect(bands[0]?.endKm).toBeCloseTo(0.7863, 3);
});

test("buildInfoBands contributes nothing for a segment with no info or no line", () => {
  expect(buildInfoBands([makeSegment("none", null)], (s) => s.surface_info)).toEqual([]);
  expect(
    buildInfoBands(
      [
        makeSegment(
          "a",
          lineCollection([
            [6.0, 45.0],
            [6.01, 45.0],
          ]),
        ),
      ],
      (s) => s.surface_info,
    ),
  ).toEqual([]);
});

test("buildInfoBands drops a zero-length band whose endpoints collapse to the same vertex", () => {
  const segment = makeSegment(
    "a",
    lineCollection([
      [6.0, 45.0],
      [6.01, 45.0],
      [6.02, 45.0],
    ]),
    {
      way_type_info: [
        // A stored entry whose from/to index resolve to the same vertex has no
        // length on the distance axis; it cannot paint a strip and is dropped.
        { from_index: 1, to_index: 1, value: "path" },
        { from_index: 1, to_index: 2, value: "track" },
      ],
    },
  );

  const bands = buildInfoBands([segment], (s) => s.way_type_info);

  expect(bands).toHaveLength(1);
  expect(bands[0]?.value).toBe("track");
});

test("buildInfoBands merges two consecutive bands that share the same value", () => {
  const segment = makeSegment(
    "a",
    lineCollection([
      [6.0, 45.0],
      [6.01, 45.0],
      [6.02, 45.0],
      [6.03, 45.0],
    ]),
    {
      surface_info: [
        { from_index: 0, to_index: 1, value: "asphalt" },
        { from_index: 1, to_index: 2, value: "asphalt" },
        { from_index: 2, to_index: 3, value: "gravel" },
      ],
    },
  );

  const bands = buildInfoBands([segment], (s) => s.surface_info);

  // The two asphalt cells fold into one stretch; the gravel cell stays on its own.
  expect(bands).toHaveLength(2);
  expect(bands[0]?.value).toBe("asphalt");
  expect(bands[0]?.startKm).toBeCloseTo(0, 3);
  expect(bands[0]?.endKm).toBeCloseTo(1.5725, 3);
  expect(bands[1]?.value).toBe("gravel");
  expect(bands[1]?.startKm).toBeCloseTo(1.5725, 3);
});

test("buildInfoBands merges across a segment boundary when the value continues", () => {
  // Two adjacent segments (the first carries one asphalt band to its end, the second opens
  // with the same asphalt value), so the analysis bar reads as one continuous stretch across
  // the chain instead of two visually identical cells with a seam at the segment join.
  const first = makeSegment(
    "a",
    lineCollection([
      [6.0, 45.0],
      [6.01, 45.0],
    ]),
    { surface_info: [{ from_index: 0, to_index: 1, value: "asphalt" }] },
  );
  const second = makeSegment(
    "b",
    lineCollection([
      [6.01, 45.0],
      [6.02, 45.0],
    ]),
    {
      surface_info: [
        { from_index: 0, to_index: 1, value: "asphalt" },
        // A trailing gravel cell on the second segment stays on its own: only
        // the leading same-value cell merges across the boundary.
      ],
    },
  );

  const bands = buildInfoBands([first, second], (s) => s.surface_info);

  expect(bands).toHaveLength(1);
  expect(bands[0]?.value).toBe("asphalt");
  expect(bands[0]?.startKm).toBeCloseTo(0, 3);
  // The merged band ends at the second segment's last vertex: the full
  // distance across both segments.
  expect(bands[0]?.endKm).toBeGreaterThan(1.5);
});

test("buildInfoBands keeps two adjacent bands separate when their values differ across a segment boundary", () => {
  // Two adjacent segments (the first ends on asphalt, the second opens on gravel), so the
  // bar shows the seam: a different value cannot fold into the preceding band even when the
  // boundaries touch.
  const first = makeSegment(
    "a",
    lineCollection([
      [6.0, 45.0],
      [6.01, 45.0],
    ]),
    { surface_info: [{ from_index: 0, to_index: 1, value: "asphalt" }] },
  );
  const second = makeSegment(
    "b",
    lineCollection([
      [6.01, 45.0],
      [6.02, 45.0],
    ]),
    { surface_info: [{ from_index: 0, to_index: 1, value: "gravel" }] },
  );

  const bands = buildInfoBands([first, second], (s) => s.surface_info);

  expect(bands).toHaveLength(2);
  expect(bands[0]?.value).toBe("asphalt");
  expect(bands[1]?.value).toBe("gravel");
  expect(bands[1]?.startKm).toBeCloseTo(bands[0]?.endKm ?? 0, 3);
});
