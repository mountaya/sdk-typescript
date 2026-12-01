import { beforeEach, expect, test, vi } from "vite-plus/test";

import { createMapClientSpy } from "@mountaya/elements/testing";

import {
  dataStub,
  hostWriteScope,
  LAPSED_ORGANIZATION_ID,
  makeApiCtx,
  makeItinerary,
} from "../../../test/editorTestHelpers.js";
import { makeSegment } from "../../../test/itineraryTestHelpers.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { mapToolError } from "../../strings/rules/formError.js";
import { studioStrings } from "../../strings/rules/studioCopy.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import { fakeStudioUrlSeam } from "../../testing/urlSeam.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { selectUnsavedWork } from "../rules/unsavedWork.js";
import { refuseReadOnlyItinerary } from "./editor.js";

// The create tool binds the REST adapter at module load, so stub just those fns.
// vi.hoisted lifts the spy holders above the hoisted mock factory.
const apiSpies = vi.hoisted(() => ({
  addItineraryToCollection: vi.fn(async () => undefined),
  createItinerary: vi.fn(async (_client: typeof dataStub, params: { name: string }) => ({
    id: "itin-new",
    name: params.name,
    segments: [],
    waypoints: [],
  })),
}));

vi.mock("../../collections/handlers/restCollections.js", async () => {
  const actual = await vi.importActual<typeof import("../../collections/handlers/collections.js")>(
    "../../collections/handlers/restCollections.js",
  );

  return { ...actual, addItineraryToCollection: apiSpies.addItineraryToCollection };
});

vi.mock("../../itinerary/handlers/restItineraries.js", async () => {
  const actual = await vi.importActual<
    typeof import("../../itinerary/handlers/restItineraries.js")
  >("../../itinerary/handlers/restItineraries.js");

  return { ...actual, createItinerary: apiSpies.createItinerary };
});

beforeEach(() => {
  apiSpies.addItineraryToCollection.mockClear();
  apiSpies.addItineraryToCollection.mockResolvedValue(undefined);
  apiSpies.createItinerary.mockClear();
});

test("studio.itinerary.create persists the shell, sets it active, returns the id, and invalidates the listing", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  const result = await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });

  expect(result).toMatchObject({ data: { itineraryId: "itin-new" }, ok: true });
  // The activity is set only here and rides a private-by-default shell.
  expect(apiSpies.createItinerary).toHaveBeenCalledWith(dataStub, {
    activity_id: "activity-1",
    is_private: true,
    name: "Chamonix loop",
  });
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-new");
  expect(cache.invalidated).toEqual([{ kind: "itineraries" }]);
});

test("studio.itinerary.create closes the create surface it was made from, so the new itinerary shows", async () => {
  // Left open, the panel keeps the create form over the itinerary that now holds the editor,
  // its Create spinning for a create that has landed.
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const ctx: StudioToolContext = {
    ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()),
    url,
  };
  await bus.dispatch(ctx, "studio.itinerary.createOpen", {});
  expect(ctx.ui.getState().openContent).toBe("create");
  expect(url.read().creating).toBe(true);

  const result = await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });

  expect(result).toMatchObject({ data: { itineraryId: "itin-new" }, ok: true });
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-new");
  expect(url.read().creating).toBeUndefined();
});

test("studio.itinerary.create lets go of what the create form held before it moves the url", async () => {
  // The form reports a change from what it opened with (another activity, a name typed, another
  // organization) for as long as it is mounted, and it still is when the create lands. The
  // "Unsaved changes" guard asks the live store as each write moves the url: a report left
  // standing held the write that closes the surface, and the form's route to the new itinerary
  // after it, so every create the reader changed anything in asked to discard what it had saved.
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const ctx: StudioToolContext = {
    ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()),
    url,
  };
  await bus.dispatch(ctx, "studio.itinerary.createOpen", {});
  ctx.ui.getState().setFormUnsaved("itinerary", true);
  const unsavedAsTheUrlMoves: boolean[] = [];
  url.subscribe(() => {
    unsavedAsTheUrlMoves.push(selectUnsavedWork(ctx.ui.getState()));
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });

  expect(result).toMatchObject({ data: { itineraryId: "itin-new" }, ok: true });
  expect(unsavedAsTheUrlMoves).toEqual([false]);
  // The form routes to the itinerary once the answer is back, and meets nothing unsaved either.
  expect(selectUnsavedWork(ctx.ui.getState())).toBe(false);
});

