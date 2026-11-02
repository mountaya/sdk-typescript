import { beforeEach, expect, test, vi } from "vitest";

import { createMapClientSpy } from "@mountaya/elements/testing";

import {
  cacheWithCatalog,
  collabSeamSpy,
  dataStub,
  directionsCatalog,
  linestringCatalog,
  makeApiCtx,
  makeItinerary,
} from "../../../test/editorTestHelpers.js";
import { selectAgentHandoffArmed } from "../../chrome/stores/uiStore.js";
import { RevisionConflictError } from "../../data/rules/restErrors.js";
import { teardownActiveEditSession } from "../../edit/handlers/editLock.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import { clampSeedPoint } from "../rules/engine.js";

// The segment edit tools bind the REST adapter at module load, so stub just
// those fns while keeping the error classes the write-through helper
// branches on. vi.hoisted lifts the spy holders above the hoisted mock factory.
const apiSpies = vi.hoisted(() => ({
  // Null is the answer of a seam that hands back no entity for what it created.
  createSegment: vi.fn(
    async (): Promise<{ id: string; name: string } | null> => ({
      id: "seg-new",
      name: "New segment",
    }),
  ),
  updateSegment: vi.fn(async () => ({ id: "seg-a", name: "seg-a" })),
}));

vi.mock("../../itinerary/handlers/restItineraries.js", async () => {
  const actual = await vi.importActual<
    typeof import("../../itinerary/handlers/restItineraries.js")
  >("../../itinerary/handlers/restItineraries.js");

  return {
    ...actual,
    createSegment: apiSpies.createSegment,
    updateSegment: apiSpies.updateSegment,
  };
});

beforeEach(() => {
  apiSpies.createSegment.mockClear();
  apiSpies.updateSegment.mockClear();
});

test("studio.itinerary.segment.create sends a vias MultiPoint for directions and refetches", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.create", {
    itineraryId: "itin-1",
    mode: "directions",
    name: "Day 1",
    vias: [
      [6, 45],
      [6.1, 45.1],
    ],
  });

  expect(result.ok).toBe(true);
  // Every created segment carries a color: omitted, the wire falls back to the
  // activity default and a route built segment by segment reads as one grey
  // line. The hue is a palette draw, so its shape is what is pinned.
  expect(apiSpies.createSegment).toHaveBeenCalledWith(dataStub, "itin-1", {
    color: expect.stringMatching(/^#[0-9a-f]{6}$/i),
    geojson: {
      geometries: [
        {
          coordinates: [
            [6, 45],
            [6.1, 45.1],
          ],
          type: "MultiPoint",
        },
      ],
      type: "GeometryCollection",
    },
    mode: "directions",
    name: "Day 1",
  });
  expect(cache.invalidated).toEqual([{ id: "itin-1", kind: "itinerary" }]);
});

test("studio.itinerary.segment.create sends a LineString for linestring mode", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  await bus.dispatch(ctx, "studio.itinerary.segment.create", {
    itineraryId: "itin-1",
    line: [
      [6, 45],
      [6.2, 45.2],
    ],
    mode: "linestring",
    name: "Freehand",
  });

  // Every created segment carries a color: omitted, the wire falls back to the
  // activity default and a route built segment by segment reads as one grey
  // line. The hue is a palette draw, so its shape is what is pinned.
  expect(apiSpies.createSegment).toHaveBeenCalledWith(dataStub, "itin-1", {
    color: expect.stringMatching(/^#[0-9a-f]{6}$/i),
    geojson: {
      geometries: [
        {
          coordinates: [
            [6, 45],
            [6.2, 45.2],
          ],
          type: "LineString",
        },
      ],
      type: "GeometryCollection",
    },
    mode: "linestring",
    name: "Freehand",
  });
});

test("studio.itinerary.segment.create refuses a freehand linestring on the agent origin but keeps the human path", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  // The agent has no drawing surface, so a linestring create tagged with the agent origin is
  // refused before any write: routed vias are the only segment an agent creates.
  const agentResult = await bus.dispatch(
    { ...ctx, origin: "agent" as const },
    "studio.itinerary.segment.create",
    {
      itineraryId: "itin-1",
      line: [
        [6, 45],
        [6.2, 45.2],
      ],
      mode: "linestring",
      name: "Freehand",
    },
  );

  expect(agentResult.ok).toBe(false);
  expect(agentResult.ok ? null : agentResult.code).toBe("invalid-input");
  expect(apiSpies.createSegment).not.toHaveBeenCalled();

  // The SAME freehand create from a human context (origin unset: a draw-engine commit) is
  // untouched, and the linestring persists.
  const humanResult = await bus.dispatch(ctx, "studio.itinerary.segment.create", {
    itineraryId: "itin-1",
    line: [
      [6, 45],
      [6.2, 45.2],
    ],
    mode: "linestring",
    name: "Freehand",
  });

  expect(humanResult.ok).toBe(true);
  expect(apiSpies.createSegment).toHaveBeenCalledTimes(1);
});

test("studio.itinerary.segment.create rejects a directions request with one via at the boundary", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.create", {
    itineraryId: "itin-1",
    mode: "directions",
    name: "Day 1",
    vias: [[6, 45]],
  });

  expect(result.ok).toBe(false);
  // A single via cannot form a route, so the shared viasSchema rejects it at the bus boundary (a
  // Zod rejection the bus classifies as invalid-input) before any request fires.
  expect(result.ok ? null : result.code).toBe("invalid-input");
  expect(apiSpies.createSegment).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.create rejects a directions request past the 45-via cap at the boundary", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  // 46 vias is one past the router's 45-via ceiling, so the shared viasSchema
  // rejects the overrun as invalid-input before the create request is built.
  const vias = Array.from({ length: 46 }, (_, index) => [6 + index * 0.01, 45] as [number, number]);
  const result = await bus.dispatch(ctx, "studio.itinerary.segment.create", {
    itineraryId: "itin-1",
    mode: "directions",
    name: "Day 1",
    vias,
  });

  expect(result.ok).toBe(false);
  expect(result.ok ? null : result.code).toBe("invalid-input");
  expect(apiSpies.createSegment).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.editPropose rejects an agent proposal past the 45-via cap at the boundary", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  // The agent-facing reshape shares the same viasSchema, so a 46-via proposal is rejected as
  // invalid-input at the bus boundary, before the handler resolves the segment, and an overrun
  // never opens a live session.
  const vias = Array.from({ length: 46 }, (_, index) => [6 + index * 0.01, 45] as [number, number]);
  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
    segmentId: "seg-a",
    vias,
  });

  expect(result.ok).toBe(false);
  expect(result.ok ? null : result.code).toBe("invalid-input");
});

test("studio.itinerary.segment.updateGeometry refetches the whole itinerary for the neighbour cascade", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.updateGeometry", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.3, 45.3],
    ],
  });

  expect(result.ok).toBe(true);
  expect(apiSpies.updateSegment).toHaveBeenCalledWith(dataStub, "itin-1", "seg-a", {
    geojson: {
      geometries: [{ coordinates: expect.anything(), type: "MultiPoint" }],
      type: "GeometryCollection",
    },
  });
  // The whole itinerary is invalidated so the refetch reconciles the edited
  // segment and the neighbours the server re-routed.
  expect(cache.invalidated).toEqual([{ id: "itin-1", kind: "itinerary" }]);
});

test("studio.itinerary.segment.updateGeometry surfaces a revision conflict and refetches", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  apiSpies.updateSegment.mockRejectedValueOnce(
    new RevisionConflictError("revision conflict (409)"),
  );

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.updateGeometry", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.3, 45.3],
    ],
  });

  expect(result.ok).toBe(false);
  // A conflict still evicts the stale copy so the provider refetches the truth.
  expect(cache.invalidated).toEqual([{ id: "itin-1", kind: "itinerary" }]);
});

test("studio.itinerary.segment.recolor patches the store optimistically and persists the color", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.recolor", {
    color: "#e8590c",
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(true);
  expect(apiSpies.updateSegment).toHaveBeenCalledWith(dataStub, "itin-1", "seg-a", {
    color: "#e8590c",
  });
  const recolored = ctx.ui.getState().activeItinerary?.segments.find((s) => s.id === "seg-a");
  expect(recolored?.color).toBe("#e8590c");
  // The segment is not being edited, so the live editing render is left untouched.
  expect(ctx.map?.setSegmentDraftStyle).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.recolor also recolors the live edit render when that segment is being edited", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  await bus.dispatch(ctx, "studio.itinerary.segment.recolor", {
    color: "#2f9e44",
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  // The tile copy is hidden during the edit, so the color rides
  // setSegmentDraftStyle onto the editable draft + routed preview.
  expect(ctx.map?.setSegmentDraftStyle).toHaveBeenCalledWith({ color: "#2f9e44" });
});

test("studio.itinerary.segment.recolor rolls the optimistic color back on a failed write", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  apiSpies.updateSegment.mockRejectedValueOnce(new Error("boom"));

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.recolor", {
    color: "#e8590c",
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(false);
  // The optimistic recolor was rolled back to the snapshot (color stays null).
  const segment = ctx.ui.getState().activeItinerary?.segments.find((s) => s.id === "seg-a");
  expect(segment?.color).toBeNull();
});

