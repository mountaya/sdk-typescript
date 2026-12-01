import { beforeEach, expect, test, vi } from "vite-plus/test";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import {
  makeApiCtx,
  makeCtx,
  makeItinerary,
  makeSegment,
  openImportDraft,
} from "../../../test/itineraryTestHelpers.js";
import { SegmentDeleteNotEdgeError } from "../../data/rules/restErrors.js";
import { fakeStudioCache, studioToolBus } from "../../testing/studio.js";
import { routedSegmentToDraft } from "../rules/import.js";

// The persisting segment/waypoint tools (rename, remove) bind the REST
// adapter at module load, so stub just those fns: that lets a test
// assert the persisted write AND the cache eviction without a network call.
// vi.hoisted lifts the spy holders above the hoisted mock factory.
const restSpies = vi.hoisted(() => ({
  deleteSegment: vi.fn(async () => undefined),
  deleteWaypoint: vi.fn(async () => undefined),
  updateSegment: vi.fn(async () => ({})),
  updateWaypoint: vi.fn(async () => ({})),
}));

vi.mock("./restItineraries.js", async () => {
  const actual =
    await vi.importActual<typeof import("./restItineraries.js")>("./restItineraries.js");

  return {
    ...actual,
    deleteSegment: restSpies.deleteSegment,
    deleteWaypoint: restSpies.deleteWaypoint,
    updateSegment: restSpies.updateSegment,
    updateWaypoint: restSpies.updateWaypoint,
  };
});

beforeEach(() => {
  restSpies.updateSegment.mockClear();
  restSpies.updateWaypoint.mockClear();
  restSpies.deleteSegment.mockClear();
  restSpies.deleteWaypoint.mockClear();
});

test("studio.itinerary.segment.select sets a segment selection (null clears it)", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor", "embedding"]);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const ok = await bus.dispatch(ctx, "studio.itinerary.segment.select", { segmentId: "seg-b" });
  // `held` says the open itinerary holds the segment, with no sentence read.
  expect(ok).toEqual({ data: { held: true }, ok: true, summary: "Selected segment seg-b." });
  expect(ctx.ui.getState().selection).toEqual({ id: "seg-b", kind: "segment" });

  const cleared = await bus.dispatch(ctx, "studio.itinerary.segment.select", { segmentId: null });
  expect(cleared).toEqual({ data: { held: false }, ok: true, summary: "Cleared the selection." });
  expect(ctx.ui.getState().selection).toBeNull();
});

test("studio.itinerary.waypoint.select sets a waypoint selection (null clears it)", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor", "embedding"]);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const ok = await bus.dispatch(ctx, "studio.itinerary.waypoint.select", { waypointId: "wp-a" });
  expect(ok.ok).toBe(true);
  expect(ctx.ui.getState().selection).toEqual({ id: "wp-a", kind: "waypoint" });

  await bus.dispatch(ctx, "studio.itinerary.waypoint.select", { waypointId: null });
  expect(ctx.ui.getState().selection).toBeNull();
});

test.each([
  ["studio.itinerary.segment.select", { segmentId: "nope" }, "segment"],
  ["studio.itinerary.waypoint.select", { waypointId: "nope" }, "waypoint"],
] as const)(
  "the co-pilot's %s of an id the open itinerary does not hold answers not-found and selects nothing",
  async (name, input, kind) => {
    const bus = studioToolBus();
    const ctx = makeCtx(["authenticated", "editor", "embedding"]);
    ctx.origin = "agent";
    ctx.ui.getState().setActiveItinerary(makeItinerary());
    ctx.ui.getState().select({ id: "seg-a", kind: "segment" });

    const result = await bus.dispatchUnsafe(ctx, name, input);

    expect(result).toEqual({
      code: "not-found",
      error: `select ${kind}: the open itinerary holds no ${kind} nope`,
      ok: false,
    });
    // The selection that stood is the one that stands.
    expect(ctx.ui.getState().selection).toEqual({ id: "seg-a", kind: "segment" });
  },
);