test("studio.itinerary.create keeps what the create form held when its request fails", async () => {
  // Nothing was saved, so the form still holds what the reader changed, and leaving it still asks.
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  await bus.dispatch(ctx, "studio.itinerary.createOpen", {});
  ctx.ui.getState().setFormUnsaved("itinerary", true);
  apiSpies.createItinerary.mockRejectedValueOnce(new Error("the server is down"));

  const result = await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });

  expect(result.ok).toBe(false);
  expect(ctx.ui.getState().openContent).toBe("create");
  expect(ctx.ui.getState().itineraryFormUnsaved).toBe(true);
});

test("studio.itinerary.create leaves a surface the reader opened while it was out", async () => {
  // The reader left the create surface for another while the request was out: what they opened
  // stays, the url keeps naming it, and what its form holds unsaved is not the create's to drop.
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const ctx: StudioToolContext = {
    ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()),
    url,
  };
  ctx.ui.getState().setOpenContent("import");
  ctx.ui.getState().setFormUnsaved("itinerary", true);

  const result = await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });

  expect(result).toMatchObject({ data: { itineraryId: "itin-new" }, ok: true });
  expect(ctx.ui.getState().openContent).toBe("import");
  expect(ctx.ui.getState().itineraryFormUnsaved).toBe(true);
  expect(url.written).toEqual([]);
});

test("studio.itinerary.create refuses an organization whose agreement does not include Map Studio, and writes nothing", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx: StudioToolContext = {
    ...makeApiCtx(["authenticated", "editor"], cache),
    scope: hostWriteScope,
  };
  const before = ctx.ui.getState();

  const result = await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
    organizationId: LAPSED_ORGANIZATION_ID,
  });

  expect(result).toMatchObject({ code: "upgrade-required", ok: false });
  expect(apiSpies.createItinerary).not.toHaveBeenCalled();
  expect(ctx.ui.getState()).toBe(before);
  expect(cache.invalidated).toEqual([]);
});

test("studio.itinerary.create in the personal space is not refused by a scope that keeps itineraries there", async () => {
  const bus = studioToolBus();
  const ctx: StudioToolContext = {
    ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()),
    scope: hostWriteScope,
  };

  const result = await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });

  expect(result).toMatchObject({ data: { itineraryId: "itin-new" }, ok: true });
});

test("studio.itinerary.create answers the created itinerary when the listing's eviction fails", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  // The create has landed by the time the cache is told, and a cache that fails to evict says
  // nothing about it.
  cache.invalidate = async () => {
    throw new Error("the listing could not be read again");
  };
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  const result = await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });

  // Reported as a failure, the form would stay open on an itinerary that exists, and a second
  // submit would create it again.
  expect(result).toMatchObject({
    data: { failedCollectionIds: [], itineraryId: "itin-new" },
    ok: true,
  });
  expect(apiSpies.createItinerary).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-new");
});

test("studio.itinerary.create threads the visibility toggle through is_private", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    isPrivate: false,
    name: "Public loop",
  });

  // The form's public choice flows through to the wire.
  expect(apiSpies.createItinerary).toHaveBeenCalledWith(dataStub, {
    activity_id: "activity-1",
    is_private: false,
    name: "Public loop",
  });
});

test("studio.itinerary.create defaults to private when the visibility flag is omitted", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Default loop",
  });

  // is_private is required on the wire; the input default guarantees a concrete
  // private value when the caller omits the flag.
  expect(apiSpies.createItinerary).toHaveBeenCalledWith(dataStub, {
    activity_id: "activity-1",
    is_private: true,
    name: "Default loop",
  });
});

test("studio.itinerary.create seeds the detail cache before setting the active itinerary so the activate effect that follows reads a hit", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  // Capture the order of the two writes: the cache seed must land before the
  // store write, so the activate dispatch the route effect fires next reads the
  // created itinerary out of the cache rather than racing the resolving query.
  const order: string[] = [];
  const seed = vi.spyOn(cache, "set").mockImplementation(() => {
    order.push("seed");
  });
  const setActive = vi.spyOn(ctx.ui.getState(), "setActiveItinerary");
  setActive.mockImplementation(() => {
    order.push("setActiveItinerary");
  });

  await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });

  expect(seed).toHaveBeenCalledWith(
    { id: "itin-new", kind: "itinerary" },
    expect.objectContaining({ id: "itin-new", name: "Chamonix loop" }),
  );
  expect(order).toEqual(["seed", "setActiveItinerary"]);
});

