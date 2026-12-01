import type { Geometry } from "geojson";
import { beforeEach, expect, test, vi } from "vite-plus/test";

import type {
  CategoryOverlays,
  ItinerarySegment,
  ItineraryWithDetails,
  Layers,
  TileSchema,
} from "@mountaya/client";
import type { MapClient, OverlayFeature } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { manualClock } from "../../seams/rules/clock.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import {
  type FakeViewer,
  fakeStudioCache,
  fakeViewer,
  studioToolBus,
} from "../../testing/studio.js";
import { fakeStudioUrlSeam } from "../../testing/urlSeam.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { entitlementWithheld } from "../../viewer/rules/viewer.js";

// sampleAlongSegment resolves the overlay's vector layers from the manifest via
// the hookless fetchLayers, so a hoisted holder backs that one module while every
// other REST call stays real.
const layersData = vi.hoisted(() => ({ value: undefined as Layers | undefined }));
const fetchLayersSpy = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => layersData.value as Layers),
);

vi.mock("./restLayers.js", async () => {
  const actual = await vi.importActual<typeof import("./restLayers.js")>("./restLayers.js");

  return { ...actual, fetchLayers: fetchLayersSpy };
});

/** vectorSource builds a vector tile source whose layer ids are the query scope. */
const vectorSource = (id: string, layerIds: string[]): TileSchema.TileSource =>
  ({
    id,
    layers: layerIds.map((layerId) => ({ id: layerId, source_layer: layerId })),
    tiles: [],
    type: "vector",
    zoom_max: 14,
    zoom_min: 0,
  }) as unknown as TileSchema.TileSource;

/** rasterSource builds a raster overlay source, which carries no vector query layers. */
const rasterSource = (id: string): TileSchema.TileSource =>
  ({
    id,
    layers: [],
    tiles: [],
    type: "raster",
    zoom_max: 14,
    zoom_min: 0,
  }) as TileSchema.TileSource;

/** overlayCategory packs sources under a slug inside one manifest category. */
const overlayCategory = (slug: string, sources: TileSchema.TileSource[]): CategoryOverlays =>
  ({ children: [{ slug, sources }], slug: `${slug}-category` }) as unknown as CategoryOverlays;

/** layersWith assembles a manifest carrying the given overlay categories. */
const layersWith = (overlays: CategoryOverlays[]): Layers =>
  ({
    itineraries: { sources: [] },
    overlays,
    terrains: [],
    zones: { sources: [] },
  }) as unknown as Layers;

const lineSegment = (id: string, coordinates: GeoJSON.Position[]): ItinerarySegment => {
  const geojson: Geometry = {
    geometries: [{ coordinates, type: "LineString" }],
    type: "GeometryCollection",
  };

  return {
    altitude_max: null,
    altitude_min: null,
    ascent: null,
    color: null,
    created_at: new Date("2024-01-01T00:00:00Z"),
    created_by: { id: "user-1" },
    descent: null,
    description: null,
    distance: null,
    duration: null,
    geojson,
    gradient_max: null,
    gradient_min: null,
    group_id: null,
    id,
    itinerary_id: "itin-1",
    mode: "linestring",
    name: id,
    position: 0,
    revision: 1,
    road_access_info: null,
    slope_info: [],
    speed: null,
    start_at: null,
    steps: [],
    surface_info: [],
    trail_difficulty_info: [],
    speed_info: [],
    way_type_info: [],
  };
};

const makeItinerary = (segments: ItinerarySegment[]): ItineraryWithDetails => ({
  activity_id: "activity-1",
  ascent: null,
  count: { groups: 0, segments: segments.length, waypoints: 0 },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  distance: null,
  groups: [],
  has_unpublished_changes: false,
  id: "itin-1",
  is_private: true,
  is_verified: false,
  name: "Test itinerary",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  etag: '"d1"',
  segments,
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [],
});