test("studio.itinerary.segment.setSpeed persists the speed in km/h and refetches", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.setSpeed", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
    speed: 5.5,
  });

  expect(result.ok).toBe(true);
  // The wire value is km/h; the API recomputes the duration from it.
  expect(apiSpies.updateSegment).toHaveBeenCalledWith(dataStub, "itin-1", "seg-a", { speed: 5.5 });
  // The whole itinerary refetches so the recomputed duration comes back together.
  expect(cache.invalidated).toEqual([{ id: "itin-1", kind: "itinerary" }]);
});

test("studio.itinerary.segment.setSpeed clears the speed with null (use the activity default)", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.setSpeed", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
    speed: null,
  });

  expect(result.ok).toBe(true);
  expect(apiSpies.updateSegment).toHaveBeenCalledWith(dataStub, "itin-1", "seg-a", { speed: null });
});

test("studio.itinerary.segment.setSpeed rejects a non-positive speed at the boundary", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.setSpeed", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
    speed: 0,
  });

  expect(result.ok).toBe(false);
  expect(apiSpies.updateSegment).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.editBegin opens the store edit session and does not touch the map (SegmentDraftEngine arms the map's editor off the session)", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    pinnedStart: [6, 45],
    seedVias: [
      [6, 45],
      [6.1, 45.1],
    ],
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(true);
  // The tool is a pure store write: SegmentDraftEngine arms the map's editor
  // from the session, so the tool never races a not-yet-mounted map.
  expect(ctx.map?.beginSegmentEdit).not.toHaveBeenCalled();

  // The session carries every field the map seam needs to arm the engine: the
  // segment id + mode, the draft color the editable render uses, the pinned
  // start the chain locks to, and the seed vias the engine seeds with.
  const session = ctx.ui.getState().segmentEditSession;
  expect(session).toMatchObject({
    draftColor: "#1971c2",
    mode: "directions",
    pinnedStart: [6, 45],
    seedVias: [
      [6, 45],
      [6.1, 45.1],
    ],
    segmentId: "seg-a",
  });
});

test("studio.itinerary.segment.editBegin is blocked by a collab lock a peer holds, surfacing the holder and leaving the session unarmed", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const viewer = fakeViewer();
  viewer.setUserId("me");
  const ctx = {
    ...makeApiCtx(["authenticated", "editor"], fakeStudioCache(), { viewer }),
    collab,
  };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  // A collaborator holds the soft-lock on this segment (mirrored into the open
  // itinerary's slice).
  ctx.ui
    .getState()
    .collabSetLock({ id: "itin-1", kind: "itineraries" }, "segment", "seg-a", "peer-1");

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    segmentId: "seg-a",
  });

  expect(result).toEqual({ code: "collab-locked", error: "collab-locked: peer-1", ok: false });
  // The fast local slice fail means the server acquire is never even attempted.
  expect(collab.acquireLock).not.toHaveBeenCalled();
  // The store session is untouched: the local edit never armed.
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("studio.itinerary.segment.editBegin acquires the collab lock through the seam and proceeds on grant", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy({ acquired: true });
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(true);
  expect(collab.acquireLock).toHaveBeenCalledWith({ id: "seg-a", kind: "segment" });
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
});

test("studio.itinerary.segment.editBegin fails without arming when the server refuses the lock", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy({ acquired: false, holderId: "peer-2" });
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    segmentId: "seg-a",
  });

  expect(result).toEqual({ code: "collab-locked", error: "collab-locked: peer-2", ok: false });
  // The lock was refused server-side, so the session never armed.
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("studio.itinerary.segment.editCommit releases the collab lock and clears the draft on a successful persist", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  // Arm the session directly so the commit reads the locked segment id off it.
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.1, 45.1],
    ],
  });

  expect(result.ok).toBe(true);
  expect(collab.clearDraft).toHaveBeenCalledWith({ id: "seg-a", kind: "segment" });
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "seg-a", kind: "segment" });
});

test("studio.itinerary.segment.editCancel releases the collab lock and clears the draft", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCancel", {});

  expect(result.ok).toBe(true);
  expect(collab.clearDraft).toHaveBeenCalledWith({ id: "seg-a", kind: "segment" });
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "seg-a", kind: "segment" });
});

test("studio.itinerary.segment.editBegin persists the activity slug and draft name on the session for a directions edit", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    name: "Glacier loop",
    seedVias: [
      [6, 45],
      [6.1, 45.1],
    ],
    segmentId: "seg-new",
  });

  const session = ctx.ui.getState().segmentEditSession;
  expect(session).toMatchObject({
    activitySlug: "hiking-and-trail",
    draftColor: "#1971c2",
    draftName: "Glacier loop",
    mode: "directions",
    segmentId: "seg-new",
  });
});

test("studio.itinerary.segment.editBegin omits the activity slug for a linestring edit (the engine ignores it)", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1971c2",
    mode: "linestring",
    seedVias: [
      [6, 45],
      [6.1, 45.1],
    ],
    segmentId: "seg-a",
  });

  expect(ctx.ui.getState().segmentEditSession?.activitySlug).toBeNull();
});

test.each([
  ["no activity", undefined],
  ["an empty activity", ""],
])(
  "studio.itinerary.segment.editBegin refuses a directions edit that names %s, and opens no session",
  async (_label, activitySlug) => {
    const bus = studioToolBus();
    const collab = collabSeamSpy();
    const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
    ctx.ui.getState().setActiveItinerary(makeItinerary());

    const result = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
      activitySlug,
      color: "#1971c2",
      mode: "directions",
      segmentId: "seg-a",
    });

    // The map's editor refuses a directions edit with no activity to route for, so the refusal is
    // given here, where it has a result to travel on, and names the input that is missing.
    expect(result).toMatchObject({ code: "invalid-input", ok: false });
    expect(result.ok ? "" : result.error).toContain("activitySlug");
    expect(ctx.ui.getState().segmentEditSession).toBeNull();
    // Nothing was taken that a refusal would have to give back.
    expect(collab.acquireLock).not.toHaveBeenCalled();
  },
);

test("studio.itinerary.segment.editBegin refuses a directions edit with no API client to route through, and opens no session", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = {
    ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()),
    api: undefined,
    collab,
  };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    segmentId: "seg-a",
  });

  expect(result).toMatchObject({ code: "no-api", ok: false });
  expect(result.ok ? "" : result.error).toContain("API client");
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(collab.acquireLock).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.editBegin opens a freehand edit with no activity and no API client, since it routes nothing", async () => {
  const bus = studioToolBus();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), api: undefined };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#1971c2",
    mode: "linestring",
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession?.mode).toBe("linestring");
});

test("studio.itinerary.segment.editBegin rejects with edit-in-progress when a waypoint session is already armed (mutual exclusion)", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  // Open a waypoint authoring session first; the segment editBegin below
  // must refuse to open while the engine is armed.
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    seedVias: [
      [6, 45],
      [6.1, 45.1],
    ],
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.error).toMatch(/edit-in-progress/);
  }
  // The segment session never opened; the waypoint session stays untouched.
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(ctx.ui.getState().waypointEditSession?.waypointId).toBe("wp-new");
});

test("studio.itinerary.segment.editPropose opens a live directions session seeded with the agent vias WITHOUT persisting", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], cacheWithCatalog(directionsCatalog));
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(
    { ...ctx, origin: "agent" as const },
    "studio.itinerary.segment.editPropose",
    {
      segmentId: "seg-a",
      vias: [
        [6, 45],
        [6.3, 45.3],
      ],
    },
  );

  expect(result.ok).toBe(true);

  // The session opened seeded with the agent's vias; the activity slug + default color resolve from
  // the active itinerary the same way a human edit does. seg-a is the FIRST segment, so it has no
  // predecessor to anchor to and its start is left unpinned (pinnedStart null): the agent may
  // reshape the start freely.
  const session = ctx.ui.getState().segmentEditSession;
  expect(session).toMatchObject({
    activitySlug: "hiking-and-trail",
    draftColor: "#868e96",
    mode: "directions",
    pinnedStart: null,
    seedVias: [
      [6, 45],
      [6.3, 45.3],
    ],
    segmentId: "seg-a",
  });

  // It is a hand-off, not a persist: no write fired, no commit ran, the engine
  // is left ARMED for the user to adjust and save.
  expect(apiSpies.updateSegment).not.toHaveBeenCalled();
  expect(apiSpies.createSegment).not.toHaveBeenCalled();
  expect(ctx.map?.endSegmentEdit).not.toHaveBeenCalled();

  // And the hand-off is NAMED, which is what keeps Save and the editing keymap live on this one
  // entity while the run carries on. Without it the draft just opened would be locked away with
  // everything else until the run yielded.
  expect(ctx.ui.getState().agentHandoff).toEqual({ id: "seg-a", kind: "segment" });
  expect(selectAgentHandoffArmed(ctx.ui.getState())).toBe(true);
});

test("studio.itinerary.segment.editPropose leaves no hand-off named when it refuses", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], cacheWithCatalog(directionsCatalog));
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  // Past the via cap, so the handler returns before arming anything.
  const result = await bus.dispatch(
    { ...ctx, origin: "agent" as const },
    "studio.itinerary.segment.editPropose",
    {
      segmentId: "seg-a",
      vias: Array.from({ length: 46 }, (_, index) => [6 + index / 100, 45] as [number, number]),
    },
  );

  expect(result.ok).toBe(false);
  // A refused propose must not leave a carve-out behind: there is no draft to save, so
  // Save has to stay inert with the rest of the workspace.
  expect(ctx.ui.getState().agentHandoff).toBeNull();
});

