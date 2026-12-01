import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import type { Polygon } from "geojson";
import { beforeEach, expect, test, vi } from "vite-plus/test";

import {
  type DataSchema,
  MountayaBadRequestError,
  type Zone,
  type ZoneSource,
} from "@mountaya/client";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { dataClientStub } from "../../../test/dataTestHelpers.js";
import { makeItinerary } from "../../../test/itineraryTestHelpers.js";
import type { TabSurface } from "../../bus/rules/types.js";
import { createUiStore, selectZoneEditDirty } from "../../chrome/stores/uiStore.js";
import type { StudioCache } from "../../data/rules/cache.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import { fakeStudioUrlSeam } from "../../testing/urlSeam.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { DEFAULT_ZONE_LEVEL } from "../rules/zoneDefaults.js";
import { recordZoneDraftChange } from "../rules/zoneDraft.js";
import { zoneSourceRefusalOf, zoneSourceRefused } from "../rules/zoneSourceRefusal.js";

/**
 * The polygon a zone's feature holds on the wire. A position is at least two numbers there,
 * where GeoJSON's own type takes any list, so a ring written under this type is a ring both
 * read.
 */
type WirePolygon = Zone["geojson"]["geometry"];

// The zone tools bind the REST adapter at module load, so stub just those fns.
// createZone/updateZone echo a zone so the active-slot rebind has a
// value; fetchZone returns a canonical zone so openForEdit seeds the engine.
const zoneSpies = vi.hoisted(() => {
  const polygon: WirePolygon = {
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
  const canonicalZone: Zone = {
    created_at: new Date("2026-01-01T00:00:00Z"),
    created_by: { id: "user-1" },
    description: "Saved closure",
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
    revision: 2,
    source: null,
    start_at: null,
    status: "draft",
    updated_at: new Date("2026-01-01T00:00:00Z"),
  };

  return {
    addZoneToCollection: vi.fn<
      (client: unknown, collectionId: string, zoneIds: string[]) => Promise<void>
    >(async () => undefined),
    canonicalZone,
    createZone: vi.fn<(client: unknown, params: unknown) => Promise<Zone | null>>(async () => ({
      ...canonicalZone,
      id: "zone-new",
    })),
    deleteZone: vi.fn<(client: unknown, zoneId: string) => Promise<void>>(async () => undefined),
    fetchZone: vi.fn<(client: unknown, zoneId: string) => Promise<Zone>>(async () => canonicalZone),
    // Typed against the published operation rather than a hand-written shape: the stub
    // mounts on the client the tool actually calls, so a result that stopped matching
    // IsochronesResult is a compile error here rather than a passing test over a fiction.
    isochrones: vi.fn<
      (input: DataSchema.IsochronesInput, options?: unknown) => Promise<DataSchema.IsochronesResult>
    >(async () => ({
      isochrones: [
        { area: 1000, center: [6, 45], geometry: polygon, reachFactor: 0.9, value: 600 },
        { area: 4000, center: null, geometry: polygon, reachFactor: 0.8, value: 1200 },
      ],
    })),
    polygon,
    removeZoneFromCollection: vi.fn<
      (client: unknown, collectionId: string, zoneIds: string[]) => Promise<void>
    >(async () => undefined),
    updateZone: vi.fn<(client: unknown, zoneId: string, params: unknown) => Promise<Zone>>(
      async () => ({ ...canonicalZone, id: "zone-1" }),
    ),
  };
});

// A collection record the studio holds is read again once a membership moves its version.
const readCollection = vi.hoisted(() =>
  vi.fn(async (_client: unknown, collectionId: string) => ({
    etag: '"d8"',
    id: collectionId,
    name: "Alps",
  })),
);

vi.mock("../../collections/handlers/restCollections.js", async () => {
  const actual = await vi.importActual<
    typeof import("../../collections/handlers/restCollections.js")
  >("../../collections/handlers/restCollections.js");

  return { ...actual, readCollection };
});

vi.mock("./restZones.js", async () => {
  const actual = await vi.importActual<typeof import("./restZones.js")>("./restZones.js");

  return {
    ...actual,
    addZoneToCollection: zoneSpies.addZoneToCollection,
    createZone: zoneSpies.createZone,
    deleteZone: zoneSpies.deleteZone,
    fetchZone: zoneSpies.fetchZone,
    removeZoneFromCollection: zoneSpies.removeZoneFromCollection,
    updateZone: zoneSpies.updateZone,
  };
});

/**
 * makeCtx wires a ctx with the persistence seam, a signed-in user, and a map
 * spy, so the zone tools run their persist + store + map-seam paths. The
 * config's baseUrl is unused because the REST fns are stubbed.
 *
 * The eviction assertions below read the recorder's EXACT ordered list, so an invalidation
 * that widens fails here rather than passing under checks that only look for the resources
 * they expect.
 */
const makeCtx = (
  capabilities: StudioCapability[] = ["authenticated", "editor"],
  map: StudioToolContext["map"] = createMapClientSpy(vi.fn),
  cache: StudioCache = fakeStudioCache(),
  tabs?: TabSurface,
): StudioToolContext => {
  const viewer = fakeViewer();
  viewer.setUserId("user-1");

  return {
    api: {
      cache,
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set(capabilities),
    map,
    saveFile: inertStudioSaveFile,
    tabs,
    ui: createUiStore(),
    viewer,
  };
};

/**
 * sentBody reads the body a persistence spy was handed. The spies take their parameters as
 * `unknown`, so the read checks the one thing every case assumes of a body, that it is an
 * object, and a case then asserts on each member as the value it is.
 */
const sentBody = (handed: unknown): Record<string, unknown> => {
  if (typeof handed !== "object" || handed === null) {
    throw new Error("The spy was handed no body: it was not called, or not with an object.");
  }

  return { ...handed };
};

/**
 * copilotTabs builds a tab surface whose reset the zone-switch tests spy on, so a test
 * asserts that opening or creating a zone tears the co-pilot down: its thread must not
 * follow the switch onto the new resource. The other methods are inert stubs.
 */
const copilotTabs = (): { reset: ReturnType<typeof vi.fn>; tabs: TabSurface } => {
  const reset = vi.fn();

  return {
    reset,
    tabs: {
      addCopilotTab: vi.fn(() => ""),
      closeCopilotTab: vi.fn(),
      countOpen: vi.fn(() => 0),
      openCopilot: vi.fn(() => ""),
      reset,
      setActiveTab: vi.fn(),
    },
  };
};

const polygonFeature = {
  geometry: zoneSpies.polygon,
  properties: {},
  type: "Feature" as const,
};

beforeEach(() => {
  zoneSpies.addZoneToCollection.mockClear();
  zoneSpies.createZone.mockClear();
  zoneSpies.deleteZone.mockClear();
  zoneSpies.fetchZone.mockClear();
  zoneSpies.isochrones.mockClear();
  zoneSpies.removeZoneFromCollection.mockClear();
  zoneSpies.updateZone.mockClear();
});

test("studio.zone.open sets the zone content slot", async () => {
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx();
  ctx.url = url;

  const result = await bus.dispatch(ctx, "studio.zone.open", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().openContent).toBe("zone");
  // The url is left alone. The zone panel renders OVER an open itinerary through the
  // sidenav cascade, so keeping the detail keys is what lets closing it reveal that
  // itinerary again instead of dropping the user on the collections list.
  expect(url.written).toEqual([]);
});

test("studio.zone.open clears a previously bound zone so create opens fresh", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  // Simulate a prior view/edit having bound a zone to the panel.
  await bus.dispatch(ctx, "studio.zone.openForView", { zoneId: "zone-1" });
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");

  const result = await bus.dispatch(ctx, "studio.zone.open", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().openContent).toBe("zone");
  // The create entry must not inherit the previously viewed zone.
  expect(ctx.ui.getState().activeZone).toBeNull();
});

/**
 * The zone surface's human opens, each with an input it accepts. Every one of them takes the
 * body slot, so each leaves a staged import or suggestion as an itinerary surface's open does.
 */
const zoneSurfaceOpens = [
  ["studio.zone.open", {}],
  ["studio.zone.createBegin", { method: "draw" }],
  ["studio.zone.openForEdit", { zoneId: "zone-1" }],
  ["studio.zone.openForView", { zoneId: "zone-1" }],
] as const;

/** stageImport shows the import surface over a draft it stages, as a parsed file leaves it. */
const stageImport = (ctx: StudioToolContext): void => {
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().setImportDraft({ activityId: null, segments: [], waypoints: [] });
  ctx.ui.getState().setOpenContent("import");
};

test.each(zoneSurfaceOpens)(
  "%s over a staged import asks the shared prompt and ends the import session on a yes",
  async (name, input) => {
    const bus = studioToolBus();
    const confirm = vi.fn(async () => true);
    const ctx: StudioToolContext = { ...makeCtx(), confirm };
    stageImport(ctx);

    const result = await bus.dispatch(ctx, name, input);

    expect(result.ok).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ confirmLabel: "editor.unsavedEdits.discard", name }),
    );
    expect(ctx.ui.getState().importSession).toBeNull();
    expect(ctx.ui.getState().openContent).toBe("zone");
  },
);

test.each(zoneSurfaceOpens)(
  "%s over a staged import the reader keeps answers confirmation-denied and leaves the draft on screen",
  async (name, input) => {
    const bus = studioToolBus();
    const confirm = vi.fn(async () => false);
    const ctx: StudioToolContext = { ...makeCtx(), confirm };
    stageImport(ctx);
    const session = ctx.ui.getState().importSession;

    const result = await bus.dispatch(ctx, name, input);

    expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
    expect(ctx.ui.getState().importSession).toBe(session);
    expect(ctx.ui.getState().openContent).toBe("import");
    expect(zoneSpies.fetchZone).not.toHaveBeenCalled();
  },
);

test.each(zoneSurfaceOpens)(
  "%s over a suggestion that stages nothing ends the session and asks nothing",
  async (name, input) => {
    const bus = studioToolBus();
    const confirm = vi.fn(async () => true);
    const ctx: StudioToolContext = { ...makeCtx(), confirm };
    await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});

    const result = await bus.dispatch(ctx, name, input);

    expect(result.ok).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(ctx.ui.getState().suggestSession).toBeNull();
    expect(ctx.ui.getState().openContent).toBe("zone");
  },
);

test.each(zoneSurfaceOpens)(
  "%s while a staged import's save is out answers conflict and changes nothing",
  async (name, input) => {
    const bus = studioToolBus();
    const confirm = vi.fn(async () => true);
    const ctx: StudioToolContext = { ...makeCtx(), confirm };
    stageImport(ctx);
    ctx.ui.getState().reserveEditor({ kind: "create", session: "import" });
    const session = ctx.ui.getState().importSession;

    const result = await bus.dispatch(ctx, name, input);

    expect(result).toMatchObject({ code: "conflict", ok: false });
    expect(confirm).not.toHaveBeenCalled();
    expect(ctx.ui.getState().importSession).toBe(session);
    expect(ctx.ui.getState().openContent).toBe("import");
  },
);

test("studio.zone.create persists the drawn Feature and sets the zone active", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.create", {
    description: "Avalanche danger",
    geojson: polygonFeature,
    level: "danger",
    mode: "polygon",
    name: "Avalanche danger",
  });

  expect(result.ok).toBe(true);
  expect(zoneSpies.createZone).toHaveBeenCalledTimes(1);
  // The name rides the create, and the polygon is wrapped in a Feature with no `id`: the
  // server assigns the zone's identity, so the create never proposes one.
  const sent = sentBody(zoneSpies.createZone.mock.calls[0]?.[1]);
  expect(sent.name).toBe("Avalanche danger");
  expect(sent.geojson).toEqual({ geometry: zoneSpies.polygon, properties: {}, type: "Feature" });
  expect(sent.geojson).not.toHaveProperty("id");
  // The created zone is bound to the panel without a refetch.
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-new");
});

test("studio.zone.create and the create of studio.zone.editCommit send the window and the organization under the wire's names", async () => {
  const bus = studioToolBus();
  const startAt = new Date("2026-03-07T08:00:00Z");
  const endAt = new Date("2026-03-09T08:00:00Z");
  const draft = {
    geometry: zoneSpies.polygon,
    mode: "polygon" as const,
    phase: "settled" as const,
    programmatic: false,
  };
  const ctx = makeCtx(
    ["authenticated", "editor"],
    createMapClientSpy(vi.fn, { getZoneDraft: () => draft }),
  );

  await bus.dispatch(ctx, "studio.zone.create", {
    endAt,
    geojson: polygonFeature,
    level: "danger",
    mode: "polygon",
    name: "Avalanche danger",
    organizationId: "org-7",
    startAt,
  });
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "warning",
    mode: "polygon",
    zoneId: "draft-1",
  });
  await bus.dispatch(ctx, "studio.zone.editCommit", {
    endAt,
    intent: "create",
    name: "Closure",
    organizationId: "org-9",
    startAt,
    zoneId: "draft-1",
  });

  expect(zoneSpies.createZone).toHaveBeenCalledTimes(2);
  const [created, committed] = zoneSpies.createZone.mock.calls.map((call) => sentBody(call[1]));
  expect(created).toMatchObject({ end_at: endAt, organization_id: "org-7", start_at: startAt });
  expect(committed).toMatchObject({ end_at: endAt, organization_id: "org-9", start_at: startAt });
  for (const sent of [created, committed]) {
    expect(sent).not.toHaveProperty("organizationId");
    expect(sent).not.toHaveProperty("startAt");
    expect(sent).not.toHaveProperty("endAt");
  }
});

test("studio.zone.create and the create of studio.zone.editCommit land private unless told otherwise", async () => {
  const bus = studioToolBus();
  const draft = {
    geometry: zoneSpies.polygon,
    mode: "polygon" as const,
    phase: "settled" as const,
    programmatic: false,
  };
  const ctx = makeCtx(
    ["authenticated", "editor"],
    createMapClientSpy(vi.fn, { getZoneDraft: () => draft }),
  );

  // A zone is public or private as an itinerary is, and private by default.
  await bus.dispatch(ctx, "studio.zone.create", {
    geojson: polygonFeature,
    level: "danger",
    mode: "polygon",
    name: "Avalanche danger",
  });
  await bus.dispatch(ctx, "studio.zone.create", {
    geojson: polygonFeature,
    isPrivate: false,
    level: "info",
    mode: "polygon",
    name: "Open meadow",
  });
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "warning",
    mode: "polygon",
    zoneId: "draft-1",
  });
  await bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "create",
    name: "Closure",
    zoneId: "draft-1",
  });

  const sent = zoneSpies.createZone.mock.calls.map((call) => sentBody(call[1]).is_private);
  expect(sent).toEqual([true, false, true]);
});

test("studio.zone.update sends a visibility change alone, under the wire's name", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.update", {
    isPrivate: false,
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(true);
  const sentParams = sentBody(zoneSpies.updateZone.mock.calls[0]?.[2]);
  expect(sentParams.is_private).toBe(false);
  expect(sentParams).not.toHaveProperty("isPrivate");
  expect(sentParams.level).toBeUndefined();
  expect(sentParams.name).toBeUndefined();
});

test.each([true, false])(
  "studio.zone.update with isPrivate %s marks the published zone stale, since the public read takes privacy from the draft",
  async (isPrivate) => {
    const bus = studioToolBus();
    const cache = fakeStudioCache();
    const ctx = makeCtx(undefined, undefined, cache);

    const result = await bus.dispatch(ctx, "studio.zone.update", { isPrivate, zoneId: "zone-1" });

    expect(result.ok).toBe(true);
    expect(cache.invalidated).toContainEqual({ id: "zone-1", kind: "zone", surface: "published" });
    // The draft's key is a prefix of the published one, so it is never the key named: naming it
    // would drop the answer the write just cached there.
    expect(cache.invalidated).not.toContainEqual({ id: "zone-1", kind: "zone" });
  },
);

test.each(["studio.zone.create", "studio.zone.update"] as const)(
  "%s takes a Polygon carrying a bbox and four-value positions, and sends only its type and its rings cut to three values",
  async (tool) => {
    // RFC 7946 lets a geometry carry a `bbox`, and many exporters write a measure past the
    // altitude. The tool's input takes both, and the write sends what the API admits.
    const bus = studioToolBus();
    const ctx = makeCtx();
    const geojson = {
      geometry: {
        bbox: [6, 45, 6.1, 45.1],
        coordinates: [
          [
            [6, 45, 1200, 4],
            [6.1, 45],
            [6.1, 45.1, 1300],
            [6, 45, 1200, 4],
          ],
        ],
        type: "Polygon" as const,
      },
      properties: {},
      type: "Feature" as const,
    };

    const result =
      tool === "studio.zone.create"
        ? await bus.dispatch(ctx, tool, {
            geojson,
            level: "warning",
            mode: "polygon",
            name: "Closure",
          })
        : await bus.dispatch(ctx, tool, { geojson, zoneId: "zone-1" });

    expect(result.ok).toBe(true);
    const sent = sentBody(
      tool === "studio.zone.create"
        ? zoneSpies.createZone.mock.calls[0]?.[1]
        : zoneSpies.updateZone.mock.calls[0]?.[2],
    );
    expect(sent.geojson).toEqual({
      geometry: {
        coordinates: [
          [
            [6, 45, 1200],
            [6.1, 45],
            [6.1, 45.1, 1300],
            [6, 45, 1200],
          ],
        ],
        type: "Polygon",
      },
      properties: {},
      type: "Feature",
    });
  },
);

test("studio.zone.update with no isPrivate leaves the published zone as it is", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeCtx(undefined, undefined, cache);

  const result = await bus.dispatch(ctx, "studio.zone.update", {
    description: "Closed for works",
    level: "danger",
    name: "Couloir Nord",
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(true);
  expect(cache.invalidated).not.toContainEqual(
    expect.objectContaining({ id: "zone-1", kind: "zone" }),
  );
});

test("studio.zone.update with isPrivate whose request fails marks nothing stale", async () => {
  const bus = studioToolBus();
  zoneSpies.updateZone.mockRejectedValueOnce(new Error("refused"));
  const cache = fakeStudioCache();
  const ctx = makeCtx(undefined, undefined, cache);

  const result = await bus.dispatch(ctx, "studio.zone.update", {
    isPrivate: false,
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(false);
  expect(cache.invalidated).toEqual([]);
});

test("studio.zone.update with isPrivate marks the published zone stale even when the zone was deleted while it was out", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeCtx(undefined, undefined, cache);
  const answer = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => answer.promise);

  const updating = bus.dispatch(ctx, "studio.zone.update", { isPrivate: false, zoneId: "zone-1" });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "deleted",
    id: "zone-1",
    itineraryId: null,
    kind: "zone",
  });
  const beforeAnswer = cache.invalidated.length;
  answer.settle({ ...zoneSpies.canonicalZone, is_private: false, revision: 3 });
  const result = await updating;

  // The server made the write before the delete, so the published entry is marked stale all the
  // same; nothing of the answer is written.
  expect(result).toMatchObject({ data: { overtaken: true }, ok: true });
  expect(cache.invalidated.slice(beforeAnswer)).toEqual([
    { id: "zone-1", kind: "zone", surface: "published" },
  ]);
  expect(cache.written).toEqual([]);
});

test("studio.zone.create refuses a zone with no name, or one outside 2 to 30 characters", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  const base = { geojson: polygonFeature, level: "danger" as const, mode: "polygon" as const };

  // A zone is found and listed by its name, so the bus refuses one without it before the
  // request fires, and holds the name to the rule every name in the studio follows.
  const unnamed = await bus.dispatch(ctx, "studio.zone.create", base);
  const short = await bus.dispatch(ctx, "studio.zone.create", { ...base, name: " A " });
  const long = await bus.dispatch(ctx, "studio.zone.create", { ...base, name: "a".repeat(31) });

  for (const result of [unnamed, short, long]) {
    expect(result.ok ? null : result.code).toBe("invalid-input");
  }
  expect(zoneSpies.createZone).not.toHaveBeenCalled();
});

test("studio.zone.create trims the name and leaves an empty description out", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.create", {
    description: "   ",
    geojson: polygonFeature,
    level: "danger",
    mode: "polygon",
    name: "  Couloir Nord  ",
  });

  expect(result.ok).toBe(true);
  const sent = sentBody(zoneSpies.createZone.mock.calls[0]?.[1]);
  expect(sent.name).toBe("Couloir Nord");
  // "No description" is said by leaving the field out, never by sending empty text.
  expect(sent.description).toBeUndefined();
});

test("studio.zone.openForView resets the co-pilot so a prior conversation cannot leak onto the zone", async () => {
  const bus = studioToolBus();
  const { reset, tabs } = copilotTabs();
  const ctx = makeCtx(
    ["authenticated", "editor"],
    createMapClientSpy(vi.fn),
    fakeStudioCache(),
    tabs,
  );

  const result = await bus.dispatch(ctx, "studio.zone.openForView", { zoneId: "zone-1" });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
  // The zone is the active resource from here on, so the co-pilot resets: a fresh zone must
  // not inherit the prior itinerary's (or zone's) thread.
  expect(reset).toHaveBeenCalledTimes(1);
});

test("studio.zone.create resets the co-pilot for the newly active zone", async () => {
  const bus = studioToolBus();
  const { reset, tabs } = copilotTabs();
  const ctx = makeCtx(
    ["authenticated", "editor"],
    createMapClientSpy(vi.fn),
    fakeStudioCache(),
    tabs,
  );

  const result = await bus.dispatch(ctx, "studio.zone.create", {
    description: "Avalanche danger",
    geojson: polygonFeature,
    level: "danger",
    mode: "polygon",
    name: "Avalanche danger",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-new");
  expect(reset).toHaveBeenCalledTimes(1);
});

test("studio.zone.create rejects a non-Polygon Feature geometry", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const lineFeature = {
    geometry: {
      coordinates: [
        [6, 45],
        [6.1, 45.1],
      ],
      type: "LineString" as const,
    },
    properties: {},
    type: "Feature" as const,
  };
  // Every zone geometry is the Polygon its mode draws, so a non-Polygon Feature is
  // rejected at the bus boundary before the request fires.
  const result = await bus.dispatch(ctx, "studio.zone.create", {
    description: "x",
    geojson: lineFeature,
    level: "info",
    mode: "circle",
    name: "Col closure",
  });

  expect(result.ok).toBe(false);
  expect(zoneSpies.createZone).not.toHaveBeenCalled();
});

test("studio.zone.create is denied to a viewer without the editor capability", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated"]);

  const result = await bus.dispatch(ctx, "studio.zone.create", {
    description: "x",
    geojson: polygonFeature,
    level: "info",
    mode: "polygon",
    name: "Col closure",
  });

  expect(result.ok).toBe(false);
  expect(zoneSpies.createZone).not.toHaveBeenCalled();
});

test("studio.zone.create attaches the chosen collections best-effort after the persist", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn), cache);

  const result = await bus.dispatch(ctx, "studio.zone.create", {
    collectionIds: ["col-a", "col-b"],
    description: "Avalanche danger",
    geojson: polygonFeature,
    level: "danger",
    mode: "polygon",
    name: "Avalanche danger",
  });

  // The created zone (zone-new) is attached to each chosen collection; the result
  // stays ok:true and reports no failed attachments.
  expect(result).toMatchObject({ data: { failedCollectionIds: [] }, ok: true });
  expect(zoneSpies.addZoneToCollection).toHaveBeenCalledWith(ctx.api?.client, "col-a", [
    "zone-new",
  ]);
  expect(zoneSpies.addZoneToCollection).toHaveBeenCalledWith(ctx.api?.client, "col-b", [
    "zone-new",
  ]);
  // Every zone listing, which the new zone joins; then every collection listing, the picker of
  // where the zone is filed among them, plus each accepting collection's record, zones and
  // render-layer set, which the attach reshapes.
  expect(cache.invalidated).toEqual([
    { kind: "zones" },
    { kind: "collections" },
    { id: "col-a", kind: "collection" },
    { id: "col-a", kind: "collectionZones" },
    { id: "col-a", kind: "collectionSpecification" },
    { id: "col-b", kind: "collection" },
    { id: "col-b", kind: "collectionZones" },
    { id: "col-b", kind: "collectionSpecification" },
  ]);
});

test("studio.zone.create keeps the zone and reports failed ids when a collection attach fails", async () => {
  const bus = studioToolBus();
  // One attach rejects: the attach helper swallows the failure, so the zone stays
  // created and the failed id surfaces in the result data while the result is ok.
  zoneSpies.addZoneToCollection.mockRejectedValueOnce(new Error("collection 403"));
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.create", {
    collectionIds: ["col-x"],
    description: "Avalanche danger",
    geojson: polygonFeature,
    level: "danger",
    mode: "polygon",
    name: "Avalanche danger",
  });

  expect(result).toMatchObject({ data: { failedCollectionIds: ["col-x"] }, ok: true });
  // The zone is still bound to the panel: a failed attach never rolls the create back.
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-new");
});

test("studio.zone.create rejects a window whose start is after its end at the bus boundary", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.create", {
    description: "Avalanche danger",
    endAt: new Date("2026-01-01T00:00:00Z"),
    geojson: polygonFeature,
    level: "danger",
    mode: "polygon",
    name: "Avalanche danger",
    startAt: new Date("2026-02-01T00:00:00Z"),
  });

  expect(result.ok).toBe(false);
  expect(zoneSpies.createZone).not.toHaveBeenCalled();
});

test("studio.zone.create accepts a window with only a start (an open-ended window)", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  // Only one bound present → the window check never fires (an absent bound is an
  // explicit "no bound"), so the create proceeds.
  const result = await bus.dispatch(ctx, "studio.zone.create", {
    description: "Avalanche danger",
    geojson: polygonFeature,
    level: "danger",
    mode: "polygon",
    name: "Avalanche danger",
    startAt: new Date("2026-02-01T00:00:00Z"),
  });

  expect(result.ok).toBe(true);
  expect(zoneSpies.createZone).toHaveBeenCalledTimes(1);
});

test("studio.zone.update sends only the provided field and does not reset siblings", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.update", {
    level: "resolved",
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(true);
  expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1);
  const sentParams = sentBody(zoneSpies.updateZone.mock.calls[0]?.[2]);
  // Only the level rides; description / start_at / geojson are absent, so the
  // server leaves the siblings untouched (the partial-over-no-default-base rule).
  expect(sentParams.level).toBe("resolved");
  expect(sentParams.name).toBeUndefined();
  expect(sentParams.description).toBeUndefined();
  expect(sentParams.start_at).toBeUndefined();
  expect(sentParams.geojson).toBeUndefined();
});

test("studio.zone.update renames the zone and clears its description with null", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.update", {
    description: null,
    name: "  Couloir Nord  ",
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(true);
  const sentParams = sentBody(zoneSpies.updateZone.mock.calls[0]?.[2]);
  // The name is trimmed like every name, and the null reaches the wire as the clear
  // instruction rather than collapsing into an omission that keeps the old text.
  expect(sentParams.name).toBe("Couloir Nord");
  expect(sentParams).toHaveProperty("description", null);
});

test("studio.zone.update marks every zone listing stale, since each serves the zone's record", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeCtx(undefined, undefined, cache);

  const result = await bus.dispatch(ctx, "studio.zone.update", {
    name: "Couloir Nord",
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(true);
  expect(cache.invalidated).toContainEqual({ kind: "zones" });
});

test("studio.zone.update refuses a rename outside 2 to 30 characters", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  // An update can rename a zone but never unname it: an empty name is not a clear.
  const blank = await bus.dispatch(ctx, "studio.zone.update", { name: "  ", zoneId: "zone-1" });
  const long = await bus.dispatch(ctx, "studio.zone.update", {
    name: "a".repeat(31),
    zoneId: "zone-1",
  });

  expect(blank.ok ? null : blank.code).toBe("invalid-input");
  expect(long.ok ? null : long.code).toBe("invalid-input");
  expect(zoneSpies.updateZone).not.toHaveBeenCalled();
});

