import { beforeEach, expect, test, vi } from "vitest";

import {
  collabSeamSpy,
  dataStub,
  makeApiCtx,
  makeItinerary,
} from "../../../test/editorTestHelpers.js";
import { selectAgentHandoffArmed } from "../../chrome/stores/uiStore.js";
import { teardownActiveEditSession } from "../../edit/handlers/editLock.js";
import { POI_GROUP_IDS } from "../../search/rules/poiGroups.js";
import {
  type FakeViewer,
  fakeStudioCache,
  fakeViewer,
  studioToolBus,
} from "../../testing/studio.js";
import { entitlementWithheld } from "../../viewer/rules/viewer.js";
import { waypointDraftSchema } from "../stores/waypointEdit.js";

/**
 * poisViewer is a viewer who holds `map-pois`: the points of interest a poi-pick clicks are drawn
 * for them.
 */
const poisViewer = (): FakeViewer => {
  const viewer = fakeViewer();
  viewer.setEntitlements("map-pois");

  return viewer;
};

// The waypoint authoring tools bind the REST adapter at module load, so stub
// just those fns. vi.hoisted lifts the spy holders above the hoisted
// mock factory.
const apiSpies = vi.hoisted(() => ({
  // Null is the answer of a seam that hands back no entity for what it created.
  createWaypoint: vi.fn(
    async (): Promise<{ id: string; name: string | null } | null> => ({
      id: "wp-new",
      name: "New waypoint",
    }),
  ),
  updateWaypoint: vi.fn(async () => ({ id: "wp-a", name: "wp-a" })),
}));

vi.mock("../../itinerary/handlers/restItineraries.js", async () => {
  const actual = await vi.importActual<
    typeof import("../../itinerary/handlers/restItineraries.js")
  >("../../itinerary/handlers/restItineraries.js");

  return {
    ...actual,
    createWaypoint: apiSpies.createWaypoint,
    updateWaypoint: apiSpies.updateWaypoint,
  };
});

beforeEach(() => {
  apiSpies.createWaypoint.mockClear();
  apiSpies.updateWaypoint.mockClear();
});

test("studio.itinerary.waypoint.editPropose opens a live update session seeded at the agent position WITHOUT persisting", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(
    { ...ctx, origin: "agent" as const },
    "studio.itinerary.waypoint.editPropose",
    { lngLat: [7, 46], waypointId: "wp-a" },
  );

  expect(result.ok).toBe(true);

  // The session opened as an `update` intent in `point` mode, seeded at the
  // agent's coordinate.
  const session = ctx.ui.getState().waypointEditSession;
  expect(session).toMatchObject({
    draft: { lngLat: [7, 46] },
    intent: "update",
    mode: "point",
    waypointId: "wp-a",
  });

  // Hand-off, not persist: no write fired, no commit ran, the engine is armed.
  expect(apiSpies.updateWaypoint).not.toHaveBeenCalled();
  expect(apiSpies.createWaypoint).not.toHaveBeenCalled();
  expect(ctx.map?.endWaypointEdit).not.toHaveBeenCalled();

  // The hand-off is named, so Save and the editing keymap stay live on this waypoint while the run
  // carries on: the segment twin of the same carve-out.
  expect(ctx.ui.getState().agentHandoff).toEqual({ id: "wp-a", kind: "waypoint" });
  expect(selectAgentHandoffArmed(ctx.ui.getState())).toBe(true);
});

test("tearing the session down drops the named hand-off", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  await bus.dispatch(
    { ...ctx, origin: "agent" as const },
    "studio.itinerary.waypoint.editPropose",
    { lngLat: [7, 46], waypointId: "wp-a" },
  );
  expect(ctx.ui.getState().agentHandoff).not.toBeNull();

  // Every leave site (a sidenav back, an itinerary switch, a router exit) routes through
  // the shared teardown, so that is where the slot is honest about the draft being gone.
  teardownActiveEditSession(ctx);

  expect(ctx.ui.getState().agentHandoff).toBeNull();
  expect(selectAgentHandoffArmed(ctx.ui.getState())).toBe(false);
});

test("studio.itinerary.waypoint.editPropose names the hand-off on a human pick too", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  // The segment twin carries the reasoning: a propose on the plain studio context still
  // hands the draft to the user, so it still needs the carve-out that keeps Save reachable
  // while the run started by that same gesture is in flight.
  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editPropose", {
    lngLat: [7, 46],
    waypointId: "wp-a",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().waypointEditSession?.waypointId).toBe("wp-a");
  expect(ctx.ui.getState().agentHandoff).toEqual({ id: "wp-a", kind: "waypoint" });
  expect(selectAgentHandoffArmed(ctx.ui.getState())).toBe(true);
});

test("studio.itinerary.waypoint.editPropose re-proposal on the same waypoint re-seeds the live marker and updates the session", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  // First proposal: opens the session. Nothing was armed, so the editing hook (not the tool) arms
  // the engine from the fresh session, with no explicit re-seed.
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editPropose", {
    lngLat: [7, 46],
    waypointId: "wp-a",
  });
  expect(ctx.map?.reseedWaypointEdit).not.toHaveBeenCalled();
  expect(ctx.ui.getState().waypointEditSession?.draft.lngLat).toEqual([7, 46]);

  // Second proposal on the SAME waypoint: the session is already armed, so the store
  // re-begin updates the draft AND the tool re-seeds the live marker explicitly. The
  // hook keys its arming effect on the session identity (waypoint id + mode) and
  // holds the seed out of its deps, so it will not re-arm on the position change.
  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editPropose", {
    lngLat: [8, 47],
    waypointId: "wp-a",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().waypointEditSession?.draft.lngLat).toEqual([8, 47]);
  expect(ctx.map?.reseedWaypointEdit).toHaveBeenCalledTimes(1);
  expect(ctx.map?.reseedWaypointEdit).toHaveBeenCalledWith([8, 47]);
});

test("studio.itinerary.waypoint.editPropose refuses an unknown waypoint", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editPropose", {
    lngLat: [7, 46],
    waypointId: "wp-missing",
  });

  // The code is the refusal's one route to a reader: without it the surface says only that
  // something went wrong.
  expect(result).toMatchObject({ code: "not-found", ok: false });
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
});

test("studio.itinerary.waypoint.editPropose takes the collab lock before arming, so a peer cannot open a competing draft", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy({ acquired: true });
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editPropose", {
    lngLat: [7, 46],
    waypointId: "wp-a",
  });

  expect(result.ok).toBe(true);
  // The agent's hand-off is a real live edit of a shared entity, so it claims the same soft-lock
  // the human editBegin does: the lock is what blocks a peer, and without it two drafts race to a
  // revision conflict on save.
  expect(collab.acquireLock).toHaveBeenCalledWith({ id: "wp-a", kind: "waypoint" });
  expect(ctx.ui.getState().waypointEditSession?.waypointId).toBe("wp-a");
});

test("studio.itinerary.waypoint.editPropose refuses without arming when a peer already holds the waypoint", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy({ acquired: false, holderId: "peer-3" });
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editPropose", {
    lngLat: [7, 46],
    waypointId: "wp-a",
  });

  expect(result).toEqual({ code: "collab-locked", error: "collab-locked: peer-3", ok: false });
  // The lock was refused, so nothing armed and the map was never reseeded.
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(ctx.map?.reseedWaypointEdit).not.toHaveBeenCalled();
});

test("studio.itinerary.waypoint.editPropose rejects with edit-in-progress when a segment session is already armed", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editPropose", {
    lngLat: [7, 46],
    waypointId: "wp-a",
  });

  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.error).toMatch(/edit-in-progress/);
  }
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
});

test("studio.itinerary.waypoint.recolor patches the open itinerary and writes the new color through", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.recolor", {
    color: "#fa5252",
    itineraryId: "itin-1",
    waypointId: "wp-a",
  });

  expect(result.ok).toBe(true);
  const waypoint = ctx.ui.getState().activeItinerary?.waypoints.find((w) => w.id === "wp-a");
  expect(waypoint?.color).toBe("#fa5252");
  expect(apiSpies.updateWaypoint).toHaveBeenCalledWith(dataStub, "itin-1", "wp-a", {
    color: "#fa5252",
  });
});

test("studio.itinerary.waypoint.recolor rejects a non-hex color at the bus boundary", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.recolor", {
    color: "not-a-hex",
    itineraryId: "itin-1",
    waypointId: "wp-a",
  });

  expect(result).toMatchObject({ ok: false });
  expect(apiSpies.updateWaypoint).not.toHaveBeenCalled();
});

test("studio.itinerary.waypoint.setIcon patches the open itinerary and writes the new icon through", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.setIcon", {
    icon: "droplet",
    itineraryId: "itin-1",
    waypointId: "wp-a",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeItinerary?.waypoints.find((w) => w.id === "wp-a")?.icon).toBe(
    "droplet",
  );
  expect(apiSpies.updateWaypoint).toHaveBeenCalledWith(dataStub, "itin-1", "wp-a", {
    icon: "droplet",
  });
});

test("studio.itinerary.waypoint.setIcon rejects an endpoint glyph at the bus boundary", async () => {
  // The auto-emitted flag-start / flag-end endpoints are reserved for the
  // itinerary's head and tail markers; a user-supplied icon must come from the
  // narrower vocabulary userWaypointIconSchema validates.
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.setIcon", {
    icon: "flag-start",
    itineraryId: "itin-1",
    waypointId: "wp-a",
  });

  expect(result).toMatchObject({ ok: false });
  expect(apiSpies.updateWaypoint).not.toHaveBeenCalled();
});

test("studio.itinerary.waypoint.editBegin opens a create session with the supplied initial draft", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", {
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });

  expect(result.ok).toBe(true);
  const session = ctx.ui.getState().waypointEditSession;
  expect(session).toMatchObject({
    draft: { color: "#1971c2", icon: "map-pin", lngLat: null, name: "", poiSeed: null },
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });
});

test("studio.itinerary.waypoint.editBegin is refused by a collab lock a peer holds, leaving the session unarmed", async () => {
  const bus = studioToolBus();
  const collab = {
    acquireLock: vi.fn(async () => ({ acquired: false, holderId: "peer-1" })),
    clearDraft: vi.fn(),
    releaseLock: vi.fn(async () => {}),
  };
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", {
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });

  expect(result).toEqual({ code: "collab-locked", error: "collab-locked: peer-1", ok: false });
  expect(collab.acquireLock).toHaveBeenCalledWith({ id: "wp-new", kind: "waypoint" });
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
});