test.each([
  ["studio.itinerary.segment.select", { segmentId: "seg-a" }, "segment"],
  ["studio.itinerary.waypoint.select", { waypointId: "wp-a" }, "waypoint"],
] as const)(
  "the co-pilot's %s with no itinerary and no draft open answers not-found",
  async (name, input, kind) => {
    const bus = studioToolBus();
    const ctx = makeCtx(["authenticated", "editor", "embedding"]);
    ctx.origin = "agent";

    expect(await bus.dispatchUnsafe(ctx, name, input)).toEqual({
      code: "not-found",
      error: `select ${kind}: no itinerary is open`,
      ok: false,
    });
    expect(ctx.ui.getState().selection).toBeNull();
  },
);

test("the co-pilot selects an entity of the open itinerary, one of a staged draft, and clears the selection", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor", "embedding"]);
  ctx.origin = "agent";
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  expect(
    (await bus.dispatch(ctx, "studio.itinerary.segment.select", { segmentId: "seg-b" })).ok,
  ).toBe(true);
  expect(
    (await bus.dispatch(ctx, "studio.itinerary.waypoint.select", { waypointId: "wp-b" })).ok,
  ).toBe(true);
  expect(ctx.ui.getState().selection).toEqual({ id: "wp-b", kind: "waypoint" });
  expect((await bus.dispatch(ctx, "studio.itinerary.segment.select", { segmentId: null })).ok).toBe(
    true,
  );
  expect(ctx.ui.getState().selection).toBeNull();

  // A staged draft's rows carry the draft's own ids, which no itinerary holds. The draft is
  // what the editor shows while its surface does.
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().setOpenContent("import");
  ctx.ui.getState().setImportDraft({
    activityId: null,
    segments: [
      {
        color: "#1c7ed6",
        directions: null,
        id: "0",
        linestring: {
          analysis: null,
          ascent: null,
          descent: null,
          distance: null,
          duration: null,
          elevation: null,
          geojson: { coordinates: [], type: "LineString" },
          mode: "linestring",
        },
        mode: "linestring",
        name: "Segment #1",
        recommendationReason: null,
        snapLocked: false,
        speed: null,
      },
    ],
    waypoints: [],
  });

  expect((await bus.dispatch(ctx, "studio.itinerary.segment.select", { segmentId: "0" })).ok).toBe(
    true,
  );
  expect(ctx.ui.getState().selection).toEqual({ id: "0", kind: "segment" });

  // A draft whose surface the slot does not show stands on its session and shows nothing, so
  // the co-pilot is told the editor holds no such segment.
  ctx.ui.getState().select(null);
  ctx.ui.getState().setOpenContent(null);
  expect(
    await bus.dispatch(ctx, "studio.itinerary.segment.select", { segmentId: "0" }),
  ).toMatchObject({ code: "not-found", ok: false });
  expect(ctx.ui.getState().selection).toBeNull();
});

test("a reader's select of a segment no open itinerary holds stands, and says the itinerary is not open", async () => {
  // A click on another itinerary's line selects its segment and opens its itinerary, in that
  // order: the selection is made before the itinerary that holds the segment is open, and the
  // activation keeps a selection that names one of its entities.
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor", "embedding"]);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.select", {
    segmentId: "seg-of-another",
  });

  expect(result).toEqual({
    data: { held: false },
    ok: true,
    summary:
      "Selected segment seg-of-another, which the open itinerary does not hold: the selection stands for the itinerary opened next.",
  });
  expect(ctx.ui.getState().selection).toEqual({ id: "seg-of-another", kind: "segment" });

  expect(
    await bus.dispatch(ctx, "studio.itinerary.waypoint.select", { waypointId: "wp-of-another" }),
  ).toEqual({
    data: { held: false },
    ok: true,
    summary:
      "Selected waypoint wp-of-another, which the open itinerary does not hold: the selection stands for the itinerary opened next.",
  });

  // From the list, where nothing is open yet.
  const onList = makeCtx(["authenticated", "editor", "embedding"]);
  expect(
    await bus.dispatch(onList, "studio.itinerary.segment.select", { segmentId: "seg-x" }),
  ).toEqual({
    data: { held: false },
    ok: true,
    summary:
      "Selected segment seg-x with no itinerary open: the selection stands for the itinerary opened next.",
  });
});

