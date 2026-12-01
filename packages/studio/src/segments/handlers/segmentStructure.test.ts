import { beforeEach, expect, test, vi } from "vite-plus/test";

import { errorForStatus, type ItinerarySegment, type ItineraryWithDetails } from "@mountaya/client";
import type { MapViewport } from "@mountaya/elements/editor";
import { DIRECTIONS_VIA_MAX } from "@mountaya/elements/geo";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import {
  makeApiCtx,
  makeItinerary,
  makeSegment,
  openImportDraft,
} from "../../../test/itineraryTestHelpers.js";
import { collabLockKey } from "../../collab/stores/collab.js";
import type { StudioCache } from "../../data/rules/cache.js";
import { MAX_SEGMENT_POSITIONS } from "../../itinerary/rules/densify.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { buildSegmentChainMerges, type SegmentMergeRefusal } from "../rules/chainModel.js";

// The chain-shaping verbs bind the REST adapter at module load, so stub just
// those fns. vi.hoisted lifts the spy holders above the hoisted mock
// factory.
const restSpies = vi.hoisted(() => ({
  convertSegment: vi.fn(),
  createSegment: vi.fn(),
  mergeSegment: vi.fn(),
  splitSegment: vi.fn(),
}));

vi.mock("../../itinerary/handlers/restItineraries.js", async () => {
  const actual = await vi.importActual<
    typeof import("../../itinerary/handlers/restItineraries.js")
  >("../../itinerary/handlers/restItineraries.js");

  return {
    ...actual,
    convertSegment: restSpies.convertSegment,
    createSegment: restSpies.createSegment,
    mergeSegment: restSpies.mergeSegment,
    splitSegment: restSpies.splitSegment,
  };
});

/**
 * reshaped is the itinerary every stubbed chain endpoint answers with: the whole refreshed payload
 * those endpoints really return, distinguishable from the seeded one by its name so a test can
 * prove the answer was mirrored rather than the pre-write value surviving.
 */
const reshaped = (): ItineraryWithDetails => ({
  ...makeItinerary(),
  name: "Reshaped itinerary",
  segments: [makeSegment("seg-a")],
});

/**
 * editorCtx builds a ctx wired for the chain-shaping verbs: the persistence seam, a confirm gate
 * that always accepts (the confirm surface's own copy is asserted by the confirm suite, not here)
 * and the two-segment test chain open in the editor.
 */
const editorCtx = (cache: StudioCache): StudioToolContext => {
  const ctx: StudioToolContext = {
    ...makeApiCtx(["editor"], cache, { viewer: fakeViewer() }),
    confirm: async () => true,
  };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  return ctx;
};

/**
 * routedSegment builds a directions segment carrying
 * `count` vias along a straight line from `startLng`, in the storage shape the studio reads back:
 * the routed LineString beside the MultiPoint of vias. It is what the merge ceiling counts.
 */
const routedSegment = (id: string, count: number, startLng: number): ItinerarySegment => {
  const vias = Array.from({ length: count }, (_, index) => [startLng + index, 45]);

  return {
    ...makeSegment(id),
    geojson: {
      geometries: [
        { coordinates: vias, type: "LineString" },
        { coordinates: vias, type: "MultiPoint" },
      ],
      type: "GeometryCollection",
    },
    mode: "directions",
  };
};

beforeEach(() => {
  restSpies.createSegment.mockReset();
  restSpies.mergeSegment.mockReset();
  restSpies.convertSegment.mockReset();
  restSpies.splitSegment.mockReset();
});

test("studio.itinerary.segment.merge folds a segment into its successor and mirrors the refreshed itinerary", async () => {
  restSpies.mergeSegment.mockResolvedValue(reshaped());

  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = editorCtx(cache);

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.merge", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(true);
  expect(restSpies.mergeSegment).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", "seg-a");
  // The endpoint answers with the whole itinerary because the chain renumbers, so
  // the answer lands in the open editor and the detail cache without a refetch.
  expect(ctx.ui.getState().activeItinerary?.name).toBe("Reshaped itinerary");
  expect(cache.written).toEqual([
    {
      key: { id: "itin-1", kind: "itinerary" },
      value: expect.objectContaining({ name: "Reshaped itinerary" }),
    },
  ]);
});

test("studio.itinerary.segment.merge refuses the tail, which has nothing after it", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.merge", {
    itineraryId: "itin-1",
    segmentId: "seg-b",
  });

  // The chain holds the segment, so this is the input's refusal and not a `not-found`.
  expect(result).toEqual({
    code: "invalid-input",
    error: expect.stringContaining("no following segment"),
    ok: false,
  });
  expect(restSpies.mergeSegment).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.merge refuses a pair that straddles a group boundary", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  // A group is a display run over a contiguous stretch of the chain, so fusing across
  // its edge would silently move ground in or out of it. The server refuses the pair;
  // refusing here means the caller reads why instead of a round-trip failure.
  ctx.ui.getState().setActiveItinerary({
    ...makeItinerary(),
    segments: [{ ...makeSegment("seg-a"), group_id: "grp-1" }, makeSegment("seg-b")],
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.merge", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(result).toEqual({
    code: "invalid-input",
    error: expect.stringContaining("different groups"),
    ok: false,
  });
  expect(restSpies.mergeSegment).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.merge allows a pair inside the same group", async () => {
  restSpies.mergeSegment.mockResolvedValue(reshaped());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  // Membership is what the rule compares, not merely "is grouped": two members of one
  // run fuse exactly as two ungrouped neighbours do.
  ctx.ui.getState().setActiveItinerary({
    ...makeItinerary(),
    segments: [
      { ...makeSegment("seg-a"), group_id: "grp-1" },
      { ...makeSegment("seg-b"), group_id: "grp-1" },
    ],
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.merge", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(true);
  expect(restSpies.mergeSegment).toHaveBeenCalled();
});

test("studio.itinerary.segment.merge is refused when a peer holds EITHER segment's lock", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  // The successor is consumed by the merge, so a peer holding it blocks just as
  // hard as a peer holding the named segment.
  ctx.ui
    .getState()
    .collabSetLock({ id: "itin-1", kind: "itineraries" }, "segment", "seg-b", "peer-1");
  expect(
    ctx.ui.getState().collabByResource["itineraries/itin-1"]?.locks[
      collabLockKey("segment", "seg-b")
    ],
  ).toBe("peer-1");

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.merge", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(result).toEqual({ code: "collab-locked", error: "collab-locked: peer-1", ok: false });
  expect(restSpies.mergeSegment).not.toHaveBeenCalled();
});

test("the merge confirm prompt names both segments it is about to fold together", () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  const merge = bus.registered().find((tool) => tool.name === "studio.itinerary.segment.merge");

  expect(merge?.confirmation?.tone).toBe("destructive");
  expect(merge?.confirmationValues?.(ctx, { itineraryId: "itin-1", segmentId: "seg-a" })).toEqual({
    first: "seg-a",
    second: "seg-b",
  });
});

