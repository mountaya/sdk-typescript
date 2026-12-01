import { expect, test } from "vite-plus/test";

import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { type FakeViewer, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import type { StudioEntitlement } from "../../viewer/rules/viewer.js";

// setEnrichment is an embed-capable display verb (it writes only the UI store),
// so the ctx carries the signed-in studio's grant (authenticated + the additive
// embed display peer), matching the real StudioProvider surface.
const makeCtx = (...held: readonly StudioEntitlement[]): StudioToolContext => {
  const viewer = fakeViewer();
  viewer.setEntitlements(...held);

  return {
    capabilities: new Set<StudioCapability>(["authenticated", "embedding"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer,
  };
};

/**
 * cleanEnrichmentCtx is a ctx whose enrichment set starts empty: the store seeds
 * the POIs source for the default-on POI groups, so these enrichment-toggle
 * tests clear every group first to exercise studio.overlay.enrichment.set in
 * isolation.
 */
const cleanEnrichmentCtx = (...held: readonly StudioEntitlement[]): StudioToolContext => {
  const ctx = makeCtx(...(held.length > 0 ? held : (["map-overlays", "map-pois"] as const)));
  ctx.ui.getState().setAllPoiGroups(false);

  return ctx;
};

test("studio.overlay.enrichment.set enables an enrichment by slug", async () => {
  const bus = studioToolBus();
  const ctx = cleanEnrichmentCtx();

  const result = await bus.dispatch(ctx, "studio.overlay.enrichment.set", {
    enabled: true,
    overlay: "hillshade",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeEnrichments).toEqual(["hillshade"]);
});

test("studio.overlay.enrichment.set disables an enrichment by slug", async () => {
  const bus = studioToolBus();
  const ctx = cleanEnrichmentCtx();

  await bus.dispatch(ctx, "studio.overlay.enrichment.set", { enabled: true, overlay: "hillshade" });
  await bus.dispatch(ctx, "studio.overlay.enrichment.set", {
    enabled: false,
    overlay: "hillshade",
  });

  expect(ctx.ui.getState().activeEnrichments).toEqual([]);
});

test("studio.overlay.enrichment.set refuses to turn an overlay on for a viewer who does not hold map-overlays, and writes nothing", async () => {
  // For a viewer the scope in view does not answer map-overlays for, whether its organization's
  // agreement or, under a publishable key, its safety rules withhold it, the map draws no
  // overlay, so the store keeps what it held rather than a slug nobody draws.
  const bus = studioToolBus();
  const ctx = cleanEnrichmentCtx("map-pois");
  const before = ctx.ui.getState().activeEnrichments;

  const result = await bus.dispatch(ctx, "studio.overlay.enrichment.set", {
    enabled: true,
    overlay: "hillshade",
  });

  expect(result).toMatchObject({ code: "upgrade-required", ok: false });
  expect((result as { error: string }).error).toMatch(/map-overlays/);
  expect(ctx.ui.getState().activeEnrichments).toBe(before);
});

test("studio.overlay.enrichment.set turns the points of interest on under map-pois alone", async () => {
  // The reader's own space draws the points of interest and no other overlay.
  const bus = studioToolBus();
  const ctx = cleanEnrichmentCtx("map-pois");

  const result = await bus.dispatch(ctx, "studio.overlay.enrichment.set", {
    enabled: true,
    overlay: "pois",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeEnrichments).toContain("pois");
});

test("studio.overlay.enrichment.set refuses the points of interest to a viewer who does not hold map-pois, and writes nothing", async () => {
  const bus = studioToolBus();
  const ctx = cleanEnrichmentCtx("map-overlays");
  const before = ctx.ui.getState().activeEnrichments;

  const result = await bus.dispatch(ctx, "studio.overlay.enrichment.set", {
    enabled: true,
    overlay: "pois",
  });

  expect(result).toMatchObject({ code: "upgrade-required", ok: false });
  expect((result as { error: string }).error).toMatch(/map-pois/);
  expect(ctx.ui.getState().activeEnrichments).toBe(before);
});

test("studio.overlay.enrichment.set turns an enrichment off for every viewer", async () => {
  // An overlay left from a scope that drew it can always be taken off.
  const bus = studioToolBus();
  const ctx = cleanEnrichmentCtx();
  await bus.dispatch(ctx, "studio.overlay.enrichment.set", { enabled: true, overlay: "hillshade" });
  if (ctx.viewer.hasEntitlement("map-overlays")) {
    (ctx.viewer as FakeViewer).setEntitlements();
  }

  const result = await bus.dispatch(ctx, "studio.overlay.enrichment.set", {
    enabled: false,
    overlay: "hillshade",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeEnrichments).toEqual([]);
});

test("studio.overlay.enrichment.set rejects an empty slug", async () => {
  const bus = studioToolBus();
  const ctx = cleanEnrichmentCtx();

  const result = await bus.dispatch(ctx, "studio.overlay.enrichment.set", {
    enabled: true,
    overlay: "",
  });

  expect(result).toMatchObject({ ok: false });
  expect(ctx.ui.getState().activeEnrichments).toEqual([]);
});