test("studio.itinerary.create is editor-gated and fails with no persistence seam", async () => {
  const bus = studioToolBus();

  const viewer = makeApiCtx(["authenticated"], fakeStudioCache());
  const gated = await bus.dispatch(viewer, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });
  expect(gated).toMatchObject({ ok: false });
  expect(apiSpies.createItinerary).not.toHaveBeenCalled();

  const noSeam: StudioToolContext = {
    capabilities: new Set<StudioCapability>(["authenticated", "editor"]),
    map: createMapClientSpy(vi.fn),
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: fakeViewer(),
  };
  const result = await bus.dispatch(noSeam, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });
  expect(result).toMatchObject({ ok: false });
  expect(apiSpies.createItinerary).not.toHaveBeenCalled();
});

test("studio.itinerary.create attaches the chosen collections and invalidates the membership caches", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const viewer = fakeViewer();
  viewer.setUserId("user-7");
  const ctx = makeApiCtx(["authenticated", "editor"], cache, { viewer });

  const result = await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    collectionIds: ["col-a", "col-b"],
    name: "Chamonix loop",
  });

  // Each chosen collection is attached to the created itinerary; the result stays
  // ok:true and reports no failed attachments.
  expect(result).toMatchObject({ data: { failedCollectionIds: [] }, ok: true });
  expect(apiSpies.addItineraryToCollection).toHaveBeenCalledWith(dataStub, "col-a", ["itin-new"]);
  expect(apiSpies.addItineraryToCollection).toHaveBeenCalledWith(dataStub, "col-b", ["itin-new"]);
  // The create's own listing first, then the caches the membership tools evict, so the
  // picker, the listings and each accepting collection's record, contents and render layers
  // reflect the new membership.
  expect(cache.invalidated).toEqual([
    { kind: "itineraries" },
    { kind: "collections" },
    { kind: "itineraries" },
    { id: "col-a", kind: "collection" },
    { id: "col-a", kind: "collectionItineraries" },
    { id: "col-a", kind: "collectionSpecification" },
    { id: "col-b", kind: "collection" },
    { id: "col-b", kind: "collectionItineraries" },
    { id: "col-b", kind: "collectionSpecification" },
  ]);
});

test("studio.itinerary.create leaves the create ok:true when an attach fails, reporting the failed id", async () => {
  const bus = studioToolBus();
  const viewer = fakeViewer();
  viewer.setUserId("user-7");
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache(), { viewer });

  // The first attach rejects, the second resolves: a failed attach must not fail
  // or roll back the create, and the failed id surfaces in the result data.
  apiSpies.addItineraryToCollection
    .mockRejectedValueOnce(new Error("collection 403"))
    .mockResolvedValueOnce(undefined);

  const result = await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    collectionIds: ["col-fail", "col-ok"],
    name: "Chamonix loop",
  });

  expect(result).toMatchObject({
    data: { failedCollectionIds: ["col-fail"], itineraryId: "itin-new" },
    ok: true,
  });
  // The itinerary still lands active despite the partial attach failure.
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-new");
});

test("studio.itinerary.create attaches nothing when no collections are chosen", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });

  // An omitted collections list is a no-op: no attach call, and an empty failed list.
  expect(result).toMatchObject({ data: { failedCollectionIds: [] }, ok: true });
  expect(apiSpies.addItineraryToCollection).not.toHaveBeenCalled();
});

/** heldCreate holds the next itinerary create until `land` answers it. */
const heldCreate = () => {
  let land: () => void = () => undefined;
  apiSpies.createItinerary.mockImplementationOnce(
    (_client, params) =>
      new Promise((resolve) => {
        land = () => resolve({ id: "itin-new", name: params.name, segments: [], waypoints: [] });
      }),
  );

  return { land: () => land() };
};

test("a begin dispatched while studio.itinerary.create is out is refused with edit-in-progress: create, and the created itinerary takes the editor", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  const { land } = heldCreate();

  const creating = bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });
  await vi.waitFor(() => expect(apiSpies.createItinerary).toHaveBeenCalledOnce());
  // The reader reaches for a segment of the itinerary they have open while the create is out.
  const begun = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#ff0000",
    mode: "linestring",
    segmentId: "seg-a",
  });
  land();
  const result = await creating;

  // The create holds the editor for the span of its request, so nothing is armed under it.
  expect(begun).toEqual({
    code: "edit-in-progress",
    error: "edit-in-progress: create",
    ok: false,
  });
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(result).toEqual({
    data: { failedCollectionIds: [], itineraryId: "itin-new" },
    ok: true,
    summary: "Created itinerary “Chamonix loop”.",
  });
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-new");
  // The hold ends with the request.
  expect(ctx.ui.getState().editorReservation).toBeNull();
});

