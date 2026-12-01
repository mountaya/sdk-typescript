import { expect, test, vi } from "vite-plus/test";

import { DIRECTIONS_VIA_MAX } from "@mountaya/elements/geo";

import type { ImportCandidate, ItineraryDraftSegment } from "../../itinerary/rules/import.js";
import { beginDraftSegmentEdit } from "./draftSegmentEdit.js";

// The assembler takes the one bus call it makes, so the double is that call: it records the verb
// and its input, which is the whole of what this file asserts.
const dispatch = vi.fn<Parameters<typeof beginDraftSegmentEdit>[0]>(async () => ({
  ok: true as const,
  summary: "",
}));

/** candidate builds one candidate geometry of the given mode, with every metric unmeasured. */
const candidate = (
  mode: ImportCandidate["mode"],
  geojson: ImportCandidate["geojson"],
): ImportCandidate => ({
  analysis: null,
  ascent: null,
  descent: null,
  distance: null,
  duration: null,
  elevation: null,
  geojson,
  mode,
});

/**
 * draftSegment builds one entry of a draft. A draft segment carries BOTH candidates, the routed
 * one and the freehand one, and `mode` says which is chosen, which is exactly the choice the seed
 * has to follow.
 */
const draftSegment = (overrides: Partial<ItineraryDraftSegment> = {}): ItineraryDraftSegment => ({
  color: "#fa5252",
  directions: candidate("directions", {
    geometries: [
      {
        coordinates: [
          [6, 45],
          [6.5, 45.5],
          [7, 46],
        ],
        type: "LineString",
      },
      {
        coordinates: [
          [6, 45],
          [7, 46],
        ],
        type: "MultiPoint",
      },
    ],
    type: "GeometryCollection",
  }),
  id: "draft-seg-1",
  linestring: candidate("linestring", {
    geometries: [
      {
        coordinates: [
          [1, 1, 100],
          [2, 2, 200],
          [3, 3, 300],
        ],
        type: "LineString",
      },
    ],
    type: "GeometryCollection",
  }),
  mode: "directions",
  name: "Leg 1",
  recommendationReason: null,
  snapLocked: false,
  speed: null,
  ...overrides,
});

/** payload returns the input the last editBegin dispatch was called with. */
const payload = () => dispatch.mock.calls.at(-1)?.[1];

test("a routed draft segment is seeded from its saved vias, not its routed line", async () => {
  dispatch.mockClear();

  await beginDraftSegmentEdit(
    dispatch,
    draftSegment(),
    { isFirst: true, previousEnd: null },
    "ski",
  );

  expect(dispatch.mock.calls.at(-1)?.[0]).toBe("studio.itinerary.segment.editBegin");

  // Re-seeding a routed edit from its dense routed line would turn every rendered vertex into a
  // waypoint the route is forced through.
  expect(payload()?.seedVias).toEqual([
    [6, 45],
    [7, 46],
  ]);
  expect(payload()?.mode).toBe("directions");
  expect(payload()?.activitySlug).toBe("ski");
  expect(payload()?.segmentId).toBe("draft-seg-1");
});

test("a routed draft segment with no saved vias is seeded from its routed line", async () => {
  dispatch.mockClear();

  const routedLineOnly = draftSegment({
    directions: candidate("directions", {
      coordinates: [
        [6, 45],
        [6.5, 45.5],
      ],
      type: "LineString",
    }),
  });

  await beginDraftSegmentEdit(dispatch, routedLineOnly, { isFirst: true, previousEnd: null }, null);

  expect(payload()?.seedVias).toEqual([
    [6, 45],
    [6.5, 45.5],
  ]);
});

test("a freehand draft segment is seeded from its drawn line, narrowed to 2D", async () => {
  dispatch.mockClear();

  await beginDraftSegmentEdit(
    dispatch,
    draftSegment({ mode: "linestring" }),
    { isFirst: true, previousEnd: null },
    null,
  );

  // The stored line carries DEM elevations; a seed via is a map coordinate.
  expect(payload()?.seedVias).toEqual([
    [1, 1],
    [2, 2],
    [3, 3],
  ]);
  expect(payload()?.activitySlug).toBeUndefined();
});

test("the first draft segment starts unpinned", async () => {
  dispatch.mockClear();

  await beginDraftSegmentEdit(
    dispatch,
    draftSegment(),
    { isFirst: true, previousEnd: [9, 9] },
    null,
  );

  // Nothing precedes it, so its start is the user's to move: even when a previous end is handed
  // in, being first wins.
  expect(payload()?.pinnedStart).toBeUndefined();
});

test("a later draft segment pins its start to the previous entry's end", async () => {
  dispatch.mockClear();

  await beginDraftSegmentEdit(
    dispatch,
    draftSegment(),
    { isFirst: false, previousEnd: [6.123456789123, 45.987654321987] },
    null,
  );

  // The pin is clamped to the precision the seed vias carry: the freehand head-lock compares the
  // pin against the first via EXACTLY, so an unclamped pin past nine decimals would never match
  // its own clamped head.
  expect(payload()?.pinnedStart).toEqual([6.123456789, 45.987654322]);
});