test("studio.zone.update accepts a one-field date update against a non-default baseline (partial refine stays live)", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  // Update ONLY startAt to a non-default value. The window refine fires only when
  // BOTH bounds are present, so a single-bound update is accepted and the omitted
  // endAt stays untouched, proving the superRefine on the partial did not turn
  // the patch into a full-object check that would reject or reset the sibling.
  const result = await bus.dispatch(ctx, "studio.zone.update", {
    startAt: new Date("2026-03-01T00:00:00Z"),
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(true);
  const sentParams = sentBody(zoneSpies.updateZone.mock.calls[0]?.[2]);
  expect(sentParams.start_at).toEqual(new Date("2026-03-01T00:00:00Z"));
  // The siblings are absent (omitted, not reset to a default), so the server
  // leaves them as it holds them.
  expect(sentParams.end_at).toBeUndefined();
  expect(sentParams.level).toBeUndefined();
  expect(sentParams.description).toBeUndefined();
});

test("studio.zone.update rejects a window whose start is after its end at the bus boundary", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.update", {
    endAt: new Date("2026-01-01T00:00:00Z"),
    startAt: new Date("2026-02-01T00:00:00Z"),
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(false);
  expect(zoneSpies.updateZone).not.toHaveBeenCalled();
});

test("studio.zone.update forwards a geojson reshape so the backend writes a new revision", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.update", {
    geojson: polygonFeature,
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(true);
  const sentParams = sentBody(zoneSpies.updateZone.mock.calls[0]?.[2]);
  expect(sentParams.geojson).toEqual(polygonFeature);
});

test("studio.zone.delete is flagged for confirmation and persists through the bus", async () => {
  const bus = studioToolBus();
  // The bus runs the confirm gate before the handler; an auto-approve confirm
  // lets the delete proceed so the persist path is exercised.
  const ctx = makeCtx();
  ctx.confirm = vi.fn(async () => true);

  const result = await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });

  expect(result.ok).toBe(true);
  expect(ctx.confirm).toHaveBeenCalledTimes(1);
  expect(zoneSpies.deleteZone).toHaveBeenCalledWith(ctx.api?.client, "zone-1");
});

test("studio.zone.delete does not persist when the confirm is declined", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.confirm = vi.fn(async () => false);

  const result = await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });

  expect(result.ok).toBe(false);
  expect(zoneSpies.deleteZone).not.toHaveBeenCalled();
});

test("studio.zone.editBegin opens a create session and clears the active zone slot path", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "warning",
    mode: "circle",
    zoneId: "draft-1",
  });

  expect(result.ok).toBe(true);
  const session = ctx.ui.getState().zoneEditSession;
  expect(session?.zoneId).toBe("draft-1");
  expect(session?.intent).toBe("create");
  expect(session?.mode).toBe("circle");
  // A create opens empty: no shape until the first draw gesture.
  expect(session?.draft).toBeNull();
});

test("studio.zone.editBegin carries organizationId onto the session", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "warning",
    mode: "circle",
    organizationId: "org-7",
    zoneId: "draft-1",
  });

  expect(result.ok).toBe(true);
  // The Step 1 owning-org choice rides onto the session so the locked create surface, the
  // co-pilot, and the commit all read the org off one slot.
  expect(ctx.ui.getState().zoneEditSession?.organizationId).toBe("org-7");
});

test("studio.zone.editBegin is refused while another zone edit is armed (mutual exclusion)", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "info",
    mode: "polygon",
    zoneId: "draft-1",
  });
  // A second begin for a DIFFERENT zone is blocked with the tagged failure.
  const blocked = await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "info",
    mode: "polygon",
    zoneId: "draft-2",
  });

  expect(blocked.ok).toBe(false);
  expect(blocked.ok === false && blocked.error).toContain("edit-in-progress");
  // The first session is untouched.
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("draft-1");
});

test("studio.zone.editBegin is refused by a collab lock a peer holds, leaving the session unarmed", async () => {
  const bus = studioToolBus();
  const collab = {
    acquireLock: vi.fn(async () => ({ acquired: false, holderId: "peer-1" })),
    clearDraft: vi.fn(),
    releaseLock: vi.fn(async () => {}),
  };
  const ctx = { ...makeCtx(), collab };

  const result = await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "warning",
    mode: "circle",
    zoneId: "draft-1",
  });

  expect(result).toEqual({ code: "collab-locked", error: "collab-locked: peer-1", ok: false });
  expect(collab.acquireLock).toHaveBeenCalledWith({ id: "draft-1", kind: "zone" });
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
});

test("studio.zone.editCancel releases the collab lock a still-armed zone edit held", async () => {
  const bus = studioToolBus();
  const collab = {
    acquireLock: vi.fn(async () => ({ acquired: true })),
    clearDraft: vi.fn(),
    releaseLock: vi.fn(async () => {}),
  };
  const ctx = { ...makeCtx(), collab };
  ctx.ui
    .getState()
    .beginZoneEdit({ intent: "edit", level: "warning", mode: "polygon", zoneId: "zone-a" });

  const result = await bus.dispatch(ctx, "studio.zone.editCancel", {});

  expect(result.ok).toBe(true);
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "zone-a", kind: "zone" });
  expect(collab.clearDraft).toHaveBeenCalledWith({ id: "zone-a", kind: "zone" });
});

test("a zone edit blocks a segment edit and vice versa (cross-family exclusion)", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "info",
    mode: "polygon",
    zoneId: "draft-1",
  });
  // A segment editBegin while a zone engine is armed is refused. A linestring edit asks for no
  // activity and no router, so the armed zone is the one thing that can refuse it.
  const blockedSegment = await bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    color: "#abcdef",
    mode: "linestring",
    segmentId: "seg-1",
  });

  expect(blockedSegment.ok).toBe(false);
  expect(blockedSegment.ok === false && blockedSegment.error).toContain("edit-in-progress");
});

test("studio.zone.editPropose seeds an agent Feature as an editable polygon draft without persisting", async () => {
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx();
  ctx.url = url;

  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "danger",
    zoneId: "agent-zone-1",
  });

  expect(result.ok).toBe(true);
  // No persist: the user saves.
  expect(zoneSpies.createZone).not.toHaveBeenCalled();
  expect(zoneSpies.updateZone).not.toHaveBeenCalled();
  // The proposal opens the zone panel and seeds the session draft with the shape.
  expect(ctx.ui.getState().openContent).toBe("zone");
  const session = ctx.ui.getState().zoneEditSession;
  expect(session?.draft).toEqual(zoneSpies.polygon);
  expect(session?.intent).toBe("create");
  // A Polygon Feature authors the generic polygon mode.
  expect(session?.mode).toBe("polygon");
  // The url is left alone. The zone panel renders OVER an open itinerary through the
  // sidenav cascade, so keeping the detail keys is what lets closing it reveal that
  // itinerary again instead of dropping the user on the collections list.
  expect(url.written).toEqual([]);
});

test("studio.zone.editPropose rejects a non-Polygon Feature geometry", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const lineFeature = {
    geometry: {
      coordinates: [
        [6, 45],
        [6.1, 45.1],
      ],
      type: "LineString" as const,
    },
    properties: {},
    type: "Feature" as const,
  };

  // A Feature branch must carry the Polygon a zone draws; a non-Polygon geometry is
  // rejected at the bus boundary and opens no edit session.
  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: lineFeature, kind: "feature" },
    level: "info",
    zoneId: "agent-zone-line",
  });

  expect(result.ok).toBe(false);
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
});

test("studio.zone.editPropose builds a circle Polygon from a parametric spec", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { circle: { center: [6.5, 45.5], radiusMeters: 500 }, kind: "circle" },
    level: "danger",
    zoneId: "agent-circle-1",
  });

  expect(result.ok).toBe(true);
  // No coordinates were passed: the tool built the Polygon from center + radius.
  const session = ctx.ui.getState().zoneEditSession;
  expect(session?.draft?.type).toBe("Polygon");
  expect(session?.mode).toBe("circle");
});

test("studio.zone.editPropose re-proposal on the same zone + mode re-seeds the live draft geometry", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);

  // First proposal: opens the session. Nothing was armed, so the editing hook (not
  // the tool) arms the engine, with no explicit re-seed.
  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { circle: { center: [6.5, 45.5], radiusMeters: 500 }, kind: "circle" },
    level: "warning",
    zoneId: "zone-a",
  });
  expect(map.applyZoneDraft).not.toHaveBeenCalled();

  // Second proposal, SAME zone + SAME mode (circle), larger radius: the store
  // re-begin updates the draft AND the tool re-seeds the engine geometry explicitly.
  // The hook holds the seed geometry out of its arming deps (it reads the live draft,
  // which churns as the user draws), so it will not re-arm on the geometry change.
  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { circle: { center: [6.5, 45.5], radiusMeters: 900 }, kind: "circle" },
    level: "warning",
    zoneId: "zone-a",
  });

  expect(result.ok).toBe(true);
  expect(map.applyZoneDraft).toHaveBeenCalledTimes(1);
  // It re-seeds with the session's freshly-built circle Polygon.
  expect(map.applyZoneDraft).toHaveBeenCalledWith(ctx.ui.getState().zoneEditSession?.draft);
});

test("studio.zone.editPropose carries the org and a re-proposal without one preserves it", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);

  // The first proposal carries the run's org onto the session.
  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { circle: { center: [6.5, 45.5], radiusMeters: 500 }, kind: "circle" },
    level: "warning",
    organizationId: "org-9",
    zoneId: "zone-a",
  });
  expect(ctx.ui.getState().zoneEditSession?.organizationId).toBe("org-9");

  // A re-proposal on the SAME zone + mode WITHOUT an org must not wipe the create's owning
  // org: the co-pilot iterating on its own open proposal keeps the org already on the
  // session (the handler falls back to the existing session org).
  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { circle: { center: [6.5, 45.5], radiusMeters: 900 }, kind: "circle" },
    level: "warning",
    zoneId: "zone-a",
  });
  expect(ctx.ui.getState().zoneEditSession?.organizationId).toBe("org-9");
});

test("studio.zone.editPropose carries the proposed name, kept on a re-proposal that does not restate it", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn));
  const circle = { circle: { center: [6.5, 45.5], radiusMeters: 500 }, kind: "circle" } as const;

  // The proposal names the zone, and the session carries the name to the create surface.
  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: circle,
    level: "warning",
    name: "Couloir Nord",
    zoneId: "zone-a",
  });
  expect(ctx.ui.getState().zoneEditSession?.name).toBe("Couloir Nord");

  // Re-proposing the same zone without restating the name keeps it...
  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: circle,
    level: "danger",
    zoneId: "zone-a",
  });
  expect(ctx.ui.getState().zoneEditSession?.name).toBe("Couloir Nord");

  // ...and restating it renames the proposal.
  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: circle,
    level: "danger",
    name: "Couloir Nord-Est",
    zoneId: "zone-a",
  });
  expect(ctx.ui.getState().zoneEditSession?.name).toBe("Couloir Nord-Est");
});

test("studio.zone.editPropose refuses a name outside 2 to 30 characters", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn));

  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { circle: { center: [6.5, 45.5], radiusMeters: 500 }, kind: "circle" },
    level: "warning",
    name: "N",
    zoneId: "zone-a",
  });

  expect(result.ok ? null : result.code).toBe("invalid-input");
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
});

test("a re-proposal under another mode is a step in that mode, handed to the engine armed", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);

  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { circle: { center: [6.5, 45.5], radiusMeters: 500 }, kind: "circle" },
    level: "warning",
    zoneId: "zone-a",
  });

  // Re-propose the SAME zone as a polygon Feature: the mode changes from circle to polygon. The
  // step is written onto the engine armed, and a map binding arms it again under the step's mode
  // from the session's draft.
  const polygonFeature = {
    geometry: {
      coordinates: [
        [
          [6, 45],
          [6.2, 45],
          [6.2, 45.2],
          [6, 45],
        ],
      ],
      type: "Polygon" as const,
    },
    properties: {},
    type: "Feature" as const,
  };
  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "warning",
    zoneId: "zone-a",
  });

  expect(map.applyZoneDraft).toHaveBeenCalledWith(polygonFeature.geometry);
  expect(ctx.ui.getState().zoneEditSession?.mode).toBe("polygon");
  expect(ctx.ui.getState().zoneEditSession?.past.map((step) => step.mode)).toEqual(["circle"]);
});

test("studio.zone.editPropose builds a sector Polygon from a bearing range", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: {
      kind: "sector",
      sector: { bearingEnd: 135, bearingStart: 45, center: [6.5, 45.5], radiusMeters: 800 },
    },
    level: "warning",
    zoneId: "agent-sector-1",
  });

  expect(result.ok).toBe(true);
  const session = ctx.ui.getState().zoneEditSession;
  expect(session?.draft?.type).toBe("Polygon");
  expect(session?.mode).toBe("sector");
});

test("studio.zone.editPropose builds a sensor Polygon from an annular spec", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: {
      kind: "sensor",
      sensor: {
        bearingEnd: 120,
        bearingStart: 60,
        center: [6.5, 45.5],
        innerRadiusMeters: 400,
        outerRadiusMeters: 1000,
      },
    },
    level: "info",
    zoneId: "agent-sensor-1",
  });

  expect(result.ok).toBe(true);
  const session = ctx.ui.getState().zoneEditSession;
  expect(session?.draft?.type).toBe("Polygon");
  expect(session?.mode).toBe("sensor");
});

test("studio.zone.editPropose rejects a sensor whose outer radius does not exceed the inner", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: {
      kind: "sensor",
      sensor: {
        bearingEnd: 120,
        bearingStart: 60,
        center: [6.5, 45.5],
        innerRadiusMeters: 1000,
        outerRadiusMeters: 1000,
      },
    },
    level: "info",
    zoneId: "agent-sensor-bad",
  });

  expect(result.ok).toBe(false);
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
});

test("studio.zone.openForEdit binds a COMPUTED zone without arming a reshape", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);

  zoneSpies.fetchZone.mockResolvedValueOnce({
    ...zoneSpies.canonicalZone,
    source: {
      activity: "hiking-and-trail",
      kind: "isochrones",
      location: [6, 45],
      range: 1800,
      range_type: "time",
    },
  });

  const result = await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });

  expect(result.ok).toBe(true);
  // The panel binds and the camera frames it, exactly as for a drawn zone.
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
  expect(ctx.ui.getState().openContent).toBe("zone");
  expect(map.fitBounds).toHaveBeenCalledTimes(1);
  // But NO draw engine is armed: a hand reshape replaces the reachability query
  // one-way, so a stray drag must not be enough to destroy the zone's provenance.
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
});

test("studio.zone.editBegin mounts the zone panel alongside the engine it arms", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "edit",
    level: "info",
    mode: "circle",
    zoneId: "zone-9",
  });

  // Arming a draw engine without the surface that explains it leaves a changed
  // cursor and nothing to read it against.
  expect(ctx.ui.getState().openContent).toBe("zone");
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("zone-9");
});

test("studio.zone.editPropose rejects an unknown geometry kind", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { kind: "blob" },
    level: "info",
    zoneId: "agent-zone-bad",
  });

  expect(result.ok).toBe(false);
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
});

test("studio.zone.openForEdit fetches the canonical geometry and arms an edit session", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx(["authenticated", "editor"], map);
  ctx.url = url;

  const result = await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });

  expect(result.ok).toBe(true);
  // It reads the CANONICAL zone (GET), not the simplified tile feature.
  expect(zoneSpies.fetchZone).toHaveBeenCalledWith(ctx.api?.client, "zone-1");
  // The panel is bound to the saved zone and a session is armed in its mode.
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
  const session = ctx.ui.getState().zoneEditSession;
  expect(session?.zoneId).toBe("zone-1");
  expect(session?.intent).toBe("edit");
  expect(session?.mode).toBe("polygon");
  // The session seeds from the canonical Polygon, and the camera framed it.
  expect(session?.draft).toEqual(zoneSpies.polygon);
  expect(map.fitBounds).toHaveBeenCalledTimes(1);
  // The url is left alone. The zone panel renders OVER an open itinerary through the
  // sidenav cascade, so keeping the detail keys is what lets closing it reveal that
  // itinerary again instead of dropping the user on the collections list.
  expect(url.written).toEqual([]);
});

test("studio.zone.openForView binds + frames the zone WITHOUT arming an edit session", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx(["authenticated", "editor"], map);
  ctx.url = url;

  const result = await bus.dispatch(ctx, "studio.zone.openForView", { zoneId: "zone-1" });

  expect(result.ok).toBe(true);
  // It reads the CANONICAL zone (GET), the same authoritative shape openForEdit uses.
  expect(zoneSpies.fetchZone).toHaveBeenCalledWith(ctx.api?.client, "zone-1");
  // The panel is bound to the saved zone and the zone surface opens.
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
  expect(ctx.ui.getState().openContent).toBe("zone");
  // The camera frames the zone, but NO edit session is armed: view is read-only.
  expect(map.fitBounds).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
  // The url is left alone. The zone panel renders OVER an open itinerary through the
  // sidenav cascade, so keeping the detail keys is what lets closing it reveal that
  // itinerary again instead of dropping the user on the collections list.
  expect(url.written).toEqual([]);
});

test("studio.zone.openForView is blocked by the one-edit-at-a-time gate when another edit is armed", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  // Arm an unrelated zone edit first.
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "info",
    mode: "polygon",
    zoneId: "draft-1",
  });
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("draft-1");

  // Opening a read-only view while an edit is armed would silently abandon that
  // edit, so it is refused with the structured edit-in-progress failure (the
  // human selection hook routes this through the switch modal). The armed session
  // and the binding are left untouched: nothing was read or bound.
  const result = await bus.dispatch(ctx, "studio.zone.openForView", { zoneId: "zone-1" });

  expect(result.ok === false && result.error).toContain("edit-in-progress");
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("draft-1");
  expect(ctx.ui.getState().activeZone).toBeNull();
  // The blocked open short-circuits before the GET: the canonical fetch never ran.
  expect(zoneSpies.fetchZone).not.toHaveBeenCalled();
});

test("studio.zone.openForView proceeds when no edit is armed", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  // Nothing armed → the read-only view binds + frames the zone normally.
  const result = await bus.dispatch(ctx, "studio.zone.openForView", { zoneId: "zone-1" });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
});

test("studio.zone.editCommit persists the drawn draft on create and KEEPS the edit armed, re-keyed to edit", async () => {
  const bus = studioToolBus();
  const draft = {
    geometry: zoneSpies.polygon,
    mode: "polygon" as const,
    phase: "settled" as const,
    programmatic: false,
  };
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => draft });
  const ctx = makeCtx(["authenticated", "editor"], map);

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "warning",
    mode: "polygon",
    zoneId: "draft-1",
  });

  const result = await bus.dispatch(ctx, "studio.zone.editCommit", {
    description: "Closure",
    intent: "create",
    name: "Closure",
    zoneId: "draft-1",
  });

  expect(result.ok).toBe(true);
  // The drawn geometry is wrapped into a plain Feature and persisted via create, under
  // the name the Save carried. The Feature carries no `id`: the draft's client key is
  // not the zone's identity, which the server assigns.
  expect(zoneSpies.createZone).toHaveBeenCalledTimes(1);
  const createdParams = sentBody(zoneSpies.createZone.mock.calls[0]?.[1]);
  expect(createdParams.geojson).toHaveProperty("geometry", zoneSpies.polygon);
  expect(createdParams.geojson).not.toHaveProperty("id");
  expect(createdParams.name).toBe("Closure");
  expect(createdParams.description).toBe("Closure");
  // The session level (not the input) drives the persisted level.
  expect(createdParams.level).toBe("warning");
  // The created zone binds to the panel.
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-new");
  // The session STAYS armed: it is re-keyed onto the server id and flipped to an
  // edit (reshape) session, with the baseline advanced to the persisted shape (so
  // Save disables until the next change). The engine is NOT disposed.
  const session = ctx.ui.getState().zoneEditSession;
  expect(session?.zoneId).toBe("zone-new");
  expect(session?.intent).toBe("edit");
  expect(session?.savedGeometry).toEqual(zoneSpies.polygon);
  expect(selectZoneEditDirty(ctx.ui.getState())).toBe(false);
  expect(map.endZoneEdit).not.toHaveBeenCalled();
});

test("studio.zone.editCommit of a create marks every zone listing stale, as studio.zone.create does", async () => {
  const bus = studioToolBus();
  const draft = {
    geometry: zoneSpies.polygon,
    mode: "polygon" as const,
    phase: "settled" as const,
    programmatic: false,
  };
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => draft });
  const cache = fakeStudioCache();
  const ctx = makeCtx(["authenticated", "editor"], map, cache);

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "warning",
    mode: "polygon",
    zoneId: "draft-1",
  });

  const result = await bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "create",
    name: "Closure",
    zoneId: "draft-1",
  });

  expect(result).toMatchObject({ data: { zoneId: "zone-new" }, ok: true });
  // A host listing zones beside the studio shows the hand-drawn zone at once, as it shows one
  // made through studio.zone.create, with no organization change feed to mark it stale.
  expect(cache.invalidated).toEqual([{ kind: "zones" }]);
});

test("studio.zone.editCommit of a create whose session ended while it was out still marks every zone listing stale", async () => {
  const bus = studioToolBus();
  const draft = {
    geometry: zoneSpies.polygon,
    mode: "polygon" as const,
    phase: "settled" as const,
    programmatic: false,
  };
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => draft });
  const cache = fakeStudioCache();
  const ctx = makeCtx(["authenticated", "editor"], map, cache);

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "warning",
    mode: "polygon",
    zoneId: "draft-1",
  });
  // The reader leaves the create while the write is out: the zone is made all the same.
  zoneSpies.createZone.mockImplementationOnce(async () => {
    ctx.ui.getState().cancelZoneEdit();

    return { ...zoneSpies.canonicalZone, id: "zone-new" };
  });

  const result = await bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "create",
    name: "Closure",
    zoneId: "draft-1",
  });

  expect(result).toMatchObject({ data: { zoneId: "zone-new" }, ok: true });
  expect(cache.invalidated).toEqual([{ kind: "zones" }]);
});

test("studio.zone.editCommit of a create that fails marks nothing stale", async () => {
  const bus = studioToolBus();
  zoneSpies.createZone.mockRejectedValueOnce(new Error("network down"));
  const draft = {
    geometry: zoneSpies.polygon,
    mode: "polygon" as const,
    phase: "settled" as const,
    programmatic: false,
  };
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => draft });
  const cache = fakeStudioCache();
  const ctx = makeCtx(["authenticated", "editor"], map, cache);

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "warning",
    mode: "polygon",
    zoneId: "draft-1",
  });

  const result = await bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "create",
    name: "Closure",
    zoneId: "draft-1",
  });

  expect(result.ok).toBe(false);
  expect(cache.invalidated).toEqual([]);
});

test("studio.zone.editCommit attaches the chosen collections best-effort on create", async () => {
  const bus = studioToolBus();
  const draft = {
    geometry: zoneSpies.polygon,
    mode: "polygon" as const,
    phase: "settled" as const,
    programmatic: false,
  };
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => draft });
  const ctx = makeCtx(["authenticated", "editor"], map);

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "warning",
    mode: "polygon",
    zoneId: "draft-1",
  });

  const result = await bus.dispatch(ctx, "studio.zone.editCommit", {
    collectionIds: ["col-a"],
    description: "Closure",
    intent: "create",
    name: "Closure",
    zoneId: "draft-1",
  });

  // The panel-path create attaches the chosen collections to the persisted zone
  // (zone-new), best-effort, and reports no failed ids while staying ok:true.
  expect(result).toMatchObject({ data: { failedCollectionIds: [] }, ok: true });
  expect(zoneSpies.addZoneToCollection).toHaveBeenCalledWith(ctx.api?.client, "col-a", [
    "zone-new",
  ]);
});

test("studio.zone.editCommit on an edit persists the reshaped geometry AND metadata via update", async () => {
  const bus = studioToolBus();
  const draft = {
    geometry: otherPolygon,
    mode: "polygon" as const,
    phase: "settled" as const,
    programmatic: false,
  };
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => draft });
  const ctx = makeCtx(["authenticated", "editor"], map);

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "edit",
    level: "danger",
    mode: "polygon",
    seedGeometry: zoneSpies.polygon,
    zoneId: "zone-1",
  });
  // The reshape the map reports, recorded as the editing hook records it.
  ctx.ui.getState().pushZoneDraft(otherPolygon);

  const result = await bus.dispatch(ctx, "studio.zone.editCommit", {
    description: "Reworded closure",
    endAt: new Date("2026-02-01T00:00:00Z"),
    intent: "edit",
    name: "Col closure north",
    startAt: new Date("2026-01-01T00:00:00Z"),
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(true);
  // A reshape persists through update WITH the new geojson (a new revision) plus the
  // metadata the panel's single Save collected: the name, the description and the time
  // window ride the same update, the level off the session.
  const updateParams = sentBody(zoneSpies.updateZone.mock.calls[0]?.[2]);
  expect(updateParams.geojson).toHaveProperty("geometry", otherPolygon);
  expect(updateParams.name).toBe("Col closure north");
  expect(updateParams.description).toBe("Reworded closure");
  expect(updateParams.start_at).toEqual(new Date("2026-01-01T00:00:00Z"));
  expect(updateParams.end_at).toEqual(new Date("2026-02-01T00:00:00Z"));
  expect(updateParams.level).toBe("danger");
  expect(zoneSpies.createZone).not.toHaveBeenCalled();
  // The session stays armed (no teardown) and the dirty baseline advances to the
  // persisted shape so Save disables until the next reshape; the id does not change
  // on an edit.
  const session = ctx.ui.getState().zoneEditSession;
  expect(session?.zoneId).toBe("zone-1");
  expect(session?.intent).toBe("edit");
  expect(session?.savedGeometry).toEqual(otherPolygon);
  expect(selectZoneEditDirty(ctx.ui.getState())).toBe(false);
  expect(map.endZoneEdit).not.toHaveBeenCalled();
});

test("studio.zone.editCommit on an edit forwards cleared window bounds as null (not undefined)", async () => {
  const bus = studioToolBus();
  const draft = {
    geometry: zoneSpies.polygon,
    mode: "polygon" as const,
    phase: "settled" as const,
    programmatic: false,
  };
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => draft });
  const ctx = makeCtx(["authenticated", "editor"], map);

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "edit",
    level: "warning",
    mode: "polygon",
    seedGeometry: zoneSpies.polygon,
    zoneId: "zone-1",
  });

  // The user clears both bounds (a tri-state clear). The commit must forward explicit
  // nulls: JSON.stringify serializes null on the wire, so the server clears them; a
  // `?? undefined` would omit the fields and the server would carry the old values.
  const result = await bus.dispatch(ctx, "studio.zone.editCommit", {
    description: "Closure",
    endAt: null,
    intent: "edit",
    startAt: null,
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(true);
  const updateParams = sentBody(zoneSpies.updateZone.mock.calls[0]?.[2]);
  // toBeNull fails for undefined, so this pins the explicit-null clear (not an omission).
  expect(updateParams.end_at).toBeNull();
  expect(updateParams.start_at).toBeNull();
});

test("studio.zone.update forwards a cleared window bound as null (not undefined)", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  // Clearing the end bound sends an explicit null so the server clears it, rather than
  // a `?? undefined` that would omit the field and carry the old value forward. This is
  // the metadata-direct path the panel's unarmed Save uses.
  const result = await bus.dispatch(ctx, "studio.zone.update", {
    endAt: null,
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(true);
  const updateParams = sentBody(zoneSpies.updateZone.mock.calls[0]?.[2]);
  expect(updateParams.end_at).toBeNull();
});

test("studio.zone.editCommit fails (and keeps the session) when the draft has no geometry", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => null });
  const ctx = makeCtx(["authenticated", "editor"], map);

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "info",
    mode: "polygon",
    zoneId: "draft-1",
  });

  const result = await bus.dispatch(ctx, "studio.zone.editCommit", {
    description: "x",
    intent: "create",
    name: "Col closure",
    zoneId: "draft-1",
  });

  expect(result.ok).toBe(false);
  expect(zoneSpies.createZone).not.toHaveBeenCalled();
  // The session stays open so the user can keep drawing.
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("draft-1");
});

