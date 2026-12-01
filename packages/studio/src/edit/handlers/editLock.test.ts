import { expect, type Mock, test, vi } from "vite-plus/test";

import { MountayaForbiddenError, type Zone } from "@mountaya/client";
import type { CollabTransport } from "@mountaya/client/events";
import { CollabEngine } from "@mountaya/elements/collab";
import type { MapClient } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { collabSeamSpy, makeItinerary } from "../../../test/editorTestHelpers.js";
import type { TabSurface } from "../../bus/rules/types.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { studioCollabTools } from "../../collab/rules/toolNames.js";
import { routedSegmentToDraft } from "../../itinerary/rules/import.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { failureAlertFor } from "../../strings/rules/failureAlert.js";
import { studioStrings } from "../../strings/rules/studioCopy.js";
import { fakeViewer, studioToolBus } from "../../testing/studio.js";
import { fakeStudioUrlSeam } from "../../testing/urlSeam.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { CollabSeam, StudioToolContext } from "../../viewer/rules/context.js";
import { inertStudioUrlSeam } from "../../viewer/rules/url.js";
import {
  acquireCollabLock,
  collabLockedError,
  editBeginSubject,
  editBeginSubjectLeft,
  editInProgressError,
  guardCollabLock,
  guardDraftCommit,
  guardEditBegin,
  guardEditBeginUnderLock,
  guardEditorTaken,
  guardSegmentSelection,
  guardWaypointSelection,
  isEditInProgressError,
  leaveDeletedItinerary,
  maybeResetCopilotOnSwitch,
  releaseCollabEntity,
  returnFromZoneSurface,
  teardownActiveEditSession,
} from "./editLock.js";

/**
 * editorResource is the itinerary editor resource a guardCollabLock seed scopes a
 * peer lock under; the guard scans every resource's locks, so which one holds it
 * only has to be a real resource, not the surface's active entity.
 */
const editorResource = { id: "itin-1", kind: "itineraries" } as const;

/**
 * collabCtx wires a minimal context for the lock helpers: identity (the local
 * user id the guard compares the holder against), a UI store (the per-resource
 * collab locks the guard scans), and an optional collab seam.
 */
const collabCtx = (localUserId: string | null, collab?: CollabSeam): StudioToolContext => {
  const viewer = fakeViewer();
  viewer.setUserId(localUserId);

  return {
    capabilities: new Set<StudioCapability>(["authenticated", "editor"]),
    collab,
    map: null,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer,
  };
};

/**
 * teardownCtx wires a context the cross-family teardown runs against: a real UI
 * store (the session lives here and the teardown clears it) and a spy map client
 * (so a test asserts which engine-teardown commands fired). No api seam is needed:
 * the teardown only touches the store and the map.
 */
const teardownCtx = (map: MapClient): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["authenticated", "editor"]),
  map,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

test("editInProgressError tags the structured failure with the engine kind", () => {
  const result = editInProgressError("poi-pick");

  expect(result).toEqual({
    code: "edit-in-progress",
    error: "edit-in-progress: poi-pick",
    ok: false,
  });
  expect(isEditInProgressError(result)).toBe(true);
});

test("isEditInProgressError is false for a success and for an unrelated failure", () => {
  expect(isEditInProgressError({ ok: true, summary: "done" })).toBe(false);
  expect(isEditInProgressError({ error: "some other error", ok: false })).toBe(false);
});

test("guardSegmentSelection allows everything when no engine is armed", () => {
  const ui = createUiStore();

  expect(guardSegmentSelection(ui.getState(), "seg-b")).toBeNull();
  expect(guardSegmentSelection(ui.getState(), null)).toBeNull();
});

test("guardSegmentSelection blocks a different segment while a segment is being edited", () => {
  const ui = createUiStore();
  ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const blocked = guardSegmentSelection(ui.getState(), "seg-b");

  expect(blocked).not.toBeNull();
  expect(blocked && isEditInProgressError(blocked)).toBe(true);
});

test("guardSegmentSelection allows the same segment under edit and a clear", () => {
  const ui = createUiStore();
  ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  expect(guardSegmentSelection(ui.getState(), "seg-a")).toBeNull();
  expect(guardSegmentSelection(ui.getState(), null)).toBeNull();
});

test("guardWaypointSelection blocks a different waypoint while a segment is being edited", () => {
  const ui = createUiStore();
  ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });

  const blocked = guardWaypointSelection(ui.getState(), "wp-a");

  expect(blocked).not.toBeNull();
  expect(blocked && isEditInProgressError(blocked)).toBe(true);
});

test("guardWaypointSelection allows the same waypoint under edit and a clear", () => {
  const ui = createUiStore();
  ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "update",
    mode: "point",
    waypointId: "wp-a",
  });

  expect(guardWaypointSelection(ui.getState(), "wp-a")).toBeNull();
  expect(guardWaypointSelection(ui.getState(), null)).toBeNull();
  // A different waypoint is blocked.
  const blocked = guardWaypointSelection(ui.getState(), "wp-b");
  expect(blocked && isEditInProgressError(blocked)).toBe(true);
});

test("teardownActiveEditSession on a segment disposes the engine, refreshes itinerary tiles after, clears the session, and releases the map lock", () => {
  // Record the order so the itinerary tile bust lands AFTER the engine teardown:
  // the panel close (sidenav-back) routes through this teardown, and a segment
  // saved during a still-armed edit must repaint its current geometry on close
  // (the settled-frame bust defers past endSegmentEdit's synchronous paint reapply).
  const calls: string[] = [];
  const map = createMapClientSpy(vi.fn, {
    endSegmentEdit: () => {
      calls.push("endSegmentEdit");
    },
    refreshItineraryTilesWhenSettled: () => {
      calls.push("refreshItineraryTilesWhenSettled");
    },
  });
  const ctx = teardownCtx(map);
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  teardownActiveEditSession(ctx);

  // The map engine is disposed (endSegmentEdit releases the map locks the edit
  // held internally), then the itinerary tiles refresh on the settled frame.
  expect(calls).toEqual(["endSegmentEdit", "refreshItineraryTilesWhenSettled"]);
  // The sync bust is NOT used (it would land mid-render).
  expect(map.refreshItineraryTiles).not.toHaveBeenCalled();
  // The store session is cleared.
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  // The segment family never touches the waypoint map seam.
  expect(map.endWaypointEdit).not.toHaveBeenCalled();
});