test("studio.itinerary.waypoint.editCancel releases the collab lock and clears the draft", async () => {
  const bus = studioToolBus();
  const collab = {
    acquireLock: vi.fn(async () => ({ acquired: true })),
    clearDraft: vi.fn(),
    releaseLock: vi.fn(async () => {}),
  };
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wp-a",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCancel", {});

  expect(result.ok).toBe(true);
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "wp-a", kind: "waypoint" });
  expect(collab.clearDraft).toHaveBeenCalledWith({ id: "wp-a", kind: "waypoint" });
});

test("studio.itinerary.waypoint.editBegin captures the activeEnrichments snapshot so commit/cancel restore the pre-session set", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  // Clear the seeded POIs source, then pre-enable hillshade so the snapshot
  // captures exactly the slug this test sets.
  ctx.ui.getState().setAllPoiGroups(false);
  ctx.ui.getState().setEnrichment("hillshade", true);

  await bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", {
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    // A point pick so the snapshot is read without the pick-from-POI reveal
    // mutating the POI view first.
    mode: "point",
    waypointId: "wp-new",
  });

  const session = ctx.ui.getState().waypointEditSession;
  expect(session?.enrichmentSnapshot).toEqual(["hillshade"]);
});

test("studio.itinerary.waypoint.editBegin captures the activePoiGroups snapshot for restore", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setPoiGroups(["water", "parking"]);

  await bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", {
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    // A point pick (not poi-pick) so the snapshot is captured without the
    // pick-from-POI reveal mutating the set first.
    mode: "point",
    waypointId: "wp-new",
  });

  expect(ctx.ui.getState().waypointEditSession?.poiGroupSnapshot).toEqual(["water", "parking"]);
});

test("studio.itinerary.waypoint.editBegin poi-pick with no group visible reveals every group", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache(), {
    viewer: poisViewer(),
  });
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setAllPoiGroups(false);

  await bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", {
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "poi-pick",
    waypointId: "wp-new",
  });

  // Nothing was visible, so the pick reveals every group (and the snapshot held
  // the empty set, so a close restores the hidden state).
  expect(ctx.ui.getState().activePoiGroups).toEqual([...POI_GROUP_IDS]);
  expect(ctx.ui.getState().waypointEditSession?.poiGroupSnapshot).toEqual([]);
});

test("studio.itinerary.waypoint.editBegin poi-pick with some groups bumps the filter notice and leaves the set alone", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache(), {
    viewer: poisViewer(),
  });
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setPoiGroups(["water"]);
  const noticeBefore = ctx.ui.getState().poiFilterNoticeNonce;

  await bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", {
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "poi-pick",
    waypointId: "wp-new",
  });

  // Some POIs are hidden by the user's filter, so the notice fires and the
  // user's filter is left untouched (a desired POI may be hidden).
  expect(ctx.ui.getState().poiFilterNoticeNonce).toBe(noticeBefore + 1);
  expect(ctx.ui.getState().activePoiGroups).toEqual(["water"]);
});

test("studio.itinerary.waypoint.editBegin poi-pick with every group visible leaves the set unchanged and fires no notice", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache(), {
    viewer: poisViewer(),
  });
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setAllPoiGroups(true);
  const noticeBefore = ctx.ui.getState().poiFilterNoticeNonce;

  await bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", {
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "poi-pick",
    waypointId: "wp-new",
  });

  // Everything is already clickable, so nothing changes and no notice fires.
  expect(ctx.ui.getState().activePoiGroups).toEqual([...POI_GROUP_IDS]);
  expect(ctx.ui.getState().poiFilterNoticeNonce).toBe(noticeBefore);
});

test("studio.itinerary.waypoint.editBegin refuses a poi-pick to a viewer who does not hold map-pois, and opens a point drop", async () => {
  // The map draws no point of interest for this viewer: a pick would arm over nothing to click.
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setAllPoiGroups(false);
  const begin = {
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    waypointId: "wp-new",
  } as const;

  const refused = await bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", {
    ...begin,
    mode: "poi-pick",
  });

  expect(refused).toEqual(entitlementWithheld("map-pois"));
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(ctx.ui.getState().activePoiGroups).toEqual([]);

  const opened = await bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", {
    ...begin,
    mode: "point",
  });

  expect(opened.ok).toBe(true);
  expect(ctx.ui.getState().waypointEditSession?.mode).toBe("point");
});

test("studio.itinerary.waypoint.editBegin rejects with edit-in-progress when a segment session is already armed (mutual exclusion)", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", {
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });

  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.error).toMatch(/edit-in-progress/);
  }
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
});

test("studio.itinerary.waypoint.editBegin rejects with edit-in-progress when a different waypoint session is already armed", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wp-other",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", {
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });

  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.error).toMatch(/edit-in-progress/);
  }
});

test("studio.itinerary.waypoint.editCommit persists a create draft, tears the engine down, and clears the session", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: [6, 45],
    initialName: "Trailhead",
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
    itineraryId: "itin-1",
    waypointId: "wp-new",
  });

  expect(result.ok).toBe(true);
  expect(apiSpies.createWaypoint).toHaveBeenCalledWith(dataStub, "itin-1", {
    color: "#1971c2",
    geojson: { coordinates: [6, 45], type: "Point" },
    icon: "map-pin",
    mode: "point",
    name: "Trailhead",
    position: 0,
  });
  // The tool path is the SOLE engine disposer: exactly one endWaypointEdit, no second teardown from
  // the editing driver.
  expect(ctx.map?.endWaypointEdit).toHaveBeenCalledTimes(1);
  // The tile bust runs post-teardown on the settled frame (NOT the sync variant,
  // which would land mid-render) and after endWaypointEdit, so the new waypoint
  // paints and the stale copy at the old position is evicted without a pan/zoom.
  const refresh = ctx.map?.refreshItineraryTilesWhenSettled;
  const end = ctx.map?.endWaypointEdit;
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(ctx.map?.refreshItineraryTiles).not.toHaveBeenCalled();
  if (refresh && end) {
    const refreshOrder = vi.mocked(refresh).mock.invocationCallOrder[0] ?? 0;
    const endOrder = vi.mocked(end).mock.invocationCallOrder[0] ?? 0;
    expect(refreshOrder).toBeGreaterThan(endOrder);
  }
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
});

test("studio.itinerary.waypoint.editCommit persists an update via PUT when the session's intent is `update`", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#fa5252",
    initialIcon: "droplet",
    initialLngLat: [6.5, 45.5],
    initialName: "Spring",
    intent: "update",
    mode: "point",
    waypointId: "wp-a",
  });

  await bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
    itineraryId: "itin-1",
    waypointId: "wp-a",
  });

  expect(apiSpies.updateWaypoint).toHaveBeenCalledWith(dataStub, "itin-1", "wp-a", {
    color: "#fa5252",
    geojson: { coordinates: [6.5, 45.5], type: "Point" },
    icon: "droplet",
    name: "Spring",
  });
  expect(apiSpies.createWaypoint).not.toHaveBeenCalled();
});

test("studio.itinerary.waypoint.editCommit fails fast when the draft has no position (the Save button gates this client-side too)", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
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

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
    itineraryId: "itin-1",
    waypointId: "wp-new",
  });

  // A draft with no position is a draft the save cannot take as it stands, which is what
  // `invalid-input` tells a reader.
  expect(result).toMatchObject({ code: "invalid-input", ok: false });
  expect(apiSpies.createWaypoint).not.toHaveBeenCalled();
  // The session stays open so the user can drop a point and retry.
  expect(ctx.ui.getState().waypointEditSession).not.toBeNull();
});

test("studio.itinerary.waypoint.editCommit refuses to create a point of interest with no name, keeping the session open", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache(), {
    viewer: poisViewer(),
  });
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "hut",
    initialLngLat: [6, 45],
    initialName: "   ",
    intent: "create",
    mode: "poi-pick",
    waypointId: "wp-new",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
    itineraryId: "itin-1",
    waypointId: "wp-new",
  });

  // A point of interest always carries a name, so the studio refuses before the API would,
  // and the session stays open for the user to name it.
  expect(result.ok ? null : result.code).toBe("invalid-input");
  expect(apiSpies.createWaypoint).not.toHaveBeenCalled();
  expect(ctx.ui.getState().waypointEditSession).not.toBeNull();
});

test("studio.itinerary.waypoint.editCommit creates a plain point unnamed, with its icon", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "droplet",
    initialLngLat: [6, 45],
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
    itineraryId: "itin-1",
    waypointId: "wp-new",
  });

  // A point may be unnamed, and says so by leaving the name out; its icon still rides.
  expect(result.ok).toBe(true);
  expect(apiSpies.createWaypoint).toHaveBeenCalledWith(dataStub, "itin-1", {
    color: "#1971c2",
    geojson: { coordinates: [6, 45], type: "Point" },
    icon: "droplet",
    mode: "point",
    position: 0,
  });
});

test("studio.itinerary.waypoint.editCommit restores the activeEnrichments snapshot so the POIs overlay turns back off if the session enabled it", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache(), {
    viewer: poisViewer(),
  });
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  // Clear every POI group so the session starts from a slate with no POIs
  // source; the begin snapshot then captures the empty set.
  ctx.ui.getState().setAllPoiGroups(false);
  // Begin a poi-pick session, then simulate the layers hook revealing every POI
  // group so the user can see the features (the source comes back on). A point of
  // interest is created with a name, so the draft carries one.
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: [6, 45],
    initialName: "Refuge du Fioux",
    intent: "create",
    mode: "poi-pick",
    waypointId: "wp-new",
  });
  ctx.ui.getState().setAllPoiGroups(true);

  await bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
    itineraryId: "itin-1",
    waypointId: "wp-new",
  });

  // The session revealed every POI group, but the begin snapshot held none: commit restores the
  // pre-session POI view exactly, so the source is off and no group is visible.
  expect(ctx.ui.getState().activePoiGroups).toEqual([]);
  expect(ctx.ui.getState().activeEnrichments).toEqual([]);
});