test("studio.zone.editCancel discards the draft and tears the engine down", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "info",
    mode: "polygon",
    zoneId: "draft-1",
  });
  const result = await bus.dispatch(ctx, "studio.zone.editCancel", {});

  expect(result.ok).toBe(true);
  expect(map.endZoneEdit).toHaveBeenCalledTimes(1);
  // The teardown refreshes the zone tiles AFTER disposing the engine, so a zone
  // saved during the ended edit shows its current geometry once the suppression
  // filter clears. editCommit, which stays armed, refreshes none.
  expect(map.refreshZoneTiles).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
});

test("studio.zone.editCancel refreshes the zone tiles AFTER ending the edit (so the fresh geometry is in the tile when the filter clears)", async () => {
  const bus = studioToolBus();
  // Record the call order so the bust lands after the engine teardown: the
  // setTiles-mid-edit constraint, where a refetch only repaints reliably once the draw
  // engine is gone and the map is idle.
  const calls: string[] = [];
  const map = createMapClientSpy(vi.fn, {
    endZoneEdit: () => {
      calls.push("endZoneEdit");
    },
    refreshZoneTiles: () => {
      calls.push("refreshZoneTiles");
    },
  });
  const ctx = makeCtx(["authenticated", "editor"], map);

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "edit",
    level: "warning",
    mode: "polygon",
    seedGeometry: zoneSpies.polygon,
    zoneId: "zone-1",
  });
  await bus.dispatch(ctx, "studio.zone.editCancel", {});

  expect(calls).toEqual(["endZoneEdit", "refreshZoneTiles"]);
});

test("studio.zone.editUndo replays the restored draft to the map programmatically", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);

  // Open an edit seeded with a baseline, then push a new draft so there is
  // history to step back through.
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "edit",
    level: "info",
    mode: "polygon",
    seedGeometry: zoneSpies.polygon,
    zoneId: "zone-1",
  });
  const nextPolygon: Polygon = {
    coordinates: [
      [
        [6, 45],
        [6.2, 45],
        [6.2, 45.2],
        [6, 45],
      ],
    ],
    type: "Polygon",
  };
  ctx.ui.getState().pushZoneDraft(nextPolygon);

  const result = await bus.dispatch(ctx, "studio.zone.editUndo", {});

  expect(result.ok).toBe(true);
  // The store restored the seed; the tool replayed it to the map (programmatic).
  expect(ctx.ui.getState().zoneEditSession?.draft).toEqual(zoneSpies.polygon);
  expect(map.applyZoneDraft).toHaveBeenCalledWith(zoneSpies.polygon);
});

test("studio.collection.addZone reads a held collection record again, as the membership moves its version", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.seed({ id: "col-1", kind: "collection" }, { etag: '"d7"', id: "col-1", name: "Alps" });
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn), cache);

  const added = await bus.dispatch(ctx, "studio.collection.addZone", {
    collectionId: "col-1",
    zoneId: "zone-1",
  });

  expect(added.ok).toBe(true);
  expect(readCollection).toHaveBeenCalledWith(ctx.api?.client, "col-1");
  expect(cache.get({ id: "col-1", kind: "collection" })?.etag).toBe('"d8"');
});

test("studio.collection.addZone and removeZone persist and evict the collection listings and the collection's own entries", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn), cache);

  const added = await bus.dispatch(ctx, "studio.collection.addZone", {
    collectionId: "col-1",
    zoneId: "zone-1",
  });
  expect(added.ok).toBe(true);
  expect(zoneSpies.addZoneToCollection).toHaveBeenCalledWith(ctx.api?.client, "col-1", ["zone-1"]);

  const removed = await bus.dispatch(ctx, "studio.collection.removeZone", {
    collectionId: "col-1",
    zoneId: "zone-1",
  });
  expect(removed.ok).toBe(true);
  // A removal names one zone: the path is the zone's own, with no body.
  expect(zoneSpies.removeZoneFromCollection).toHaveBeenCalledWith(
    ctx.api?.client,
    "col-1",
    "zone-1",
  );

  // The same evictions per membership change: every collection listing (each serves the
  // collection's counts, and the picker of where the zone is filed is one of them), the
  // collection's record and zones, and its render-layer set, which a zone entering or leaving
  // the folder redraws. No itinerary listing moves.
  expect(cache.invalidated).toEqual([
    { kind: "collections" },
    { id: "col-1", kind: "collection" },
    { id: "col-1", kind: "collectionZones" },
    { id: "col-1", kind: "collectionSpecification" },
    { kind: "collections" },
    { id: "col-1", kind: "collection" },
    { id: "col-1", kind: "collectionZones" },
    { id: "col-1", kind: "collectionSpecification" },
  ]);
  expect(cache.invalidated).not.toContainEqual({ kind: "itineraries" });
});

test("studio.collection.addZone and removeZone answer the membership they wrote when the cache's eviction fails", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  // The membership has landed by the time the cache is told, and a cache that fails to evict
  // says nothing about it.
  cache.invalidate = async () => {
    throw new Error("the membership could not be read again");
  };
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn), cache);

  const added = await bus.dispatch(ctx, "studio.collection.addZone", {
    collectionId: "col-1",
    zoneId: "zone-1",
  });
  const removed = await bus.dispatch(ctx, "studio.collection.removeZone", {
    collectionId: "col-1",
    zoneId: "zone-1",
  });

  // Reported as a failure, the picker would offer the same change again over a membership the
  // server already holds.
  expect(added).toMatchObject({ ok: true });
  expect(removed).toMatchObject({ ok: true });
  expect(zoneSpies.addZoneToCollection).toHaveBeenCalledTimes(1);
  expect(zoneSpies.removeZoneFromCollection).toHaveBeenCalledTimes(1);
});

test("studio.zone.create refreshes the zone tiles after the persist so the new zone paints", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);

  await bus.dispatch(ctx, "studio.zone.create", {
    description: "Avalanche danger",
    geojson: polygonFeature,
    level: "danger",
    mode: "polygon",
    name: "Avalanche danger",
  });

  // The create busts the zone tile source (the itinerary create/import parallel)
  // so the new zone shows at the current camera without a pan/zoom.
  expect(map.refreshZoneTiles).toHaveBeenCalledTimes(1);
});

test("studio.zone.delete refreshes the zone tiles after the persist so the deleted zone clears", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  ctx.confirm = vi.fn(async () => true);

  await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });

  expect(map.refreshZoneTiles).toHaveBeenCalledTimes(1);
});

test("studio.zone.delete removes the deleted zone's own entry from a cache that evicts, once the server has confirmed", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  cache.seed({ id: "zone-1", kind: "zone" }, zoneSpies.canonicalZone);
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn), cache);
  ctx.confirm = vi.fn(async () => true);

  zoneSpies.deleteZone.mockRejectedValueOnce(new Error("refused"));
  await expect(
    bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" }),
  ).resolves.toMatchObject({ ok: false });
  // A refused delete removed nothing: the zone still exists.
  expect(cache.evicted).toEqual([]);
  expect(cache.get({ id: "zone-1", kind: "zone" })).toBe(zoneSpies.canonicalZone);

  const deleted = await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });

  // A stale entry would go on answering a zone the server has deleted, so it is removed.
  expect(deleted.ok).toBe(true);
  expect(cache.evicted).toEqual([{ id: "zone-1", kind: "zone" }]);
  expect(cache.get({ id: "zone-1", kind: "zone" })).toBeUndefined();
});

test("studio.zone.delete under a cache that states no eviction deletes the zone and evicts nothing", async () => {
  const bus = studioToolBus();
  const recorder = fakeStudioCache();
  recorder.seed({ id: "zone-1", kind: "zone" }, zoneSpies.canonicalZone);
  // A cache written before the seam stated `evict`: the member is left out.
  const cache: StudioCache = {
    get: recorder.get,
    invalidate: recorder.invalidate,
    set: recorder.set,
  };
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn), cache);
  ctx.confirm = vi.fn(async () => true);

  const deleted = await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });

  expect(deleted.ok).toBe(true);
  expect(zoneSpies.deleteZone).toHaveBeenCalledWith(ctx.api?.client, "zone-1");
  expect(recorder.evicted).toEqual([]);
});

test("studio.zone.delete closes the zone surface when the deleted zone is the one open, and lands on the list with no itinerary behind", async () => {
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx();
  ctx.url = url;
  ctx.confirm = vi.fn(async () => true);
  // The open panel is bound to the canonical zone (id "zone-1").
  ctx.ui.getState().setActiveZone(zoneSpies.canonicalZone);
  ctx.ui.getState().setOpenContent("zone");

  const result = await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });

  expect(result.ok).toBe(true);
  // The zone's own slots are cleared. With no itinerary behind the surface, the sidenav shows
  // the list, and nothing is written to the URL to get there.
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().activeItinerary).toBeNull();
  expect(url.written).toEqual([]);
});

test("studio.zone.delete of the open zone lands on the itinerary its surface was opened over", async () => {
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  ctx.url = url;
  ctx.confirm = vi.fn(async () => true);
  // The reader opened the zone over the itinerary they were editing.
  const itinerary = makeItinerary();
  ctx.ui.getState().setActiveItinerary(itinerary);
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("zone-1");

  const result = await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });

  expect(result.ok).toBe(true);
  // The surface closes and its reshape ends, as the surface's own back closes it.
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
  expect(map.endZoneEdit).toHaveBeenCalledTimes(1);
  // The itinerary behind it stays: its slot is kept and the URL's detail key is not cleared, so
  // the sidenav shows the itinerary the reader came from.
  expect(ctx.ui.getState().activeItinerary?.id).toBe(itinerary.id);
  expect(url.written).toEqual([]);
});

test("studio.zone.delete leaves the open panel untouched when a different zone is deleted", async () => {
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx();
  ctx.url = url;
  ctx.confirm = vi.fn(async () => true);
  ctx.ui.getState().setActiveZone(zoneSpies.canonicalZone); // zone-1
  ctx.ui.getState().setOpenContent("zone");

  const result = await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-2" });

  expect(result.ok).toBe(true);
  // The open zone is not the deleted one, so the panel stays put.
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
  expect(ctx.ui.getState().openContent).toBe("zone");
  expect(url.written).toEqual([]);
});

/** A request a case settles by hand, so it decides what happens while the request is out. */
const heldRequest = (): { readonly promise: Promise<void>; readonly release: () => void } => {
  let release: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });

  return { promise, release };
};

test("studio.zone.delete leaves open what the reader opens while its request is out", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.url = fakeStudioUrlSeam();
  ctx.confirm = vi.fn(async () => true);
  ctx.ui.getState().setActiveZone(zoneSpies.canonicalZone);
  ctx.ui.getState().setOpenContent("zone");
  const held = heldRequest();
  zoneSpies.deleteZone.mockImplementationOnce(() => held.promise);

  const deleting = bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });
  await vi.waitFor(() => expect(zoneSpies.deleteZone).toHaveBeenCalledTimes(1));

  // The reader opens another zone, and a preview over it, while the request is out.
  zoneSpies.fetchZone.mockResolvedValueOnce({ ...zoneSpies.canonicalZone, id: "zone-2" });
  await bus.dispatch(ctx, "studio.zone.openForView", { zoneId: "zone-2" });
  seedBandPreview(ctx);

  held.release();
  const result = await deleting;

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-2");
  expect(ctx.ui.getState().openContent).toBe("zone");
  expect(ctx.ui.getState().zonePreview).not.toBeNull();
});

test("studio.zone.delete leaves the create surface a reader opens while its request is out", async () => {
  // The slot that binds the deleted zone is not what the reader looks at by then: a second read
  // of it after the request would close a surface that has nothing to do with the zone.
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.url = fakeStudioUrlSeam();
  ctx.confirm = vi.fn(async () => true);
  ctx.ui.getState().setActiveZone(zoneSpies.canonicalZone);
  ctx.ui.getState().setOpenContent("zone");
  const held = heldRequest();
  zoneSpies.deleteZone.mockImplementationOnce(() => held.promise);

  const deleting = bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });
  await vi.waitFor(() => expect(zoneSpies.deleteZone).toHaveBeenCalledTimes(1));
  ctx.ui.getState().setOpenContent("create");

  held.release();
  await deleting;

  expect(ctx.ui.getState().openContent).toBe("create");
});

test("studio.zone.delete leaves the open zone before its request, and its preview with it", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  ctx.url = fakeStudioUrlSeam();
  ctx.confirm = vi.fn(async () => true);
  ctx.ui.getState().setActiveZone(zoneSpies.canonicalZone);
  ctx.ui.getState().setOpenContent("zone");
  seedBandPreview(ctx);
  const held = heldRequest();
  zoneSpies.deleteZone.mockImplementationOnce(() => held.promise);

  const deleting = bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });
  await vi.waitFor(() => expect(zoneSpies.deleteZone).toHaveBeenCalledTimes(1));

  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().zonePreview).toBeNull();
  // The tiles are asked for again only once the zone is gone from them.
  expect(map.refreshZoneTiles).not.toHaveBeenCalled();

  held.release();
  await deleting;

  expect(map.refreshZoneTiles).toHaveBeenCalledTimes(1);
});

/**
 * seedBandPreview paints a reachability preview, the way an open reachability zone leaves one
 * on the map: contour rings and one origin marker, through the single itinerary-preview sink.
 */
const seedBandPreview = (ctx: StudioToolContext): void => {
  ctx.ui.getState().setZonePreview({
    activity: "hiking-and-trail",
    bands: [{ geometry: zoneSpies.polygon, value: 600 }],
    level: "info",
    origin: [6, 45],
    queryKey: "zone-1",
  });
};

test("studio.zone.delete clears the band preview when the deleted zone is the one open", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  ctx.url = fakeStudioUrlSeam();
  ctx.confirm = vi.fn(async () => true);
  ctx.ui.getState().setActiveZone(zoneSpies.canonicalZone); // zone-1
  ctx.ui.getState().setOpenContent("zone");
  seedBandPreview(ctx);

  const result = await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().zonePreview).toBeNull();
});

test("studio.zone.delete clears the band preview for a zone that was NOT open", async () => {
  // The zone tiles publish a FILL layer and a POINT layer and no line layer at all, so
  // refreshZoneTiles takes the fill away and cannot touch the contour rings or the origin
  // marker: those are the client-side preview. Deleting a reachability zone straight from the
  // list clears the preview itself, or its outline and its pin stay on the map with the fill
  // gone from under them.
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  ctx.url = fakeStudioUrlSeam();
  ctx.confirm = vi.fn(async () => true);
  ctx.ui.getState().setActiveZone(zoneSpies.canonicalZone); // zone-1 stays open
  ctx.ui.getState().setOpenContent("zone");
  seedBandPreview(ctx);

  const result = await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-2" });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().zonePreview).toBeNull();
  // The panel is untouched: only the preview left. This delete never reaches
  // returnToStudioList, so the clear cannot live there.
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
  expect(ctx.ui.getState().openContent).toBe("zone");
});

test("returnToStudioList clears the band preview, so both leave-the-zone paths agree", async () => {
  // Leaving a reachability zone through the LIST (a sidenav back, or deleting the open zone)
  // clears its preview, as returnFromZoneSurface does, so the list paints no band.
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.url = fakeStudioUrlSeam();
  ctx.confirm = vi.fn(async () => true);
  ctx.ui.getState().setActiveZone(zoneSpies.canonicalZone);
  ctx.ui.getState().setOpenContent("zone");
  seedBandPreview(ctx);

  await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });

  expect(ctx.ui.getState().zonePreview).toBeNull();
  expect(ctx.ui.getState().activeZone).toBeNull();
});

test("studio.zone.editCommit neither tears down nor refreshes tiles on a successful save: the zone stays armed", async () => {
  const bus = studioToolBus();
  const draft = {
    geometry: zoneSpies.polygon,
    mode: "polygon" as const,
    phase: "settled" as const,
    programmatic: false,
  };
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => draft });
  const ctx = makeCtx(["authenticated", "editor"], map);

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "warning",
    mode: "polygon",
    zoneId: "draft-1",
  });
  const result = await bus.dispatch(ctx, "studio.zone.editCommit", {
    description: "Closure",
    intent: "create",
    name: "Closure",
    zoneId: "draft-1",
  });

  expect(result.ok).toBe(true);
  // The save keeps the zone displayed and the edit armed, so the engine is NOT
  // disposed and the tiles are NOT refetched: the live draft already shows the
  // saved shape and the tile copy stays suppressed under it. A teardown + bust
  // would only flicker the zone away and back.
  expect(map.endZoneEdit).not.toHaveBeenCalled();
  expect(map.refreshZoneTiles).not.toHaveBeenCalled();
  expect(ctx.ui.getState().zoneEditSession).not.toBeNull();
});

test("studio.zone.editCommit does NOT refresh tiles when the persist fails (edit stays open)", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => null });
  const ctx = makeCtx(["authenticated", "editor"], map);

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "info",
    mode: "polygon",
    zoneId: "draft-1",
  });
  const result = await bus.dispatch(ctx, "studio.zone.editCommit", {
    description: "x",
    intent: "create",
    name: "Col closure",
    zoneId: "draft-1",
  });

  expect(result.ok).toBe(false);
  // No teardown, no tile bust: the edit stays open for the user to retry.
  expect(map.refreshZoneTiles).not.toHaveBeenCalled();
  expect(map.endZoneEdit).not.toHaveBeenCalled();
});

test("studio.zone.editCommit leaves the create session open (un-re-keyed) when the persist throws", async () => {
  const bus = studioToolBus();
  zoneSpies.createZone.mockRejectedValueOnce(new Error("network down"));
  const draft = {
    geometry: zoneSpies.polygon,
    mode: "polygon" as const,
    phase: "settled" as const,
    programmatic: false,
  };
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => draft });
  const ctx = makeCtx(["authenticated", "editor"], map);

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "warning",
    mode: "polygon",
    zoneId: "draft-1",
  });

  // The persist throws, but the bus boundary converts a handler throw into a
  // structured failure rather than rejecting: the dispatch resolves
  // { ok: false } carrying the unclassified `internal` code and the thrown
  // message, so the panel branches on the result instead of catching. Every
  // post-persist store write sits AFTER the await, so none of them runs.
  const result = await bus.dispatch(ctx, "studio.zone.editCommit", {
    description: "Closure",
    intent: "create",
    name: "Closure",
    zoneId: "draft-1",
  });

  expect(result.ok).toBe(false);
  expect(result.ok ? null : result.code).toBe("internal");
  expect(result.ok ? "" : result.error).toContain("network down");

  // A failed persist leaves the create edit exactly as it was: still a create, still
  // keyed on the client id, no baseline advance, no teardown, so the user can retry.
  const session = ctx.ui.getState().zoneEditSession;
  expect(session?.zoneId).toBe("draft-1");
  expect(session?.intent).toBe("create");
  expect(session?.savedGeometry).toBeNull();
  expect(map.endZoneEdit).not.toHaveBeenCalled();
});

test("studio.zone.setLevel updates the active session level so the draft recolors", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "info",
    mode: "polygon",
    zoneId: "draft-1",
  });

  const result = await bus.dispatch(ctx, "studio.zone.setLevel", { level: "danger" });

  expect(result.ok).toBe(true);
  // The session level the engine paints from is updated; the editing hook reacts
  // and recolors the live draft through setZoneDraftStyle.
  expect(ctx.ui.getState().zoneEditSession?.level).toBe("danger");
});

test("studio.zone.setLevel is denied to a viewer without the editor capability", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated"]);

  const result = await bus.dispatch(ctx, "studio.zone.setLevel", { level: "danger" });

  expect(result.ok).toBe(false);
});

test("the agent catalog (authenticated + editor manifest) exposes the zone tools and the area sampler", () => {
  const bus = studioToolBus();

  // The agent's client-tool catalog is exactly bus.manifest(ctx.capabilities): the
  // in-app studio grants authenticated + editor, so this is the surface the agent
  // reasons over. Assert the zone write/edit tools and the area DEM sampler are in it
  // under the expected capability.
  const manifest = bus.manifest(new Set<StudioCapability>(["authenticated", "editor"]));
  const byName = new Map(manifest.map((entry) => [entry.name, entry]));

  // The zone create/edit/delete + lifecycle tools the agent drives (editor-gated).
  for (const name of [
    "studio.zone.create",
    "studio.zone.update",
    "studio.zone.delete",
    "studio.zone.editPropose",
  ]) {
    expect(byName.get(name)?.capability).toBe("editor");
  }

  // editCommit and editCancel are human-only session verbs: registered but
  // agentHidden, so the agent catalog never carries them.
  expect(byName.has("studio.zone.editCommit")).toBe(false);
  expect(byName.has("studio.zone.editCancel")).toBe(false);

  // The area DEM sampler is a read gated authenticated, but agent-hidden: browser
  // sampling is viewport-limited, so a zone built from a threshold is computed
  // from the Data API's terrainGrid instead.
  expect(byName.has("studio.terrain.sampleArea")).toBe(false);
  const sampler = bus.registered().find((tool) => tool.name === "studio.terrain.sampleArea");
  expect(sampler?.capability).toBe("authenticated");
  expect(sampler?.agentHidden).toBe(true);
});

test("the editPropose JSON Schema the LLM receives describes the discriminated geometry", () => {
  const bus = studioToolBus();

  const manifest = bus.manifest(new Set<StudioCapability>(["authenticated", "editor"]));
  const propose = manifest.find((entry) => entry.name === "studio.zone.editPropose");

  // The model-facing input is a JSON-Schema object with its top-level fields; a
  // non-object schema would break the model's ability to fill the tool. The optional
  // `name` is what the proposed zone is called, the optional `source` carries a computed
  // proposal's reachability provenance, and the optional `organizationId` the run's
  // owning org so the create surface locks it.
  expect(propose?.inputSchema.type).toBe("object");
  const properties = propose?.inputSchema.properties;
  expect(properties).toBeDefined();
  expect(Object.keys(properties ?? {}).sort()).toEqual([
    "geometry",
    "level",
    "name",
    "organizationId",
    "source",
    "zoneId",
  ]);
});

test("the agent area sampler is hidden from an embed surface", () => {
  const bus = studioToolBus();

  // The embed grants only `embedding`; the zone + area-sampler tools are authenticated/
  // editor, so an embed agent never sees them.
  const embed = bus.manifest(new Set<StudioCapability>(["embedding"])).map((entry) => entry.name);
  expect(embed).not.toContain("studio.terrain.sampleArea");
  expect(embed).not.toContain("studio.zone.editPropose");
});

// A reachability source the create/update/proposal flows carry: a hiking-and-trail
// isochrone from a single origin, one 30-minute band.
const sourceFixture: ZoneSource = {
  activity: "hiking-and-trail",
  kind: "isochrones",
  location: [6, 45],
  range: 1800,
  range_type: "time",
};

// A polygon distinct from the canonical zone's saved shape, so a re-seed test can
// prove the armed draft advanced to the server's RECOMPUTED geometry rather than
// keeping the geometry it was armed with.
const recomputedPolygon: WirePolygon = {
  coordinates: [
    [
      [7, 46],
      [7.1, 46],
      [7.1, 46.1],
      [7, 46],
    ],
  ],
  type: "Polygon",
};

/**
 * armedZoneCtx wires a ctx with a map spy and arms a zone edit session on `zoneId`
 * seeded with the canonical polygon: the "a zone always opens into edit mode"
 * state the re-seed tests exercise. The session carries the source so the tests can
 * also prove the re-seed preserves provenance.
 */
const armedZoneCtx = (zoneId: string) => {
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  ctx.ui
    .getState()
    .setActiveZone({ ...zoneSpies.canonicalZone, id: zoneId, source: sourceFixture });
  ctx.ui.getState().beginZoneEdit({
    intent: "edit",
    level: "warning",
    mode: "polygon",
    seedGeometry: zoneSpies.polygon,
    source: sourceFixture,
    zoneId,
  });

  return { ctx, map };
};

test("studio.zone.create with a source sends the source and NO geojson (the backend computes the polygon)", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.create", {
    description: "Reachability",
    level: "info",
    mode: "polygon",
    name: "Reachability",
    source: sourceFixture,
  });

  expect(result.ok).toBe(true);
  const params = sentBody(zoneSpies.createZone.mock.calls[0]?.[1]);
  expect(params.source).toEqual(sourceFixture);
  expect(params.geojson).toBeUndefined();
});

test("studio.zone.create rejects providing BOTH a geojson and a source (XOR at the boundary)", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.create", {
    description: "x",
    geojson: polygonFeature,
    level: "info",
    mode: "polygon",
    name: "Col closure",
    source: sourceFixture,
  });

  expect(result.ok).toBe(false);
  expect(zoneSpies.createZone).not.toHaveBeenCalled();
});

test("studio.zone.create rejects providing NEITHER a geojson nor a source", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.create", {
    description: "x",
    level: "info",
    mode: "polygon",
    name: "Col closure",
  });

  expect(result.ok).toBe(false);
  expect(zoneSpies.createZone).not.toHaveBeenCalled();
});

test("studio.zone.create rejects a source whose bands break the schema bounds", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  // A band set above the wizard ceiling and a range outside its own band set
  // both fail at the Zod boundary, before any write.
  const oversized = await bus.dispatch(ctx, "studio.zone.create", {
    description: "x",
    level: "info",
    mode: "polygon",
    name: "Col closure",
    source: { ...sourceFixture, range: 60, ranges: [60, 120, 180, 240, 300, 360, 420] },
  });
  const strayRange = await bus.dispatch(ctx, "studio.zone.create", {
    description: "x",
    level: "info",
    mode: "polygon",
    name: "Col closure",
    source: { ...sourceFixture, range: 999, ranges: [60, 120] },
  });

  expect(oversized).toMatchObject({ code: "invalid-input", ok: false });
  expect(strayRange).toMatchObject({ code: "invalid-input", ok: false });
  expect(zoneSpies.createZone).not.toHaveBeenCalled();
});

test("studio.zone.update rejects sending BOTH a geojson reshape and a source", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.update", {
    geojson: polygonFeature,
    source: sourceFixture,
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(false);
  expect(zoneSpies.updateZone).not.toHaveBeenCalled();
});

test("studio.zone.update forwards a source so the backend recomputes the geometry", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.update", {
    source: sourceFixture,
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(true);
  const params = sentBody(zoneSpies.updateZone.mock.calls[0]?.[2]);
  expect(params.source).toEqual(sourceFixture);
  expect(params.geojson).toBeUndefined();
});

test("studio.zone.editPropose carries a computed proposal's source onto the edit session", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "info",
    source: sourceFixture,
    zoneId: "draft-iso",
  });

  expect(ctx.ui.getState().zoneEditSession?.source).toEqual(sourceFixture);
});

test("studio.zone.editCommit persists a still-computed session with its source and NO geojson", async () => {
  const bus = studioToolBus();
  const draft = {
    geometry: zoneSpies.polygon,
    mode: "polygon" as const,
    phase: "settled" as const,
    programmatic: false,
  };
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => draft });
  const ctx = makeCtx(["authenticated", "editor"], map);

  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "info",
    source: sourceFixture,
    zoneId: "draft-iso",
  });

  const result = await bus.dispatch(ctx, "studio.zone.editCommit", {
    description: "Reachability",
    intent: "create",
    name: "Reachability",
    zoneId: "draft-iso",
  });

  expect(result.ok).toBe(true);
  const params = sentBody(zoneSpies.createZone.mock.calls[0]?.[1]);
  // The proposal was confirmed unreshaped, so its source persists and NO geojson does.
  expect(params.source).toEqual(sourceFixture);
  expect(params.geojson).toBeUndefined();
});

