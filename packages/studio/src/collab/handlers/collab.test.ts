import { expect, test, vi } from "vite-plus/test";

import type { ResourceRef, Zone } from "@mountaya/client";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { fakeMapClient, makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import type { StudioCache } from "../../data/rules/cache.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import {
  type FakeStudioCache,
  fakeStudioCache,
  fakeViewer,
  studioToolBus,
} from "../../testing/studio.js";
import { fakeStudioUrlSeam } from "../../testing/urlSeam.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { CollabEntityRef, CollabSeam, StudioToolContext } from "../../viewer/rules/context.js";
import {
  selectCollabLockHolder,
  selectCollabPeerDrafts,
  selectCollabPeers,
} from "../stores/collab.js";

/**
 * editorResource is the itinerary editor resource the collab receive-side tools
 * scope every frame under, so a dispatch lands in exactly that session's slice.
 */
const editorResource = { id: "itin-1", kind: "itineraries" } as const;

/** studioBus builds a bus loaded with the full studio set so a dispatch runs the real path. */
const studioBus = () => {
  const bus = studioToolBus();

  return bus;
};

/**
 * viewerCtx wires a read-only member context: only the "authenticated"
 * capability (no "editor"), the recording cache, a spy map, and a UI store. The collab
 * receive-side tools must apply against this (a viewer that cannot edit still mirrors
 * remote frames), so the tests dispatch through it. A test that needs a signed-in user
 * passes a seeded store, since the viewer seam reads an id but offers no way to set one.
 */
const viewerCtx = (cache = fakeStudioCache(), viewer = fakeViewer()): StudioToolContext => ({
  api: {
    cache,
    client: fakeStudioClient(),
    persistence: restStudioPersistence(fakeStudioClient()),
  },
  capabilities: new Set<StudioCapability>(["authenticated"]),
  map: fakeMapClient(),
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer,
});

/**
 * collabSeamSpy builds a ctx.collab whose lock-lifecycle methods are spies, so a
 * test asserts that a remote delete tearing down an in-progress edit released the
 * local user's soft-lock, without a live collaboration session.
 */
const collabSeamSpy = (): CollabSeam => ({
  acquireLock: vi.fn(async (_entity: CollabEntityRef) => ({ acquired: true })),
  clearDraft: vi.fn((_entity: CollabEntityRef) => {}),
  releaseLock: vi.fn(async (_entity: CollabEntityRef) => {}),
});

/**
 * heldCache is a recording cache whose evictions stay pending until `release` is called, which
 * is what a binding that awaits its refetches does for the length of a network round trip.
 * `reached` settles when the first eviction is asked for, so a test acts while it is pending.
 */
const heldCache = () => {
  const cache = fakeStudioCache();
  let release: () => void = () => undefined;
  let reach: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });

  const held: FakeStudioCache = {
    ...cache,
    invalidate: async (...keys) => {
      reach();
      await gate;
      await cache.invalidate(...keys);
    },
  };

  return { cache: held, reached, release: () => release() };
};

/** openZone is the saved zone a test opens in the zone surface. */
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
  id: "zone-1",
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

test("change.apply on an itinerary evicts every itinerary listing, the detail, and the specification", async () => {
  const bus = studioBus();
  const cache = fakeStudioCache();
  const ctx = viewerCtx(cache);

  const result = await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "updated",
    id: "itin-9",
    itineraryId: null,
    kind: "itinerary",
  });

  expect(result.ok).toBe(true);
  expect(cache.invalidated).toEqual([
    { kind: "itineraries" },
    { id: "itin-9", kind: "itinerary" },
    { id: "itin-9", kind: "itinerarySpecification" },
  ]);
});

test("change.apply on the ACTIVE itinerary being updated refreshes the tiles keyed to the bust token", async () => {
  const bus = studioBus();
  const ctx = viewerCtx();
  ctx.ui.getState().setActiveItinerary(makeItinerary()); // id "itin-1"

  await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "updated",
    bustToken: "1700000000007-0",
    id: "itin-1",
    itineraryId: null,
    kind: "itinerary",
  });

  expect(ctx.map?.refreshItineraryTiles).toHaveBeenCalledWith("1700000000007-0");
});

test("change.apply without a bust token still refreshes the active itinerary's tiles (wall-clock fallback)", async () => {
  const bus = studioBus();
  const ctx = viewerCtx();
  ctx.ui.getState().setActiveItinerary(makeItinerary()); // id "itin-1"

  await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "updated",
    id: "itin-1",
    itineraryId: null,
    kind: "itinerary",
  });

  expect(ctx.map?.refreshItineraryTiles).toHaveBeenCalledWith(undefined);
});

test("change.apply on a NON-active itinerary update does not refresh the local tiles", async () => {
  const bus = studioBus();
  const ctx = viewerCtx();
  ctx.ui.getState().setActiveItinerary(makeItinerary()); // active is "itin-1"

  await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "updated",
    id: "itin-other",
    itineraryId: null,
    kind: "itinerary",
  });

  expect(ctx.map?.refreshItineraryTiles).not.toHaveBeenCalled();
});

