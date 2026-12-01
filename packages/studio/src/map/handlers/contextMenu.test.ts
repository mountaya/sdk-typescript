import { expect, test, vi } from "vite-plus/test";

import type {
  ContextMenuZone,
  MapClient,
  OverlayFeature,
  PoiInfo,
} from "@mountaya/elements/editor";
import { STEEPNESS_OVERLAY_SLUG } from "@mountaya/elements/profile";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeViewer, studioToolBus } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

// The pixel the fake map projects any coordinate to, the points-of-interest it
// reports there, and a sample active-overlay feature, so a test can assert the
// open tool reads the map and stores exactly what the renderer returned.
const PROJECTED_POINT: [number, number] = [320, 240];
const restaurant: PoiInfo = { category: "restaurant", id: "4021", name: "Refuge du Goûter" };
const weatherCell: OverlayFeature = { temperature_c: 4, wind_speed: 12 };
// A zone the right-click can land inside, so a test can assert the open tool
// resolves and stores it alongside the POIs/overlay readouts.
const closureZone: ContextMenuZone = {
  description: "Avalanche danger",
  endAt: 1_700_003_600,
  id: "zone-1",
  level: "danger",
  name: "Couloir Nord",
  organizationId: "org-1",
  startAt: 1_700_000_000,
};

/**
 * fakeMapClient returns a MapClient whose project, queryPoisAt,
 * queryOverlayFeaturesAt, and zoneAtPoint return fixed values, so the
 * context-menu tool can assert it resolved the popup pixel, the POIs, the active
 * overlay's features, and the zone from the map without a real renderer. Every
 * command is a spy over the shared stub, so the seeded readers are still
 * observable. zoneAtPoint defaults to null (no zone under the cursor).
 */
const fakeMapClient = (
  pois: PoiInfo[],
  overlayFeatures: OverlayFeature[] = [],
  zone: ContextMenuZone | null = null,
): MapClient =>
  createMapClientSpy(vi.fn, {
    project: (): [number, number] => PROJECTED_POINT,
    queryOverlayFeaturesAt: (): OverlayFeature[] => overlayFeatures,
    queryPoisAt: (): PoiInfo[] => pois,
    zoneAtPoint: (): ContextMenuZone | null => zone,
  });

// The context-menu tools are embed-capable display verbs (read-only readouts), so the
// ctx carries the embed grant: the display peer both the authenticated studio and the
// public embed hold. Without it the bus denies the dispatch on the capability gate.
const makeCtx = (map: MapClient | null): StudioToolContext => ({
  capabilities: new Set<StudioCapability>(["authenticated", "embedding"]),
  map,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

/** withOverlays is the viewer of an organization member, who holds `map-overlays`. */
const withOverlays = (): StudioToolContext["viewer"] => {
  const viewer = fakeViewer();
  viewer.setEntitlements("map-overlays");

  return viewer;
};

test("studio.contextmenu.open resolves the pixel and POIs from the map and fills the slot", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient([restaurant]);
  const ctx = makeCtx(map);

  const result = await bus.dispatch(ctx, "studio.contextmenu.open", { lngLat: [6.88, 45.85] });

  expect(result.ok).toBe(true);
  // The tool projected the coordinate to a pixel and queried the POIs there,
  // rather than expecting the caller to supply either.
  expect(map.project).toHaveBeenCalledWith([6.88, 45.85]);
  expect(map.queryPoisAt).toHaveBeenCalledWith([6.88, 45.85]);
  expect(ctx.ui.getState().contextMenu).toEqual({
    lngLat: [6.88, 45.85],
    overlayFeatures: [],
    point: PROJECTED_POINT,
    pois: [restaurant],
    zone: null,
  });
});

test("studio.contextmenu.open resolves the active overlay's features from the map and fills the slot", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient([], [weatherCell]);
  const ctx = makeCtx(map);

  await bus.dispatch(ctx, "studio.contextmenu.open", { lngLat: [6.88, 45.85] });

  // The tool queried the active overlay's features at the coordinate and stored
  // them on the slot alongside the POIs (none here).
  expect(map.queryOverlayFeaturesAt).toHaveBeenCalledWith([6.88, 45.85]);
  expect(ctx.ui.getState().contextMenu).toEqual({
    lngLat: [6.88, 45.85],
    overlayFeatures: [weatherCell],
    point: PROJECTED_POINT,
    pois: [],
    zone: null,
  });
});

