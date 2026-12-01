import type { Polygon } from "geojson";
import { beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaApiError, type Zone } from "@mountaya/client";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { makeApiCtx } from "../../../test/itineraryTestHelpers.js";
import type { StudioCache } from "../../data/rules/cache.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { CollabSeam, StudioToolContext } from "../../viewer/rules/context.js";

// The publish verb calls the hookless REST fn at module load, so stub just that one.
const restSpies = vi.hoisted(() => ({ publishZone: vi.fn() }));

vi.mock("./restZones.js", async () => {
  const actual = await vi.importActual<typeof import("./restZones.js")>("./restZones.js");

  return { ...actual, publishZone: restSpies.publishZone };
});

const polygon: Polygon = {
  coordinates: [
    [
      [6, 45],
      [6.1, 45],
      [6.1, 45.1],
      [6, 45],
    ],
  ],
  type: "Polygon",
};

/** savedZone is the zone the panel is bound to, as its draft stands. */
const savedZone = (): Zone => ({
  created_at: new Date("2026-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  end_at: null,
  etag: '"d4"',
  geojson: {
    geometry: polygon as Zone["geojson"]["geometry"],
    properties: {},
    type: "Feature",
  },
  has_unpublished_changes: false,
  id: "zone-1",
  is_private: false,
  level: "warning",
  mode: "polygon",
  name: "Col closure",
  organization_id: "org-1",
  published_at: null,
  revision: 4,
  source: null,
  start_at: null,
  status: "draft",
  updated_at: new Date("2026-01-01T00:00:00Z"),
});

/** published is the zone the stubbed endpoint answers with. */
const published = (): Zone => ({
  ...savedZone(),
  etag: '"d5"',
  published_at: new Date("2026-10-25T10:00:00Z"),
  status: "published",
});

/**
 * editorCtx builds a ctx wired for publish with the zone bound to the panel, for a viewer who
 * holds the `publish` entitlement: an organization whose agreement includes Map Publishing.
 */
const editorCtx = (cache: StudioCache = fakeStudioCache()): StudioToolContext => {
  const viewer = fakeViewer();
  viewer.setEntitlements("publish");
  viewer.setUserId("user-1");
  const ctx = makeApiCtx(["editor"], cache, { viewer });
  ctx.ui.getState().setActiveZone(savedZone());

  return ctx;
};

/** collabSeam records the lock calls a verb makes, in the order it makes them. */
const collabSeam = (calls: string[]): CollabSeam => ({
  acquireLock: vi.fn(async (entity) => {
    calls.push(`acquire ${entity.kind} ${entity.id}`);

    return { acquired: true };
  }),
  clearDraft: vi.fn((entity) => {
    calls.push(`clear ${entity.kind} ${entity.id}`);
  }),
  releaseLock: vi.fn(async (entity) => {
    calls.push(`release ${entity.kind} ${entity.id}`);
  }),
});

/** lockRefusal is the 409 the API answers a publish with while `holderId` holds the zone. */
const lockRefusal = (holderId: string): MountayaApiError =>
  new MountayaApiError("postZonePublication: 409", 409, [], {
    metadata: { holder: { id: holderId } },
  });

/** armSavedReshape arms the reshape a hand-drawn zone opens with, holding nothing unsaved. */
const armSavedReshape = (ctx: StudioToolContext): void => {
  ctx.ui.getState().beginZoneEdit({
    intent: "edit",
    level: "warning",
    mode: "polygon",
    seedGeometry: polygon,
    zoneId: "zone-1",
  });
};

beforeEach(() => {
  restSpies.publishZone.mockReset();
});

test("studio.zone.publish freezes the zone and mirrors the published draft into the panel and the cache", async () => {
  restSpies.publishZone.mockResolvedValue(published());
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = editorCtx(cache);

  const result = await bus.dispatch(ctx, "studio.zone.publish", { zoneId: "zone-1" });

  expect(result).toEqual({ ok: true, summary: "Published zone zone-1." });
  expect(restSpies.publishZone).toHaveBeenCalledWith(fakeStudioClient(), "zone-1");
  expect(ctx.ui.getState().activeZone?.status).toBe("published");
  expect(cache.written).toEqual([
    {
      key: { id: "zone-1", kind: "zone" },
      value: expect.objectContaining({ status: "published" }),
    },
  ]);

  // The listings serve the zone's status and the PUBLISHED entry is what the act changed, the
  // moves the itinerary's twin makes and no other: the draft entry seeded above is never named,
  // since its key is a prefix of the published one and would reach both.
  expect(cache.invalidated).toEqual([
    { kind: "zones" },
    { id: "zone-1", kind: "zone", surface: "published" },
  ]);
  expect(cache.invalidated).not.toContainEqual({ id: "zone-1", kind: "zone" });
  expect(cache.invalidated).not.toContainEqual({ kind: "collectionSpecification" });
});

test("studio.zone.publish refuses a viewer without the publish entitlement before any request", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["editor"], fakeStudioCache());
  ctx.ui.getState().setActiveZone(savedZone());

  const result = await bus.dispatch(ctx, "studio.zone.publish", { zoneId: "zone-1" });

  expect(result).toEqual({
    code: "upgrade-required",
    error: "the viewer does not hold the publish entitlement in the scope in view",
    ok: false,
  });
  expect(restSpies.publishZone).not.toHaveBeenCalled();
});

