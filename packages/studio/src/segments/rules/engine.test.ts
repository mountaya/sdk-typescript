import { expect, test } from "vite-plus/test";

import { buildSegmentGeometry, DIRECTIONS_VIA_MAX } from "@mountaya/elements/geo";

import { MAX_SEGMENT_POSITIONS } from "../../itinerary/rules/densify.js";
import type { Activity, CategoryActivities } from "../../rules/types.js";
import {
  activityForId,
  availableEnginesForActivity,
  clampSeedPoint,
  defaultEngineForActivity,
  defaultSpeedForActivity,
  firstActivityId,
  seedFromCoordinates,
  seedFromPersistedSegment,
} from "./engine.js";

/**
 * activity builds a minimal Activity carrying only the id + slug the lookup
 * reads; the nested capabilities/locales/sources the catalog also ships are not
 * exercised here, so the fixture names just the fields under test.
 */
const activity = (id: string, slug: string): Activity => ({ id, slug }) as Activity;

/** category groups activities under a parent, the shape activityForId walks. */
const category = (id: string, children: Activity[]): CategoryActivities =>
  ({ children, id }) as CategoryActivities;

test("defaultEngineForActivity prefers directions when the activity can be routed", () => {
  expect(
    defaultEngineForActivity({
      analysis: true,
      default_speed: 0,
      directions: true,
      linestring: true,
    }),
  ).toBe("directions");
});

test("defaultEngineForActivity falls back to linestring when directions is unavailable", () => {
  expect(
    defaultEngineForActivity({
      analysis: false,
      default_speed: 0,
      directions: false,
      linestring: true,
    }),
  ).toBe("linestring");
});

test("defaultEngineForActivity falls back to linestring for a null capability set", () => {
  expect(defaultEngineForActivity(null)).toBe("linestring");
});

test("defaultEngineForActivity falls back to linestring for an undefined capability set", () => {
  expect(defaultEngineForActivity(undefined)).toBe("linestring");
});

test("availableEnginesForActivity lists directions first then linestring when both are available", () => {
  // A both-engine activity (e.g. ski touring) surfaces the picker: directions leads
  // (the default), the freehand linestring follows.
  expect(
    availableEnginesForActivity({
      analysis: true,
      default_speed: 0,
      directions: true,
      linestring: true,
    }),
  ).toEqual(["directions", "linestring"]);
});

test("availableEnginesForActivity lists only directions when the activity cannot draw freehand", () => {
  expect(
    availableEnginesForActivity({
      analysis: true,
      default_speed: 0,
      directions: true,
      linestring: false,
    }),
  ).toEqual(["directions"]);
});

test("availableEnginesForActivity lists only linestring when the activity cannot be routed", () => {
  expect(
    availableEnginesForActivity({
      analysis: false,
      default_speed: 0,
      directions: false,
      linestring: true,
    }),
  ).toEqual(["linestring"]);
});

test("availableEnginesForActivity offers no engine for an activity the catalog gives neither", () => {
  // A resolved catalog that says no to both is an answer, where an unresolved one is none yet.
  expect(
    availableEnginesForActivity({
      analysis: false,
      default_speed: 0,
      directions: false,
      linestring: false,
    }),
  ).toEqual([]);
});

test("availableEnginesForActivity falls back to linestring alone for a null capability set", () => {
  expect(availableEnginesForActivity(null)).toEqual(["linestring"]);
});

test("availableEnginesForActivity falls back to linestring alone for an undefined capability set", () => {
  expect(availableEnginesForActivity(undefined)).toEqual(["linestring"]);
});

test("activityForId finds an activity nested under its category", () => {
  const catalog = [
    category("c-foot", [activity("a-hike", "hiking"), activity("a-run", "trail-running")]),
    category("c-snow", [activity("a-ski", "ski-touring")]),
  ];

  expect(activityForId(catalog, "a-ski")?.slug).toBe("ski-touring");
  expect(activityForId(catalog, "a-hike")?.id).toBe("a-hike");
});

test("activityForId returns null when the id is absent from the catalog", () => {
  const catalog = [category("c-foot", [activity("a-hike", "hiking")])];

  expect(activityForId(catalog, "a-missing")).toBeNull();
});

test("activityForId returns null for an empty catalog", () => {
  expect(activityForId([], "a-hike")).toBeNull();
});

test("activityForId returns the first match when searching across categories", () => {
  const catalog = [
    category("c-1", [activity("a-1", "hiking")]),
    category("c-2", [activity("a-2", "cycling")]),
  ];

  // The walk visits c-1 before c-2; the matching activity is returned intact.
  const found = activityForId(catalog, "a-2");

  expect(found).not.toBeNull();
  expect(found?.slug).toBe("cycling");
});