test("teardownActiveEditSession on a waypoint disposes the engine, refreshes itinerary tiles after, clears the session, and restores the pre-session POI view", () => {
  // Track the order so the itinerary tile bust lands AFTER the engine teardown:
  // a waypoint moved during a still-armed edit must repaint its current position
  // on a save-then-write-away, with the stale copy at the old position evicted.
  const calls: string[] = [];
  const map = createMapClientSpy(vi.fn, {
    endWaypointEdit: () => {
      calls.push("endWaypointEdit");
    },
    refreshItineraryTilesWhenSettled: () => {
      calls.push("refreshItineraryTilesWhenSettled");
    },
  });
  const ctx = teardownCtx(map);
  // Start from a slate with no POIs source so the begin snapshot captures the
  // empty enrichment + empty group set.
  ctx.ui.getState().setAllPoiGroups(false);
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "create",
    mode: "poi-pick",
    waypointId: "wp-a",
  });
  // A poi-pick reveals every group (the source comes on). The teardown must roll
  // both the groups and the source back to the snapshot.
  ctx.ui.getState().setAllPoiGroups(true);
  expect(ctx.ui.getState().activeEnrichments).toContain("pois");

  teardownActiveEditSession(ctx);

  // The map engine is disposed, then the itinerary tiles refresh on the settled
  // frame, and the store session clears.
  expect(calls).toEqual(["endWaypointEdit", "refreshItineraryTilesWhenSettled"]);
  // The sync bust is NOT used (it would land mid-render).
  expect(map.refreshItineraryTiles).not.toHaveBeenCalled();
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  // Both the revealed groups and the POIs source roll back to the pre-session
  // snapshot.
  expect(ctx.ui.getState().activePoiGroups).toEqual([]);
  expect(ctx.ui.getState().activeEnrichments).not.toContain("pois");
  // The waypoint family never touches the segment engine teardown.
  expect(map.endSegmentEdit).not.toHaveBeenCalled();
});

test("teardownActiveEditSession on a zone disposes the engine, refreshes the tiles after, and clears the session", () => {
  // Record the order so the tile bust lands AFTER the engine teardown: the panel
  // close (sidenav-back) routes through this teardown, and the refetch must run
  // once the engine is gone (the setTiles-mid-edit constraint) so a zone saved
  // during the still-armed edit shows its current geometry, not the stale tile,
  // when the suppression filter clears.
  const calls: string[] = [];
  const map = createMapClientSpy(vi.fn, {
    endZoneEdit: () => {
      calls.push("endZoneEdit");
    },
    refreshZoneTiles: () => {
      calls.push("refreshZoneTiles");
    },
  });
  const ctx = teardownCtx(map);
  ctx.ui
    .getState()
    .beginZoneEdit({ intent: "edit", level: "warning", mode: "polygon", zoneId: "zone-a" });

  teardownActiveEditSession(ctx);

  // The zone engine is disposed and the tiles refreshed, in that order.
  expect(calls).toEqual(["endZoneEdit", "refreshZoneTiles"]);
  // The store session is cleared.
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
  // The zone family never touches the segment/waypoint engine teardown, nor the
  // itinerary tile bust (it refreshes ZONE tiles, the itinerary families refresh
  // itinerary tiles).
  expect(map.endSegmentEdit).not.toHaveBeenCalled();
  expect(map.endWaypointEdit).not.toHaveBeenCalled();
  expect(map.refreshItineraryTilesWhenSettled).not.toHaveBeenCalled();
});

test("teardownActiveEditSession is a no-op when no authoring session is open", () => {
  const map = createMapClientSpy(vi.fn);
  const ctx = teardownCtx(map);

  teardownActiveEditSession(ctx);

  // Neither family's teardown fires when nothing is armed.
  expect(map.endSegmentEdit).not.toHaveBeenCalled();
  expect(map.endWaypointEdit).not.toHaveBeenCalled();
  // The zone family's teardown does not fire either when nothing is armed.
  expect(map.endZoneEdit).not.toHaveBeenCalled();
  expect(map.refreshZoneTiles).not.toHaveBeenCalled();
  // No tile bust of either kind fires when nothing is armed.
  expect(map.refreshItineraryTilesWhenSettled).not.toHaveBeenCalled();
  expect(map.refreshItineraryTiles).not.toHaveBeenCalled();
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
});

test("collabLockedError tags the structured failure with the peer holder id", () => {
  expect(collabLockedError("peer-1")).toEqual({
    code: "collab-locked",
    error: "collab-locked: peer-1",
    ok: false,
  });
  // An unknown holder tags the empty suffix so the observer can fall back to a
  // generic phrase.
  expect(collabLockedError()).toEqual({
    code: "collab-locked",
    error: "collab-locked: ",
    ok: false,
  });
});

test("guardCollabLock blocks an entity a different collaborator holds, naming the holder", () => {
  const ctx = collabCtx("me");
  ctx.ui.getState().collabSetLock(editorResource, "segment", "seg-a", "peer-1");

  const blocked = guardCollabLock(ctx, "segment", "seg-a");

  expect(blocked).toEqual({ code: "collab-locked", error: "collab-locked: peer-1", ok: false });
});

test("guardCollabLock allows a free entity and one the local user holds", () => {
  const ctx = collabCtx("me");

  // No lock on the entity → allowed.
  expect(guardCollabLock(ctx, "segment", "seg-a")).toBeNull();

  // A lock the local user holds → allowed (defensive; the slice normally holds only
  // peers' locks, self-echoes being dropped).
  ctx.ui.getState().collabSetLock(editorResource, "waypoint", "wp-a", "me");
  expect(guardCollabLock(ctx, "waypoint", "wp-a")).toBeNull();
});

test("guardCollabLock allows a free entity without reading the viewer (the no-lock fast path)", () => {
  const ctx = collabCtx("me");
  // A viewer whose every read throws: a free entity never touches it, so a lock-aware edit is
  // inert on a surface that carries no collaboration state.
  ctx.viewer = new Proxy(ctx.viewer, {
    get: () => {
      throw new Error("The viewer was read for an entity nobody holds.");
    },
  });

  expect(guardCollabLock(ctx, "segment", "seg-free")).toBeNull();
});

test("acquireCollabLock fails fast on a slice lock without reaching the server seam", async () => {
  const collab = collabSeamSpy();
  const ctx = collabCtx("me", collab);
  ctx.ui.getState().collabSetLock(editorResource, "segment", "seg-a", "peer-1");

  const result = await acquireCollabLock(ctx, "segment", "seg-a");

  expect(result).toEqual({ code: "collab-locked", error: "collab-locked: peer-1", ok: false });
  // The fast local fail means no server round-trip.
  expect(collab.acquireLock).not.toHaveBeenCalled();
});