test("studio.contextmenu.open stores an empty POI list when the map reports none", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(fakeMapClient([]));

  await bus.dispatch(ctx, "studio.contextmenu.open", { lngLat: [2.35, 48.85] });

  // No POI under the cursor still opens the menu: the coordinate-only floor.
  expect(ctx.ui.getState().contextMenu).toEqual({
    lngLat: [2.35, 48.85],
    overlayFeatures: [],
    point: PROJECTED_POINT,
    pois: [],
    zone: null,
  });
});

test("studio.contextmenu.open resolves the zone under the cursor and stores its details", async () => {
  const bus = studioToolBus();
  const map = fakeMapClient([], [], closureZone);
  const ctx = makeCtx(map);

  await bus.dispatch(ctx, "studio.contextmenu.open", { lngLat: [6.88, 45.85] });

  // The tool queried the zone at the coordinate and stored it on the slot
  // alongside the (empty here) POIs/overlay readouts, so the popup can render the
  // zone section.
  expect(map.zoneAtPoint).toHaveBeenCalledWith([6.88, 45.85]);
  expect(ctx.ui.getState().contextMenu).toEqual({
    lngLat: [6.88, 45.85],
    overlayFeatures: [],
    point: PROJECTED_POINT,
    pois: [],
    zone: closureZone,
  });
});

test("studio.contextmenu.open fails when no map is mounted", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(null);

  const result = await bus.dispatch(ctx, "studio.contextmenu.open", { lngLat: [6.88, 45.85] });

  expect(result).toMatchObject({ ok: false });
  expect(ctx.ui.getState().contextMenu).toBeNull();
});

test("studio.contextmenu.open rejects a coordinate that is not a [lng, lat] pair", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(fakeMapClient([]));

  const result = await bus.dispatch(ctx, "studio.contextmenu.open", { lngLat: [6.88] });

  expect(result).toMatchObject({ ok: false });
  expect(ctx.ui.getState().contextMenu).toBeNull();
});

test("studio.contextmenu.close clears the menu slot", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx(fakeMapClient([restaurant]));

  await bus.dispatch(ctx, "studio.contextmenu.open", { lngLat: [6.88, 45.85] });
  await bus.dispatch(ctx, "studio.contextmenu.close", {});

  expect(ctx.ui.getState().contextMenu).toBeNull();
});

test("studio.contextmenu.open refuses a point of interest the map client answered that is not one", async () => {
  const bus = studioToolBus();
  // A host's own map client that breaks the shape its type states: a name that is a number.
  const map = createMapClientSpy(vi.fn, {
    project: (): [number, number] => PROJECTED_POINT,
    queryPoisAt: () => [{ category: "restaurant", name: 5 }] as unknown as PoiInfo[],
  });
  const ctx = makeCtx(map);

  const result = await bus.dispatch(ctx, "studio.contextmenu.open", { lngLat: [6.86, 45.83] });

  expect(result).toMatchObject({ code: "internal", ok: false });
  expect(result.ok ? "" : result.error).toContain("queryPoisAt");
  expect(ctx.ui.getState().contextMenu).toBeNull();
});

test("studio.contextmenu.open refuses an overlay feature that holds more than display values", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn, {
    project: (): [number, number] => PROJECTED_POINT,
    queryOverlayFeaturesAt: () => [{ wind: { speed: 12 } }] as unknown as OverlayFeature[],
  });
  const ctx = makeCtx(map);

  const result = await bus.dispatch(ctx, "studio.contextmenu.open", { lngLat: [6.86, 45.83] });

  expect(result).toMatchObject({ code: "internal", ok: false });
  expect(result.ok ? "" : result.error).toContain("queryOverlayFeaturesAt");
  expect(ctx.ui.getState().contextMenu).toBeNull();
});

test("studio.contextmenu.open appends the terrain reading under the cursor to the overlay features", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn, {
    project: (): [number, number] => PROJECTED_POINT,
    queryOverlayFeaturesAt: (): OverlayFeature[] => [weatherCell],
    sampleOverlayAt: (): OverlayFeature => ({ aspect: 200, elevation: 2600, slope: 37 }),
  });
  const ctx = makeCtx(map);
  ctx.ui.getState().setActiveOverlay("temperature");

  await bus.dispatch(ctx, "studio.contextmenu.open", { lngLat: [6.86, 45.83] });

  // With another overlay active the reading is the triple alone, after the overlay's own features.
  expect(ctx.ui.getState().contextMenu?.overlayFeatures).toEqual([
    weatherCell,
    { aspect: 200, elevation: 2600, slope: 37 },
  ]);
});