test("a later draft segment with no previous end pins its start to its own head", async () => {
  dispatch.mockClear();

  await beginDraftSegmentEdit(
    dispatch,
    draftSegment(),
    { isFirst: false, previousEnd: null },
    null,
  );

  expect(payload()?.pinnedStart).toEqual([6, 45]);
});

test.each([
  ["an empty colour", ""],
  ["a colour that is no hex", "tomato"],
])("a draft segment carrying %s draws in the neutral default", async (_label, color) => {
  dispatch.mockClear();

  // A draft's colour is any string, and the begin takes a hex colour alone: the empty one a
  // source with no colour leaves would be refused at the bus, and painted as it is otherwise.
  await beginDraftSegmentEdit(
    dispatch,
    draftSegment({ color }),
    { isFirst: true, previousEnd: null },
    "ski",
  );

  // A raw hex, not a CSS variable: this feeds MapLibre paint, which does not resolve custom
  // properties.
  expect(payload()?.color).toBe("#868e96");
});

test("a draft segment keeps a hex colour of its own", async () => {
  dispatch.mockClear();

  await beginDraftSegmentEdit(
    dispatch,
    draftSegment({ color: "#0ca678" }),
    { isFirst: true, previousEnd: null },
    "ski",
  );

  expect(payload()?.color).toBe("#0ca678");
});

test("a routed draft segment with no saved vias is seeded within the router's via ceiling", async () => {
  dispatch.mockClear();

  // A dense routed line with a bend at every vertex, and no MultiPoint beside it.
  const dense = Array.from({ length: 800 }, (_, index) => [
    6 + index / 1000,
    45 + (index % 2) / 1000,
  ]);
  const routedLineOnly = draftSegment({
    directions: candidate("directions", { coordinates: dense, type: "LineString" }),
  });

  await beginDraftSegmentEdit(
    dispatch,
    routedLineOnly,
    { isFirst: true, previousEnd: null },
    "ski",
  );

  const seedVias = payload()?.seedVias ?? [];
  expect(seedVias.length).toBeLessThanOrEqual(DIRECTIONS_VIA_MAX);
  expect(seedVias.length).toBeGreaterThanOrEqual(2);
  // The seed still spans the whole line.
  expect(seedVias[0]).toEqual([6, 45]);
  expect(seedVias.at(-1)).toEqual([6.799, 45.001]);
});

test("a draft segment in directions mode with no directions candidate opens nothing", async () => {
  dispatch.mockClear();

  // The mode names a candidate the segment does not carry: there is no routed geometry to seed
  // a directions edit from, and the recorded line is not a via set.
  await expect(
    beginDraftSegmentEdit(
      dispatch,
      draftSegment({ directions: null, mode: "directions" }),
      { isFirst: true, previousEnd: null },
      "ski",
    ),
  ).resolves.toBeNull();
  expect(dispatch).not.toHaveBeenCalled();
});

test("a freehand draft segment drawn as several lines is seeded from every line", async () => {
  dispatch.mockClear();

  const tracks = draftSegment({
    linestring: candidate("linestring", {
      coordinates: [
        [
          [1, 1],
          [2, 2],
        ],
        [
          [3, 3],
          [4, 4],
        ],
      ],
      type: "MultiLineString",
    }),
    mode: "linestring",
  });

  await beginDraftSegmentEdit(dispatch, tracks, { isFirst: true, previousEnd: null }, null);

  expect(payload()?.seedVias).toEqual([
    [1, 1],
    [2, 2],
    [3, 3],
    [4, 4],
  ]);
});

test("a candidate with no geometry opens nothing at all", async () => {
  dispatch.mockClear();

  const empty = draftSegment({
    linestring: candidate("linestring", { geometries: [], type: "GeometryCollection" }),
    mode: "linestring",
  });

  // There is nothing to seed an edit from, so the caller gets null rather than an armed editor
  // with no line in it, and has no refusal to report either.
  await expect(
    beginDraftSegmentEdit(dispatch, empty, { isFirst: true, previousEnd: null }, null),
  ).resolves.toBeNull();
  expect(dispatch).not.toHaveBeenCalled();
});

test("a bus bound to its context fits the dispatch it takes", async () => {
  // The call a consumer writes around a bus: the tool's own name and input, checked against the
  // contract, reach the bus unchanged.
  const bus = vi.fn(async (name: string, input: object) => ({
    ok: true as const,
    summary: `${name}:${Object.keys(input).length}`,
  }));

  const result = await beginDraftSegmentEdit(
    (name, input) => bus(name, input),
    draftSegment(),
    { isFirst: true, previousEnd: null },
    null,
  );

  expect(bus).toHaveBeenCalledTimes(1);
  expect(result).toEqual({ ok: true, summary: "studio.itinerary.segment.editBegin:6" });
});