/** makeCtx wires a ctx with the api seam (for the manifest fetch) and a given map. */
const makeCtx = (
  itinerary: ItineraryWithDetails | null,
  map: MapClient | null,
  options: { noApi?: boolean; withoutOverlays?: boolean } = {},
): StudioToolContext => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(itinerary);
  // A member of an organization, who holds the overlays, unless the case says otherwise.
  const viewer = fakeViewer();
  if (!options.withoutOverlays) {
    viewer.setEntitlements("map-overlays");
  }

  return {
    api: options.noApi
      ? undefined
      : {
          cache: fakeStudioCache(),
          client: fakeStudioClient(),
          persistence: restStudioPersistence(fakeStudioClient()),
        },
    // The signed-in studio surface grant: authenticated + the additive embed
    // display peer. The display verbs (studio.overlay.set, studio.overlay.category.set)
    // are embed-capable; the SAMPLE tools in this suite stay authenticated, so all run
    // under this ctx. The embed-manifest assertions below build their own ["embedding"] set.
    capabilities: new Set<StudioCapability>(["authenticated", "embedding"]),
    map,
    saveFile: inertStudioSaveFile,
    ui,
    viewer,
  };
};

const run = (ctx: StudioToolContext, name: string, input: unknown) => {
  const bus = studioToolBus();

  return bus.dispatch(ctx, name, input);
};

beforeEach(() => {
  layersData.value = undefined;
  fetchLayersSpy.mockClear();
});

test("studio.overlay.set activates an overlay by slug", async () => {
  const ctx = makeCtx(null, null);

  const result = await run(ctx, "studio.overlay.set", { overlay: "slopes" });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeOverlay).toBe("slopes");
});

test("studio.overlay.set refuses a slug for a viewer who does not hold map-overlays, and writes nothing", async () => {
  // For a viewer the scope in view does not answer map-overlays for, whether its organization's
  // agreement or, under a publishable key, its safety rules withhold it, the map draws no
  // overlay: the slug is refused rather than kept for a map that will never draw it.
  const ctx = makeCtx(null, null, { withoutOverlays: true });
  const before = ctx.ui.getState();

  const result = await run(ctx, "studio.overlay.set", { overlay: "wind" });

  expect(result).toEqual(entitlementWithheld("map-overlays"));
  expect(ctx.ui.getState().activeOverlay).toBeNull();
  expect(ctx.ui.getState()).toBe(before);
});

test("studio.overlay.set clears the overlay for a viewer who does not hold map-overlays", async () => {
  // An overlay left from a scope that drew it can always be taken off.
  const ctx = makeCtx(null, null);
  await run(ctx, "studio.overlay.set", { overlay: "slopes" });
  (ctx.viewer as FakeViewer).setEntitlements();

  const result = await run(ctx, "studio.overlay.set", { overlay: null });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeOverlay).toBeNull();
});

test("studio.overlay.sampleAt reads the manifest of the scope the studio is in", async () => {
  // The scope's manifest lists that scope's overlays, and names the scope in every tile URL, so
  // the handler reads the one the map draws from.
  layersData.value = layersWith([
    overlayCategory("temperature", [vectorSource("temperature-src", ["temp-cells"])]),
  ]);
  const ctx: StudioToolContext = {
    ...makeCtx(
      null,
      createMapClientSpy(vi.fn, { queryOverlayFeaturesAt: vi.fn((): OverlayFeature[] => []) }),
    ),
    url: fakeStudioUrlSeam({ organization_id: "org-1" }),
  };

  const result = await run(ctx, "studio.overlay.sampleAt", {
    lngLat: [6.87, 45.92],
    overlay: "temperature",
  });

  expect(result).toMatchObject({ ok: true });
  expect(fetchLayersSpy).toHaveBeenCalledWith(expect.anything(), expect.anything(), "org-1");
});

