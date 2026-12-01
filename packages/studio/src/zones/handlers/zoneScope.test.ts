import { beforeEach, expect, test, vi } from "vite-plus/test";

import type { Zone } from "@mountaya/client";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { hostWriteScope, LAPSED_ORGANIZATION_ID } from "../../../test/editorTestHelpers.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import {
  type FakeStudioCache,
  fakeStudioCache,
  fakeViewer,
  studioToolBus,
} from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

/**
 * The scope a zone is written in, held to what the host's scope seam answers for it: the
 * personal space holds no zone, and an organization whose agreement does not include Map Studio
 * takes none. Every refusal is answered before anything is written, and the acts that stop (a
 * delete, a read-only open) stay open.
 */

const zoneSpies = vi.hoisted(() => {
  const polygon: Zone["geojson"]["geometry"] = {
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
  const zone: Zone = {
    created_at: new Date("2026-01-01T00:00:00Z"),
    created_by: { id: "user-1" },
    description: null,
    end_at: null,
    etag: '"d1"',
    geojson: { geometry: polygon, properties: {}, type: "Feature" },
    has_unpublished_changes: false,
    id: "zone-1",
    is_private: true,
    level: "warning",
    mode: "polygon",
    name: "Saved closure",
    organization_id: "org-1",
    published_at: null,
    revision: 1,
    source: null,
    start_at: null,
    status: "draft",
    updated_at: new Date("2026-01-01T00:00:00Z"),
  };

  return {
    createZone: vi.fn(async (_client: unknown, _params: unknown) => ({ ...zone, id: "zone-new" })),
    deleteZone: vi.fn(async (_client: unknown, _zoneId: string) => undefined),
    fetchZone: vi.fn(async (_client: unknown, _zoneId: string): Promise<Zone> => zone),
    polygon,
    updateZone: vi.fn(async (_client: unknown, _zoneId: string, _params: unknown) => zone),
    zone,
  };
});

vi.mock("./restZones.js", async () => {
  const actual = await vi.importActual<typeof import("./restZones.js")>("./restZones.js");

  return {
    ...actual,
    createZone: zoneSpies.createZone,
    deleteZone: zoneSpies.deleteZone,
    fetchZone: zoneSpies.fetchZone,
    updateZone: zoneSpies.updateZone,
  };
});

beforeEach(() => {
  zoneSpies.createZone.mockClear();
  zoneSpies.deleteZone.mockClear();
  zoneSpies.fetchZone.mockClear();
  zoneSpies.fetchZone.mockResolvedValue(zoneSpies.zone);
  zoneSpies.updateZone.mockClear();
});

/** A saved zone of the personal space, which belongs to no organization. */
const personalZone: Zone = { ...zoneSpies.zone, id: "zone-personal", organization_id: null };

/** A saved zone of an organization whose agreement does not include Map Studio. */
const lapsedZone: Zone = {
  ...zoneSpies.zone,
  id: "zone-lapsed",
  organization_id: LAPSED_ORGANIZATION_ID,
};

/** The draft the map holds, which a commit reads. */
const settledDraft = {
  geometry: zoneSpies.polygon,
  mode: "polygon" as const,
  phase: "settled" as const,
  programmatic: false,
};

/** makeCtx wires an editor whose scope seam is the host's, over a recording cache. */
const makeCtx = (cache: FakeStudioCache = fakeStudioCache()): StudioToolContext => {
  const viewer = fakeViewer();
  viewer.setUserId("user-1");

  return {
    api: {
      cache,
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set(["authenticated", "editor"]),
    confirm: async () => true,
    map: createMapClientSpy(vi.fn, { getZoneDraft: () => settledDraft }),
    saveFile: inertStudioSaveFile,
    scope: hostWriteScope,
    ui: createUiStore(),
    viewer,
  };
};

const createInput = {
  geojson: { geometry: zoneSpies.polygon, properties: {}, type: "Feature" as const },
  level: "danger" as const,
  mode: "polygon" as const,
  name: "Avalanche danger",
};

test("studio.zone.create refuses the personal space, which holds no zone, and sends nothing", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  const before = ctx.ui.getState();

  const result = await bus.dispatch(ctx, "studio.zone.create", createInput);

  expect(result).toMatchObject({ code: "forbidden", ok: false });
  expect(zoneSpies.createZone).not.toHaveBeenCalled();
  expect(ctx.ui.getState()).toBe(before);
});

test("studio.zone.create refuses an organization whose agreement does not include Map Studio, and sends nothing", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  const before = ctx.ui.getState();

  const result = await bus.dispatch(ctx, "studio.zone.create", {
    ...createInput,
    organizationId: LAPSED_ORGANIZATION_ID,
  });

  expect(result).toMatchObject({ code: "upgrade-required", ok: false });
  expect(zoneSpies.createZone).not.toHaveBeenCalled();
  expect(ctx.ui.getState()).toBe(before);
});