test("firstActivityId returns the first category's first activity id", () => {
  const catalog = [
    category("c-foot", [activity("a-hike", "hiking"), activity("a-run", "trail-running")]),
    category("c-snow", [activity("a-ski", "ski-touring")]),
  ];

  expect(firstActivityId(catalog)).toBe("a-hike");
});

test("firstActivityId returns null for an empty catalog", () => {
  expect(firstActivityId([])).toBeNull();
});

test("firstActivityId returns null when the first category has no activities", () => {
  expect(firstActivityId([category("c-empty", [])])).toBeNull();
});

test("defaultSpeedForActivity returns the capability's default speed", () => {
  expect(
    defaultSpeedForActivity({
      analysis: true,
      default_speed: 12,
      directions: true,
      linestring: false,
    }),
  ).toBe(12);
});

test("defaultSpeedForActivity returns null for a null capability set", () => {
  expect(defaultSpeedForActivity(null)).toBeNull();
});

test("defaultSpeedForActivity returns null for an undefined capability set", () => {
  expect(defaultSpeedForActivity(undefined)).toBeNull();
});

test("seedFromCoordinates narrows positions to [lng, lat] tuples and pins the head", () => {
  // A 3D position list (each vertex carries an elevation ordinate) is narrowed to
  // 2D tuples, and the pinned start is the head vertex.
  const seed = seedFromCoordinates([
    [6.86, 45.83, 1000],
    [6.87, 45.84, 1010],
    [6.88, 45.85, 1020],
  ]);

  expect(seed.seedVias).toEqual([
    [6.86, 45.83],
    [6.87, 45.84],
    [6.88, 45.85],
  ]);
  expect(seed.pinnedStart).toEqual([6.86, 45.83]);
});

test("seedFromCoordinates yields no vias and an undefined pinned start for an empty list", () => {
  const seed = seedFromCoordinates([]);

  expect(seed.seedVias).toEqual([]);
  expect(seed.pinnedStart).toBeUndefined();
});

test("seedFromCoordinates substitutes zero for a missing ordinate", () => {
  // A malformed vertex missing its latitude falls back to zero rather than NaN, so
  // the engine arms with a defined tuple.
  const seed = seedFromCoordinates([[6.86]]);

  expect(seed.seedVias).toEqual([[6.86, 0]]);
  expect(seed.pinnedStart).toEqual([6.86, 0]);
});

/**
 * decimalPlaces counts the decimal places an ordinate needs to be represented exactly: the
 * identical measure the freehand edit engine applies when it rejects a seeded coordinate as too
 * precise. The engine drops any line coordinate needing more than nine, so this mirrors its gate so
 * the test asserts the seed clears it.
 */
const decimalPlaces = (value: number): number => {
  let factor = 1;
  let places = 0;
  while (Math.round(value * factor) / factor !== value) {
    factor *= 10;
    places += 1;
  }

  return places;
};

/**
 * withExcessPrecision reproduces the float64 artifact a stored ordinate carries when it is read
 * back: a value needing more than nine decimal places to represent (6.170024872 arriving as
 * 6.170024872001). It adds a sub-ninth-place epsilon by arithmetic rather than writing the artifact
 * as a literal, because a precision-losing literal is itself a lint error; the epsilon survives as
 * excess precision but the clamp under test recovers the base ordinate.
 */
const withExcessPrecision = (ordinate: number): number => ordinate + 1e-12;

test("seedFromCoordinates clamps a stored line's float64 round-trip to a precision the engine accepts", () => {
  // A persisted segment stores its DEM elevations zipped into a 3D LineString;
  // reading it back through float64 leaves flattened ordinates with more than nine
  // decimal places. The freehand edit engine rejects a seeded coordinate that precise
  // and drops the line, so the saved segment never arms for reshape. Seeding that
  // exact shape must clamp every ordinate to nine places so the line arms.
  const seed = seedFromCoordinates([
    [withExcessPrecision(6.170024872), withExcessPrecision(45.899215833), 1200],
    [withExcessPrecision(6.17113299), withExcessPrecision(45.90044121), 1210],
    [6.17221005, 45.90166077, 1220],
  ]);

  for (const [lng, lat] of seed.seedVias) {
    expect(decimalPlaces(lng)).toBeLessThanOrEqual(9);
    expect(decimalPlaces(lat)).toBeLessThanOrEqual(9);
  }

  // The clamp rounds rather than truncates, staying within ~0.1mm of the stored
  // vertex, and leaves an already-in-bounds ordinate untouched.
  expect(seed.seedVias[0]).toEqual([6.170024872, 45.899215833]);
  expect(seed.seedVias[2]).toEqual([6.17221005, 45.90166077]);

  // The head-lock guard compares the pinned start against the first via by value, so the pinned
  // start must read off the SAME clamped head (not the raw coordinate) or arming the reshape would
  // reject the head as moved.
  expect(seed.pinnedStart).toEqual(seed.seedVias[0]);
});

