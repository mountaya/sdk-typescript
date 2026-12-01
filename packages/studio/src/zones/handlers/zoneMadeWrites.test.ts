import { beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaIdempotencyKeyInUseError, type Zone } from "@mountaya/client";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { mapToolError } from "../../strings/rules/formError.js";
import { studioStrings } from "../../strings/rules/studioCopy.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

/**
 * The zone verbs over a create the API made and could not answer again, and over one whose first
 * request is still running. The REST helpers read the made zone again where its answer names it
 * (their own suite proves it), so what reaches a verb is the zone, or null where nothing names
 * it: that null, and the refusal of a write still running, are what this suite drives.
 */
const spies = vi.hoisted(() => ({
  addZoneToCollection: vi.fn<
    (client: unknown, collectionId: string, zoneIds: string[]) => Promise<void>
  >(async () => undefined),
  createZone: vi.fn<(client: unknown, params: unknown) => Promise<Zone | null>>(async () => null),
}));

vi.mock("./restZones.js", async () => {
  const actual = await vi.importActual<typeof import("./restZones.js")>("./restZones.js");

  return {
    ...actual,
    addZoneToCollection: spies.addZoneToCollection,
    createZone: spies.createZone,
  };
});

beforeEach(() => {
  spies.addZoneToCollection.mockClear();
  spies.createZone.mockReset();
  spies.createZone.mockResolvedValue(null);
});

/** A context with a recording cache and a map spy, signed in as a writer of `org-1`. */
const makeCtx = (map = createMapClientSpy(vi.fn)) => {
  const cache = fakeStudioCache();
  const viewer = fakeViewer();
  viewer.setUserId("user-1");
  const ctx: StudioToolContext = {
    api: {
      cache,
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set(["authenticated", "editor"]),
    map,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer,
  };

  return { cache, ctx, map };
};

const square = {
  geometry: {
    coordinates: [
      [
        [6, 45],
        [6.1, 45],
        [6.1, 45.1],
        [6, 45],
      ],
    ],
    type: "Polygon" as const,
  },
  properties: {},
  type: "Feature" as const,
};

const createInput = {
  collectionIds: ["col-a"],
  geojson: square,
  level: "warning",
  mode: "polygon",
  name: "Col closure",
  organizationId: "org-1",
} as const;

test("a zone create the API made and nothing names is saved: ok, nothing opened, listings read again", async () => {
  const { cache, ctx, map } = makeCtx();

  const result = await studioToolBus().dispatch(ctx, "studio.zone.create", createInput);

  expect(result).toMatchObject({
    data: { failedCollectionIds: ["col-a"], opened: false, zoneId: "" },
    ok: true,
  });
  // Sent once: a second create would make the zone twice.
  expect(spies.createZone).toHaveBeenCalledTimes(1);
  // No id is left to file it under, and nothing is bound to a zone nobody can name.
  expect(spies.addZoneToCollection).not.toHaveBeenCalled();
  expect(ctx.ui.getState().activeZone).toBeNull();
  // The listings and the tiles are read again, so the zone shows as soon as they answer.
  expect(cache.invalidated).toContainEqual({ kind: "zones" });
  expect(map.refreshZoneTiles).toHaveBeenCalled();
});

test("a zone create the API made and nothing names closes the create surface it was saved from", async () => {
  // Left open, the form's Save would make the zone a second time.
  const { ctx } = makeCtx();
  const bus = studioToolBus();
  await bus.dispatch(ctx, "studio.zone.createBegin", { method: "reachability" });
  expect(ctx.ui.getState().openContent).toBe("zone");

  const result = await bus.dispatch(ctx, "studio.zone.create", createInput);

  expect(result).toMatchObject({ data: { opened: false, zoneId: "" }, ok: true });
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().zonePreview).toBeNull();
});

test("a zone create the API made and nothing names never reads as a taken name", async () => {
  const { ctx } = makeCtx();

  const result = await studioToolBus().dispatch(ctx, "studio.zone.create", createInput);

  expect(mapToolError(result, { copy: studioStrings.en.formError, resource: "zone" })).toBe("");
});

test("a zone create whose first request is still running is refused as being saved, never as a taken name", async () => {
  spies.createZone.mockRejectedValueOnce(
    new MountayaIdempotencyKeyInUseError("postZone: 409 IDEMPOTENCY_KEY_IN_USE", 409, [
      { extensions: { code: "IDEMPOTENCY_KEY_IN_USE" }, message: "Still running." },
    ]),
  );
  const { ctx } = makeCtx();

  const result = await studioToolBus().dispatch(ctx, "studio.zone.create", createInput);

  expect(result).toMatchObject({ code: "conflict", ok: false });
  expect(result.ok ? "" : result.error).toMatch(/^write still running: /);
  expect(mapToolError(result, { copy: studioStrings.en.formError, resource: "zone" })).toBe(
    studioStrings.en.formError.writeRunning,
  );
  expect(spies.createZone).toHaveBeenCalledTimes(1);
});

test("a zone session's create the API made and nothing names ends the session, so Save cannot make it twice", async () => {
  const draft = {
    geometry: square.geometry,
    mode: "polygon" as const,
    phase: "settled" as const,
    programmatic: false,
  };
  const { cache, ctx, map } = makeCtx(createMapClientSpy(vi.fn, { getZoneDraft: () => draft }));
  const bus = studioToolBus();
  await bus.dispatch(ctx, "studio.zone.createBegin", { method: "draw" });
  await bus.dispatch(ctx, "studio.zone.editBegin", {
    intent: "create",
    level: "warning",
    mode: "polygon",
    zoneId: "draft-1",
  });
  expect(ctx.ui.getState().zoneEditSession?.zoneId).toBe("draft-1");

  const result = await bus.dispatch(ctx, "studio.zone.editCommit", {
    collectionIds: ["col-a"],
    intent: "create",
    name: "Col closure",
    organizationId: "org-1",
    zoneId: "draft-1",
  });

  expect(result).toEqual({
    data: { failedCollectionIds: ["col-a"], zoneId: "" },
    ok: true,
    summary: expect.stringContaining("Saved the zone."),
  });
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
  expect(ctx.ui.getState().activeZone).toBeNull();
  expect(spies.addZoneToCollection).not.toHaveBeenCalled();
  expect(cache.invalidated).toContainEqual({ kind: "zones" });
  expect(map.refreshZoneTiles).toHaveBeenCalled();
});