test("studio.zone.create writes a zone in an organization that takes one", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.create", {
    ...createInput,
    organizationId: "org-1",
  });

  expect(result.ok).toBe(true);
  expect(zoneSpies.createZone).toHaveBeenCalledOnce();
});

test("studio.zone.create is not refused under a scope that states no write refusal", async () => {
  // The negative control: the refusals above are the host's, and a scope seam that states none
  // writes a zone wherever it is asked to.
  const bus = studioToolBus();
  const ctx: StudioToolContext = {
    ...makeCtx(),
    scope: { isPersonalScope: hostWriteScope.isPersonalScope },
  };

  const result = await bus.dispatch(ctx, "studio.zone.create", createInput);

  expect(result.ok).toBe(true);
  expect(zoneSpies.createZone).toHaveBeenCalledOnce();
});

test("studio.zone.update refuses a personal zone the session holds, and sends nothing", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.ui.getState().setActiveZone(personalZone);
  const before = ctx.ui.getState();

  const result = await bus.dispatch(ctx, "studio.zone.update", {
    name: "Renamed",
    zoneId: personalZone.id,
  });

  expect(result).toMatchObject({ code: "forbidden", ok: false });
  expect(zoneSpies.updateZone).not.toHaveBeenCalled();
  expect(ctx.ui.getState()).toBe(before);
});

test("studio.zone.update reads a cached zone's organization, and refuses a lapsed one", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.seed({ id: lapsedZone.id, kind: "zone" }, lapsedZone);
  const ctx = makeCtx(cache);

  const result = await bus.dispatch(ctx, "studio.zone.update", {
    name: "Renamed",
    zoneId: lapsedZone.id,
  });

  expect(result).toMatchObject({ code: "upgrade-required", ok: false });
  expect(zoneSpies.updateZone).not.toHaveBeenCalled();
});

test("studio.zone.update leaves a zone whose organization the session does not know to the API", async () => {
  // An unknown organization is no refusal: refusing on a cache the session never warmed would
  // refuse a legitimate write.
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.update", {
    name: "Renamed",
    zoneId: "zone-unknown",
  });

  expect(result.ok).toBe(true);
  expect(zoneSpies.updateZone).toHaveBeenCalledOnce();
});

test("studio.zone.recompute refuses a zone of a lapsed organization once its record is read, before it sends", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  zoneSpies.fetchZone.mockResolvedValue({
    ...lapsedZone,
    source: {
      activity: "hiking-and-trail",
      kind: "isochrones",
      location: [6, 45],
      range: 600,
      range_type: "time",
    },
  });
  const before = ctx.ui.getState();

  const result = await bus.dispatch(ctx, "studio.zone.recompute", { zoneId: lapsedZone.id });

  expect(result).toMatchObject({ code: "upgrade-required", ok: false });
  expect(zoneSpies.updateZone).not.toHaveBeenCalled();
  expect(ctx.ui.getState()).toBe(before);
});