test("a second studio.itinerary.create sent while the first is out is refused and creates nothing", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  const { land } = heldCreate();

  const first = bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });
  await vi.waitFor(() => expect(apiSpies.createItinerary).toHaveBeenCalledOnce());
  const second = await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });
  land();
  await first;

  expect(second).toMatchObject({ code: "edit-in-progress", error: "edit-in-progress: create" });
  expect(apiSpies.createItinerary).toHaveBeenCalledOnce();
});

test("studio.itinerary.create releases the editor when its request fails", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  apiSpies.createItinerary.mockRejectedValueOnce(new Error("the server is down"));

  const result = await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });

  expect(result.ok).toBe(false);
  expect(ctx.ui.getState().editorReservation).toBeNull();
});

test("studio.itinerary.create puts the itinerary it created in the editor", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().select({ id: "seg-a", kind: "segment" });

  const result = await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });

  expect(result).toMatchObject({ data: { itineraryId: "itin-new" }, ok: true });
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-new");
  expect(ctx.ui.getState().selection).toBeNull();
});

test("studio.itinerary.create is refused over an armed edit, and creates nothing", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });

  // The switch `studio.itinerary.openForEdit` refuses: an itinerary opened under an armed engine
  // leaves the engine on a segment the editor does not hold.
  expect(result).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(apiSpies.createItinerary).not.toHaveBeenCalled();
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
});

test("studio.itinerary.create answers the created itinerary when the cache fails to seed its detail", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.set = () => {
    throw new Error("the entry could not be written");
  };
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  const result = await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });

  // The create has landed: reported as its failure, the form would stay open on an itinerary
  // that exists, and a retry would create a second one.
  expect(result).toMatchObject({ data: { itineraryId: "itin-new" }, ok: true });
  expect(apiSpies.createItinerary).toHaveBeenCalledOnce();
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-new");
});

/**
 * readOnlyCtx is a context whose open itinerary belongs to `organizationId`, under a host whose
 * {@link LAPSED_ORGANIZATION_ID} takes no write.
 */
const readOnlyCtx = (organizationId: string | null): StudioToolContext => {
  const ctx: StudioToolContext = {
    ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()),
    scope: hostWriteScope,
  };
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: organizationId });

  return ctx;
};

test("refuseReadOnlyItinerary refuses the open itinerary of an organization whose agreement does not include Map Studio", () => {
  expect(refuseReadOnlyItinerary(readOnlyCtx(LAPSED_ORGANIZATION_ID))).toMatchObject({
    code: "upgrade-required",
    ok: false,
  });

  // A personal itinerary and one in an organization that holds Map Studio open editable.
  expect(refuseReadOnlyItinerary(readOnlyCtx(null))).toBeNull();
  expect(refuseReadOnlyItinerary(readOnlyCtx("org-1"))).toBeNull();
});

test("refuseReadOnlyItinerary names no scope with nothing open, and none for a host that states no refusal", () => {
  const nothingOpen: StudioToolContext = {
    ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()),
    scope: hostWriteScope,
  };
  expect(refuseReadOnlyItinerary(nothingOpen)).toBeNull();

  const unscoped = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  unscoped.ui
    .getState()
    .setActiveItinerary({ ...makeItinerary(), organization_id: LAPSED_ORGANIZATION_ID });
  expect(refuseReadOnlyItinerary(unscoped)).toBeNull();
});

test("the begin verbs on a read-only itinerary refuse before anything is armed", async () => {
  const bus = studioToolBus();
  const ctx = readOnlyCtx(LAPSED_ORGANIZATION_ID);

  const segment = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#2266ff",
    mode: "linestring",
    segmentId: "seg-a",
  });
  const waypoint = await bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", {
    initialColor: "#2266ff",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "Hut",
    intent: "update",
    mode: "point",
    waypointId: "wp-a",
  });
  const split = await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  for (const result of [segment, waypoint, split]) {
    expect(result).toMatchObject({ code: "upgrade-required", ok: false });
  }
  const state = ctx.ui.getState();
  expect(state.segmentEditSession).toBeNull();
  expect(state.waypointEditSession).toBeNull();
  expect(state.segmentSplitPick).toBeNull();
});

/**
 * grantCtx is a context whose open itinerary belongs to `organizationId` and was created by
 * `user-1`, read by `me`, who holds a write role in the organizations `writableOrgIds` names. Its
 * collaboration seam and its persistence record what they are asked.
 */