test("studio.itinerary.segment.select is refused with edit-in-progress while a different segment is being edited", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor", "embedding"]);
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.select", { segmentId: "seg-b" });

  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.error).toMatch(/edit-in-progress/);
  }
  // The selection never moved off the segment under edit (begin cleared it to null).
  expect(ctx.ui.getState().selection).toBeNull();
});

test("studio.itinerary.segment.select allows re-selecting the exact segment under edit", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor", "embedding"]);
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.select", { segmentId: "seg-a" });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().selection).toEqual({ id: "seg-a", kind: "segment" });
});

test("studio.itinerary.segment.select clears the selection even while an edit is open", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor", "embedding"]);
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.select", { segmentId: null });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().selection).toBeNull();
});

test("studio.itinerary.waypoint.select is refused with edit-in-progress while a segment is being edited", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor", "embedding"]);
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.select", {
    waypointId: "wp-a",
  });

  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.error).toMatch(/edit-in-progress/);
  }
  expect(ctx.ui.getState().selection).toBeNull();
});

test("studio.itinerary.waypoint.select allows re-selecting the exact waypoint under edit", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor", "embedding"]);
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "update",
    mode: "point",
    waypointId: "wp-a",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.select", {
    waypointId: "wp-a",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().selection).toEqual({ id: "wp-a", kind: "waypoint" });
});

test("studio.itinerary.segment.remove requires confirmation, is editor-gated, and writes through the delete", async () => {
  const bus = studioToolBus();
  const denied = makeApiCtx(["authenticated"], fakeStudioCache()); // no editor capability
  denied.ui.getState().setActiveItinerary(makeItinerary());

  const gated = await bus.dispatch(denied, "studio.itinerary.segment.remove", {
    itineraryId: "itin-1",
    segmentId: "seg-b",
  });
  expect(gated).toMatchObject({ ok: false }); // capability not granted
  expect(restSpies.deleteSegment).not.toHaveBeenCalled();

  const cache = fakeStudioCache();
  const editor = makeApiCtx(["authenticated", "editor"], cache);
  editor.confirm = async () => true;
  editor.ui.getState().setActiveItinerary(makeItinerary());

  const removed = await bus.dispatch(editor, "studio.itinerary.segment.remove", {
    itineraryId: "itin-1",
    segmentId: "seg-b",
  });
  expect(removed.ok).toBe(true);

  // The DELETE fired, the segment dropped from the open itinerary optimistically,
  // and the detail query was evicted so the refetch reconciles.
  expect(restSpies.deleteSegment).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", "seg-b");
  const ids = editor.ui.getState().activeItinerary?.segments.map((s) => s.id) ?? [];
  expect(ids).not.toContain("seg-b");
  expect(cache.invalidated).toEqual([{ id: "itin-1", kind: "itinerary" }]);
});

test("studio.itinerary.segment.remove is denied (and never deletes) when confirmation is refused", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.confirm = async () => false;
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.remove", {
    itineraryId: "itin-1",
    segmentId: "seg-b",
  });
  expect(result.ok).toBe(false);
  expect(restSpies.deleteSegment).not.toHaveBeenCalled();

  const ids = ctx.ui.getState().activeItinerary?.segments.map((s) => s.id) ?? [];
  expect(ids).toContain("seg-b");
});