test("studio.itinerary.segment.editPropose names the hand-off on a human pick too", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], cacheWithCatalog(directionsCatalog));
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  // This verb is also the chain behind a user's own suggestion pick, which dispatches on the plain
  // studio context and then submits the pick label as the next message, so the run that would
  // freeze this draft is one the tap itself started. Withholding the slot here would open a draft
  // and take its Save away in the same gesture, which is why the raise is deliberately NOT gated on
  // the origin.
  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.3, 45.3],
    ],
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
  expect(ctx.ui.getState().agentHandoff).toEqual({ id: "seg-a", kind: "segment" });
  expect(selectAgentHandoffArmed(ctx.ui.getState())).toBe(true);

  // And it cannot outlive the draft into an unrelated later run: the carve-out is the
  // conjunction of the slot and the armed engine, so closing the session settles it false
  // whether or not the slot itself was lowered.
  teardownActiveEditSession(ctx);
  expect(selectAgentHandoffArmed(ctx.ui.getState())).toBe(false);
});

test("studio.itinerary.segment.editPropose pins a later segment's start to its saved head, not the proposed vias", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], cacheWithCatalog(directionsCatalog));
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  // seg-b is a later segment in the chain, so its start pins to the head of its SAVED geometry ([6,
  // 45]), the chain's continuity, NOT to the agent's proposed vias (which open at [7, 46]): the
  // agent must not move the locked start.
  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
    segmentId: "seg-b",
    vias: [
      [7, 46],
      [6.3, 45.3],
    ],
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession).toMatchObject({
    mode: "directions",
    pinnedStart: [6, 45],
    seedVias: [
      [7, 46],
      [6.3, 45.3],
    ],
    segmentId: "seg-b",
  });
});

test("studio.itinerary.segment.editPropose pins a later segment's start to the head of a stored 3D line, at the seed's precision", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], cacheWithCatalog(directionsCatalog));
  const itinerary = makeItinerary();
  const [first, second] = itinerary.segments;
  if (!first || !second) {
    throw new Error("the test itinerary holds two segments");
  }

  // A stored line carries its elevations as a third ordinate, and its float64 round trip leaves
  // more decimals than the editor takes.
  const stored = {
    ...second,
    geojson: {
      coordinates: [
        [6.170024872000001, 45.0000000004, 1204.5],
        [6.2, 45.1, 1310],
      ],
      type: "LineString" as const,
    },
  };
  ctx.ui.getState().setActiveItinerary({ ...itinerary, segments: [first, stored] });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
    segmentId: "seg-b",
    vias: [
      [6.17, 45],
      [6.3, 45.3],
    ],
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession?.pinnedStart).toEqual(
    clampSeedPoint([6.170024872000001, 45.0000000004, 1204.5]),
  );
  expect(ctx.ui.getState().segmentEditSession?.pinnedStart).toEqual([6.170024872, 45]);
});

test("studio.itinerary.segment.editPropose refuses a freehand segment of an activity that can be routed", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = {
    ...makeApiCtx(["authenticated", "editor"], cacheWithCatalog(directionsCatalog)),
    collab,
  };
  const itinerary = makeItinerary();
  ctx.ui.getState().setActiveItinerary({
    ...itinerary,
    segments: itinerary.segments.map((segment) =>
      segment.id === "seg-b" ? { ...segment, mode: "linestring" as const } : segment,
    ),
  });

  const result = await bus.dispatch(
    { ...ctx, origin: "agent" as const },
    "studio.itinerary.segment.editPropose",
    {
      segmentId: "seg-b",
      vias: [
        [6, 45],
        [6.1, 45.1],
      ],
    },
  );

  // The verb reshapes a routed segment. A drawn one stays the reader's to reshape, whatever its
  // activity could route.
  expect(result).toMatchObject({ code: "invalid-input", ok: false });
  expect(result.ok ? "" : result.error).toContain("linestring");
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(ctx.ui.getState().agentHandoff).toBeNull();
  expect(collab.acquireLock).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.editPropose re-proposal on the SAME segment re-seeds the open session with the new vias (not a no-op)", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], cacheWithCatalog(directionsCatalog));
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  await bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.3, 45.3],
    ],
  });
  expect(ctx.ui.getState().segmentEditSession?.seedVias).toEqual([
    [6, 45],
    [6.3, 45.3],
  ]);

  // Re-propose on the SAME segment with NEW vias: the store's begin no-op is
  // seed-aware, so the new proposal supersedes the open session's seed rather than
  // being dropped. The seedVias change is what re-arms the map's editor through
  // SegmentDraftEngine (the map-level value-compared rebuild is covered in the map
  // suite).
  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.5, 45.5],
      [6.7, 45.7],
    ],
  });

  expect(result.ok).toBe(true);
  const session = ctx.ui.getState().segmentEditSession;
  expect(session?.segmentId).toBe("seg-a");
  expect(session?.seedVias).toEqual([
    [6, 45],
    [6.5, 45.5],
    [6.7, 45.7],
  ]);
});

test("studio.itinerary.segment.editPropose takes the collab lock before arming, so a peer cannot open a competing draft", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy({ acquired: true });
  const ctx = {
    ...makeApiCtx(["authenticated", "editor"], cacheWithCatalog(directionsCatalog)),
    collab,
  };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.3, 45.3],
    ],
  });

  expect(result.ok).toBe(true);
  // The agent's hand-off is a real live edit of a shared entity, so it claims the same soft-lock
  // the human editBegin does: the lock is what blocks a peer, and without it two drafts race to a
  // revision conflict on save.
  expect(collab.acquireLock).toHaveBeenCalledWith({ id: "seg-a", kind: "segment" });
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
});

test("studio.itinerary.segment.editPropose refuses without arming when a peer already holds the segment", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy({ acquired: false, holderId: "peer-2" });
  const ctx = {
    ...makeApiCtx(["authenticated", "editor"], cacheWithCatalog(directionsCatalog)),
    collab,
  };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.3, 45.3],
    ],
  });

  expect(result).toEqual({ code: "collab-locked", error: "collab-locked: peer-2", ok: false });
  // Refused server-side, so nothing armed: the agent gets a failure it can redirect
  // on rather than a draft the user could not have saved anyway.
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("studio.itinerary.segment.editPropose re-acquires on a re-propose, which the server settles as a TTL refresh", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy({ acquired: true });
  const ctx = {
    ...makeApiCtx(["authenticated", "editor"], cacheWithCatalog(directionsCatalog)),
    collab,
  };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  await bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.3, 45.3],
    ],
  });
  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.5, 45.5],
    ],
  });

  // Iteration is unaffected by the lock: the local guard compares the holder against
  // the local user, and the server settles a same-user re-acquire as a TTL refresh
  // that grants. A lock that refused its own holder here would break the co-pilot's
  // documented "call it again to re-seed" contract.
  expect(result.ok).toBe(true);
  expect(collab.acquireLock).toHaveBeenCalledTimes(2);
  expect(ctx.ui.getState().segmentEditSession?.seedVias).toEqual([
    [6, 45],
    [6.5, 45.5],
  ]);
});

test("studio.itinerary.segment.editPropose still blocks a re-propose on a DIFFERENT segment with edit-in-progress", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], cacheWithCatalog(directionsCatalog));
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  await bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.3, 45.3],
    ],
  });

  // Only the SAME target re-seeds; a different segment while seg-a's edit is armed
  // is still the one-edit-at-a-time rejection.
  const blocked = await bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
    segmentId: "seg-b",
    vias: [
      [7, 46],
      [7.3, 46.3],
    ],
  });

  expect(blocked.ok).toBe(false);
  if (!blocked.ok) {
    expect(blocked.error).toMatch(/edit-in-progress/);
  }
  // seg-a's session stays armed, untouched.
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
  expect(ctx.ui.getState().segmentEditSession?.seedVias).toEqual([
    [6, 45],
    [6.3, 45.3],
  ]);
});

test("studio.itinerary.segment.editPropose refuses a segment whose activity is not directions-routable", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], cacheWithCatalog(linestringCatalog));
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.3, 45.3],
    ],
  });

  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.error).toMatch(/not directions-routable/);
    expect(result.code).toBe("invalid-input");
  }
  // No session opened.
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("studio.itinerary.segment.editPropose refuses an unknown segment", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], cacheWithCatalog(directionsCatalog));
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
    segmentId: "seg-missing",
    vias: [
      [6, 45],
      [6.3, 45.3],
    ],
  });

  expect(result).toMatchObject({ code: "not-found", ok: false });
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("studio.itinerary.segment.editPropose rejects with edit-in-progress when a waypoint session is already armed", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], cacheWithCatalog(directionsCatalog));
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.3, 45.3],
    ],
  });

  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.error).toMatch(/edit-in-progress/);
  }
  // The segment session never opened; the waypoint session stays untouched.
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(ctx.ui.getState().waypointEditSession?.waypointId).toBe("wp-new");
});