test("studio.itinerary.segment.split rejects a fraction of 0 or 1 at the schema", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  // 0 and 1 name the segment's own endpoints, which cut nothing: the open interval is what makes
  // every accepted fraction a real split.
  for (const fraction of [0, 1, -0.1, 1.5]) {
    const result = await bus.dispatch(ctx, "studio.itinerary.segment.split", {
      fraction,
      itineraryId: "itin-1",
      segmentId: "seg-a",
    });

    expect(result).toMatchObject({ code: "invalid-input", ok: false });
  }

  expect(restSpies.splitSegment).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.split sends the fraction and confirms in the cautionary tone", async () => {
  restSpies.splitSegment.mockResolvedValue(reshaped());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.split", {
    fraction: 0.5,
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(true);
  // The two halves are named on this side: the server copies the original name onto
  // both, which would leave two rows the user cannot tell apart.
  expect(restSpies.splitSegment).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", "seg-a", {
    first_name: "seg-a - Part 1",
    fraction: 0.5,
    second_name: "seg-a - Part 2",
  });

  const split = bus.registered().find((tool) => tool.name === "studio.itinerary.segment.split");
  // Nothing is lost by a split, so it must not wear the red delete treatment.
  expect(split?.confirmation?.tone).toBe("cautionary");
  expect(
    split?.confirmationValues?.(ctx, { fraction: 0.5, itineraryId: "itin-1", segmentId: "seg-a" }),
  ).toEqual({ distance: expect.stringMatching(/\d/), name: "seg-a" });
});

test("studio.itinerary.segment.split states the fraction as a whole percent in its summary", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  const summaries = [];
  for (const fraction of [0.5, 1 / 3, 0.585]) {
    restSpies.splitSegment.mockResolvedValue(reshaped());
    const result = await bus.dispatch(ctx, "studio.itinerary.segment.split", {
      fraction,
      itineraryId: "itin-1",
      segmentId: "seg-a",
    });
    summaries.push(result.ok ? result.summary : null);
  }

  expect(summaries).toEqual([
    "Split segment seg-a at 50% of its length.",
    "Split segment seg-a at 33% of its length.",
    "Split segment seg-a at 59% of its length.",
  ]);
});

test("studio.itinerary.segment.split re-splitting a half replaces its part suffix", async () => {
  restSpies.splitSegment.mockResolvedValue(reshaped());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.ui.getState().setActiveItinerary({
    ...makeItinerary(),
    segments: [{ ...makeSegment("seg-a"), name: "Climb - Part 2" }, makeSegment("seg-b")],
  });

  await bus.dispatch(ctx, "studio.itinerary.segment.split", {
    fraction: 0.5,
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  // Splitting a half again re-parts the base rather than stacking suffixes, so a
  // chain cut three times never reads "Climb - Part 2 - Part 1".
  expect(restSpies.splitSegment).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", "seg-a", {
    first_name: "Climb - Part 1",
    fraction: 0.5,
    second_name: "Climb - Part 2",
  });
});

test("studio.itinerary.segment.split names the halves of a half against the chain it holds", async () => {
  restSpies.splitSegment.mockResolvedValue(reshaped());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.ui.getState().setActiveItinerary({
    ...makeItinerary(),
    segments: [
      { ...makeSegment("seg-a"), name: "Climb - Part 1" },
      { ...makeSegment("seg-b"), name: "Climb - Part 2" },
    ],
  });

  await bus.dispatch(ctx, "studio.itinerary.segment.split", {
    fraction: 0.5,
    itineraryId: "itin-1",
    segmentId: "seg-b",
  });

  // The first half is already in the chain as "Climb - Part 1": a second row of that name is the
  // outcome the naming exists to prevent.
  expect(restSpies.splitSegment).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", "seg-b", {
    first_name: "Climb - Part 2",
    fraction: 0.5,
    second_name: "Climb - Part 3",
  });
});

test("studio.itinerary.segment.split sends names the write accepts for a segment named to the bound", async () => {
  restSpies.splitSegment.mockResolvedValue(reshaped());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.ui.getState().setActiveItinerary({
    ...makeItinerary(),
    segments: [
      { ...makeSegment("seg-a"), name: "Descent to Les Contamines" },
      makeSegment("seg-b"),
    ],
  });

  await bus.dispatch(ctx, "studio.itinerary.segment.split", {
    fraction: 0.5,
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  // Thirty characters each: the API holds both halves to the bound every segment name has.
  expect(restSpies.splitSegment).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", "seg-a", {
    first_name: "Descent to Les Contam - Part 1",
    fraction: 0.5,
    second_name: "Descent to Les Contam - Part 2",
  });
});

test("studio.itinerary.segment.split refuses a cut inside the end floor before it writes", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  // The test segment runs under a kilometer, so a thousandth of it is under a meter from its
  // start: a piece the API refuses, whether the fraction came from a pick or was given outright.
  const result = await bus.dispatch(ctx, "studio.itinerary.segment.split", {
    fraction: 0.001,
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(result).toMatchObject({ code: "split-on-end", ok: false });
  expect(restSpies.splitSegment).not.toHaveBeenCalled();
});

test("a chain verb's echo older than the view is not installed over it", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = editorCtx(cache);
  // A later write's read-back already landed: the view holds seg-b at its third revision.
  const view = {
    ...makeItinerary(),
    segments: [makeSegment("seg-a"), { ...makeSegment("seg-b"), color: "#0ca678", revision: 3 }],
  };
  ctx.ui.getState().setActiveItinerary(view);
  // The split's echo was written before it, and still carries seg-b at its first.
  restSpies.splitSegment.mockResolvedValue({
    ...makeItinerary(),
    name: "Reshaped itinerary",
    segments: [makeSegment("seg-a"), makeSegment("seg-a-2"), makeSegment("seg-b")],
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.split", {
    fraction: 0.5,
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(true);
  // The view is left as it stands and the cache is not rolled back with it. The detail query is
  // evicted, so the next read settles what neither copy holds whole.
  expect(ctx.ui.getState().activeItinerary).toBe(view);
  expect(cache.get({ id: "itin-1", kind: "itinerary" })).toBeUndefined();
  expect(cache.invalidated).toContainEqual({ id: "itin-1", kind: "itinerary" });
  // The write landed all the same, so the tiles are refreshed.
  expect(ctx.map?.refreshItineraryTilesWhenSettled).toHaveBeenCalledOnce();
});

test("studio.itinerary.segment.merge refuses a pair drawn by different engines", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  // A merge re-derives ONE geometry from both halves, so a routed segment and a
  // freehand one have no single engine to re-derive under. Pre-checked here rather
  // than left to the server, so an agent driving the verb reads the rule instead of
  // a round-trip 400.
  ctx.ui.getState().setActiveItinerary({
    ...makeItinerary(),
    segments: [{ ...makeSegment("seg-a"), mode: "directions" }, makeSegment("seg-b")],
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.merge", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(result).toEqual({
    code: "invalid-input",
    error: expect.stringContaining("different engines"),
    ok: false,
  });
  expect(restSpies.mergeSegment).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.merge refuses a routed pair over the router's via ceiling", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  // The fused route would ask the router for more waypoints than it accepts. The two halves are
  // disconnected, so both endpoints count: the same concatenating join the API makes.
  ctx.ui.getState().setActiveItinerary({
    ...makeItinerary(),
    segments: [routedSegment("seg-a", DIRECTIONS_VIA_MAX, 0), routedSegment("seg-b", 2, 100)],
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.merge", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(result).toEqual({
    code: "invalid-input",
    error: expect.stringContaining("combined vias"),
    ok: false,
  });
  expect(restSpies.mergeSegment).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.merge allows a routed pair exactly at the via ceiling", async () => {
  restSpies.mergeSegment.mockResolvedValue(reshaped());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  // Exactly at the cap is allowed: the router refuses only above it, so the handler must not stand
  // down one merge early.
  ctx.ui.getState().setActiveItinerary({
    ...makeItinerary(),
    segments: [
      routedSegment("seg-a", DIRECTIONS_VIA_MAX - 2, 0),
      routedSegment("seg-b", 2, DIRECTIONS_VIA_MAX),
    ],
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.merge", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(true);
  expect(restSpies.mergeSegment).toHaveBeenCalled();
});

test("studio.itinerary.segment.setMode converts the engine and surfaces a routing failure as a structured result", async () => {
  restSpies.convertSegment.mockResolvedValueOnce(reshaped());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  const ok = await bus.dispatch(ctx, "studio.itinerary.segment.setMode", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
  });

  expect(ok.ok).toBe(true);
  expect(restSpies.convertSegment).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", "seg-a", {
    mode: "directions",
  });

  // A freehand line the router cannot follow fails the change; the handler never
  // throws, so the row can surface the reason.
  restSpies.convertSegment.mockRejectedValueOnce(new Error("routing failed"));
  const failed = await bus.dispatch(ctx, "studio.itinerary.segment.setMode", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
  });

  expect(failed).toEqual({ code: "internal", error: "routing failed", ok: false });
});