test("studio.itinerary.waypoint.editCancel restores the snapshot, clears the session, and tears the engine down", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache(), {
    viewer: poisViewer(),
  });
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  // Start from a slate with no POIs source so the begin snapshot captures the
  // empty set; the session then reveals every group.
  ctx.ui.getState().setAllPoiGroups(false);
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "poi-pick",
    waypointId: "wp-new",
  });
  ctx.ui.getState().setAllPoiGroups(true);

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCancel", {});

  expect(result.ok).toBe(true);
  // The tool path is the SOLE engine disposer: exactly one endWaypointEdit, no second teardown from
  // the editing driver.
  expect(ctx.map?.endWaypointEdit).toHaveBeenCalledTimes(1);
  // The tile bust runs AFTER the edit teardown so the current-zoom tile repaints the persisted
  // waypoints (the same settled-frame ordering the commit path holds), restoring the saved marker
  // set the cancelled session was editing over.
  const refresh = ctx.map?.refreshItineraryTilesWhenSettled;
  const end = ctx.map?.endWaypointEdit;
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(ctx.map?.refreshItineraryTiles).not.toHaveBeenCalled();
  if (refresh && end) {
    const refreshOrder = vi.mocked(refresh).mock.invocationCallOrder[0] ?? 0;
    const endOrder = vi.mocked(end).mock.invocationCallOrder[0] ?? 0;
    expect(refreshOrder).toBeGreaterThan(endOrder);
  }
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  // Cancel restores the pre-session POI view: the revealed groups roll back and
  // the source turns off.
  expect(ctx.ui.getState().activePoiGroups).toEqual([]);
  expect(ctx.ui.getState().activeEnrichments).toEqual([]);
});

test("studio.itinerary.waypoint.editCancel preserves the active itinerary so the sidenav list still carries it after the back-button discard", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);
  const itinerary = makeItinerary();
  ctx.ui.getState().setActiveItinerary(itinerary);
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });

  await bus.dispatch(ctx, "studio.itinerary.waypoint.editCancel", {});

  // Same invariant as the segment family: the cancel ends the edit but the
  // itinerary stays in the active slot, so the sidenav and the map keep the
  // parent itinerary visible after the modal proceeds.
  expect(ctx.ui.getState().activeItinerary?.id).toBe(itinerary.id);
  expect(cache.invalidated).not.toContainEqual({ kind: "itineraries" });
});

test("studio.itinerary.waypoint.editCancel of an update leaves on the itinerary what a refetch brought while the edit was open", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  const itinerary = makeItinerary();
  ctx.ui.getState().setActiveItinerary(itinerary);
  const saved = itinerary.waypoints[0];
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: [6, 45],
    initialName: saved?.name ?? "",
    intent: "update",
    mode: "point",
    waypointId: "wp-a",
  });
  // A collaborator's rename and move reach the editor with a refetch while the edit is open.
  const refetched = {
    ...itinerary,
    revision: itinerary.revision + 1,
    waypoints: itinerary.waypoints.map((waypoint) =>
      waypoint.id === "wp-a"
        ? {
            ...waypoint,
            geojson: { coordinates: [7, 46], type: "Point" as const },
            name: "Spring",
          }
        : waypoint,
    ),
  };
  ctx.ui.getState().setActiveItinerary(refetched);

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCancel", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  // The draft wrote nothing onto the itinerary, so the cancel has nothing to put back.
  expect(ctx.ui.getState().activeItinerary).toBe(refetched);
});

test("studio.itinerary.waypoint.editCancel of a NEW itinerary's first waypoint leaves the optimistic itinerary in the active slot", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeApiCtx(["authenticated", "editor"], cache);

  const fresh = makeItinerary();
  ctx.ui.getState().setActiveItinerary(fresh);
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });

  await bus.dispatch(ctx, "studio.itinerary.waypoint.editCancel", {});

  expect(ctx.ui.getState().activeItinerary?.id).toBe(fresh.id);
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
});

test("studio.itinerary.waypoint.editSetIcon mutates the draft and re-styles the rendered draft live", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: [6, 45],
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });

  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetIcon", {
    icon: "droplet",
    waypointId: "wp-new",
  });

  expect(ctx.ui.getState().waypointEditSession?.draft.icon).toBe("droplet");
  expect(ctx.map?.setWaypointDraftStyle).toHaveBeenCalledWith({
    color: "#1971c2",
    icon: "droplet",
  });
});

test("studio.itinerary.waypoint.editSetColor mutates the draft and re-styles the rendered draft live", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: [6, 45],
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });

  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetColor", {
    color: "#e8590c",
    waypointId: "wp-new",
  });

  expect(ctx.ui.getState().waypointEditSession?.draft.color).toBe("#e8590c");
  expect(ctx.map?.setWaypointDraftStyle).toHaveBeenCalledWith({
    color: "#e8590c",
    icon: "map-pin",
  });
});

test("studio.itinerary.waypoint.editSetName mutates the draft and no map seam, since the marker carries no label", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: [6, 45],
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });

  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetName", {
    name: "Trailhead",
    waypointId: "wp-new",
  });

  expect(ctx.ui.getState().waypointEditSession?.draft.name).toBe("Trailhead");
  // The draft marker shows icon + color, not name: no style call.
  expect(ctx.map?.setWaypointDraftStyle).not.toHaveBeenCalled();
});

test("studio.itinerary.waypoint.editSetName holds the draft name to 2 to 30 characters", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: [6, 45],
    initialName: "Trailhead",
    intent: "update",
    mode: "point",
    waypointId: "wp-a",
  });

  // The rule every waypoint name follows on the wire, so a draft never holds one the save
  // would have refused.
  const short = await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetName", {
    name: " T ",
    waypointId: "wp-a",
  });

  expect(short.ok ? null : short.code).toBe("invalid-input");
  expect(ctx.ui.getState().waypointEditSession?.draft.name).toBe("Trailhead");
});

test("studio.itinerary.waypoint.editSetPosition updates the coordinate only when no POI seed is carried (point mode)", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "Custom",
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });

  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetPosition", {
    lngLat: [6.5, 45.5],
    poiSeed: null,
    waypointId: "wp-new",
  });

  const session = ctx.ui.getState().waypointEditSession;
  expect(session?.draft.lngLat).toEqual([6.5, 45.5]);
  // The icon, color, and name stay untouched in point mode.
  expect(session?.draft.icon).toBe("map-pin");
  expect(session?.draft.color).toBe("#1971c2");
  expect(session?.draft.name).toBe("Custom");
});

test("studio.itinerary.waypoint.editSetPosition re-seeds the draft from the POI category contract (last POI wins)", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache(), {
    viewer: poisViewer(),
  });
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "poi-pick",
    waypointId: "wp-new",
  });

  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetPosition", {
    lngLat: [6.5, 45.5],
    poiSeed: {
      category: "WATER_SOURCE",
      name: "Source des Marmottes",
      sourceFeatureId: "omt-water-1",
    },
    waypointId: "wp-new",
  });

  const session = ctx.ui.getState().waypointEditSession;
  // WATER_SOURCE: droplet @ #2196f3 (mirrors the tile-overlay contract). The picked POI's display
  // name lands on the draft too: last POI wins.
  expect(session?.draft).toMatchObject({
    color: "#2196f3",
    icon: "droplet",
    lngLat: [6.5, 45.5],
    name: "Source des Marmottes",
    poiSeed: {
      category: "WATER_SOURCE",
      name: "Source des Marmottes",
      sourceFeatureId: "omt-water-1",
    },
  });
  // The live re-style runs so the rendered draft picks up the new icon + color.
  expect(ctx.map?.setWaypointDraftStyle).toHaveBeenCalledWith({
    color: "#2196f3",
    icon: "droplet",
  });
});

test("studio.itinerary.waypoint.editSetPosition keeps the previous icon when a POI category's canonical glyph is outside the user vocabulary", async () => {
  // PEAK's canonical sprite is "mountain", which is not in the WaypointIcon
  // enum. The handler keeps the previous draft icon rather than failing the
  // mutation; the color and the position still ride through.
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache(), {
    viewer: poisViewer(),
  });
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "poi-pick",
    waypointId: "wp-new",
  });

  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetPosition", {
    lngLat: [6.5, 45.5],
    poiSeed: { category: "PEAK", name: null, sourceFeatureId: null },
    waypointId: "wp-new",
  });

  const session = ctx.ui.getState().waypointEditSession;
  // A tile carrying no name still re-seeds; the draft name falls back to an
  // empty string so the side panel shows a clean input.
  expect(session?.draft).toMatchObject({
    color: "#5d4037",
    icon: "map-pin",
    lngLat: [6.5, 45.5],
    name: "",
    poiSeed: { category: "PEAK", name: null, sourceFeatureId: null },
  });
});

test("studio.itinerary.waypoint.editSetPosition accepts the lodging/health categories the schema once dropped", async () => {
  // ACCOMMODATION / CARAVAN_SITE / HOSPITAL are pickable (the lodging + health POI
  // groups render them) and the poi-pick engine emits them via omtCategoryToPoiEnum,
  // so the bus must accept them. Deriving the accepted set from poiCategoryStyles
  // keeps it in lockstep with the styled set. ACCOMMODATION re-seeds building-2 @
  // #7b1fa2.
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache(), {
    viewer: poisViewer(),
  });
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "poi-pick",
    waypointId: "wp-new",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetPosition", {
    lngLat: [6.5, 45.5],
    poiSeed: { category: "ACCOMMODATION", name: "Refuge", sourceFeatureId: null },
    waypointId: "wp-new",
  });

  expect(result).toMatchObject({ ok: true });
  expect(ctx.ui.getState().waypointEditSession?.draft).toMatchObject({
    color: "#7b1fa2",
    icon: "apartment-building",
    name: "Refuge",
  });
});

test("studio.itinerary.waypoint.editSetPosition rejects an unknown POI category at the bus boundary", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache(), {
    viewer: poisViewer(),
  });
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "poi-pick",
    waypointId: "wp-new",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetPosition", {
    lngLat: [6.5, 45.5],
    poiSeed: { category: "NOT_A_REAL_CATEGORY", name: null, sourceFeatureId: null },
    waypointId: "wp-new",
  });

  expect(result).toMatchObject({ ok: false });
});

