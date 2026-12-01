import { expect, test, vi } from "vite-plus/test";

import type { MapClient } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { type FakeStudioBus, fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

/**
 * discardCtx wires a context the discard tool runs against: a real UI store (the
 * armed session lives here and the teardown clears it), a spy map client (so a
 * test asserts which engine-teardown commands fired), and editor capability (the
 * editBegin tools that arm the sessions under test are editor-gated).
 */
const discardCtx = (bus: FakeStudioBus, map: MapClient): StudioToolContext => ({
  bus,
  capabilities: new Set<StudioCapability>(["authenticated", "editor"]),
  map,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

/** zoneBegin is the minimal valid input for studio.zone.editBegin. */
const zoneBegin = (zoneId: string) => ({
  intent: "create" as const,
  level: "warning" as const,
  mode: "polygon" as const,
  zoneId,
});

/** waypointBegin is the minimal valid input for studio.itinerary.waypoint.editBegin. */
const waypointBegin = (waypointId: string) => ({
  initialColor: "#1971c2",
  initialIcon: "map-pin" as const,
  initialLngLat: null,
  initialName: "",
  intent: "create" as const,
  mode: "point" as const,
  waypointId,
});

test("discardActive discards an armed segment edit and disposes the engine", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = discardCtx(bus, map);
  // Armed through the store, which is the record the begin tool writes: what that tool asks of
  // its context before it arms is its own suite's subject.
  ctx.ui.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-1" });
  expect(ctx.ui.getState().segmentEditSession).not.toBeNull();

  const result = await bus.dispatch(ctx, "studio.edit.discardActive", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().segmentEditSession).toBeNull();
  expect(map.endSegmentEdit).toHaveBeenCalledTimes(1);
});

test("discardActive discards an armed waypoint edit and disposes the engine", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = discardCtx(bus, map);
  await bus.dispatch(ctx, "studio.itinerary.waypoint.editBegin", waypointBegin("wp-1"));
  expect(ctx.ui.getState().waypointEditSession).not.toBeNull();

  const result = await bus.dispatch(ctx, "studio.edit.discardActive", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().waypointEditSession).toBeNull();
  expect(map.endWaypointEdit).toHaveBeenCalledTimes(1);
});

test("discardActive discards an armed zone edit and disposes the engine", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = discardCtx(bus, map);
  await bus.dispatch(ctx, "studio.zone.editBegin", zoneBegin("draft-1"));
  expect(ctx.ui.getState().zoneEditSession).not.toBeNull();

  const result = await bus.dispatch(ctx, "studio.edit.discardActive", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().zoneEditSession).toBeNull();
  expect(map.endZoneEdit).toHaveBeenCalledTimes(1);
});

test("discardActive is a no-op when nothing is armed", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn);
  const ctx = discardCtx(bus, map);

  const result = await bus.dispatch(ctx, "studio.edit.discardActive", {});

  expect(result.ok).toBe(true);
  expect(map.endSegmentEdit).not.toHaveBeenCalled();
  expect(map.endWaypointEdit).not.toHaveBeenCalled();
  expect(map.endZoneEdit).not.toHaveBeenCalled();
});

test("discardActive lets go of what the editor's forms held unsaved", async () => {
  // The guard sends this verb on Discard. A form that stays on screen through the departure must
  // not ask about the same typed words again on the next one.
  const bus = studioToolBus();
  const ctx = discardCtx(bus, createMapClientSpy(vi.fn));
  ctx.ui.getState().setFormUnsaved("itinerary", true);
  ctx.ui.getState().setFormUnsaved("waypointDetails", true);

  await bus.dispatch(ctx, "studio.edit.discardActive", {});

  expect(ctx.ui.getState().itineraryFormUnsaved).toBe(false);
  expect(ctx.ui.getState().waypointDetailsUnsaved).toBe(false);
});