test("studio.itinerary.segment.remove surfaces the server's own refusal of a delete it turns down", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.confirm = async () => true;
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  // The server rejects deleting a non-last segment; the tool surfaces the rule and
  // the optimistic removal is rolled back so the segment stays in the list.
  restSpies.deleteSegment.mockRejectedValueOnce(
    new SegmentDeleteNotEdgeError("segments.delete_not_edge"),
  );

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.remove", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(result).toMatchObject({ error: "segments.delete_not_edge", ok: false });
  const ids = ctx.ui.getState().activeItinerary?.segments.map((s) => s.id) ?? [];
  expect(ids).toContain("seg-a");
});

test("studio.itinerary.segment.remove over an interior segment of the open itinerary refuses without asking", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  const confirm = vi.fn(async () => true);
  ctx.confirm = confirm;
  ctx.ui.getState().setActiveItinerary({
    ...makeItinerary(),
    segments: [makeSegment("a"), makeSegment("b"), makeSegment("c")],
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.remove", {
    itineraryId: "itin-1",
    segmentId: "b",
  });

  expect(result).toEqual({
    code: "conflict",
    error: "remove segment: only the first or the last segment may be deleted",
    ok: false,
  });
  expect(confirm).not.toHaveBeenCalled();
  expect(restSpies.deleteSegment).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.remove over an interior segment of the showing draft refuses without asking", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  const confirm = vi.fn(async () => true);
  ctx.confirm = confirm;
  openImportDraft(ctx);
  const leg = routedSegmentToDraft({
    activityId: null,
    analysis: null,
    color: "#1c7ed6",
    distanceMeters: 1000,
    durationSeconds: 600,
    elevation: null,
    name: "Leg",
    routedGeometry: {
      coordinates: [
        [6.86, 45.83],
        [6.9, 45.86],
      ],
      type: "LineString",
    },
    vias: [
      [6.86, 45.83],
      [6.9, 45.86],
    ],
  }).segments;
  const segments = ["0", "1", "2"].flatMap((id) => leg.map((segment) => ({ ...segment, id })));
  ctx.ui.getState().setImportDraft({ activityId: null, segments, waypoints: [] });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.remove", {
    itineraryId: "itin-1",
    segmentId: "1",
  });

  expect(result).toEqual({
    code: "conflict",
    error: "remove segment: only the first or the last draft segment may be deleted",
    ok: false,
  });
  expect(confirm).not.toHaveBeenCalled();
});

test.each([
  ["studio.itinerary.segment.remove", { itineraryId: "itin-1", segmentId: "seg-a" }],
  ["studio.itinerary.waypoint.remove", { itineraryId: "itin-1", waypointId: "wp-a" }],
] as const)("%s with no persistence seam refuses no-api without asking", async (name, input) => {
  const bus = studioToolBus();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), api: undefined };
  const confirm = vi.fn(async () => true);
  ctx.confirm = confirm;
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, name, input);

  expect(result).toMatchObject({ code: "no-api", ok: false });
  expect(confirm).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.remove renumbers default-named segments after the delete", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.confirm = async () => true;

  // Three default-named segments, so a drop of the first leaves siblings whose numbers no
  // longer match their position. The renumber pass closes the gap in place.
  const seeded = {
    ...makeItinerary(),
    segments: [
      { ...makeSegment("a"), name: "Segment #1" },
      { ...makeSegment("b"), name: "Segment #2" },
      { ...makeSegment("c"), name: "Segment #3" },
    ],
  };
  ctx.ui.getState().setActiveItinerary(seeded);

  const removed = await bus.dispatch(ctx, "studio.itinerary.segment.remove", {
    itineraryId: "itin-1",
    segmentId: "a",
  });

  expect(removed.ok).toBe(true);
  expect(ctx.ui.getState().activeItinerary?.segments.map((s) => s.name)).toEqual([
    "Segment #1",
    "Segment #2",
  ]);
});