test("studio.zone.editCommit persists the drawn geojson (no source) once a human reshape detaches the proposal", async () => {
  const bus = studioToolBus();
  const draft = {
    geometry: zoneSpies.polygon,
    mode: "polygon" as const,
    phase: "settled" as const,
    programmatic: false,
  };
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => draft });
  const ctx = makeCtx(["authenticated", "editor"], map);

  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "info",
    source: sourceFixture,
    zoneId: "draft-iso",
  });
  // A human reshape (the interactive draft change the editing hook funnels through
  // pushZoneDraft) detaches the source one-way, so the save persists the drawn shape.
  ctx.ui.getState().pushZoneDraft(zoneSpies.polygon);
  expect(ctx.ui.getState().zoneEditSession?.source).toBeNull();

  const result = await bus.dispatch(ctx, "studio.zone.editCommit", {
    description: "Reachability",
    intent: "create",
    name: "Reachability",
    zoneId: "draft-iso",
  });

  expect(result.ok).toBe(true);
  const params = sentBody(zoneSpies.createZone.mock.calls[0]?.[1]);
  expect(params.source).toBeUndefined();
  expect(params.geojson).toHaveProperty("geometry", zoneSpies.polygon);
});

test("studio.zone.recompute re-sends a computed zone's stored source and busts the zone tiles", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  // The target is not the open zone, so recompute fetches it: return a computed one.
  zoneSpies.fetchZone.mockResolvedValueOnce({
    ...zoneSpies.canonicalZone,
    id: "zone-1",
    source: sourceFixture,
  });

  const result = await bus.dispatch(ctx, "studio.zone.recompute", { zoneId: "zone-1" });

  expect(result.ok).toBe(true);
  const params = sentBody(zoneSpies.updateZone.mock.calls[0]?.[2]);
  expect(params.source).toEqual(sourceFixture);
  expect(params.geojson).toBeUndefined();
  // A geometry recompute repaints the zone tiles at the current camera.
  expect(map.refreshZoneTiles).toHaveBeenCalledTimes(1);
});

test("studio.zone.recompute re-seeds the armed draft so the recomputed shape shows live", async () => {
  const bus = studioToolBus();
  const { ctx, map } = armedZoneCtx("zone-1");

  // The server's recompute returns a DIFFERENT polygon than the one the session was
  // armed with.
  zoneSpies.updateZone.mockResolvedValueOnce({
    ...zoneSpies.canonicalZone,
    geojson: { geometry: recomputedPolygon, properties: {}, type: "Feature" },
    id: "zone-1",
    source: sourceFixture,
  });

  const result = await bus.dispatch(ctx, "studio.zone.recompute", {});

  expect(result.ok).toBe(true);
  // The live TerraDraw engine, the store draft, and the saved baseline all advance
  // to the recomputed geometry, so the user sees the new shape without a reopen,
  // and Save stays disabled (draft === saved). The source survives (the re-seed
  // uses the non-clearing draft seam, not pushZoneDraft).
  expect(map.applyZoneDraft).toHaveBeenCalledWith(recomputedPolygon);
  const session = ctx.ui.getState().zoneEditSession;
  expect(session?.draft).toEqual(recomputedPolygon);
  expect(session?.savedGeometry).toEqual(recomputedPolygon);
  expect(session?.source).toEqual(sourceFixture);
});

test("studio.zone.recompute does not re-seed a draft armed on a different zone", async () => {
  const bus = studioToolBus();
  // Armed on zone-A, but recompute targets zone-1 (a fetch, since it is not open).
  const { ctx, map } = armedZoneCtx("zone-A");
  zoneSpies.fetchZone.mockResolvedValueOnce({
    ...zoneSpies.canonicalZone,
    id: "zone-1",
    source: sourceFixture,
  });

  const result = await bus.dispatch(ctx, "studio.zone.recompute", { zoneId: "zone-1" });

  expect(result.ok).toBe(true);
  // No armed session for zone-1, so nothing is re-seeded and the zone-A draft stands.
  expect(map.applyZoneDraft).not.toHaveBeenCalled();
  expect(ctx.ui.getState().zoneEditSession?.draft).toEqual(zoneSpies.polygon);
});

test("studio.zone.update with a source busts the tile and re-seeds the armed draft", async () => {
  const bus = studioToolBus();
  const { ctx, map } = armedZoneCtx("zone-1");
  zoneSpies.updateZone.mockResolvedValueOnce({
    ...zoneSpies.canonicalZone,
    geojson: { geometry: recomputedPolygon, properties: {}, type: "Feature" },
    id: "zone-1",
    source: sourceFixture,
  });

  const result = await bus.dispatch(ctx, "studio.zone.update", {
    source: sourceFixture,
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(true);
  // A source recompute through update is a geometry change, so it mirrors the
  // dedicated recompute tool: bust the tile and re-seed the live draft.
  expect(map.refreshZoneTiles).toHaveBeenCalledTimes(1);
  expect(map.applyZoneDraft).toHaveBeenCalledWith(recomputedPolygon);
  expect(ctx.ui.getState().zoneEditSession?.draft).toEqual(recomputedPolygon);
});

test("studio.zone.update with only a description change neither busts the tile, re-seeds the draft, nor recolors it", async () => {
  const bus = studioToolBus();
  const { ctx, map } = armedZoneCtx("zone-1");

  const result = await bus.dispatch(ctx, "studio.zone.update", {
    description: "Updated closure notes",
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(true);
  // A description/date-only update changes neither the geometry nor the tile color,
  // so it leaves the tile, the armed draft, and the session level exactly as they
  // were: no churn.
  expect(map.refreshZoneTiles).not.toHaveBeenCalled();
  expect(map.applyZoneDraft).not.toHaveBeenCalled();
  expect(ctx.ui.getState().zoneEditSession?.draft).toEqual(zoneSpies.polygon);
  expect(ctx.ui.getState().zoneEditSession?.level).toBe("warning");
});

test("studio.zone.update carrying an explicit source:null (a carry-forward) neither busts the tile nor re-seeds the armed draft", async () => {
  const bus = studioToolBus();
  const { ctx, map } = armedZoneCtx("zone-1");

  // An explicit `source: null` means "carry the source forward / no change" (the wire
  // treats null as absent), so it is NOT a geometry change: a metadata update that
  // carries it behaves exactly like a description-only edit. The tile is not busted
  // and the armed draft is not re-seeded. Only a present source (a recompute) or a
  // geojson reshape counts. No level rode this update, so the recolor path stays
  // untouched and the session level holds.
  const result = await bus.dispatch(ctx, "studio.zone.update", {
    description: "Updated closure notes",
    source: null,
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(true);
  expect(map.refreshZoneTiles).not.toHaveBeenCalled();
  expect(map.applyZoneDraft).not.toHaveBeenCalled();
  expect(ctx.ui.getState().zoneEditSession?.draft).toEqual(zoneSpies.polygon);
  expect(ctx.ui.getState().zoneEditSession?.level).toBe("warning");
});

test("studio.zone.update with a level change busts the tile and recolors the armed draft via the session level (no geometry reseed)", async () => {
  const bus = studioToolBus();
  // The armed session opened at "warning" (armedZoneCtx); the co-pilot sends a
  // metadata-only severity change directly through update, which changes the
  // persisted tile COLOR.
  const { ctx, map } = armedZoneCtx("zone-1");

  const result = await bus.dispatch(ctx, "studio.zone.update", {
    level: "danger",
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(true);
  // The persisted tile's color is keyed on the level, so the tile source is busted
  // for the unarmed / after-teardown case (a zone opens armed, so its tile stays
  // hidden behind the edit exclusion until then).
  expect(map.refreshZoneTiles).toHaveBeenCalledTimes(1);
  // The live draft recolors through the session level (the same seam
  // studio.zone.setLevel drives), so the new severity shows immediately while
  // armed. It is NOT a geometry reseed: the drawn shape is untouched.
  expect(ctx.ui.getState().zoneEditSession?.level).toBe("danger");
  expect(map.applyZoneDraft).not.toHaveBeenCalled();
  expect(ctx.ui.getState().zoneEditSession?.draft).toEqual(zoneSpies.polygon);
});

test("studio.zone.update with a level change on a zone that is NOT the armed one busts the tile but leaves the armed draft's level alone", async () => {
  const bus = studioToolBus();
  // Armed on zone-A, but the level update targets zone-1: the recolor must not
  // reach the zone-A draft (its session level stays put), though the tile still busts.
  const { ctx, map } = armedZoneCtx("zone-A");

  const result = await bus.dispatch(ctx, "studio.zone.update", {
    level: "danger",
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(true);
  expect(map.refreshZoneTiles).toHaveBeenCalledTimes(1);
  // The armed session is a DIFFERENT zone, so its level is untouched by the update.
  expect(ctx.ui.getState().zoneEditSession?.level).toBe("warning");
});

test("studio.zone.recompute refuses a hand-drawn zone with invalid-input and no write", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  // The default canonical zone the fetch returns has source null (hand-drawn).
  const result = await bus.dispatch(ctx, "studio.zone.recompute", { zoneId: "zone-1" });

  expect(result.ok).toBe(false);
  expect(result).toMatchObject({ code: "invalid-input" });
  expect(zoneSpies.updateZone).not.toHaveBeenCalled();
});

test("studio.zone.recompute targets the open zone when no id is passed, reading its source from the store", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.ui.getState().setActiveZone({
    ...zoneSpies.canonicalZone,
    id: "zone-open",
    source: sourceFixture,
  });

  const result = await bus.dispatch(ctx, "studio.zone.recompute", {});

  expect(result.ok).toBe(true);
  // The open zone is already in the store, so recompute needs no fetch.
  expect(zoneSpies.fetchZone).not.toHaveBeenCalled();
  expect(zoneSpies.updateZone).toHaveBeenCalledWith(ctx.api?.client, "zone-open", {
    source: sourceFixture,
  });
});

test("studio.zone.recompute is denied to a viewer without the editor capability", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated"]);

  const result = await bus.dispatch(ctx, "studio.zone.recompute", { zoneId: "zone-1" });

  expect(result.ok).toBe(false);
  expect(zoneSpies.updateZone).not.toHaveBeenCalled();
});

test("studio.zone.reachabilityPreview computes the bands and writes them to the preview slot", async () => {
  const bus = studioToolBus();
  const isochronesClient = dataClientStub({ isochrones: zoneSpies.isochrones });
  const base = makeCtx();
  const ctx: StudioToolContext = {
    ...base,
    api: {
      cache: fakeStudioCache(),
      client: isochronesClient,
      persistence: restStudioPersistence(isochronesClient),
    },
  };

  const result = await bus.dispatch(ctx, "studio.zone.reachabilityPreview", {
    activity: "hiking-and-trail",
    level: "info",
    location: [6, 45],
    ranges: [600, 1200],
    rangeType: "time",
  });

  expect(result.ok).toBe(true);
  // The activity maps to the Data-API enum and the range type to its SCREAMING form.
  const input = zoneSpies.isochrones.mock.calls[0]?.[0];
  expect(input?.activity).toBe("HIKING_AND_TRAIL");
  expect(input?.rangeType).toBe("TIME");
  expect(input?.range).toEqual([600, 1200]);
  // Nothing beside the input names the studio: the session the client carries is what the API
  // records the preview under.
  expect(zoneSpies.isochrones.mock.calls[0]).toHaveLength(1);
  // One preview band per returned isochrone, tagged with the chosen level.
  const preview = base.ui.getState().zonePreview;
  expect(preview?.bands).toHaveLength(2);
  expect(preview?.bands[0]?.value).toBe(600);
  expect(preview?.level).toBe("info");
});

test("studio.zone.reachabilityPreview with an empty band set clears the preview without a request", async () => {
  const bus = studioToolBus();
  const isochronesClient = dataClientStub({ isochrones: zoneSpies.isochrones });
  const base = makeCtx();
  base.ui.getState().setZonePreview({
    activity: "hiking-and-trail",
    bands: [{ geometry: zoneSpies.polygon, value: 600 }],
    level: "info",
    origin: [6, 45],
    queryKey: "stale",
  });
  const ctx: StudioToolContext = {
    ...base,
    api: {
      cache: fakeStudioCache(),
      client: isochronesClient,
      persistence: restStudioPersistence(isochronesClient),
    },
  };

  const result = await bus.dispatch(ctx, "studio.zone.reachabilityPreview", {
    activity: "hiking-and-trail",
    level: "info",
    location: [6, 45],
    ranges: [],
    rangeType: "time",
  });

  expect(result.ok).toBe(true);
  expect(base.ui.getState().zonePreview).toBeNull();
  expect(zoneSpies.isochrones).not.toHaveBeenCalled();
});

test("studio.zone.reachabilityPreview repaints an unchanged shape without an upstream call", async () => {
  const bus = studioToolBus();
  const isochronesClient = dataClientStub({ isochrones: zoneSpies.isochrones });
  const base = makeCtx();
  const ctx: StudioToolContext = {
    ...base,
    api: {
      cache: fakeStudioCache(),
      client: isochronesClient,
      persistence: restStudioPersistence(isochronesClient),
    },
  };

  const query = {
    activity: "hiking-and-trail" as const,
    location: [6, 45] satisfies [number, number],
    ranges: [600],
    rangeType: "time" as const,
  };

  await bus.dispatch(ctx, "studio.zone.reachabilityPreview", { ...query, level: "info" });
  expect(zoneSpies.isochrones).toHaveBeenCalledTimes(1);

  // Only the severity changed: the bands are identical, so re-requesting them
  // would spend a metered upstream call to receive what the slot already holds.
  const result = await bus.dispatch(ctx, "studio.zone.reachabilityPreview", {
    ...query,
    level: "danger",
  });

  expect(result.ok).toBe(true);
  expect(zoneSpies.isochrones).toHaveBeenCalledTimes(1);
  expect(base.ui.getState().zonePreview?.level).toBe("danger");
  expect(base.ui.getState().zonePreview?.bands).toHaveLength(2);

  // A changed budget IS a different shape, so it does go upstream.
  await bus.dispatch(ctx, "studio.zone.reachabilityPreview", {
    ...query,
    level: "danger",
    ranges: [1200],
  });
  expect(zoneSpies.isochrones).toHaveBeenCalledTimes(2);
});

test("studio.zone.create binds the created zone to a mounted panel and drops the preview", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);

  ctx.ui.getState().setZonePreview({
    activity: "hiking-and-trail",
    bands: [{ geometry: zoneSpies.polygon, value: 600 }],
    level: "info",
    origin: [6, 45],
    queryKey: "key",
  });

  const result = await bus.dispatch(ctx, "studio.zone.create", {
    description: "45 min by hiking",
    level: "info",
    mode: "polygon",
    name: "45 min by hiking",
    source: {
      activity: "hiking-and-trail",
      kind: "isochrones",
      location: [6, 45],
      range: 2700,
      range_type: "time",
    },
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-new");
  // Binding a zone to a panel that is not mounted is what left the next click on
  // it arming a draw engine with nothing behind it.
  expect(ctx.ui.getState().openContent).toBe("zone");
  // The zone paints from the tiles now, so the transient overlay must go or the
  // same shape draws twice.
  expect(ctx.ui.getState().zonePreview).toBeNull();
});

test("studio.zone.create forwards the source speed to the persist", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"]);

  await bus.dispatch(ctx, "studio.zone.create", {
    description: "45 min by hiking",
    level: "info",
    mode: "polygon",
    name: "45 min by hiking",
    source: {
      activity: "hiking-and-trail",
      kind: "isochrones",
      location: [6, 45],
      range: 2700,
      range_type: "time",
      speed: 3.2,
    },
  });

  const params = sentBody(zoneSpies.createZone.mock.calls[0]?.[1]);
  expect(params.source).toHaveProperty("speed", 3.2);
});

test("studio.zone.create rejects a speed beside a distance band", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"]);

  const result = await bus.dispatch(ctx, "studio.zone.create", {
    description: "10 km by hiking",
    level: "info",
    mode: "polygon",
    name: "10 km by hiking",
    source: {
      activity: "hiking-and-trail",
      kind: "isochrones",
      location: [6, 45],
      range: 10000,
      range_type: "distance",
      speed: 3.2,
    },
  });

  // A distance band is speed-independent, so storing a pace beside one would be
  // provenance that never affects the polygon it claims to describe.
  expect(result.ok).toBe(false);
  expect(zoneSpies.createZone).not.toHaveBeenCalled();
});

test("studio.zone.createBegin opens the zone surface seeded with a method and origin", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.zone.createBegin", {
    method: "reachability",
    origin: [6, 45],
  });

  expect(ctx.ui.getState().openContent).toBe("zone");
  expect(ctx.ui.getState().zoneCreateMethod).toBe("reachability");
  expect(ctx.ui.getState().zoneCreateOrigin).toEqual([6, 45]);
  expect(ctx.ui.getState().activeZone).toBeNull();
});

test("studio.zone.open starts a clean draw create rather than inheriting the last one", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.zone.createBegin", {
    method: "reachability",
    origin: [6, 45],
  });
  await bus.dispatch(ctx, "studio.zone.open", {});

  expect(ctx.ui.getState().zoneCreateMethod).toBe("draw");
  expect(ctx.ui.getState().zoneCreateOrigin).toBeNull();
});

test("studio.zone.beginOriginPick refuses while another edit is armed", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  // The cursor lock, base-map block and pointer tooltip are not reference-counted,
  // so a pick layered over a live reshape would drop that reshape's lock on
  // teardown. It must refuse rather than arm a second surface over the first.
  ctx.ui.getState().beginZoneEdit({
    intent: "edit",
    level: "info",
    mode: "circle",
    zoneId: "zone-1",
  });

  const result = await bus.dispatch(ctx, "studio.zone.beginOriginPick", {});

  expect(result.ok).toBe(false);
  expect(result.ok === false ? result.code : null).toBe("edit-in-progress");
  expect(ctx.ui.getState().zoneOriginPicking).toBe(false);
});

test("studio.zone.setOrigin places the point and disarms the pick in one write", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.zone.beginOriginPick", {});
  expect(ctx.ui.getState().zoneOriginPicking).toBe(true);

  await bus.dispatch(ctx, "studio.zone.setOrigin", { lngLat: [6, 45] });

  expect(ctx.ui.getState().zoneCreateOrigin).toEqual([6, 45]);
  // One-shot: the click that placed the point is the same event that tears the
  // cursor, tooltip and pick engine down.
  expect(ctx.ui.getState().zoneOriginPicking).toBe(false);
});

test("studio.zone.cancelOriginPick disarms without placing a point", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.zone.createBegin", { method: "reachability", origin: [6, 45] });
  await bus.dispatch(ctx, "studio.zone.beginOriginPick", {});
  await bus.dispatch(ctx, "studio.zone.cancelOriginPick", {});

  expect(ctx.ui.getState().zoneOriginPicking).toBe(false);
  expect(ctx.ui.getState().zoneCreateOrigin).toEqual([6, 45]);
});

/** A second shape, distinct from the canonical zone's, for a reshape or a proposal. */
const otherPolygon: Polygon = {
  coordinates: [
    [
      [6, 45],
      [6.2, 45],
      [6.2, 45.2],
      [6, 45],
    ],
  ],
  type: "Polygon",
};

/** The draft a map reports once a draw has settled on `geometry`. */
const settledDraft = (geometry: Polygon) => ({
  geometry,
  mode: "polygon" as const,
  phase: "settled" as const,
  programmatic: false,
});

/** A collaboration seam whose lock is the local user's to take, unless a case says otherwise. */
const collabSeam = () => ({
  acquireLock: vi.fn<
    (entity: { id: string; kind: string }) => Promise<{ acquired: boolean; holderId?: string }>
  >(async () => ({ acquired: true })),
  clearDraft: vi.fn(),
  releaseLock: vi.fn(async () => {}),
});

/** A zone answer a case settles by hand. */
const heldZone = (): { readonly promise: Promise<Zone>; readonly settle: (zone: Zone) => void } => {
  let settle: (zone: Zone) => void = () => {};
  const promise = new Promise<Zone>((resolve) => {
    settle = resolve;
  });

  return { promise, settle };
};

test("studio.zone.editCommit keeps a reshape recorded while its update is out, and reads unsaved", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => settledDraft(zoneSpies.polygon) });
  const ctx = makeCtx(["authenticated", "editor"], map);
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  const held = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => held.promise);

  const committing = bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "edit",
    zoneId: "zone-1",
  });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  // A drag settles while the write is out.
  ctx.ui.getState().pushZoneDraft(otherPolygon);
  held.settle(zoneSpies.canonicalZone);
  const result = await committing;

  expect(result.ok).toBe(true);
  const session = ctx.ui.getState().zoneEditSession;
  // The baseline is what was persisted, and the draft is what the reader drew since.
  expect(session?.savedGeometry).toEqual(zoneSpies.polygon);
  expect(session?.draft).toEqual(otherPolygon);
  expect(selectZoneEditDirty(ctx.ui.getState())).toBe(true);
});

test("studio.zone.editCommit keeps a reshape recorded while its create is out, on the session it re-keys", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => settledDraft(zoneSpies.polygon) });
  const ctx = makeCtx(["authenticated", "editor"], map);
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "info",
    mode: "polygon",
    zoneId: "draft-1",
  });
  ctx.ui.getState().pushZoneDraft(zoneSpies.polygon);
  const held = heldZone();
  zoneSpies.createZone.mockImplementationOnce(() => held.promise);

  const committing = bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "create",
    name: "North face",
    zoneId: "draft-1",
  });
  await vi.waitFor(() => expect(zoneSpies.createZone).toHaveBeenCalledTimes(1));
  ctx.ui.getState().pushZoneDraft(otherPolygon);
  held.settle({ ...zoneSpies.canonicalZone, id: "zone-new" });
  await committing;

  const session = ctx.ui.getState().zoneEditSession;
  expect(session).toMatchObject({ intent: "edit", zoneId: "zone-new" });
  expect(session?.savedGeometry).toEqual(zoneSpies.polygon);
  expect(session?.draft).toEqual(otherPolygon);
  expect(selectZoneEditDirty(ctx.ui.getState())).toBe(true);
});

test("studio.zone.editCommit writes nothing into a session opened on another zone while its write was out", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => settledDraft(zoneSpies.polygon) });
  const ctx = makeCtx(["authenticated", "editor"], map);
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "info",
    mode: "polygon",
    zoneId: "draft-1",
  });
  ctx.ui.getState().pushZoneDraft(zoneSpies.polygon);
  const held = heldZone();
  zoneSpies.createZone.mockImplementationOnce(() => held.promise);

  const committing = bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "create",
    name: "North face",
    zoneId: "draft-1",
  });
  await vi.waitFor(() => expect(zoneSpies.createZone).toHaveBeenCalledTimes(1));
  // The reader ends the draw and opens another zone's reshape while the create is out.
  await bus.dispatch(ctx, "studio.zone.editCancel", {});
  ctx.ui.getState().beginZoneEdit({
    intent: "edit",
    level: "warning",
    mode: "polygon",
    seedGeometry: otherPolygon,
    zoneId: "zone-9",
  });
  vi.mocked(map.refreshZoneTiles).mockClear();
  held.settle({ ...zoneSpies.canonicalZone, id: "zone-new" });
  const result = await committing;

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().zoneEditSession).toMatchObject({
    draft: otherPolygon,
    intent: "edit",
    savedGeometry: otherPolygon,
    zoneId: "zone-9",
  });
  expect(ctx.ui.getState().activeZone).toBeNull();
  // No draft covers the zone the write made, so it is drawn from its tiles.
  expect(map.refreshZoneTiles).toHaveBeenCalledTimes(1);
});

test("studio.zone.editCommit leaves the panel on the zone a reader opened while its update was out", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => settledDraft(zoneSpies.polygon) });
  const ctx = makeCtx(["authenticated", "editor"], map);
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  const held = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => held.promise);

  const committing = bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "edit",
    zoneId: "zone-1",
  });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  // The reader ends the reshape and opens another zone while the update is out.
  await bus.dispatch(ctx, "studio.zone.editCancel", {});
  ctx.ui.getState().setActiveZone({ ...zoneSpies.canonicalZone, id: "zone-2" });
  held.settle({ ...zoneSpies.canonicalZone, name: "Renamed" });
  const result = await committing;

  expect(result.ok).toBe(true);
  // The write landed, and the panel still shows what the reader opened since.
  expect(ctx.ui.getState().activeZone).toMatchObject({ id: "zone-2", name: "Saved closure" });
});

test("studio.zone.editCommit asks for the zone tiles again when its session ended while its update was out", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => settledDraft(zoneSpies.polygon) });
  const ctx = makeCtx(["authenticated", "editor"], map);
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  const held = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => held.promise);

  const committing = bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "edit",
    zoneId: "zone-1",
  });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  // The cancel's own refresh runs before the write lands, so it reads the shape saved before.
  await bus.dispatch(ctx, "studio.zone.editCancel", {});
  vi.mocked(map.refreshZoneTiles).mockClear();
  held.settle(zoneSpies.canonicalZone);
  const result = await committing;

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
  expect(map.refreshZoneTiles).toHaveBeenCalledTimes(1);
});

/** previewCtx is a context whose data client answers isochrones as a case says. */
const previewCtx = (): StudioToolContext => {
  const isochronesClient = dataClientStub({ isochrones: zoneSpies.isochrones });

  return {
    ...makeCtx(),
    api: {
      cache: fakeStudioCache(),
      client: isochronesClient,
      persistence: restStudioPersistence(isochronesClient),
    },
  };
};

const previewInput = (range: number) =>
  ({
    activity: "hiking-and-trail",
    level: "info",
    location: [6, 45],
    ranges: [range],
    rangeType: "time",
  }) as const;

/** An isochrones answer a case settles by hand. */
const heldIsochrones = () => {
  let settle: (result: DataSchema.IsochronesResult) => void = () => {};
  const promise = new Promise<DataSchema.IsochronesResult>((resolve) => {
    settle = resolve;
  });

  return { promise, settle };
};

const isochronesOf = (value: number): DataSchema.IsochronesResult => ({
  isochrones: [{ area: 1, center: null, geometry: zoneSpies.polygon, reachFactor: 1, value }],
});

test("two reachability previews answered in reverse order leave the later question's bands", async () => {
  const bus = studioToolBus();
  const ctx = previewCtx();
  const first = heldIsochrones();
  const second = heldIsochrones();
  zoneSpies.isochrones
    .mockImplementationOnce(() => first.promise)
    .mockImplementationOnce(() => second.promise);

  const slow = bus.dispatch(ctx, "studio.zone.reachabilityPreview", previewInput(1800));
  const fast = bus.dispatch(ctx, "studio.zone.reachabilityPreview", previewInput(300));
  await vi.waitFor(() => expect(zoneSpies.isochrones).toHaveBeenCalledTimes(2));
  second.settle(isochronesOf(300));
  await fast;
  first.settle(isochronesOf(1800));
  const late = await slow;

  expect(ctx.ui.getState().zonePreview?.bands.map((band) => band.value)).toEqual([300]);
  // The late answer is no failure: the request did what it was asked, and nobody waits on it.
  expect(late.ok).toBe(true);
});

test("the earlier of two reachability previews paints nothing while the later one is still out", async () => {
  const bus = studioToolBus();
  const ctx = previewCtx();
  const first = heldIsochrones();
  const second = heldIsochrones();
  zoneSpies.isochrones
    .mockImplementationOnce(() => first.promise)
    .mockImplementationOnce(() => second.promise);

  const slow = bus.dispatch(ctx, "studio.zone.reachabilityPreview", previewInput(1800));
  const fast = bus.dispatch(ctx, "studio.zone.reachabilityPreview", previewInput(300));
  await vi.waitFor(() => expect(zoneSpies.isochrones).toHaveBeenCalledTimes(2));
  first.settle(isochronesOf(1800));
  await slow;

  expect(ctx.ui.getState().zonePreview).toBeNull();

  second.settle(isochronesOf(300));
  await fast;

  expect(ctx.ui.getState().zonePreview?.bands.map((band) => band.value)).toEqual([300]);
});

test("a reachability preview answered after a clear paints nothing", async () => {
  const bus = studioToolBus();
  const ctx = previewCtx();
  const held = heldIsochrones();
  zoneSpies.isochrones.mockImplementationOnce(() => held.promise);

  const asking = bus.dispatch(ctx, "studio.zone.reachabilityPreview", previewInput(1800));
  await vi.waitFor(() => expect(zoneSpies.isochrones).toHaveBeenCalledTimes(1));
  // The slot is empty already, so the clear changes no bands: the switch away from
  // reachability is what the answer must not outlive.
  await bus.dispatch(ctx, "studio.zone.setCreateMethod", { method: "draw" });
  held.settle(isochronesOf(1800));
  await asking;

  expect(ctx.ui.getState().zonePreview).toBeNull();
});

