import { expect, test, vi } from "vite-plus/test";

import type { GeolocateResult, MapClient } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { registerStudioTools } from "../../bus/rules/studioRegistry.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { emptyStudioToolBus, type FakeStudioBus, fakeViewer } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { closeGeolocatePrompt, confirmGeolocate, openGeolocatePrompt } from "./geolocate.js";

/**
 * registerGeolocateTools wires the geolocate tools onto a fresh bus. The suite registers
 * directly (rather than through registerStudioTools) so each test owns the smallest tool
 * surface it needs and the bus stays predictable across the happy and denied paths.
 */
const registerGeolocateTools = (bus: FakeStudioBus) => {
  registerStudioTools(bus, {
    "studio.geolocate.confirm": confirmGeolocate,
    "studio.geolocate.prompt.close": closeGeolocatePrompt,
    "studio.geolocate.prompt.open": openGeolocatePrompt,
  });
};

const makeCtx = (map: MapClient | null = null): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["authenticated"]),
  map,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

test("studio.geolocate.prompt.open flips the geolocate prompt slot open", async () => {
  const bus = emptyStudioToolBus();
  registerGeolocateTools(bus);
  const ctx = makeCtx();

  const result = await bus.dispatch(ctx, "studio.geolocate.prompt.open", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().geolocatePromptOpen).toBe(true);
});

test("studio.geolocate.prompt.close clears the geolocate prompt slot", async () => {
  const bus = emptyStudioToolBus();
  registerGeolocateTools(bus);
  const ctx = makeCtx();
  ctx.ui.getState().setGeolocatePromptOpen(true);

  const result = await bus.dispatch(ctx, "studio.geolocate.prompt.close", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().geolocatePromptOpen).toBe(false);
});

test("studio.geolocate.confirm closes the prompt, sets locating, and drives the map", async () => {
  const bus = emptyStudioToolBus();
  registerGeolocateTools(bus);
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(map);
  ctx.ui.getState().setGeolocatePromptOpen(true);

  // Snapshot the locating flag at the moment the map client is asked to locate
  // the device, so the test can prove the busy state is set BEFORE the fix
  // resolves rather than after.
  let locatingWhileFetching = false;
  map.tryGeolocate = vi.fn(async () => {
    locatingWhileFetching = ctx.ui.getState().locating;

    return { ok: true } as const;
  });

  const result = await bus.dispatch(ctx, "studio.geolocate.confirm", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().geolocatePromptOpen).toBe(false);
  expect(map.tryGeolocate).toHaveBeenCalledTimes(1);
  expect(locatingWhileFetching).toBe(true);
  expect(ctx.ui.getState().locating).toBe(false);
});

test("studio.geolocate.confirm refuses as forbidden for a denied permission, with the alert raised and the locating flag cleared", async () => {
  const bus = emptyStudioToolBus();
  registerGeolocateTools(bus);
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(map);
  ctx.ui.getState().setGeolocatePromptOpen(true);

  // A denied permission resolves tryGeolocate to a structured failure result
  // (the map client owns the no-throw contract), so the tool clears the busy
  // flag and raises a settings-recovery alert under the warning level.
  map.tryGeolocate = vi.fn(() => Promise.resolve({ ok: false, reason: "denied" } as const));

  const result = await bus.dispatch(ctx, "studio.geolocate.confirm", {});

  // A caller that reads `ok` alone never takes a refused fix for a located device.
  expect(result).toMatchObject({ code: "forbidden", ok: false });
  expect(result.ok ? null : result.error).toMatch(/\(denied\)/);
  expect(ctx.ui.getState().locating).toBe(false);
  expect(ctx.ui.getState().geolocatePromptOpen).toBe(false);
  expect(ctx.ui.getState().mapAlert).toEqual({ code: "geolocate_denied", level: "warning" });
});

test("studio.geolocate.confirm refuses for a sensor that gave no position, with its alert under the error level", async () => {
  const bus = emptyStudioToolBus();
  registerGeolocateTools(bus);
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(map);
  ctx.ui.getState().setGeolocatePromptOpen(true);

  // A timed-out or unreachable sensor maps to "unavailable": the toast reads
  // as a transient error rather than a settings-recovery hint.
  map.tryGeolocate = vi.fn(() => Promise.resolve({ ok: false, reason: "unavailable" } as const));

  const result = await bus.dispatch(ctx, "studio.geolocate.confirm", {});

  // The device gives no position: a code of its own, so a surface words it as what it is and
  // not as something that went wrong.
  expect(result).toMatchObject({ code: "unavailable", ok: false });
  expect(result.ok ? null : result.error).toMatch(/\(unavailable\)/);
  expect(ctx.ui.getState().locating).toBe(false);
  expect(ctx.ui.getState().mapAlert).toEqual({
    code: "geolocate_unavailable",
    level: "error",
  });
});

test("studio.geolocate.confirm refuses as unavailable on a page with no geolocation, with its alert", async () => {
  const bus = emptyStudioToolBus();
  registerGeolocateTools(bus);
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(map);
  ctx.ui.getState().setGeolocatePromptOpen(true);
  map.tryGeolocate = vi.fn(() => Promise.resolve({ ok: false, reason: "no_api" } as const));

  const result = await bus.dispatch(ctx, "studio.geolocate.confirm", {});

  expect(result).toMatchObject({ code: "unavailable", ok: false });
  expect(result.ok ? null : result.error).toMatch(/\(no_api\)/);
  expect(ctx.ui.getState().locating).toBe(false);
  expect(ctx.ui.getState().mapAlert).toEqual({ code: "geolocate_unsupported", level: "error" });
});

test("studio.geolocate.confirm fails when no map is mounted", async () => {
  const bus = emptyStudioToolBus();
  registerGeolocateTools(bus);
  const ctx = makeCtx(null);
  ctx.ui.getState().setGeolocatePromptOpen(true);

  const result = await bus.dispatch(ctx, "studio.geolocate.confirm", {});

  expect(result).toMatchObject({ ok: false });
  // The prompt still closes so the modal does not stay open over a missing map.
  expect(ctx.ui.getState().geolocatePromptOpen).toBe(false);
  expect(ctx.ui.getState().locating).toBe(false);
});

test("a confirm and a second one behind it keep the locating flag up until both settle", async () => {
  const bus = emptyStudioToolBus();
  registerGeolocateTools(bus);
  const map = createMapClientSpy(vi.fn);
  const settles: (() => void)[] = [];
  map.tryGeolocate = vi.fn(
    () =>
      new Promise<GeolocateResult>((resolve) => {
        settles.push(() => resolve({ ok: true }));
      }),
  );
  const ctx = makeCtx(map);

  const first = bus.dispatch(ctx, "studio.geolocate.confirm", {});
  const second = bus.dispatch(ctx, "studio.geolocate.confirm", {});
  await vi.waitFor(() => expect(settles).toHaveLength(2));

  settles[0]?.();
  await first;
  expect(ctx.ui.getState().locating).toBe(true);

  settles[1]?.();
  await second;
  expect(ctx.ui.getState().locating).toBe(false);
});

test("a map client that throws on the fix still lowers the locating flag", async () => {
  const bus = emptyStudioToolBus();
  registerGeolocateTools(bus);
  const map = createMapClientSpy(vi.fn);
  map.tryGeolocate = vi.fn(() => Promise.reject(new Error("the map was destroyed")));
  const ctx = makeCtx(map);

  const result = await bus.dispatch(ctx, "studio.geolocate.confirm", {});

  expect(result.ok).toBe(false);
  expect(ctx.ui.getState().locating).toBe(false);
});