test("studio.itinerary.segment.remove preserves user-customised names through the renumber pass", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.confirm = async () => true;

  // "Golden Ridge" is a renamed segment; its sibling defaults still renumber
  // around it so position numbers are continuous without trampling the label.
  const seeded = {
    ...makeItinerary(),
    segments: [
      { ...makeSegment("a"), name: "Golden Ridge" },
      { ...makeSegment("b"), name: "Segment #2" },
      { ...makeSegment("c"), name: "Segment #3" },
    ],
  };
  ctx.ui.getState().setActiveItinerary(seeded);

  const removed = await bus.dispatch(ctx, "studio.itinerary.segment.remove", {
    itineraryId: "itin-1",
    segmentId: "a",
  });

  expect(removed.ok).toBe(true);
  expect(ctx.ui.getState().activeItinerary?.segments.map((s) => s.name)).toEqual([
    "Segment #1",
    "Segment #2",
  ]);
});

test("studio.itinerary.waypoint.remove deletes the waypoint after confirmation and writes through", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.confirm = async () => true;
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const removed = await bus.dispatch(ctx, "studio.itinerary.waypoint.remove", {
    itineraryId: "itin-1",
    waypointId: "wp-a",
  });
  expect(removed.ok).toBe(true);

  expect(restSpies.deleteWaypoint).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", "wp-a");
  const ids = ctx.ui.getState().activeItinerary?.waypoints.map((w) => w.id) ?? [];
  expect(ids).not.toContain("wp-a");
  expect(cache.invalidated).toEqual([{ id: "itin-1", kind: "itinerary" }]);
});

test("studio.itinerary.segment.remove carries its acknowledge gate into the confirmation request", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  // The acknowledge prompt rides the nested `acknowledge`, demanding the user tick
  // "I understand…" before Confirm enables; the title/body/confirm keys flatten
  // onto the request for the confirm surface to resolve.
  const confirm = vi.fn(async () => true);
  ctx.confirm = confirm;

  await bus.dispatch(ctx, "studio.itinerary.segment.remove", {
    itineraryId: "itin-1",
    segmentId: "seg-b",
  });

  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      acknowledge: expect.objectContaining({
        acknowledgeLabel: "confirm.removeSegmentAcknowledge",
      }),
      confirmLabel: "confirm.delete",
      descriptionLabel: "confirm.removeSegment.body",
      name: "studio.itinerary.segment.remove",
      titleLabel: "confirm.removeSegment.title",
    }),
  );
});

test("studio.itinerary.waypoint.remove carries its acknowledge gate into the confirmation request", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const confirm = vi.fn(async () => true);
  ctx.confirm = confirm;

  await bus.dispatch(ctx, "studio.itinerary.waypoint.remove", {
    itineraryId: "itin-1",
    waypointId: "wp-a",
  });

  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      acknowledge: expect.objectContaining({
        acknowledgeLabel: "confirm.removeWaypointAcknowledge",
      }),
      confirmLabel: "confirm.delete",
      descriptionLabel: "confirm.removeWaypoint.body",
      name: "studio.itinerary.waypoint.remove",
      titleLabel: "confirm.removeWaypoint.title",
    }),
  );
});

test("studio.itinerary.segment.rename persists the segment name, patches it in the store, and invalidates the detail", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.rename", {
    itineraryId: "itin-1",
    name: "Renamed segment",
    segmentId: "seg-a",
  });
  expect(result.ok).toBe(true);

  expect(restSpies.updateSegment).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", "seg-a", {
    name: "Renamed segment",
  });

  const renamed = ctx.ui.getState().activeItinerary?.segments.find((s) => s.id === "seg-a");
  expect(renamed?.name).toBe("Renamed segment");
  expect(cache.invalidated).toEqual([{ id: "itin-1", kind: "itinerary" }]);
});

test("studio.itinerary.waypoint.rename persists the new name and patches the open itinerary", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.rename", {
    itineraryId: "itin-1",
    name: "Refuge du Goûter",
    waypointId: "wp-a",
  });

  expect(result.ok).toBe(true);
  expect(restSpies.updateWaypoint).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", "wp-a", {
    name: "Refuge du Goûter",
  });
  expect(ctx.ui.getState().activeItinerary?.waypoints.find((w) => w.id === "wp-a")?.name).toBe(
    "Refuge du Goûter",
  );
  expect(cache.invalidated).toEqual([{ id: "itin-1", kind: "itinerary" }]);
});

