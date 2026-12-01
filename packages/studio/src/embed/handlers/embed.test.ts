import { beforeEach, expect, test, vi } from "vite-plus/test";

import { makeApiCtx, makeItinerary } from "../../../test/itineraryTestHelpers.js";
import { createUiStore, type UiStoreApi } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import {
  type FakeViewer,
  fakeStudioCache,
  fakeViewer,
  studioToolBus,
} from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { studioEntitlementSchema } from "../../viewer/rules/viewer.js";

/**
 * makeCtx assembles a tool context over a fresh viewer and a fresh UI store. The
 * embed tools read only the viewer's `embed` and `publish` entitlements and the UI store's
 * embed slot, so no map is wired here.
 */
const makeCtx = (): { ctx: StudioToolContext; viewer: FakeViewer; ui: UiStoreApi } => {
  const viewer = fakeViewer();
  const ui = createUiStore();

  return {
    ctx: {
      capabilities: new Set<StudioCapability>(["authenticated"]),
      map: null,
      saveFile: inertStudioSaveFile,
      ui,
      videoMap: null,
      viewer,
    },
    viewer,
    ui,
  };
};

/** withoutEmbed holds every other feature, so a refusal below can only be the embed gate. */
const withoutEmbed = (viewer: FakeViewer): void => {
  viewer.setEntitlements("copilot", "publish", "video-export", "video-organization-modes");
};

/** canEmbed grants the two features the wizard is gated on: the embed and Map Publishing's. */
const canEmbed = (viewer: FakeViewer): void => {
  viewer.setEntitlements("embed", "publish");
};

/**
 * makeBus wires a fresh bus with the full studio tool set registered, the shared
 * construction every test below dispatches through.
 */
const makeBus = () => {
  const bus = studioToolBus();

  return bus;
};

beforeEach(() => {
  vi.restoreAllMocks();
});

test("studio.embed.open and studio.embed.close are registered on the bus", () => {
  const bus = makeBus();
  const names = bus
    .manifest(new Set<StudioCapability>(["authenticated", "editor"]))
    .map((entry) => entry.name);

  expect(names).toContain("studio.embed.open");
  expect(names).toContain("studio.embed.close");
});

test("studio.embed.open seeds the embed slot for an organization member", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx();
  canEmbed(viewer);

  const result = await bus.dispatch(ctx, "studio.embed.open", { id: "itin-1", kind: "itinerary" });

  expect(result.ok).toBe(true);
  expect(ui.getState().embed).toEqual({ id: "itin-1", kind: "itinerary" });
});

test("studio.embed.close clears the embed slot for an organization member", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx();
  canEmbed(viewer);

  await bus.dispatch(ctx, "studio.embed.open", { id: "itin-1", kind: "itinerary" });
  expect(ui.getState().embed).not.toBeNull();

  const result = await bus.dispatch(ctx, "studio.embed.close", {});

  expect(result.ok).toBe(true);
  expect(ui.getState().embed).toBeNull();
});

test("studio.embed.open refuses an unentitled viewer and leaves the slot untouched", async () => {
  const bus = makeBus();
  const { ctx, ui } = makeCtx();

  // A fresh identity holds nothing at all.
  const result = await bus.dispatch(ctx, "studio.embed.open", { id: "itin-1", kind: "itinerary" });

  // The refusal names the entitlement withheld and states the fact only, with no action.
  expect(result).toEqual({
    code: "upgrade-required",
    error: "the viewer does not hold the embed entitlement in the scope in view",
    ok: false,
  });
  expect(ui.getState().embed).toBeNull();
});

test("studio.embed.open refuses a viewer who holds embed without publish", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx();
  // An embed serves what Map Publishing publishes, so an organization whose agreement does not
  // include it is offered no way into one, whatever else it holds.
  viewer.setEntitlements("embed");

  const result = await bus.dispatch(ctx, "studio.embed.open", { id: "itin-1", kind: "itinerary" });

  expect(result).toEqual({
    code: "upgrade-required",
    error: "the viewer does not hold the publish entitlement in the scope in view",
    ok: false,
  });
  expect(ui.getState().embed).toBeNull();
});

test("studio.embed.close stays open to a viewer who holds embed without publish", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx();
  canEmbed(viewer);
  await bus.dispatch(ctx, "studio.embed.open", { id: "itin-1", kind: "itinerary" });
  // An agreement that loses Map Publishing while the wizard is open still lets it close.
  viewer.setEntitlements("embed");

  const result = await bus.dispatch(ctx, "studio.embed.close", {});

  expect(result.ok).toBe(true);
  expect(ui.getState().embed).toBeNull();
});