test("studio.zone.publish refuses a personal zone before the entitlement", async () => {
  const bus = studioToolBus();
  const ctx = makeApiCtx(["editor"], fakeStudioCache());
  ctx.ui.getState().setActiveZone({ ...savedZone(), organization_id: null });

  const result = await bus.dispatch(ctx, "studio.zone.publish", { zoneId: "zone-1" });

  // The personal space publishes nothing, and the API asks that before Map Publishing.
  expect(result).toMatchObject({ code: "forbidden", ok: false });
  expect(restSpies.publishZone).not.toHaveBeenCalled();
});

test("studio.zone.publish publishes a zone the session holds no record of", async () => {
  restSpies.publishZone.mockResolvedValue(published());
  const bus = studioToolBus();
  const ctx = editorCtx();
  ctx.ui.getState().setActiveZone(null);

  // An unknown organization is no refusal: the server answers for a zone the session never read.
  const result = await bus.dispatch(ctx, "studio.zone.publish", { zoneId: "zone-1" });

  expect(result.ok).toBe(true);
  expect(restSpies.publishZone).toHaveBeenCalledTimes(1);
});

test("studio.zone.publish is refused while a collaborator holds the zone", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx();
  ctx.ui.getState().collabSetLock({ id: "zone-1", kind: "zones" }, "zone", "zone-1", "peer-1");

  const result = await bus.dispatch(ctx, "studio.zone.publish", { zoneId: "zone-1" });

  expect(result).toMatchObject({ code: "collab-locked", ok: false });
  expect(restSpies.publishZone).not.toHaveBeenCalled();
});

test("studio.zone.publish is refused while a reshape of the zone holds an unsaved shape", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx();
  ctx.ui.getState().beginZoneEdit({
    intent: "edit",
    level: "warning",
    mode: "polygon",
    seedGeometry: polygon,
    zoneId: "zone-1",
  });
  ctx.ui.getState().pushZoneDraft({
    coordinates: [
      [
        [6, 45],
        [6.2, 45],
        [6.2, 45.2],
        [6, 45],
      ],
    ],
    type: "Polygon",
  });

  const result = await bus.dispatch(ctx, "studio.zone.publish", { zoneId: "zone-1" });

  // Publishing freezes what was saved, so a shape changed and not saved would be left out of
  // what the reader means to publish.
  expect(result).toEqual({ code: "edit-in-progress", error: "edit-in-progress: zone", ok: false });
  expect(restSpies.publishZone).not.toHaveBeenCalled();
});

test("studio.zone.publish is refused while an edit of anything else is open", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx();
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });

  const result = await bus.dispatch(ctx, "studio.zone.publish", { zoneId: "zone-1" });

  expect(result).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(restSpies.publishZone).not.toHaveBeenCalled();
});

test("studio.zone.publish gives the reader's own lock back for the request over a saved reshape", async () => {
  const calls: string[] = [];
  restSpies.publishZone.mockImplementation(async () => {
    calls.push("publish");

    return published();
  });
  const bus = studioToolBus();
  const ctx = editorCtx();
  ctx.collab = collabSeam(calls);
  // A hand-drawn zone opens with its reshape armed, holding the reader's lock and nothing unsaved.
  ctx.ui.getState().beginZoneEdit({
    intent: "edit",
    level: "warning",
    mode: "polygon",
    seedGeometry: polygon,
    zoneId: "zone-1",
  });

  const result = await bus.dispatch(ctx, "studio.zone.publish", { zoneId: "zone-1" });

  // The server refuses a publish over any lock, the publisher's own included, so the hold is
  // ended before the request as every edit ends it, the draft a collaborator sees cleared and the
  // lock released, and taken again after it, with the session left armed.
  expect(result.ok).toBe(true);
  expect(calls).toEqual([
    "clear zone zone-1",
    "release zone zone-1",
    "publish",
    "acquire zone zone-1",
  ]);
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("zone-1");
});

test("studio.zone.publish takes the reader's lock again when the request is refused", async () => {
  const calls: string[] = [];
  restSpies.publishZone.mockImplementation(async () => {
    calls.push("publish");
    throw new Error("the API refused the publish");
  });
  const bus = studioToolBus();
  const ctx = editorCtx();
  ctx.collab = collabSeam(calls);
  ctx.ui.getState().beginZoneEdit({
    intent: "edit",
    level: "warning",
    mode: "polygon",
    seedGeometry: polygon,
    zoneId: "zone-1",
  });

  const result = await bus.dispatch(ctx, "studio.zone.publish", { zoneId: "zone-1" });

  expect(result.ok).toBe(false);
  expect(calls).toEqual([
    "clear zone zone-1",
    "release zone zone-1",
    "publish",
    "acquire zone zone-1",
  ]);
});