test("studio.itinerary.waypoint.rename trims and rejects a name outside the 2-30 char window", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  const tooShort = await bus.dispatch(ctx, "studio.itinerary.waypoint.rename", {
    itineraryId: "itin-1",
    name: " a ",
    waypointId: "wp-a",
  });
  expect(tooShort).toMatchObject({ ok: false });

  const tooLong = await bus.dispatch(ctx, "studio.itinerary.waypoint.rename", {
    itineraryId: "itin-1",
    name: "x".repeat(31),
    waypointId: "wp-a",
  });
  expect(tooLong).toMatchObject({ ok: false });

  expect(restSpies.updateWaypoint).not.toHaveBeenCalled();
});

/** An open itinerary whose first waypoint is a point saved under a name. */
const itineraryWithNamedPoint = () => {
  const itinerary = makeItinerary();
  const [first, ...rest] = itinerary.waypoints;
  if (!first) {
    throw new Error("the fixture holds a waypoint");
  }

  return { ...itinerary, waypoints: [{ ...first, mode: "point" as const, name: "Hut" }, ...rest] };
};

test("studio.itinerary.waypoint.rename to null clears a saved point's name on the wire and in the open itinerary", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.ui.getState().setActiveItinerary(itineraryWithNamedPoint());

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.rename", {
    itineraryId: "itin-1",
    name: null,
    waypointId: "wp-a",
  });

  expect(result).toEqual({ ok: true, summary: "Cleared the name of waypoint wp-a." });
  // The wire's own clear, which puts the place back on its auto name.
  expect(restSpies.updateWaypoint).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", "wp-a", {
    name: null,
  });
  expect(
    ctx.ui.getState().activeItinerary?.waypoints.find((w) => w.id === "wp-a")?.name,
  ).toBeNull();
  expect(cache.invalidated).toEqual([{ id: "itin-1", kind: "itinerary" }]);
});

test("studio.itinerary.waypoint.rename still refuses a name of one character", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(itineraryWithNamedPoint());

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.rename", {
    itineraryId: "itin-1",
    name: "a",
    waypointId: "wp-a",
  });

  expect(result).toMatchObject({ code: "invalid-input", ok: false });
  expect(restSpies.updateWaypoint).not.toHaveBeenCalled();
  expect(ctx.ui.getState().activeItinerary?.waypoints.find((w) => w.id === "wp-a")?.name).toBe(
    "Hut",
  );
});

test("studio.itinerary.waypoint.rename to null refuses a point of interest the open itinerary holds, ahead of a request", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  // The fixture's waypoints are points of interest, which are never unnamed.
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.rename", {
    itineraryId: "itin-1",
    name: null,
    waypointId: "wp-a",
  });

  expect(result).toEqual({
    code: "invalid-input",
    error:
      "rename waypoint: a point of interest is never unnamed, so its name cannot be cleared; " +
      "pass a name of 2 to 30 characters",
    ok: false,
  });
  expect(restSpies.updateWaypoint).not.toHaveBeenCalled();
  expect(ctx.ui.getState().activeItinerary?.waypoints.find((w) => w.id === "wp-a")?.name).toBe(
    "wp-a",
  );
  expect(cache.invalidated).toEqual([]);
});

test("studio.itinerary.waypoint.rename to null sends the clear for a waypoint of an itinerary that is not the one open", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.rename", {
    itineraryId: "itin-elsewhere",
    name: null,
    waypointId: "wp-z",
  });

  // The store holds no mode for it, so the API is the one that judges the clear.
  expect(result.ok).toBe(true);
  expect(restSpies.updateWaypoint).toHaveBeenCalledWith(
    fakeStudioClient(),
    "itin-elsewhere",
    "wp-z",
    { name: null },
  );
  expect(cache.invalidated).toEqual([{ id: "itin-elsewhere", kind: "itinerary" }]);
});