test("acquireCollabLock acquires through the seam and returns null on grant", async () => {
  const collab = collabSeamSpy({ acquired: true });
  const ctx = collabCtx("me", collab);

  const result = await acquireCollabLock(ctx, "segment", "seg-a");

  expect(result).toBeNull();
  expect(collab.acquireLock).toHaveBeenCalledWith({ id: "seg-a", kind: "segment" });
});

test("acquireCollabLock fails with the holder when the seam refuses", async () => {
  const collab = collabSeamSpy({ acquired: false, holderId: "peer-2" });
  const ctx = collabCtx("me", collab);

  const result = await acquireCollabLock(ctx, "zone", "zone-a");

  expect(result).toEqual({ code: "collab-locked", error: "collab-locked: peer-2", ok: false });
});

test("acquireCollabLock classifies a refused write instead of reporting contention", async () => {
  // A refusal of the collab write itself (here a 400) is no held lock. Read as
  // "not acquired, no holder", it would report a collaborator editing an entity minted a
  // moment earlier. The classified code and the server's own sentence are what say what failed.
  const collab: CollabSeam = {
    acquireLock: vi.fn(async () => {
      throw Object.assign(new Error("collab signal: 400"), {
        errors: [{ message: "value is required but missing" }],
        status: 400,
      });
    }),
    clearDraft: vi.fn(),
    releaseLock: vi.fn(),
  };
  const ctx = collabCtx("me", collab);

  const result = await acquireCollabLock(ctx, "segment", "seg-a");

  expect(result).toEqual({
    code: "invalid-input",
    detail: "value is required but missing",
    error: "collab signal: 400",
    ok: false,
  });
});

test("acquireCollabLock classifies a server fault as internal, not as a peer", async () => {
  const collab: CollabSeam = {
    acquireLock: vi.fn(async () => {
      throw Object.assign(new Error("collab signal: 500"), { status: 500 });
    }),
    clearDraft: vi.fn(),
    releaseLock: vi.fn(),
  };
  const ctx = collabCtx("me", collab);

  const result = await acquireCollabLock(ctx, "waypoint", "wp-a");

  expect(result).toMatchObject({ code: "internal", ok: false });
});

test("acquireCollabLock classifies a forbidden acquire as forbidden", async () => {
  // A member without edit access asking for a lock is refused on THEIR permissions. Naming a
  // phantom collaborator sends them looking for a teammate instead of at their own role.
  const collab: CollabSeam = {
    acquireLock: vi.fn(async () => {
      throw Object.assign(new Error("collab signal: 403"), { status: 403 });
    }),
    clearDraft: vi.fn(),
    releaseLock: vi.fn(),
  };
  const ctx = collabCtx("me", collab);

  const result = await acquireCollabLock(ctx, "segment", "seg-a");

  expect(result).toMatchObject({ code: "forbidden", ok: false });
});

/**
 * collabSessionSeam wires a real collaboration session as the lock seam, as a host does: the
 * session's own lock verbs behind `ctx.collab`, over a transport that answers every signal
 * with `answer`, and with `canEdit` the host's answer to whether the member may edit.
 */
const collabSessionSeam = (
  canEdit: () => boolean,
  answer: CollabTransport["sendSignal"],
): { readonly seam: CollabSeam; readonly sendSignal: Mock<CollabTransport["sendSignal"]> } => {
  const sendSignal = vi.fn<CollabTransport["sendSignal"]>(answer);
  const session = new CollabEngine({
    bus: { dispatchUnsafe: () => undefined },
    canEdit,
    ctx: { viewer: { getUserId: () => "me" } },
    resource: { id: "itin-1", kind: "itineraries" },
    tools: studioCollabTools,
    transport: { sendSignal, subscribeEditor: () => () => {}, subscribeList: () => () => {} },
  });

  return {
    seam: {
      acquireLock: (entity) => session.acquireLock(entity),
      clearDraft: (entity) => session.clearDraft(entity),
      releaseLock: (entity) => session.releaseLock(entity),
    },
    sendSignal,
  };
};

test("acquireCollabLock answers a lock the host refuses a viewer as it answers the API's 403 for it", async () => {
  // A member who only watches is offered the edit, and the session refuses the lock before the
  // API is asked. Read as a fault of the studio, the reader is told something broke; it is the
  // refusal the API answers the same lock with, and reads as that refusal does.
  const local = collabSessionSeam(
    () => false,
    async () => ({ ok: true }),
  );
  const server = collabSessionSeam(
    () => true,
    async () => {
      throw new MountayaForbiddenError(
        "postItineraryCollab: 403 FORBIDDEN You do not have permission to perform this action.",
        403,
        [
          {
            extensions: { code: "FORBIDDEN" },
            message: "You do not have permission to perform this action",
          },
        ],
      );
    },
  );

  const refusedLocally = await acquireCollabLock(collabCtx("me", local.seam), "segment", "seg-a");
  const refusedByApi = await acquireCollabLock(collabCtx("me", server.seam), "segment", "seg-a");

  expect(local.sendSignal).not.toHaveBeenCalled();
  expect(refusedLocally).toMatchObject({ code: "forbidden", detail: undefined, ok: false });
  expect(refusedByApi).toMatchObject({ code: "forbidden", ok: false });

  // With no sentence of the API's to show, the reader reads the studio's own words for the code.
  const failure = studioStrings.en.failure;
  expect(
    refusedLocally === null ? null : failureAlertFor(refusedLocally, "Couldn't edit.", failure),
  ).toEqual({ level: "error", message: `Couldn't edit. ${failure.forbidden}` });
});

test("acquireCollabLock classifies a dropped socket rather than inventing a holder", async () => {
  const collab: CollabSeam = {
    acquireLock: vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }),
    clearDraft: vi.fn(),
    releaseLock: vi.fn(),
  };
  const ctx = collabCtx("me", collab);

  const result = await acquireCollabLock(ctx, "segment", "seg-a");

  expect(result).toEqual({
    code: "internal",
    detail: undefined,
    error: "Failed to fetch",
    ok: false,
  });
});

test("acquireCollabLock is an allowed no-op when there is no collab seam", async () => {
  const ctx = collabCtx("me");

  const result = await acquireCollabLock(ctx, "segment", "seg-a");

  expect(result).toBeNull();
});

