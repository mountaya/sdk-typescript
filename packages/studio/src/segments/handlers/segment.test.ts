import type { Geometry } from "geojson";
import { expect, test } from "vite-plus/test";

import type { ItinerarySegment, ItineraryWithDetails } from "@mountaya/client";
import { haversineMeters } from "@mountaya/elements/profile";

import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

const makeSegment = (id: string, geojson: Geometry): ItinerarySegment => ({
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
  mode: "linestring",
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

/** An equator-aligned line so distance is proportional to longitude span. */
const equatorSegment = (id: string): ItinerarySegment =>
  makeSegment(id, {
    geometries: [
      {
        coordinates: [
          [0, 0],
          [3, 0],
        ],
        type: "LineString",
      },
    ],
    type: "GeometryCollection",
  });

const makeItinerary = (segments: ItinerarySegment[]): ItineraryWithDetails => ({
  activity_id: "activity-1",
  ascent: null,
  count: { groups: 0, segments: segments.length, waypoints: 0 },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  distance: null,
  groups: [],
  has_unpublished_changes: false,
  id: "itin-1",
  is_private: true,
  is_verified: false,
  name: "Test itinerary",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  etag: '"d1"',
  segments,
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [],
});

const makeCtx = (itinerary: ItineraryWithDetails | null): StudioToolContext => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(itinerary);

  return {
    capabilities: new Set<StudioCapability>(["authenticated"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui,
    viewer: fakeViewer(),
  };
};

const run = (ctx: StudioToolContext, name: string, input: unknown) => {
  const bus = studioToolBus();

  return bus.dispatch(ctx, name, input);
};

test("studio.segment.length returns the segment's great-circle length in meters", async () => {
  const ctx = makeCtx(makeItinerary([equatorSegment("seg-a")]));

  const result = await run(ctx, "studio.segment.length", { segmentId: "seg-a" });

  const expected = haversineMeters([0, 0], [3, 0]);
  expect(result.ok).toBe(true);
  expect(result).toMatchObject({ data: { meters: expect.closeTo(expected, 3) } });
});

test("studio.segment.length fails when the segment is not found", async () => {
  const ctx = makeCtx(makeItinerary([equatorSegment("seg-a")]));

  const result = await run(ctx, "studio.segment.length", { segmentId: "missing" });

  expect(result).toMatchObject({ code: "not-found", ok: false });
});

test("studio.segment.pointAtFraction answers not-found for a segment the itinerary does not hold", async () => {
  const ctx = makeCtx(makeItinerary([equatorSegment("seg-a")]));

  const result = await run(ctx, "studio.segment.pointAtFraction", {
    fraction: 0.5,
    segmentId: "missing",
  });

  expect(result).toMatchObject({ code: "not-found", ok: false });
});

test("studio.segment.pointAtFraction returns the along-path point at the first third", async () => {
  const ctx = makeCtx(makeItinerary([equatorSegment("seg-a")]));

  const result = await run(ctx, "studio.segment.pointAtFraction", {
    fraction: 1 / 3,
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(true);
  // On the equator, ⅓ of [0,0]→[3,0] is longitude 1.
  expect(result).toMatchObject({
    data: { lngLat: [expect.closeTo(1, 4), expect.closeTo(0, 4)] },
  });
});

test("studio.segment.pointAtFraction states the fraction as a whole percent in its summary", async () => {
  const ctx = makeCtx(makeItinerary([equatorSegment("seg-a")]));

  const summaries = [];
  for (const fraction of [0, 1 / 3, 0.585, 1]) {
    const result = await run(ctx, "studio.segment.pointAtFraction", {
      fraction,
      segmentId: "seg-a",
    });
    summaries.push(result.ok ? result.summary : null);
  }

  expect(summaries).toEqual([
    "Point at 0% along segment seg-a.",
    "Point at 33% along segment seg-a.",
    "Point at 59% along segment seg-a.",
    "Point at 100% along segment seg-a.",
  ]);
});

test("studio.segment.pointAtFraction returns the endpoints at 0 and 1", async () => {
  const ctx = makeCtx(makeItinerary([equatorSegment("seg-a")]));

  const start = await run(ctx, "studio.segment.pointAtFraction", {
    fraction: 0,
    segmentId: "seg-a",
  });
  const end = await run(ctx, "studio.segment.pointAtFraction", { fraction: 1, segmentId: "seg-a" });

  expect(start).toMatchObject({ data: { lngLat: [0, 0] } });
  expect(end).toMatchObject({ data: { lngLat: [3, 0] } });
});

test("studio.segment.pointAtFraction rejects an out-of-range fraction at the boundary", async () => {
  const ctx = makeCtx(makeItinerary([equatorSegment("seg-a")]));

  const result = await run(ctx, "studio.segment.pointAtFraction", {
    fraction: 1.5,
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(false);
});

test("studio.segment.pointAtFraction fails when the segment has no line geometry", async () => {
  const pointOnly = makeSegment("seg-p", {
    geometries: [{ coordinates: [6, 45], type: "Point" }],
    type: "GeometryCollection",
  });
  const ctx = makeCtx(makeItinerary([pointOnly]));

  const result = await run(ctx, "studio.segment.pointAtFraction", {
    fraction: 0.5,
    segmentId: "seg-p",
  });

  // The segment is there and the line asked about is not.
  expect(result).toMatchObject({ code: "not-found", ok: false });
});

/** A linestring segment over the given coordinates. */
const lineSegment = (id: string, coordinates: GeoJSON.Position[]): ItinerarySegment =>
  makeSegment(id, {
    geometries: [{ coordinates, type: "LineString" }],
    type: "GeometryCollection",
  });

/**
 * Lines no length and no point can be read from. A segment built in code can hold one, where a
 * segment read off the wire cannot: JSON states no NaN and no infinity.
 */
const unmeasurableLines: ReadonlyArray<readonly [string, GeoJSON.Position[]]> = [
  [
    "a longitude that is no number",
    [
      [6, 45],
      [Number.NaN, 45.1],
    ],
  ],
  [
    "a latitude that is no number",
    [
      [6, Number.NaN],
      [6.1, 45.1],
    ],
  ],
  [
    "an infinite longitude",
    [
      [6, 45],
      [Number.POSITIVE_INFINITY, 45.1],
    ],
  ],
  [
    "an infinite latitude",
    [
      [6, Number.NEGATIVE_INFINITY],
      [6.1, 45.1],
    ],
  ],
  // The ends are finite, so a walk that falls through to the last coordinate answers one of them.
  [
    "a coordinate that is no number between two that are",
    [
      [6, 45],
      [Number.NaN, 45.1],
      [7, 46],
    ],
  ],
  // No leg to measure, and the one point is the answer to every fraction.
  ["one coordinate that is no number", [[Number.NaN, 45]]],
  ["a coordinate with no latitude", [[6], [6.1]]],
];

test.each(unmeasurableLines)(
  "studio.segment.length refuses a line that holds %s",
  async (_name, coordinates) => {
    const ctx = makeCtx(makeItinerary([lineSegment("seg-x", coordinates)]));

    const result = await run(ctx, "studio.segment.length", { segmentId: "seg-x" });

    // Nothing the caller sent is wrong: the line the studio holds is.
    expect(result).toMatchObject({ code: "internal", ok: false });
    expect(result.ok ? "" : result.error).toContain("seg-x");
  },
);

test.each(unmeasurableLines)(
  "studio.segment.pointAtFraction refuses a line that holds %s",
  async (_name, coordinates) => {
    const ctx = makeCtx(makeItinerary([lineSegment("seg-x", coordinates)]));

    for (const fraction of [0, 0.5, 1]) {
      const result = await run(ctx, "studio.segment.pointAtFraction", {
        fraction,
        segmentId: "seg-x",
      });

      expect(result).toMatchObject({ code: "internal", ok: false });
      expect(result.ok ? "" : result.error).toContain("seg-x");
    }
  },
);

test("the segment reads refuse a line whose coordinates are finite and whose span is not", async () => {
  // Every member is a finite number, so the coordinates pass the first test of the two a read
  // makes. Their difference overflows a double, and the length it measures is no number: the
  // second test is what refuses it.
  const overflowing = lineSegment("seg-o", [
    [-Number.MAX_VALUE, 0],
    [Number.MAX_VALUE, 0],
  ]);
  const ctx = makeCtx(makeItinerary([overflowing]));

  const length = await run(ctx, "studio.segment.length", { segmentId: "seg-o" });
  const point = await run(ctx, "studio.segment.pointAtFraction", {
    fraction: 0.5,
    segmentId: "seg-o",
  });

  expect(length).toMatchObject({ code: "internal", ok: false });
  expect(length.ok ? "" : length.error).toContain("cannot be measured");
  expect(point).toMatchObject({ code: "internal", ok: false });
});

test("the segment reads answer a line whose every coordinate is finite, elevation or none", async () => {
  const withElevation = lineSegment("seg-e", [
    [0, 0, 1200],
    [3, 0, Number.NaN],
  ]);
  const ctx = makeCtx(makeItinerary([withElevation]));

  const length = await run(ctx, "studio.segment.length", { segmentId: "seg-e" });
  const point = await run(ctx, "studio.segment.pointAtFraction", {
    fraction: 1,
    segmentId: "seg-e",
  });

  // The reads drop the third member, so an elevation that is no number refuses nothing.
  expect(length).toMatchObject({
    data: { meters: expect.closeTo(haversineMeters([0, 0], [3, 0]), 3) },
    ok: true,
  });
  expect(point).toMatchObject({ data: { lngLat: [3, 0] }, ok: true });
});

test("the segment geometry tools need no map and run against a null map", async () => {
  const ctx = makeCtx(makeItinerary([equatorSegment("seg-a")]));
  expect(ctx.map).toBeNull();

  const result = await run(ctx, "studio.segment.length", { segmentId: "seg-a" });
  expect(result.ok).toBe(true);
});