test("studio.itinerary.segment.setMode refuses the engine the segment already uses before the reader is asked", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  const confirm = vi.fn(async () => true);
  ctx.confirm = confirm;

  // The test chain's segments are freehand, so a switch to freehand changes nothing.
  const result = await bus.dispatch(ctx, "studio.itinerary.segment.setMode", {
    itineraryId: "itin-1",
    mode: "linestring",
    segmentId: "seg-a",
  });

  expect(result).toEqual({
    code: "invalid-input",
    error: "set segment mode: segment seg-a already uses the linestring engine",
    ok: false,
  });
  expect(confirm).not.toHaveBeenCalled();
  expect(restSpies.convertSegment).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.insert turns the after-anchor into the wire's before-anchor", async () => {
  restSpies.createSegment.mockResolvedValue({ ...makeSegment("seg-new"), name: "Middle leg" });

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  await bus.dispatch(ctx, "studio.itinerary.segment.insert", {
    afterSegmentId: "seg-a",
    itineraryId: "itin-1",
    mode: "directions",
    name: "Middle leg",
    vias: [
      [6, 45],
      [6.01, 45.01],
    ],
  });

  // The gutter knows the row above the gap; the create names the row below it.
  expect(restSpies.createSegment).toHaveBeenCalledWith(
    fakeStudioClient(),
    "itin-1",
    expect.objectContaining({ before_segment_id: "seg-b", mode: "directions", name: "Middle leg" }),
  );
});

test("studio.itinerary.segment.insert with a null anchor lands at the head of the chain", async () => {
  restSpies.createSegment.mockResolvedValue({ ...makeSegment("seg-new"), name: "New first" });

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  await bus.dispatch(ctx, "studio.itinerary.segment.insert", {
    afterSegmentId: null,
    itineraryId: "itin-1",
    mode: "directions",
    name: "New first",
    vias: [
      [6, 45],
      [6.01, 45.01],
    ],
  });

  expect(restSpies.createSegment).toHaveBeenCalledWith(
    fakeStudioClient(),
    "itin-1",
    expect.objectContaining({ before_segment_id: "seg-a" }),
  );
});

test("studio.itinerary.segment.insert with a null anchor into an itinerary that holds no segment appends, through the create", async () => {
  restSpies.createSegment.mockResolvedValue({ ...makeSegment("seg-first"), name: "First leg" });

  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = editorCtx(cache);
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), segments: [] });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.insert", {
    afterSegmentId: null,
    itineraryId: "itin-1",
    mode: "directions",
    name: "First leg",
    vias: [
      [6, 45],
      [6.01, 45.01],
    ],
  });

  // No row to land before: the segment is the chain's first, which an append creates. The create
  // names no row ahead of it.
  expect(result).toEqual({ ok: true, summary: "Inserted segment “First leg”." });
  expect(restSpies.createSegment).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", {
    color: expect.stringMatching(/^#[0-9a-f]{6}$/),
    geojson: {
      geometries: [
        {
          coordinates: [
            [6, 45],
            [6.01, 45.01],
          ],
          type: "MultiPoint",
        },
      ],
      type: "GeometryCollection",
    },
    mode: "directions",
    name: "First leg",
  });
  // The create answers one segment and not the chain, so the detail is read again.
  expect(cache.invalidated).toEqual([{ id: "itin-1", kind: "itinerary" }]);
  // An append re-shapes no chain, so its tiles are busted with the write, as a create's are.
  expect(ctx.map?.refreshItineraryTiles).toHaveBeenCalledTimes(1);
  expect(ctx.map?.refreshItineraryTilesWhenSettled).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.insert refuses the tail anchor, which is the append path", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.insert", {
    afterSegmentId: "seg-b",
    itineraryId: "itin-1",
    mode: "directions",
    name: "Tail leg",
    vias: [
      [6, 45],
      [6.01, 45.01],
    ],
  });

  expect(result).toEqual({
    code: "invalid-input",
    error: expect.stringContaining("segment.create"),
    ok: false,
  });
  // The sentence is read by a person and by the agent, and is written in the house's prose.
  expect(result.ok ? "" : result.error).not.toContain("\u2014");
  expect(restSpies.createSegment).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.insert answers not-found for an anchor the chain does not hold", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.insert", {
    afterSegmentId: "no-such-id",
    itineraryId: "itin-1",
    mode: "directions",
    name: "Lost leg",
    vias: [
      [6, 45],
      [6.01, 45.01],
    ],
  });

  // An unknown anchor is not the tail: telling the caller to append would place the segment
  // somewhere it never named.
  expect(result).toMatchObject({ code: "not-found", ok: false });
  expect(result.ok ? "" : result.error).toContain("no-such-id");
  expect(restSpies.createSegment).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.insert refuses a freehand insert on the agent path", async () => {
  const bus = studioToolBus();
  const ctx: StudioToolContext = { ...editorCtx(fakeStudioCache()), origin: "agent" };

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.insert", {
    afterSegmentId: "seg-a",
    itineraryId: "itin-1",
    mode: "linestring",
    name: "Drawn leg",
    vias: [
      [6, 45],
      [6.01, 45.01],
    ],
  });

  expect(result).toMatchObject({ code: "invalid-input", ok: false });
  expect(restSpies.createSegment).not.toHaveBeenCalled();
});