test("releaseCollabEntity clears the draft and releases the lock through the seam", () => {
  const collab = collabSeamSpy();
  const ctx = collabCtx("me", collab);

  releaseCollabEntity(ctx, "segment", "seg-a");

  expect(collab.clearDraft).toHaveBeenCalledWith({ id: "seg-a", kind: "segment" });
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "seg-a", kind: "segment" });
});

test("releaseCollabEntity is a no-op when there is no collab seam", () => {
  const ctx = collabCtx("me");

  // A personal itinerary has no seam; the release must not throw.
  expect(() => releaseCollabEntity(ctx, "segment", "seg-a")).not.toThrow();
});

test("releaseCollabEntity throws nothing when the seam throws, and still asks for the release", () => {
  // A seam whose socket has closed may throw from either call, and a teardown runs after the
  // write it follows has landed.
  const collab: CollabSeam = {
    acquireLock: vi.fn(async () => ({ acquired: true })),
    clearDraft: vi.fn(() => {
      throw new Error("collab socket closed");
    }),
    releaseLock: vi.fn(() => {
      throw new Error("collab socket closed");
    }),
  };
  const ctx = collabCtx("me", collab);

  expect(() => releaseCollabEntity(ctx, "segment", "seg-a")).not.toThrow();

  expect(collab.clearDraft).toHaveBeenCalledWith({ id: "seg-a", kind: "segment" });
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "seg-a", kind: "segment" });
});

test("releaseCollabEntity absorbs a release the seam rejects", async () => {
  const collab: CollabSeam = {
    acquireLock: vi.fn(async () => ({ acquired: true })),
    clearDraft: vi.fn(),
    releaseLock: vi.fn(async () => {
      throw new Error("collab signal: 500");
    }),
  };
  const ctx = collabCtx("me", collab);

  releaseCollabEntity(ctx, "waypoint", "wp-a");
  // The rejection settles here. An unhandled one fails the run.
  await Promise.resolve();
  await Promise.resolve();

  expect(collab.releaseLock).toHaveBeenCalledTimes(1);
});

test("releaseCollabEntity settles once the seam's release has, for a caller that awaits it", async () => {
  // A publish must find the lock given back before it is sent, so it awaits the teardown.
  const order: string[] = [];
  let released: () => void = () => {};
  const collab: CollabSeam = {
    acquireLock: vi.fn(async () => ({ acquired: true })),
    clearDraft: vi.fn(),
    releaseLock: vi.fn(
      () =>
        new Promise<void>((resolve) => {
          released = () => {
            order.push("released");
            resolve();
          };
        }),
    ),
  };
  const ctx = collabCtx("me", collab);

  const settled = releaseCollabEntity(ctx, "zone", "zone-1").then(() => order.push("settled"));
  await Promise.resolve();
  expect(order).toEqual([]);

  released();
  await settled;

  expect(order).toEqual(["released", "settled"]);
});

test("releaseCollabEntity resolves where the seam rejects, throws, or is absent", async () => {
  const rejecting: CollabSeam = {
    acquireLock: vi.fn(async () => ({ acquired: true })),
    clearDraft: vi.fn(),
    releaseLock: vi.fn(async () => {
      throw new Error("collab signal: 500");
    }),
  };
  const throwing: CollabSeam = {
    ...rejecting,
    releaseLock: vi.fn(() => {
      throw new Error("collab socket closed");
    }),
  };

  // Never rejecting is what lets every teardown fire it and forget it.
  await expect(releaseCollabEntity(collabCtx("me", rejecting), "zone", "z")).resolves.toBe(
    undefined,
  );
  await expect(releaseCollabEntity(collabCtx("me", throwing), "zone", "z")).resolves.toBe(
    undefined,
  );
  await expect(releaseCollabEntity(collabCtx("me"), "zone", "z")).resolves.toBe(undefined);
});

test("guardEditBegin refuses every family's begin while a split pick is armed", () => {
  const ui = createUiStore();
  ui.getState().setSegmentSplitPick({ itineraryId: "itin-1", segmentId: "seg-a" });

  // The pick holds the cursor lock, the base-map block and the pointer tooltip an edit mounts,
  // and none of the three is counted, so an edit armed over it would lose them when the pick
  // ends.
  for (const requested of [
    { kind: "directions", segmentId: "seg-b" },
    { kind: "linestring", segmentId: "seg-a" },
    { kind: "point", waypointId: "wp-a" },
    { kind: "poi-pick", waypointId: "wp-a" },
    { kind: "zone", zoneId: "zone-a" },
  ] as const) {
    expect(guardEditBegin(ui.getState(), requested), requested.kind).toEqual({
      code: "edit-in-progress",
      error: "edit-in-progress: split-pick",
      ok: false,
    });
  }

  ui.getState().setSegmentSplitPick(null);
  expect(guardEditBegin(ui.getState(), { kind: "point", waypointId: "wp-a" })).toBeNull();
});

test("teardownActiveEditSession disarms a split pick, with a session armed or none", () => {
  const ctx = teardownCtx(createMapClientSpy(vi.fn));
  ctx.ui.getState().setSegmentSplitPick({ itineraryId: "itin-1", segmentId: "seg-a" });

  teardownActiveEditSession(ctx);

  // Leaving the editor leaves no pick that names a segment of an itinerary that is closed.
  expect(ctx.ui.getState().segmentSplitPick).toBeNull();
});

test("guardEditBeginUnderLock lets a begin arm when nothing armed while its lock was out", () => {
  const collab = collabSeamSpy();
  const ctx = collabCtx("me", collab);

  expect(guardEditBeginUnderLock(ctx, { kind: "point", waypointId: "wp-a" })).toBeNull();
  expect(collab.releaseLock).not.toHaveBeenCalled();
});

test("guardEditBeginUnderLock refuses a begin another one overtook, and gives back the lock of each family's entity", () => {
  for (const [requested, entity] of [
    [
      { kind: "linestring", segmentId: "seg-b" },
      { id: "seg-b", kind: "segment" },
    ],
    [
      { kind: "poi-pick", waypointId: "wp-a" },
      { id: "wp-a", kind: "waypoint" },
    ],
    [
      { kind: "zone", zoneId: "zone-a" },
      { id: "zone-a", kind: "zone" },
    ],
  ] as const) {
    const collab = collabSeamSpy();
    const ctx = collabCtx("me", collab);
    // Another begin armed a segment edit while this one waited on its lock.
    ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

    expect(guardEditBeginUnderLock(ctx, requested), requested.kind).toEqual({
      code: "edit-in-progress",
      error: "edit-in-progress: directions",
      ok: false,
    });
    expect(collab.releaseLock).toHaveBeenCalledWith(entity);
    expect(collab.clearDraft).toHaveBeenCalledWith(entity);
  }
});