test("studio.itinerary.segment.editCommit persists an existing-segment update then tears the edit down", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });

  expect(result.ok).toBe(true);
  expect(apiSpies.updateSegment).toHaveBeenCalled();
  // The edit closed only after a successful persist; endSegmentEdit releases the
  // map locks the edit held internally.
  expect(ctx.map?.endSegmentEdit).toHaveBeenCalled();
  // The tile bust runs AFTER the edit teardown (a bust fired mid-edit does not repaint the saved
  // geometry at the current zoom), so the settled-frame variant fires exactly once (the
  // write-through skipped it) and after endSegmentEdit. The sync refreshItineraryTiles is NOT used
  // here (it would land mid-render).
  const refresh = ctx.map?.refreshItineraryTilesWhenSettled;
  const end = ctx.map?.endSegmentEdit;
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(ctx.map?.refreshItineraryTiles).not.toHaveBeenCalled();
  if (refresh && end) {
    const refreshOrder = vi.mocked(refresh).mock.invocationCallOrder[0] ?? 0;
    const endOrder = vi.mocked(end).mock.invocationCallOrder[0] ?? 0;
    expect(refreshOrder).toBeGreaterThan(endOrder);
  }
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("studio.itinerary.segment.editCommit creates a from-scratch segment when no segmentId is given", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    line: [
      [6, 45],
      [6.2, 45.2],
    ],
    mode: "linestring",
    name: "Day 2",
  });

  expect(result.ok).toBe(true);
  expect(apiSpies.createSegment).toHaveBeenCalled();
  expect(apiSpies.updateSegment).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.editCommit keeps the edit open when the persist fails", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  apiSpies.updateSegment.mockRejectedValueOnce(
    new RevisionConflictError("revision conflict (409)"),
  );

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });

  expect(result.ok).toBe(false);
  // The edit stays open so the user can retry against the surfaced conflict.
  expect(ctx.map?.endSegmentEdit).not.toHaveBeenCalled();
  expect(ctx.ui.getState().segmentEditSession).not.toBeNull();
});

test("studio.itinerary.segment.editCancel discards the edit, restores the tile copy, and unlocks", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCancel", {});

  expect(result.ok).toBe(true);
  // endSegmentEdit releases the map locks the edit held internally.
  expect(ctx.map?.endSegmentEdit).toHaveBeenCalled();
  // The tile bust runs AFTER the edit teardown so the current-zoom tile repaints the persisted
  // geometry (the same settled-frame ordering the commit path holds), restoring the saved line the
  // cancelled draft was painting over.
  const refresh = ctx.map?.refreshItineraryTilesWhenSettled;
  const end = ctx.map?.endSegmentEdit;
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(ctx.map?.refreshItineraryTiles).not.toHaveBeenCalled();
  if (refresh && end) {
    const refreshOrder = vi.mocked(refresh).mock.invocationCallOrder[0] ?? 0;
    const endOrder = vi.mocked(end).mock.invocationCallOrder[0] ?? 0;
    expect(refreshOrder).toBeGreaterThan(endOrder);
  }
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("studio.itinerary.segment.editCancel closes the edit open when it runs, whichever segment it was dispatched for", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  // A caller means to cancel the edit of seg-a. That edit closes and one of seg-b opens before
  // the cancel's handler runs: the verb names no segment, so it closes the one open then.
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  ctx.ui.getState().cancelSegmentEdit();
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-b" });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCancel", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  // The lock given back is the one of the edit it closed.
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "seg-b", kind: "segment" });
  expect(collab.releaseLock).not.toHaveBeenCalledWith({ id: "seg-a", kind: "segment" });
});

test("studio.itinerary.segment.editCancel with no edit open answers ok and gives no lock back", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCancel", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(collab.releaseLock).not.toHaveBeenCalled();
  expect(collab.clearDraft).not.toHaveBeenCalled();
  // It is no cancel that changes nothing: whatever edit the map still holds is ended, and the
  // itinerary's tiles are asked for again.
  expect(ctx.map?.endSegmentEdit).toHaveBeenCalledOnce();
  expect(ctx.map?.refreshItineraryTilesWhenSettled).toHaveBeenCalledOnce();
});

test("studio.itinerary.segment.editCancel preserves the active itinerary so the sidenav list still carries it after the back-button discard", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  const itinerary = makeItinerary();
  ctx.ui.getState().setActiveItinerary(itinerary);
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  await bus.dispatch(ctx, "studio.itinerary.segment.editCancel", {});

  // The active itinerary stays: the back-button discard is "leave the edit", not
  // "leave the itinerary". The user sees the same itinerary in the sidenav list and the route after
  // the modal proceeds.
  expect(ctx.ui.getState().activeItinerary?.id).toBe(itinerary.id);

  // The cancel must NOT invalidate the itinerary list cache: that would race a refetch against the
  // navigation and could blink the itinerary out of the sidenav.
  expect(cache.invalidated).not.toContainEqual({ kind: "itineraries" });
});

test("studio.itinerary.segment.editCancel of a NEW itinerary's first segment leaves the optimistic itinerary in the active slot", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  // Model the create-then-cancel flow: a fresh itinerary lands in the active slot (the create
  // tool's seam), the first segment edit opens, and the user hits Discard. The optimistic itinerary
  // must survive the cancel: cancel ends the edit, not the itinerary creation.
  const fresh = makeItinerary();
  ctx.ui.getState().setActiveItinerary(fresh);
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  await bus.dispatch(ctx, "studio.itinerary.segment.editCancel", {});

  expect(ctx.ui.getState().activeItinerary?.id).toBe(fresh.id);
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("studio.itinerary.segment.editUndo and editRedo step the draft history and re-apply it to the map", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  // Push two interactive drafts so undo has somewhere to step back to.
  ctx.ui.getState().pushSegmentDraft({
    geometries: [{ coordinates: [[6, 45]], type: "MultiPoint" }],
    type: "GeometryCollection",
  });
  ctx.ui.getState().pushSegmentDraft({
    geometries: [
      {
        coordinates: [
          [6, 45],
          [6.1, 45.1],
        ],
        type: "MultiPoint",
      },
    ],
    type: "GeometryCollection",
  });

  const undo = await bus.dispatch(ctx, "studio.itinerary.segment.editUndo", {});
  expect(undo.ok).toBe(true);
  // The restored draft's vias are re-seeded onto the editable feature.
  expect(ctx.map?.applySegmentDraft).toHaveBeenLastCalledWith([[6, 45]]);

  const redo = await bus.dispatch(ctx, "studio.itinerary.segment.editRedo", {});
  expect(redo.ok).toBe(true);
  expect(ctx.map?.applySegmentDraft).toHaveBeenLastCalledWith([
    [6, 45],
    [6.1, 45.1],
  ]);
});

test("studio.itinerary.segment.editUndo and editRedo with nothing to step leave the map's handles as they are", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({
    mode: "directions",
    pinnedStart: [6, 45],
    seedVias: [
      [6, 45],
      [6.1, 45.1],
      [6.2, 45.2],
    ],
    segmentId: "seg-a",
  });

  const undo = await bus.dispatch(ctx, "studio.itinerary.segment.editUndo", {});
  const redo = await bus.dispatch(ctx, "studio.itinerary.segment.editRedo", {});

  // A reshape opens with its seed on the map and an empty history: an undo there has no step to
  // take, and re-applying the store's empty draft would clear the handles the seed drew.
  expect(undo.ok).toBe(true);
  expect(redo.ok).toBe(true);
  expect(ctx.map?.applySegmentDraft).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.editUndo back to the start of a reshape shows the seeded vias again", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({
    mode: "directions",
    pinnedStart: [6, 45],
    seedVias: [
      [6, 45],
      [6.1, 45.1],
      [6.2, 45.2],
    ],
    segmentId: "seg-a",
  });
  ctx.ui.getState().pushSegmentDraft({
    geometries: [
      {
        coordinates: [
          [6, 45],
          [6.1, 45.1],
          [6.2, 45.2],
          [6.3, 45.3],
        ],
        type: "MultiPoint",
      },
    ],
    type: "GeometryCollection",
  });

  await bus.dispatch(ctx, "studio.itinerary.segment.editUndo", {});

  // The step under the first draft is the seed, which the store holds as no draft at all.
  expect(ctx.map?.applySegmentDraft).toHaveBeenLastCalledWith([
    [6, 45],
    [6.1, 45.1],
    [6.2, 45.2],
  ]);
});

/** deferred is a promise a case settles by hand. */
const deferred = <T>(): { promise: Promise<T>; resolve: (value: T) => void } => {
  let settle: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });

  return { promise, resolve: (value) => settle(value) };
};

/** settled lets every dispatch in flight run up to the request it waits on. */
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