test("studio.itinerary.waypoint.create persists a waypoint in one shot without opening a session", async () => {
  // The one-tap right-click add: it never opens a waypointEditSession (so the
  // interactive map engine never arms), it just shapes the commit payload and
  // writes through the sink.
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.create", {
    color: "#2196f3",
    icon: "droplet",
    itineraryId: "itin-1",
    lngLat: [6.5, 45.5],
    mode: "poi",
    name: "Fontaine",
  });

  expect(result).toMatchObject({ ok: true });
  // No authoring session was ever opened.
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  // The one-shot create refreshes through the settled-frame variant (one seam for
  // the whole waypoint write surface), not the sync bust, so the new waypoint
  // paints on the next settled frame without a pan/zoom.
  expect(ctx.map?.refreshItineraryTilesWhenSettled).toHaveBeenCalledTimes(1);
  expect(ctx.map?.refreshItineraryTiles).not.toHaveBeenCalled();
});

test("studio.itinerary.waypoint.create refuses a point of interest with no name, or an invalid one on any waypoint", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  const base = {
    color: "#2196f3",
    icon: "droplet" as const,
    itineraryId: "itin-1",
    lngLat: [6.5, 45.5] as [number, number],
  };

  // A poi is never unnamed, and any name given is 2 to 30 characters once trimmed.
  const unnamedPoi = await bus.dispatch(ctx, "studio.itinerary.waypoint.create", {
    ...base,
    mode: "poi",
    name: "  ",
  });
  const shortPoint = await bus.dispatch(ctx, "studio.itinerary.waypoint.create", {
    ...base,
    mode: "point",
    name: "F",
  });

  expect(unnamedPoi.ok ? null : unnamedPoi.code).toBe("invalid-input");
  expect(shortPoint.ok ? null : shortPoint.code).toBe("invalid-input");
  expect(apiSpies.createWaypoint).not.toHaveBeenCalled();

  // An unnamed point is accepted, and its name is left out of the write.
  const unnamedPoint = await bus.dispatch(ctx, "studio.itinerary.waypoint.create", {
    ...base,
    mode: "point",
    name: "",
  });
  expect(unnamedPoint.ok).toBe(true);
  expect(apiSpies.createWaypoint).toHaveBeenCalledWith(
    dataStub,
    "itin-1",
    expect.not.objectContaining({ name: expect.anything() }),
  );
});

test("studio.itinerary.waypoint.editUndo + editRedo step the draft history and re-apply through applyWaypointDraft", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: [6, 45],
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: "wp-new",
  });
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetIcon", {
    icon: "droplet",
    waypointId: "wp-new",
  });

  const undo = await bus.dispatch(ctx, "studio.itinerary.waypoint.editUndo", {});
  expect(undo.ok).toBe(true);
  expect(ctx.ui.getState().waypointEditSession?.draft.icon).toBe("map-pin");
  expect(ctx.map?.applyWaypointDraft).toHaveBeenLastCalledWith({
    color: "#1971c2",
    icon: "map-pin",
    lngLat: [6, 45],
  });

  const redo = await bus.dispatch(ctx, "studio.itinerary.waypoint.editRedo", {});
  expect(redo.ok).toBe(true);
  expect(ctx.ui.getState().waypointEditSession?.draft.icon).toBe("droplet");
  expect(ctx.map?.applyWaypointDraft).toHaveBeenLastCalledWith({
    color: "#1971c2",
    icon: "droplet",
    lngLat: [6, 45],
  });
});

test("an undo back past a create's first placement takes the marker off the map, and a redo puts it back", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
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
  ctx.ui.getState().pushWaypointDraft({
    color: "#1971c2",
    icon: "map-pin",
    lngLat: [6, 45],
    name: "",
    poiSeed: null,
  });

  await bus.dispatch(ctx, "studio.itinerary.waypoint.editUndo", {});

  // The store holds nothing placed, and so does the map: no marker is left standing where the
  // undone placement was.
  expect(ctx.ui.getState().waypointEditSession?.draft.lngLat).toBeNull();
  expect(ctx.map?.clearWaypointDraft).toHaveBeenCalledTimes(1);

  await bus.dispatch(ctx, "studio.itinerary.waypoint.editRedo", {});
  expect(ctx.map?.applyWaypointDraft).toHaveBeenLastCalledWith({
    color: "#1971c2",
    icon: "map-pin",
    lngLat: [6, 45],
  });
});

test("the waypoint authoring tools are editor-gated", async () => {
  const bus = studioToolBus();
  const viewer = makeApiCtx(["authenticated"], fakeStudioCache());

  const calls = await Promise.all([
    bus.dispatch(viewer, "studio.itinerary.waypoint.recolor", {
      color: "#fa5252",
      itineraryId: "itin-1",
      waypointId: "wp-a",
    }),
    bus.dispatch(viewer, "studio.itinerary.waypoint.setIcon", {
      icon: "droplet",
      itineraryId: "itin-1",
      waypointId: "wp-a",
    }),
    bus.dispatch(viewer, "studio.itinerary.waypoint.editBegin", {
      initialColor: "#1971c2",
      initialIcon: "map-pin",
      initialLngLat: null,
      initialName: "",
      intent: "create",
      mode: "point",
      waypointId: "wp-new",
    }),
    bus.dispatch(viewer, "studio.itinerary.waypoint.editCommit", {
      itineraryId: "itin-1",
      waypointId: "wp-new",
    }),
    bus.dispatch(viewer, "studio.itinerary.waypoint.editCancel", {}),
    bus.dispatch(viewer, "studio.itinerary.waypoint.editSetIcon", {
      icon: "droplet",
      waypointId: "wp-new",
    }),
    bus.dispatch(viewer, "studio.itinerary.waypoint.editSetColor", {
      color: "#fa5252",
      waypointId: "wp-new",
    }),
    bus.dispatch(viewer, "studio.itinerary.waypoint.editSetName", {
      name: "Trailhead",
      waypointId: "wp-new",
    }),
    bus.dispatch(viewer, "studio.itinerary.waypoint.editSetPosition", {
      lngLat: [6, 45],
      poiSeed: null,
      waypointId: "wp-new",
    }),
    bus.dispatch(viewer, "studio.itinerary.waypoint.editUndo", {}),
    bus.dispatch(viewer, "studio.itinerary.waypoint.editRedo", {}),
  ]);

  for (const result of calls) {
    expect(result).toMatchObject({ ok: false });
  }
  expect(apiSpies.updateWaypoint).not.toHaveBeenCalled();
  expect(apiSpies.createWaypoint).not.toHaveBeenCalled();
  expect(viewer.ui.getState().waypointEditSession).toBeNull();
});

test("studio.itinerary.waypoint.setDetails patches the open itinerary and writes the details through", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.setDetails", {
    amenities: ["water", "hot-meal"],
    itineraryId: "itin-1",
    waypointId: "wp-a",
  });

  expect(result.ok).toBe(true);
  expect(
    ctx.ui.getState().activeItinerary?.waypoints.find((w) => w.id === "wp-a")?.amenities,
  ).toEqual(["water", "hot-meal"]);
  expect(apiSpies.updateWaypoint).toHaveBeenCalledWith(dataStub, "itin-1", "wp-a", {
    amenities: ["water", "hot-meal"],
  });
});

test("studio.itinerary.waypoint.setDetails is a PARTIAL patch: an absent field is left alone", async () => {
  // Setting a cut-off must not clear the services. Every key given replaces its stored value
  // whole; a key absent from the patch never reaches the write at all.
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setWaypointDetails("wp-a", { amenities: ["water"] });

  await bus.dispatch(ctx, "studio.itinerary.waypoint.setDetails", {
    description: "Half-board, book ahead.",
    itineraryId: "itin-1",
    waypointId: "wp-a",
  });

  const waypoint = ctx.ui.getState().activeItinerary?.waypoints.find((w) => w.id === "wp-a");

  expect(waypoint?.amenities).toEqual(["water"]);
  expect(waypoint?.description).toBe("Half-board, book ahead.");
  expect(apiSpies.updateWaypoint).toHaveBeenLastCalledWith(dataStub, "itin-1", "wp-a", {
    description: "Half-board, book ahead.",
  });
});

test("studio.itinerary.waypoint.setDetails clears a list to empty rather than to null", async () => {
  // The wire spells "clear" as an explicit null, and a STORED waypoint's amenities is never null:
  // the schema promises []. The optimistic patch has to land on the legal state, or the row
  // flickers from an impossible one to a legal one when the refetch arrives.
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setWaypointDetails("wp-a", { amenities: ["water"] });

  await bus.dispatch(ctx, "studio.itinerary.waypoint.setDetails", {
    amenities: null,
    itineraryId: "itin-1",
    waypointId: "wp-a",
  });

  expect(
    ctx.ui.getState().activeItinerary?.waypoints.find((w) => w.id === "wp-a")?.amenities,
  ).toEqual([]);
  expect(apiSpies.updateWaypoint).toHaveBeenLastCalledWith(dataStub, "itin-1", "wp-a", {
    amenities: null,
  });
});

test("studio.itinerary.waypoint.setDetails converts a cut-off instant to the Date the client takes", async () => {
  // The contract takes an RFC 3339 string because that is what a form produces and what an
  // agent writes; the REST client takes a Date, because it parses `date-time` on the way back.
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  await bus.dispatch(ctx, "studio.itinerary.waypoint.setDetails", {
    itineraryId: "itin-1",
    timing: {
      cutoff_at: "2026-08-28T21:30:00Z",
      stop_duration: 900,
    },
    waypointId: "wp-a",
  });

  // The contract carries `cutoff_at` as an RFC 3339 STRING (a form produces text), and the
  // generated client takes a `Date`. Asserted through the matcher rather than by casting the spy's
  // call tuple, so the conversion is pinned by the whole patch the API is handed rather than by one
  // field a cast asserted into existence.
  expect(apiSpies.updateWaypoint).toHaveBeenCalledWith(dataStub, "itin-1", "wp-a", {
    timing: {
      cutoff_at: new Date("2026-08-28T21:30:00.000Z"),
      stop_duration: 900,
    },
  });
});

test("studio.itinerary.waypoint.setDetails rejects a patch that names no field", async () => {
  // A write that changes nothing reads to the agent as a successful edit and to the user as a
  // control that did not work.
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.setDetails", {
    itineraryId: "itin-1",
    waypointId: "wp-a",
  });

  expect(result).toMatchObject({ ok: false });
  expect(apiSpies.updateWaypoint).not.toHaveBeenCalled();
});