test("studio.zone.publish sends the request once the reader's lock has been given back", async () => {
  const calls: string[] = [];
  let released: () => void = () => {};
  restSpies.publishZone.mockImplementation(async () => {
    calls.push("publish");

    return published();
  });
  const bus = studioToolBus();
  const ctx = editorCtx();
  const seam = collabSeam(calls);
  ctx.collab = {
    ...seam,
    releaseLock: vi.fn(
      () =>
        new Promise<void>((resolve) => {
          released = () => {
            calls.push("released");
            resolve();
          };
        }),
    ),
  };
  armSavedReshape(ctx);

  const result = bus.dispatch(ctx, "studio.zone.publish", { zoneId: "zone-1" });
  await vi.waitFor(() => expect(calls).toEqual(["clear zone zone-1"]));

  // A request sent before the server heard the release would meet the reader's own lock.
  expect(restSpies.publishZone).not.toHaveBeenCalled();
  released();

  expect((await result).ok).toBe(true);
  expect(calls).toEqual(["clear zone zone-1", "released", "publish", "acquire zone zone-1"]);
});

test("studio.zone.publish answers a refusal for the reader's own lock as their open edit", async () => {
  // Their lock outlived the release, or another of their sessions holds the zone: an edit of
  // theirs that has not been committed, never a collaborator named as the reader.
  restSpies.publishZone.mockRejectedValue(lockRefusal("user-1"));
  const bus = studioToolBus();
  const ctx = editorCtx();
  ctx.collab = collabSeam([]);
  armSavedReshape(ctx);

  const result = await bus.dispatch(ctx, "studio.zone.publish", { zoneId: "zone-1" });

  expect(result).toEqual({ code: "edit-in-progress", error: "edit-in-progress: zone", ok: false });
  expect(ctx.ui.getState().activeZone?.status).toBe("draft");
});

test("studio.zone.publish answers a refusal for a collaborator's lock with the holder named", async () => {
  restSpies.publishZone.mockRejectedValue(lockRefusal("peer-1"));
  const bus = studioToolBus();
  const ctx = editorCtx();

  const result = await bus.dispatch(ctx, "studio.zone.publish", { zoneId: "zone-1" });

  expect(result).toMatchObject({
    code: "collab-locked",
    error: "collab-locked: peer-1",
    ok: false,
  });
});

test("studio.zone.publish is refused while the zone form holds what its reader has not saved", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx();
  // A name typed and not saved, on a computed zone that opens with no reshape armed.
  ctx.ui.getState().setZoneFormUnsaved(true);

  const result = await bus.dispatch(ctx, "studio.zone.publish", { zoneId: "zone-1" });

  // Publishing freezes what was saved, so the name would be left out of what the reader means
  // to publish.
  expect(result).toEqual({ code: "edit-in-progress", error: "edit-in-progress: zone", ok: false });
  expect(restSpies.publishZone).not.toHaveBeenCalled();
});

test("studio.zone.publish is refused over a saved reshape while the form holds unsaved fields", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx();
  ctx.collab = collabSeam([]);
  armSavedReshape(ctx);
  ctx.ui.getState().setZoneFormUnsaved(true);

  const result = await bus.dispatch(ctx, "studio.zone.publish", { zoneId: "zone-1" });

  // The shape is the saved one, and the session at rest is no refusal; the fields are.
  expect(result).toEqual({ code: "edit-in-progress", error: "edit-in-progress: zone", ok: false });
  expect(ctx.collab.releaseLock).not.toHaveBeenCalled();
});

test("studio.zone.publish touches no lock where no reshape of the zone is armed", async () => {
  const calls: string[] = [];
  restSpies.publishZone.mockResolvedValue(published());
  const bus = studioToolBus();
  const ctx = editorCtx();
  ctx.collab = collabSeam(calls);

  const result = await bus.dispatch(ctx, "studio.zone.publish", { zoneId: "zone-1" });

  // A computed zone opens unarmed, and so does a zone the reader is not looking at: the reader
  // holds no lock on it.
  expect(result.ok).toBe(true);
  expect(calls).toEqual([]);
});

test("studio.zone.publish refuses a context with no persistence seam", async () => {
  const bus = studioToolBus();
  const ctx = editorCtx();
  ctx.api = undefined;

  const result = await bus.dispatch(ctx, "studio.zone.publish", { zoneId: "zone-1" });

  expect(result).toMatchObject({ code: "no-api", ok: false });
});

test("studio.zone.publish and studio.zone.unpublish are withheld from the LLM manifest", () => {
  const bus = studioToolBus();

  // Deciding what the public sees is an editorial act, and the decision stays the user's.
  const names = bus
    .manifest(new Set(["authenticated", "editor", "embedding", "share"]))
    .map((entry) => entry.name);

  expect(names).not.toContain("studio.zone.publish");
  expect(names).not.toContain("studio.zone.unpublish");
});