test("studio.itinerary.segment.editCommit dispatched twice for one from-scratch session writes once, and both answer that write", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui
    .getState()
    .beginSegmentEdit({ draftName: "Day 3", mode: "directions", segmentId: "seg-new" });
  const write = deferred<{ id: string; name: string }>();
  apiSpies.createSegment.mockImplementationOnce(() => write.promise);
  const input = {
    itineraryId: "itin-1",
    mode: "directions" as const,
    name: "Day 3",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ] as [number, number][],
  };

  // Enter held down, or pressed twice: the second commit meets the first one's write in flight.
  const first = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", input);
  const second = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", input);
  await settled();
  write.resolve({ id: "seg-new", name: "Day 3" });
  const results = await Promise.all([first, second]);

  expect(apiSpies.createSegment).toHaveBeenCalledOnce();
  expect(results.map((result) => result.ok)).toEqual([true, true]);
  expect(ctx.map?.endSegmentEdit).toHaveBeenCalledOnce();
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("studio.itinerary.segment.editCommit takes a second commit once the first has landed and failed", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  apiSpies.updateSegment.mockRejectedValueOnce(
    new RevisionConflictError("revision conflict (409)"),
  );
  const input = {
    itineraryId: "itin-1",
    mode: "directions" as const,
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ] as [number, number][],
  };

  const refused = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", input);
  const retried = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", input);

  expect(refused.ok).toBe(false);
  expect(retried.ok).toBe(true);
  expect(apiSpies.updateSegment).toHaveBeenCalledTimes(2);
});

test("a second save of one reshape that carries other vias sends its own write", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  const write = deferred<{ id: string; name: string }>();
  apiSpies.updateSegment.mockImplementationOnce(() => write.promise);

  const first = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });
  await settled();

  // The reader drags a handle while the save is out, and saves again.
  const second = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.5, 45.5],
    ],
  });
  await settled();
  write.resolve({ id: "seg-a", name: "seg-a" });
  const results = await Promise.all([first, second]);

  // The write in flight does not hold the second draft, so it is no answer to its save.
  expect(results.map((result) => result.ok)).toEqual([true, true]);
  expect(apiSpies.updateSegment).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(apiSpies.updateSegment.mock.calls[1])).toContain("6.5");
  expect(ctx.map?.endSegmentEdit).toHaveBeenCalledOnce();
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("a second save of a segment drawn from scratch that carries another draft is refused while the create is out", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui
    .getState()
    .beginSegmentEdit({ draftName: "Day 3", mode: "directions", segmentId: "seg-new" });
  const write = deferred<{ id: string; name: string }>();
  apiSpies.createSegment.mockImplementationOnce(() => write.promise);

  const first = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    name: "Day 3",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });
  await settled();
  const answered = vi.fn();
  void bus
    .dispatch(ctx, "studio.itinerary.segment.editCommit", {
      itineraryId: "itin-1",
      mode: "directions",
      name: "Day 3",
      vias: [
        [6, 45],
        [6.5, 45.5],
      ],
    })
    .then(answered);
  await settled();

  // A second create is a second segment, and the create in flight does not hold this draft: the
  // refusal is answered at once, with the create still out and the session still open.
  expect(answered).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ code: "conflict", ok: false }),
  );
  expect(apiSpies.createSegment).toHaveBeenCalledOnce();
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-new");

  write.resolve({ id: "seg-new", name: "Day 3" });
  expect((await first).ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

/** A directions draft over the given vias, as the map's editor records one in the store. */
const viasDraft = (vias: [number, number][]) => ({
  geometries: [{ coordinates: vias, type: "MultiPoint" as const }],
  type: "GeometryCollection" as const,
});

test("a reshape's save that lands after its draft changed leaves the edit open on the change", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  ctx.ui.getState().pushSegmentDraft(
    viasDraft([
      [6, 45],
      [6.2, 45.2],
    ]),
  );
  const write = deferred<{ id: string; name: string }>();
  apiSpies.updateSegment.mockImplementationOnce(() => write.promise);

  const commit = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });
  await settled();

  // The reader drags a handle while the save is out, and does not save again.
  const dragged = viasDraft([
    [6, 45],
    [6.5, 45.5],
  ]);
  ctx.ui.getState().pushSegmentDraft(dragged);
  write.resolve({ id: "seg-a", name: "seg-a" });
  const result = await commit;

  // The write is saved and holds the draft as it was sent. The edit holds a change the write
  // does not, so it stays open with its handles, its history and its lock, and says so.
  expect(ctx.ui.getState().segmentEditSession).toMatchObject({
    draft: dragged,
    segmentId: "seg-a",
  });
  expect(ctx.ui.getState().segmentEditSession?.past).toHaveLength(2);
  expect(result).toMatchObject({ data: { closed: false }, ok: true });
  expect(ctx.map?.endSegmentEdit).not.toHaveBeenCalled();
  expect(collab.releaseLock).not.toHaveBeenCalled();
  expect(collab.clearDraft).not.toHaveBeenCalled();

  // Saved again, the change goes out for itself and the edit closes.
  const again = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.5, 45.5],
    ],
  });

  expect(again).toMatchObject({ data: { closed: true }, ok: true });
  expect(apiSpies.updateSegment).toHaveBeenCalledTimes(2);
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(ctx.map?.endSegmentEdit).toHaveBeenCalledOnce();
  expect(collab.releaseLock).toHaveBeenCalledExactlyOnceWith({ id: "seg-a", kind: "segment" });
});

test("a reshape's save that lands while a handle is mid-drag leaves the edit open", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  const write = deferred<{ id: string; name: string }>();
  apiSpies.updateSegment.mockImplementationOnce(() => write.promise);

  const commit = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });
  await settled();

  // One live frame of a drag: no undo step is recorded yet, and the draft has moved all the same.
  ctx.ui.getState().setSegmentEditLiveDraft(
    viasDraft([
      [6, 45],
      [6.3, 45.3],
    ]),
  );
  write.resolve({ id: "seg-a", name: "seg-a" });
  const result = await commit;

  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
  expect(ctx.map?.endSegmentEdit).not.toHaveBeenCalled();
  expect(result).toMatchObject({ data: { closed: false }, ok: true });
});

test("a reshape's save that lands on the draft it was sent with closes the edit and says so", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  const sent = viasDraft([
    [6, 45],
    [6.2, 45.2],
  ]);
  ctx.ui.getState().pushSegmentDraft(sent);
  const write = deferred<{ id: string; name: string }>();
  apiSpies.updateSegment.mockImplementationOnce(() => write.promise);

  const commit = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });
  await settled();

  // A change undone again is no change: the draft is the one the write was sent with. So is a
  // route that resolves meanwhile, which moves the live segment and never the draft.
  ctx.ui.getState().undoSegmentDraft();
  ctx.ui.getState().redoSegmentDraft();
  ctx.ui.getState().setSegmentEditLiveSegment(null);
  expect(ctx.ui.getState().segmentEditSession?.draft).toBe(sent);
  write.resolve({ id: "seg-a", name: "seg-a" });
  const result = await commit;

  expect(result).toMatchObject({ data: { closed: true }, ok: true });
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(ctx.map?.endSegmentEdit).toHaveBeenCalledOnce();
});

test("a reshape's save that lands on a draft written again with what it was sent with closes the edit", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  ctx.ui.getState().pushSegmentDraft(
    viasDraft([
      [6, 45],
      [6.2, 45.2],
    ]),
  );
  const write = deferred<{ id: string; name: string }>();
  apiSpies.updateSegment.mockImplementationOnce(() => write.promise);

  const commit = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });
  await settled();

  // A handle dragged away and put back where it was: another object, the same coordinates.
  ctx.ui.getState().pushSegmentDraft(
    viasDraft([
      [6, 45],
      [6.2, 45.2],
    ]),
  );
  write.resolve({ id: "seg-a", name: "seg-a" });
  const result = await commit;

  // The draft holds what the write saved, so nothing would be lost by closing.
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(result).toMatchObject({ data: { closed: true }, ok: true });
});

test("a segment commit that lands after its session was cancelled answers that the edit is closed", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  const write = deferred<{ id: string; name: string }>();
  apiSpies.updateSegment.mockImplementationOnce(() => write.promise);

  const commit = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });
  await settled();
  await bus.dispatch(ctx, "studio.itinerary.segment.editCancel", {});
  write.resolve({ id: "seg-a", name: "seg-a" });

  // The session the commit was sent for is closed, by the cancel: nothing of it stays open.
  expect(await commit).toMatchObject({ data: { closed: true }, ok: true });
});

/** The segment a create answers: the whole saved entity, under the id the API gave it. */
const createdSegment = (id: string, name: string) => {
  const [first] = makeItinerary().segments;
  if (!first) {
    throw new Error("the fixture holds a segment");
  }

  return { ...first, id, name };
};