test("two reachability previews of one shape in two severities leave the later severity", async () => {
  const bus = studioToolBus();
  const ctx = previewCtx();
  const first = heldIsochrones();
  const second = heldIsochrones();
  zoneSpies.isochrones
    .mockImplementationOnce(() => first.promise)
    .mockImplementationOnce(() => second.promise);

  const info = bus.dispatch(ctx, "studio.zone.reachabilityPreview", previewInput(600));
  const danger = bus.dispatch(ctx, "studio.zone.reachabilityPreview", {
    ...previewInput(600),
    level: "danger",
  });
  await vi.waitFor(() => expect(zoneSpies.isochrones).toHaveBeenCalledTimes(2));
  first.settle(isochronesOf(600));
  await info;
  second.settle(isochronesOf(600));
  await danger;

  expect(ctx.ui.getState().zonePreview?.level).toBe("danger");
});

test("studio.zone.reachabilityPreview narrates an Error whose message is no string", async () => {
  const bus = studioToolBus();
  const ctx = previewCtx();
  zoneSpies.isochrones.mockRejectedValueOnce(Object.assign(new Error("x"), { message: 42 }));

  const result = await bus.dispatch(ctx, "studio.zone.reachabilityPreview", previewInput(600));

  expect(result).toMatchObject({ code: "internal", detail: "42", error: "42", ok: false });
});

test("studio.zone.reachabilityPreview narrates a thrown value that is no Error, in its own words", async () => {
  const bus = studioToolBus();
  const ctx = previewCtx();
  zoneSpies.isochrones.mockRejectedValueOnce("no way near the origin");

  const result = await bus.dispatch(ctx, "studio.zone.reachabilityPreview", previewInput(600));

  expect(result).toMatchObject({
    detail: "no way near the origin",
    error: "no way near the origin",
    ok: false,
  });
});

test("studio.zone.reachabilityPreview refuses an isochrone that is no polygon, and paints nothing", async () => {
  const bus = studioToolBus();
  const ctx = previewCtx();
  zoneSpies.isochrones.mockResolvedValueOnce({
    isochrones: [
      {
        area: 1,
        center: null,
        geometry: { coordinates: [6, 45], type: "Point" },
        reachFactor: 1,
        value: 600,
      },
    ],
  });

  const result = await bus.dispatch(ctx, "studio.zone.reachabilityPreview", previewInput(600));

  expect(result).toMatchObject({ code: "internal", ok: false });
  expect(ctx.ui.getState().zonePreview).toBeNull();
});

test("studio.zone.openForEdit takes the zone's lock before it arms, and holds it for the session", async () => {
  const bus = studioToolBus();
  const collab = collabSeam();
  const ctx = { ...makeCtx(), collab };

  const result = await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });

  expect(result.ok).toBe(true);
  expect(collab.acquireLock).toHaveBeenCalledWith({ id: "zone-1", kind: "zone" });
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("zone-1");
  expect(collab.releaseLock).not.toHaveBeenCalled();

  await bus.dispatch(ctx, "studio.zone.editCancel", {});
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "zone-1", kind: "zone" });
});

test("studio.zone.openForEdit is refused by a lock a peer holds, and arms and binds nothing", async () => {
  const bus = studioToolBus();
  const collab = collabSeam();
  collab.acquireLock.mockResolvedValueOnce({ acquired: false, holderId: "peer-1" });
  const ctx = { ...makeCtx(), collab };

  const result = await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });

  expect(result).toEqual({ code: "collab-locked", error: "collab-locked: peer-1", ok: false });
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
  expect(ctx.ui.getState().activeZone).toBeNull();
});

test("studio.zone.openForEdit takes no lock for a computed zone, which it binds without arming", async () => {
  const bus = studioToolBus();
  const collab = collabSeam();
  const ctx = { ...makeCtx(), collab };
  zoneSpies.fetchZone.mockResolvedValueOnce({
    ...zoneSpies.canonicalZone,
    source: {
      activity: "hiking-and-trail",
      kind: "isochrones",
      location: [6, 45],
      range: 1800,
      range_type: "time",
    },
  });

  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });

  expect(collab.acquireLock).not.toHaveBeenCalled();
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
});

test("studio.zone.openForEdit arms nothing over an edit begun while its read was out, and asks for no lock", async () => {
  const bus = studioToolBus();
  const collab = collabSeam();
  const ctx = { ...makeCtx(), collab };
  const held = heldZone();
  zoneSpies.fetchZone.mockImplementationOnce(() => held.promise);

  const opening = bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  await vi.waitFor(() => expect(zoneSpies.fetchZone).toHaveBeenCalledTimes(1));
  ctx.ui
    .getState()
    .beginZoneEdit({ intent: "create", level: "info", mode: "circle", zoneId: "d-9" });
  held.settle(zoneSpies.canonicalZone);
  const result = await opening;

  expect(result).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("d-9");
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(collab.acquireLock).not.toHaveBeenCalled();
});

test("studio.zone.openForEdit binds no computed zone over an edit begun while its read was out", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  const held = heldZone();
  zoneSpies.fetchZone.mockImplementationOnce(() => held.promise);

  const opening = bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  await vi.waitFor(() => expect(zoneSpies.fetchZone).toHaveBeenCalledTimes(1));
  // A waypoint edit begins while the read is out. A computed zone arms nothing and takes no
  // lock, so the gate asked again after the read is all that stands between it and the panel.
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1971c2",
    initialIcon: "map-pin",
    initialLngLat: [6, 45],
    initialName: "Trailhead",
    intent: "create",
    mode: "point",
    waypointId: "wp-1",
  });
  held.settle({
    ...zoneSpies.canonicalZone,
    source: {
      activity: "hiking-and-trail",
      kind: "isochrones",
      location: [6, 45],
      range: 1800,
      range_type: "time",
    },
  });
  const result = await opening;

  expect(result).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(ctx.ui.getState().waypointEditSession?.waypointId).toBe("wp-1");
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
  // No origin is seeded either: the create surface the waypoint edit stands over is untouched.
  expect(ctx.ui.getState().zoneCreateOrigin).toBeNull();
  expect(ctx.ui.getState().zoneCreateMethod).toBeNull();
});

test("studio.zone.openForEdit gives its lock back when an edit began while the lock was awaited", async () => {
  const bus = studioToolBus();
  const collab = collabSeam();
  const ctx = { ...makeCtx(), collab };
  let grant: (answer: { acquired: boolean }) => void = () => {};
  collab.acquireLock.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        grant = resolve;
      }),
  );

  const opening = bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  await vi.waitFor(() => expect(collab.acquireLock).toHaveBeenCalledTimes(1));
  ctx.ui
    .getState()
    .beginZoneEdit({ intent: "create", level: "info", mode: "circle", zoneId: "d-9" });
  grant({ acquired: true });
  const result = await opening;

  expect(result).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("d-9");
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "zone-1", kind: "zone" });
});

test("of two computed zones opened for edit, the one asked for last is the one shown", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  const first = heldZone();
  const second = heldZone();
  zoneSpies.fetchZone.mockImplementationOnce(() => first.promise);
  zoneSpies.fetchZone.mockImplementationOnce(() => second.promise);

  const openingFirst = bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  const openingSecond = bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-2" });
  await vi.waitFor(() => expect(zoneSpies.fetchZone).toHaveBeenCalledTimes(2));

  // The reads answer in reverse order: the zone asked for last answers first.
  second.settle({ ...zoneSpies.canonicalZone, id: "zone-2", source: sourceFixture });
  const secondResult = await openingSecond;
  first.settle({ ...zoneSpies.canonicalZone, id: "zone-1", source: sourceFixture });
  const firstResult = await openingFirst;

  expect(ctx.ui.getState().activeZone?.id).toBe("zone-2");
  expect(secondResult).toMatchObject({ data: { opened: true }, ok: true });
  // Nothing failed, so the open that was overtaken answers ok and says it opened nothing.
  expect(firstResult).toMatchObject({ data: { opened: false }, ok: true });
});

test("of two zones opened for view, the one asked for last is the one shown", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  const first = heldZone();
  const second = heldZone();
  zoneSpies.fetchZone.mockImplementationOnce(() => first.promise);
  zoneSpies.fetchZone.mockImplementationOnce(() => second.promise);

  const openingFirst = bus.dispatch(ctx, "studio.zone.openForView", { zoneId: "zone-1" });
  const openingSecond = bus.dispatch(ctx, "studio.zone.openForView", { zoneId: "zone-2" });
  await vi.waitFor(() => expect(zoneSpies.fetchZone).toHaveBeenCalledTimes(2));

  second.settle({ ...zoneSpies.canonicalZone, id: "zone-2" });
  const secondResult = await openingSecond;
  first.settle({ ...zoneSpies.canonicalZone, id: "zone-1" });
  const firstResult = await openingFirst;

  expect(ctx.ui.getState().activeZone?.id).toBe("zone-2");
  expect(secondResult).toMatchObject({ data: { opened: true }, ok: true });
  expect(firstResult).toMatchObject({ data: { opened: false }, ok: true });
  // The open that was overtaken frames nothing either.
  expect(map.fitBounds).toHaveBeenCalledTimes(1);
});

test("an open for view asked after an open for edit of another zone is the one shown", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  const first = heldZone();
  const second = heldZone();
  zoneSpies.fetchZone.mockImplementationOnce(() => first.promise);
  zoneSpies.fetchZone.mockImplementationOnce(() => second.promise);

  const openingFirst = bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  const openingSecond = bus.dispatch(ctx, "studio.zone.openForView", { zoneId: "zone-2" });
  await vi.waitFor(() => expect(zoneSpies.fetchZone).toHaveBeenCalledTimes(2));

  second.settle({ ...zoneSpies.canonicalZone, id: "zone-2" });
  await openingSecond;
  first.settle({ ...zoneSpies.canonicalZone, id: "zone-1" });
  const firstResult = await openingFirst;

  // The hand-drawn zone asked for first arms nothing over the view asked for since.
  expect(firstResult).toMatchObject({ data: { opened: false }, ok: true });
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-2");
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
});

test("studio.zone.openForView binds no zone over an edit begun while its read was out", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  const held = heldZone();
  zoneSpies.fetchZone.mockImplementationOnce(() => held.promise);

  const opening = bus.dispatch(ctx, "studio.zone.openForView", { zoneId: "zone-1" });
  await vi.waitFor(() => expect(zoneSpies.fetchZone).toHaveBeenCalledTimes(1));
  ctx.ui
    .getState()
    .beginZoneEdit({ intent: "create", level: "info", mode: "circle", zoneId: "d-9" });
  held.settle(zoneSpies.canonicalZone);
  const result = await opening;

  expect(result).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("d-9");
});

const proposal = (zoneId: string) =>
  ({
    geometry: {
      feature: { geometry: otherPolygon, properties: {}, type: "Feature" },
      kind: "feature",
    },
    level: "danger",
    zoneId,
  }) as const;

test("studio.zone.editPropose takes the zone's lock before it arms, and is refused by a peer's", async () => {
  const bus = studioToolBus();
  const collab = collabSeam();
  const ctx = { ...makeCtx(), collab };

  const opened = await bus.dispatch(ctx, "studio.zone.editPropose", proposal("draft-1"));

  expect(opened.ok).toBe(true);
  expect(collab.acquireLock).toHaveBeenCalledWith({ id: "draft-1", kind: "zone" });

  await bus.dispatch(ctx, "studio.zone.editCancel", {});
  collab.acquireLock.mockResolvedValueOnce({ acquired: false, holderId: "peer-1" });
  const refused = await bus.dispatch(ctx, "studio.zone.editPropose", proposal("zone-7"));

  expect(refused).toEqual({ code: "collab-locked", error: "collab-locked: peer-1", ok: false });
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
});

test("studio.zone.editCommit moves the lock of a create onto the id the server gave its zone", async () => {
  const bus = studioToolBus();
  const collab = collabSeam();
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => settledDraft(zoneSpies.polygon) });
  const ctx = { ...makeCtx(["authenticated", "editor"], map), collab };
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "info",
    mode: "polygon",
    zoneId: "draft-1",
  });
  ctx.ui.getState().pushZoneDraft(zoneSpies.polygon);
  collab.acquireLock.mockClear();

  await bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "create",
    name: "North face",
    zoneId: "draft-1",
  });

  // The session is keyed on the saved zone from here, so the hold a peer meets is on its id.
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "draft-1", kind: "zone" });
  expect(collab.acquireLock).toHaveBeenCalledWith({ id: "zone-new", kind: "zone" });
});

test("studio.zone.open over an armed edit answers edit-in-progress and leaves the zone bound", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("zone-1");

  const result = await bus.dispatch(ctx, "studio.zone.open", {});

  expect(result).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("zone-1");
  expect(ctx.ui.getState().zoneCreateMethod).toBeNull();
});

test("studio.zone.createBegin from the co-pilot over an armed edit answers edit-in-progress and seeds no create", async () => {
  const bus = studioToolBus();
  const confirm = vi.fn(async () => true);
  const ctx: StudioToolContext = { ...makeCtx(), confirm };
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  // Unsaved, so a person would be asked: a run answers no dialog and is refused instead.
  ctx.ui.getState().pushZoneDraft(otherPolygon);

  const result = await bus.dispatch({ ...ctx, origin: "agent" }, "studio.zone.createBegin", {
    method: "reachability",
    origin: [6, 45],
  });

  expect(result).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(confirm).not.toHaveBeenCalled();
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("zone-1");
  expect(ctx.ui.getState().zoneCreateOrigin).toBeNull();
});

test("studio.zone.createBegin over an edit with nothing changed closes it unasked and begins the create", async () => {
  const bus = studioToolBus();
  const confirm = vi.fn(async () => false);
  const ctx: StudioToolContext = { ...makeCtx(), confirm };
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });

  const result = await bus.dispatch(ctx, "studio.zone.createBegin", {
    method: "reachability",
    origin: [6, 45],
  });

  // As closing the editor closes an untouched edit: nothing would be lost, so nothing is asked.
  expect(result.ok).toBe(true);
  expect(confirm).not.toHaveBeenCalled();
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(ctx.ui.getState().openContent).toBe("zone");
  expect(ctx.ui.getState().zoneCreateOrigin).toEqual([6, 45]);
});

test("studio.zone.createBegin over unsaved work asks the shared prompt, and a yes drops the edit for the create", async () => {
  const bus = studioToolBus();
  const confirm = vi.fn(async () => true);
  const ctx: StudioToolContext = { ...makeCtx(), confirm };
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  ctx.ui.getState().pushZoneDraft(otherPolygon);

  const input = { method: "reachability", origin: [6, 45] } as const;
  const result = await bus.dispatch(ctx, "studio.zone.createBegin", input);

  expect(result.ok).toBe(true);
  // The same question, in the same words, as closing the editor asks.
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      cancelLabel: "editor.unsavedEdits.continue",
      confirmLabel: "editor.unsavedEdits.discard",
      descriptionLabel: "editor.unsavedEdits.body",
      input,
      name: "studio.zone.createBegin",
      titleLabel: "editor.unsavedEdits.title",
    }),
  );
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
  expect(ctx.ui.getState().zoneCreateMethod).toBe("reachability");
  expect(ctx.ui.getState().zoneCreateOrigin).toEqual([6, 45]);
});

test("studio.zone.createBegin over the itinerary editor's unsaved form asks before the create opens over it", async () => {
  const bus = studioToolBus();
  const confirm = vi.fn(async () => true);
  const ctx: StudioToolContext = { ...makeCtx(), confirm };
  // The itinerary's details hold what the reader typed, with no engine armed on the map.
  ctx.ui.getState().setFormUnsaved("itinerary", true);

  const result = await bus.dispatch(ctx, "studio.zone.createBegin", {
    method: "reachability",
    origin: [6, 45],
  });

  expect(result.ok).toBe(true);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().openContent).toBe("zone");
});

test("studio.zone.createBegin over unsaved work the reader keeps answers confirmation-denied and changes nothing", async () => {
  const bus = studioToolBus();
  const confirm = vi.fn(async () => false);
  const ctx: StudioToolContext = { ...makeCtx(), confirm };
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  ctx.ui.getState().pushZoneDraft(otherPolygon);

  const result = await bus.dispatch(ctx, "studio.zone.createBegin", {
    method: "reachability",
    origin: [6, 45],
  });

  expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
  expect(ctx.ui.getState().zoneEditSession?.draft).toEqual(otherPolygon);
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
  expect(ctx.ui.getState().zoneCreateOrigin).toBeNull();
});

test("studio.zone.createBegin over unsaved work under a confirm gate that throws keeps the work", async () => {
  const bus = studioToolBus();
  const confirm = vi.fn(async (): Promise<boolean> => {
    throw new Error("no dialog mounted");
  });
  const ctx: StudioToolContext = { ...makeCtx(), confirm };
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  ctx.ui.getState().pushZoneDraft(otherPolygon);

  const result = await bus.dispatch(ctx, "studio.zone.createBegin", {
    method: "reachability",
    origin: [6, 45],
  });

  // A question nobody answered is not consent.
  expect(result).toMatchObject({ code: "confirmation-denied", ok: false });
  expect(ctx.ui.getState().zoneEditSession?.draft).toEqual(otherPolygon);
});

test("studio.zone.editPropose naming the zone that is open proposes a reshape of it, which the save updates", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => settledDraft(otherPolygon) });
  const ctx = makeCtx(["authenticated", "editor"], map);
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });

  const result = await bus.dispatch(ctx, "studio.zone.editPropose", proposal("zone-1"));

  expect(result.ok).toBe(true);
  const session = ctx.ui.getState().zoneEditSession;
  expect(session).toMatchObject({ intent: "edit", level: "danger", zoneId: "zone-1" });
  // The proposal is the draft and the saved shape is the baseline, so it reads unsaved.
  expect(session?.draft).toEqual(otherPolygon);
  expect(session?.savedGeometry).toEqual(zoneSpies.polygon);
  expect(selectZoneEditDirty(ctx.ui.getState())).toBe(true);
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");

  await bus.dispatch(ctx, "studio.zone.editCommit", { intent: "edit", zoneId: "zone-1" });

  expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1);
  expect(zoneSpies.createZone).not.toHaveBeenCalled();
});

test("studio.zone.editCommit of a saved zone reshaped into another kind sends the new kind's mode beside its shape", async () => {
  // The zone was saved as a polygon, and a circle proposed onto it is the shape that is saved:
  // a reader reopens the zone in the editor its mode names, so the mode follows the shape.
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => settledDraft(otherPolygon) });
  const ctx = makeCtx(["authenticated", "editor"], map);
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { circle: { center: [6.5, 45.5], radiusMeters: 500 }, kind: "circle" },
    level: "danger",
    zoneId: "zone-1",
  });
  expect(ctx.ui.getState().zoneEditSession).toMatchObject({ intent: "edit", mode: "circle" });

  await bus.dispatch(ctx, "studio.zone.editCommit", { intent: "edit", zoneId: "zone-1" });

  const sentParams = sentBody(zoneSpies.updateZone.mock.calls[0]?.[2]);
  expect(sentParams.mode).toBe("circle");
  expect(sentParams.geojson).toBeDefined();
});

test("studio.zone.editPropose naming a computed zone that is open and unarmed proposes a reshape of it too", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  zoneSpies.fetchZone.mockResolvedValueOnce({
    ...zoneSpies.canonicalZone,
    source: {
      activity: "hiking-and-trail",
      kind: "isochrones",
      location: [6, 45],
      range: 1800,
      range_type: "time",
    },
  });
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  expect(ctx.ui.getState().zoneEditSession).toBeNull();

  await bus.dispatch(ctx, "studio.zone.editPropose", proposal("zone-1"));

  expect(ctx.ui.getState().zoneEditSession).toMatchObject({
    intent: "edit",
    savedGeometry: zoneSpies.polygon,
    zoneId: "zone-1",
  });
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
});

test("studio.zone.editPropose under any other id still proposes a new zone", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  await bus.dispatch(ctx, "studio.zone.openForView", { zoneId: "zone-1" });

  await bus.dispatch(ctx, "studio.zone.editPropose", proposal("draft-1"));

  expect(ctx.ui.getState().zoneEditSession).toMatchObject({ intent: "create", zoneId: "draft-1" });
  expect(ctx.ui.getState().activeZone).toBeNull();
});

test("studio.zone.editPropose onto a reshape armed on a zone the panel is not bound to stays a reshape", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  // A reshape armed by studio.zone.editBegin binds no zone to the panel.
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "edit",
    level: "warning",
    mode: "polygon",
    seedGeometry: zoneSpies.polygon,
    zoneId: "zone-1",
  });
  expect(ctx.ui.getState().activeZone).toBeNull();

  const result = await bus.dispatch(ctx, "studio.zone.editPropose", proposal("zone-1"));

  expect(result).toMatchObject({
    ok: true,
    summary:
      "Took the proposed polygon shape and severity as one step of the reshape of zone zone-1. Undo returns to what stood before it.",
  });
  // The session's own baseline stands: the shape the reshape was armed on.
  expect(ctx.ui.getState().zoneEditSession).toMatchObject({
    draft: otherPolygon,
    intent: "edit",
    savedGeometry: zoneSpies.polygon,
    zoneId: "zone-1",
  });
  expect(selectZoneEditDirty(ctx.ui.getState())).toBe(true);
});

test("studio.zone.editUndo on a create with one shape drawn leaves the store and the map holding it", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "info",
    mode: "polygon",
    zoneId: "draft-1",
  });
  ctx.ui.getState().pushZoneDraft(zoneSpies.polygon);

  const result = await bus.dispatch(ctx, "studio.zone.editUndo", {});

  // The summary says nothing moved, where a step says what it undid.
  expect(result).toEqual({ ok: true, summary: "Nothing to undo in the zone edit." });
  // The map was told nothing, and the store still holds the shape the map shows.
  expect(map.applyZoneDraft).not.toHaveBeenCalled();
  expect(ctx.ui.getState().zoneEditSession?.draft).toEqual(zoneSpies.polygon);
  expect(selectZoneEditDirty(ctx.ui.getState())).toBe(true);
});

test("studio.zone.editUndo and studio.zone.editRedo say what they stepped, and say so when nothing moved", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "edit",
    level: "info",
    mode: "polygon",
    seedGeometry: zoneSpies.polygon,
    zoneId: "zone-1",
  });
  ctx.ui.getState().pushZoneDraft(otherPolygon);

  // Nothing is ahead of the newest draft.
  const nothingAhead = await bus.dispatch(ctx, "studio.zone.editRedo", {});
  expect(nothingAhead).toEqual({ ok: true, summary: "Nothing to redo in the zone edit." });
  expect(map.applyZoneDraft).not.toHaveBeenCalled();

  const undone = await bus.dispatch(ctx, "studio.zone.editUndo", {});
  expect(undone).toEqual({ ok: true, summary: "Undid the last zone edit change." });
  expect(map.applyZoneDraft).toHaveBeenLastCalledWith(zoneSpies.polygon);

  // Nothing is behind the shape the reshape was armed on.
  const nothingBehind = await bus.dispatch(ctx, "studio.zone.editUndo", {});
  expect(nothingBehind).toEqual({ ok: true, summary: "Nothing to undo in the zone edit." });

  const redone = await bus.dispatch(ctx, "studio.zone.editRedo", {});
  expect(redone).toEqual({ ok: true, summary: "Redid the last zone edit change." });
  expect(map.applyZoneDraft).toHaveBeenLastCalledWith(otherPolygon);
  expect(map.applyZoneDraft).toHaveBeenCalledTimes(2);
});

test("a refused window bound and a refused geometry reach the caller as a sentence it can act on", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const bound = await bus.dispatch(ctx, "studio.zone.update", {
    startAt: "March 7",
    zoneId: "zone-1",
  });
  const shape = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: {
      feature: { geometry: { coordinates: [], type: "Polygon" }, type: "Feature" },
      kind: "feature",
    },
    level: "info",
    zoneId: "draft-1",
  });

  expect(bound).toMatchObject({ code: "invalid-input", ok: false });
  expect(bound.ok ? "" : bound.error).toContain(
    "invalid input for studio.zone.update: startAt: a window bound is a Date or an RFC 3339 " +
      "date and time such as 2026-03-07T08:00:00Z.",
  );
  expect(shape).toMatchObject({ code: "invalid-input", ok: false });
  expect(shape.ok ? "" : shape.error).toContain(
    "invalid input for studio.zone.editPropose: geometry.feature.geometry: a zone geometry is " +
      "a GeoJSON Polygon whose `coordinates` hold at least one ring, each ring four or more " +
      "[longitude, latitude] positions, the last repeating the first.",
  );
  expect(zoneSpies.updateZone).not.toHaveBeenCalled();
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
});

test("a recompute with no zone, a commit with nothing drawn or no map, and an open of a point zone each answer a code", async () => {
  const bus = studioToolBus();
  const noZone = await bus.dispatch(makeCtx(), "studio.zone.recompute", {});
  expect(noZone).toMatchObject({ code: "invalid-input", ok: false });

  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => null });
  const armed = makeCtx(["authenticated", "editor"], map);
  armed.ui
    .getState()
    .beginZoneEdit({ intent: "create", level: "info", mode: "circle", zoneId: "d-1" });
  const nothingDrawn = await bus.dispatch(armed, "studio.zone.editCommit", {
    intent: "create",
    name: "North face",
    zoneId: "d-1",
  });
  expect(nothingDrawn).toMatchObject({ code: "invalid-input", ok: false });

  const unmounted = makeCtx(["authenticated", "editor"], null);
  unmounted.ui
    .getState()
    .beginZoneEdit({ intent: "create", level: "info", mode: "circle", zoneId: "d-1" });
  const noMap = await bus.dispatch(unmounted, "studio.zone.editCommit", {
    intent: "create",
    name: "North face",
    zoneId: "d-1",
  });
  expect(noMap).toMatchObject({ code: "no-map", ok: false });

  // The wire types a zone's geometry as a Polygon. A zone stored as a point is what the handler
  // guards against at run time, so the case builds one the type does not describe.
  zoneSpies.fetchZone.mockResolvedValueOnce(
    Object.assign({}, zoneSpies.canonicalZone, {
      geojson: {
        geometry: { coordinates: [6, 45], type: "Point" as const },
        properties: {},
        type: "Feature" as const,
      },
    }),
  );
  const pointZone = await bus.dispatch(makeCtx(), "studio.zone.openForEdit", { zoneId: "zone-1" });
  expect(pointZone).toMatchObject({ code: "invalid-input", ok: false });
});

test("no sentence a zone tool answers holds an em dash", async () => {
  const bus = studioToolBus();
  const armed = makeCtx();
  armed.ui
    .getState()
    .beginZoneEdit({ intent: "create", level: "info", mode: "circle", zoneId: "d-1" });
  const pick = await bus.dispatch(armed, "studio.zone.beginOriginPick", {});

  const drawn = makeCtx();
  drawn.ui.getState().setActiveZone(zoneSpies.canonicalZone);
  const recompute = await bus.dispatch(drawn, "studio.zone.recompute", {});

  zoneSpies.fetchZone.mockResolvedValueOnce({
    ...zoneSpies.canonicalZone,
    source: {
      activity: "hiking-and-trail",
      kind: "isochrones",
      location: [6, 45],
      range: 1800,
      range_type: "time",
    },
  });
  const computed = await bus.dispatch(makeCtx(), "studio.zone.openForEdit", { zoneId: "zone-1" });

  const sentences = [pick, recompute, computed].map((result) =>
    result.ok ? result.summary : result.error,
  );
  expect(sentences.filter((sentence) => sentence.includes("\u2014"))).toEqual([]);
  expect(sentences).toHaveLength(3);
});