test("studio.itinerary.waypoint.setDetails rejects duplicates and a non-web link at the bus boundary", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());

  // Deduping silently would make the write report success while storing something the caller
  // did not send.
  const duplicated = await bus.dispatch(ctx, "studio.itinerary.waypoint.setDetails", {
    amenities: ["water", "water"],
    itineraryId: "itin-1",
    waypointId: "wp-a",
  });

  // `.url()` alone admits `javascript:`, which a href would honour.
  const scripted = await bus.dispatch(ctx, "studio.itinerary.waypoint.setDetails", {
    contact: {
      address: null,
      booking_url: null,
      email: null,
      opening_hours: null,
      phone: null,
      website: "javascript:alert(1)",
    },
    itineraryId: "itin-1",
    waypointId: "wp-a",
  });

  expect(duplicated).toMatchObject({ ok: false });
  expect(scripted).toMatchObject({ ok: false });
  expect(apiSpies.updateWaypoint).not.toHaveBeenCalled();
});

/** createBegin is the input of a create session on a fresh waypoint id. */
const createBegin = (waypointId: string, mode: "point" | "poi-pick" = "point") => ({
  initialColor: "#1971c2",
  initialIcon: "map-pin" as const,
  initialLngLat: null,
  initialName: "",
  intent: "create" as const,
  mode,
  waypointId,
});

test("studio.itinerary.waypoint.editSetPosition with a POI seed records one history entry, so one undo restores the draft from before the pick", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit(createBegin("wp-new", "poi-pick"));
  const beforePick = ctx.ui.getState().waypointEditSession?.draft;

  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetPosition", {
    lngLat: [6.5, 45.5],
    poiSeed: {
      category: "WATER_SOURCE",
      name: "Source des Marmottes",
      sourceFeatureId: "omt-water-1",
    },
    waypointId: "wp-new",
  });

  // One pick is one change: the position, the seed, the icon, the colour and the name together.
  expect(ctx.ui.getState().waypointEditSession?.past).toHaveLength(1);

  await bus.dispatch(ctx, "studio.itinerary.waypoint.editUndo", {});

  expect(ctx.ui.getState().waypointEditSession?.draft).toEqual(beforePick);
  expect(ctx.ui.getState().waypointEditSession?.past).toHaveLength(0);

  // And one redo puts the whole pick back.
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editRedo", {});

  expect(ctx.ui.getState().waypointEditSession?.draft).toMatchObject({
    color: "#2196f3",
    icon: "droplet",
    lngLat: [6.5, 45.5],
    name: "Source des Marmottes",
    poiSeed: { category: "WATER_SOURCE" },
  });
});

test("every draft a waypoint session holds satisfies waypointDraftSchema, since the bus validates each input that writes one", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache(), {
    viewer: poisViewer(),
  });
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  const held = () => {
    const session = ctx.ui.getState().waypointEditSession;

    return session ? [session.draft, ...session.past, ...session.future] : [];
  };
  const steps: Array<[string, Record<string, unknown>]> = [
    ["studio.itinerary.waypoint.editBegin", createBegin("wp-new", "poi-pick")],
    [
      "studio.itinerary.waypoint.editSetPosition",
      {
        lngLat: [6.5, 45.5],
        poiSeed: { category: "PEAK", name: null, sourceFeatureId: null },
        waypointId: "wp-new",
      },
    ],
    ["studio.itinerary.waypoint.editSetIcon", { icon: "droplet", waypointId: "wp-new" }],
    ["studio.itinerary.waypoint.editSetColor", { color: "#fa5252", waypointId: "wp-new" }],
    ["studio.itinerary.waypoint.editSetName", { name: "Spring", waypointId: "wp-new" }],
    ["studio.itinerary.waypoint.editUndo", {}],
    ["studio.itinerary.waypoint.editCancel", {}],
    ["studio.itinerary.waypoint.editPropose", { lngLat: [7, 46], waypointId: "wp-a" }],
  ];

  let seen = 0;
  for (const [name, input] of steps) {
    const result = await bus.dispatchUnsafe(ctx, name, input);
    expect(result.ok, name).toBe(true);

    for (const draft of held()) {
      expect(waypointDraftSchema.safeParse(draft).success, name).toBe(true);
      seen += 1;
    }
  }

  // The loop read drafts, so it did not pass over an empty session each time.
  expect(seen).toBeGreaterThan(steps.length);
});

/**
 * heldCollab is a collaboration seam whose acquires stay pending until `grant` settles them, each
 * as taken, which is what the lock's round trip to the server is.
 */
const heldCollab = () => {
  const pending: Array<() => void> = [];
  const collab = collabSeamSpy();
  collab.acquireLock = vi.fn(
    () =>
      new Promise<{ acquired: boolean }>((resolve) => {
        pending.push(() => resolve({ acquired: true }));
      }),
  );

  return {
    collab,
    grant: () => {
      for (const settle of pending.splice(0)) {
        settle();
      }
    },
  };
};

test("two studio.itinerary.waypoint.editBegin dispatches that overlap inside the lock's round trip arm one session, and the other releases the lock it took", async () => {
  const bus = studioToolBus();
  const { collab, grant } = heldCollab();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const first = bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", createBegin("wp-1"));
  const second = bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", createBegin("wp-2"));
  // Both passed the guard with nothing armed, and both wait on the server.
  await vi.waitFor(() => expect(collab.acquireLock).toHaveBeenCalledTimes(2));
  grant();
  const results = await Promise.all([first, second]);

  expect(results.filter((result) => result.ok)).toHaveLength(1);
  expect(results[1]).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(ctx.ui.getState().waypointEditSession?.waypointId).toBe("wp-1");
  // The loser holds no session, so it gives back the lock it was granted.
  expect(collab.releaseLock).toHaveBeenCalledTimes(1);
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "wp-2", kind: "waypoint" });
});

test("a studio.itinerary.waypoint.editBegin overtaken on its own waypoint in another mode is refused and leaves the lock the armed session holds", async () => {
  const bus = studioToolBus();
  const { collab, grant } = heldCollab();
  const ctx = {
    ...makeApiCtx(["authenticated", "editor"], fakeStudioCache(), { viewer: poisViewer() }),
    collab,
  };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const point = bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", createBegin("wp-1"));
  const pick = bus.dispatch(
    ctx,
    "studio.itinerary.waypoint.editBegin",
    createBegin("wp-1", "poi-pick"),
  );
  await vi.waitFor(() => expect(collab.acquireLock).toHaveBeenCalledTimes(2));
  grant();
  const results = await Promise.all([point, pick]);

  expect(results[0]?.ok).toBe(true);
  expect(results[1]).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(ctx.ui.getState().waypointEditSession?.mode).toBe("point");
  // One lock on one waypoint, and the session that armed holds it.
  expect(collab.releaseLock).not.toHaveBeenCalled();
});

test("a studio.itinerary.waypoint.editPropose overtaken by a segment edit during the lock's round trip is refused and releases its lock", async () => {
  const bus = studioToolBus();
  const { collab, grant } = heldCollab();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const proposed = bus.dispatch(ctx, "studio.itinerary.waypoint.editPropose", {
    lngLat: [7, 46],
    waypointId: "wp-a",
  });
  await vi.waitFor(() => expect(collab.acquireLock).toHaveBeenCalledTimes(1));
  // The reader arms a segment edit while the proposal waits on the server.
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  grant();
  const result = await proposed;

  expect(result).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
  expect(ctx.ui.getState().agentHandoff).toBeNull();
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "wp-a", kind: "waypoint" });
});

/** heldCreate holds the next waypoint create until `land` answers it. */
const heldCreate = () => {
  let land: () => void = () => undefined;
  apiSpies.createWaypoint.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        land = () => resolve({ id: "wp-created", name: "Trailhead" });
      }),
  );

  return { land: () => land() };
};

test("a second studio.itinerary.waypoint.editCommit while one is out sends nothing", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({ ...createBegin("wp-new"), initialLngLat: [6, 45] });
  const { land } = heldCreate();
  const commit = { itineraryId: "itin-1", waypointId: "wp-new" };

  const first = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);
  await vi.waitFor(() => expect(apiSpies.createWaypoint).toHaveBeenCalledTimes(1));
  const second = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);
  // Long enough for a second request to have gone out, had the handler sent one.
  await Promise.resolve();
  await Promise.resolve();

  // A create sent twice is two waypoints, so the second commit makes no request of its own.
  expect(apiSpies.createWaypoint).toHaveBeenCalledTimes(1);

  land();
  const [landed, repeated] = await Promise.all([first, second]);

  // Both are answered by the one write, and the session is torn down once.
  expect(landed.ok).toBe(true);
  expect(repeated).toEqual(landed);
  expect(apiSpies.createWaypoint).toHaveBeenCalledTimes(1);
  expect(ctx.map?.endWaypointEdit).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
});

test("a studio.itinerary.waypoint.editCommit that failed leaves the next one free to go out", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({ ...createBegin("wp-new"), initialLngLat: [6, 45] });
  apiSpies.createWaypoint.mockRejectedValueOnce(new Error("offline"));
  const commit = { itineraryId: "itin-1", waypointId: "wp-new" };

  const failed = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);
  const retried = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);

  expect(failed.ok).toBe(false);
  expect(retried.ok).toBe(true);
  expect(apiSpies.createWaypoint).toHaveBeenCalledTimes(2);
});

test("a studio.itinerary.waypoint.editCommit that lands after its session was cancelled leaves the session begun since", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({ ...createBegin("wp-new"), initialLngLat: [6, 45] });
  const { land } = heldCreate();

  const committed = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
    itineraryId: "itin-1",
    waypointId: "wp-new",
  });
  await vi.waitFor(() => expect(apiSpies.createWaypoint).toHaveBeenCalledTimes(1));
  // The reader gives up on the save and starts another waypoint while it is out.
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editCancel", {});
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", createBegin("wp-other"));
  vi.mocked(collab.releaseLock).mockClear();
  const endsBefore = vi.mocked(ctx.map?.endWaypointEdit ?? vi.fn()).mock.calls.length;

  land();
  const result = await committed;

  // The write landed, and the session open now is not the one it committed.
  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().waypointEditSession?.waypointId).toBe("wp-other");
  expect(ctx.map?.endWaypointEdit).toHaveBeenCalledTimes(endsBefore);
  expect(collab.releaseLock).not.toHaveBeenCalled();
});