test.each(["import", "suggest"] as const)(
  "the split pick arms nothing on the itinerary behind a showing %s surface with no draft staged",
  async (surface) => {
    const bus = studioToolBus();
    const ctx = editorCtx(fakeStudioCache());
    // The surface shows its session, which holds no draft yet.
    if (surface === "import") {
      ctx.ui.getState().openImport("gpx");
    } else {
      ctx.ui.getState().openSuggest();
    }
    ctx.ui.getState().setOpenContent(surface);

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
      itineraryId: "itin-1",
      segmentId: "seg-a",
    });

    // A pick is a begin: armed there, the draft the surface stages next would find a gesture
    // armed, and its own begin would answer `edit-in-progress`.
    expect(result).toMatchObject({ code: "draft-open", ok: false });
    expect(ctx.ui.getState().segmentSplitPick).toBeNull();
  },
);

test("the split pick verbs are withheld from a model-issued call", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  for (const name of [
    "studio.itinerary.segment.splitPickBegin",
    "studio.itinerary.segment.splitPickCancel",
    "studio.itinerary.segment.splitPickSet",
    "studio.itinerary.segment.insertBegin",
  ]) {
    const result = await bus.dispatchFromModel(ctx, name, {});

    expect(result).toMatchObject({ code: "forbidden", ok: false });
  }
});

test("the split pick arms a segment, projects the click onto its line, and splits at the resulting fraction", async () => {
  restSpies.splitSegment.mockResolvedValue(reshaped());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.bus = bus;

  await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(ctx.ui.getState().segmentSplitPick).toEqual({
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  // The test segment runs [6, 45] → [6.01, 45]; a click a little off the line
  // three-quarters of the way along still resolves to a fraction on it.
  const result = await bus.dispatch(ctx, "studio.itinerary.segment.splitPickSet", {
    lngLat: [6.0075, 45.0001],
  });

  expect(result.ok).toBe(true);
  expect(restSpies.splitSegment).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", "seg-a", {
    first_name: "seg-a - Part 1",
    fraction: expect.closeTo(0.75, 2),
    second_name: "seg-a - Part 2",
  });
  // The pick disarms before the confirm opens, so a second click cannot land
  // while the user is reading the prompt.
  expect(ctx.ui.getState().segmentSplitPick).toBeNull();
});

test("a split pick that lands on an endpoint is refused rather than sent", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.bus = bus;

  await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.splitPickSet", {
    lngLat: [6, 45],
  });

  // Its own code, because the surface answers it with "aim further along the line", advice a bare
  // invalid-input cannot give.
  expect(result).toMatchObject({ code: "split-on-end", ok: false });
  expect(restSpies.splitSegment).not.toHaveBeenCalled();

  // And the pick is still ARMED: the gesture missed, and a miss is no mistake, so the next click
  // continues it and the menu need not be opened again.
  expect(ctx.ui.getState().segmentSplitPick).toEqual({
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });
});

test("a split pick too close to an end is refused before it spends a confirmation", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.bus = bus;

  await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  // The fixture segment runs ~790 m, so this lands roughly 4 m in: inside the interval, and inside
  // the metric floor the API enforces. Without the client check the click reads as a normal pick,
  // opens the cautionary confirm, spends the user's answer, and only then comes back refused.
  const result = await bus.dispatch(ctx, "studio.itinerary.segment.splitPickSet", {
    lngLat: [6.00005, 45],
  });

  expect(result).toMatchObject({ code: "split-on-end", ok: false });
  expect(restSpies.splitSegment).not.toHaveBeenCalled();

  // Armed, like every other miss: the refusal returns above the disarm, so the
  // next click continues the gesture rather than reopening the row menu.
  expect(ctx.ui.getState().segmentSplitPick).toEqual({
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });
});

test("a split pick clear of both ends is sent", async () => {
  // The control for the floor above: the refusal has to be about proximity to an
  // end, not about the pick path having stopped working.
  restSpies.splitSegment.mockResolvedValue(reshaped());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.bus = bus;

  await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.splitPickSet", {
    lngLat: [6.005, 45],
  });

  expect(result).toMatchObject({ ok: true });
  expect(restSpies.splitSegment).toHaveBeenCalledTimes(1);
});

test("a split pick far from the line is refused rather than projected onto an end of it", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.bus = bus;
  // A real editing zoom, since the reach is a SCREEN distance converted through it.
  ctx.map = {
    getViewport: () => ({ center: [6, 45], zoom: 14 }),
  } as unknown as StudioToolContext["map"];

  await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  // A whole degree of latitude north of a segment under a kilometer long. The projection is total
  // (this point still lands on the line's start), so without a tolerance the click would offer to
  // cut nothing off the segment.
  const result = await bus.dispatch(ctx, "studio.itinerary.segment.splitPickSet", {
    lngLat: [6.005, 46],
  });

  expect(result).toMatchObject({ code: "split-too-far", ok: false });
  expect(restSpies.splitSegment).not.toHaveBeenCalled();
  expect(ctx.ui.getState().segmentSplitPick).not.toBeNull();
});

test("a split pick's reach is its pixel tolerance in the ground a pixel spans at the map's zoom", async () => {
  // At zoom 14 on latitude 45 a pixel spans 3.378 m of ground, so the 40-pixel reach is 135 m.
  // A click 125 m off the line is taken and one 145 m off is refused, which pins the reach
  // between the two: a scale read at the wrong zoom, or with its arguments swapped, moves it by
  // orders of magnitude and lands on one side of both.
  restSpies.splitSegment.mockResolvedValue(reshaped());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.bus = bus;
  ctx.map = createMapClientSpy(vi.fn, {
    getViewport: (): MapViewport => ({ center: [6, 45], zoom: 14 }),
  });

  const pickAt = async (metersNorth: number) => {
    await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
      itineraryId: "itin-1",
      segmentId: "seg-a",
    });

    // A degree of latitude is 111,194.9 m on the sphere the projection is measured on.
    return bus.dispatch(ctx, "studio.itinerary.segment.splitPickSet", {
      lngLat: [6.005, 45 + metersNorth / 111_194.9],
    });
  };

  expect(await pickAt(145)).toMatchObject({ code: "split-too-far", ok: false });
  expect(restSpies.splitSegment).not.toHaveBeenCalled();

  expect(await pickAt(125)).toMatchObject({ ok: true });
  expect(restSpies.splitSegment).toHaveBeenCalledTimes(1);
});

