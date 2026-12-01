import { beforeEach, expect, test, vi } from "vite-plus/test";

import type { ItineraryWithDetails } from "@mountaya/client";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import {
  makeApiCtx,
  makeItinerary,
  makeSegment,
  openImportDraft,
} from "../../../test/itineraryTestHelpers.js";
import { studioToolContracts } from "../../bus/contracts/studioTools.js";
import type { StudioCache } from "../../data/rules/cache.js";
import { fakeStudioCache, studioToolBus } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

// The group verbs bind the REST adapter at module load, so stub just those fns.
const restSpies = vi.hoisted(() => ({
  createSegmentGroup: vi.fn(),
  deleteSegmentGroup: vi.fn(),
  updateSegmentGroup: vi.fn(),
}));

vi.mock("../../itinerary/handlers/restItineraries.js", async () => {
  const actual = await vi.importActual<
    typeof import("../../itinerary/handlers/restItineraries.js")
  >("../../itinerary/handlers/restItineraries.js");

  return {
    ...actual,
    createSegmentGroup: restSpies.createSegmentGroup,
    deleteSegmentGroup: restSpies.deleteSegmentGroup,
    updateSegmentGroup: restSpies.updateSegmentGroup,
  };
});

/**
 * grouped is the itinerary every stubbed group endpoint answers with: the whole refreshed payload
 * those endpoints really return, distinguishable from the seeded one so a test can prove the answer
 * was mirrored rather than the pre-write value surviving.
 */
const grouped = (): ItineraryWithDetails => ({
  ...makeItinerary(),
  groups: [
    {
      color: "#e8590c",
      created_at: new Date("2024-01-01T00:00:00Z"),
      created_by: { id: "user-1" },
      id: "grp-1",
      itinerary_id: "itin-1",
      name: "Day 1",
      revision: 1,
      speed: null,
    },
  ],
  segments: [
    { ...makeSegment("seg-a"), group_id: "grp-1" },
    { ...makeSegment("seg-b"), group_id: "grp-1" },
  ],
});

/** editorCtx builds a ctx wired for the group verbs with the test chain open. */
const editorCtx = (cache: StudioCache): StudioToolContext => {
  const ctx = makeApiCtx(["editor"], cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  return ctx;
};

/** A chain of three so a non-contiguous selection is expressible in a test. */
const threeSegmentItinerary = (): ItineraryWithDetails => ({
  ...makeItinerary(),
  segments: [makeSegment("seg-a"), makeSegment("seg-b"), makeSegment("seg-c")],
});

beforeEach(() => {
  restSpies.createSegmentGroup.mockReset();
  restSpies.deleteSegmentGroup.mockReset();
  restSpies.updateSegmentGroup.mockReset();
});

test("studio.itinerary.group.create groups a run and mirrors the refreshed itinerary", async () => {
  restSpies.createSegmentGroup.mockResolvedValue(grouped());

  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = editorCtx(cache);

  const result = await bus.dispatch(ctx, "studio.itinerary.group.create", {
    color: "#e8590c",
    itineraryId: "itin-1",
    name: "Day 1",
    segmentIds: ["seg-a", "seg-b"],
  });

  expect(result.ok).toBe(true);
  // No speed was asked for, so the create leaves the field out: a create never carries null,
  // and without an override each member keeps its own speed.
  expect(restSpies.createSegmentGroup).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", {
    color: "#e8590c",
    name: "Day 1",
    segment_ids: ["seg-a", "seg-b"],
  });
  // The endpoint answers with the whole itinerary because every member's group_id
  // is rewritten, so the answer lands in the open editor and the detail cache.
  expect(ctx.ui.getState().activeItinerary?.groups[0]?.name).toBe("Day 1");
  expect(cache.written).toEqual([
    {
      key: { id: "itin-1", kind: "itinerary" },
      value: expect.objectContaining({ groups: expect.any(Array) }),
    },
  ]);
});

test("studio.itinerary.group.create refuses a run with a hole in it", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(threeSegmentItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.group.create", {
    color: "#e8590c",
    itineraryId: "itin-1",
    name: "Day 1",
    segmentIds: ["seg-a", "seg-c"],
  });

  expect(result).toEqual({
    code: "invalid-input",
    error: expect.stringContaining("unbroken run"),
    ok: false,
  });
  expect(restSpies.createSegmentGroup).not.toHaveBeenCalled();
});

test("studio.itinerary.group.create refuses a single segment at the boundary", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  // A one-segment group is indistinguishable from setting that segment's own name
  // and colour, so the floor is enforced before the chain is even consulted.
  const result = await bus.dispatch(ctx, "studio.itinerary.group.create", {
    color: "#e8590c",
    itineraryId: "itin-1",
    name: "Day 1",
    segmentIds: ["seg-a"],
  });

  expect(result).toMatchObject({ code: "invalid-input", ok: false });
  expect(restSpies.createSegmentGroup).not.toHaveBeenCalled();
});