test("clampSeedPoint narrows a position to a [lng, lat] tuple clamped to the seed precision", () => {
  // clampSeedPoint is the single formula a geometry-derived coordinate passes through to become an
  // editor seed coordinate (both the seed vias and the previous-end pin run through it), so a pin
  // and a via built from the same stored coordinate land byte-equal. A stored ordinate's float64
  // round-trip carries excess precision; the clamp recovers the nine-place value and drops any
  // third (elevation) ordinate.
  const point = clampSeedPoint([
    withExcessPrecision(6.170024872),
    withExcessPrecision(45.899215833),
    1200,
  ]);

  expect(point).toEqual([6.170024872, 45.899215833]);
  expect(decimalPlaces(point[0])).toBeLessThanOrEqual(9);
  expect(decimalPlaces(point[1])).toBeLessThanOrEqual(9);
});

test("clampSeedPoint substitutes zero for a missing ordinate", () => {
  // A malformed coordinate missing its latitude falls back to zero rather than NaN, so
  // the pin it feeds stays a defined tuple.
  expect(clampSeedPoint([6.86])).toEqual([6.86, 0]);
});

/**
 * A persisted segment stores BOTH a MultiPoint of the vias the user placed and the LineString
 * the router (or the densifier) produced from them. Which leaf a reopened edit seeds from is
 * the whole of this rule, and getting it wrong is silent: the edit opens either way, with the
 * handles in the wrong places.
 */
const persisted = (vias: number[][] | null, line: number[][] | null) => ({
  geojson: {
    geometries: [
      ...(line === null ? [] : [{ coordinates: line, type: "LineString" as const }]),
      ...(vias === null ? [] : [{ coordinates: vias, type: "MultiPoint" as const }]),
    ],
    type: "GeometryCollection" as const,
  },
});

test("a routed segment reopens on its saved vias, not on the routed line", () => {
  const seed = seedFromPersistedSegment(
    persisted(
      [
        [6, 45],
        [7, 46],
      ],
      [
        [6, 45],
        [6.5, 45.5],
        [7, 46],
      ],
    ),
    "directions",
  );

  expect(seed.seedVias).toEqual([
    [6, 45],
    [7, 46],
  ]);
});

test("a routed segment stored with no vias reopens on its routed line, reduced to the vias the router takes", () => {
  // A routed line bends at every sample: a quarter turn of a circle, far more points than vias.
  const routed = Array.from({ length: 400 }, (_, i) => {
    const angle = (i / 399) * (Math.PI / 2);

    return [6 + Math.cos(angle), 45 + Math.sin(angle)];
  });

  const seed = seedFromPersistedSegment(persisted(null, routed), "directions");

  // Every coordinate of a seed is a point the route is made to pass through, so the line is
  // reduced and never handed over whole. Its ends are kept, and the start is pinned to the head.
  expect(seed.seedVias.length).toBeGreaterThanOrEqual(2);
  expect(seed.seedVias.length).toBeLessThanOrEqual(DIRECTIONS_VIA_MAX);
  expect(seed.seedVias[0]).toEqual([7, 45]);
  expect(seed.seedVias.at(-1)).toEqual([6, 46]);
  expect(seed.pinnedStart).toEqual([7, 45]);
});

test("a routed segment stored with no vias and a straight line reopens on the line's two ends", () => {
  const seed = seedFromPersistedSegment(
    persisted(null, [
      [6, 45],
      [6.5, 45.5],
      [7, 46],
    ]),
    "directions",
  );

  expect(seed.seedVias).toEqual([
    [6, 45],
    [7, 46],
  ]);
});

test("a routed segment drawn as several lines and no vias reopens on every line, end to end", () => {
  const seed = seedFromPersistedSegment(
    {
      geojson: {
        coordinates: [
          [
            [6, 45],
            [6.1, 45.3],
          ],
          [
            [6.4, 45.2],
            [6.3, 45.9],
          ],
        ],
        type: "MultiLineString",
      },
    },
    "directions",
  );

  expect(seed.seedVias).toEqual([
    [6, 45],
    [6.1, 45.3],
    [6.4, 45.2],
    [6.3, 45.9],
  ]);
});