test("a fraction supplied without a pointer is not judged by a pointing tolerance", async () => {
  restSpies.splitSegment.mockResolvedValue(reshaped());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.bus = bus;
  // No map: the agent path, and a render-free surface.
  ctx.map = null;

  await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  // With no map mounted there is no scale to convert a screen distance through, and
  // a coordinate that arrived without a pointer was never an aim that could miss.
  const result = await bus.dispatch(ctx, "studio.itinerary.segment.splitPickSet", {
    lngLat: [6.005, 46],
  });

  expect(result.ok).toBe(true);
  expect(restSpies.splitSegment).toHaveBeenCalled();
});

test("a split pick is refused while a geometry edit is armed, leaving the map to that edit", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    segmentId: "seg-a",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
    itineraryId: "itin-1",
    segmentId: "seg-b",
  });

  // One gesture owns the map at a time. The pick raises the same cursor lock, base-map block, and
  // pointer tooltip an edit does, and none of the three counts holders, so arming it over an open
  // edit would paint a second tooltip and tear that edit's cursor down on teardown.
  expect(result).toEqual({
    code: "edit-in-progress",
    error: "edit-in-progress: directions",
    ok: false,
  });
  // Nothing armed: the slot the map hook watches to call beginPointPick stays empty,
  // so no point-pick engine is ever built.
  expect(ctx.ui.getState().segmentSplitPick).toBeNull();
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
});

test("a split pick is refused even on the segment already under edit", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    segmentId: "seg-a",
  });

  // Same-target is the ONE case an editBegin re-arm tolerates, because the store
  // absorbs an unchanged seed. A pick is a different gesture over the same map, so it
  // gets no such exemption: splitting the line being drawn would cut a shape that is
  // not persisted yet.
  const result = await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(result).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(ctx.ui.getState().segmentSplitPick).toBeNull();
});

test("studio.itinerary.segment.splitPickCancel disarms the pick", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });
  await bus.dispatch(ctx, "studio.itinerary.segment.splitPickCancel", {});

  expect(ctx.ui.getState().segmentSplitPick).toBeNull();
});

test("studio.itinerary.segment.insertBegin mid-chain pins the start and frees the end", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.bus = bus;

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.insertBegin", {
    afterSegmentId: "seg-a",
    itineraryId: "itin-1",
    mode: "linestring",
  });

  expect(result.ok).toBe(true);

  const session = ctx.ui.getState().segmentEditSession;
  // The anchor rides the session so the commit writes an insert rather than an append.
  expect(session?.insertAnchor).toEqual({ afterSegmentId: "seg-a" });
  // The start continues the predecessor, and the END IS FREE. Two adjacent segments share their
  // boundary, so pinning both would collapse the draw onto a single point with no length to draw
  // and nothing to aim at; leaving the end free is what makes an insert a real leg the user places,
  // and the API re-seats the successor's start onto wherever it lands.
  expect(session?.pinnedStart).toEqual([6.01, 45]);
  expect(session?.pinnedEnd).toBeNull();
  expect(session?.seedVias).toEqual([[6.01, 45]]);
});

test("studio.itinerary.segment.insertBegin reads the ends of neighbours drawn as several lines", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.bus = bus;
  /** A segment drawn as two tracks, the MultiLineString a GPX converter writes. */
  const tracks = (id: string, from: number): ItinerarySegment => ({
    ...makeSegment(id),
    geojson: {
      coordinates: [
        [
          [from, 45],
          [from + 0.01, 45],
        ],
        [
          [from + 0.02, 45],
          [from + 0.03, 45],
        ],
      ],
      type: "MultiLineString",
    },
  });
  ctx.ui.getState().setActiveItinerary({
    ...makeItinerary(),
    segments: [tracks("seg-a", 6), tracks("seg-b", 7)],
  });

  await bus.dispatch(ctx, "studio.itinerary.segment.insertBegin", {
    afterSegmentId: "seg-a",
    itineraryId: "itin-1",
    mode: "linestring",
  });
  // The start continues the end of the predecessor's last line.
  expect(ctx.ui.getState().segmentEditSession?.pinnedStart).toEqual([6.03, 45]);

  await bus.dispatch(ctx, "studio.itinerary.segment.editCancel", {});
  await bus.dispatch(ctx, "studio.itinerary.segment.insertBegin", {
    afterSegmentId: null,
    itineraryId: "itin-1",
    mode: "linestring",
  });
  // And a head insert ends on the start of the successor's first line.
  expect(ctx.ui.getState().segmentEditSession?.pinnedEnd).toEqual([6, 45]);
});

test("studio.itinerary.segment.insertBegin at the head pins only the end", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.bus = bus;

  await bus.dispatch(ctx, "studio.itinerary.segment.insertBegin", {
    afterSegmentId: null,
    itineraryId: "itin-1",
    mode: "linestring",
  });

  const session = ctx.ui.getState().segmentEditSession;
  expect(session?.insertAnchor).toEqual({ afterSegmentId: null });
  // Nothing precedes the head, so the start stays free, but the successor is still there to meet,
  // and the draw opens already anchored to it. Left unpinned too, it would be an empty, unanchored
  // draw with nothing on the map at all.
  expect(session?.pinnedStart).toBeNull();
  expect(session?.pinnedEnd).toEqual([6, 45]);
  expect(session?.seedVias).toEqual([[6, 45]]);
});

test("studio.itinerary.segment.insertBegin after the tail pins only the start", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.bus = bus;

  await bus.dispatch(ctx, "studio.itinerary.segment.insertBegin", {
    afterSegmentId: "seg-b",
    itineraryId: "itin-1",
    mode: "linestring",
  });

  const session = ctx.ui.getState().segmentEditSession;
  // There is no successor past the tail, so this is the append shape: the start
  // continues the chain and the end is the user's to place.
  expect(session?.pinnedStart).toEqual([6.01, 45]);
  expect(session?.pinnedEnd).toBeNull();
  expect(session?.seedVias).toEqual([[6.01, 45]]);
});

test("a chain verb refuses an itinerary that is not the one open in the editor", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.merge", {
    itineraryId: "itin-other",
    segmentId: "seg-a",
  });

  expect(result).toMatchObject({ code: "not-found", ok: false });
  expect(restSpies.mergeSegment).not.toHaveBeenCalled();
});