test("a studio.itinerary.waypoint.editCommit that lands after its waypoint was begun again leaves that later session", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  const update = {
    ...createBegin("wp-a"),
    initialLngLat: [6.5, 45.5] as [number, number],
    intent: "update" as const,
  };
  ctx.ui.getState().beginWaypointEdit(update);
  let land: () => void = () => undefined;
  apiSpies.updateWaypoint.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        land = () => resolve({ id: "wp-a", name: "wp-a" });
      }),
  );

  const committed = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
    itineraryId: "itin-1",
    waypointId: "wp-a",
  });
  await vi.waitFor(() => expect(apiSpies.updateWaypoint).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editCancel", {});
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", update);
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetName", {
    name: "Spring",
    waypointId: "wp-a",
  });

  land();
  await committed;

  // One id, two sessions: the commit closes the one it read, and the later one keeps its draft.
  expect(ctx.ui.getState().waypointEditSession?.draft.name).toBe("Spring");
});

test("studio.itinerary.waypoint.editBegin and editPropose are refused while a split pick is armed, and ask for no lock", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setSegmentSplitPick({ itineraryId: "itin-1", segmentId: "seg-a" });

  const begun = await bus.dispatch(
    ctx,
    "studio.itinerary.waypoint.editBegin",
    createBegin("wp-new"),
  );
  const proposed = await bus.dispatch(ctx, "studio.itinerary.waypoint.editPropose", {
    lngLat: [7, 46],
    waypointId: "wp-a",
  });

  // One gesture at a time: the pick is cancelled or resolved before a session arms.
  expect(begun).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(proposed).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(ctx.ui.getState().segmentSplitPick).toEqual({ itineraryId: "itin-1", segmentId: "seg-a" });
  expect(collab.acquireLock).not.toHaveBeenCalled();
});

test("a studio.itinerary.waypoint.editCommit of a session begun again on the same waypoint goes out, while the earlier session's write is still out", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  const update = {
    ...createBegin("wp-a"),
    initialLngLat: [6.5, 45.5] as [number, number],
    intent: "update" as const,
  };
  ctx.ui.getState().beginWaypointEdit(update);
  let land: () => void = () => undefined;
  apiSpies.updateWaypoint.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        land = () => resolve({ id: "wp-a", name: "wp-a" });
      }),
  );
  const commit = { itineraryId: "itin-1", waypointId: "wp-a" };

  const first = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);
  await vi.waitFor(() => expect(apiSpies.updateWaypoint).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editCancel", {});
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", update);
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetName", {
    name: "Spring",
    waypointId: "wp-a",
  });
  const second = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);

  // The write in flight is the earlier session's. This session's draft is its own to save.
  expect(second.ok).toBe(true);
  expect(apiSpies.updateWaypoint).toHaveBeenCalledTimes(2);
  expect(apiSpies.updateWaypoint).toHaveBeenLastCalledWith(
    dataStub,
    "itin-1",
    "wp-a",
    expect.objectContaining({ name: "Spring" }),
  );
  expect(ctx.ui.getState().waypointEditSession).toBeNull();

  land();
  expect((await first).ok).toBe(true);
});

/** heldUpdate holds the next waypoint update until `land` answers it. */
const heldUpdate = () => {
  let land: () => void = () => undefined;
  apiSpies.updateWaypoint.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        land = () => resolve({ id: "wp-a", name: "wp-a" });
      }),
  );

  return { land: () => land() };
};

test("a studio.itinerary.waypoint.editCommit that lands after a proposal replaced its session leaves that later session", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  const commit = { itineraryId: "itin-1", waypointId: "wp-a" };
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editPropose", {
    lngLat: [7, 46],
    waypointId: "wp-a",
  });
  const { land } = heldUpdate();

  const committed = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);
  await vi.waitFor(() => expect(apiSpies.updateWaypoint).toHaveBeenCalledTimes(1));
  // A second proposal replaces the session in one store write: the waypoint is the same and the
  // session is another.
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editPropose", {
    lngLat: [8, 47],
    waypointId: "wp-a",
  });
  vi.mocked(collab.releaseLock).mockClear();

  land();
  const result = await committed;

  // The write landed, and the session open now is the proposal made since.
  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().waypointEditSession?.draft.lngLat).toEqual([8, 47]);
  expect(ctx.ui.getState().agentHandoff).toEqual({ id: "wp-a", kind: "waypoint" });
  expect(ctx.map?.endWaypointEdit).not.toHaveBeenCalled();
  expect(collab.releaseLock).not.toHaveBeenCalled();
});

test("a studio.itinerary.waypoint.editCommit of a session a proposal replaced goes out for itself, while the earlier session's write is still out", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  const commit = { itineraryId: "itin-1", waypointId: "wp-a" };
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editPropose", {
    lngLat: [7, 46],
    waypointId: "wp-a",
  });
  const { land } = heldUpdate();

  const first = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);
  await vi.waitFor(() => expect(apiSpies.updateWaypoint).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editPropose", {
    lngLat: [8, 47],
    waypointId: "wp-a",
  });
  const second = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);

  // The write in flight holds the first position. The second position is saved by its own.
  expect(second.ok).toBe(true);
  expect(apiSpies.updateWaypoint).toHaveBeenCalledTimes(2);
  expect(apiSpies.updateWaypoint).toHaveBeenLastCalledWith(
    dataStub,
    "itin-1",
    "wp-a",
    expect.objectContaining({ geojson: { coordinates: [8, 47], type: "Point" } }),
  );

  land();
  expect((await first).ok).toBe(true);
});

test("a studio.itinerary.waypoint.editCommit of an update draft changed since the write in flight was sent goes out for itself", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    ...createBegin("wp-a"),
    initialLngLat: [6.5, 45.5],
    intent: "update",
  });
  const { land } = heldUpdate();
  const commit = { itineraryId: "itin-1", waypointId: "wp-a" };

  const first = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);
  await vi.waitFor(() => expect(apiSpies.updateWaypoint).toHaveBeenCalledTimes(1));
  // The reader renames the waypoint and saves again inside the round trip.
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetName", {
    name: "Spring",
    waypointId: "wp-a",
  });
  const second = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);

  // The write in flight was sent before the rename, so answering by it would report a save
  // that was never made.
  expect(second.ok).toBe(true);
  expect(apiSpies.updateWaypoint).toHaveBeenCalledTimes(2);
  expect(apiSpies.updateWaypoint).toHaveBeenLastCalledWith(
    dataStub,
    "itin-1",
    "wp-a",
    expect.objectContaining({ name: "Spring" }),
  );

  land();
  expect((await first).ok).toBe(true);
  // One session, torn down once, by the write that landed first.
  expect(ctx.map?.endWaypointEdit).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
});

test("two writes of one update session tear it down once, when the one that holds its draft lands", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    ...createBegin("wp-a"),
    initialLngLat: [6.5, 45.5],
    intent: "update",
  });
  const earlier = heldUpdate();
  const later = heldUpdate();
  const commit = { itineraryId: "itin-1", waypointId: "wp-a" };

  const first = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);
  await vi.waitFor(() => expect(apiSpies.updateWaypoint).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetName", {
    name: "Spring",
    waypointId: "wp-a",
  });
  const second = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);
  await vi.waitFor(() => expect(apiSpies.updateWaypoint).toHaveBeenCalledTimes(2));

  // The earlier write lands first. It does not hold the rename, which the session does, so the
  // session stays open with its lock: the later write is the one that saves what it shows.
  earlier.land();
  expect(await first).toMatchObject({ data: { closed: false }, ok: true });
  expect(ctx.ui.getState().waypointEditSession?.draft.name).toBe("Spring");
  expect(ctx.map?.endWaypointEdit).not.toHaveBeenCalled();
  expect(collab.releaseLock).not.toHaveBeenCalled();

  later.land();

  expect(await second).toMatchObject({ data: { closed: true }, ok: true });
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(ctx.map?.endWaypointEdit).toHaveBeenCalledTimes(1);
  expect(collab.releaseLock).toHaveBeenCalledExactlyOnceWith({ id: "wp-a", kind: "waypoint" });
});

test("two writes of one update session tear it down once, when the later one lands first", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    ...createBegin("wp-a"),
    initialLngLat: [6.5, 45.5],
    intent: "update",
  });
  const earlier = heldUpdate();
  const later = heldUpdate();
  const commit = { itineraryId: "itin-1", waypointId: "wp-a" };

  const first = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);
  await vi.waitFor(() => expect(apiSpies.updateWaypoint).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetName", {
    name: "Spring",
    waypointId: "wp-a",
  });
  const second = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);
  await vi.waitFor(() => expect(apiSpies.updateWaypoint).toHaveBeenCalledTimes(2));

  // The later write holds the session's draft, so it closes the session both were sent for.
  later.land();
  expect(await second).toMatchObject({ data: { closed: true }, ok: true });
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(ctx.map?.endWaypointEdit).toHaveBeenCalledTimes(1);
  expect(collab.releaseLock).toHaveBeenCalledTimes(1);

  // The reader starts another waypoint before the earlier write lands, and it is left alone.
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", createBegin("wp-other"));
  earlier.land();

  expect(await first).toMatchObject({ data: { closed: true }, ok: true });
  expect(ctx.ui.getState().waypointEditSession?.waypointId).toBe("wp-other");
  expect(ctx.map?.endWaypointEdit).toHaveBeenCalledTimes(1);
  expect(collab.releaseLock).toHaveBeenCalledTimes(1);
});

test("studio.itinerary.waypoint.editCancel closes the session open when it runs, whichever waypoint it was dispatched for", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  // A caller means to cancel the session of wp-a. That session closes and one of wp-b opens
  // before the cancel's handler runs: the verb names no waypoint, so it closes the one open then.
  ctx.ui.getState().beginWaypointEdit({ ...createBegin("wp-a"), intent: "update" });
  ctx.ui.getState().cancelWaypointEdit();
  ctx.ui.getState().beginWaypointEdit({ ...createBegin("wp-b"), intent: "update" });

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCancel", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  // The lock given back is the one of the session it closed.
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "wp-b", kind: "waypoint" });
  expect(collab.releaseLock).not.toHaveBeenCalledWith({ id: "wp-a", kind: "waypoint" });
});