test("guardEditBeginUnderLock keeps the lock an engine armed on the same entity holds", () => {
  const collab = collabSeamSpy();
  const ctx = collabCtx("me", collab);
  // The same segment, armed in the other mode while this begin waited.
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const result = guardEditBeginUnderLock(ctx, { kind: "linestring", segmentId: "seg-a" });

  expect(result).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(collab.releaseLock).not.toHaveBeenCalled();
});

test("guardEditBeginUnderLock gives back the lock of a begin a split pick overtook", () => {
  const collab = collabSeamSpy();
  const ctx = collabCtx("me", collab);
  ctx.ui.getState().setSegmentSplitPick({ itineraryId: "itin-1", segmentId: "seg-a" });

  const result = guardEditBeginUnderLock(ctx, { kind: "point", waypointId: "wp-a" });

  // A pick takes no lock, so the one this begin was granted is nobody's to keep.
  expect(result).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "wp-a", kind: "waypoint" });
});

test("teardownActiveEditSession releases the collab lock for the armed session", () => {
  const collab = collabSeamSpy();
  const ctx: StudioToolContext = { ...teardownCtx(createMapClientSpy(vi.fn)), collab };
  ctx.ui.getState().beginZoneEdit({
    intent: "edit",
    level: "warning",
    mode: "polygon",
    zoneId: "zone-a",
  });

  teardownActiveEditSession(ctx);

  // The write-away teardown is the release point for a still-armed zone.
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "zone-a", kind: "zone" });
  expect(collab.clearDraft).toHaveBeenCalledWith({ id: "zone-a", kind: "zone" });
});

/** openZone is a saved zone a test opens in the zone surface, over the open itinerary. */
const openZone: Zone = {
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  end_at: null,
  etag: '"d1"',
  geojson: {
    geometry: { coordinates: [[]], type: "Polygon" },
    properties: {},
    type: "Feature",
  },
  has_unpublished_changes: false,
  id: "zone-a",
  is_private: true,
  level: "danger",
  mode: "polygon",
  name: "Open zone",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  source: null,
  start_at: null,
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
};

/**
 * leaveCtx wires a context the deleted-itinerary leave runs against: the open itinerary
 * (`itin-1`, with segments seg-a and seg-b), a spy map, a spy collaboration seam and a URL seam
 * whose writes are recorded.
 */
const leaveCtx = () => {
  const collab = collabSeamSpy();
  const map = createMapClientSpy(vi.fn);
  const url = fakeStudioUrlSeam();
  const ctx: StudioToolContext = {
    ...teardownCtx(map),
    collab,
    url,
  };
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  return { collab, ctx, map, url };
};

test("leaveDeletedItinerary leaves a zone surface opened over the itinerary with its reshape", () => {
  const { collab, ctx, map, url } = leaveCtx();
  // The reader opened a zone over the itinerary and is reshaping it.
  ctx.ui.getState().setOpenContent("zone");
  ctx.ui.getState().setActiveZone(openZone);
  ctx.ui.getState().setZonePreview({
    activity: "hiking-and-trail",
    bands: [],
    level: "danger",
    origin: [6, 45],
    queryKey: "preview-1",
  });
  ctx.ui
    .getState()
    .beginZoneEdit({ intent: "edit", level: "danger", mode: "polygon", zoneId: "zone-a" });

  leaveDeletedItinerary(ctx, "itin-1");

  // The zone still exists, so its surface, its preview and the reshape armed on it stay, with
  // the engine and the soft-lock the reshape holds.
  expect(ctx.ui.getState().openContent).toBe("zone");
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-a");
  expect(ctx.ui.getState().zonePreview?.queryKey).toBe("preview-1");
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("zone-a");
  expect(map.endZoneEdit).not.toHaveBeenCalled();
  expect(collab.releaseLock).not.toHaveBeenCalled();
  // What showed the itinerary is gone from under the surface. One write, of the detail key and
  // no other: compared strictly, since a key stated as undefined equals an absent one otherwise
  // and a patch that named `creating` would close the reader's create surface from the URL.
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(url.written).toStrictEqual([{ itinerary_id: undefined }]);
});

test("closing the zone surface after leaveDeletedItinerary lands on the list", () => {
  const { ctx } = leaveCtx();
  ctx.ui.getState().setOpenContent("zone");
  ctx.ui.getState().setActiveZone(openZone);
  ctx.ui
    .getState()
    .beginZoneEdit({ intent: "edit", level: "danger", mode: "polygon", zoneId: "zone-a" });
  leaveDeletedItinerary(ctx, "itin-1");

  returnFromZoneSurface(ctx);

  // No body slot, no zone and no itinerary: the sidenav shows the tree.
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
  expect(ctx.ui.getState().activeItinerary).toBeNull();
});

test("returnFromZoneSurface leaves a segment edit armed on the itinerary behind, with its engine, its lock and its hand-off", () => {
  const { collab, ctx, map } = leaveCtx();
  // The reader opened a zone over the itinerary, then began an edit of one of its segments.
  ctx.ui.getState().setOpenContent("zone");
  ctx.ui.getState().setActiveZone(openZone);
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  ctx.ui.getState().setAgentHandoff({ id: "seg-a", kind: "segment" });

  returnFromZoneSurface(ctx);

  // The surface and the zone it showed are gone.
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().activeZone).toBeNull();
  // The edit is of the itinerary the close shows again, and none of it is the zone's to end.
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
  expect(map.endSegmentEdit).not.toHaveBeenCalled();
  expect(collab.releaseLock).not.toHaveBeenCalled();
  expect(ctx.ui.getState().agentHandoff).toEqual({ id: "seg-a", kind: "segment" });
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
});

test("returnFromZoneSurface leaves a waypoint session armed on the itinerary behind", () => {
  const { collab, ctx, map } = leaveCtx();
  ctx.ui.getState().setOpenContent("zone");
  ctx.ui.getState().setActiveZone(openZone);
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: null,
    initialName: "",
    intent: "update",
    mode: "point",
    waypointId: "wp-a",
  });

  returnFromZoneSurface(ctx);

  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().waypointEditSession?.waypointId).toBe("wp-a");
  expect(map.endWaypointEdit).not.toHaveBeenCalled();
  expect(collab.releaseLock).not.toHaveBeenCalled();
});