test("every chain-shaping verb refuses while an import or suggestion draft is open", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  openImportDraft(ctx);

  // A draft's segments carry client ids these endpoints have never seen, so each verb
  // answers with the same typed refusal instead of re-shaping the persisted itinerary
  // the user is not looking at. The guard runs ahead of the chain lookup, so the
  // answer names the draft rather than an itinerary that is simply not on screen.
  const results = [
    await bus.dispatch(ctx, "studio.itinerary.segment.merge", {
      itineraryId: "itin-1",
      segmentId: "seg-a",
    }),
    await bus.dispatch(ctx, "studio.itinerary.segment.split", {
      fraction: 0.5,
      itineraryId: "itin-1",
      segmentId: "seg-a",
    }),
    await bus.dispatch(ctx, "studio.itinerary.segment.setMode", {
      itineraryId: "itin-1",
      mode: "linestring",
      segmentId: "seg-a",
    }),
    await bus.dispatch(ctx, "studio.itinerary.segment.insert", {
      afterSegmentId: "seg-a",
      itineraryId: "itin-1",
      mode: "directions",
      name: "Inserted",
      vias: [
        [6, 45],
        [6.1, 45.1],
      ],
    }),
  ];

  for (const result of results) {
    expect(result).toMatchObject({ code: "draft-open", ok: false });
  }

  expect(restSpies.mergeSegment).not.toHaveBeenCalled();
  expect(restSpies.splitSegment).not.toHaveBeenCalled();
  expect(restSpies.convertSegment).not.toHaveBeenCalled();
  expect(restSpies.createSegment).not.toHaveBeenCalled();
});

test("the split pick and the seam draw refuse to arm while a draft is open", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  openImportDraft(ctx);

  // A cut commits through a persisted-only verb, and a draw into a gap names a row of the
  // itinerary behind the draft, so both refuse at the arm rather than locking the cursor for
  // a gesture the commit would then reject. Nothing is armed. The one draw a draft takes is an
  // append after its own last segment.
  const pick = await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });
  const draw = await bus.dispatch(ctx, "studio.itinerary.segment.insertBegin", {
    afterSegmentId: "seg-a",
    itineraryId: "itin-1",
    mode: "directions",
  });

  expect(pick).toMatchObject({ code: "draft-open", ok: false });
  expect(draw).toMatchObject({ code: "draft-open", ok: false });
  expect(ctx.ui.getState().segmentSplitPick).toBeNull();
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("every chain reshape busts the tiles on a SETTLED frame, never the teardown's own", async () => {
  restSpies.splitSegment.mockResolvedValue(reshaped());
  restSpies.mergeSegment.mockResolvedValue(reshaped());
  restSpies.createSegment.mockResolvedValue({ ...makeSegment("seg-new"), name: "Middle leg" });

  // These verbs run out of a gesture that is tearing down around them: a split arms a point-pick
  // engine and raises a confirm dialog, and both unmount near the frame the write resolves on.
  // MapLibre's setTiles evicts the cache but does not refetch the current-zoom tile until the view
  // is idle, so a bust fired on that frame is swallowed and the PRE-split feature stays in the
  // tiles: hover emphasis paints off the tile feature's segment_id, so both halves would light the
  // whole original line until a reload. A settled frame is where the bust lands, the seam every
  // other geometry-changing write takes.
  const reshapes = [
    [
      "studio.itinerary.segment.split",
      { fraction: 0.5, itineraryId: "itin-1", segmentId: "seg-a" },
    ],
    ["studio.itinerary.segment.merge", { itineraryId: "itin-1", segmentId: "seg-a" }],
    [
      "studio.itinerary.segment.insert",
      {
        afterSegmentId: "seg-a",
        itineraryId: "itin-1",
        mode: "directions",
        name: "Middle leg",
        vias: [
          [6, 45],
          [6.01, 45.01],
        ],
      },
    ],
  ] as const;

  for (const [tool, input] of reshapes) {
    const bus = studioToolBus();
    const ctx = editorCtx(fakeStudioCache());

    const result = await bus.dispatch(ctx, tool, input);

    expect(result.ok).toBe(true);
    expect(ctx.map?.refreshItineraryTilesWhenSettled).toHaveBeenCalledTimes(1);
    expect(ctx.map?.refreshItineraryTiles).not.toHaveBeenCalled();
  }
});

/**
 * Every reason the published chain model greys a merge out is a reason this verb refuses.
 * `buildSegmentChainMerges` is what a segment list reads to disable the control, and this handler
 * is what runs when the control is pressed anyway: by an agent, by a keyboard path, by a consumer's
 * own surface. They are two implementations of one rule, and the failure mode when they disagree is
 * silent in both directions: a row offers a merge that comes back refused, or greys out one that
 * would have worked. Driven from `SegmentMergeRefusal`'s own members rather than a list here, so a
 * reason added to the model fails until this verb learns it.
 */
const mergeRefusalChains: Readonly<Record<SegmentMergeRefusal, () => ItinerarySegment[]>> = {
  engine: () => [{ ...makeSegment("seg-a"), mode: "directions" }, makeSegment("seg-b")],
  group: () => [
    { ...makeSegment("seg-a"), group_id: "grp-1" },
    { ...makeSegment("seg-b"), group_id: null },
  ],
  // The lock is the host's, not the chain's: the model takes the held ids as an argument, and
  // the tool reads them off the collab slice. Both are seeded below.
  locked: () => [makeSegment("seg-a"), makeSegment("seg-b")],
  waypointsMax: () => [
    routedSegment("seg-a", DIRECTIONS_VIA_MAX, 0),
    routedSegment("seg-b", 2, 100),
  ],
};

test("the merge verb refuses on exactly the reasons the published chain model greys out", async () => {
  const reasons = Object.keys(mergeRefusalChains) as SegmentMergeRefusal[];

  // The derivation's control: a record that had drifted to nothing would assert nothing.
  expect(reasons.length).toBeGreaterThan(3);

  for (const reason of reasons) {
    const bus = studioToolBus();
    const ctx = editorCtx(fakeStudioCache());
    const segments = mergeRefusalChains[reason]();

    ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), segments });

    const locked = new Set<string>();
    if (reason === "locked") {
      ctx.ui
        .getState()
        .collabSetLock({ id: "itin-1", kind: "itineraries" }, "segment", "seg-b", "peer-1");
      locked.add("seg-b");
    }

    // The model's answer for the same pair, and the verb's.
    const merges = buildSegmentChainMerges(segments, locked);
    expect(merges.byFolded.get("seg-a")?.disabledReason, reason).toBe(reason);

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.merge", {
      itineraryId: "itin-1",
      segmentId: "seg-a",
    });

    expect(result.ok, reason).toBe(false);
    expect(restSpies.mergeSegment, reason).not.toHaveBeenCalled();
  }
});

test("a pair the model offers is a pair the verb performs", async () => {
  // The other direction, and the one an emptiness-shaped test above cannot give: a rule that
  // refused everything would satisfy every case in the loop.
  restSpies.mergeSegment.mockResolvedValue(reshaped());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  const segments = [makeSegment("seg-a"), makeSegment("seg-b")];

  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), segments });

  expect(buildSegmentChainMerges(segments).byFolded.get("seg-a")?.disabledReason).toBeNull();

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.merge", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(true);
  expect(restSpies.mergeSegment).toHaveBeenCalled();
});

/**
 * asking is an editor context whose confirm gate records what it is asked, and answers yes
 * unless a case hands it another answer.
 */