test("change.apply deleting the ACTIVE itinerary tears down the in-progress edit, releases the collab lock, and clears the slot + selection", async () => {
  const bus = studioBus();
  const collab = collabSeamSpy();
  const ctx: StudioToolContext = { ...viewerCtx(), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  // Arm a segment edit so the remote delete has an in-progress session to tear
  // down: the map engine is attached, the map locks held, and the collaboration
  // soft-lock taken. A bare slot clear would leak all of it.
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "deleted",
    id: "itin-1",
    itineraryId: null,
    kind: "itinerary",
  });

  // The editor slot and selection clear...
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(ctx.ui.getState().selection).toBeNull();
  // ...the armed segment edit is torn down (the store session cleared, the map
  // engine disposed)...
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(ctx.map?.endSegmentEdit).toHaveBeenCalled();
  // ...and the collaboration soft-lock the edit held is released through the seam,
  // so an abandoned edit does not hold the entity until the server TTL.
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "seg-a", kind: "segment" });
});

test("change.apply deleting the ACTIVE itinerary is nil-safe with no map, collab, or router seam", async () => {
  const bus = studioBus();
  // An embed / render-free shaped context: the persistence seam is present (the
  // delete branch runs after the api guard), but map, collab, and router are all
  // absent, so the teardown must degrade to a plain store clear without throwing.
  const ctx: StudioToolContext = {
    api: {
      cache: fakeStudioCache(),
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set<StudioCapability>(["authenticated"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: fakeViewer(),
  };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "deleted",
    id: "itin-1",
    itineraryId: null,
    kind: "itinerary",
  });

  // The delete still applies and clears the editor state; the absent seams never
  // throw.
  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
});

test("change.apply deleting the open itinerary leaves a zone surface opened over it with its reshape", async () => {
  const bus = studioBus();
  const collab = collabSeamSpy();
  const url = fakeStudioUrlSeam();
  const ctx: StudioToolContext = {
    ...viewerCtx(),
    collab,
    url,
  };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  // The reader opened a zone over the itinerary and is reshaping it.
  ctx.ui.getState().setOpenContent("zone");
  ctx.ui.getState().setActiveZone(openZone);
  ctx.ui
    .getState()
    .beginZoneEdit({ intent: "edit", level: "danger", mode: "polygon", zoneId: openZone.id });

  const result = await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "deleted",
    id: "itin-1",
    itineraryId: null,
    kind: "itinerary",
  });

  expect(result.ok).toBe(true);
  // The itinerary's own things are gone: its slot and the URL key of its detail, and no other.
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(url.written).toStrictEqual([{ itinerary_id: undefined }]);
  // The zone still exists: its surface, its slot and the reshape armed on it stay, with the
  // engine and the soft-lock the reshape holds.
  expect(ctx.ui.getState().openContent).toBe("zone");
  expect(ctx.ui.getState().activeZone?.id).toBe(openZone.id);
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe(openZone.id);
  expect(ctx.map?.endZoneEdit).not.toHaveBeenCalled();
  expect(collab.releaseLock).not.toHaveBeenCalled();
});

test("change.apply deleting a NON-active itinerary leaves the open editor intact", async () => {
  const bus = studioBus();
  const ctx = viewerCtx();
  ctx.ui.getState().setActiveItinerary(makeItinerary());

  await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "deleted",
    id: "itin-other",
    itineraryId: null,
    kind: "itinerary",
  });

  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
});

test("change.apply on a segment evicts the owning itinerary's detail + specification and refreshes active tiles", async () => {
  const bus = studioBus();
  const cache = fakeStudioCache();
  const ctx = viewerCtx(cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary()); // id "itin-1"

  await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "created",
    bustToken: "1700000000005-0",
    id: "seg-new",
    itineraryId: "itin-1",
    kind: "segment",
  });

  expect(cache.invalidated).toEqual([
    { id: "itin-1", kind: "itinerary" },
    { id: "itin-1", kind: "itinerarySpecification" },
  ]);
  // A listing is not a segment concern, so none is evicted here.
  expect(cache.invalidated).not.toContainEqual({ kind: "itineraries" });
  expect(ctx.map?.refreshItineraryTiles).toHaveBeenCalledWith("1700000000005-0");
});

test("change.apply on a waypoint of a non-active itinerary evicts its cache but skips the tile refresh", async () => {
  const bus = studioBus();
  const cache = fakeStudioCache();
  const ctx = viewerCtx(cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary()); // active "itin-1"

  await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "deleted",
    id: "wp-1",
    itineraryId: "itin-elsewhere",
    kind: "waypoint",
  });

  expect(cache.invalidated).toEqual([
    { id: "itin-elsewhere", kind: "itinerary" },
    { id: "itin-elsewhere", kind: "itinerarySpecification" },
  ]);
  expect(ctx.map?.refreshItineraryTiles).not.toHaveBeenCalled();
});

test("change.apply on a zone evicts the zone detail, every zone listing and the collections holding it, and refetches the zone tiles", async () => {
  const bus = studioBus();
  const cache = fakeStudioCache();
  const ctx = viewerCtx(cache);

  await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "updated",
    id: "zone-1",
    itineraryId: null,
    kind: "zone",
  });

  expect(cache.invalidated).toEqual([
    { id: "zone-1", kind: "zone" },
    { kind: "zones" },
    { filters: { zone_id: "zone-1" }, kind: "collections" },
  ]);
  expect(ctx.map?.refreshZoneTiles).toHaveBeenCalledTimes(1);
  // A zone bust carries no change-feed token, so the itinerary tile seam is untouched.
  expect(ctx.map?.refreshItineraryTiles).not.toHaveBeenCalled();
});