test("the zone handlers read the point zoom elements publishes, and no copy a studio module keeps", () => {
  // Read off the compiler's nodes, so a mention of the name in a comment imports nothing.
  const source = ts.createSourceFile(
    "zones.ts",
    readFileSync(join(import.meta.dirname, "zones.ts"), "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const origins = source.statements
    .filter(ts.isImportDeclaration)
    .filter((declaration) => {
      const bindings = declaration.importClause?.namedBindings;

      return (
        bindings !== undefined &&
        ts.isNamedImports(bindings) &&
        bindings.elements.some((element) => element.name.text === "POINT_ZOOM")
      );
    })
    .map((declaration) =>
      ts.isStringLiteral(declaration.moduleSpecifier) ? declaration.moduleSpecifier.text : "",
    );

  expect(origins).toEqual(["@mountaya/elements/camera"]);
});

/**
 * longitudesOfRing lists the longitudes of a polygon's first ring.
 */
const longitudesOfRing = (geometry: Polygon | null | undefined): number[] =>
  (geometry?.coordinates[0] ?? []).map((position) => position[0] ?? 0);

test("studio.zone.editPropose seeds a circle astride the antimeridian as one ring that runs past 180", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { circle: { center: [179.9, -16.8], radiusMeters: 50_000 }, kind: "circle" },
    level: "warning",
    zoneId: "draft-1",
  });

  expect(result.ok).toBe(true);
  const longitudes = longitudesOfRing(ctx.ui.getState().zoneEditSession?.draft);
  expect(longitudes.length).toBeGreaterThan(4);
  // The ring is counted on from its center: the eastern half lies past 180, and no neighbour
  // stands on the other edge of the map.
  expect(Math.max(...longitudes)).toBeGreaterThan(180);
  expect(Math.min(...longitudes)).toBeGreaterThan(179);
});

test("an open frames a zone whose ring runs past 180 across the antimeridian, east above 180", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  const astride: WirePolygon = {
    coordinates: [
      [
        [179.5, -17],
        [180.4, -17],
        [180.4, -16.5],
        [179.5, -17],
      ],
    ],
    type: "Polygon",
  };
  zoneSpies.fetchZone.mockResolvedValueOnce({
    ...zoneSpies.canonicalZone,
    geojson: { geometry: astride, properties: {}, type: "Feature" },
  });

  const result = await bus.dispatch(ctx, "studio.zone.openForView", { zoneId: "zone-1" });

  expect(result).toMatchObject({ data: { opened: true }, ok: true });
  expect(map.fitBounds).toHaveBeenCalledWith([179.5, -17, 180.4, -16.5]);
});

test("studio.zone.create sends a ring that runs past 180 as it is written", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  const astride: Polygon = {
    coordinates: [
      [
        [179.5, -17],
        [180.4, -17],
        [180.4, -16.5],
        [179.5, -17],
      ],
    ],
    type: "Polygon",
  };

  const result = await bus.dispatch(ctx, "studio.zone.create", {
    geojson: { geometry: astride, properties: {}, type: "Feature" },
    level: "warning",
    mode: "polygon",
    name: "Taveuni closure",
  });

  expect(result.ok).toBe(true);
  expect(zoneSpies.createZone).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ geojson: expect.objectContaining({ geometry: astride }) }),
  );
});

test("a proposal that joins a create fills the name the reader typed, and an undo restores it", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  // The reader opened the create surface: what they type there is the form's, and the draft
  // shows it while no proposal named it.
  await bus.dispatch(ctx, "studio.zone.open", {});
  const create = ctx.ui.getState().zoneCreateSerial;

  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "danger",
    name: "Avalanche path",
    zoneId: "draft-1",
  });

  // The create is the one the reader was in, and the proposal is one step of its draft.
  expect(ctx.ui.getState().zoneCreateSerial).toBe(create);
  expect(ctx.ui.getState().zoneEditSession).toMatchObject({
    draft: zoneSpies.polygon,
    intent: "create",
    name: "Avalanche path",
  });
  expect(result).toMatchObject({ data: { stepped: true }, ok: true });
  expect(result.ok ? result.summary : "").toContain("Undo returns to what stood before it");

  await bus.dispatch(ctx, "studio.zone.editUndo", {});

  // The shape stays, since the map cannot drop one, and the form's own name stands again.
  expect(ctx.ui.getState().zoneEditSession).toMatchObject({ draft: zoneSpies.polygon, name: null });
});

test("a proposal that joins a create fills the severity the reader picked, and an undo restores it", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn));
  // The reader opened the create surface and picked a severity, which the form writes on the store.
  await bus.dispatch(ctx, "studio.zone.open", {});
  ctx.ui.getState().setZoneCreatePickedLevel("resolved");

  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "danger",
    zoneId: "draft-1",
  });

  expect(ctx.ui.getState().zoneEditSession?.level).toBe("danger");
  expect(result).toMatchObject({ data: { stepped: true }, ok: true });

  await bus.dispatch(ctx, "studio.zone.editUndo", {});

  expect(ctx.ui.getState().zoneEditSession?.level).toBe("resolved");
  expect(ctx.ui.getState().zoneCreatePickedLevel).toBe("resolved");
});

test("a proposal that joins a create its reader picked no severity for steps back to the default", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn));
  await bus.dispatch(ctx, "studio.zone.open", {});

  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "danger",
    zoneId: "draft-1",
  });
  await bus.dispatch(ctx, "studio.zone.editUndo", {});

  expect(ctx.ui.getState().zoneEditSession?.level).toBe(DEFAULT_ZONE_LEVEL);
});

test("a proposal that joins a reachability create switches it to draw and drops the bands", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn));
  await bus.dispatch(ctx, "studio.zone.createBegin", { method: "reachability", origin: [6, 45] });
  seedBandPreview(ctx);

  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "danger",
    source: computedSource,
    zoneId: "draft-1",
  });

  // The draft holds the shape and the query it came from, so the create is a drawn one and the
  // form's bands do not stand for what Save persists.
  expect(ctx.ui.getState().zoneCreateMethod).toBe("draw");
  expect(ctx.ui.getState().zonePreview).toBeNull();
  expect(ctx.ui.getState().zoneEditSession).toMatchObject({
    intent: "create",
    source: computedSource,
  });
});

test("studio.zone.editPropose with no create open starts a create of its own, which inherits nothing of the last", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  // What an earlier create left behind: its reader picked a severity, and it inherited an
  // itinerary.
  ctx.ui
    .getState()
    .resetZoneCreate({ inheritItinerary: true, method: "reachability", origin: [6, 45] });
  ctx.ui.getState().setZoneCreatePickedLevel("resolved");
  const earlier = ctx.ui.getState().zoneCreateSerial;

  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "danger",
    name: "Avalanche path",
    zoneId: "draft-1",
  });

  // Another create: a form seeds its fields again, and reads the proposal's name and severity.
  expect(ctx.ui.getState().zoneCreateSerial).toBe(earlier + 1);
  expect(ctx.ui.getState().zoneCreatePickedLevel).toBeNull();
  expect(ctx.ui.getState().zoneCreateInheritsItinerary).toBe(false);
  expect(ctx.ui.getState().zoneCreateOrigin).toBeNull();
  expect(ctx.ui.getState().openContent).toBe("zone");
  expect(ctx.ui.getState().zoneEditSession).toMatchObject({
    level: "danger",
    name: "Avalanche path",
    past: [],
  });
  // The draft it opens has nothing behind it: the reader cancels it rather than undoes it.
  expect(result).toMatchObject({ data: { stepped: false }, ok: true });
});

test("studio.zone.editPropose over a saved zone that is open for another id starts a create of its own", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  // A computed zone binds without arming, so a proposal under another id is admitted over it.
  zoneSpies.fetchZone.mockResolvedValueOnce({
    ...zoneSpies.canonicalZone,
    source: {
      activity: "hiking-and-trail",
      kind: "isochrones",
      location: [6, 45],
      range: 1800,
      range_type: "time",
    },
  });
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  const earlier = ctx.ui.getState().zoneCreateSerial;

  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "danger",
    name: "Avalanche path",
    zoneId: "draft-1",
  });

  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(ctx.ui.getState().zoneCreateSerial).toBe(earlier + 1);
  expect(ctx.ui.getState().zoneCreateMethod).toBe("draw");
  expect(ctx.ui.getState().zoneEditSession?.name).toBe("Avalanche path");
  expect(result).toMatchObject({ data: { stepped: false }, ok: true });
});

test("a proposal over a saved zone keeps the zone's own name and organization", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn));
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });

  const reshape = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "danger",
    name: "Another name",
    organizationId: "org-agent",
    zoneId: "zone-1",
  });

  expect(ctx.ui.getState().zoneEditSession).toMatchObject({
    intent: "edit",
    name: null,
    organizationId: null,
  });
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
  expect(reshape).toMatchObject({ data: { stepped: true }, ok: true });
  expect(reshape.ok ? reshape.summary : "").toContain("of the reshape of zone zone-1");
});

test("a re-proposal keeps joining its own draft: the create stays the one it opened", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn));
  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "danger",
    name: "Avalanche path",
    zoneId: "draft-1",
  });
  const create = ctx.ui.getState().zoneCreateSerial;

  const again = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { circle: { center: [6, 45], radiusMeters: 500 }, kind: "circle" },
    level: "danger",
    zoneId: "draft-1",
  });

  expect(ctx.ui.getState().zoneCreateSerial).toBe(create);
  // The name the first proposal gave is still the draft's.
  expect(ctx.ui.getState().zoneEditSession?.name).toBe("Avalanche path");
  expect(again).toMatchObject({ data: { stepped: true }, ok: true });
});

test("a proposal over an armed edit with no shape opens the draft on it, and says no undo returns from it", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn));
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "edit",
    level: "info",
    mode: "polygon",
    zoneId: "zone-1",
  });
  const saved: Polygon = {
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
  ctx.ui.getState().setZoneSavedGeometry(saved);

  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "danger",
    zoneId: "zone-1",
  });

  expect(result).toMatchObject({ data: { stepped: false }, ok: true });
  expect(result.ok ? result.summary : "").not.toContain("Undo");
  // The edit is compared against the shape its own session was saved with, whether or not the
  // panel is bound to its zone.
  expect(ctx.ui.getState().zoneEditSession).toMatchObject({
    intent: "edit",
    level: "danger",
    savedGeometry: saved,
  });
});

/** A shape a reader draws by hand, which is no shape any proposal of these cases states. */
const drawnByHand: Polygon = {
  coordinates: [
    [
      [8, 47],
      [8.1, 47],
      [8.1, 47.1],
      [8, 47],
    ],
  ],
  type: "Polygon",
};

test("a proposal over a shape the reader drew lands as a step, and an undo gives the reader's draft back whole", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  // The reader opened the create surface, armed a draw by hand and drew a shape.
  await bus.dispatch(ctx, "studio.zone.open", {});
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "info",
    mode: "polygon",
    organizationId: "org-reader",
    zoneId: "reader-draft",
  });
  ctx.ui.getState().pushZoneDraft(drawnByHand);
  const create = ctx.ui.getState().zoneCreateSerial;

  // A computed reach, proposed with the query it came from: a source rides beside a feature.
  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "danger",
    name: "Avalanche path",
    organizationId: "org-agent",
    source: computedSource,
    zoneId: "reader-draft",
  });

  // Every field is the proposal's, and the shape is drawn on the map.
  expect(ctx.ui.getState().zoneEditSession).toMatchObject({
    draft: zoneSpies.polygon,
    intent: "create",
    level: "danger",
    name: "Avalanche path",
    organizationId: "org-agent",
    source: computedSource,
  });
  expect(map.applyZoneDraft).toHaveBeenCalledWith(zoneSpies.polygon);
  expect(ctx.ui.getState().zoneCreateSerial).toBe(create);
  expect(result).toMatchObject({ data: { stepped: true }, ok: true });

  await bus.dispatch(ctx, "studio.zone.editUndo", {});

  expect(ctx.ui.getState().zoneEditSession).toMatchObject({
    draft: drawnByHand,
    level: "info",
    mode: "polygon",
    name: null,
    organizationId: "org-reader",
    source: null,
  });
});

test("a proposal over a draw its reader armed and drew nothing into opens the draft on the reader's fields", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  await bus.dispatch(ctx, "studio.zone.open", {});
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "warning",
    mode: "polygon",
    organizationId: "org-reader",
    zoneId: "reader-draft",
  });

  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "danger",
    name: "Avalanche path",
    zoneId: "reader-draft",
  });

  expect(ctx.ui.getState().zoneEditSession).toMatchObject({
    draft: zoneSpies.polygon,
    level: "danger",
    name: "Avalanche path",
  });
  expect(map.applyZoneDraft).toHaveBeenCalledWith(zoneSpies.polygon);
  expect(result).toMatchObject({ data: { stepped: true }, ok: true });

  await bus.dispatch(ctx, "studio.zone.editUndo", {});

  expect(ctx.ui.getState().zoneEditSession).toMatchObject({
    draft: zoneSpies.polygon,
    level: "warning",
    name: null,
    organizationId: "org-reader",
  });
});

/** secondProposal is a re-proposal of `draft-1` under a shape no other case states. */
const secondProposal = {
  geometry: {
    feature: {
      geometry: {
        coordinates: [
          [
            [7, 46],
            [7.1, 46],
            [7.1, 46.1],
            [7, 46],
          ],
        ],
        type: "Polygon" as const,
      },
      properties: {},
      type: "Feature" as const,
    },
    kind: "feature" as const,
  },
  level: "danger" as const,
  zoneId: "draft-1",
};

test("a re-proposal over a create its reader reshaped lands as one more step, and an undo lands on the reader's reshape", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "danger",
    name: "Avalanche path",
    source: computedSource,
    zoneId: "draft-1",
  });
  // The reader reshapes the proposed draft by hand, which also detaches its query.
  ctx.ui.getState().pushZoneDraft(drawnByHand);
  const create = ctx.ui.getState().zoneCreateSerial;

  const again = await bus.dispatch(ctx, "studio.zone.editPropose", secondProposal);

  const session = ctx.ui.getState().zoneEditSession;
  // The proposal's shape is the draft, drawn on the map, and the reader's reshape is one step
  // behind it with the first proposal behind that.
  expect(session?.draft).toEqual(secondProposal.geometry.feature.geometry);
  expect(session?.past.map((step) => step.geometry)).toEqual([zoneSpies.polygon, drawnByHand]);
  expect(map.applyZoneDraft).toHaveBeenCalledWith(secondProposal.geometry.feature.geometry);
  expect(ctx.ui.getState().zoneCreateSerial).toBe(create);
  expect(again).toMatchObject({ data: { stepped: true }, ok: true });
  expect(again.ok ? again.summary : "").toContain("Undo returns to what stood before it");

  await bus.dispatch(ctx, "studio.zone.editUndo", {});

  expect(ctx.ui.getState().zoneEditSession?.draft).toEqual(drawnByHand);
  expect(map.applyZoneDraft).toHaveBeenLastCalledWith(drawnByHand);
});

test("a proposal over a saved zone its reader reshaped lands as one more step, and an undo lands on the reader's reshape", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  // The reader reshapes the saved zone by hand.
  ctx.ui.getState().pushZoneDraft(drawnByHand);

  const reshape = await bus.dispatch(ctx, "studio.zone.editPropose", {
    ...secondProposal,
    zoneId: "zone-1",
  });

  const session = ctx.ui.getState().zoneEditSession;
  expect(session?.intent).toBe("edit");
  expect(session?.draft).toEqual(secondProposal.geometry.feature.geometry);
  expect(session?.past.map((step) => step.geometry)).toEqual([zoneSpies.polygon, drawnByHand]);
  // The baseline is still the shape the zone is saved with, so the proposal reads unsaved.
  expect(session?.savedGeometry).toEqual(zoneSpies.polygon);
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
  expect(reshape).toMatchObject({ data: { stepped: true }, ok: true });

  await bus.dispatch(ctx, "studio.zone.editUndo", {});

  expect(ctx.ui.getState().zoneEditSession?.draft).toEqual(drawnByHand);
});

test("a proposal over a saved zone its reader has not reshaped is a step back to the shape it is saved with", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn));
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  const saved = ctx.ui.getState().zoneEditSession;

  const reshape = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { circle: { center: [6, 45], radiusMeters: 500 }, kind: "circle" },
    level: "danger",
    zoneId: "zone-1",
  });

  expect(ctx.ui.getState().zoneEditSession?.mode).toBe("circle");
  expect(reshape).toMatchObject({ data: { stepped: true }, ok: true });

  await bus.dispatch(ctx, "studio.zone.editUndo", {});

  expect(ctx.ui.getState().zoneEditSession).toMatchObject({
    draft: zoneSpies.polygon,
    level: saved?.level,
    mode: saved?.mode,
  });
});

test("a proposal that lands as a step carries its own source, and an undo detaches it again", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  ctx.ui.getState().pushZoneDraft(drawnByHand);

  const reshape = await bus.dispatch(ctx, "studio.zone.editPropose", {
    ...secondProposal,
    source: computedSource,
    zoneId: "zone-1",
  });

  const session = ctx.ui.getState().zoneEditSession;
  expect(session?.mode).toBe("polygon");
  expect(session?.source).toEqual(computedSource);
  expect(session?.level).toBe("danger");
  expect(map.applyZoneDraft).toHaveBeenCalledTimes(1);
  expect(reshape).toMatchObject({ data: { stepped: true }, ok: true });

  // Undone, the reader's shape is back as they left it: detached from any query.
  await bus.dispatch(ctx, "studio.zone.editUndo", {});
  expect(ctx.ui.getState().zoneEditSession?.source).toBeNull();
});

test("a proposal that lands as a step is drawn in the mode it came as, and an undo restores the mode of the reader's shape", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  ctx.ui.getState().pushZoneDraft(drawnByHand);

  const reshape = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { circle: { center: [6, 45], radiusMeters: 500 }, kind: "circle" },
    level: "danger",
    zoneId: "zone-1",
  });

  // The session takes the mode of the step, and the shape it landed over keeps its own. The
  // engine that is armed is handed the shape at once, whatever mode it is armed under.
  const session = ctx.ui.getState().zoneEditSession;
  expect(session?.mode).toBe("circle");
  expect(session?.past.map((step) => step.mode)).toEqual(["polygon", "polygon"]);
  expect(map.applyZoneDraft).toHaveBeenCalledTimes(1);
  expect(reshape).toMatchObject({ data: { stepped: true }, ok: true });

  await bus.dispatch(ctx, "studio.zone.editUndo", {});
  expect(ctx.ui.getState().zoneEditSession).toMatchObject({ draft: drawnByHand, mode: "polygon" });

  await bus.dispatch(ctx, "studio.zone.editRedo", {});
  expect(ctx.ui.getState().zoneEditSession?.mode).toBe("circle");
});

test("a create whose step came as another kind is saved under the mode of the shape that is saved", async () => {
  const bus = studioToolBus();
  const isochrone = secondProposal.geometry.feature.geometry;
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => settledDraft(isochrone) });
  const ctx = makeCtx(["authenticated", "editor"], map);
  // The agent proposes a circle, and the reader resizes it by hand.
  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { circle: { center: [6, 45], radiusMeters: 500 }, kind: "circle" },
    level: "danger",
    name: "Closure",
    zoneId: "draft-1",
  });
  ctx.ui.getState().pushZoneDraft(drawnByHand);
  // The agent iterates with an isochrone's polygon and its query, which lands as a step.
  const step = await bus.dispatch(ctx, "studio.zone.editPropose", {
    ...secondProposal,
    source: computedSource,
  });
  expect(step).toMatchObject({ data: { stepped: true }, ok: true });

  await bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "create",
    name: "Closure",
    zoneId: "draft-1",
  });

  // The API takes a source beside the `polygon` mode alone.
  const computed = sentBody(zoneSpies.createZone.mock.calls[0]?.[1]);
  expect(computed.mode).toBe("polygon");
  expect(computed.source).toEqual(computedSource);
});

test("a create undone back to its reader's shape is saved under the mode that shape is drawn in", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => settledDraft(drawnByHand) });
  const ctx = makeCtx(["authenticated", "editor"], map);
  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { circle: { center: [6, 45], radiusMeters: 500 }, kind: "circle" },
    level: "danger",
    name: "Closure",
    zoneId: "draft-1",
  });
  ctx.ui.getState().pushZoneDraft(drawnByHand);
  await bus.dispatch(ctx, "studio.zone.editPropose", { ...secondProposal, source: computedSource });
  await bus.dispatch(ctx, "studio.zone.editUndo", {});

  await bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "create",
    name: "Closure",
    zoneId: "draft-1",
  });

  const drawn = sentBody(zoneSpies.createZone.mock.calls[0]?.[1]);
  expect(drawn.mode).toBe("circle");
  expect(drawn.source).toBeUndefined();
  expect(drawn.geojson).toHaveProperty("geometry", drawnByHand);
});

test("a proposal that lands over an earlier step says an undo returns to what stood before it, which is that step's", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn));
  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "danger",
    name: "Avalanche path",
    zoneId: "draft-1",
  });
  ctx.ui.getState().pushZoneDraft(drawnByHand);
  await bus.dispatch(ctx, "studio.zone.editPropose", secondProposal);
  const thirdShape: Polygon = {
    coordinates: [
      [
        [8, 47],
        [8.1, 47],
        [8.1, 47.1],
        [8, 47],
      ],
    ],
    type: "Polygon",
  };

  const third = await bus.dispatch(ctx, "studio.zone.editPropose", {
    ...secondProposal,
    geometry: {
      feature: { geometry: thirdShape, properties: {}, type: "Feature" },
      kind: "feature",
    },
  });

  expect(third).toMatchObject({ data: { stepped: true }, ok: true });
  const summary = third.ok ? third.summary : "";
  expect(summary).toContain("Undo returns to what stood before it");
  expect(summary).not.toContain("their shape");

  // One undo lands on the second proposal's shape, and the next on the reader's own.
  await bus.dispatch(ctx, "studio.zone.editUndo", {});
  expect(ctx.ui.getState().zoneEditSession?.draft).toEqual(
    secondProposal.geometry.feature.geometry,
  );
  await bus.dispatch(ctx, "studio.zone.editUndo", {});
  expect(ctx.ui.getState().zoneEditSession?.draft).toEqual(drawnByHand);
});

test("a re-proposal over a draft its reader has not touched is one more step, which an undo takes back", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn));
  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "warning",
    zoneId: "draft-1",
  });

  const again = await bus.dispatch(ctx, "studio.zone.editPropose", secondProposal);

  expect(again).toMatchObject({ data: { stepped: true }, ok: true });
  expect(ctx.ui.getState().zoneEditSession?.level).toBe("danger");

  await bus.dispatch(ctx, "studio.zone.editUndo", {});

  expect(ctx.ui.getState().zoneEditSession).toMatchObject({
    draft: zoneSpies.polygon,
    level: "warning",
  });
});

test("a proposal over a reshape its reader undid drops the step that was ahead", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn));
  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "danger",
    zoneId: "draft-1",
  });
  ctx.ui.getState().pushZoneDraft(drawnByHand);
  await bus.dispatch(ctx, "studio.zone.editUndo", {});

  const taken = await bus.dispatch(ctx, "studio.zone.editPropose", secondProposal);

  expect(ctx.ui.getState().zoneEditSession).toMatchObject({
    draft: secondProposal.geometry.feature.geometry,
    future: [],
  });
  expect(taken).toMatchObject({ data: { stepped: true }, ok: true });
});

test("a severity the reader picked over an armed draft is restored by an undo of the proposal over it", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn));
  await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { feature: polygonFeature, kind: "feature" },
    level: "warning",
    zoneId: "draft-1",
  });
  ctx.ui.getState().pushZoneDraft(drawnByHand);
  await bus.dispatch(ctx, "studio.zone.setLevel", { level: "resolved" });

  await bus.dispatch(ctx, "studio.zone.editPropose", secondProposal);
  expect(ctx.ui.getState().zoneEditSession?.level).toBe("danger");

  await bus.dispatch(ctx, "studio.zone.editUndo", {});
  expect(ctx.ui.getState().zoneEditSession).toMatchObject({
    draft: drawnByHand,
    level: "resolved",
  });
});

/**
 * peerHolds writes a collaborator's soft-lock on a zone, as the collaboration session mirrors
 * one.
 */
const peerHolds = (ctx: StudioToolContext, zoneId: string): void => {
  ctx.ui.getState().collabSetLock({ id: zoneId, kind: "zones" }, "zone", zoneId, "peer-1");
};

const computedSource: ZoneSource = {
  activity: "hiking-and-trail",
  kind: "isochrones",
  location: [6, 45],
  range: 1800,
  range_type: "time",
};

test("studio.zone.update is refused while a collaborator is reshaping the zone", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  peerHolds(ctx, "zone-1");

  const result = await bus.dispatch(ctx, "studio.zone.update", {
    level: "danger",
    zoneId: "zone-1",
  });

  expect(result).toEqual({ code: "collab-locked", error: "collab-locked: peer-1", ok: false });
  expect(zoneSpies.updateZone).not.toHaveBeenCalled();
});

test("studio.zone.recompute is refused while a collaborator is reshaping the zone", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.ui.getState().setActiveZone({ ...zoneSpies.canonicalZone, source: computedSource });
  peerHolds(ctx, "zone-1");

  const named = await bus.dispatch(ctx, "studio.zone.recompute", { zoneId: "zone-1" });
  // The open zone is the target when none is named, and is held to the same lock.
  const open = await bus.dispatch(ctx, "studio.zone.recompute", {});

  expect(named).toEqual({ code: "collab-locked", error: "collab-locked: peer-1", ok: false });
  expect(open).toEqual({ code: "collab-locked", error: "collab-locked: peer-1", ok: false });
  expect(zoneSpies.updateZone).not.toHaveBeenCalled();
});

test("studio.zone.delete is refused while a collaborator is reshaping the zone, before anything is asked", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  const confirm = vi.fn(async () => true);
  ctx.confirm = confirm;
  ctx.ui.getState().setActiveZone(zoneSpies.canonicalZone);
  ctx.ui.getState().setOpenContent("zone");
  peerHolds(ctx, "zone-1");

  const result = await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });

  expect(result).toEqual({ code: "collab-locked", error: "collab-locked: peer-1", ok: false });
  // The reader is not asked to confirm a delete that cannot run, and nothing is closed.
  expect(confirm).not.toHaveBeenCalled();
  expect(zoneSpies.deleteZone).not.toHaveBeenCalled();
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-1");
  expect(ctx.ui.getState().openContent).toBe("zone");
});

test("studio.zone.delete is refused when a collaborator takes the zone while the reader is asked", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  // The lock lands while the confirmation is up, after the precondition read none.
  ctx.confirm = vi.fn(async () => {
    peerHolds(ctx, "zone-1");

    return true;
  });

  const result = await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });

  expect(result).toEqual({ code: "collab-locked", error: "collab-locked: peer-1", ok: false });
  expect(zoneSpies.deleteZone).not.toHaveBeenCalled();
});

test("a zone the reader holds themselves, and a zone nobody holds, take an update, a recompute and a delete", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.confirm = vi.fn(async () => true);
  // The local user's own lock is no refusal: the form's save runs beside its own reshape.
  ctx.ui.getState().collabSetLock({ id: "zone-1", kind: "zones" }, "zone", "zone-1", "user-1");
  ctx.ui.getState().setActiveZone({ ...zoneSpies.canonicalZone, source: computedSource });
  zoneSpies.updateZone.mockResolvedValue({ ...zoneSpies.canonicalZone, source: computedSource });

  const updated = await bus.dispatch(ctx, "studio.zone.update", {
    level: "danger",
    zoneId: "zone-1",
  });
  const recomputed = await bus.dispatch(ctx, "studio.zone.recompute", { zoneId: "zone-1" });
  const deleted = await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-2" });

  expect([updated.ok, recomputed.ok, deleted.ok]).toEqual([true, true, true]);
  zoneSpies.updateZone.mockReset();
  zoneSpies.updateZone.mockImplementation(async () => ({
    ...zoneSpies.canonicalZone,
    id: "zone-1",
  }));
});