test("studio.itinerary.group.create refuses an itinerary that is not open in the editor", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.itinerary.group.create", {
    color: "#e8590c",
    itineraryId: "other",
    name: "Day 1",
    segmentIds: ["seg-a", "seg-b"],
  });

  expect(result).toMatchObject({ code: "not-found", ok: false });
});

test("studio.itinerary.group.create is allowed while a peer edits a member's geometry", async () => {
  restSpies.createSegmentGroup.mockResolvedValue(grouped());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  // A group contends on its OWN entity, never on its members: grouping is a display
  // change, so it must not be blocked by someone reshaping one of the segments.
  ctx.ui
    .getState()
    .collabSetLock({ id: "itin-1", kind: "itineraries" }, "segment", "seg-a", "peer-1");

  const result = await bus.dispatch(ctx, "studio.itinerary.group.create", {
    color: "#e8590c",
    itineraryId: "itin-1",
    name: "Day 1",
    segmentIds: ["seg-a", "seg-b"],
  });

  expect(result.ok).toBe(true);
  expect(restSpies.createSegmentGroup).toHaveBeenCalled();
});

test("studio.itinerary.group.update sends only the display fields it was given", async () => {
  restSpies.updateSegmentGroup.mockResolvedValue(grouped());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  await bus.dispatch(ctx, "studio.itinerary.group.update", {
    groupId: "grp-1",
    itineraryId: "itin-1",
    name: "Stage 2",
  });

  // A speed left out of the input is untouched; only an explicit null clears it.
  expect(restSpies.updateSegmentGroup).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", "grp-1", {
    color: undefined,
    name: "Stage 2",
  });
});

test("studio.itinerary.group.update clears the speed override on an explicit null", async () => {
  restSpies.updateSegmentGroup.mockResolvedValue(grouped());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  await bus.dispatch(ctx, "studio.itinerary.group.update", {
    groupId: "grp-1",
    itineraryId: "itin-1",
    speed: null,
  });

  expect(restSpies.updateSegmentGroup).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", "grp-1", {
    color: undefined,
    name: undefined,
    speed: null,
  });
});

test("studio.itinerary.group.update is refused while a peer holds the group's lock", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.ui
    .getState()
    .collabSetLock({ id: "itin-1", kind: "itineraries" }, "segment-group", "grp-1", "peer-1");

  const result = await bus.dispatch(ctx, "studio.itinerary.group.update", {
    groupId: "grp-1",
    itineraryId: "itin-1",
    name: "Stage 2",
  });

  expect(result).toMatchObject({ code: "collab-locked", ok: false });
  expect(restSpies.updateSegmentGroup).not.toHaveBeenCalled();
});

test("studio.itinerary.group.setRange replaces the membership in full", async () => {
  restSpies.updateSegmentGroup.mockResolvedValue(grouped());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(threeSegmentItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.group.setRange", {
    groupId: "grp-1",
    itineraryId: "itin-1",
    segmentIds: ["seg-b", "seg-c"],
  });

  expect(result.ok).toBe(true);
  expect(restSpies.updateSegmentGroup).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", "grp-1", {
    segment_ids: ["seg-b", "seg-c"],
  });
});

test("studio.itinerary.group.setRange refuses a range with a hole in it", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(threeSegmentItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.group.setRange", {
    groupId: "grp-1",
    itineraryId: "itin-1",
    segmentIds: ["seg-a", "seg-c"],
  });

  expect(result).toMatchObject({ code: "invalid-input", ok: false });
  expect(restSpies.updateSegmentGroup).not.toHaveBeenCalled();
});

test("studio.itinerary.group.delete dissolves the group and keeps every segment", async () => {
  restSpies.deleteSegmentGroup.mockResolvedValue(makeItinerary());

  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.itinerary.group.delete", {
    groupId: "grp-1",
    itineraryId: "itin-1",
  });

  expect(result.ok).toBe(true);
  expect(restSpies.deleteSegmentGroup).toHaveBeenCalledWith(fakeStudioClient(), "itin-1", "grp-1");
  // Dissolving destroys no route data, so the members come straight back.
  expect(ctx.ui.getState().activeItinerary?.segments).toHaveLength(2);
});

test("studio.itinerary.group.delete raises no confirm prompt", async () => {
  restSpies.deleteSegmentGroup.mockResolvedValue(makeItinerary());

  const bus = studioToolBus();
  const confirm = vi.fn(async () => true);
  const ctx: StudioToolContext = { ...editorCtx(fakeStudioCache()), confirm };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  await bus.dispatch(ctx, "studio.itinerary.group.delete", {
    groupId: "grp-1",
    itineraryId: "itin-1",
  });

  // Nothing about the route is destroyed, and the form's Ungroup button is already the deliberate
  // step: a prompt on top would ask the same question twice.
  expect(confirm).not.toHaveBeenCalled();
});