test("change.apply deleting a zone marks every collection listing and every collection's zones stale, since each serves the counts it changed", async () => {
  const bus = studioBus();
  const cache = fakeStudioCache();
  const ctx = viewerCtx(cache);

  const result = await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "deleted",
    id: "zone-1",
    itineraryId: null,
    kind: "zone",
  });

  expect(result.ok).toBe(true);
  // Whichever collections held the zone count one fewer, and a listing filtered by anything
  // else serves those counts too, so the families go rather than the zone's own filter.
  expect(cache.invalidated).toEqual([
    { id: "zone-1", kind: "zone" },
    { kind: "zones" },
    { kind: "collections" },
    { kind: "collectionZones" },
  ]);
  expect(cache.invalidated).not.toContainEqual({
    filters: { zone_id: "zone-1" },
    kind: "collections",
  });
  expect(ctx.map?.refreshZoneTiles).toHaveBeenCalledTimes(1);
});

test("change.apply creating a zone marks only the collections filtered by it, since no count moved", async () => {
  const bus = studioBus();
  const cache = fakeStudioCache();
  const ctx = viewerCtx(cache);

  await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "created",
    id: "zone-2",
    itineraryId: null,
    kind: "zone",
  });

  expect(cache.invalidated).toEqual([
    { id: "zone-2", kind: "zone" },
    { kind: "zones" },
    { filters: { zone_id: "zone-2" }, kind: "collections" },
  ]);
});

test("change.apply deleting the OPEN zone closes its surface, tears the reshape down and releases its lock", async () => {
  const bus = studioBus();
  const collab = collabSeamSpy();
  const ctx: StudioToolContext = { ...viewerCtx(), collab };
  // A zone opens over whatever the sidenav showed: here, an itinerary.
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setOpenContent("zone");
  ctx.ui.getState().setActiveZone(openZone);
  ctx.ui
    .getState()
    .beginZoneEdit({ intent: "edit", level: "danger", mode: "polygon", zoneId: "zone-1" });

  const result = await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "deleted",
    id: "zone-1",
    itineraryId: null,
    kind: "zone",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
  expect(ctx.map?.endZoneEdit).toHaveBeenCalled();
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "zone-1", kind: "zone" });
  // The itinerary the zone was opened beside is the reader's, and it stays open.
  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-1");
});

test("change.apply leaves the open zone as it is for another zone's delete and for its own update", async () => {
  const bus = studioBus();
  const ctx = viewerCtx();
  ctx.ui.getState().setOpenContent("zone");
  ctx.ui.getState().setActiveZone(openZone);
  ctx.ui
    .getState()
    .beginZoneEdit({ intent: "edit", level: "danger", mode: "polygon", zoneId: "zone-1" });

  await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "deleted",
    id: "zone-other",
    itineraryId: null,
    kind: "zone",
  });
  await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "updated",
    id: "zone-1",
    itineraryId: null,
    kind: "zone",
  });

  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
  expect(ctx.ui.getState().openContent).toBe("zone");
  expect(ctx.ui.getState().zoneEditSession).not.toBeNull();
});

/**
 * editorCtx is viewerCtx for a member who can edit, so a test puts a surface over the open zone
 * with the tool a reader's click dispatches.
 */
const editorCtx = (): StudioToolContext => ({
  ...viewerCtx(),
  capabilities: new Set<StudioCapability>(["authenticated", "editor"]),
});

/** zoneDeleted is the frame a collaborator's delete of the open zone arrives as. */
const zoneDeleted = { action: "deleted", id: "zone-1", itineraryId: null, kind: "zone" } as const;

// The zone slot can outlive the zone surface. The itinerary's own surfaces unbind the zone as
// they open over it, so the two cases below arrange that state by writing the slot, as a host's
// own write does, and hold a `deleted` frame to what is the zone's at that moment.
test("change.apply deleting a zone under the import surface leaves that surface open and clears the zone's slots", async () => {
  const bus = studioBus();
  const ctx = editorCtx();
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setOpenContent("zone");
  ctx.ui.getState().setActiveZone(openZone);
  await bus.dispatch(ctx, "studio.itinerary.import.open", {});
  ctx.ui.getState().setActiveZone(openZone);
  // The premise: the import surface is what is shown, and the slot still names the zone.
  expect(ctx.ui.getState().openContent).toBe("import");
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");

  const result = await bus.dispatch(ctx, "studio.collab.change.apply", zoneDeleted);

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().openContent).toBe("import");
  expect(ctx.ui.getState().importSession).not.toBeNull();
  // The slot named a zone that is gone, so it names none.
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(ctx.ui.getState().zonePreview).toBeNull();
});