test("studio.zone.editBegin refuses a create that names a lapsed organization, and arms nothing", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "warning",
    mode: "polygon",
    organizationId: LAPSED_ORGANIZATION_ID,
    zoneId: "draft-1",
  });

  expect(result).toMatchObject({ code: "upgrade-required", ok: false });
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
});

test("studio.zone.editBegin arms a create that names no organization yet: the commit names one", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "warning",
    mode: "polygon",
    zoneId: "draft-1",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("draft-1");
});

test("studio.zone.editBegin refuses the reshape of a personal zone, and arms nothing", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.ui.getState().setActiveZone(personalZone);

  const result = await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "edit",
    level: "warning",
    mode: "polygon",
    seedGeometry: zoneSpies.polygon,
    zoneId: personalZone.id,
  });

  expect(result).toMatchObject({ code: "forbidden", ok: false });
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
});

test("studio.zone.editPropose refuses a new zone that names a lapsed organization, and opens no draft", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  const before = ctx.ui.getState();

  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: {
      feature: { geometry: zoneSpies.polygon, properties: {}, type: "Feature" },
      kind: "feature",
    },
    level: "warning",
    name: "Proposed",
    organizationId: LAPSED_ORGANIZATION_ID,
    zoneId: "draft-2",
  });

  expect(result).toMatchObject({ code: "upgrade-required", ok: false });
  expect(ctx.ui.getState()).toBe(before);
});

test("studio.zone.editPropose refuses the reshape of a personal zone bound to the panel", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.ui.getState().setActiveZone(personalZone);
  const before = ctx.ui.getState();

  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: {
      feature: { geometry: zoneSpies.polygon, properties: {}, type: "Feature" },
      kind: "feature",
    },
    level: "warning",
    zoneId: personalZone.id,
  });

  expect(result).toMatchObject({ code: "forbidden", ok: false });
  expect(ctx.ui.getState()).toBe(before);
});

test("studio.zone.editCommit refuses a create that names no organization, the personal space, and sends nothing", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "warning",
    mode: "polygon",
    zoneId: "draft-1",
  });
  const before = ctx.ui.getState();

  const result = await bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "create",
    name: "Closure",
    zoneId: "draft-1",
  });

  expect(result).toMatchObject({ code: "forbidden", ok: false });
  expect(zoneSpies.createZone).not.toHaveBeenCalled();
  // The edit stays as the reader left it, so they can file the zone in an organization.
  expect(ctx.ui.getState()).toBe(before);
});

test("studio.zone.openForEdit refuses a personal zone the session holds before it leaves, reads or binds anything", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.seed({ id: personalZone.id, kind: "zone" }, personalZone);
  const ctx = makeCtx(cache);
  const before = ctx.ui.getState();

  const result = await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: personalZone.id });

  expect(result).toMatchObject({ code: "forbidden", ok: false });
  expect(zoneSpies.fetchZone).not.toHaveBeenCalled();
  expect(ctx.ui.getState()).toBe(before);
});

test("studio.zone.openForEdit refuses a lapsed zone once its record is read, and binds nothing", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  zoneSpies.fetchZone.mockResolvedValue(lapsedZone);

  const result = await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: lapsedZone.id });

  expect(result).toMatchObject({ code: "upgrade-required", ok: false });
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
});

test("a personal zone stays readable and deletable", async () => {
  // The acts that stop are never refused: a zone written before the personal space held none is
  // still the reader's to look at and to remove.
  const bus = studioToolBus();
  const ctx = makeCtx();
  zoneSpies.fetchZone.mockResolvedValue(personalZone);

  const viewed = await bus.dispatch(ctx, "studio.zone.openForView", { zoneId: personalZone.id });
  expect(viewed.ok).toBe(true);
  expect(ctx.ui.getState().activeZone?.id).toBe(personalZone.id);

  const deleted = await bus.dispatch(ctx, "studio.zone.delete", { zoneId: personalZone.id });
  expect(deleted.ok).toBe(true);
  expect(zoneSpies.deleteZone).toHaveBeenCalledOnce();
});