test("studio.overlay.set clears the active overlay when passed null", async () => {
  const ctx = makeCtx(null, null);

  await run(ctx, "studio.overlay.set", { overlay: "slopes" });
  await run(ctx, "studio.overlay.set", { overlay: null });

  expect(ctx.ui.getState().activeOverlay).toBeNull();
});

test("studio.overlay.sampleAlongSegment enables the overlay, scopes the query, frames, waits, and samples", async () => {
  layersData.value = layersWith([
    overlayCategory("temperature", [vectorSource("temperature-src", ["temp-cells"])]),
  ]);

  const queryOverlayFeaturesAt = vi.fn((): OverlayFeature[] => [{ temperature: 27 }]);
  const map = createMapClientSpy(vi.fn, { queryOverlayFeaturesAt });
  const ctx = makeCtx(
    makeItinerary([
      lineSegment("seg-a", [
        [0, 0],
        [3, 0],
      ]),
    ]),
    map,
  );

  const result = await run(ctx, "studio.overlay.sampleAlongSegment", {
    overlay: "temperature",
    samples: 4,
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(true);
  // The overlay is enabled (visible feedback) ...
  expect(ctx.ui.getState().activeOverlay).toBe("temperature");
  // ... the query is scoped to the resolved vector layer ids (defeating the
  // React-timing race), the segment is framed, and the render is awaited ...
  expect(map.setOverlayQueryLayers).toHaveBeenCalledWith(["temp-cells"]);
  expect(map.fitBounds).toHaveBeenCalledTimes(1);
  expect(map.waitForRender).toHaveBeenCalledTimes(1);
  // ... then one query per sample point along the line.
  expect(queryOverlayFeaturesAt).toHaveBeenCalledTimes(4);

  expect(result).toMatchObject({
    data: {
      overlay: "temperature",
      samples: [
        { distanceKm: expect.closeTo(0, 5), properties: [{ temperature: 27 }] },
        { properties: [{ temperature: 27 }] },
        { properties: [{ temperature: 27 }] },
        { properties: [{ temperature: 27 }] },
      ],
    },
  });
});

test("studio.overlay.sampleAlongSegment scopes the query BEFORE awaiting the render", async () => {
  layersData.value = layersWith([
    overlayCategory("temperature", [vectorSource("temperature-src", ["temp-cells"])]),
  ]);

  // Record the call order: the explicit query scoping must precede waitForRender
  // so the sample reads a scoped query no matter when the React overlay hook
  // runs.
  const order: string[] = [];
  const map = createMapClientSpy(vi.fn, {
    setOverlayQueryLayers: () => order.push("setOverlayQueryLayers"),
    waitForRender: () => {
      order.push("waitForRender");

      return Promise.resolve();
    },
  });
  const ctx = makeCtx(
    makeItinerary([
      lineSegment("seg-a", [
        [0, 0],
        [3, 0],
      ]),
    ]),
    map,
  );

  await run(ctx, "studio.overlay.sampleAlongSegment", {
    overlay: "temperature",
    segmentId: "seg-a",
  });

  expect(order).toEqual(["setOverlayQueryLayers", "waitForRender"]);
});

test("studio.overlay.sampleAlongSegment fails for a raster overlay with no vector layers", async () => {
  layersData.value = layersWith([overlayCategory("clouds", [rasterSource("clouds-src")])]);
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(
    makeItinerary([
      lineSegment("seg-a", [
        [0, 0],
        [3, 0],
      ]),
    ]),
    map,
  );

  const result = await run(ctx, "studio.overlay.sampleAlongSegment", {
    overlay: "clouds",
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(false);
  // The overlay was never enabled and nothing was sampled.
  expect(ctx.ui.getState().activeOverlay).toBeNull();
  expect(map.queryOverlayFeaturesAt).not.toHaveBeenCalled();
});

test("studio.overlay.sampleAlongSegment fails with no map mounted", async () => {
  layersData.value = layersWith([
    overlayCategory("temperature", [vectorSource("temperature-src", ["temp-cells"])]),
  ]);
  const ctx = makeCtx(
    makeItinerary([
      lineSegment("seg-a", [
        [0, 0],
        [3, 0],
      ]),
    ]),
    null,
  );

  const result = await run(ctx, "studio.overlay.sampleAlongSegment", {
    overlay: "temperature",
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(false);
  expect(fetchLayersSpy).not.toHaveBeenCalled();
});

test("studio.overlay.sampleAlongSegment fails when the segment has no line geometry", async () => {
  layersData.value = layersWith([
    overlayCategory("temperature", [vectorSource("temperature-src", ["temp-cells"])]),
  ]);
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(makeItinerary([lineSegment("seg-a", [[0, 0]])]), map);

  const result = await run(ctx, "studio.overlay.sampleAlongSegment", {
    overlay: "temperature",
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(false);
});

test("studio.overlay.sampleAlongSegment is authenticated-capability and reaches the model", () => {
  const bus = studioToolBus();

  // It stays in the manifest, unlike the studio.terrain.sample* twins. Those are
  // hidden because the Data API measures the surface without the viewport limit;
  // weather and snow have no such server twin, so hiding this would leave the model
  // unable to read an overlay's numbers at all while the prompt still describes how.
  const registered = bus
    .registered()
    .find((tool) => tool.name === "studio.overlay.sampleAlongSegment");
  expect(registered?.capability).toBe("authenticated");
  expect(registered?.agentHidden).toBeUndefined();

  // Staying in the manifest does not open it to an embed: its capability is `authenticated`.
  const embed = bus.manifest(new Set<StudioCapability>(["embedding"])).map((entry) => entry.name);
  expect(embed).not.toContain("studio.overlay.sampleAlongSegment");

  for (const capabilities of [["authenticated"], ["authenticated", "editor", "embedding"]]) {
    const names = bus
      .manifest(new Set<StudioCapability>(capabilities as StudioCapability[]))
      .map((entry) => entry.name);
    expect(names).toContain("studio.overlay.sampleAlongSegment");
  }
});

test("studio.overlay.category.set stores the slug on the ui store", async () => {
  const ctx = makeCtx(null, null);

  const result = await run(ctx, "studio.overlay.category.set", { slug: "weather" });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeOverlayCategorySlug).toBe("weather");
});

test("studio.overlay.category.set clears the slug when passed null", async () => {
  const ctx = makeCtx(null, null);

  await run(ctx, "studio.overlay.category.set", { slug: "weather" });
  const cleared = await run(ctx, "studio.overlay.category.set", { slug: null });

  expect(cleared.ok).toBe(true);
  expect(ctx.ui.getState().activeOverlayCategorySlug).toBeNull();
});

test("studio.overlay.category.set rejects a non-string slug", async () => {
  const ctx = makeCtx(null, null);

  const result = await run(ctx, "studio.overlay.category.set", { slug: 42 });

  expect(result).toMatchObject({ ok: false });
  expect(ctx.ui.getState().activeOverlayCategorySlug).toBeNull();
});

test("studio.overlay.category.set rejects an empty slug", async () => {
  const ctx = makeCtx(null, null);

  const result = await run(ctx, "studio.overlay.category.set", { slug: "" });

  expect(result).toMatchObject({ ok: false });
  expect(ctx.ui.getState().activeOverlayCategorySlug).toBeNull();
});

test("studio.overlay.category.set runs under an embed-only surface (a display verb)", async () => {
  const ctx = makeCtx(null, null);
  ctx.capabilities = new Set<StudioCapability>(["embedding"]);

  const result = await run(ctx, "studio.overlay.category.set", { slug: "weather" });

  // It writes only the UI store, so the public embedded studio drives its layers
  // panel through it: the embed grant alone clears the gate.
  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeOverlayCategorySlug).toBe("weather");
});

test("studio.overlay.category.set is present in the embed manifest", () => {
  const bus = studioToolBus();

  const embed = bus.manifest(new Set<StudioCapability>(["embedding"])).map((entry) => entry.name);
  expect(embed).toContain("studio.overlay.category.set");
});

test("studio.overlay.sampleAlongSegment reports coverage in the data, not only the summary", async () => {
  // The model reasons over `data`. A coverage count that lives only in the prose
  // summary is a number it cannot use, and the failure it prevents is silent:
  // averaging a temperature across points that returned no feature at all, then
  // reporting it as the temperature of the whole route.
  layersData.value = layersWith([
    overlayCategory("temperature", [vectorSource("temperature-src", ["temp-cells"])]),
  ]);

  // Only the first point has a feature: the other two are gaps.
  let call = 0;
  const queryOverlayFeaturesAt = vi.fn((): OverlayFeature[] => {
    call += 1;

    return call === 1 ? [{ temperature: 4 }] : [];
  });
  const ctx = makeCtx(
    makeItinerary([
      lineSegment("seg-a", [
        [0, 0],
        [3, 0],
      ]),
    ]),
    createMapClientSpy(vi.fn, { queryOverlayFeaturesAt }),
  );

  // Dispatched by its literal name, so the answer is typed by the verb's own output.
  const result = await studioToolBus().dispatch(ctx, "studio.overlay.sampleAlongSegment", {
    overlay: "temperature",
    samples: 3,
    segmentId: "seg-a",
  });

  expect(result).toMatchObject({ data: { count: 3, coveredCount: 1 } });
  expect(result.ok ? typeof result.data.totalDistanceKm : "").toBe("number");
});

test("studio.overlay.sampleAt says whether it read anything", async () => {
  // An empty properties array means "no reading here", not "a reading of zero".
  // Without `covered` the model has to infer that from an array length, and the
  // two look identical once the payload is trimmed.
  layersData.value = layersWith([
    overlayCategory("temperature", [vectorSource("temperature-src", ["temp-cells"])]),
  ]);

  const ctx = makeCtx(
    null,
    createMapClientSpy(vi.fn, { queryOverlayFeaturesAt: vi.fn((): OverlayFeature[] => []) }),
  );

  const result = await run(ctx, "studio.overlay.sampleAt", {
    lngLat: [6.87, 45.92],
    overlay: "temperature",
  });

  expect(result).toMatchObject({ data: { covered: false } });
});

test("studio.overlay.sampleAt reads the manifest the host already holds, and asks again only for a slug it lacks", async () => {
  // A model samples repeatedly; a manifest round trip per sample is a request the held manifest
  // already answers.
  const held = layersWith([
    overlayCategory("temperature", [vectorSource("temperature-src", ["temp-cells"])]),
  ]);
  layersData.value = layersWith([
    overlayCategory("temperature", [vectorSource("temperature-src", ["temp-cells"])]),
    overlayCategory("snow", [vectorSource("snow-src", ["snow-cells"])]),
  ]);
  const ctx = makeCtx(
    null,
    createMapClientSpy(vi.fn, { queryOverlayFeaturesAt: vi.fn((): OverlayFeature[] => []) }),
  );
  ctx.api?.cache.set({ kind: "layers" }, held);

  const fromHeld = await run(ctx, "studio.overlay.sampleAt", {
    lngLat: [6.87, 45.92],
    overlay: "temperature",
  });

  expect(fromHeld).toMatchObject({ ok: true });
  expect(fetchLayersSpy).not.toHaveBeenCalled();

  const fetched = await run(ctx, "studio.overlay.sampleAt", {
    lngLat: [6.87, 45.92],
    overlay: "snow",
  });

  expect(fetched).toMatchObject({ ok: true });
  expect(fetchLayersSpy).toHaveBeenCalledOnce();
});

test("studio.overlay.sampleAt answers no-map for a map unmounted while the manifest is read", async () => {
  layersData.value = layersWith([
    overlayCategory("temperature", [vectorSource("temperature-src", ["temp-cells"])]),
  ]);
  const map = createMapClientSpy(vi.fn);
  let mounted: MapClient | null = map;
  const ctx = makeCtx(null, map);
  Object.defineProperty(ctx, "map", { get: () => mounted });
  // The host unmounts the map while the manifest is read.
  fetchLayersSpy.mockImplementationOnce(async () => {
    mounted = null;

    return layersData.value as Layers;
  });

  const result = await run(ctx, "studio.overlay.sampleAt", {
    lngLat: [6.87, 45.92],
    overlay: "temperature",
  });

  expect(result).toMatchObject({ code: "no-map", ok: false });
  expect(map.setOverlayQueryLayers).not.toHaveBeenCalled();
  expect(ctx.ui.getState().activeOverlay).toBeNull();
});

/** oneSegmentItinerary is an open itinerary whose one segment runs along the equator. */
const oneSegmentItinerary = (): ItineraryWithDetails =>
  makeItinerary([
    lineSegment("seg-a", [
      [0, 0],
      [3, 0],
    ]),
  ]);

test("the sample tools refuse a viewer who does not hold map-overlays before the manifest is read", async () => {
  layersData.value = layersWith([
    overlayCategory("temperature-actual", [vectorSource("temperature-src", ["temp-cells"])]),
  ]);
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(oneSegmentItinerary(), map, { withoutOverlays: true });
  ctx.ui.getState().setActiveOverlay("slopes");

  const atPoint = await run(ctx, "studio.overlay.sampleAt", {
    lngLat: [6.86, 45.83],
    overlay: "temperature-actual",
    timestamp: "2026-03-14T09:00:00Z",
  });
  const alongSegment = await run(ctx, "studio.overlay.sampleAlongSegment", {
    overlay: "temperature-actual",
    segmentId: "seg-a",
  });

  expect(atPoint).toEqual(entitlementWithheld("map-overlays"));
  expect(alongSegment).toEqual(entitlementWithheld("map-overlays"));
  // Nothing moved: the overlay the reader had stays, no instant is pinned, nothing is queried.
  expect(fetchLayersSpy).not.toHaveBeenCalled();
  expect(ctx.ui.getState().activeOverlay).toBe("slopes");
  expect(ctx.ui.getState().overlayTimestamp).toBeNull();
  expect(map.setOverlayQueryLayers).not.toHaveBeenCalled();
  expect(map.fitBounds).not.toHaveBeenCalled();
  expect(map.queryOverlayFeaturesAt).not.toHaveBeenCalled();
});

test("the sample tools answer not-found for a slug the manifest does not hold, and name where to look", async () => {
  layersData.value = layersWith([
    overlayCategory("temperature", [vectorSource("temperature-src", ["temp-cells"])]),
  ]);
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(oneSegmentItinerary(), map);

  const atPoint = await run(ctx, "studio.overlay.sampleAt", {
    lngLat: [6.86, 45.83],
    overlay: "temprature",
  });
  const alongSegment = await run(ctx, "studio.overlay.sampleAlongSegment", {
    overlay: "temprature",
    segmentId: "seg-a",
  });

  for (const result of [atPoint, alongSegment]) {
    expect(result).toMatchObject({ code: "not-found", ok: false });
    expect(result.ok ? "" : result.error).toContain("studio.overlay.listAvailable");
    expect(result.ok ? "" : result.error).not.toMatch(/raster|terrain/);
  }

  expect(ctx.ui.getState().activeOverlay).toBeNull();
});

test("the sample tools answer invalid-input for an overlay with no vector layer, and name the terrain tools", async () => {
  layersData.value = layersWith([overlayCategory("clouds", [rasterSource("clouds-src")])]);
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(null, map);

  const result = await run(ctx, "studio.overlay.sampleAt", {
    lngLat: [6.86, 45.83],
    overlay: "clouds",
  });

  expect(result).toMatchObject({ code: "invalid-input", ok: false });
  expect(result.ok ? "" : result.error).toContain("studio.terrain");
  expect(ctx.ui.getState().activeOverlay).toBeNull();
});

test("studio.overlay.sampleAlongSegment tells apart no open itinerary, an unknown segment and one with no line", async () => {
  layersData.value = layersWith([
    overlayCategory("temperature", [vectorSource("temperature-src", ["temp-cells"])]),
  ]);
  const input = { overlay: "temperature", segmentId: "seg-a" };

  const closed = await run(
    makeCtx(null, createMapClientSpy(vi.fn)),
    "studio.overlay.sampleAlongSegment",
    input,
  );
  const unknown = await run(
    makeCtx(oneSegmentItinerary(), createMapClientSpy(vi.fn)),
    "studio.overlay.sampleAlongSegment",
    { ...input, segmentId: "seg-z" },
  );
  const pointOnly = await run(
    makeCtx(makeItinerary([lineSegment("seg-a", [[0, 0]])]), createMapClientSpy(vi.fn)),
    "studio.overlay.sampleAlongSegment",
    input,
  );

  expect(closed).toMatchObject({ code: "no-session", ok: false });
  expect(unknown).toMatchObject({ code: "not-found", ok: false });
  expect(pointOnly).toMatchObject({ code: "invalid-input", ok: false });
  // Each is refused before the manifest is asked for.
  expect(fetchLayersSpy).not.toHaveBeenCalled();
});

test("studio.overlay.sampleAlongSegment reads twelve points when the caller names no count", async () => {
  layersData.value = layersWith([
    overlayCategory("temperature", [vectorSource("temperature-src", ["temp-cells"])]),
  ]);
  const queryOverlayFeaturesAt = vi.fn((): OverlayFeature[] => [{ temperature: 4 }]);
  const ctx = makeCtx(oneSegmentItinerary(), createMapClientSpy(vi.fn, { queryOverlayFeaturesAt }));

  const result = await run(ctx, "studio.overlay.sampleAlongSegment", {
    overlay: "temperature",
    segmentId: "seg-a",
  });

  expect(result).toMatchObject({ data: { count: 12, coveredCount: 12 }, ok: true });
  expect(queryOverlayFeaturesAt).toHaveBeenCalledTimes(12);
});

/** temperatureManifest is a manifest that holds one vector overlay, `temperature`. */
const temperatureManifest = (): Layers =>
  layersWith([overlayCategory("temperature", [vectorSource("temperature-src", ["temp-cells"])])]);

/**
 * orderedMap is a map spy that records the order of the calls a sample makes, and whose wait
 * for the overlay answers what a case says.
 */
const orderedMap = (mounted: Promise<boolean> | boolean = true) => {
  const order: string[] = [];
  const map = createMapClientSpy(vi.fn, {
    fitBounds: () => {
      order.push("fitBounds");
    },
    queryOverlayFeaturesAt: (): OverlayFeature[] => {
      order.push("queryOverlayFeaturesAt");

      return [{ temperature: 27 }];
    },
    setOverlayQueryLayers: () => {
      order.push("setOverlayQueryLayers");
    },
    waitForCategoryOverlay: (slug) => {
      order.push(`waitForCategoryOverlay:${slug}`);

      return Promise.resolve(mounted);
    },
    waitForRender: () => {
      order.push("waitForRender");

      return Promise.resolve();
    },
  });

  return { map, order };
};

test("studio.overlay.sampleAt waits for the overlay it enabled to be on the map, then for its render, and reads after both", async () => {
  layersData.value = temperatureManifest();
  const { map, order } = orderedMap();

  const result = await run(makeCtx(null, map), "studio.overlay.sampleAt", {
    lngLat: [6.87, 45.92],
    overlay: "temperature",
  });

  expect(result).toMatchObject({ data: { covered: true }, ok: true });
  expect(order).toEqual([
    "setOverlayQueryLayers",
    "fitBounds",
    "waitForCategoryOverlay:temperature",
    "waitForRender",
    "queryOverlayFeaturesAt",
  ]);
});

test("studio.overlay.sampleAlongSegment waits for the overlay it enabled before the render it samples", async () => {
  layersData.value = temperatureManifest();
  const { map, order } = orderedMap();

  const result = await run(
    makeCtx(oneSegmentItinerary(), map),
    "studio.overlay.sampleAlongSegment",
    {
      overlay: "temperature",
      samples: 2,
      segmentId: "seg-a",
    },
  );

  expect(result.ok).toBe(true);
  expect(order).toEqual([
    "setOverlayQueryLayers",
    "fitBounds",
    "waitForCategoryOverlay:temperature",
    "waitForRender",
    "queryOverlayFeaturesAt",
    "queryOverlayFeaturesAt",
  ]);
});

test("a sample reads nothing until the overlay it enabled is on the map", async () => {
  layersData.value = temperatureManifest();
  let mount: (mounted: boolean) => void = () => undefined;
  const { map, order } = orderedMap(
    new Promise<boolean>((resolve) => {
      mount = resolve;
    }),
  );

  const sampling = run(makeCtx(null, map), "studio.overlay.sampleAt", {
    lngLat: [6.87, 45.92],
    overlay: "temperature",
  });
  await vi.waitFor(() => expect(order).toContain("waitForCategoryOverlay:temperature"));

  // The binding has not mounted the overlay yet: no render is awaited and nothing is read.
  expect(order).not.toContain("waitForRender");
  expect(order).not.toContain("queryOverlayFeaturesAt");

  mount(true);

  expect(await sampling).toMatchObject({ data: { covered: true }, ok: true });
});

test("a sample of an overlay the map never draws answers a refusal once its deadline passes, and reads nothing", async () => {
  layersData.value = temperatureManifest();
  const clock = manualClock();
  const order: string[] = [];
  const map = createMapClientSpy(vi.fn, {
    queryOverlayFeaturesAt: (): OverlayFeature[] => {
      order.push("queryOverlayFeaturesAt");

      return [];
    },
    // No binding mounts the overlay, so the wait ends on its signal alone.
    waitForCategoryOverlay: (_slug, options) =>
      new Promise<boolean>((resolve) => {
        options?.signal?.addEventListener("abort", () => resolve(false));
      }),
    waitForRender: () => {
      order.push("waitForRender");

      return Promise.resolve();
    },
  });
  const ctx = { ...makeCtx(null, map), clock };

  const sampling = run(ctx, "studio.overlay.sampleAt", {
    lngLat: [6.87, 45.92],
    overlay: "temperature",
  });
  await vi.waitFor(() => expect(map.waitForCategoryOverlay).toHaveBeenCalledTimes(1));
  clock.advance(60_000);
  const result = await sampling;

  expect(result).toMatchObject({ code: "no-map", ok: false });
  expect(result.ok ? "" : result.error).toContain('"temperature"');
  expect(order).toEqual([]);
});

test("a sample whose overlay is on the map leaves no deadline armed on the clock", async () => {
  layersData.value = temperatureManifest();
  const armed = { cancelled: 0, started: 0 };
  const clock = {
    after: () => {
      armed.started += 1;

      return () => {
        armed.cancelled += 1;
      };
    },
    now: () => 0,
  };
  const { map } = orderedMap();

  await run({ ...makeCtx(null, map), clock }, "studio.overlay.sampleAt", {
    lngLat: [6.87, 45.92],
    overlay: "temperature",
  });

  expect(armed).toEqual({ cancelled: 1, started: 1 });
});