test("returnFromZoneSurface leaves a split pick armed on a segment of the itinerary behind", () => {
  const { ctx } = leaveCtx();
  ctx.ui.getState().setOpenContent("zone");
  ctx.ui.getState().setActiveZone(openZone);
  ctx.ui.getState().setSegmentSplitPick({ itineraryId: "itin-1", segmentId: "seg-a" });

  returnFromZoneSurface(ctx);

  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().segmentSplitPick).toEqual({ itineraryId: "itin-1", segmentId: "seg-a" });
});

test("returnFromZoneSurface ends the reshape armed on its zone and lowers the hand-off a run named on it", () => {
  const { collab, ctx, map } = leaveCtx();
  ctx.ui.getState().setOpenContent("zone");
  ctx.ui.getState().setActiveZone(openZone);
  ctx.ui
    .getState()
    .beginZoneEdit({ intent: "edit", level: "danger", mode: "polygon", zoneId: "zone-a" });
  ctx.ui.getState().setAgentHandoff({ id: "zone-a", kind: "zone" });

  returnFromZoneSurface(ctx);

  // The zone's own session leaves with its surface: its engine, its soft-lock and its hand-off.
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
  expect(map.endZoneEdit).toHaveBeenCalledTimes(1);
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "zone-a", kind: "zone" });
  expect(ctx.ui.getState().agentHandoff).toBeNull();
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
});

test("leaveDeletedItinerary clears the slot before it writes the URL, so a host that mirrors the write into an activation tears nothing down", async () => {
  const bus = studioToolBus();
  const { collab, ctx: base, map } = leaveCtx();
  // A host whose URL state reaches the studio in the turn of the write: the detail key leaving
  // is dispatched as an activation of no itinerary before the write returns.
  const mirrored: Array<ReturnType<typeof bus.dispatch>> = [];
  const ctx: StudioToolContext = {
    ...base,
    capabilities: new Set<StudioCapability>(["authenticated", "editor", "embedding"]),
    url: {
      ...inertStudioUrlSeam,
      write: () => {
        mirrored.push(bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: null }));
      },
    },
  };
  ctx.ui.getState().setOpenContent("zone");
  ctx.ui.getState().setActiveZone(openZone);
  ctx.ui
    .getState()
    .beginZoneEdit({ intent: "edit", level: "danger", mode: "polygon", zoneId: "zone-a" });

  leaveDeletedItinerary(ctx, "itin-1");
  const activations = await Promise.all(mirrored);

  // The activation finds the slot already empty, so it is no departure and discards no session.
  expect(activations).toHaveLength(1);
  expect(activations[0]?.ok).toBe(true);
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("zone-a");
  expect(ctx.ui.getState().openContent).toBe("zone");
  expect(map.endZoneEdit).not.toHaveBeenCalled();
  expect(collab.releaseLock).not.toHaveBeenCalled();
  expect(ctx.ui.getState().activeItinerary).toBeNull();
});

test("leaveDeletedItinerary tears down the itinerary's own edit, its selection and its split pick", () => {
  const { collab, ctx, map, url } = leaveCtx();
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  ctx.ui.getState().setAgentHandoff({ id: "seg-a", kind: "segment" });
  ctx.ui.getState().setSegmentSplitPick({ itineraryId: "itin-1", segmentId: "seg-b" });

  leaveDeletedItinerary(ctx, "itin-1");

  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(map.endSegmentEdit).toHaveBeenCalledTimes(1);
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "seg-a", kind: "segment" });
  expect(ctx.ui.getState().agentHandoff).toBeNull();
  expect(ctx.ui.getState().segmentSplitPick).toBeNull();
  expect(ctx.ui.getState().selection).toBeNull();
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  // The detail key alone, compared strictly: no surface of the reader's is closed from the URL.
  expect(url.written).toStrictEqual([{ itinerary_id: undefined }]);
});

test("leaveDeletedItinerary clears a selection that names an entity of the itinerary", () => {
  const { ctx } = leaveCtx();
  ctx.ui.getState().select({ id: "wp-a", kind: "waypoint" });

  leaveDeletedItinerary(ctx, "itin-1");

  expect(ctx.ui.getState().selection).toBeNull();
});

test("leaveDeletedItinerary leaves an edit of an import draft, with the draft and its surface", () => {
  const { collab, ctx, map } = leaveCtx();
  // An import whose draft is open takes every segment and waypoint edit, so the session armed
  // here edits the draft and not the itinerary behind the surface.
  ctx.ui.getState().setOpenContent("import");
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().setImportDraft({ activityId: "activity-1", segments: [], waypoints: [] });
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "draft-seg" });
  ctx.ui.getState().select({ id: "draft-seg", kind: "segment" });

  leaveDeletedItinerary(ctx, "itin-1");

  expect(ctx.ui.getState().openContent).toBe("import");
  expect(ctx.ui.getState().importSession?.draft).not.toBeNull();
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("draft-seg");
  expect(ctx.ui.getState().selection).toEqual({ id: "draft-seg", kind: "segment" });
  expect(map.endSegmentEdit).not.toHaveBeenCalled();
  expect(collab.releaseLock).not.toHaveBeenCalled();
  expect(ctx.ui.getState().activeItinerary).toBeNull();
});

test("leaveDeletedItinerary leaves everything for an itinerary that is not the one open", () => {
  const { ctx, map, url } = leaveCtx();
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  ctx.ui.getState().setSegmentSplitPick({ itineraryId: "itin-1", segmentId: "seg-b" });

  leaveDeletedItinerary(ctx, "itin-other");

  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
  expect(ctx.ui.getState().segmentSplitPick).not.toBeNull();
  expect(map.endSegmentEdit).not.toHaveBeenCalled();
  expect(url.written).toEqual([]);
});

test("leaveDeletedItinerary runs with no map, no collaboration seam and no URL seam", () => {
  const ctx = collabCtx("me");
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

  expect(() => leaveDeletedItinerary(ctx, "itin-1")).not.toThrow();

  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(ctx.ui.getState().activeItinerary).toBeNull();
});

/**
 * switchCtx wires a context for the co-pilot-switch helper: a real UI store (whose
 * agentDriving flag the helper reads) and a tab surface whose reset is spied on. The
 * other tab methods are inert stubs the helper never reaches.
 */
