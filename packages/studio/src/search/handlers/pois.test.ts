import { expect, test } from "vite-plus/test";

import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { entitlementWithheld } from "../../viewer/rules/viewer.js";
import { POI_GROUP_IDS } from "../rules/poiGroups.js";

/**
 * makeCtx wires a render-free ctx (no map, no api) with the given capabilities, for a viewer who
 * holds the points of interest unless `drawn` says otherwise.
 */
const makeCtx = (
  capabilities: StudioCapability[] = ["authenticated"],
  drawn = true,
): StudioToolContext => {
  const viewer = fakeViewer();
  if (drawn) {
    viewer.setEntitlements("map-pois");
  }

  return {
    capabilities: new Set<StudioCapability>(capabilities),
    map: null,
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer,
  };
};

const run = (ctx: StudioToolContext, name: string, input: unknown) => {
  const bus = studioToolBus();

  return bus.dispatch(ctx, name, input);
};

/** poisEnabled reports whether the POIs source is in the active enrichment set. */
const poisEnabled = (enrichments: readonly string[]): boolean => enrichments.includes("pois");

test("studio.overlay.pois.group.set hides a single group and keeps the others", async () => {
  const ctx = makeCtx();
  ctx.ui.getState().setPoiGroups(["water", "parking"]);

  const result = await run(ctx, "studio.overlay.pois.group.set", {
    enabled: false,
    group: "water",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activePoiGroups).toEqual(["parking"]);
  expect(poisEnabled(ctx.ui.getState().activeEnrichments)).toBe(true);
});

test("studio.overlay.pois.group.set hiding the last group removes the POIs source", async () => {
  const ctx = makeCtx();
  ctx.ui.getState().setPoiGroups(["water"]);

  await run(ctx, "studio.overlay.pois.group.set", { enabled: false, group: "water" });

  expect(ctx.ui.getState().activePoiGroups).toEqual([]);
  expect(poisEnabled(ctx.ui.getState().activeEnrichments)).toBe(false);
});

test("studio.overlay.pois.group.set rejects an unknown group id", async () => {
  const ctx = makeCtx();
  const before = [...ctx.ui.getState().activePoiGroups];

  const result = await run(ctx, "studio.overlay.pois.group.set", {
    enabled: true,
    group: "not-a-group",
  });

  expect(result).toMatchObject({ ok: false });
  // The store is untouched by a rejected input.
  expect(ctx.ui.getState().activePoiGroups).toEqual(before);
});

test("studio.overlay.pois.group.set rejects a non-boolean enabled flag", async () => {
  const ctx = makeCtx();

  const result = await run(ctx, "studio.overlay.pois.group.set", {
    enabled: "yes",
    group: "water",
  });

  expect(result).toMatchObject({ ok: false });
});

test("studio.overlay.pois.group.set is denied without the authenticated capability", async () => {
  const ctx = makeCtx(["embedding"]);
  const before = [...ctx.ui.getState().activePoiGroups];

  const result = await run(ctx, "studio.overlay.pois.group.set", {
    enabled: false,
    group: "water",
  });

  expect(result).toMatchObject({ ok: false });
  expect(ctx.ui.getState().activePoiGroups).toEqual(before);
});

test("studio.overlay.pois.display.set true enables every group", async () => {
  const ctx = makeCtx();
  ctx.ui.getState().setPoiGroups([]);

  const result = await run(ctx, "studio.overlay.pois.display.set", { enabled: true });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activePoiGroups).toEqual([...POI_GROUP_IDS]);
  expect(poisEnabled(ctx.ui.getState().activeEnrichments)).toBe(true);
});

test("studio.overlay.pois.display.set false hides every group and removes the source", async () => {
  const ctx = makeCtx();

  await run(ctx, "studio.overlay.pois.display.set", { enabled: false });

  expect(ctx.ui.getState().activePoiGroups).toEqual([]);
  expect(poisEnabled(ctx.ui.getState().activeEnrichments)).toBe(false);
});

test("studio.overlay.pois.display.set rejects a missing enabled flag", async () => {
  const ctx = makeCtx();

  const result = await run(ctx, "studio.overlay.pois.display.set", {});

  expect(result).toMatchObject({ ok: false });
});

test("showing a POI group is refused to a viewer who does not hold map-pois, and changes nothing", async () => {
  // The map draws no point of interest for that viewer, so a show that answered ok would report
  // a group nobody sees.
  const ctx = makeCtx(["authenticated"], false);
  ctx.ui.getState().setPoiGroups(["parking"]);

  const group = await run(ctx, "studio.overlay.pois.group.set", { enabled: true, group: "water" });
  const display = await run(ctx, "studio.overlay.pois.display.set", { enabled: true });

  expect(group).toEqual(entitlementWithheld("map-pois"));
  expect(display).toEqual(entitlementWithheld("map-pois"));
  expect(ctx.ui.getState().activePoiGroups).toEqual(["parking"]);
});

test("hiding POI groups is answered for a viewer who does not hold map-pois", async () => {
  // A hide reaches nothing the viewer may not see, and leaves the store as anyone else's would be.
  const ctx = makeCtx(["authenticated"], false);
  ctx.ui.getState().setPoiGroups(["water", "parking"]);

  const group = await run(ctx, "studio.overlay.pois.group.set", { enabled: false, group: "water" });
  expect(group.ok).toBe(true);
  expect(ctx.ui.getState().activePoiGroups).toEqual(["parking"]);

  const display = await run(ctx, "studio.overlay.pois.display.set", { enabled: false });
  expect(display.ok).toBe(true);
  expect(ctx.ui.getState().activePoiGroups).toEqual([]);
});

test("showing the points of interest needs map-pois alone, not map-overlays", async () => {
  // The reader's own space draws the points of interest and no other overlay.
  const ctx = makeCtx(["authenticated"]);
  ctx.ui.getState().setPoiGroups([]);

  const group = await run(ctx, "studio.overlay.pois.group.set", { enabled: true, group: "water" });

  expect(group.ok).toBe(true);
  expect(ctx.viewer.hasEntitlement("map-overlays")).toBe(false);
  expect(ctx.ui.getState().activePoiGroups).toEqual(["water"]);
});

test("the POI tools are authenticated-capability (an embed sees them not)", () => {
  const bus = studioToolBus();

  const embed = bus.manifest(new Set<StudioCapability>(["embedding"])).map((entry) => entry.name);
  expect(embed).not.toContain("studio.overlay.pois.group.set");
  expect(embed).not.toContain("studio.overlay.pois.display.set");

  const authed = bus
    .manifest(new Set<StudioCapability>(["authenticated"]))
    .map((entry) => entry.name);
  expect(authed).toContain("studio.overlay.pois.group.set");
  expect(authed).toContain("studio.overlay.pois.display.set");
});