test("the group form opens on a group and closes back to nothing", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());

  await bus.dispatch(ctx, "studio.itinerary.group.modal.open", {
    groupId: null,
    itineraryId: "itin-1",
    seedSegmentIds: ["seg-a", "seg-b"],
  });

  expect(ctx.ui.getState().segmentGroupEdit).toEqual({
    groupId: null,
    itineraryId: "itin-1",
    seedSegmentIds: ["seg-a", "seg-b"],
  });

  await bus.dispatch(ctx, "studio.itinerary.group.modal.close", {});

  expect(ctx.ui.getState().segmentGroupEdit).toBeNull();
});

test("every group verb refuses while an import or suggestion draft is open", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  openImportDraft(ctx);

  // A group is a server-side entity and a draft has none, so every group verb answers with the
  // same typed refusal instead of writing through to the itinerary behind the proposal. The
  // guard runs ahead of the not-open check, so the answer names the draft rather than an
  // itinerary that is simply not on screen.
  const results = [
    await bus.dispatch(ctx, "studio.itinerary.group.create", {
      color: "#e8590c",
      itineraryId: "itin-1",
      name: "Day 1",
      segmentIds: ["seg-a", "seg-b"],
    }),
    await bus.dispatch(ctx, "studio.itinerary.group.update", {
      groupId: "grp-1",
      itineraryId: "itin-1",
      name: "Day 2",
    }),
    await bus.dispatch(ctx, "studio.itinerary.group.setRange", {
      groupId: "grp-1",
      itineraryId: "itin-1",
      segmentIds: ["seg-a", "seg-b"],
    }),
    await bus.dispatch(ctx, "studio.itinerary.group.delete", {
      groupId: "grp-1",
      itineraryId: "itin-1",
    }),
  ];

  for (const result of results) {
    expect(result).toMatchObject({ code: "draft-open", ok: false });
  }

  expect(restSpies.createSegmentGroup).not.toHaveBeenCalled();
  expect(restSpies.updateSegmentGroup).not.toHaveBeenCalled();
  expect(restSpies.deleteSegmentGroup).not.toHaveBeenCalled();
});

test("the group form refuses to open while a draft is open", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  openImportDraft(ctx);

  const result = await bus.dispatch(ctx, "studio.itinerary.group.modal.open", {
    groupId: null,
    itineraryId: "itin-1",
    seedSegmentIds: ["seg-a", "seg-b"],
  });

  expect(result).toMatchObject({ code: "draft-open", ok: false });
  expect(ctx.ui.getState().segmentGroupEdit).toBeNull();
});

test("a group verb's echo older than the view is not installed over it", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = editorCtx(cache);
  // A recolor's read-back landed while the group write was out: seg-b is at its third revision.
  const view = {
    ...makeItinerary(),
    segments: [makeSegment("seg-a"), { ...makeSegment("seg-b"), color: "#0ca678", revision: 3 }],
  };
  ctx.ui.getState().setActiveItinerary(view);
  restSpies.createSegmentGroup.mockResolvedValue(grouped());

  const result = await bus.dispatch(ctx, "studio.itinerary.group.create", {
    color: "#e8590c",
    itineraryId: "itin-1",
    name: "Day 1",
    segmentIds: ["seg-a", "seg-b"],
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeItinerary).toBe(view);
  expect(cache.get({ id: "itin-1", kind: "itinerary" })).toBeUndefined();
  expect(cache.invalidated).toContainEqual({ id: "itin-1", kind: "itinerary" });
});

test("a segment id named twice is refused at the schema, before a handler reads the chain", async () => {
  const repeated = ["seg-a", "seg-b", "seg-a"];
  const { input: create } = studioToolContracts["studio.itinerary.group.create"];
  const { input: setRange } = studioToolContracts["studio.itinerary.group.setRange"];
  const { input: duplicate } = studioToolContracts["studio.itinerary.duplicate"];

  // The contract declares each of the lists `uniqueItems`, and the API refuses a repeat.
  expect(
    create.safeParse({
      color: "#e8590c",
      itineraryId: "itin-1",
      name: "Day 1",
      segmentIds: repeated,
    }).success,
  ).toBe(false);
  expect(
    setRange.safeParse({ groupId: "grp-1", itineraryId: "itin-1", segmentIds: repeated }).success,
  ).toBe(false);
  expect(
    duplicate.safeParse({ itineraryId: "itin-1", name: "A copy", segmentIds: repeated }).success,
  ).toBe(false);

  // And a list that names each id once passes as before.
  expect(
    duplicate.safeParse({ itineraryId: "itin-1", name: "A copy", segmentIds: ["seg-a", "seg-b"] })
      .success,
  ).toBe(true);

  // Through the bus the refusal is the input's, and names the member that repeats.
  const bus = studioToolBus();
  const ctx = editorCtx(fakeStudioCache());
  const result = await bus.dispatch(ctx, "studio.itinerary.group.create", {
    color: "#e8590c",
    itineraryId: "itin-1",
    name: "Day 1",
    segmentIds: repeated,
  });

  expect(result).toMatchObject({ code: "invalid-input", ok: false });
  expect(result.ok ? "" : result.error).toContain("segmentIds");
  expect(result.ok ? "" : result.error).not.toContain("unbroken run");
  expect(restSpies.createSegmentGroup).not.toHaveBeenCalled();
});