const asking = (answer: () => Promise<boolean> = async () => true) => {
  const confirm = vi.fn(answer);
  const ctx: StudioToolContext = { ...editorCtx(fakeStudioCache()), confirm };

  return { confirm, ctx };
};

test("the merge verb refuses what the chain model greys out before the reader is asked", async () => {
  const reasons = Object.keys(mergeRefusalChains) as SegmentMergeRefusal[];
  expect(reasons.length).toBeGreaterThan(3);

  for (const reason of reasons) {
    const bus = studioToolBus();
    const { confirm, ctx } = asking();
    ctx.ui.getState().setActiveItinerary({
      ...makeItinerary(),
      segments: mergeRefusalChains[reason](),
    });
    if (reason === "locked") {
      ctx.ui
        .getState()
        .collabSetLock({ id: "itin-1", kind: "itineraries" }, "segment", "seg-b", "peer-1");
    }

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.merge", {
      itineraryId: "itin-1",
      segmentId: "seg-a",
    });

    // The row already shows the merge as refused. A prompt for it would ask the reader to
    // approve what is then turned down.
    expect(confirm, reason).not.toHaveBeenCalled();
    expect(result.ok, reason).toBe(false);
    expect(restSpies.mergeSegment, reason).not.toHaveBeenCalled();
  }
});

test.each([
  [
    "the tail, which has nothing after it",
    "invalid-input",
    (_ctx: StudioToolContext) => ({ itineraryId: "itin-1", segmentId: "seg-b" }),
  ],
  [
    "an itinerary that is not the one open",
    "not-found",
    (_ctx: StudioToolContext) => ({ itineraryId: "itin-other", segmentId: "seg-a" }),
  ],
  [
    "a pair of a draft that shows",
    "draft-open",
    (ctx: StudioToolContext) => {
      openImportDraft(ctx);
      ctx.ui.getState().setOpenContent("import");

      return { itineraryId: "itin-1", segmentId: "seg-a" };
    },
  ],
] as const)(
  "studio.itinerary.segment.merge refuses %s before the reader is asked",
  async (_name, code, arrange) => {
    const bus = studioToolBus();
    const { confirm, ctx } = asking();

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.merge", arrange(ctx));

    expect(confirm).not.toHaveBeenCalled();
    expect(result).toMatchObject({ code, ok: false });
    expect(restSpies.mergeSegment).not.toHaveBeenCalled();
  },
);

test("studio.itinerary.segment.merge refuses with no persistence seam before the reader is asked", async () => {
  const bus = studioToolBus();
  const asked = asking();
  const ctx: StudioToolContext = { ...asked.ctx, api: undefined };

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.merge", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  // The pair is one the chain model allows: the missing seam alone refuses it.
  expect(asked.confirm).not.toHaveBeenCalled();
  expect(result).toMatchObject({ code: "no-api", ok: false });
  expect(restSpies.mergeSegment).not.toHaveBeenCalled();
});

test("a merge the reader is asked about and approves is performed, with the prompt naming the pair", async () => {
  restSpies.mergeSegment.mockResolvedValue(reshaped());
  const bus = studioToolBus();
  const { confirm, ctx } = asking();

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.merge", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  // The control of the cases above: a precondition that refused everything would ask nothing.
  expect(confirm).toHaveBeenCalledOnce();
  expect(result.ok).toBe(true);
  expect(restSpies.mergeSegment).toHaveBeenCalledOnce();
});

test("a merge approved after a collaborator took the successor is refused, and nothing is written", async () => {
  const bus = studioToolBus();
  const { confirm, ctx } = asking(async () => {
    // A peer begins editing the successor while the prompt is on screen.
    ctx.ui
      .getState()
      .collabSetLock({ id: "itin-1", kind: "itineraries" }, "segment", "seg-b", "peer-1");

    return true;
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.merge", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  // What the precondition read was true when it read it. The handler reads it again.
  expect(confirm).toHaveBeenCalledOnce();
  expect(result).toMatchObject({ code: "collab-locked", ok: false });
  expect(restSpies.mergeSegment).not.toHaveBeenCalled();
});

/**
 * drawnFreehand builds a freehand segment stored as a bare LineString of `vertices` drawn vertices
 * from `startLng`, zigzagging so that no vertex sits on the line through its neighbours.
 */
const drawnFreehand = (id: string, vertices: number, startLng: number): ItinerarySegment => ({
  ...makeSegment(id),
  geojson: {
    coordinates: Array.from({ length: vertices }, (_, index) => [
      startLng + index / 10_000,
      45 + (index % 2) / 1_000,
    ]),
    type: "LineString",
  },
  mode: "linestring",
});

test("a freehand merge the API refuses past the position ceiling answers with the API's own sentence", async () => {
  // The joined line holds more drawn vertices than a segment stores. The API counts them after a
  // cleaning pass the studio holds no copy of, so the model leaves the merge offered and the
  // refusal comes back from the request, worded by the API in the viewer's language.
  const half = MAX_SEGMENT_POSITIONS / 2 + 1;
  const segments = [drawnFreehand("seg-a", half, 6), drawnFreehand("seg-b", half, 7)];
  const sentence = "Merging these segments would exceed 10,000 positions";
  restSpies.mergeSegment.mockRejectedValue(
    errorForStatus("postItinerarySegmentMerge: 400", 400, [
      { extensions: { code: "VALIDATION_FAILED" }, message: sentence },
    ]),
  );

  const bus = studioToolBus();
  const { confirm, ctx } = asking();
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), segments });

  expect(buildSegmentChainMerges(segments).byFolded.get("seg-a")?.disabledReason).toBeNull();

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.merge", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  // Asked and sent, since nothing the studio holds refuses it, then refused as invalid input
  // whose detail is the sentence a surface quotes.
  expect(confirm).toHaveBeenCalledOnce();
  expect(restSpies.mergeSegment).toHaveBeenCalledOnce();
  expect(result).toEqual({
    code: "invalid-input",
    detail: sentence,
    error: "postItinerarySegmentMerge: 400",
    ok: false,
  });

  // Nothing landed: the editor keeps both halves and the tiles are left alone.
  expect(ctx.ui.getState().activeItinerary?.segments.map((segment) => segment.id)).toEqual([
    "seg-a",
    "seg-b",
  ]);
  expect(ctx.map?.refreshItineraryTilesWhenSettled).not.toHaveBeenCalled();
});

/**
 * longRoutedLine is a routed line of more positions than a segment write takes, as a long route is
 * stored: at the length the router answered it with.
 */
const longRoutedLine = Array.from({ length: MAX_SEGMENT_POSITIONS + 2_000 }, (_, index) => [
  6 + index / 100_000,
  45 + (index % 2) / 100_000,
]);