const grantCtx = (organizationId: string | null, writableOrgIds: readonly string[]) => {
  const acquireLock = vi.fn(async () => ({ acquired: true }));
  const persistence = restStudioPersistence(dataStub);
  const base = makeApiCtx(["authenticated", "editor"], fakeStudioCache(), {
    api: { persistence },
  });
  const updateSegment = vi.spyOn(persistence, "updateSegment");
  const updateItinerary = vi.spyOn(persistence, "updateItinerary");
  const viewer = fakeViewer();
  viewer.setUserId("me");
  const ctx: StudioToolContext = {
    ...base,
    collab: { acquireLock, clearDraft: vi.fn(), releaseLock: vi.fn() },
    scope: { ...hostWriteScope, writable: { writableOrgIds: new Set(writableOrgIds) } },
    viewer,
  };
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: organizationId });

  return { acquireLock, ctx, updateItinerary, updateSegment };
};

test("refuseReadOnlyItinerary refuses a reader who holds no write role in the owning organization, ahead of the scope", () => {
  // The API refuses the role before the agreement, so a reader of a lapsed organization hears
  // about the role first.
  expect(refuseReadOnlyItinerary(grantCtx("org-1", []).ctx)).toMatchObject({
    code: "forbidden",
    ok: false,
  });
  expect(refuseReadOnlyItinerary(grantCtx(LAPSED_ORGANIZATION_ID, []).ctx)).toMatchObject({
    code: "forbidden",
    ok: false,
  });
  expect(
    refuseReadOnlyItinerary(grantCtx(LAPSED_ORGANIZATION_ID, [LAPSED_ORGANIZATION_ID]).ctx),
  ).toMatchObject({ code: "upgrade-required", ok: false });
});

test("refuseReadOnlyItinerary takes a writer of the owning organization, and a personal itinerary only from its author", () => {
  expect(refuseReadOnlyItinerary(grantCtx("org-1", ["org-1"]).ctx)).toBeNull();

  // `user-1` created the itinerary and `me` reads it.
  expect(refuseReadOnlyItinerary(grantCtx(null, ["org-1"]).ctx)).toMatchObject({
    code: "forbidden",
    ok: false,
  });

  const author = grantCtx(null, []);
  author.ctx.ui
    .getState()
    .setActiveItinerary({ ...makeItinerary(), created_by: { id: "me" }, organization_id: null });
  expect(refuseReadOnlyItinerary(author.ctx)).toBeNull();
});

test("a reader without a write role is refused every edit begin and proposal before a lock is asked", async () => {
  const bus = studioToolBus();
  const { acquireLock, ctx } = grantCtx("org-1", []);

  const results = [
    await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
      color: "#2266ff",
      mode: "linestring",
      segmentId: "seg-a",
    }),
    await bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", {
      initialColor: "#2266ff",
      initialIcon: "map-pin",
      initialLngLat: null,
      initialName: "Hut",
      intent: "update",
      mode: "point",
      waypointId: "wp-a",
    }),
    await bus.dispatch(ctx, "studio.itinerary.segment.splitPickBegin", {
      itineraryId: "itin-1",
      segmentId: "seg-a",
    }),
    await bus.dispatch(ctx, "studio.itinerary.segment.editPropose", {
      segmentId: "seg-a",
      vias: [
        [6.86, 45.83],
        [6.87, 45.84],
      ],
    }),
    await bus.dispatch(ctx, "studio.itinerary.waypoint.editPropose", {
      lngLat: [6.86, 45.83],
      waypointId: "wp-a",
    }),
  ];

  for (const result of results) {
    expect(result).toMatchObject({ code: "forbidden", ok: false });
  }
  expect(acquireLock).not.toHaveBeenCalled();
  const state = ctx.ui.getState();
  expect(state.segmentEditSession).toBeNull();
  expect(state.waypointEditSession).toBeNull();
  expect(state.segmentSplitPick).toBeNull();
});

test("a reader without a write role is refused a write on the open itinerary before any request", async () => {
  const bus = studioToolBus();
  const { ctx, updateItinerary, updateSegment } = grantCtx("org-1", []);
  const before = ctx.ui.getState().activeItinerary;

  const recolor = await bus.dispatch(ctx, "studio.itinerary.segment.recolor", {
    color: "#00ff00",
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });
  const rename = await bus.dispatch(ctx, "studio.itinerary.rename", {
    itineraryId: "itin-1",
    name: "Renamed",
  });

  expect(recolor).toMatchObject({ code: "forbidden", ok: false });
  expect(rename).toMatchObject({ code: "forbidden", ok: false });
  expect(updateSegment).not.toHaveBeenCalled();
  expect(updateItinerary).not.toHaveBeenCalled();
  // No optimistic patch was shown either.
  expect(ctx.ui.getState().activeItinerary).toBe(before);
});