test("the save that creates a segment keeps its edit open on the saved segment when the draft changed while it was out", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui
    .getState()
    .beginSegmentEdit({ draftName: "Day 3", mode: "directions", segmentId: "seg-new" });
  const write = deferred<ReturnType<typeof createdSegment>>();
  apiSpies.createSegment.mockImplementationOnce(() => write.promise);

  const commit = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    name: "Day 3",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });
  await settled();
  const changed = viasDraft([
    [6, 45],
    [6.5, 45.5],
  ]);
  ctx.ui.getState().pushSegmentDraft(changed);
  write.resolve(createdSegment("seg-saved", "Day 3"));
  const result = await commit;

  // The change made while the create was out is held, on an edit of the segment that create
  // saved: closing would drop it unsaid.
  expect(result).toMatchObject({ data: { closed: false }, ok: true });
  const session = ctx.ui.getState().segmentEditSession;
  expect(session).toMatchObject({ draftName: null, segmentId: "seg-saved" });
  expect(session?.draft).toBe(changed);
  expect(ctx.map?.endSegmentEdit).not.toHaveBeenCalled();
  // The map takes the held draft again, since an engine arms it afresh under the saved id.
  expect(ctx.map?.applySegmentDraft).toHaveBeenLastCalledWith([
    [6, 45],
    [6.5, 45.5],
  ]);
  // The chain holds the saved segment before any refetch brings it.
  expect(ctx.ui.getState().activeItinerary?.segments.map((segment) => segment.id)).toEqual([
    "seg-a",
    "seg-b",
    "seg-saved",
  ]);
  // The hold moves with the id: the minted one is given back and the saved one is asked for.
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "seg-new", kind: "segment" });
  expect(collab.acquireLock).toHaveBeenCalledWith({ id: "seg-saved", kind: "segment" });

  // The next save is an update of the saved segment, and creates no second one.
  const again = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-saved",
    vias: [
      [6, 45],
      [6.5, 45.5],
    ],
  });
  expect(again).toMatchObject({ data: { closed: true }, ok: true });
  expect(apiSpies.createSegment).toHaveBeenCalledOnce();
  expect(apiSpies.updateSegment).toHaveBeenCalledOnce();
  expect(apiSpies.updateSegment.mock.calls[0]).toEqual(
    expect.arrayContaining(["itin-1", "seg-saved"]),
  );
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("the save that creates a segment closes its edit when it lands on the draft it was sent with", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui
    .getState()
    .beginSegmentEdit({ draftName: "Day 3", mode: "directions", segmentId: "seg-new" });
  const write = deferred<ReturnType<typeof createdSegment>>();
  apiSpies.createSegment.mockImplementationOnce(() => write.promise);

  const commit = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    name: "Day 3",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });
  await settled();
  write.resolve(createdSegment("seg-saved", "Day 3"));

  expect(await commit).toMatchObject({ data: { closed: true }, ok: true });
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(ctx.map?.endSegmentEdit).toHaveBeenCalledOnce();
});

test("the save that creates a segment closes its edit when the answer does not hold the segment it created", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui
    .getState()
    .beginSegmentEdit({ draftName: "Day 3", mode: "directions", segmentId: "seg-new" });
  const write = deferred<{ id: string; name: string } | null>();
  apiSpies.createSegment.mockImplementationOnce(() => write.promise);

  const commit = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    name: "Day 3",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });
  await settled();
  ctx.ui.getState().pushSegmentDraft(
    viasDraft([
      [6, 45],
      [6.5, 45.5],
    ]),
  );
  // A persistence seam that answers its create with nothing names no segment to go on editing.
  write.resolve(null);
  const result = await commit;

  // Left open, the session's next save would create a second segment, so it closes.
  expect(result).toMatchObject({ data: { closed: true }, ok: true });
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(apiSpies.createSegment).toHaveBeenCalledOnce();
});

test("a commit of a session opened again on the same segment is its own write", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  const write = deferred<{ id: string; name: string }>();
  apiSpies.updateSegment.mockImplementationOnce(() => write.promise);
  const input = {
    itineraryId: "itin-1",
    mode: "directions" as const,
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ] as [number, number][],
  };

  const first = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", input);
  await settled();
  await bus.dispatch(ctx, "studio.itinerary.segment.editCancel", {});
  await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    segmentId: "seg-a",
  });

  // The session open now is another edit of seg-a. Its commit sends the same draft, and is still
  // its own: the write in flight was sent for a session that is closed.
  const second = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", input);
  await settled();
  write.resolve({ id: "seg-a", name: "seg-a" });
  const results = await Promise.all([first, second]);

  expect(results.map((result) => result.ok)).toEqual([true, true]);
  expect(apiSpies.updateSegment).toHaveBeenCalledTimes(2);
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("a segment commit that lands after a proposal took its session's place on the same segment leaves the proposal open", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  const write = deferred<{ id: string; name: string }>();
  apiSpies.updateSegment.mockImplementationOnce(() => write.promise);

  const commit = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });
  await settled();

  // The store write a proposal makes over the open session: one write, the same segment id.
  const proposed: [number, number][] = [
    [6, 45],
    [6.4, 45.4],
  ];
  ctx.ui
    .getState()
    .beginSegmentEdit({ mode: "directions", seedVias: proposed, segmentId: "seg-a" });
  write.resolve({ id: "seg-a", name: "seg-a" });
  const result = await commit;

  // The write landed for the session it was sent for. The proposal is another one, with its own
  // draft and the lock it still needs.
  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession?.seedVias).toEqual(proposed);
  expect(ctx.map?.endSegmentEdit).not.toHaveBeenCalled();
  expect(collab.releaseLock).not.toHaveBeenCalled();
});

test("a segment commit that lands after its session was cancelled and another opened leaves the other edit alone", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  const write = deferred<{ id: string; name: string }>();
  apiSpies.updateSegment.mockImplementationOnce(() => write.promise);

  const commit = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });
  await settled();
  await bus.dispatch(ctx, "studio.itinerary.segment.editCancel", {});
  await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    segmentId: "seg-b",
  });
  write.resolve({ id: "seg-a", name: "seg-a" });
  const result = await commit;

  // The write landed, and its answer is the write's. What it tears down is the session it was
  // sent for, which the cancel already closed: the edit opened since is another one.
  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-b");
  expect(ctx.map?.endSegmentEdit).toHaveBeenCalledOnce();
  expect(collab.releaseLock).toHaveBeenCalledExactlyOnceWith({ id: "seg-a", kind: "segment" });
});

test("a segment commit that lands after its session was cancelled shows the saved segment on the map", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  const write = deferred<{ id: string; name: string }>();
  apiSpies.updateSegment.mockImplementationOnce(() => write.promise);

  const commit = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });
  await settled();
  await bus.dispatch(ctx, "studio.itinerary.segment.editCancel", {});
  write.resolve({ id: "seg-a", name: "seg-a" });
  await commit;

  // Once for the cancel and once for the write: the tiles the cancel refreshed were drawn before
  // the write landed.
  expect(ctx.map?.endSegmentEdit).toHaveBeenCalledOnce();
  expect(ctx.map?.refreshItineraryTilesWhenSettled).toHaveBeenCalledTimes(2);
});

/** pendingLocks is a collaboration seam whose lock grants a case hands out by hand. */
const pendingLocks = () => {
  const grants: Array<() => void> = [];
  const collab = {
    ...collabSeamSpy(),
    acquireLock: vi.fn(
      () =>
        new Promise<{ acquired: boolean }>((resolve) => {
          grants.push(() => resolve({ acquired: true }));
        }),
    ),
  };

  return {
    collab,
    grantAll: (): void => {
      for (const grant of grants.splice(0)) {
        grant();
      }
    },
  };
};

test("two segment begins in flight leave one session armed, and the other gives its lock back", async () => {
  const bus = studioToolBus();
  const { collab, grantAll } = pendingLocks();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  const beginOn = (segmentId: string) =>
    bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
      activitySlug: "hiking-and-trail",
      color: "#1971c2",
      mode: "directions",
      segmentId,
    });

  // Both pass the one-edit guard, since neither session is open while the locks are asked for.
  const first = beginOn("seg-a");
  const second = beginOn("seg-b");
  await settled();
  grantAll();
  const [a, b] = await Promise.all([first, second]);

  expect(a.ok).toBe(true);
  expect(b).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
  expect(collab.releaseLock).toHaveBeenCalledExactlyOnceWith({ id: "seg-b", kind: "segment" });
});

test("a propose that finds another edit armed once its lock is granted names no hand-off and gives the lock back", async () => {
  const bus = studioToolBus();
  const { collab, grantAll } = pendingLocks();
  const ctx = {
    ...makeApiCtx(["authenticated", "editor"], cacheWithCatalog(directionsCatalog)),
    collab,
  };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const begun = bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    segmentId: "seg-a",
  });
  const proposed = bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
    segmentId: "seg-b",
    vias: [
      [6, 45],
      [6.3, 45.3],
    ],
  });
  await settled();
  grantAll();
  const [a, b] = await Promise.all([begun, proposed]);

  expect(a.ok).toBe(true);
  expect(b).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
  expect(ctx.ui.getState().agentHandoff).toBeNull();
  expect(collab.releaseLock).toHaveBeenCalledExactlyOnceWith({ id: "seg-b", kind: "segment" });
});

test("a begin that finds the same segment armed in the other mode once its lock is granted leaves that edit its lock", async () => {
  const bus = studioToolBus();
  const { collab, grantAll } = pendingLocks();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  const beginIn = (mode: "directions" | "linestring") =>
    bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
      activitySlug: "hiking-and-trail",
      color: "#1971c2",
      mode,
      segmentId: "seg-a",
    });

  const first = beginIn("directions");
  const second = beginIn("linestring");
  await settled();
  grantAll();
  const [a, b] = await Promise.all([first, second]);

  // One lock stands for the segment, and the armed edit holds it.
  expect(a.ok).toBe(true);
  expect(b).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(ctx.ui.getState().segmentEditSession?.mode).toBe("directions");
  expect(collab.releaseLock).not.toHaveBeenCalled();
});

