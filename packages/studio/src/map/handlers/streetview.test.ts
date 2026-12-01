import { expect, test, vi } from "vite-plus/test";

import type { MapClient } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

/**
 * fakeMapClient returns a MapClient whose commands are spies, so the coverage
 * tool can assert it drove the map surface without a real map.
 */
const fakeMapClient = (): MapClient => createMapClientSpy(vi.fn);

// Street View is a viewer-only surface, so its tools carry the "embedding" capability;
// the ctx grants exactly that so the dispatches clear the bus's capability gate the
// same way the public embed surface does.
const makeCtx = (map: MapClient | null = null): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["embedding"]),
  map,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

test("studio.streetview.open stores the drop coordinate", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.streetview.open", { lat: 45.85, lng: 6.88 });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().streetview).toEqual({ lat: 45.85, lng: 6.88 });
});

test("studio.streetview.close clears the open coordinate", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  await bus.dispatch(ctx, "studio.streetview.open", { lat: 45.85, lng: 6.88 });
  await bus.dispatch(ctx, "studio.streetview.close", {});

  expect(ctx.ui.getState().streetview).toBeNull();
});

test("studio.streetview.open rejects a coordinate missing a field", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.streetview.open", { lng: 6.88 });

  expect(result).toMatchObject({ ok: false });
  expect(ctx.ui.getState().streetview).toBeNull();
});

test("studio.streetview.move updates the open coordinate as the walker steps forward", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  // The modal opens at one coordinate; a panorama walk forward fires
  // position_changed, the modal dispatches studio.streetview.move, and the
  // store mirrors the new coordinate so the mini-map's anchor follows.
  await bus.dispatch(ctx, "studio.streetview.open", { lat: 45.85, lng: 6.88 });
  const result = await bus.dispatch(ctx, "studio.streetview.move", { lat: 45.86, lng: 6.9 });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().streetview).toEqual({ lat: 45.86, lng: 6.9 });
});

test("studio.streetview.move rejects a coordinate outside the WGS84 envelope", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  // 91 is north of the pole; the shared schema bounds lat to [-90, 90] so the
  // tool rejects at the boundary rather than writing an impossible point to the
  // store.
  const result = await bus.dispatch(ctx, "studio.streetview.move", { lat: 91, lng: 6.9 });

  expect(result).toMatchObject({ ok: false });
  expect(ctx.ui.getState().streetview).toBeNull();
});

test("studio.streetview.coverage.set shows the coverage overlay on the map", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  const result = await bus.dispatch(ctx, "studio.streetview.coverage.set", { visible: true });

  expect(result.ok).toBe(true);
  expect(map.setStreetviewCoverage).toHaveBeenCalledWith(true);
});

test("studio.streetview.coverage.set hides the coverage overlay on the map", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  const result = await bus.dispatch(ctx, "studio.streetview.coverage.set", { visible: false });

  expect(result.ok).toBe(true);
  expect(map.setStreetviewCoverage).toHaveBeenCalledWith(false);
});

test("studio.streetview.coverage.set fails when no map is mounted", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(null);

  const result = await bus.dispatch(ctx, "studio.streetview.coverage.set", { visible: true });

  expect(result).toMatchObject({ ok: false });
});

test("studio.streetview.corridor.set draws the corridor band on the map", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  const lines: [number, number][][] = [
    [
      [6.87, 45.84],
      [6.88, 45.85],
    ],
  ];
  const result = await bus.dispatch(ctx, "studio.streetview.corridor.set", {
    lines,
    radiusMeters: 100,
  });

  expect(result.ok).toBe(true);
  expect(map.setStreetviewCorridor).toHaveBeenCalledWith(lines, 100);
});

test("studio.streetview.corridor.set clears the corridor band with null", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient();
  const ctx = makeCtx(map);

  const result = await bus.dispatch(ctx, "studio.streetview.corridor.set", {
    lines: null,
    radiusMeters: 100,
  });

  expect(result.ok).toBe(true);
  expect(map.setStreetviewCorridor).toHaveBeenCalledWith(null, 100);
});

test("studio.streetview.corridor.set fails when no map is mounted", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(null);

  const result = await bus.dispatch(ctx, "studio.streetview.corridor.set", {
    lines: null,
    radiusMeters: 100,
  });

  expect(result).toMatchObject({ ok: false });
});