test("a writer of the owning organization sends the write", async () => {
  const bus = studioToolBus();
  const { ctx, updateSegment } = grantCtx("org-1", ["org-1"]);
  updateSegment.mockResolvedValue(makeSegment("seg-a"));

  const recolor = await bus.dispatch(ctx, "studio.itinerary.segment.recolor", {
    color: "#00ff00",
    itineraryId: "itin-1",
    segmentId: "seg-a",
  });

  expect(recolor).toMatchObject({ ok: true });
  expect(updateSegment).toHaveBeenCalledOnce();
});

/**
 * unnamedCreateCtx is a context whose persistence answers a create as the REST adapter answers one
 * the API made and could not answer again, with nothing naming the itinerary: null. The create
 * spy records what was sent, and the map and the url are the recording doubles.
 */
const unnamedCreateCtx = () => {
  const cache = fakeStudioCache();
  const map = createMapClientSpy(vi.fn);
  const created = vi.fn(async () => null);
  const url = fakeStudioUrlSeam();
  const ctx: StudioToolContext = {
    ...makeApiCtx(["authenticated", "editor"], cache, {
      api: { persistence: { ...restStudioPersistence(dataStub), createItinerary: created } },
      map,
    }),
    url,
  };

  return { cache, created, ctx, map, url };
};

test("studio.itinerary.create the API made and nothing names is saved: ok, nothing opened, read again", async () => {
  const { cache, created, ctx, map } = unnamedCreateCtx();

  const result = await studioToolBus().dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    collectionIds: ["col-a"],
    name: "Chamonix loop",
  });

  expect(result).toMatchObject({
    data: { failedCollectionIds: ["col-a"], itineraryId: "" },
    ok: true,
    summary: expect.stringContaining("Saved the itinerary."),
  });
  // Sent once: a second create would make the itinerary twice.
  expect(created).toHaveBeenCalledTimes(1);
  // No id is left to attach it under, and nothing takes the editor.
  expect(apiSpies.addItineraryToCollection).not.toHaveBeenCalled();
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  // The listings and the tiles are read again, so it shows as soon as they answer.
  expect(cache.invalidated).toEqual([{ kind: "itineraries" }]);
  expect(map.refreshItineraryTiles).toHaveBeenCalledOnce();
  // Saved, so the surface never reads it as a refusal, a taken name least of all.
  expect(mapToolError(result, { copy: studioStrings.en.formError, resource: "itinerary" })).toBe(
    "",
  );
});

test("studio.itinerary.create the API made and nothing names closes the create surface it was saved from", async () => {
  // Left open, the form's Create would make the itinerary a second time.
  const { ctx, url } = unnamedCreateCtx();
  const bus = studioToolBus();
  await bus.dispatch(ctx, "studio.itinerary.createOpen", {});
  expect(ctx.ui.getState().openContent).toBe("create");
  expect(url.read().creating).toBe(true);

  const result = await bus.dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });

  expect(result).toMatchObject({ data: { itineraryId: "" }, ok: true });
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(url.read().creating).toBeUndefined();
  expect(url.read().itinerary_id).toBeUndefined();
});

test("studio.itinerary.create the API made and nothing names leaves a surface the reader opened since", async () => {
  // The reader left the create surface while the request was out: what they opened stays, and
  // the url keeps naming it.
  const { ctx, url } = unnamedCreateCtx();
  ctx.ui.getState().setOpenContent("import");

  const result = await studioToolBus().dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });

  expect(result).toMatchObject({ data: { itineraryId: "" }, ok: true });
  expect(ctx.ui.getState().openContent).toBe("import");
  expect(url.written).toEqual([]);
});

test("studio.itinerary.create the API made and nothing names answers ok when the listing's eviction fails", async () => {
  const { cache, ctx } = unnamedCreateCtx();
  cache.invalidate = async () => {
    throw new Error("the listing could not be read again");
  };

  const result = await studioToolBus().dispatch(ctx, "studio.itinerary.create", {
    activityId: "activity-1",
    name: "Chamonix loop",
  });

  expect(result).toMatchObject({ data: { itineraryId: "" }, ok: true });
});