test("studio.zone.delete of a zone a reshape is armed on, with the panel bound to none, ends that reshape", async () => {
  const bus = studioToolBus();
  const collab = collabSeam();
  const map = createMapClientSpy(vi.fn);
  const ctx = { ...makeCtx(["authenticated", "editor"], map), collab };
  ctx.confirm = vi.fn(async () => true);
  // A proposal's reshape of a saved zone the panel is not bound to: the surface shows the
  // session's zone, and the slot names none.
  ctx.ui
    .getState()
    .beginZoneEdit({ intent: "edit", level: "info", mode: "polygon", zoneId: "zone-1" });
  ctx.ui.getState().setOpenContent("zone");

  const result = await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });

  expect(result.ok).toBe(true);
  // The session, its engine and its lock go with the zone, and the surface that showed it closes.
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
  expect(map.endZoneEdit).toHaveBeenCalledTimes(1);
  expect(collab.releaseLock).toHaveBeenCalledWith({ id: "zone-1", kind: "zone" });
  expect(ctx.ui.getState().openContent).toBeNull();
});

test("studio.zone.delete of another zone leaves a reshape armed on the zone that is shown", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  ctx.confirm = vi.fn(async () => true);
  ctx.ui
    .getState()
    .beginZoneEdit({ intent: "edit", level: "info", mode: "polygon", zoneId: "zone-1" });
  ctx.ui.getState().setOpenContent("zone");

  const result = await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-2" });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("zone-1");
  expect(map.endZoneEdit).not.toHaveBeenCalled();
  expect(ctx.ui.getState().openContent).toBe("zone");
});

test("studio.zone.delete of a zone whose slot outlived its surface clears the slot and closes nothing else", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.url = fakeStudioUrlSeam();
  ctx.confirm = vi.fn(async () => true);
  // The slot still names the zone, and the reader is on another surface by now.
  ctx.ui.getState().setActiveZone(zoneSpies.canonicalZone);
  ctx.ui.getState().setOpenContent("create");

  const result = await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(ctx.ui.getState().openContent).toBe("create");
});

test("studio.zone.create opens nothing over a reader who left the zone surface while its request was out", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  ctx.url = fakeStudioUrlSeam();
  await bus.dispatch(ctx, "studio.zone.open", {});
  const held = heldZone();
  zoneSpies.createZone.mockImplementationOnce(() => held.promise);

  const creating = bus.dispatch(ctx, "studio.zone.create", {
    geojson: polygonFeature,
    level: "warning",
    mode: "polygon",
    name: "Closure",
  });
  await vi.waitFor(() => expect(zoneSpies.createZone).toHaveBeenCalledTimes(1));
  // The reader closes the zone surface while the request is out.
  await bus.dispatch(ctx, "studio.sidenav.back", {});
  expect(ctx.ui.getState().openContent).toBeNull();

  held.settle({ ...zoneSpies.canonicalZone, id: "zone-new" });
  const result = await creating;

  // The zone exists and is named in the answer. The surface the reader left stays closed, and
  // the zone is drawn from its tiles.
  expect(result).toMatchObject({ data: { zoneId: "zone-new" }, ok: true });
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(map.refreshZoneTiles).toHaveBeenCalled();
});

test("studio.zone.create binds nothing over another zone its reader opened while its request was out", async () => {
  const bus = studioToolBus();
  const { reset, tabs } = copilotTabs();
  const ctx = makeCtx(
    ["authenticated", "editor"],
    createMapClientSpy(vi.fn),
    fakeStudioCache(),
    tabs,
  );
  await bus.dispatch(ctx, "studio.zone.open", {});
  const held = heldZone();
  zoneSpies.createZone.mockImplementationOnce(() => held.promise);

  const creating = bus.dispatch(ctx, "studio.zone.create", {
    geojson: polygonFeature,
    level: "warning",
    mode: "polygon",
    name: "Closure",
  });
  await vi.waitFor(() => expect(zoneSpies.createZone).toHaveBeenCalledTimes(1));
  zoneSpies.fetchZone.mockResolvedValueOnce({ ...zoneSpies.canonicalZone, id: "zone-2" });
  await bus.dispatch(ctx, "studio.zone.openForView", { zoneId: "zone-2" });
  reset.mockClear();

  held.settle({ ...zoneSpies.canonicalZone, id: "zone-new" });
  await creating;

  // The zone the reader opened stays the one shown, and its conversation is not reset.
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-2");
  expect(reset).not.toHaveBeenCalled();
});

test("studio.zone.create still binds and opens the zone it made for a reader who stayed", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  const held = heldZone();
  zoneSpies.createZone.mockImplementationOnce(() => held.promise);

  // Dispatched with no surface open, as a host or an agent does: the reader has not moved.
  const creating = bus.dispatch(ctx, "studio.zone.create", {
    geojson: polygonFeature,
    level: "warning",
    mode: "polygon",
    name: "Closure",
  });
  await vi.waitFor(() => expect(zoneSpies.createZone).toHaveBeenCalledTimes(1));
  held.settle({ ...zoneSpies.canonicalZone, id: "zone-new" });
  await creating;

  expect(ctx.ui.getState().activeZone?.id).toBe("zone-new");
  expect(ctx.ui.getState().openContent).toBe("zone");
});

test("studio.zone.update keeps a reshape its reader recorded while a geometry write was out", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  const held = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => held.promise);
  const written: WirePolygon = {
    coordinates: [
      [
        [7, 46],
        [7.1, 46],
        [7.1, 46.1],
        [7, 46],
      ],
    ],
    type: "Polygon",
  };
  const drawnSince: Polygon = {
    coordinates: [
      [
        [8, 47],
        [8.1, 47],
        [8.1, 47.1],
        [8, 47],
      ],
    ],
    type: "Polygon",
  };

  const updating = bus.dispatch(ctx, "studio.zone.update", {
    geojson: { geometry: written, properties: {}, type: "Feature" },
    zoneId: "zone-1",
  });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  // The reader reshapes the armed draft while the write is out.
  ctx.ui.getState().pushZoneDraft(drawnSince);
  held.settle({
    ...zoneSpies.canonicalZone,
    geojson: { geometry: written, properties: {}, type: "Feature" },
    revision: 3,
  });
  await updating;

  // What the reader drew since stays on the map and in the session, unsaved against the shape
  // the write stored.
  expect(ctx.ui.getState().zoneEditSession?.draft).toEqual(drawnSince);
  expect(ctx.ui.getState().zoneEditSession?.savedGeometry).toEqual(written);
  expect(map.applyZoneDraft).not.toHaveBeenCalled();
  expect(selectZoneEditDirty(ctx.ui.getState())).toBe(true);
});

test("studio.zone.recompute keeps a reshape its reader recorded while its write was out", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  const computed = { ...zoneSpies.canonicalZone, source: computedSource };
  ctx.ui.getState().setActiveZone(computed);
  // The reader armed a reshape by hand on the computed zone.
  ctx.ui.getState().beginZoneEdit({
    intent: "edit",
    level: "warning",
    mode: "polygon",
    seedGeometry: zoneSpies.polygon,
    zoneId: "zone-1",
  });
  const held = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => held.promise);
  const drawnSince: Polygon = {
    coordinates: [
      [
        [8, 47],
        [8.1, 47],
        [8.1, 47.1],
        [8, 47],
      ],
    ],
    type: "Polygon",
  };

  const recomputing = bus.dispatch(ctx, "studio.zone.recompute", { zoneId: "zone-1" });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  ctx.ui.getState().pushZoneDraft(drawnSince);
  held.settle({ ...computed, revision: 3 });
  await recomputing;

  expect(ctx.ui.getState().zoneEditSession?.draft).toEqual(drawnSince);
  expect(map.applyZoneDraft).not.toHaveBeenCalled();
});

test("an update's answer that lands after a newer one leaves the newer zone bound", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.ui.getState().setActiveZone(zoneSpies.canonicalZone);
  const older = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => older.promise);
  zoneSpies.updateZone.mockImplementationOnce(async () => ({
    ...zoneSpies.canonicalZone,
    name: "Second name",
    revision: 4,
  }));

  const first = bus.dispatch(ctx, "studio.zone.update", { name: "First name", zoneId: "zone-1" });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.zone.update", { name: "Second name", zoneId: "zone-1" });
  older.settle({ ...zoneSpies.canonicalZone, name: "First name", revision: 3 });
  await first;

  expect(ctx.ui.getState().activeZone).toMatchObject({ name: "Second name", revision: 4 });
});

test("an update's answer that lands after a newer one leaves the newer zone in the cache", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn), cache);
  ctx.ui.getState().setActiveZone(zoneSpies.canonicalZone);
  const older = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => older.promise);
  zoneSpies.updateZone.mockImplementationOnce(async () => ({
    ...zoneSpies.canonicalZone,
    name: "Second name",
    revision: 4,
  }));

  const first = bus.dispatch(ctx, "studio.zone.update", { name: "First name", zoneId: "zone-1" });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.zone.update", { name: "Second name", zoneId: "zone-1" });
  older.settle({ ...zoneSpies.canonicalZone, name: "First name", revision: 3 });
  const stale = await first;

  // The entry a re-open reads is the newer write's, as the bound zone is.
  expect(cache.get({ id: "zone-1", kind: "zone" })).toMatchObject({
    name: "Second name",
    revision: 4,
  });
  expect(ctx.ui.getState().activeZone).toMatchObject({ name: "Second name", revision: 4 });
  expect(stale.ok ? stale.summary : "").toContain("A newer write of it answered first.");
});

test("an update's answer older than the cached zone is not written over it, with no zone bound", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn), cache);
  // No panel shows the zone, so the entry alone tells which answer is the newer.
  const older = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => older.promise);
  zoneSpies.updateZone.mockImplementationOnce(async () => ({
    ...zoneSpies.canonicalZone,
    name: "Second name",
    revision: 4,
  }));

  const first = bus.dispatch(ctx, "studio.zone.update", { name: "First name", zoneId: "zone-1" });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.zone.update", { name: "Second name", zoneId: "zone-1" });
  older.settle({ ...zoneSpies.canonicalZone, name: "First name", revision: 3 });
  await first;

  expect(cache.get({ id: "zone-1", kind: "zone" })).toMatchObject({
    name: "Second name",
    revision: 4,
  });
  expect(ctx.ui.getState().activeZone).toBeNull();
});

test("a recompute's answer that lands after a newer write leaves the newer zone bound and in the cache", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map, cache);
  const computed = { ...zoneSpies.canonicalZone, source: computedSource };
  ctx.ui.getState().setActiveZone(computed);
  const older = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => older.promise);
  zoneSpies.updateZone.mockImplementationOnce(async () => ({
    ...computed,
    name: "Second name",
    revision: 4,
  }));

  const recomputing = bus.dispatch(ctx, "studio.zone.recompute", { zoneId: "zone-1" });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.zone.update", { name: "Second name", zoneId: "zone-1" });
  older.settle({ ...computed, revision: 3 });
  const stale = await recomputing;

  expect(cache.get({ id: "zone-1", kind: "zone" })).toMatchObject({
    name: "Second name",
    revision: 4,
  });
  expect(ctx.ui.getState().activeZone).toMatchObject({ name: "Second name", revision: 4 });
  expect(stale.ok ? stale.summary : "").toContain("A newer write of it answered first.");
  // A name changes nothing the tiles paint. The overtaken recompute changed the shape on the
  // server, so it asks for the tiles, once.
  expect(map.refreshZoneTiles).toHaveBeenCalledTimes(1);
});

// Two writes of one zone are out at once. The server applies the first, which changes what the
// map paints, then a rename, and the rename's answer lands first. The first write's answer is
// then stale, and the write the server made is drawn all the same, from the zone that stands.

test("a recompute a rename overtook is still drawn: the tiles are asked for again", async () => {
  const bus = studioToolBus();
  const { ctx, map } = armedZoneCtx("zone-1");
  const computed = { ...zoneSpies.canonicalZone, source: sourceFixture };
  const recomputed: Zone["geojson"] = {
    geometry: recomputedPolygon,
    properties: {},
    type: "Feature",
  };
  const older = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => older.promise);
  // The rename is applied after the recompute, so its answer carries the recomputed shape.
  zoneSpies.updateZone.mockImplementationOnce(async () => ({
    ...computed,
    geojson: recomputed,
    name: "Second name",
    revision: 4,
  }));

  const recomputing = bus.dispatch(ctx, "studio.zone.recompute", { zoneId: "zone-1" });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.zone.update", { name: "Second name", zoneId: "zone-1" });
  older.settle({ ...computed, geojson: recomputed, revision: 3 });
  const result = await recomputing;

  expect(result.ok ? result.summary : "").toContain("A newer write of it answered first.");
  // The server holds a recomputed shape, and the tiles at the current camera are the old one's.
  expect(map.refreshZoneTiles).toHaveBeenCalledTimes(1);
});

test("a recompute a rename overtook reaches the armed draft nobody reshaped", async () => {
  const bus = studioToolBus();
  const { ctx } = armedZoneCtx("zone-1");
  const computed = { ...zoneSpies.canonicalZone, source: sourceFixture };
  const recomputed: Zone["geojson"] = {
    geometry: recomputedPolygon,
    properties: {},
    type: "Feature",
  };
  const older = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => older.promise);
  zoneSpies.updateZone.mockImplementationOnce(async () => ({
    ...computed,
    geojson: recomputed,
    name: "Second name",
    revision: 4,
  }));

  const recomputing = bus.dispatch(ctx, "studio.zone.recompute", { zoneId: "zone-1" });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.zone.update", { name: "Second name", zoneId: "zone-1" });
  older.settle({ ...computed, geojson: recomputed, revision: 3 });
  await recomputing;

  // The zone opens into edit mode, so the armed draft is what the reader sees of its shape, and
  // its baseline is what a reshape is compared with.
  expect(ctx.ui.getState().activeZone?.geojson?.geometry).toEqual(recomputedPolygon);
  expect(ctx.ui.getState().zoneEditSession?.draft).toEqual(recomputedPolygon);
  expect(ctx.ui.getState().zoneEditSession?.savedGeometry).toEqual(recomputedPolygon);
});

test("a reshape sent through studio.zone.update that a rename overtook still asks for the tiles again", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  ctx.ui.getState().setActiveZone(zoneSpies.canonicalZone);
  const reshaped: Zone["geojson"] = {
    geometry: recomputedPolygon,
    properties: {},
    type: "Feature",
  };
  const older = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => older.promise);
  zoneSpies.updateZone.mockImplementationOnce(async () => ({
    ...zoneSpies.canonicalZone,
    geojson: reshaped,
    name: "Second name",
    revision: 4,
  }));

  const reshaping = bus.dispatch(ctx, "studio.zone.update", {
    geojson: { geometry: recomputedPolygon, properties: {}, type: "Feature" },
    zoneId: "zone-1",
  });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.zone.update", { name: "Second name", zoneId: "zone-1" });
  older.settle({ ...zoneSpies.canonicalZone, geojson: reshaped, revision: 3 });
  const result = await reshaping;

  expect(result.ok ? result.summary : "").toContain("A newer write of it answered first.");
  expect(map.refreshZoneTiles).toHaveBeenCalledTimes(1);
});

test("a severity sent through studio.zone.update that a rename overtook still asks for the tiles again", async () => {
  const bus = studioToolBus();
  const { ctx, map } = armedZoneCtx("zone-1");
  const older = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => older.promise);
  zoneSpies.updateZone.mockImplementationOnce(async () => ({
    ...zoneSpies.canonicalZone,
    level: "danger",
    name: "Second name",
    revision: 4,
  }));

  const recolouring = bus.dispatch(ctx, "studio.zone.update", {
    level: "danger",
    zoneId: "zone-1",
  });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.zone.update", { name: "Second name", zoneId: "zone-1" });
  older.settle({ ...zoneSpies.canonicalZone, level: "danger", revision: 3 });
  const result = await recolouring;

  expect(result.ok ? result.summary : "").toContain("A newer write of it answered first.");
  // The tiles paint a zone in its severity's colour, and the colour on the server changed. The
  // armed session reads the severity of the zone that stands.
  expect(map.refreshZoneTiles).toHaveBeenCalledTimes(1);
  expect(ctx.ui.getState().zoneEditSession?.level).toBe("danger");
});

test("an answer older than the bound zone is written to neither copy, with the cache holding no entry", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn), cache);
  // An open bound the zone at revision 4, and the cache never held it.
  ctx.ui.getState().setActiveZone({ ...zoneSpies.canonicalZone, name: "Second name", revision: 4 });
  zoneSpies.updateZone.mockResolvedValueOnce({
    ...zoneSpies.canonicalZone,
    name: "First name",
    revision: 3,
  });

  const stale = await bus.dispatch(ctx, "studio.zone.update", {
    name: "First name",
    zoneId: "zone-1",
  });

  expect(ctx.ui.getState().activeZone).toMatchObject({ name: "Second name", revision: 4 });
  expect(cache.get({ id: "zone-1", kind: "zone" })).toBeUndefined();
  expect(stale.ok ? stale.summary : "").toContain("A newer write of it answered first.");
});

test("an update's and a recompute's answer no older than what is held is written to the cache and the panel", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn), cache);
  const computed = { ...zoneSpies.canonicalZone, source: computedSource };
  ctx.ui.getState().setActiveZone(computed);
  cache.seed({ id: "zone-1", kind: "zone" }, computed);

  zoneSpies.updateZone.mockResolvedValueOnce({ ...computed, name: "Renamed", revision: 3 });
  await bus.dispatch(ctx, "studio.zone.update", { name: "Renamed", zoneId: "zone-1" });

  expect(cache.get({ id: "zone-1", kind: "zone" })).toMatchObject({ revision: 3 });
  expect(ctx.ui.getState().activeZone).toMatchObject({ name: "Renamed", revision: 3 });

  // The same revision again is no older: a write that changed nothing still answers the zone.
  zoneSpies.updateZone.mockResolvedValueOnce({ ...computed, name: "Recomputed", revision: 3 });
  await bus.dispatch(ctx, "studio.zone.recompute", { zoneId: "zone-1" });

  expect(cache.get({ id: "zone-1", kind: "zone" })).toMatchObject({ name: "Recomputed" });
  expect(ctx.ui.getState().activeZone).toMatchObject({ name: "Recomputed", revision: 3 });
});

test("studio.zone.create opens the zone it made for a reader who stayed on a zone written again meanwhile", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.ui.getState().setActiveZone(zoneSpies.canonicalZone);
  ctx.ui.getState().setOpenContent("zone");
  const held = heldZone();
  zoneSpies.createZone.mockImplementationOnce(() => held.promise);

  const creating = bus.dispatch(ctx, "studio.zone.create", {
    geojson: polygonFeature,
    level: "warning",
    mode: "polygon",
    name: "Closure",
  });
  await vi.waitFor(() => expect(zoneSpies.createZone).toHaveBeenCalledTimes(1));
  // The zone the reader is on is written again, by an update's answer or a collaborator: the
  // slot holds another object for the same zone, and the reader has not moved.
  ctx.ui.getState().setActiveZone({ ...zoneSpies.canonicalZone, description: "theirs" });
  held.settle({ ...zoneSpies.canonicalZone, id: "zone-new" });
  const result = await creating;

  expect(result.ok ? result.summary : "").not.toContain("moved on");
  expect(ctx.ui.getState().activeZone?.id).toBe("zone-new");
  expect(ctx.ui.getState().openContent).toBe("zone");
});

test("studio.zone.delete answers the delete the server made when the cache's eviction throws, and asks for the tiles again", async () => {
  const bus = studioToolBus();
  const recorder = fakeStudioCache();
  const cache: StudioCache = {
    evict: () => {
      throw new Error("the entry could not be removed");
    },
    get: recorder.get,
    invalidate: recorder.invalidate,
    set: recorder.set,
  };
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map, cache);
  ctx.confirm = vi.fn(async () => true);

  const result = await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });

  // The zone is gone on the server. Reported as a failure, the reader would be offered a delete
  // of a zone that no longer exists, over a map that still draws it.
  expect(result).toMatchObject({ ok: true });
  expect(zoneSpies.deleteZone).toHaveBeenCalledTimes(1);
  expect(map.refreshZoneTiles).toHaveBeenCalledTimes(1);
});

/** squareWestOf is a closed square ring five degrees wide, from the given western longitude. */
const squareWestOf = (west: number): Polygon => ({
  coordinates: [
    [
      [west, -17],
      [west + 5, -17],
      [west + 5, -16],
      [west, -16],
      [west, -17],
    ],
  ],
  type: "Polygon",
});

test("studio.zone.editCommit of a create sends a ring the editor answers whole past 180 inside the range, and settles on it", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => settledDraft(squareWestOf(184)) });
  const ctx = makeCtx(["authenticated", "editor"], map);

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "warning",
    mode: "polygon",
    zoneId: "draft-1",
  });
  const result = await bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "create",
    name: "Closure",
    zoneId: "draft-1",
  });

  expect(result.ok).toBe(true);
  expect(sentBody(zoneSpies.createZone.mock.calls[0]?.[1]).geojson).toHaveProperty(
    "geometry",
    squareWestOf(-176),
  );
  expect(ctx.ui.getState().zoneEditSession?.draft).toEqual(squareWestOf(-176));
  expect(ctx.ui.getState().zoneEditSession?.savedGeometry).toEqual(squareWestOf(-176));
  expect(selectZoneEditDirty(ctx.ui.getState())).toBe(false);
});

test("studio.zone.editCommit of a reshape sends a ring the editor answers whole below -180 inside the range", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => settledDraft(squareWestOf(-189)) });
  const ctx = makeCtx(["authenticated", "editor"], map);

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "edit",
    level: "warning",
    mode: "polygon",
    seedGeometry: zoneSpies.polygon,
    zoneId: "zone-1",
  });
  // The reshape the map reports, recorded as the editing hook records it: inside the range.
  ctx.ui.getState().pushZoneDraft(squareWestOf(171));
  const result = await bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "edit",
    zoneId: "zone-1",
  });

  expect(result.ok).toBe(true);
  expect(sentBody(zoneSpies.updateZone.mock.calls[0]?.[2]).geojson).toHaveProperty(
    "geometry",
    squareWestOf(171),
  );
  expect(ctx.ui.getState().zoneEditSession?.savedGeometry).toEqual(squareWestOf(171));
});

test("studio.zone.editCommit sends a ring astride the antimeridian as the editor answers it", async () => {
  const bus = studioToolBus();
  const astride = squareWestOf(178);
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => settledDraft(astride) });
  const ctx = makeCtx(["authenticated", "editor"], map);

  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "warning",
    mode: "polygon",
    zoneId: "draft-1",
  });
  await bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "create",
    name: "Closure",
    zoneId: "draft-1",
  });

  expect(sentBody(zoneSpies.createZone.mock.calls[0]?.[1]).geojson).toHaveProperty(
    "geometry",
    astride,
  );
});

test("studio.zone.editPropose refuses a circle whose reach holds a pole with invalid-input, the pole named, and arms nothing", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);

  const result = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: { circle: { center: [20, 89.973], radiusMeters: 5_000 }, kind: "circle" },
    level: "danger",
    zoneId: "draft-1",
  });

  expect(result).toMatchObject({ code: "invalid-input", ok: false });
  expect(result.ok ? "" : result.error).toContain("North Pole");
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
  expect(map.applyZoneDraft).not.toHaveBeenCalled();
});

test("studio.zone.editPropose refuses a circle whose center is out of range for its center alone, and names no pole", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn));

  const swapped = await bus.dispatch(ctx, "studio.zone.editPropose", {
    // Sydney with its coordinates swapped: latitude first.
    geometry: { circle: { center: [-33.87, 151.2], radiusMeters: 500 }, kind: "circle" },
    level: "danger",
    zoneId: "draft-1",
  });

  expect(swapped).toMatchObject({ code: "invalid-input", ok: false });
  const sentence = swapped.ok ? "" : swapped.error;
  expect(sentence).toContain("geometry.circle.center.1");
  expect(sentence).not.toContain("Pole");
  expect(sentence).not.toContain("radiusMeters");
});

test("studio.zone.editPropose refuses a sector and a sensor whose reach holds a pole, and takes a sector that looks away from it", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  const center: [number, number] = [20, -89.973];

  const sector = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: {
      kind: "sector",
      sector: { bearingEnd: 225, bearingStart: 135, center, radiusMeters: 5_000 },
    },
    level: "danger",
    zoneId: "draft-1",
  });
  const sensor = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: {
      kind: "sensor",
      sensor: {
        bearingEnd: 225,
        bearingStart: 135,
        center,
        innerRadiusMeters: 1_000,
        outerRadiusMeters: 5_000,
      },
    },
    level: "danger",
    zoneId: "draft-1",
  });
  const away = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: {
      kind: "sector",
      sector: { bearingEnd: 45, bearingStart: 315, center, radiusMeters: 5_000 },
    },
    level: "danger",
    zoneId: "draft-1",
  });

  expect(sector).toMatchObject({ code: "invalid-input", ok: false });
  expect(sector.ok ? "" : sector.error).toContain("South Pole");
  expect(sensor).toMatchObject({ code: "invalid-input", ok: false });
  expect(sensor.ok ? "" : sensor.error).toContain("South Pole");
  expect(away.ok).toBe(true);
});

test("studio.zone.update and studio.zone.recompute answer `overtaken` false for a write that stands", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  const computed = { ...zoneSpies.canonicalZone, source: computedSource };
  ctx.ui.getState().setActiveZone(computed);
  // Each write answers the computed zone, so the recompute finds its query on the zone bound.
  zoneSpies.updateZone.mockResolvedValueOnce(computed).mockResolvedValueOnce(computed);

  const updated = await bus.dispatch(ctx, "studio.zone.update", {
    name: "Second name",
    zoneId: "zone-1",
  });
  const recomputed = await bus.dispatch(ctx, "studio.zone.recompute", { zoneId: "zone-1" });

  expect(updated).toMatchObject({ data: { overtaken: false }, ok: true });
  expect(recomputed).toMatchObject({ data: { overtaken: false }, ok: true });
});

test("studio.zone.update answers `overtaken` true for an answer a newer write overtook", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.ui.getState().setActiveZone(zoneSpies.canonicalZone);
  const older = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => older.promise);
  zoneSpies.updateZone.mockImplementationOnce(async () => ({
    ...zoneSpies.canonicalZone,
    name: "Second name",
    revision: 4,
  }));

  const first = bus.dispatch(ctx, "studio.zone.update", { name: "First name", zoneId: "zone-1" });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  const newer = await bus.dispatch(ctx, "studio.zone.update", {
    name: "Second name",
    zoneId: "zone-1",
  });
  older.settle({ ...zoneSpies.canonicalZone, name: "First name", revision: 3 });
  const stale = await first;

  expect(newer).toMatchObject({ data: { overtaken: false }, ok: true });
  expect(stale).toMatchObject({ data: { overtaken: true }, ok: true });
});

test("studio.zone.recompute answers `overtaken` true for an answer a newer write overtook", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.ui.getState().setActiveZone({ ...zoneSpies.canonicalZone, source: computedSource });
  const older = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => older.promise);
  zoneSpies.updateZone.mockImplementationOnce(async () => ({
    ...zoneSpies.canonicalZone,
    name: "Renamed",
    revision: 4,
    source: computedSource,
  }));

  const recomputing = bus.dispatch(ctx, "studio.zone.recompute", { zoneId: "zone-1" });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.zone.update", { name: "Renamed", zoneId: "zone-1" });
  older.settle({ ...zoneSpies.canonicalZone, revision: 3, source: computedSource });
  const stale = await recomputing;

  expect(stale).toMatchObject({ data: { overtaken: true }, ok: true });
});