test.each<[string, ItinerarySegment["geojson"]]>([
  [
    "beside its vias",
    {
      geometries: [
        { coordinates: longRoutedLine, type: "LineString" },
        {
          coordinates: longRoutedLine.filter(
            (_, index) => index === 0 || index === longRoutedLine.length - 1,
          ),
          type: "MultiPoint",
        },
      ],
      type: "GeometryCollection",
    },
  ],
  ["bare", { coordinates: longRoutedLine, type: "LineString" }],
])(
  "studio.itinerary.segment.setMode converts a routed segment read with a line past the position ceiling %s, leaving the fit to the API",
  async (_shape, geojson) => {
    // The API simplifies such a line further until it fits, keeping its ends, so the studio holds
    // no copy of the ceiling for a convert: it asks, sends the mode alone and mirrors the answer.
    restSpies.convertSegment.mockResolvedValueOnce(reshaped());

    const bus = studioToolBus();
    const { confirm, ctx } = asking();
    ctx.ui.getState().setActiveItinerary({
      ...makeItinerary(),
      segments: [{ ...makeSegment("seg-a"), geojson, mode: "directions" }, makeSegment("seg-b")],
    });

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.setMode", {
      itineraryId: "itin-1",
      mode: "linestring",
      segmentId: "seg-a",
    });

    expect(confirm).toHaveBeenCalledOnce();
    expect(result.ok).toBe(true);
    expect(restSpies.convertSegment).toHaveBeenCalledOnce();
    expect(restSpies.convertSegment).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", "seg-a", {
      mode: "linestring",
    });
    expect(ctx.ui.getState().activeItinerary?.name).toBe("Reshaped itinerary");
  },
);

test("studio.itinerary.segment.split refuses a cut inside the end floor before the reader is asked", async () => {
  const bus = studioToolBus();
  const { confirm, ctx } = asking();

  // A thousandth of a segment under a kilometer long: a piece shorter than the API takes.
  const result = await bus.dispatch(ctx, "studio.itinerary.segment.split", {
    fraction: 0.001,
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(confirm).not.toHaveBeenCalled();
  expect(result).toMatchObject({ code: "split-on-end", ok: false });
  expect(restSpies.splitSegment).not.toHaveBeenCalled();
});

test.each([
  [
    "a segment a collaborator holds",
    "collab-locked",
    (ctx: StudioToolContext) => {
      ctx.ui
        .getState()
        .collabSetLock({ id: "itin-1", kind: "itineraries" }, "segment", "seg-a", "peer-1");
    },
  ],
  [
    "a segment of a draft that shows",
    "draft-open",
    (ctx: StudioToolContext) => {
      openImportDraft(ctx);
      ctx.ui.getState().setOpenContent("import");
    },
  ],
] as const)(
  "studio.itinerary.segment.split refuses %s before the reader is asked",
  async (_name, code, arrange) => {
    const bus = studioToolBus();
    const { confirm, ctx } = asking();
    arrange(ctx);

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.split", {
      fraction: 0.5,
      itineraryId: "itin-1",
      segmentId: "seg-a",
    });

    expect(confirm).not.toHaveBeenCalled();
    expect(result).toMatchObject({ code, ok: false });
    expect(restSpies.splitSegment).not.toHaveBeenCalled();
  },
);

test("studio.itinerary.segment.split refuses with no persistence seam before the reader is asked", async () => {
  const bus = studioToolBus();
  const asked = asking();
  const ctx: StudioToolContext = { ...asked.ctx, api: undefined };

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.split", {
    fraction: 0.5,
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  // The cut is one the chain takes: the missing seam alone refuses it.
  expect(asked.confirm).not.toHaveBeenCalled();
  expect(result).toMatchObject({ code: "no-api", ok: false });
  expect(restSpies.splitSegment).not.toHaveBeenCalled();
});

test("a split the reader is asked about and approves is performed", async () => {
  restSpies.splitSegment.mockResolvedValue(reshaped());
  const bus = studioToolBus();
  const { confirm, ctx } = asking();

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.split", {
    fraction: 0.5,
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(confirm).toHaveBeenCalledOnce();
  expect(result.ok).toBe(true);
  expect(restSpies.splitSegment).toHaveBeenCalledOnce();
});

test("studio.itinerary.segment.splitPickSet with no pick armed answers no-session", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.bus = bus;

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.splitPickSet", {
    lngLat: [6.005, 45],
  });

  expect(result).toMatchObject({ code: "no-session", ok: false });
});

test("a merge with no persistence seam still answers what it reads ahead of the seam", async () => {
  const bus = studioToolBus();

  // A draft that shows, in a context with no seam: `draft-open`.
  const drafting = asking();
  const draftCtx: StudioToolContext = { ...drafting.ctx, api: undefined };
  openImportDraft(draftCtx);
  draftCtx.ui.getState().setOpenContent("import");
  expect(
    await bus.dispatch(draftCtx, "studio.itinerary.segment.merge", {
      itineraryId: "itin-1",
      segmentId: "seg-a",
    }),
  ).toMatchObject({ code: "draft-open", ok: false });
  expect(drafting.confirm).not.toHaveBeenCalled();

  // An itinerary that is not the one open, in a context with no seam.
  const elsewhere = asking();
  const elsewhereCtx: StudioToolContext = { ...elsewhere.ctx, api: undefined };
  const notOpen = await bus.dispatch(elsewhereCtx, "studio.itinerary.segment.merge", {
    itineraryId: "itin-other",
    segmentId: "seg-a",
  });
  expect(notOpen.ok).toBe(false);
  expect(notOpen).not.toMatchObject({ code: "no-api" });
  expect(elsewhere.confirm).not.toHaveBeenCalled();
});

test("a split with no persistence seam still answers what it reads ahead of the seam", async () => {
  const bus = studioToolBus();

  // A collaborator's lock, in a context with no seam: `collab-locked`.
  const locked = asking();
  const lockedCtx: StudioToolContext = { ...locked.ctx, api: undefined };
  lockedCtx.ui
    .getState()
    .collabSetLock({ id: "itin-1", kind: "itineraries" }, "segment", "seg-a", "peer-1");
  expect(
    await bus.dispatch(lockedCtx, "studio.itinerary.segment.split", {
      fraction: 0.5,
      itineraryId: "itin-1",
      segmentId: "seg-a",
    }),
  ).toMatchObject({ code: "collab-locked", ok: false });
  expect(locked.confirm).not.toHaveBeenCalled();

  // A draft that shows, in a context with no seam: `draft-open`.
  const drafting = asking();
  const draftCtx: StudioToolContext = { ...drafting.ctx, api: undefined };
  openImportDraft(draftCtx);
  draftCtx.ui.getState().setOpenContent("import");
  expect(
    await bus.dispatch(draftCtx, "studio.itinerary.segment.split", {
      fraction: 0.5,
      itineraryId: "itin-1",
      segmentId: "seg-a",
    }),
  ).toMatchObject({ code: "draft-open", ok: false });
  expect(drafting.confirm).not.toHaveBeenCalled();
});