const switchCtx = (
  agentDriving = false,
): { ctx: StudioToolContext; reset: ReturnType<typeof vi.fn> } => {
  const ui = createUiStore();
  ui.getState().setAgentDriving(agentDriving);
  const reset = vi.fn();
  const tabs: TabSurface = {
    addCopilotTab: vi.fn(() => ""),
    closeCopilotTab: vi.fn(),
    countOpen: vi.fn(() => 0),
    openCopilot: vi.fn(() => ""),
    reset,
    setActiveTab: vi.fn(),
  };

  return {
    ctx: {
      capabilities: new Set<StudioCapability>(["authenticated", "editor"]),
      map: null,
      saveFile: inertStudioSaveFile,
      tabs,
      ui,
      viewer: fakeViewer(),
    },
    reset,
  };
};

test("maybeResetCopilotOnSwitch resets the co-pilot when opening a different resource", () => {
  const { ctx, reset } = switchCtx();

  maybeResetCopilotOnSwitch(ctx, "itinerary-a", "itinerary-b");

  expect(reset).toHaveBeenCalledTimes(1);
});

test("maybeResetCopilotOnSwitch resets when opening a resource from none, so a prior thread cannot leak in", () => {
  const { ctx, reset } = switchCtx();

  maybeResetCopilotOnSwitch(ctx, null, "zone-a");

  expect(reset).toHaveBeenCalledTimes(1);
});

test("maybeResetCopilotOnSwitch leaves the co-pilot alone on a re-activate of the same resource", () => {
  const { ctx, reset } = switchCtx();

  maybeResetCopilotOnSwitch(ctx, "itinerary-a", "itinerary-a");

  expect(reset).not.toHaveBeenCalled();
});

test("maybeResetCopilotOnSwitch does not reset on clearing the resource (leaving to the list)", () => {
  const { ctx, reset } = switchCtx();

  maybeResetCopilotOnSwitch(ctx, "itinerary-a", null);

  expect(reset).not.toHaveBeenCalled();
});

test("maybeResetCopilotOnSwitch never resets while the co-pilot is driving", () => {
  // A switch that lands mid-run (the agent's own edit changing the id) must not close the
  // running thread out from under it.
  const { ctx, reset } = switchCtx(true);

  maybeResetCopilotOnSwitch(ctx, "itinerary-a", "itinerary-b");

  expect(reset).not.toHaveBeenCalled();
});

test("editBeginSubject reads a staged draft only while its surface shows", () => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(makeItinerary());
  ui.getState().openImport("gpx");
  ui.getState().stageImportDraft({ activityId: null, segments: [], waypoints: [] });
  const draftId = ui.getState().importSession?.draftId ?? null;
  expect(draftId).not.toBeNull();

  // The reader left the import by the back: its draft is kept and nobody sees it, so a begin
  // is asked on the itinerary in the editor.
  expect(editBeginSubject(ui.getState())).toEqual({ draftId: null, itineraryId: "itin-1" });

  ui.getState().setOpenContent("import");
  expect(editBeginSubject(ui.getState())).toEqual({ draftId, itineraryId: null });
});

test.each([["import"], ["suggest"]] as const)(
  "guardEditBegin refuses a segment's and a waypoint's begin while the %s surface shows with no draft staged",
  (content) => {
    const ui = createUiStore();
    ui.getState().setActiveItinerary(makeItinerary());
    if (content === "import") {
      ui.getState().openImport("gpx");
    } else {
      ui.getState().openSuggest();
    }
    ui.getState().setOpenContent(content);
    const surface = content === "import" ? "import" : "suggest-itineraries";

    // The editor's subject is the surface's draft or nothing: an edit armed on the itinerary
    // behind would be handed to the draft the surface stages next.
    for (const requested of [
      { kind: "directions", segmentId: "seg-a" },
      { kind: "linestring", segmentId: "seg-new" },
      { kind: "point", waypointId: "wp-a" },
      { kind: "poi-pick", waypointId: "wp-new" },
    ] as const) {
      expect(guardEditBegin(ui.getState(), requested), requested.kind).toEqual({
        code: "draft-open",
        error: `begin edit: the ${surface} surface is showing with no draft staged, so the itinerary behind it takes no edit; stage a draft or close the surface first`,
        ok: false,
      });
    }

    // A zone is no part of the itinerary behind, and its own surface takes the slot.
    expect(guardEditBegin(ui.getState(), { kind: "zone", zoneId: "zone-a" })).toBeNull();

    // With a draft staged the begin is the draft's.
    if (content === "import") {
      ui.getState().stageImportDraft({ activityId: null, segments: [], waypoints: [] });
    } else {
      ui.getState().stageSuggestDraft({ activityId: null, segments: [], waypoints: [] });
    }
    expect(guardEditBegin(ui.getState(), { kind: "linestring", segmentId: "0" })).toBeNull();

    // And with the slot showing no surface the itinerary takes its edits again, whatever
    // session stands.
    ui.getState().setOpenContent(null);
    expect(guardEditBegin(ui.getState(), { kind: "directions", segmentId: "seg-a" })).toBeNull();
  },
);

test("leaveDeletedItinerary ends the itinerary's own edit when the only draft is one nobody sees", () => {
  const { ctx, map } = leaveCtx();
  // An import the reader left by the back keeps its draft. The edit armed since is of the
  // itinerary, and it leaves with it.
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().stageImportDraft({ activityId: "activity-1", segments: [], waypoints: [] });
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });
  ctx.ui.getState().select({ id: "seg-a", kind: "segment" });

  leaveDeletedItinerary(ctx, "itin-1");

  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(ctx.ui.getState().selection).toBeNull();
  expect(map.endSegmentEdit).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().importSession?.draft).not.toBeNull();
});

test("editBeginSubject is nothing while an import or a suggest surface shows with no draft staged", () => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(makeItinerary());
  ui.getState().openSuggest();
  ui.getState().setOpenContent("suggest");

  // The editor's subject is the surface's draft or nothing: never the itinerary behind it.
  expect(editBeginSubject(ui.getState())).toEqual({ draftId: null, itineraryId: null });
});