test("a studio.itinerary.segment.editPropose whose lock answers after another itinerary was opened arms nothing and gives the lock back", async () => {
  const bus = studioToolBus();
  const { collab, grantAll } = pendingLocks();
  const ctx = {
    ...makeApiCtx(["authenticated", "editor"], cacheWithCatalog(directionsCatalog)),
    collab,
  };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const proposed = bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.3, 45.3],
    ],
  });
  await settled();

  // The reader opens another itinerary while the lock is out.
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), id: "itin-2", segments: [] });
  grantAll();
  const result = await proposed;

  expect(result).toMatchObject({ code: "not-found", ok: false });
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(ctx.ui.getState().agentHandoff).toBeNull();
  expect(collab.releaseLock).toHaveBeenCalledExactlyOnceWith({ id: "seg-a", kind: "segment" });
});

test("a studio.itinerary.segment.editPropose arms from the segment as it is saved when its lock answers", async () => {
  const bus = studioToolBus();
  const { collab, grantAll } = pendingLocks();
  const ctx = {
    ...makeApiCtx(["authenticated", "editor"], cacheWithCatalog(directionsCatalog)),
    collab,
  };
  const itinerary = makeItinerary();
  ctx.ui.getState().setActiveItinerary(itinerary);

  const proposed = bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.3, 45.3],
    ],
  });
  await settled();

  // A collaborator's recolor lands while the lock is out.
  ctx.ui.getState().setActiveItinerary({
    ...itinerary,
    segments: itinerary.segments.map((segment) =>
      segment.id === "seg-a" ? { ...segment, color: "#e03131" } : segment,
    ),
  });
  grantAll();
  const result = await proposed;

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession?.draftColor).toBe("#e03131");
});

test("a studio.itinerary.segment.editBegin whose lock answers after another itinerary was opened arms nothing and gives the lock back", async () => {
  const bus = studioToolBus();
  const { collab, grantAll } = pendingLocks();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const begun = bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    segmentId: "seg-a",
  });
  await settled();
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), id: "itin-2", segments: [] });
  grantAll();
  const result = await begun;

  expect(result).toMatchObject({
    code: "not-found",
    error: expect.stringMatching(/so begin again on the itinerary or the draft that is open$/),
    ok: false,
  });
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(collab.releaseLock).toHaveBeenCalledExactlyOnceWith({ id: "seg-a", kind: "segment" });
});

test("a studio.itinerary.segment.editBegin of a saved segment a collaborator deleted while its lock was out arms nothing", async () => {
  const bus = studioToolBus();
  const { collab, grantAll } = pendingLocks();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const begun = bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    segmentId: "seg-a",
  });
  await settled();
  ctx.ui.getState().removeSegment("seg-a");
  grantAll();
  const result = await begun;

  expect(result).toMatchObject({ code: "not-found", ok: false });
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(collab.releaseLock).toHaveBeenCalledExactlyOnceWith({ id: "seg-a", kind: "segment" });
});

test("a studio.itinerary.segment.editBegin of a segment drawn from scratch arms, whatever the open itinerary holds when its lock answers", async () => {
  const bus = studioToolBus();
  const { collab, grantAll } = pendingLocks();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const begun = bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    name: "Day 3",
    segmentId: "seg-new",
  });
  await settled();

  // A collaborator's delete of another segment lands while the lock is out: the same itinerary.
  ctx.ui.getState().removeSegment("seg-b");
  grantAll();
  const result = await begun;

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-new");
});

test("a studio.itinerary.segment.editBegin asked with no itinerary open arms, as a begin on an import's draft does", async () => {
  const bus = studioToolBus();
  const { collab, grantAll } = pendingLocks();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };

  const begun = bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    segmentId: "seg-draft",
  });
  await settled();
  grantAll();
  const result = await begun;

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-draft");
});

test("a studio.itinerary.segment.editBegin on an import's draft arms when the itinerary behind the surface leaves while the lock is out", async () => {
  const bus = studioToolBus();
  const { collab, grantAll } = pendingLocks();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  // The import surface is open over an itinerary, which stands behind it.
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setOpenContent("import");
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().setImportDraft({ activityId: "activity-1", segments: [], waypoints: [] });

  const begun = bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    segmentId: "seg-draft",
  });
  await settled();
  // The itinerary behind the surface is deleted: its slot is cleared and the import keeps its
  // draft.
  ctx.ui.getState().setActiveItinerary(null);
  grantAll();
  const result = await begun;

  // The begin edits the draft, which is still open, so it arms.
  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-draft");
  expect(collab.releaseLock).not.toHaveBeenCalled();
});

test.each([
  [
    "with its surface still showing",
    "draft-open",
    (ui: ReturnType<typeof makeApiCtx>["ui"]): void => {
      ui.getState().setImportDraft(null);
    },
  ],
  [
    "and its surface closed",
    "not-found",
    (ui: ReturnType<typeof makeApiCtx>["ui"]): void => {
      ui.getState().setImportDraft(null);
      ui.getState().setOpenContent(null);
    },
  ],
] as const)(
  "a studio.itinerary.segment.editBegin on an import's draft arms nothing when the draft is gone once its lock answers, %s",
  async (_name, code, discard) => {
    const bus = studioToolBus();
    const { collab, grantAll } = pendingLocks();
    const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
    ctx.ui.getState().setActiveItinerary(makeItinerary());
    ctx.ui.getState().setOpenContent("import");
    ctx.ui.getState().openImport("gpx");
    ctx.ui.getState().setImportDraft({ activityId: "activity-1", segments: [], waypoints: [] });

    const begun = bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
      activitySlug: "hiking-and-trail",
      color: "#1971c2",
      mode: "directions",
      segmentId: "seg-draft",
    });
    await settled();
    // The reader discards the draft while the begin waits on the server.
    discard(ctx.ui);
    grantAll();
    const result = await begun;

    // The session would be armed on the itinerary behind, which the begin was never asked on.
    // Behind a surface that still shows, the edit lock's own rule refuses it (`draft-open`); with
    // the surface closed, the begin reads that what it was asked on has left (`not-found`).
    expect(result).toMatchObject({ code, ok: false });
    expect(ctx.ui.getState().segmentEditSession).toBeNull();
    expect(collab.releaseLock).toHaveBeenCalledExactlyOnceWith({
      id: "seg-draft",
      kind: "segment",
    });
  },
);

test("studio.itinerary.segment.editCommit of a draw whose anchor row has left the chain answers not-found and writes nothing", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({
    draftName: "Detour",
    insertAnchor: { afterSegmentId: "seg-gone" },
    mode: "directions",
    segmentId: "seg-new",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    name: "Detour",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });

  // The draw was pinned to both neighbours of a gap that is gone. Appending it at the tail would
  // store it somewhere it was not drawn for, so the commit is refused and the edit stays open.
  expect(result).toMatchObject({ code: "not-found", ok: false });
  expect(result.ok ? "" : result.error).toContain("seg-gone");
  expect(apiSpies.createSegment).not.toHaveBeenCalled();
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-new");
});

test("studio.itinerary.segment.editCommit refuses a new segment that carries no name as invalid input", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });

  expect(result).toMatchObject({ code: "invalid-input", ok: false });
  expect(apiSpies.createSegment).not.toHaveBeenCalled();
});

test("the editor write tools are denied to an authenticated viewer (editor capability)", async () => {
  const bus = studioToolBus();
  const viewer = makeApiCtx(["authenticated"], fakeStudioCache());
  viewer.ui.getState().setActiveItinerary(makeItinerary());

  const recolor = await bus.dispatch(viewer, "studio.itinerary.segment.recolor", {
    color: "#e8590c",
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });
  const begin = await bus.dispatch(viewer, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#1971c2",
    mode: "directions",
    seedVias: [
      [6, 45],
      [6.1, 45.1],
    ],
    segmentId: "seg-a",
  });

  expect(recolor).toMatchObject({ ok: false });
  expect(begin).toMatchObject({ ok: false });
  expect(apiSpies.updateSegment).not.toHaveBeenCalled();
  // The denied edit never opens the store session, so SegmentDraftEngine has
  // nothing to arm and no engine is built.
  expect(viewer.ui.getState().segmentEditSession).toBeNull();
  expect(viewer.map?.beginSegmentEdit).not.toHaveBeenCalled();
});

/**
 * viaPromptCtx arms a directions edit whose map reports the given draft, so the
 * handle-prompt tools run against a live session and a readable draft. The map is
 * a spy, so a test asserts exactly which coordinates were re-seeded and whether
 * the engine's click grammar was suspended.
 */
const viaPromptCtx = (
  vias: [number, number][],
  begin: { mode?: "directions" | "linestring"; pinnedStart?: [number, number] } = {},
) => {
  const map = createMapClientSpy(vi.fn, {
    getSegmentDraft: () => vias.map((via) => [...via]),
    project: (): [number, number] => [120, 240],
  });
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache(), { map });
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({
    mode: begin.mode ?? "directions",
    pinnedStart: begin.pinnedStart,
    segmentId: "seg-a",
  });

  return { ctx, map };
};