test("change.apply deleting a zone the reader left for another surface leaves the segment edit they armed since", async () => {
  const bus = studioBus();
  const collab = collabSeamSpy();
  const ctx: StudioToolContext = { ...editorCtx(), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setOpenContent("zone");
  ctx.ui.getState().setActiveZone(openZone);
  // The reader opens the import surface over the zone, discards it, then edits a segment.
  await bus.dispatch(ctx, "studio.itinerary.import.open", {});
  const discarded = await bus.dispatch(ctx, "studio.itinerary.import.discard", {});
  expect(discarded.ok).toBe(true);
  expect(ctx.ui.getState().openContent).toBeNull();
  ctx.ui.getState().setActiveZone(openZone);
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  ctx.ui.getState().select({ id: "seg-a", kind: "segment" });

  const result = await bus.dispatch(ctx, "studio.collab.change.apply", zoneDeleted);

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
  expect(ctx.ui.getState().selection).toEqual({ id: "seg-a", kind: "segment" });
  expect(ctx.map?.endSegmentEdit).not.toHaveBeenCalled();
  expect(collab.releaseLock).not.toHaveBeenCalled();
  expect(ctx.ui.getState().activeZone).toBeNull();
});

test("change.apply deleting a zone whose reshape is armed under the import surface tears the reshape down and leaves that surface", async () => {
  const bus = studioBus();
  const collab = collabSeamSpy();
  const ctx: StudioToolContext = { ...editorCtx(), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setOpenContent("zone");
  ctx.ui.getState().setActiveZone(openZone);
  ctx.ui
    .getState()
    .beginZoneEdit({ intent: "edit", level: "danger", mode: "polygon", zoneId: "zone-1" });
  // Arranged through the store: the import's open ends an armed reshape before it mounts.
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().setOpenContent("import");
  // The premise: the import surface is shown over a reshape that is still armed.
  expect(ctx.ui.getState().openContent).toBe("import");
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("zone-1");

  const result = await bus.dispatch(ctx, "studio.collab.change.apply", zoneDeleted);

  expect(result.ok).toBe(true);
  // The reshape is the zone's: its engine and its soft-lock go with it.
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
  expect(ctx.map?.endZoneEdit).toHaveBeenCalled();
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "zone-1", kind: "zone" });
  expect(ctx.ui.getState().activeZone).toBeNull();
  // The import surface is the reader's.
  expect(ctx.ui.getState().openContent).toBe("import");
  expect(ctx.ui.getState().importSession).not.toBeNull();
});

test("change.apply deleting the zone a proposal is armed on closes the zone surface that shows it", async () => {
  const bus = studioBus();
  const collab = collabSeamSpy();
  const ctx: StudioToolContext = { ...viewerCtx(), collab };
  // A proposal: the zone surface is open on the session's shape, and the slot names no zone.
  ctx.ui.getState().setOpenContent("zone");
  ctx.ui.getState().setActiveZone(null);
  ctx.ui
    .getState()
    .beginZoneEdit({ intent: "edit", level: "danger", mode: "polygon", zoneId: "zone-1" });

  const result = await bus.dispatch(ctx, "studio.collab.change.apply", zoneDeleted);

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "zone-1", kind: "zone" });
});

test("change.apply deleting a zone armed under another zone's surface tears the reshape down and leaves that zone open", async () => {
  const bus = studioBus();
  const collab = collabSeamSpy();
  const ctx: StudioToolContext = { ...viewerCtx(), collab };
  ctx.ui.getState().setOpenContent("zone");
  ctx.ui.getState().setActiveZone({ ...openZone, id: "zone-other" });
  ctx.ui
    .getState()
    .beginZoneEdit({ intent: "edit", level: "danger", mode: "polygon", zoneId: "zone-1" });

  const result = await bus.dispatch(ctx, "studio.collab.change.apply", zoneDeleted);

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
  expect(ctx.map?.endZoneEdit).toHaveBeenCalled();
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "zone-1", kind: "zone" });
  // The surface shows another zone, which nobody deleted.
  expect(ctx.ui.getState().openContent).toBe("zone");
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-other");
});

test("change.apply deleting the zone its surface shows closes the surface and leaves a segment edit armed beside it", async () => {
  const bus = studioBus();
  const collab = collabSeamSpy();
  const ctx: StudioToolContext = { ...editorCtx(), collab };
  ctx.ui.getState().setActiveItinerary(makeItinerary());
  ctx.ui.getState().setOpenContent("zone");
  ctx.ui.getState().setActiveZone(openZone);
  // The reader edits a segment through the bus, which arms beside the zone surface.
  const begun = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: "hiking-and-trail",
    color: "#228be6",
    mode: "directions",
    segmentId: "seg-a",
  });
  expect(begun.ok).toBe(true);
  expect(ctx.ui.getState().openContent).toBe("zone");
  ctx.ui.getState().select({ id: "seg-a", kind: "segment" });

  const result = await bus.dispatch(ctx, "studio.collab.change.apply", zoneDeleted);

  expect(result.ok).toBe(true);
  // What is the zone's goes.
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(ctx.ui.getState().zonePreview).toBeNull();
  // The segment draft, its engine, its soft-lock and the selection are the reader's.
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-a");
  expect(ctx.map?.endSegmentEdit).not.toHaveBeenCalled();
  expect(collab.releaseLock).not.toHaveBeenCalledWith({ id: "seg-a", kind: "segment" });
  expect(ctx.ui.getState().selection).toEqual({ id: "seg-a", kind: "segment" });
});

test("change.apply deleting the open itinerary leaves the editor before it evicts, and leaves alone what the reader opens meanwhile", async () => {
  const bus = studioBus();
  const held = heldCache();
  const ctx = viewerCtx(held.cache);
  ctx.ui.getState().setActiveItinerary(makeItinerary()); // id "itin-1"

  const applied = bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "deleted",
    id: "itin-1",
    itineraryId: null,
    kind: "itinerary",
  });
  await held.reached;

  // The editor is left before the deleted itinerary's detail is evicted, so a cache that
  // refetches what is on screen has nothing of it left to refetch.
  expect(ctx.ui.getState().activeItinerary).toBeNull();

  // The evictions are a round trip. The reader opens another itinerary and starts an edit.
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), id: "itin-2" });
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-b" });
  held.release();
  await applied;

  expect(ctx.ui.getState().activeItinerary?.id).toBe("itin-2");
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-b");
});