test("studio.contextmenu.open states the steepness band of the slope while the steepness overlay is active", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn, {
    project: (): [number, number] => PROJECTED_POINT,
    sampleOverlayAt: (): OverlayFeature => ({ aspect: 200, elevation: 2600, slope: 37 }),
  });
  // A member of an organization, whose map draws the steepness overlay.
  const ctx: StudioToolContext = { ...makeCtx(map), viewer: withOverlays() };
  ctx.ui.getState().setActiveOverlay(STEEPNESS_OVERLAY_SLUG);

  await bus.dispatch(ctx, "studio.contextmenu.open", { lngLat: [6.86, 45.83] });

  expect(ctx.ui.getState().contextMenu?.overlayFeatures.at(-1)).toEqual({
    aspect: 200,
    elevation: 2600,
    slope: 37,
    steepness_class: "35-40",
  });
});

test("studio.contextmenu.open states no steepness band for a viewer who does not hold map-overlays", async () => {
  // The store keeps a steepness slug a link named, but the map draws no overlay for this viewer,
  // so the menu reads the terrain alone.
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn, {
    project: (): [number, number] => PROJECTED_POINT,
    sampleOverlayAt: (): OverlayFeature => ({ aspect: 200, elevation: 2600, slope: 37 }),
  });
  const ctx = makeCtx(map);
  ctx.ui.getState().setActiveOverlay(STEEPNESS_OVERLAY_SLUG);

  await bus.dispatch(ctx, "studio.contextmenu.open", { lngLat: [6.86, 45.83] });

  expect(ctx.ui.getState().contextMenu?.overlayFeatures.at(-1)).toEqual({
    aspect: 200,
    elevation: 2600,
    slope: 37,
  });
});

test("studio.contextmenu.open keeps the channels a terrain reading holds, as studio.terrain.sampleAt does", async () => {
  const bus = studioToolBus();
  // A host's own map client that answers a number that is none for two channels, which the
  // reading's type allows. The menu opens over what the reading does hold.
  const map = createMapClientSpy(vi.fn, {
    project: (): [number, number] => PROJECTED_POINT,
    queryOverlayFeaturesAt: (): OverlayFeature[] => [weatherCell],
    queryPoisAt: (): PoiInfo[] => [restaurant],
    sampleOverlayAt: (): OverlayFeature => ({
      aspect: Number.NaN,
      elevation: 1200,
      slope: Number.NaN,
    }),
  });
  const ctx: StudioToolContext = { ...makeCtx(map), viewer: withOverlays() };
  ctx.ui.getState().setActiveOverlay(STEEPNESS_OVERLAY_SLUG);

  const sampled = await bus.dispatch(ctx, "studio.terrain.sampleAt", { lngLat: [6.86, 45.83] });
  const opened = await bus.dispatch(ctx, "studio.contextmenu.open", { lngLat: [6.86, 45.83] });

  expect(sampled).toMatchObject({ data: { loaded: true, sample: { elevation: 1200 } }, ok: true });
  expect(opened.ok).toBe(true);
  expect(ctx.ui.getState().contextMenu?.pois).toEqual([restaurant]);
  expect(ctx.ui.getState().contextMenu?.overlayFeatures).toEqual([
    weatherCell,
    { elevation: 1200 },
  ]);
});

test("studio.contextmenu.open appends no reading when the terrain reading holds no channel", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn, {
    project: (): [number, number] => PROJECTED_POINT,
    queryOverlayFeaturesAt: (): OverlayFeature[] => [weatherCell],
    sampleOverlayAt: (): OverlayFeature => ({ aspect: null, elevation: null, slope: "steep" }),
  });
  const ctx = makeCtx(map);

  const opened = await bus.dispatch(ctx, "studio.contextmenu.open", { lngLat: [6.86, 45.83] });

  expect(opened.ok).toBe(true);
  expect(ctx.ui.getState().contextMenu?.overlayFeatures).toEqual([weatherCell]);
});

test("studio.contextmenu.open refuses a vector feature that holds a number that is not finite, and says so", async () => {
  const bus = studioToolBus();
  const map = createMapClientSpy(vi.fn, {
    project: (): [number, number] => PROJECTED_POINT,
    queryOverlayFeaturesAt: (): OverlayFeature[] => [{ wind_speed: Number.NaN }],
  });
  const ctx = makeCtx(map);

  const result = await bus.dispatch(ctx, "studio.contextmenu.open", { lngLat: [6.86, 45.83] });

  expect(result).toMatchObject({ code: "internal", ok: false });
  // NaN is a number, so the sentence does not say the client broke its type.
  expect(result.ok ? "" : result.error).not.toContain("not what its type states");
  expect(result.ok ? "" : result.error).toContain("queryOverlayFeaturesAt");
  expect(ctx.ui.getState().contextMenu).toBeNull();
});