test("studio.embed.open refuses a viewer holding every other feature", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx();
  // Holding the co-pilot and both video entitlements opens nothing here. Each entitlement is its
  // own answer, so a refusal can only be this one.
  withoutEmbed(viewer);

  const result = await bus.dispatch(ctx, "studio.embed.open", { id: "itin-1", kind: "itinerary" });

  expect(result.ok).toBe(false);
  expect(result.ok ? null : result.code).toBe("upgrade-required");
  expect(ui.getState().embed).toBeNull();
});

test("studio.embed.open opens for a viewer who holds embedding alongside everything else", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx();
  // Every entitlement at once: nothing here ranks one over another, the entitlement is held or
  // it is not.
  viewer.setEntitlements(...studioEntitlementSchema.options);

  const result = await bus.dispatch(ctx, "studio.embed.open", { id: "itin-1", kind: "itinerary" });

  expect(result.ok).toBe(true);
  expect(ui.getState().embed).toEqual({ id: "itin-1", kind: "itinerary" });
});

/**
 * makeScopedCtx builds an entitled context over a cache a case seeds, so the embed's scope gate
 * reads the organization of the target the way the share gate does.
 */
const makeScopedCtx = () => {
  const cache = fakeStudioCache();
  const viewer = fakeViewer();
  canEmbed(viewer);
  const ctx = makeApiCtx(["authenticated", "editor"], cache, { viewer });

  return { cache, ctx };
};

test("studio.embed.open refuses a personal itinerary and leaves the slot empty", async () => {
  const bus = makeBus();
  const { ctx } = makeScopedCtx();
  ctx.ui.getState().setActiveItinerary({ ...makeItinerary(), organization_id: null });

  const result = await bus.dispatch(ctx, "studio.embed.open", { id: "itin-1", kind: "itinerary" });

  expect(result).toEqual({
    code: "forbidden",
    error: "this itinerary is personal: only an organization's itineraries can be embedded",
    ok: false,
  });
  expect(ctx.ui.getState().embed).toBeNull();
});

test("studio.embed.open refuses a collection whose cached record names no organization", async () => {
  const bus = makeBus();
  const { cache, ctx } = makeScopedCtx();
  cache.seed({ id: "col-1", kind: "collection" }, { id: "col-1", organization_id: null });

  const result = await bus.dispatch(ctx, "studio.embed.open", { id: "col-1", kind: "collection" });

  expect(result).toEqual({
    code: "forbidden",
    error: "this collection is personal: only an organization's collections can be embedded",
    ok: false,
  });
  expect(ctx.ui.getState().embed).toBeNull();
});

test("studio.embed.open opens for a target whose organization the session does not know", async () => {
  const bus = makeBus();
  const { ctx } = makeScopedCtx();

  const itinerary = await bus.dispatch(ctx, "studio.embed.open", {
    id: "itin-9",
    kind: "itinerary",
  });
  expect(itinerary.ok).toBe(true);

  const collection = await bus.dispatch(ctx, "studio.embed.open", {
    id: "col-9",
    kind: "collection",
  });
  expect(collection.ok).toBe(true);
  expect(ctx.ui.getState().embed).toEqual({ id: "col-9", kind: "collection" });
});

test("studio.embed.close refuses an unentitled viewer and never resurrects or clears the slot", async () => {
  const bus = makeBus();
  const { ctx, viewer, ui } = makeCtx();
  // Open while entitled so the slot holds a value, then revoke and attempt the close: the
  // gate refuses it before touching the slot, so the slot is unchanged rather than cleared
  // by an unauthorized caller.
  canEmbed(viewer);
  await bus.dispatch(ctx, "studio.embed.open", { id: "itin-1", kind: "itinerary" });
  viewer.setEntitlements();

  const result = await bus.dispatch(ctx, "studio.embed.close", {});

  expect(result).toEqual({
    code: "upgrade-required",
    error: "the viewer does not hold the embed entitlement in the scope in view",
    ok: false,
  });
  expect(ui.getState().embed).toEqual({ id: "itin-1", kind: "itinerary" });
});

/**
 * makeEmbedCtx builds a ctx that grants the "embedding" capability the public embed carries,
 * so studio.embed.setContent (an embed display verb, dispatched by the postMessage bridge)
 * runs. It shares the fresh UI-store shape makeCtx uses, exposing the store for assertions.
 */
const makeEmbedCtx = (): { ctx: StudioToolContext; ui: UiStoreApi } => {
  const ui = createUiStore();

  return {
    ctx: {
      capabilities: new Set<StudioCapability>(["authenticated", "embedding"]),
      map: null,
      saveFile: inertStudioSaveFile,
      ui,
      videoMap: null,
      viewer: fakeViewer(),
    },
    ui,
  };
};