test("studio.itinerary.waypoint.editCancel with no session open answers ok and gives no lock back", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCancel", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(collab.releaseLock).not.toHaveBeenCalled();
  expect(collab.clearDraft).not.toHaveBeenCalled();
  // It is no cancel that changes nothing: whatever edit the map still holds is ended, and the
  // itinerary's tiles are asked for again.
  expect(ctx.map?.endWaypointEdit).toHaveBeenCalledOnce();
  expect(ctx.map?.refreshItineraryTilesWhenSettled).toHaveBeenCalledOnce();
});

test("a waypoint update's save that lands after its draft changed leaves the session open on the change", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    ...createBegin("wp-a"),
    initialLngLat: [6.5, 45.5],
    initialName: "wp-a",
    intent: "update",
  });
  const { land } = heldUpdate();
  const commit = { itineraryId: "itin-1", waypointId: "wp-a" };

  const first = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);
  await vi.waitFor(() => expect(apiSpies.updateWaypoint).toHaveBeenCalledTimes(1));

  // The reader moves the waypoint while the save is out, and does not save again.
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetPosition", {
    lngLat: [6.7, 45.7],
    poiSeed: null,
    waypointId: "wp-a",
  });
  land();
  const landed = await first;

  // The write is saved at the position it was sent with. The session holds the move, so it
  // stays open with its history, its view and its lock, and says so.
  const session = ctx.ui.getState().waypointEditSession;
  expect(session).toMatchObject({ draft: { lngLat: [6.7, 45.7] }, waypointId: "wp-a" });
  expect(session?.past).toHaveLength(1);
  expect(landed).toMatchObject({ data: { closed: false }, ok: true });
  expect(ctx.map?.endWaypointEdit).not.toHaveBeenCalled();
  expect(collab.releaseLock).not.toHaveBeenCalled();

  // A cancel of the session left open writes nothing over what a refetch brought meanwhile.
  ctx.ui.getState().setActiveItinerary({
    ...makeItinerary(),
    waypoints: makeItinerary().waypoints.map((waypoint) =>
      waypoint.id === "wp-a"
        ? { ...waypoint, geojson: { coordinates: [6.5, 45.5], type: "Point" as const } }
        : waypoint,
    ),
  });
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editCancel", {});

  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(
    ctx.ui.getState().activeItinerary?.waypoints.find((waypoint) => waypoint.id === "wp-a")
      ?.geojson,
  ).toEqual({ coordinates: [6.5, 45.5], type: "Point" });
});

test("a waypoint update's save that lands on the draft it was sent with closes the session and says so", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    ...createBegin("wp-a"),
    initialLngLat: [6.5, 45.5],
    intent: "update",
  });
  const { land } = heldUpdate();
  const commit = { itineraryId: "itin-1", waypointId: "wp-a" };

  const first = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);
  await vi.waitFor(() => expect(apiSpies.updateWaypoint).toHaveBeenCalledTimes(1));

  // A change undone again is no change: the draft spells the write that is out.
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetName", {
    name: "Spring",
    waypointId: "wp-a",
  });
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editUndo", {});
  land();

  expect(await first).toMatchObject({ data: { closed: true }, ok: true });
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(ctx.map?.endWaypointEdit).toHaveBeenCalledTimes(1);
});

/** heldCreateOf holds the next waypoint create until `land` answers it with `answer`. */
const heldCreateOf = (answer: { id: string; name: string | null } | null) => {
  let land: () => void = () => undefined;
  apiSpies.createWaypoint.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        land = () => resolve(answer);
      }),
  );

  return { land: () => land() };
};

/** The waypoint a create answers: the whole saved entity, under the id the API gave it. */
const createdWaypoint = (id: string) => {
  const [first] = makeItinerary().waypoints;
  if (!first) {
    throw new Error("the fixture holds a waypoint");
  }

  return { ...first, id, mode: "point" as const, name: null };
};

test("the save that creates a waypoint keeps its session open on the saved waypoint when the draft changed while it was out", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({ ...createBegin("wp-new"), initialLngLat: [6, 45] });
  const before = ctx.ui.getState().waypointEditSession;
  const { land } = heldCreateOf(createdWaypoint("wp-created"));

  const first = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
    itineraryId: "itin-1",
    waypointId: "wp-new",
  });
  await vi.waitFor(() => expect(apiSpies.createWaypoint).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetName", {
    name: "Spring",
    waypointId: "wp-new",
  });
  land();
  const landed = await first;

  // The name typed while the create was out is held, on an update of the waypoint that create
  // saved: closing would drop it unsaid.
  expect(landed).toMatchObject({ data: { closed: false }, ok: true });
  const session = ctx.ui.getState().waypointEditSession;
  expect(session).toMatchObject({
    draft: { name: "Spring" },
    intent: "update",
    waypointId: "wp-created",
  });
  expect(session?.past).toHaveLength(1);
  // The session is the one that was open, with the view it captured at begin.
  expect(session?.enrichmentSnapshot).toBe(before?.enrichmentSnapshot);
  expect(ctx.map?.endWaypointEdit).not.toHaveBeenCalled();
  // The itinerary holds the saved waypoint before any refetch brings it.
  expect(ctx.ui.getState().activeItinerary?.waypoints.map((waypoint) => waypoint.id)).toEqual([
    "wp-a",
    "wp-b",
    "wp-created",
  ]);
  // The hold moves with the id: the minted one is given back and the saved one is asked for.
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "wp-new", kind: "waypoint" });
  expect(collab.acquireLock).toHaveBeenCalledWith({ id: "wp-created", kind: "waypoint" });

  // The next save is an update of the saved waypoint, and creates no second one.
  const again = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
    itineraryId: "itin-1",
    waypointId: "wp-created",
  });
  expect(again).toMatchObject({ data: { closed: true }, ok: true });
  expect(apiSpies.createWaypoint).toHaveBeenCalledTimes(1);
  expect(apiSpies.updateWaypoint).toHaveBeenCalledTimes(1);
  expect(apiSpies.updateWaypoint.mock.calls[0]).toEqual(
    expect.arrayContaining(["itin-1", "wp-created", expect.objectContaining({ name: "Spring" })]),
  );
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
});

test("the save that creates a waypoint closes its session when it lands on the draft it was sent with", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({ ...createBegin("wp-new"), initialLngLat: [6, 45] });
  const { land } = heldCreateOf(createdWaypoint("wp-created"));

  const first = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
    itineraryId: "itin-1",
    waypointId: "wp-new",
  });
  await vi.waitFor(() => expect(apiSpies.createWaypoint).toHaveBeenCalledTimes(1));
  land();

  expect(await first).toMatchObject({ data: { closed: true }, ok: true });
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(ctx.map?.endWaypointEdit).toHaveBeenCalledTimes(1);
});

test("the save that creates a waypoint closes its session when the answer does not hold the waypoint it created", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({ ...createBegin("wp-new"), initialLngLat: [6, 45] });
  // A persistence seam that answers its create with nothing names no waypoint to go on editing.
  const { land } = heldCreateOf(null);

  const first = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
    itineraryId: "itin-1",
    waypointId: "wp-new",
  });
  await vi.waitFor(() => expect(apiSpies.createWaypoint).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetName", {
    name: "Spring",
    waypointId: "wp-new",
  });
  land();

  // Left open, the session's next save would create a second waypoint, so it closes.
  expect(await first).toMatchObject({ data: { closed: true }, ok: true });
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(apiSpies.createWaypoint).toHaveBeenCalledTimes(1);
});

test("a studio.itinerary.waypoint.editCommit of a create draft changed since its write went out is refused, and sends no second create", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({ ...createBegin("wp-new"), initialLngLat: [6, 45] });
  const { land } = heldCreate();
  const commit = { itineraryId: "itin-1", waypointId: "wp-new" };

  const first = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);
  await vi.waitFor(() => expect(apiSpies.createWaypoint).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetName", {
    name: "Spring",
    waypointId: "wp-new",
  });
  const second = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);

  // A second create is a second waypoint, and the one in flight does not hold the rename: the
  // commit is refused, with what to do in its sentence, and the session stays open.
  expect(second).toMatchObject({ code: "conflict", ok: false });
  expect(second.ok ? "" : second.error).toMatch(/still out/);
  expect(apiSpies.createWaypoint).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().waypointEditSession?.draft.name).toBe("Spring");

  land();
  // The create lands with the rename still held, so the session goes on as an update of the
  // waypoint it saved, where the commit sent again saves the rename.
  expect(await first).toMatchObject({ data: { closed: false }, ok: true });
  expect(ctx.ui.getState().waypointEditSession).toMatchObject({
    draft: { name: "Spring" },
    intent: "update",
    waypointId: "wp-created",
  });
});

test("a studio.itinerary.waypoint.editCommit of a create begun again on its waypoint while the first create is out is refused, and sends no second create", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  const create = { ...createBegin("wp-new"), initialLngLat: [6, 45] as [number, number] };
  ctx.ui.getState().beginWaypointEdit(create);
  const { land } = heldCreate();
  const commit = { itineraryId: "itin-1", waypointId: "wp-new" };

  const first = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);
  await vi.waitFor(() => expect(apiSpies.createWaypoint).toHaveBeenCalledTimes(1));
  // The same begin again: the store replaces the session in one write, on the same id.
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", create);
  const second = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);

  // The session is another one, and the waypoint is the one being created: a waypoint id is
  // created once, whichever session asks.
  expect(second).toMatchObject({ code: "conflict", ok: false });
  expect(apiSpies.createWaypoint).toHaveBeenCalledTimes(1);

  land();
  expect((await first).ok).toBe(true);
  // The write closes the session it was sent for, which the second begin replaced.
  expect(ctx.ui.getState().waypointEditSession?.waypointId).toBe("wp-new");
  expect(ctx.map?.endWaypointEdit).not.toHaveBeenCalled();
});

test("a studio.itinerary.waypoint.editCommit that would send the write in flight again sends nothing, though the draft was written since", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({ ...createBegin("wp-new"), initialLngLat: [6, 45] });
  const { land } = heldCreate();
  const commit = { itineraryId: "itin-1", waypointId: "wp-new" };
  // A save that names an unnamed waypoint before it commits, pressed twice: the second press
  // writes the name the draft already holds, then commits.
  const save = async () => {
    await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetName", {
      name: "Point #1",
      waypointId: "wp-new",
    });

    return await bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);
  };

  const first = save();
  await vi.waitFor(() => expect(apiSpies.createWaypoint).toHaveBeenCalledTimes(1));
  const second = save();

  land();
  const [landed, repeated] = await Promise.all([first, second]);

  // The second press would send what the first sent, so the write in flight is its answer.
  expect(landed.ok).toBe(true);
  expect(repeated).toEqual(landed);
  expect(apiSpies.createWaypoint).toHaveBeenCalledTimes(1);
});