test.each([
  { id: "itin-1", itineraryId: null, kind: "itinerary" },
  { id: "seg-a", itineraryId: "itin-1", kind: "segment" },
  { id: "wp-a", itineraryId: "itin-1", kind: "waypoint" },
] as const)(
  "change.apply refreshes no tiles for an updated $kind of an itinerary the reader left while it evicted",
  async (frame) => {
    const bus = studioBus();
    const held = heldCache();
    const ctx = viewerCtx(held.cache);
    ctx.ui.getState().setActiveItinerary(makeItinerary()); // id "itin-1"

    const applied = bus.dispatch(ctx, "studio.collab.change.apply", {
      ...frame,
      action: "updated",
      bustToken: "1700000000007-0",
    });
    await held.reached;
    ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), id: "itin-2" });
    held.release();
    await applied;

    // The token is the first itinerary's change. The map shows the second by now.
    expect(ctx.map?.refreshItineraryTiles).not.toHaveBeenCalled();
  },
);

test("change.apply refreshes the tiles of an itinerary the reader opened while it evicted", async () => {
  const bus = studioBus();
  const held = heldCache();
  const ctx = viewerCtx(held.cache);

  const applied = bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "updated",
    bustToken: "1700000000007-0",
    id: "seg-a",
    itineraryId: "itin-1",
    kind: "segment",
  });
  await held.reached;
  ctx.ui.getState().setActiveItinerary(makeItinerary()); // id "itin-1"
  held.release();
  await applied;

  expect(ctx.map?.refreshItineraryTiles).toHaveBeenCalledWith("1700000000007-0");
});

test("change.apply on a collection evicts every itinerary listing and every collection listing", async () => {
  const bus = studioBus();
  const cache = fakeStudioCache();
  const ctx = viewerCtx(cache);

  const result = await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "created",
    id: "col-1",
    itineraryId: null,
    kind: "collection",
  });

  expect(result.ok).toBe(true);
  // Every collection listing serves the collection's own record, so a folder a colleague
  // created is invisible in any of them until this lands, whatever each was filtered by; and
  // every itinerary listing goes with them, since a filing moves which itineraries a listing
  // filtered by `in_collection` holds.
  expect(cache.invalidated).toEqual([
    { kind: "itineraries" },
    { kind: "collections" },
    { id: "col-1", kind: "collection" },
    { id: "col-1", kind: "collectionSpecification" },
  ]);
});

test("change.apply of a collection a collaborator renamed marks its own record stale, so the next read is not the old name", async () => {
  const bus = studioBus();
  const cache = fakeStudioCache();
  cache.seed({ id: "col-1", kind: "collection" }, { id: "col-1", name: "Old name" });
  const ctx = viewerCtx(cache);

  await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "updated",
    id: "col-1",
    itineraryId: null,
    kind: "collection",
  });

  // The record a `get` of the collection answers is the one a rename replaced.
  expect(cache.invalidated).toContainEqual({ id: "col-1", kind: "collection" });
  // Its contents are the specification a map renders it from: a route or a zone a collaborator
  // filed into it is drawn only once that is read again.
  expect(cache.invalidated).toContainEqual({ id: "col-1", kind: "collectionSpecification" });
  // Another collection's entries are left warm.
  expect(cache.invalidated).not.toContainEqual({ id: "col-2", kind: "collection" });
});

test("change.apply on a collection leaves the personal listing warm", async () => {
  // A collection only reaches this stream from an ORGANIZATION topic, never from the personal
  // scope, so no frame can make the user-keyed personal listing stale, and evicting it would
  // refetch on every colleague's folder rename.
  const bus = studioBus();
  const cache = fakeStudioCache();
  const viewer = fakeViewer();
  viewer.setUserId("user-1");
  const ctx = viewerCtx(cache, viewer);

  await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "deleted",
    id: "col-1",
    itineraryId: null,
    kind: "collection",
  });

  expect(cache.invalidated).not.toContainEqual({ kind: "collections", userId: "user-1" });
  // Nor is it a zone change wearing another name: the zone tiles stay put.
  expect(ctx.map?.refreshZoneTiles).not.toHaveBeenCalled();
});

test("change.apply returns a structured failure when no persistence seam is wired", async () => {
  const bus = studioBus();
  const ctx: StudioToolContext = {
    capabilities: new Set<StudioCapability>(["authenticated"]),
    map: fakeMapClient(),
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: fakeViewer(),
  };

  const result = await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "updated",
    id: "itin-1",
    itineraryId: null,
    kind: "itinerary",
  });

  expect(result.ok).toBe(false);
});

test("list.apply evicts every itinerary listing", async () => {
  const bus = studioBus();
  const cache = fakeStudioCache();
  const ctx = viewerCtx(cache);

  const result = await bus.dispatch(ctx, "studio.collab.list.apply", {});

  expect(result.ok).toBe(true);
  expect(cache.invalidated).toEqual([{ kind: "itineraries" }]);
});