test("studio.embed.setContent records the itinerary and the provided overrides", async () => {
  const bus = makeBus();
  const { ctx, ui } = makeEmbedCtx();

  const result = await bus.dispatch(ctx, "studio.embed.setContent", {
    itineraryId: "itin-1",
    terrain: "winter",
    withOverlaysControl: true,
  });

  expect(result.ok).toBe(true);
  expect(ui.getState().embedContent).toEqual({
    itineraryId: "itin-1",
    overrides: { terrain: "winter", withOverlaysControl: true },
  });
});

test("studio.embed.setContent accumulates overrides so an omitted field keeps its prior value", async () => {
  const bus = makeBus();
  const { ctx, ui } = makeEmbedCtx();

  await bus.dispatch(ctx, "studio.embed.setContent", { itineraryId: "itin-1", terrain: "winter" });
  // The second command omits terrain: the itinerary switches but the terrain the host set
  // before stays in place, as documented: "omitted leaves current state unchanged".
  await bus.dispatch(ctx, "studio.embed.setContent", { itineraryId: "itin-2" });

  expect(ui.getState().embedContent).toEqual({
    itineraryId: "itin-2",
    overrides: { terrain: "winter" },
  });
});

test("studio.embed.setContent with a null id names the base map alone and keeps the overrides the host set", async () => {
  const bus = makeBus();
  const { ctx, ui } = makeEmbedCtx();

  await bus.dispatch(ctx, "studio.embed.setContent", { itineraryId: "itin-1", terrain: "winter" });
  const result = await bus.dispatch(ctx, "studio.embed.setContent", { itineraryId: null });

  expect(result).toEqual({
    ok: true,
    summary: "Set the embedded studio to the base map alone, with no itinerary.",
  });
  // The slot stays set: null is the host's content, where an empty slot is a host that has
  // sent nothing and leaves the itinerary the embed was configured with.
  expect(ui.getState().embedContent).toEqual({
    itineraryId: null,
    overrides: { terrain: "winter" },
  });

  // The host switches back to an itinerary with the same message.
  await bus.dispatch(ctx, "studio.embed.setContent", { itineraryId: "itin-2" });

  expect(ui.getState().embedContent?.itineraryId).toBe("itin-2");
});

test("studio.embed.setContent treats a null overlay list as not provided and keeps the prior list", async () => {
  const bus = makeBus();
  const { ctx, ui } = makeEmbedCtx();

  await bus.dispatch(ctx, "studio.embed.setContent", {
    itineraryId: "itin-1",
    withOverlays: ["hillshade"],
  });
  await bus.dispatch(ctx, "studio.embed.setContent", { itineraryId: "itin-2", withOverlays: null });

  expect(ui.getState().embedContent?.overrides.withOverlays).toEqual(["hillshade"]);
});

test("studio.embed.setContent reads a field stated as undefined as not provided, and keeps what the host set", async () => {
  const bus = makeBus();
  const { ctx, ui } = makeEmbedCtx();

  await bus.dispatch(ctx, "studio.embed.setContent", {
    itineraryId: "itin-1",
    terrain: "winter",
    withDownloadControl: false,
    withTerrains: ["winter"],
  });
  // A host builds the message from optional variables, and a structured clone keeps each key
  // with the value undefined. Stated that way a field is not provided, as an omitted one is.
  await bus.dispatch(ctx, "studio.embed.setContent", {
    itineraryId: "itin-2",
    terrain: undefined,
    withDownloadControl: undefined,
    withTerrains: undefined,
  });

  expect(ui.getState().embedContent).toEqual({
    itineraryId: "itin-2",
    overrides: { terrain: "winter", withDownloadControl: false, withTerrains: ["winter"] },
  });
  expect(ui.getState().embedContent?.overrides.terrain).toBe("winter");
  expect(ui.getState().embedContent?.overrides.withDownloadControl).toBe(false);
});

test("studio.embed.setContent records no member for a field its first message states as undefined or null", async () => {
  const bus = makeBus();
  const { ctx, ui } = makeEmbedCtx();

  await bus.dispatch(ctx, "studio.embed.setContent", {
    itineraryId: "itin-1",
    terrain: undefined,
    withOverlays: null,
    withOverlaysControl: true,
  });

  const overrides = ui.getState().embedContent?.overrides ?? {};

  // The slot holds what the host set and nothing else, so a reader of its keys sees one.
  expect(Object.keys(overrides)).toEqual(["withOverlaysControl"]);
});

test("studio.embed.setContent lets a later message change a field an earlier one set", async () => {
  const bus = makeBus();
  const { ctx, ui } = makeEmbedCtx();

  await bus.dispatch(ctx, "studio.embed.setContent", {
    itineraryId: "itin-1",
    terrain: "winter",
    withDownloadControl: true,
  });
  await bus.dispatch(ctx, "studio.embed.setContent", {
    itineraryId: "itin-1",
    terrain: "topo",
    withDownloadControl: false,
  });

  expect(ui.getState().embedContent?.overrides).toEqual({
    terrain: "topo",
    withDownloadControl: false,
  });
});