test("a begin asked on a draft that is dropped while its lock is out is refused behind the surface that still shows, and its lock given back", () => {
  const collab = collabSeamSpy();
  const ctx = collabCtx("me", collab);
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().stageImportDraft({ activityId: null, segments: [], waypoints: [] });
  ctx.ui.getState().setOpenContent("import");
  const requested = { kind: "point", waypointId: "0" } as const;
  expect(guardEditBegin(ctx.ui.getState(), requested)).toBeNull();
  const askedOn = editBeginSubject(ctx.ui.getState());

  // The reader steps back to the file step while the soft-lock is out.
  ctx.ui.getState().setImportDraft(null);

  // The surface shows with no draft, so the edit would be armed on the itinerary behind it.
  expect(guardEditBeginUnderLock(ctx, requested)).toMatchObject({ code: "draft-open", ok: false });
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "0", kind: "waypoint" });
  // The subject the begin was asked on is read as left too, whichever read answers first.
  expect(editBeginSubjectLeft(askedOn, ctx.ui.getState())).toBe(true);
});

test("a begin asked on the itinerary is refused when an import surface opens while its lock is out", () => {
  const collab = collabSeamSpy();
  const ctx = collabCtx("me", collab);
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  const requested = { kind: "linestring", segmentId: "seg-a" } as const;
  expect(guardEditBegin(ctx.ui.getState(), requested)).toBeNull();
  const askedOn = editBeginSubject(ctx.ui.getState());

  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().setOpenContent("import");

  // An edit armed now would be handed to the draft the surface stages next.
  expect(guardEditBeginUnderLock(ctx, requested)).toMatchObject({ code: "draft-open", ok: false });
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "seg-a", kind: "segment" });
  expect(editBeginSubjectLeft(askedOn, ctx.ui.getState())).toBe(true);
});

test.each([["import"], ["suggest"]] as const)(
  "guardDraftCommit lets the commit of a staged %s draft through over an edit of that draft",
  (session) => {
    const ui = createUiStore();
    ui.getState().setActiveItinerary(makeItinerary());
    if (session === "import") {
      ui.getState().openImport("gpx");
      ui.getState().stageImportDraft({ activityId: null, segments: [], waypoints: [] });
    } else {
      ui.getState().openSuggest();
      ui.getState().stageSuggestDraft({ activityId: null, segments: [], waypoints: [] });
    }
    ui.getState().setOpenContent(session);

    expect(guardDraftCommit(ui.getState())).toBeNull();

    // What is armed while the surface shows is an edit of its draft, which the commit ends with
    // the draft.
    ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
    expect(guardDraftCommit(ui.getState())).toBeNull();
  },
);

test.each([["import"], ["suggest"]] as const)(
  "guardEditBegin refuses a begin that names an entity of the itinerary behind a staged %s draft, and lets the draft's own and a new one through",
  (content) => {
    const ui = createUiStore();
    ui.getState().setActiveItinerary(makeItinerary());
    // A draft of one segment, keyed "0" as a draft keys its rows.
    const draft = routedSegmentToDraft({
      activityId: "activity-1",
      analysis: null,
      color: "#1c7ed6",
      distanceMeters: 1200,
      durationSeconds: 900,
      elevation: null,
      name: "First Leg",
      routedGeometry: {
        coordinates: [
          [6, 45],
          [6.1, 45.1],
        ],
        type: "LineString",
      },
      vias: [
        [6, 45],
        [6.1, 45.1],
      ],
    });
    if (content === "import") {
      ui.getState().openImport("gpx");
      ui.getState().stageImportDraft(draft);
    } else {
      ui.getState().openSuggest();
      ui.getState().stageSuggestDraft(draft);
    }
    ui.getState().setOpenContent(content);
    const surface = content === "import" ? "import" : "suggest-itineraries";

    // The editor's subject is the draft: a begin that names a segment or a waypoint the
    // itinerary behind holds would arm it there, and its commit would reach the draft.
    for (const requested of [
      { kind: "directions", segmentId: "seg-a" },
      { kind: "linestring", segmentId: "seg-b" },
      { kind: "point", waypointId: "wp-a" },
      { kind: "poi-pick", waypointId: "wp-b" },
    ] as const) {
      expect(guardEditBegin(ui.getState(), requested), requested.kind).toEqual({
        code: "draft-open",
        error: `begin edit: the ${surface} surface is showing its draft, and the begin names an entity of the itinerary behind it, which takes no edit; close the surface first`,
        ok: false,
      });
    }

    // The draft's own segment, and a segment or a waypoint drawn from scratch into the draft.
    expect(guardEditBegin(ui.getState(), { kind: "directions", segmentId: "0" })).toBeNull();
    expect(guardEditBegin(ui.getState(), { kind: "linestring", segmentId: "seg-new" })).toBeNull();
    expect(guardEditBegin(ui.getState(), { kind: "point", waypointId: "wp-new" })).toBeNull();

    // An id both hold is the draft's while its surface shows.
    const behind = makeItinerary();
    ui.getState().setActiveItinerary({
      ...behind,
      segments: behind.segments.map((segment, index) =>
        index === 0 ? { ...segment, id: "0" } : segment,
      ),
    });
    expect(guardEditBegin(ui.getState(), { kind: "directions", segmentId: "0" })).toBeNull();

    // With the slot showing no surface the itinerary takes its edits again, whatever draft its
    // session holds.
    ui.getState().setOpenContent(null);
    expect(guardEditBegin(ui.getState(), { kind: "directions", segmentId: "seg-b" })).toBeNull();
  },
);

test("a create's hold refuses every begin, every switch of the editor and every draft commit with edit-in-progress: create", () => {
  const ui = createUiStore();
  ui.getState().reserveEditor({ kind: "create" });
  const refusal = editInProgressError("create");

  expect(guardEditBegin(ui.getState(), { kind: "linestring", segmentId: "seg-a" })).toEqual(
    refusal,
  );
  expect(guardEditBegin(ui.getState(), { kind: "point", waypointId: "wp-a" })).toEqual(refusal);
  expect(guardEditBegin(ui.getState(), { kind: "zone", zoneId: "zone-a" })).toEqual(refusal);
  expect(guardEditorTaken(ui.getState())).toEqual(refusal);
  // The committed session's own surface shows, and a second commit of it is refused all the same.
  ui.getState().openImport("gpx");
  ui.getState().setOpenContent("import");
  expect(guardDraftCommit(ui.getState())).toEqual(refusal);
});

test("a create releases only the hold it wrote", () => {
  const ui = createUiStore();
  const first = { kind: "create" } as const;
  const second = { kind: "create" } as const;
  ui.getState().reserveEditor(first);
  ui.getState().reserveEditor(second);

  ui.getState().releaseEditor(first);
  expect(ui.getState().editorReservation).toBe(second);
  ui.getState().releaseEditor(second);
  expect(ui.getState().editorReservation).toBeNull();
});