test("a studio.itinerary.waypoint.editCommit of the draft the write in flight sent, reached again by an undo, sends nothing", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({ ...createBegin("wp-new"), initialLngLat: [6, 45] });
  const { land } = heldCreate();
  const commit = { itineraryId: "itin-1", waypointId: "wp-new" };

  const first = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);
  await vi.waitFor(() => expect(apiSpies.createWaypoint).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetName", {
    name: "Spring",
    waypointId: "wp-new",
  });
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editUndo", {});
  const second = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", commit);

  land();
  const [landed, repeated] = await Promise.all([first, second]);

  // The session holds what the write in flight sent, so that write is its answer.
  expect(repeated).toEqual(landed);
  expect(landed.ok).toBe(true);
  expect(apiSpies.createWaypoint).toHaveBeenCalledTimes(1);
});

test("a studio.itinerary.waypoint.editPropose whose lock answers after another itinerary was opened arms nothing and gives the lock back", async () => {
  const bus = studioToolBus();
  const { collab, grant } = heldCollab();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const proposed = bus.dispatch(ctx, "studio.itinerary.waypoint.editPropose", {
    lngLat: [7, 46],
    waypointId: "wp-a",
  });
  await vi.waitFor(() => expect(collab.acquireLock).toHaveBeenCalledTimes(1));
  // The reader opens another itinerary while the proposal waits on the server.
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), id: "itin-2", waypoints: [] });
  grant();
  const result = await proposed;

  // The waypoint is read in the turn that arms, from the itinerary open then.
  expect(result).toMatchObject({ code: "not-found", ok: false });
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(ctx.ui.getState().agentHandoff).toBeNull();
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "wp-a", kind: "waypoint" });
});

test("a studio.itinerary.waypoint.editPropose arms from the waypoint as it is saved when its lock answers", async () => {
  const bus = studioToolBus();
  const { collab, grant } = heldCollab();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  const itinerary = makeItinerary();
  ctx.ui.getState().setActiveItinerary(itinerary);

  const proposed = bus.dispatch(ctx, "studio.itinerary.waypoint.editPropose", {
    lngLat: [7, 46],
    waypointId: "wp-a",
  });
  await vi.waitFor(() => expect(collab.acquireLock).toHaveBeenCalledTimes(1));
  // A collaborator's rename lands while the proposal waits on the server.
  ctx.ui.getState().setActiveItinerary({
    ...itinerary,
    waypoints: itinerary.waypoints.map((waypoint) =>
      waypoint.id === "wp-a" ? { ...waypoint, name: "Spring" } : waypoint,
    ),
  });
  grant();
  const result = await proposed;

  // The draft opens on the name saved as the lock answers, and not on an earlier one.
  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().waypointEditSession?.draft.name).toBe("Spring");
  expect(collab.releaseLock).not.toHaveBeenCalled();
});

test("a studio.itinerary.waypoint.editBegin whose lock answers after another itinerary was opened arms nothing and gives the lock back", async () => {
  const bus = studioToolBus();
  const { collab, grant } = heldCollab();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const begun = bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", createBegin("wp-new"));
  await vi.waitFor(() => expect(collab.acquireLock).toHaveBeenCalledTimes(1));
  // The reader opens another itinerary while the begin waits on the server.
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), id: "itin-2" });
  grant();
  const result = await begun;

  // The session would be armed over an itinerary the begin was never asked on.
  expect(result).toMatchObject({
    code: "not-found",
    error: expect.stringMatching(/so begin again on the itinerary or the draft that is open$/),
    ok: false,
  });
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "wp-new", kind: "waypoint" });
});

test("a studio.itinerary.waypoint.editBegin of a saved waypoint a collaborator deleted while its lock was out arms nothing", async () => {
  const bus = studioToolBus();
  const { collab, grant } = heldCollab();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  const begun = bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", {
    ...createBegin("wp-a"),
    initialLngLat: [6.5, 45.5],
    intent: "update",
  });
  await vi.waitFor(() => expect(collab.acquireLock).toHaveBeenCalledTimes(1));
  ctx.ui.getState().removeWaypoint("wp-a");
  grant();
  const result = await begun;

  expect(result).toMatchObject({
    code: "not-found",
    error: expect.stringMatching(/so begin again on the itinerary or the draft that is open$/),
    ok: false,
  });
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "wp-a", kind: "waypoint" });
});

test("a studio.itinerary.waypoint.editBegin asked with no itinerary open arms, as a begin on an import's draft does", async () => {
  const bus = studioToolBus();
  const { collab, grant } = heldCollab();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  // An import's draft takes the edit, and no itinerary is open behind it.
  ctx.ui.getState().setOpenContent("import");
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().setImportDraft({ activityId: "activity-1", segments: [], waypoints: [] });

  const begun = bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", createBegin("wp-new"));
  await vi.waitFor(() => expect(collab.acquireLock).toHaveBeenCalledTimes(1));
  grant();
  const result = await begun;

  // The begin was asked on no itinerary, so none can have been left under it.
  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().waypointEditSession?.waypointId).toBe("wp-new");
  expect(collab.releaseLock).not.toHaveBeenCalled();
});

test("a studio.itinerary.waypoint.editBegin on an import's draft arms when the itinerary behind the surface leaves while the lock is out", async () => {
  const bus = studioToolBus();
  const { collab, grant } = heldCollab();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  // The import surface is open over an itinerary, which stands behind it.
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setOpenContent("import");
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().setImportDraft({ activityId: "activity-1", segments: [], waypoints: [] });

  const begun = bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", createBegin("wp-new"));
  await vi.waitFor(() => expect(collab.acquireLock).toHaveBeenCalledTimes(1));
  // The itinerary behind the surface is deleted: its slot is cleared and the import keeps its
  // draft.
  ctx.ui.getState().setActiveItinerary(null);
  grant();
  const result = await begun;

  // The begin edits the draft, which is still open, so it arms.
  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().waypointEditSession?.waypointId).toBe("wp-new");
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
  "a studio.itinerary.waypoint.editBegin on an import's draft arms nothing when the draft is gone once its lock answers, %s",
  async (_name, code, discard) => {
    const bus = studioToolBus();
    const { collab, grant } = heldCollab();
    const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
    ctx.ui.getState().setActiveItinerary(makeItinerary());
    ctx.ui.getState().setOpenContent("import");
    ctx.ui.getState().openImport("gpx");
    ctx.ui.getState().setImportDraft({ activityId: "activity-1", segments: [], waypoints: [] });

    const begun = bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", createBegin("wp-new"));
    await vi.waitFor(() => expect(collab.acquireLock).toHaveBeenCalledTimes(1));
    // The reader discards the draft while the begin waits on the server.
    discard(ctx.ui);
    grant();
    const result = await begun;

    // The session would be armed on the itinerary behind, which the begin was never asked on.
    // Behind a surface that still shows, the edit lock's own rule refuses it (`draft-open`); with
    // the surface closed, the begin reads that what it was asked on has left (`not-found`).
    expect(result).toMatchObject({ code, ok: false });
    expect(ctx.ui.getState().waypointEditSession).toBeNull();
    expect(collab.releaseLock).toHaveBeenCalledWith({ id: "wp-new", kind: "waypoint" });
  },
);

test("an update whose position is undone away while its save is out stays open", async () => {
  const bus = studioToolBus();
  const collab = collabSeamSpy();
  const ctx = { ...makeApiCtx(["authenticated", "editor"], fakeStudioCache()), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  // An update begun with no position yet, as a pick of a point of interest begins.
  ctx.ui.getState().beginWaypointEdit({
    ...createBegin("wp-a"),
    initialName: "wp-a",
    intent: "update",
  });
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editSetPosition", {
    lngLat: [6.7, 45.7],
    poiSeed: null,
    waypointId: "wp-a",
  });
  const { land } = heldUpdate();

  const first = bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
    itineraryId: "itin-1",
    waypointId: "wp-a",
  });
  await vi.waitFor(() => expect(apiSpies.updateWaypoint).toHaveBeenCalledTimes(1));

  // The placement is undone while the save is out: the draft holds no position to commit.
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editUndo", {});
  expect(ctx.ui.getState().waypointEditSession?.draft.lngLat).toBeNull();
  land();
  const landed = await first;

  expect(landed).toMatchObject({ data: { closed: false }, ok: true });
  expect(ctx.ui.getState().waypointEditSession?.waypointId).toBe("wp-a");
  expect(ctx.map?.endWaypointEdit).not.toHaveBeenCalled();
  expect(collab.releaseLock).not.toHaveBeenCalled();
});

test.each([null, undefined])(
  "studio.itinerary.waypoint.editCommit with itineraryId %s saves to the itinerary open in the editor",
  async (itineraryId) => {
    const bus = studioToolBus();
    const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
    ctx.ui.getState().setActiveItinerary(makeItinerary());
    ctx.ui.getState().beginWaypointEdit({
      initialColor: "#fa5252",
      initialIcon: "droplet",
      initialLngLat: [6.5, 45.5],
      initialName: "Spring",
      intent: "update",
      mode: "point",
      waypointId: "wp-a",
    });

    const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
      itineraryId,
      waypointId: "wp-a",
    });

    expect(result.ok).toBe(true);
    expect(apiSpies.updateWaypoint).toHaveBeenCalledWith(
      dataStub,
      "itin-1",
      "wp-a",
      expect.anything(),
    );
  },
);

test("studio.itinerary.waypoint.editCommit naming an itinerary that is not open is refused when no draft shows", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["authenticated", "editor"], fakeStudioCache());
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#fa5252",
    initialIcon: "droplet",
    initialLngLat: [6.5, 45.5],
    initialName: "Spring",
    intent: "update",
    mode: "point",
    waypointId: "wp-a",
  });

  const result = await bus.dispatch(ctx, "studio.itinerary.waypoint.editCommit", {
    itineraryId: "itin-other",
    waypointId: "wp-a",
  });

  expect(result).toMatchObject({ code: "not-found", ok: false });
  expect(apiSpies.updateWaypoint).not.toHaveBeenCalled();
  expect(ctx.ui.getState().waypointEditSession?.waypointId).toBe("wp-a");
});