test("presence.snapshot replaces the tracked collaborators through the slice", async () => {
  const bus = studioBus();
  const ctx = viewerCtx();
  ctx.ui.getState().collabPeerJoin(editorResource, { connectedAt: 1, userId: "stale" });

  await bus.dispatch(ctx, "studio.collab.presence.snapshot", {
    peers: [
      { connectedAt: 2, userId: "user-a" },
      { connectedAt: 3, userId: "user-b" },
    ],
    resource: editorResource,
  });

  expect(Object.keys(selectCollabPeers(editorResource)(ctx.ui.getState())).sort()).toEqual([
    "user-a",
    "user-b",
  ]);
});

test("presence.set tracks a joining collaborator and presence.clear drops them", async () => {
  const bus = studioBus();
  const ctx = viewerCtx();

  await bus.dispatch(ctx, "studio.collab.presence.set", {
    connectedAt: 10,
    resource: editorResource,
    userId: "user-a",
  });
  expect(selectCollabPeers(editorResource)(ctx.ui.getState())["user-a"]?.connectedAt).toBe(10);

  await bus.dispatch(ctx, "studio.collab.presence.clear", {
    resource: editorResource,
    userId: "user-a",
  });
  expect(selectCollabPeers(editorResource)(ctx.ui.getState())["user-a"]).toBeUndefined();
});

test("peerSelection.set mirrors a collaborator's focus into the slice", async () => {
  const bus = studioBus();
  const ctx = viewerCtx();
  await bus.dispatch(ctx, "studio.collab.presence.set", {
    connectedAt: 1,
    resource: editorResource,
    userId: "user-a",
  });

  await bus.dispatch(ctx, "studio.collab.peerSelection.set", {
    resource: editorResource,
    selection: { id: "seg-a", kind: "segment" },
    userId: "user-a",
  });
  const peer = selectCollabPeers(editorResource)(ctx.ui.getState())["user-a"];
  expect(peer?.selection).toEqual({ id: "seg-a", kind: "segment" });
});

test("lock.set records a live lock and lock.clear releases it through the slice", async () => {
  const bus = studioBus();
  const ctx = viewerCtx();

  await bus.dispatch(ctx, "studio.collab.lock.set", {
    id: "zone-1",
    kind: "zone",
    resource: editorResource,
    userId: "user-a",
  });
  expect(selectCollabLockHolder(editorResource, "zone", "zone-1")(ctx.ui.getState())).toBe(
    "user-a",
  );

  await bus.dispatch(ctx, "studio.collab.lock.clear", {
    id: "zone-1",
    kind: "zone",
    resource: editorResource,
  });
  expect(
    selectCollabLockHolder(editorResource, "zone", "zone-1")(ctx.ui.getState()),
  ).toBeUndefined();
});

test("lock.snapshot replaces the tracked locks wholesale, clearing a lock absent from it", async () => {
  const bus = studioBus();
  const ctx = viewerCtx();
  // A stale lock the snapshot will NOT carry, plus one it re-affirms.
  ctx.ui.getState().collabSetLock(editorResource, "segment", "seg-stale", "user-a");
  ctx.ui.getState().collabSetLock(editorResource, "zone", "zone-1", "user-b");

  await bus.dispatch(ctx, "studio.collab.lock.snapshot", {
    locks: [
      { id: "zone-1", kind: "zone", userId: "user-b" },
      { id: "wp-2", kind: "waypoint", userId: "user-c" },
    ],
    resource: editorResource,
  });

  // The map IS the snapshot's set verbatim: the absent lock cleared (the stale badge
  // self-heals), the re-affirmed one kept, the new one added.
  const state = ctx.ui.getState();
  expect(selectCollabLockHolder(editorResource, "segment", "seg-stale")(state)).toBeUndefined();
  expect(selectCollabLockHolder(editorResource, "zone", "zone-1")(state)).toBe("user-b");
  expect(selectCollabLockHolder(editorResource, "waypoint", "wp-2")(state)).toBe("user-c");
});

test("an empty lock.snapshot clears every tracked lock", async () => {
  const bus = studioBus();
  const ctx = viewerCtx();
  ctx.ui.getState().collabSetLock(editorResource, "segment", "seg-1", "user-a");

  await bus.dispatch(ctx, "studio.collab.lock.snapshot", { locks: [], resource: editorResource });

  expect(
    selectCollabLockHolder(editorResource, "segment", "seg-1")(ctx.ui.getState()),
  ).toBeUndefined();
});

test("a presence.snapshot and a lock.snapshot that restate what the studio's store holds tell none of its subscribers", async () => {
  const bus = studioBus();
  const ctx = viewerCtx();
  const presence = { peers: [{ connectedAt: 2, userId: "user-a" }], resource: editorResource };
  const locks = {
    locks: [{ id: "seg-a", kind: "segment", userId: "user-a" }],
    resource: editorResource,
  } as const;
  await bus.dispatch(ctx, "studio.collab.presence.snapshot", presence);
  await bus.dispatch(ctx, "studio.collab.lock.snapshot", locks);
  const before = ctx.ui.getState();
  const listener = vi.fn();
  ctx.ui.subscribe(listener);

  // The session re-sends both on a timer, and this is the store every surface of the studio
  // subscribes to: the frame, the tool and the slice together move nothing in it.
  const restatedPresence = await bus.dispatch(ctx, "studio.collab.presence.snapshot", presence);
  const restatedLocks = await bus.dispatch(ctx, "studio.collab.lock.snapshot", locks);

  expect(restatedPresence.ok).toBe(true);
  expect(restatedLocks.ok).toBe(true);
  expect(listener).not.toHaveBeenCalled();
  expect(ctx.ui.getState()).toBe(before);
});