test("a routed segment with saved vias reopens on them, however many the line holds", () => {
  // The fallback is for a segment with no MultiPoint alone: saved vias are never reduced here.
  const vias = Array.from({ length: DIRECTIONS_VIA_MAX + 5 }, (_, i) => [6 + i / 100, 45]);

  const seed = seedFromPersistedSegment(persisted(vias, vias), "directions");

  expect(seed.seedVias).toHaveLength(DIRECTIONS_VIA_MAX + 5);
});

test("a routed segment read with a line past the position ceiling reopens on its vias, and its save sends them alone", () => {
  // A routed line is stored at the full length its route was computed at, and a routed write
  // counts only the MultiPoint of its vias toward the positions a segment write takes. The studio
  // holds no routed write to that ceiling because the line it reads is never in what it sends.
  const routed = Array.from({ length: MAX_SEGMENT_POSITIONS + 2_000 }, (_, i) => [
    6 + i / 100_000,
    45 + i / 200_000,
  ]);
  const vias = [
    [6, 45],
    [6.05, 45.02],
    [6.12, 45.06],
  ];

  const seed = seedFromPersistedSegment(persisted(vias, routed), "directions");
  expect(seed.seedVias).toEqual(vias);

  const write = buildSegmentGeometry("directions", seed.seedVias);
  expect(write.geometries).toEqual([{ coordinates: vias, type: "MultiPoint" }]);
});

test("a routed segment read with no vias and a line past the position ceiling saves the vias it is reduced to, never the line", () => {
  // A quarter turn of a circle, so every sample bends and the reduction has work to do.
  const routed = Array.from({ length: MAX_SEGMENT_POSITIONS + 2_000 }, (_, i) => {
    const angle = (i / (MAX_SEGMENT_POSITIONS + 1_999)) * (Math.PI / 2);

    return [6 + Math.cos(angle), 45 + Math.sin(angle)];
  });

  const seed = seedFromPersistedSegment(persisted(null, routed), "directions");
  expect(seed.seedVias.length).toBeGreaterThanOrEqual(2);
  expect(seed.seedVias.length).toBeLessThanOrEqual(DIRECTIONS_VIA_MAX);

  const write = buildSegmentGeometry("directions", seed.seedVias);
  expect(write.geometries).toEqual([{ coordinates: seed.seedVias, type: "MultiPoint" }]);
});

test("a freehand segment prefers its drawn vias over the densified line", () => {
  // A freehand line is stored densified for the profile, so seeding from the LineString would hand
  // the user a handle per sample (hundreds of them) instead of the vertices they drew.
  const seed = seedFromPersistedSegment(
    persisted(
      [
        [6, 45],
        [7, 46],
      ],
      Array.from({ length: 50 }, (_, i) => [6 + i / 50, 45 + i / 50]),
    ),
    "linestring",
  );

  expect(seed.seedVias).toHaveLength(2);
});

test("a freehand segment with no stored vias falls back to its line", () => {
  // An older segment, or a dense import, carries no MultiPoint at all. Falling back is what
  // keeps it editable rather than reopening it empty.
  const seed = seedFromPersistedSegment(
    persisted(null, [
      [6, 45],
      [6.5, 45.5],
    ]),
    "linestring",
  );

  expect(seed.seedVias).toHaveLength(2);
});

test("a freehand segment drawn as several lines reopens on every line, in the order written", () => {
  // The MultiLineString most GPX converters write: two tracks and no MultiPoint.
  const seed = seedFromPersistedSegment(
    {
      geojson: {
        coordinates: [
          [
            [6, 45],
            [6.1, 45.1],
          ],
          [
            [6.2, 45.2],
            [6.3, 45.3],
          ],
        ],
        type: "MultiLineString",
      },
    },
    "linestring",
  );

  expect(seed.seedVias).toEqual([
    [6, 45],
    [6.1, 45.1],
    [6.2, 45.2],
    [6.3, 45.3],
  ]);
  expect(seed.pinnedStart).toEqual([6, 45]);
});

test("the pinned start is the clamped head, byte-identical to the first via", () => {
  // The freehand head-lock guard compares the pin against the first via EXACTLY. A pin read
  // from an unclamped source would never equal the clamped head, and the lock would never hold.
  const seed = seedFromPersistedSegment(
    persisted(
      [
        [6.123456789, 45.987654321],
        [7, 46],
      ],
      null,
    ),
    "directions",
  );

  expect(seed.pinnedStart).toEqual(seed.seedVias[0]);
});

test("a segment with no geometry at all reopens empty rather than throwing", () => {
  const seed = seedFromPersistedSegment(persisted(null, null), "directions");

  expect(seed.seedVias).toEqual([]);
  expect(seed.pinnedStart).toBeUndefined();
});