test("studio.zone.create answers `opened` true where it bound and opened the zone, and false for a reader who moved on", async () => {
  const bus = studioToolBus();
  const stayedCtx = makeCtx();
  const stayed = await bus.dispatch(stayedCtx, "studio.zone.create", {
    geojson: polygonFeature,
    level: "warning",
    mode: "polygon",
    name: "Closure",
  });

  const movedCtx = makeCtx();
  await bus.dispatch(movedCtx, "studio.zone.open", {});
  const held = heldZone();
  zoneSpies.createZone.mockImplementationOnce(() => held.promise);
  const creating = bus.dispatch(movedCtx, "studio.zone.create", {
    geojson: polygonFeature,
    level: "warning",
    mode: "polygon",
    name: "Closure",
  });
  await vi.waitFor(() => expect(zoneSpies.createZone).toHaveBeenCalledTimes(2));
  // The reader closes the zone surface while the request is out.
  movedCtx.ui.getState().setOpenContent(null);
  held.settle({ ...zoneSpies.canonicalZone, id: "zone-new" });
  const moved = await creating;

  expect(stayed).toMatchObject({ data: { opened: true, zoneId: "zone-new" }, ok: true });
  expect(stayedCtx.ui.getState().activeZone?.id).toBe("zone-new");
  expect(moved).toMatchObject({ data: { opened: false, zoneId: "zone-new" }, ok: true });
  expect(movedCtx.ui.getState().activeZone).toBeNull();
});

test("studio.zone.create behind a staged import saves the zone and leaves the import surface and its draft on screen", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().setImportDraft({ activityId: null, segments: [], waypoints: [] });
  ctx.ui.getState().setOpenContent("import");
  const session = ctx.ui.getState().importSession;

  const result = await bus.dispatch(ctx, "studio.zone.create", {
    geojson: polygonFeature,
    level: "warning",
    mode: "polygon",
    name: "Closure",
  });

  expect(result).toMatchObject({ data: { opened: false, zoneId: "zone-new" }, ok: true });
  expect(ctx.ui.getState().openContent).toBe("import");
  expect(ctx.ui.getState().importSession).toBe(session);
  expect(ctx.ui.getState().activeZone).toBeNull();
});

test("studio.zone.delete marks the zone's own entry, every zone listing, every collection listing and every collection's zones stale, as a collaborator's delete of it does", async () => {
  const bus = studioToolBus();
  const recorder = fakeStudioCache();
  recorder.seed({ id: "zone-1", kind: "zone" }, zoneSpies.canonicalZone);
  // A cache that states no `evict` is told through `invalidate` alone.
  const cache: StudioCache = {
    get: recorder.get,
    invalidate: recorder.invalidate,
    set: recorder.set,
  };
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn), cache);
  ctx.confirm = vi.fn(async () => true);

  zoneSpies.deleteZone.mockRejectedValueOnce(new Error("refused"));
  await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });
  // A refused delete marked nothing: the zone still exists.
  expect(recorder.invalidated).toEqual([]);

  const deleted = await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });

  expect(deleted.ok).toBe(true);
  // The collections that held it count one fewer, and every collection listing serves those
  // counts whatever it was filtered by, so the families go rather than the zone's own filter.
  expect(recorder.invalidated).toEqual([
    { id: "zone-1", kind: "zone" },
    { kind: "zones" },
    { kind: "collections" },
    { kind: "collectionZones" },
  ]);

  // The local delete and a collaborator's mark the same entries stale.
  const remote = fakeStudioCache();
  await bus.dispatch(makeCtx(undefined, undefined, remote), "studio.collab.change.apply", {
    action: "deleted",
    id: "zone-1",
    itineraryId: null,
    kind: "zone",
  });
  expect(remote.invalidated).toEqual(recorder.invalidated);
});

test("studio.zone.delete answers the delete the server made when the cache fails to mark its entries stale", async () => {
  const bus = studioToolBus();
  const recorder = fakeStudioCache();
  const cache: StudioCache = {
    evict: recorder.evict,
    get: recorder.get,
    invalidate: async () => {
      throw new Error("the read that followed failed");
    },
    set: recorder.set,
  };
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map, cache);
  ctx.confirm = vi.fn(async () => true);

  const result = await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });

  expect(result).toMatchObject({ ok: true });
  expect(map.refreshZoneTiles).toHaveBeenCalledTimes(1);
});

test("an update's answer that lands after the zone was deleted is written to neither copy, and says it was overtaken", async () => {
  const bus = studioToolBus();
  const recorder = fakeStudioCache();
  recorder.seed({ id: "zone-1", kind: "zone" }, zoneSpies.canonicalZone);
  // No `evict`: what the delete leaves in the cache is what an answer could be compared with.
  const cache: StudioCache = {
    get: recorder.get,
    invalidate: recorder.invalidate,
    set: recorder.set,
  };
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map, cache);
  ctx.confirm = vi.fn(async () => true);
  const older = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => older.promise);

  const updating = bus.dispatch(ctx, "studio.zone.update", {
    level: "danger",
    name: "First name",
    zoneId: "zone-1",
  });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });
  older.settle({ ...zoneSpies.canonicalZone, name: "First name", revision: 3 });
  const stale = await updating;

  // The zone is gone: its answer is no zone to cache, to bind or to draw.
  expect(recorder.written).toEqual([]);
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(stale).toMatchObject({ data: { overtaken: true }, ok: true });
  expect(stale.ok ? stale.summary : "").toContain("deleted");
});

test("a recompute's answer that lands after the zone was deleted is written to neither copy", async () => {
  const bus = studioToolBus();
  const recorder = fakeStudioCache();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map, recorder);
  ctx.confirm = vi.fn(async () => true);
  ctx.ui.getState().setActiveZone({ ...zoneSpies.canonicalZone, source: computedSource });
  const older = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => older.promise);

  const recomputing = bus.dispatch(ctx, "studio.zone.recompute", { zoneId: "zone-1" });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.zone.delete", { zoneId: "zone-1" });
  older.settle({ ...zoneSpies.canonicalZone, revision: 3, source: computedSource });
  const stale = await recomputing;

  expect(recorder.written).toEqual([]);
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(stale).toMatchObject({ data: { overtaken: true }, ok: true });
});

test("studio.zone.editCommit of a reshape whose answer a newer write overtook leaves the newer zone bound and cached", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => settledDraft(zoneSpies.polygon) });
  const ctx = makeCtx(["authenticated", "editor"], map, cache);
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  const older = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => older.promise);
  zoneSpies.updateZone.mockImplementationOnce(async () => ({
    ...zoneSpies.canonicalZone,
    name: "Second name",
    revision: 4,
  }));

  const committing = bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "edit",
    name: "First name",
    zoneId: "zone-1",
  });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.zone.update", { name: "Second name", zoneId: "zone-1" });
  older.settle({ ...zoneSpies.canonicalZone, name: "First name", revision: 3 });
  const committed = await committing;

  expect(committed.ok).toBe(true);
  expect(ctx.ui.getState().activeZone).toMatchObject({ name: "Second name", revision: 4 });
  expect(cache.get({ id: "zone-1", kind: "zone" })).toMatchObject({
    name: "Second name",
    revision: 4,
  });
});

test("studio.zone.editCommit of a reshape a newer shape overtook takes the newer zone's shape as its baseline", async () => {
  const bus = studioToolBus();
  const cache = fakeStudioCache();
  const map = createMapClientSpy(vi.fn, { getZoneDraft: () => settledDraft(zoneSpies.polygon) });
  const ctx = makeCtx(["authenticated", "editor"], map, cache);
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  const newerShape: WirePolygon = {
    coordinates: [
      [
        [9, 48],
        [9.1, 48],
        [9.1, 48.1],
        [9, 48],
      ],
    ],
    type: "Polygon",
  };
  const older = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => older.promise);
  zoneSpies.updateZone.mockImplementationOnce(async () => ({
    ...zoneSpies.canonicalZone,
    geojson: { geometry: newerShape, properties: {}, type: "Feature" },
    revision: 4,
  }));

  const committing = bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "edit",
    zoneId: "zone-1",
  });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  // A newer write that carries a shape of its own answers first.
  await bus.dispatch(ctx, "studio.zone.update", {
    geojson: { geometry: newerShape, properties: {}, type: "Feature" },
    zoneId: "zone-1",
  });
  older.settle({ ...zoneSpies.canonicalZone, revision: 3 });
  await committing;

  // The zone holds the newer write's shape, so that is what the draft is compared against.
  expect(ctx.ui.getState().zoneEditSession?.savedGeometry).toEqual(newerShape);
});

test("an update's answer that lands after a collaborator deleted the zone is written to neither copy", async () => {
  const bus = studioToolBus();
  const recorder = fakeStudioCache();
  recorder.seed({ id: "zone-1", kind: "zone" }, zoneSpies.canonicalZone);
  // No `evict`: the deleted zone's entry stands, marked stale, for an answer to be compared with.
  const cache: StudioCache = {
    get: recorder.get,
    invalidate: recorder.invalidate,
    set: recorder.set,
  };
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn), cache);
  const older = heldZone();
  zoneSpies.updateZone.mockImplementationOnce(() => older.promise);

  const updating = bus.dispatch(ctx, "studio.zone.update", {
    name: "First name",
    zoneId: "zone-1",
  });
  await vi.waitFor(() => expect(zoneSpies.updateZone).toHaveBeenCalledTimes(1));
  await bus.dispatch(ctx, "studio.collab.change.apply", {
    action: "deleted",
    id: "zone-1",
    itineraryId: null,
    kind: "zone",
  });
  older.settle({ ...zoneSpies.canonicalZone, name: "First name", revision: 3 });
  const stale = await updating;

  expect(recorder.written).toEqual([]);
  expect(stale).toMatchObject({ data: { overtaken: true }, ok: true });
});

test("a step equal to the saved shape leaves the reader's reshape on the history for the proposal after it", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  // The reader reshapes the saved zone by hand.
  ctx.ui.getState().pushZoneDraft(drawnByHand);

  // A proposal of the shape the zone is saved with: the draft equals its baseline again.
  const back = await bus.dispatch(ctx, "studio.zone.editPropose", {
    geometry: {
      feature: { geometry: zoneSpies.polygon, properties: {}, type: "Feature" as const },
      kind: "feature" as const,
    },
    level: "danger" as const,
    zoneId: "zone-1",
  });
  expect(back).toMatchObject({ data: { stepped: true }, ok: true });

  const next = await bus.dispatch(ctx, "studio.zone.editPropose", {
    ...secondProposal,
    zoneId: "zone-1",
  });

  // The proposal after it is one more step, and an undo still reaches the reader's reshape.
  expect(next).toMatchObject({ data: { stepped: true }, ok: true });
  expect(ctx.ui.getState().zoneEditSession?.past.map((step) => step.geometry)).toContainEqual(
    drawnByHand,
  );
});

test("a step equal to a create's seed leaves the reader's reshape on the history for the proposal after it", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(["authenticated", "editor"], map);
  const first = {
    geometry: { feature: polygonFeature, kind: "feature" as const },
    level: "danger" as const,
    name: "Avalanche path",
    zoneId: "draft-1",
  };
  await bus.dispatch(ctx, "studio.zone.editPropose", first);
  ctx.ui.getState().pushZoneDraft(drawnByHand);

  // The same proposal again, as a model that repeats its call sends it.
  const again = await bus.dispatch(ctx, "studio.zone.editPropose", first);
  expect(again).toMatchObject({ data: { stepped: true }, ok: true });

  const next = await bus.dispatch(ctx, "studio.zone.editPropose", secondProposal);

  expect(next).toMatchObject({ data: { stepped: true }, ok: true });
  expect(ctx.ui.getState().zoneEditSession?.past.map((step) => step.geometry)).toContainEqual(
    drawnByHand,
  );
});

test.each([
  ["a circle", { circle: { center: [6, 45], radiusMeters: 500 }, kind: "circle" }],
  [
    "a sector",
    {
      kind: "sector",
      sector: { bearingEnd: 90, bearingStart: 0, center: [6, 45], radiusMeters: 500 },
    },
  ],
  [
    "a sensor",
    {
      kind: "sensor",
      sensor: {
        bearingEnd: 120,
        bearingStart: 60,
        center: [6, 45],
        innerRadiusMeters: 400,
        outerRadiusMeters: 1000,
      },
    },
  ],
] as const)(
  "studio.zone.editPropose refuses a source beside %s, which the API saves as no polygon",
  async (_title, geometry) => {
    const bus = studioToolBus();
    const map = createMapClientSpy(vi.fn);
    const ctx = makeCtx(["authenticated", "editor"], map);

    const proposed = await bus.dispatchUnsafe(ctx, "studio.zone.editPropose", {
      geometry,
      level: "danger",
      name: "Closure",
      source: computedSource,
      zoneId: "draft-1",
    });

    // A zone saved beside a source is a polygon, and a create in any other mode is a 400: the
    // proposal is refused where it is made, with the member that does not fit.
    expect(proposed).toMatchObject({ code: "invalid-input", ok: false });
    expect(proposed.ok ? "" : proposed.error).toContain("source");
    expect(ctx.ui.getState().zoneEditSession).toBeNull();
    expect(map.applyZoneDraft).not.toHaveBeenCalled();
  },
);

test("studio.zone.editPropose takes a source beside a ready feature, and a parametric shape with none", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(["authenticated", "editor"], createMapClientSpy(vi.fn));

  expect(
    await bus.dispatch(ctx, "studio.zone.editPropose", {
      geometry: { feature: polygonFeature, kind: "feature" },
      level: "danger",
      name: "Reach",
      source: computedSource,
      zoneId: "draft-1",
    }),
  ).toMatchObject({ ok: true });
  expect(ctx.ui.getState().zoneEditSession?.source).toEqual(computedSource);

  await bus.dispatch(ctx, "studio.zone.editCancel", {});
  expect(
    await bus.dispatch(ctx, "studio.zone.editPropose", {
      geometry: { circle: { center: [6, 45], radiusMeters: 500 }, kind: "circle" },
      level: "danger",
      name: "Closure",
      zoneId: "draft-2",
    }),
  ).toMatchObject({ ok: true });
  expect(ctx.ui.getState().zoneEditSession).toMatchObject({ mode: "circle", source: null });
});

/**
 * withMapUnmountedBy makes `ctx.map` a live read, as a host's context is, and answers the
 * function that unmounts it.
 */
const withMapUnmountedBy = (ctx: StudioToolContext): (() => void) => {
  let map = ctx.map;
  Object.defineProperty(ctx, "map", { get: () => map });

  return () => {
    map = null;
  };
};

test("studio.zone.editCommit keeps the zone it created and files it when the map unmounts while the write is out", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(
    ["authenticated", "editor"],
    createMapClientSpy(vi.fn, { getZoneDraft: () => settledDraft(zoneSpies.polygon) }),
  );
  const unmount = withMapUnmountedBy(ctx);
  zoneSpies.createZone.mockImplementationOnce(async () => {
    unmount();

    return { ...zoneSpies.canonicalZone, id: "zone-new" };
  });
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "info",
    mode: "polygon",
    zoneId: "draft-1",
  });

  // The reader leaves the session while the create is out, so no draft covers what it made.
  const pending = bus.dispatch(ctx, "studio.zone.editCommit", {
    collectionIds: ["col-1"],
    intent: "create",
    name: "Closure",
    zoneId: "draft-1",
  });
  ctx.ui.getState().cancelZoneEdit();
  const result = await pending;

  expect(result).toMatchObject({ data: { failedCollectionIds: [], zoneId: "zone-new" }, ok: true });
  expect(zoneSpies.addZoneToCollection).toHaveBeenCalledWith(expect.anything(), "col-1", [
    "zone-new",
  ]);
});

test("studio.zone.editCommit of a reshape answers ok when the map unmounts while the write is out", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(
    ["authenticated", "editor"],
    createMapClientSpy(vi.fn, { getZoneDraft: () => settledDraft(zoneSpies.polygon) }),
  );
  await bus.dispatch(ctx, "studio.zone.openForEdit", { zoneId: "zone-1" });
  const unmount = withMapUnmountedBy(ctx);
  zoneSpies.updateZone.mockImplementationOnce(async () => {
    unmount();

    return zoneSpies.canonicalZone;
  });

  const pending = bus.dispatch(ctx, "studio.zone.editCommit", { intent: "edit", zoneId: "zone-1" });
  ctx.ui.getState().cancelZoneEdit();

  expect(await pending).toMatchObject({ ok: true });
});

test("studio.zone.create is refused while a segment edit is armed, and sends nothing", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-1" });

  const result = await bus.dispatch(ctx, "studio.zone.create", {
    geojson: polygonFeature,
    level: "info",
    mode: "polygon",
    name: "Closure",
  });

  expect(result).toMatchObject({ code: "edit-in-progress", ok: false });
  expect(zoneSpies.createZone).not.toHaveBeenCalled();
  expect(ctx.ui.getState().segmentEditSession?.segmentId).toBe("seg-1");
});

// The refusals the API answers a zone whose outline it cannot store, as it writes them: the
// first two at the geometry a reader drew, the last at the source an area is computed from.
const OUTLINE_SENTENCE = "The zone's outline crosses itself or is invalid";
const INTRICATE_SENTENCE = "The zone's outline is too intricate to be stored: simplify it";
const SOURCE_SENTENCE =
  "The area computed from this source cannot be stored as a zone: change its location or range, or draw the zone";

/** outlineRefusal is the 400 the API answers an outline it cannot store, under `sentence`. */
const outlineRefusal = (operation: string, sentence: string): MountayaBadRequestError =>
  new MountayaBadRequestError(`${operation}: 400 VALIDATION_FAILED ${sentence}`, 400, [
    {
      extensions: { code: "VALIDATION_FAILED" },
      message: sentence,
      path: ["request", "body", "geojson", "geometry"],
    },
  ]);

/** The two refusals of a drawn outline, each by what the outline does and the API's sentence. */
const outlineRefusals = [
  ["crosses itself", OUTLINE_SENTENCE],
  ["is too intricate", INTRICATE_SENTENCE],
] as const;

/** sourceRefusal is what the zone's REST calls throw for a source the API refuses. */
const sourceRefusal = (operation: string): unknown =>
  zoneSourceRefusalOf(
    new MountayaBadRequestError(`${operation}: 400 VALIDATION_FAILED ${SOURCE_SENTENCE}`, 400, [
      {
        extensions: { code: "VALIDATION_FAILED" },
        message: SOURCE_SENTENCE,
        path: ["request", "body", "source"],
      },
    ]),
  );

/** armedDraw arms a draw of `intent` on a context whose map answers a drawn polygon. */
const armedDraw = async (
  intent: "create" | "edit",
  zoneId: string,
): Promise<{ bus: ReturnType<typeof studioToolBus>; ctx: StudioToolContext }> => {
  const bus = studioToolBus();
  const draft = {
    geometry: zoneSpies.polygon,
    mode: "polygon" as const,
    phase: "settled" as const,
    programmatic: false,
  };
  const ctx = makeCtx(
    ["authenticated", "editor"],
    createMapClientSpy(vi.fn, { getZoneDraft: () => draft }),
  );
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent,
    level: "warning",
    mode: "polygon",
    organizationId: "org-1",
    seedGeometry: intent === "edit" ? zoneSpies.polygon : undefined,
    zoneId,
  });

  return { bus, ctx };
};

test.each(outlineRefusals)(
  "a create whose outline %s answers the API's sentence, on a commit and on a direct create",
  async (_what, sentence) => {
    const committed = await armedDraw("create", "draft-1");
    zoneSpies.createZone.mockRejectedValueOnce(outlineRefusal("postZone", sentence));
    const commit = await committed.bus.dispatch(committed.ctx, "studio.zone.editCommit", {
      intent: "create",
      name: "Couloir",
      organizationId: "org-1",
      zoneId: "draft-1",
    });

    expect(commit).toMatchObject({ code: "invalid-input", detail: sentence, ok: false });
    expect(zoneSourceRefused(commit)).toBe(false);
    // The draw stays armed on the shape, for the reader to mend and save again.
    expect(committed.ctx.ui.getState().zoneEditSession?.zoneId).toBe("draft-1");

    zoneSpies.createZone.mockRejectedValueOnce(outlineRefusal("postZone", sentence));
    const direct = await studioToolBus().dispatch(makeCtx(), "studio.zone.create", {
      geojson: polygonFeature,
      level: "info",
      mode: "polygon",
      name: "Couloir",
      organizationId: "org-1",
    });

    expect(direct).toMatchObject({ code: "invalid-input", detail: sentence, ok: false });
    expect(zoneSourceRefused(direct)).toBe(false);
  },
);

test.each(outlineRefusals)(
  "an update whose outline %s answers the API's sentence, on a commit and on a direct update",
  async (_what, sentence) => {
    const committed = await armedDraw("edit", "zone-1");
    zoneSpies.updateZone.mockRejectedValueOnce(outlineRefusal("patchZone", sentence));
    const commit = await committed.bus.dispatch(committed.ctx, "studio.zone.editCommit", {
      intent: "edit",
      zoneId: "zone-1",
    });

    expect(commit).toMatchObject({ code: "invalid-input", detail: sentence, ok: false });
    expect(zoneSourceRefused(commit)).toBe(false);
    expect(committed.ctx.ui.getState().zoneEditSession?.zoneId).toBe("zone-1");

    zoneSpies.updateZone.mockRejectedValueOnce(outlineRefusal("patchZone", sentence));
    const direct = await studioToolBus().dispatch(makeCtx(), "studio.zone.update", {
      geojson: polygonFeature,
      zoneId: "zone-1",
    });

    expect(direct).toMatchObject({ code: "invalid-input", detail: sentence, ok: false });
    expect(zoneSourceRefused(direct)).toBe(false);
  },
);

test("a create and an update the API refuses for their source answer its sentence, and say the source was refused", async () => {
  zoneSpies.createZone.mockRejectedValueOnce(sourceRefusal("postZone"));
  const created = await studioToolBus().dispatch(makeCtx(), "studio.zone.create", {
    level: "info",
    mode: "polygon",
    name: "An hour on foot",
    organizationId: "org-1",
    source: sourceFixture,
  });

  expect(created).toMatchObject({ code: "invalid-input", detail: SOURCE_SENTENCE, ok: false });
  expect(zoneSourceRefused(created)).toBe(true);

  zoneSpies.updateZone.mockRejectedValueOnce(sourceRefusal("patchZone"));
  const updated = await studioToolBus().dispatch(makeCtx(), "studio.zone.update", {
    source: sourceFixture,
    zoneId: "zone-1",
  });

  expect(updated).toMatchObject({ code: "invalid-input", detail: SOURCE_SENTENCE, ok: false });
  expect(zoneSourceRefused(updated)).toBe(true);
});

test("an armed reshape saved with no shape moved sends no area, so a rename never re-sends the outline", async () => {
  // A zone saved before its outline was held to the rule can still be renamed: the API carries
  // the stored outline forward unjudged when an update sends none. The mode rides with the area
  // it describes, so it stays behind with it.
  let drawn: Polygon = zoneSpies.polygon;
  const bus = studioToolBus();
  const ctx = makeCtx(
    ["authenticated", "editor"],
    createMapClientSpy(vi.fn, {
      getZoneDraft: () => ({
        geometry: drawn,
        mode: "polygon",
        phase: "settled",
        programmatic: false,
      }),
    }),
  );
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "edit",
    level: "warning",
    mode: "polygon",
    seedGeometry: zoneSpies.polygon,
    zoneId: "zone-1",
  });

  const renamed = await bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "edit",
    name: "Renamed couloir",
    zoneId: "zone-1",
  });

  expect(renamed).toMatchObject({ ok: true });
  const sent = sentBody(zoneSpies.updateZone.mock.calls[0]?.[2]);
  expect(sent).toMatchObject({ level: "warning", name: "Renamed couloir" });
  expect(sent.geojson).toBeUndefined();
  expect(sent.mode).toBeUndefined();
  expect(sent.source).toBeUndefined();

  // A reshape is an area to store: the save sends the shape drawn, and its mode with it.
  drawn = otherPolygon;
  ctx.ui.getState().pushZoneDraft(otherPolygon);
  await bus.dispatch(ctx, "studio.zone.editCommit", { intent: "edit", zoneId: "zone-1" });

  const reshaped = sentBody(zoneSpies.updateZone.mock.calls[1]?.[2]);
  expect(reshaped.geojson).toHaveProperty("geometry", otherPolygon);
  expect(reshaped.mode).toBe("polygon");
});

test("an armed reshape dragged out and back is no area to store", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(
    ["authenticated", "editor"],
    createMapClientSpy(vi.fn, {
      getZoneDraft: () => ({
        geometry: zoneSpies.polygon,
        mode: "polygon",
        phase: "settled",
        programmatic: false,
      }),
    }),
  );
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "edit",
    level: "warning",
    mode: "polygon",
    seedGeometry: zoneSpies.polygon,
    zoneId: "zone-1",
  });
  ctx.ui.getState().pushZoneDraft(otherPolygon);
  ctx.ui.getState().pushZoneDraft(zoneSpies.polygon);

  await bus.dispatch(ctx, "studio.zone.editCommit", { intent: "edit", zoneId: "zone-1" });

  expect(sentBody(zoneSpies.updateZone.mock.calls[0]?.[2]).geojson).toBeUndefined();
});

test("a reshape dropped during a co-pilot turn is the shape a later rename saves, and the baseline it settles on", async () => {
  // A person's reshape while the co-pilot drives records nothing, so the store's draft stays
  // the saved shape while the map shows the reshape. What is saved is what the map shows.
  let onMap: Polygon = zoneSpies.polygon;
  const bus = studioToolBus();
  const ctx = makeCtx(
    ["authenticated", "editor"],
    createMapClientSpy(vi.fn, {
      getZoneDraft: () => ({
        geometry: onMap,
        mode: "polygon",
        phase: "settled",
        programmatic: false,
      }),
    }),
  );
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "edit",
    level: "warning",
    mode: "polygon",
    seedGeometry: zoneSpies.polygon,
    zoneId: "zone-1",
  });

  ctx.ui.getState().setAgentDriving(true);
  onMap = otherPolygon;
  expect(
    recordZoneDraftChange(ctx.ui, {
      geometry: otherPolygon,
      mode: "polygon",
      phase: "settled",
      programmatic: false,
    }),
  ).toBe("drop");
  ctx.ui.getState().setAgentDriving(false);

  await bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "edit",
    name: "Renamed couloir",
    zoneId: "zone-1",
  });

  const sent = sentBody(zoneSpies.updateZone.mock.calls[0]?.[2]);
  expect(sent.geojson).toHaveProperty("geometry", otherPolygon);
  expect(sent.mode).toBe("polygon");
  expect(sent.name).toBe("Renamed couloir");
  // The baseline and the draft are the shape that was sent, so nothing reads unsaved.
  const session = ctx.ui.getState().zoneEditSession;
  expect(session?.savedGeometry).toEqual(otherPolygon);
  expect(session?.draft).toEqual(otherPolygon);
  expect(selectZoneEditDirty(ctx.ui.getState())).toBe(false);
});

test("a rename of a zone saved at more precision than the map draws sends no area", async () => {
  // The map draws a position at nine decimals and with no altitude, so it answers the shape of a
  // zone saved with more of either rounded. That is no shape the reader moved.
  const precise: Polygon = {
    coordinates: [
      [
        [6.1234567891234, 45, 1200],
        [6.2, 45.0000000001, 1210],
        [6.2, 45.1, 1220],
        [6.1234567891234, 45, 1200],
      ],
    ],
    type: "Polygon",
  };
  const drawn: Polygon = {
    coordinates: [
      [
        [6.123456789, 45],
        [6.2, 45],
        [6.2, 45.1],
        [6.123456789, 45],
      ],
    ],
    type: "Polygon",
  };
  const bus = studioToolBus();
  const ctx = makeCtx(
    ["authenticated", "editor"],
    createMapClientSpy(vi.fn, {
      getZoneDraft: () => ({
        geometry: drawn,
        mode: "polygon",
        phase: "settled",
        programmatic: false,
      }),
    }),
  );
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "edit",
    level: "warning",
    mode: "polygon",
    seedGeometry: precise,
    zoneId: "zone-1",
  });

  await bus.dispatch(ctx, "studio.zone.editCommit", {
    intent: "edit",
    name: "Renamed couloir",
    zoneId: "zone-1",
  });

  expect(sentBody(zoneSpies.updateZone.mock.calls[0]?.[2]).geojson).toBeUndefined();
});