test("via.promptOpen projects the pixel, writes the slot, and suspends the click grammar", async () => {
  const bus = studioToolBus();
  const { ctx, map } = viaPromptCtx([
    [6, 45],
    [6.1, 45.1],
  ]);

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.via.promptOpen", {
    index: 1,
    lngLat: [6.1, 45.1],
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().segmentViaPrompt).toEqual({
    index: 1,
    lngLat: [6.1, 45.1],
    point: [120, 240],
  });
  // The engine stops appending while the prompt is up, so the click that
  // dismisses it cannot also add a point.
  expect(map.setSegmentViaPromptPending).toHaveBeenCalledWith(true);
});

test("via.promptOpen is refused when no segment edit is armed", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.via.promptOpen", {
    index: 0,
    lngLat: [6, 45],
  });

  expect(result.ok).toBe(false);
  expect(ctx.ui.getState().segmentViaPrompt).toBeNull();
});

test("via.promptClose dismisses the prompt and resumes the click grammar", async () => {
  const bus = studioToolBus();
  const { ctx, map } = viaPromptCtx([
    [6, 45],
    [6.1, 45.1],
  ]);
  await bus.dispatch(ctx, "studio.itinerary.segment.via.promptOpen", {
    index: 1,
    lngLat: [6.1, 45.1],
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.via.promptClose", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().segmentViaPrompt).toBeNull();
  expect(map.setSegmentViaPromptPending).toHaveBeenLastCalledWith(false);
  // Dismissing changes nothing about the geometry.
  expect(map.applySegmentDraft).not.toHaveBeenCalled();
});

test("via.remove drops the point, re-seeds the map, and records ONE undo step", async () => {
  const bus = studioToolBus();
  const { ctx, map } = viaPromptCtx([
    [6, 45],
    [6.1, 45.1],
    [6.2, 45.2],
  ]);

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.via.remove", { index: 1 });

  expect(result.ok).toBe(true);
  expect(map.applySegmentDraft).toHaveBeenCalledWith([
    [6, 45],
    [6.2, 45.2],
  ]);
  // The map write is programmatic (it never re-enters history), so the tool records the step
  // itself: one entry, undoable.
  expect(ctx.ui.getState().segmentEditSession?.draft).toEqual({
    geometries: [
      {
        coordinates: [
          [6, 45],
          [6.2, 45.2],
        ],
        type: "MultiPoint",
      },
    ],
    type: "GeometryCollection",
  });
  expect(ctx.ui.getState().segmentEditSession?.past).toHaveLength(1);
  expect(ctx.ui.getState().segmentViaPrompt).toBeNull();
});

test("via.remove refuses to take the segment below two points", async () => {
  const bus = studioToolBus();
  const { ctx, map } = viaPromptCtx([
    [6, 45],
    [6.1, 45.1],
  ]);

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.via.remove", { index: 1 });

  expect(result).toMatchObject({ code: "invalid-input", ok: false });
  expect(map.applySegmentDraft).not.toHaveBeenCalled();
});

test("via.remove refuses to drop a pinned start (the chain's continuity)", async () => {
  const bus = studioToolBus();
  const { ctx, map } = viaPromptCtx(
    [
      [6, 45],
      [6.1, 45.1],
      [6.2, 45.2],
    ],
    { pinnedStart: [6, 45] },
  );

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.via.remove", { index: 0 });

  expect(result).toMatchObject({ code: "invalid-input", ok: false });
  expect(map.applySegmentDraft).not.toHaveBeenCalled();
});

test("via.repeat appends the point to the tail so the line closes the loop", async () => {
  const bus = studioToolBus();
  const { ctx, map } = viaPromptCtx([
    [6, 45],
    [6.1, 45.1],
    [6.2, 45.2],
  ]);

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.via.repeat", { index: 0 });

  expect(result.ok).toBe(true);
  // The start coordinate closes the line: the loop the prompt exists for.
  expect(map.applySegmentDraft).toHaveBeenCalledWith([
    [6, 45],
    [6.1, 45.1],
    [6.2, 45.2],
    [6, 45],
  ]);
  expect(ctx.ui.getState().segmentEditSession?.past).toHaveLength(1);
  expect(ctx.ui.getState().segmentViaPrompt).toBeNull();
});

test("via.repeat writes a LineString draft in linestring mode", async () => {
  const bus = studioToolBus();
  const { ctx } = viaPromptCtx(
    [
      [6, 45],
      [6.1, 45.1],
    ],
    { mode: "linestring" },
  );

  await bus.dispatch(ctx, "studio.itinerary.segment.via.repeat", { index: 0 });

  // The mode decides the leaf geometry: a freehand draft is a LineString, not the
  // directions MultiPoint of vias.
  expect(ctx.ui.getState().segmentEditSession?.draft).toEqual({
    geometries: [
      {
        coordinates: [
          [6, 45],
          [6.1, 45.1],
          [6, 45],
        ],
        type: "LineString",
      },
    ],
    type: "GeometryCollection",
  });
});

test("via.repeat refuses an append past the router's via cap", async () => {
  const bus = studioToolBus();
  const full: [number, number][] = Array.from({ length: 45 }, (_entry, index) => [
    6 + index / 100,
    45,
  ]);
  const { ctx, map } = viaPromptCtx(full);

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.via.repeat", { index: 0 });

  expect(result).toMatchObject({ code: "invalid-input", ok: false });
  expect(map.applySegmentDraft).not.toHaveBeenCalled();
});

test("a via action against an index the draft no longer carries is refused", async () => {
  const bus = studioToolBus();
  const { ctx, map } = viaPromptCtx([
    [6, 45],
    [6.1, 45.1],
    [6.2, 45.2],
  ]);

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.via.remove", { index: 9 });

  expect(result).toMatchObject({ code: "not-found", ok: false });
  expect(map.applySegmentDraft).not.toHaveBeenCalled();
});

test("cancelling the edit drops any open handle prompt", async () => {
  const bus = studioToolBus();
  const { ctx } = viaPromptCtx([
    [6, 45],
    [6.1, 45.1],
  ]);
  await bus.dispatch(ctx, "studio.itinerary.segment.via.promptOpen", {
    index: 1,
    lngLat: [6.1, 45.1],
  });

  ctx.ui.getState().cancelSegmentEdit();

  // The prompt named an index into a draft that is gone.
  expect(ctx.ui.getState().segmentViaPrompt).toBeNull();
});

test("studio.itinerary.segment.editCommit with no segment named saves the reshape open, and creates nothing", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  // A commit that names no segment means the open one, which is saved already.
  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    name: "Day 1",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });

  expect(result).toMatchObject({ data: { closed: true }, ok: true });
  expect(apiSpies.createSegment).not.toHaveBeenCalled();
  expect(apiSpies.updateSegment).toHaveBeenCalledOnce();
  expect(apiSpies.updateSegment.mock.calls[0]).toEqual(expect.arrayContaining(["itin-1", "seg-a"]));
});

test("a commit with no segment named, sent after a create landed and its edit stayed open, updates the saved segment", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui
    .getState()
    .beginSegmentEdit({ draftName: "Day 3", mode: "directions", segmentId: "seg-new" });
  const write = deferred<ReturnType<typeof createdSegment>>();
  apiSpies.createSegment.mockImplementationOnce(() => write.promise);
  const input = {
    itineraryId: "itin-1",
    mode: "directions" as const,
    name: "Day 3",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ] as [number, number][],
  };

  const first = bus.dispatch(ctx, "studio.itinerary.segment.editCommit", input);
  await settled();
  ctx.ui.getState().pushSegmentDraft(
    viasDraft([
      [6, 45],
      [6.5, 45.5],
    ]),
  );
  write.resolve(createdSegment("seg-saved", "Day 3"));
  expect(await first).toMatchObject({ data: { closed: false }, ok: true });

  // The host sends the commit it built before the create landed: a name, and no segment.
  const again = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", input);

  expect(again).toMatchObject({ data: { closed: true }, ok: true });
  expect(apiSpies.createSegment).toHaveBeenCalledOnce();
  expect(apiSpies.updateSegment).toHaveBeenCalledOnce();
  expect(apiSpies.updateSegment.mock.calls[0]).toEqual(
    expect.arrayContaining(["itin-1", "seg-saved"]),
  );
});

test("studio.itinerary.segment.editCommit naming another segment than the open edit's is refused and leaves that edit open", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-b" });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-1",
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });

  expect(result).toMatchObject({ code: "invalid-input", ok: false });
  expect(result.ok ? "" : result.error).toContain("seg-b");
  expect(apiSpies.updateSegment).not.toHaveBeenCalled();
  expect(apiSpies.createSegment).not.toHaveBeenCalled();
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-b");
  expect(collab.releaseLock).not.toHaveBeenCalled();
});

test("studio.itinerary.segment.editCommit with no itinerary named saves to the itinerary open in the editor", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });

  expect(result.ok).toBe(true);
  expect(apiSpies.updateSegment.mock.calls[0]).toEqual(expect.arrayContaining(["itin-1", "seg-a"]));
});

test("studio.itinerary.segment.editCommit naming an itinerary that is not open is refused when no draft shows", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.itinerary.segment.editCommit", {
    itineraryId: "itin-other",
    mode: "directions",
    segmentId: "seg-a",
    vias: [
      [6, 45],
      [6.2, 45.2],
    ],
  });

  expect(result).toMatchObject({ code: "not-found", ok: false });
  expect(apiSpies.updateSegment).not.toHaveBeenCalled();
});