test("peerDraft.set records a live segment projection and peerDraft.clear drops it through the slice", async () => {
  const bus = studioBus();
  const ctx = viewerCtx();

  await bus.dispatch(ctx, "studio.collab.peerDraft.set", {
    id: "seg-a",
    kind: "segment",
    resource: editorResource,
    segment: { ...makeItinerary().segments[0], id: "seg-a" },
    userId: "user-a",
  });
  expect(selectCollabPeerDrafts(editorResource)(ctx.ui.getState())["segment/seg-a"]?.userId).toBe(
    "user-a",
  );

  await bus.dispatch(ctx, "studio.collab.peerDraft.clear", {
    id: "seg-a",
    kind: "segment",
    resource: editorResource,
  });
  expect(
    selectCollabPeerDrafts(editorResource)(ctx.ui.getState())["segment/seg-a"],
  ).toBeUndefined();
});

test("peerDraft.set rejects a relayed segment with no id and applies a well-formed one", async () => {
  const bus = studioBus();
  const ctx = viewerCtx();

  // The relayed segment is backend content off the wire, not an in-process value:
  // one carrying no id fails the boundary shape gate, so a shapeless projection
  // never reaches the store.
  const rejected = await bus.dispatch(ctx, "studio.collab.peerDraft.set", {
    id: "seg-a",
    kind: "segment",
    resource: editorResource,
    segment: { ...makeItinerary().segments[0], id: "" },
    userId: "user-a",
  });

  expect(rejected.ok).toBe(false);
  expect(rejected.ok === false && rejected.code).toBe("invalid-input");
  expect(
    selectCollabPeerDrafts(editorResource)(ctx.ui.getState())["segment/seg-a"],
  ).toBeUndefined();

  // A well-formed projection still applies through the slice.
  const applied = await bus.dispatch(ctx, "studio.collab.peerDraft.set", {
    id: "seg-a",
    kind: "segment",
    resource: editorResource,
    segment: { ...makeItinerary().segments[0], id: "seg-a" },
    userId: "user-a",
  });

  expect(applied.ok).toBe(true);
  expect(selectCollabPeerDrafts(editorResource)(ctx.ui.getState())["segment/seg-a"]?.userId).toBe(
    "user-a",
  );
});

test("peerDraft.set records a live zone shape and peerDraft.clear drops it through the slice", async () => {
  const bus = studioBus();
  const ctx = viewerCtx();

  await bus.dispatch(ctx, "studio.collab.peerDraft.set", {
    id: "zone-a",
    kind: "zone",
    resource: editorResource,
    userId: "user-a",
    zone: {
      coordinates: [
        [
          [6, 45],
          [6.1, 45],
          [6.1, 45.1],
          [6, 45],
        ],
      ],
      type: "Polygon",
    },
  });

  // The zone draft lands in the SAME per-resource peer-draft map, keyed `zone/{id}`,
  // as its zone variant: the segment/seg-a and zone drafts never collide on the key.
  const draft = selectCollabPeerDrafts(editorResource)(ctx.ui.getState())["zone/zone-a"];
  expect(draft?.userId).toBe("user-a");
  expect(draft?.kind).toBe("zone");

  await bus.dispatch(ctx, "studio.collab.peerDraft.clear", {
    id: "zone-a",
    kind: "zone",
    resource: editorResource,
  });
  expect(selectCollabPeerDrafts(editorResource)(ctx.ui.getState())["zone/zone-a"]).toBeUndefined();
});

test("peerDraft.set rejects a relayed zone with no drawn geometry", async () => {
  const bus = studioBus();
  const ctx = viewerCtx();

  // The relayed zone is backend content off the wire: one carrying no coordinates
  // array fails the boundary shape gate, so a shapeless geometry never reaches the store.
  const rejected = await bus.dispatch(ctx, "studio.collab.peerDraft.set", {
    id: "zone-a",
    kind: "zone",
    resource: editorResource,
    userId: "user-a",
    zone: { type: "Polygon" },
  });

  expect(rejected.ok).toBe(false);
  expect(rejected.ok === false && rejected.code).toBe("invalid-input");
  expect(selectCollabPeerDrafts(editorResource)(ctx.ui.getState())["zone/zone-a"]).toBeUndefined();
});

test("the collab tools are not capability-denied to a read-only authenticated viewer", async () => {
  // A member who can view but not edit still applies remote frames: the collab
  // tools are gated to the weakest authenticated capability precisely so a
  // viewer is never refused with capability-denied.
  const bus = studioBus();
  const ctx = viewerCtx();

  const result = await bus.dispatch(ctx, "studio.collab.presence.set", {
    connectedAt: 1,
    resource: editorResource,
    userId: "user-a",
  });

  expect(result.ok).toBe(true);
});

/**
 * evictingCache is a recording cache that states the seam's optional `evict`: an evicted entry
 * answers nothing afterwards, and `evicted` lists each key in the order it was removed.
 */
const evictingCache = (): { cache: FakeStudioCache; evicted: ResourceRef[] } => {
  const base = fakeStudioCache();
  const evicted: ResourceRef[] = [];
  const cache: FakeStudioCache = {
    ...base,
    evict: (key) => {
      evicted.push(key);
      base.seed(key, undefined);
    },
  };

  return { cache, evicted };
};

/** threeVerbCache is a cache as a host wrote one with no `evict`, over a recording one. */
const threeVerbCache = (base: FakeStudioCache): StudioCache => ({
  get: base.get,
  invalidate: base.invalidate,
  set: base.set,
});

test("change.apply of a deleted itinerary removes both its detail entries where the cache evicts, so a read of the id answers nothing", async () => {
  const { cache, evicted } = evictingCache();
  const itinerary = { ...makeItinerary(), id: "itin-9" };
  cache.seed({ id: "itin-9", kind: "itinerary" }, itinerary);
  cache.seed({ id: "itin-9", kind: "itinerary", surface: "published" }, itinerary);

  const result = await studioBus().dispatch(viewerCtx(cache), "studio.collab.change.apply", {
    action: "deleted",
    id: "itin-9",
    itineraryId: null,
    kind: "itinerary",
  });

  expect(result.ok).toBe(true);
  expect(evicted).toEqual([
    { id: "itin-9", kind: "itinerary" },
    { id: "itin-9", kind: "itinerary", surface: "published" },
    { id: "itin-9", kind: "itinerarySpecification" },
  ]);
  expect(cache.get({ id: "itin-9", kind: "itinerary" })).toBeUndefined();
  expect(cache.get({ id: "itin-9", kind: "itinerary", surface: "published" })).toBeUndefined();
  // Beside the evictions, never in their place: the listing still holds a truth to read again.
  expect(cache.invalidated).toEqual([
    { kind: "itineraries" },
    { id: "itin-9", kind: "itinerary" },
    { id: "itin-9", kind: "itinerarySpecification" },
  ]);
});

test("change.apply of a deleted zone or collection removes its own entry where the cache evicts", async () => {
  const { cache, evicted } = evictingCache();
  cache.seed({ id: "zone-1", kind: "zone" }, openZone);
  cache.seed({ id: "col-1", kind: "collection" }, { id: "col-1" });
  const ctx = viewerCtx(cache);

  await studioBus().dispatch(ctx, "studio.collab.change.apply", zoneDeleted);
  await studioBus().dispatch(ctx, "studio.collab.change.apply", {
    action: "deleted",
    id: "col-1",
    itineraryId: null,
    kind: "collection",
  });

  expect(evicted).toEqual([
    { id: "zone-1", kind: "zone" },
    { id: "col-1", kind: "collection" },
  ]);
  expect(cache.get({ id: "zone-1", kind: "zone" })).toBeUndefined();
  expect(cache.get({ id: "col-1", kind: "collection" })).toBeUndefined();
});

test("change.apply evicts nothing for an update, and nothing of a segment or a waypoint deleted from an itinerary that stands", async () => {
  const { cache, evicted } = evictingCache();
  const ctx = viewerCtx(cache);

  for (const kind of ["itinerary", "zone", "collection"] as const) {
    await studioBus().dispatch(ctx, "studio.collab.change.apply", {
      action: "updated",
      id: "entity-1",
      itineraryId: null,
      kind,
    });
  }
  for (const kind of ["segment", "waypoint"] as const) {
    await studioBus().dispatch(ctx, "studio.collab.change.apply", {
      action: "deleted",
      id: "entity-1",
      itineraryId: "itin-9",
      kind,
    });
  }

  expect(evicted).toEqual([]);
});

test("change.apply of a delete over a cache with no evict marks the entries stale, as it does for an update", async () => {
  const base = fakeStudioCache();
  const ctx = viewerCtx();
  const api = ctx.api;
  if (!api) {
    throw new Error("the test context holds an api seam");
  }

  const result = await studioBus().dispatch(
    { ...ctx, api: { ...api, cache: threeVerbCache(base) } },
    "studio.collab.change.apply",
    { action: "deleted", id: "itin-9", itineraryId: null, kind: "itinerary" },
  );

  expect(result.ok).toBe(true);
  expect(base.invalidated).toEqual([
    { kind: "itineraries" },
    { id: "itin-9", kind: "itinerary" },
    { id: "itin-9", kind: "itinerarySpecification" },
  ]);
});

test("change.apply of a deleted itinerary records the delete, so a cache that states no evict activates nothing", async () => {
  const base = fakeStudioCache();
  base.seed({ id: "itin-9", kind: "itinerary" }, { ...makeItinerary(), id: "itin-9" });
  const cache: StudioCache = { get: base.get, invalidate: base.invalidate, set: base.set };
  const ctx: StudioToolContext = {
    api: {
      cache,
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set<StudioCapability>(["authenticated", "editor", "embedding"]),
    map: fakeMapClient(),
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: fakeViewer(),
  };
  const bus = studioToolBus();

  await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "deleted",
    id: "itin-9",
    itineraryId: null,
    kind: "itinerary",
  });
  const activated = await bus.dispatch(ctx, "studio.itinerary.activate", { itineraryId: "itin-9" });

  // The cache still answers the deleted record, and the activation reads the delete first.
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(activated).toMatchObject({ data: { activated: false }, ok: true });
});
