import { beforeEach, expect, test, vi } from "vite-plus/test";

import type {
  CategoryOverlays,
  ItinerarySegment,
  ItineraryWithDetails,
  Layers,
  Overlay,
  TileSchema,
} from "@mountaya/client";
import type { MapClient, OverlayFeature } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeStudioCache, fakeViewer, studioToolBus } from "../../testing/studio.js";
import { fakeStudioUrlSeam } from "../../testing/urlSeam.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { createUiStore } from "../stores/uiStore.js";

// The introspection + inspection tools resolve the manifest via the hookless
// fetchLayers; a hoisted holder backs that one module while every other REST call
// stays real.
const layersData = vi.hoisted(() => ({ value: undefined as Layers | undefined }));
const fetchLayersSpy = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => layersData.value as Layers),
);

vi.mock("../../layers/handlers/restLayers.js", async () => {
  const actual = await vi.importActual<typeof import("../../layers/handlers/restLayers.js")>(
    "../../layers/handlers/restLayers.js",
  );

  return { ...actual, fetchLayers: fetchLayersSpy };
});

/** vectorOverlay builds a protobuf overlay whose source carries the given vector layer ids. */
const vectorOverlay = (slug: string, layerIds: string[]): Overlay =>
  ({
    capabilities: { client: { timestamp: false }, server: { timestamp: false } },
    content_type: "application/x-protobuf",
    slug,
    sources: [
      {
        id: `${slug}-src`,
        layers: layerIds.map((id) => ({ id, source_layer: id })),
        tiles: [],
        type: "vector",
        zoom_max: 14,
        zoom_min: 0,
      } as unknown as TileSchema.TileSource,
    ],
  }) as unknown as Overlay;

/** rasterOverlay builds a raster overlay (no vector query layers). */
const rasterOverlay = (slug: string, contentType: Overlay["content_type"]): Overlay =>
  ({
    capabilities: { client: { timestamp: false }, server: { timestamp: false } },
    content_type: contentType,
    slug,
    sources: [
      {
        id: `${slug}-src`,
        layers: [],
        tiles: [],
        type: "raster",
        zoom_max: 14,
        zoom_min: 0,
      } as TileSchema.TileSource,
    ],
  }) as unknown as Overlay;

const category = (slug: string, children: Overlay[]): CategoryOverlays =>
  ({ children, slug }) as unknown as CategoryOverlays;

const layersWith = (overlays: CategoryOverlays[]): Layers =>
  ({
    itineraries: { sources: [] },
    overlays,
    terrains: [],
    zones: { sources: [] },
  }) as unknown as Layers;

const lineSegment = (id: string, coordinates: GeoJSON.Position[]): ItinerarySegment => ({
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
  geojson: { geometries: [{ coordinates, type: "LineString" }], type: "GeometryCollection" },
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
});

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

const makeCtx = (
  itinerary: ItineraryWithDetails | null,
  map: MapClient | null,
  overlays: "held" | "withheld" = "held",
): StudioToolContext => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(itinerary);
  // An organization member by default, since the overlay verbs are what a suite reads;
  // "withheld" is the viewer outside an organization.
  const viewer = fakeViewer();
  if (overlays === "held") {
    viewer.setEntitlements("map-overlays");
  }

  return {
    api: {
      cache: fakeStudioCache(),
      client: fakeStudioClient(),
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    capabilities: new Set<StudioCapability>(["authenticated"]),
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

test("studio.overlay.listAvailable returns the classified catalog", async () => {
  layersData.value = layersWith([
    category("weather", [vectorOverlay("temperature-actual", ["temp-cells"])]),
    category("surface", [rasterOverlay("steepness", "image/png")]),
    category("relief", [rasterOverlay("hillshade", "image/webp")]),
  ]);
  const ctx = makeCtx(null, createMapClientSpy(vi.fn));

  const result = await run(ctx, "studio.overlay.listAvailable", {});

  expect(result.ok).toBe(true);
  if (!result.ok) {
    return;
  }

  const overlays = (result.data as { overlays: { kind: string; slug: string }[] }).overlays;
  const kinds = new Map(overlays.map((entry) => [entry.slug, entry.kind]));
  expect(kinds.get("temperature-actual")).toBe("vector");
  expect(kinds.get("steepness")).toBe("dem-surface");
  expect(kinds.get("hillshade")).toBe("raster-visual");
});

test("studio.overlay.listAvailable lists the overlays of the scope the studio is in", async () => {
  layersData.value = layersWith([
    category("weather", [vectorOverlay("temperature-actual", ["temp-cells"])]),
  ]);
  const ctx: StudioToolContext = {
    ...makeCtx(null, createMapClientSpy(vi.fn)),
    url: fakeStudioUrlSeam({ organization_id: "org-1" }),
  };

  const result = await run(ctx, "studio.overlay.listAvailable", {});

  expect(result.ok).toBe(true);
  expect(fetchLayersSpy).toHaveBeenCalledWith(expect.anything(), expect.anything(), "org-1");
});

test("studio.overlay.listAvailable offers no overlay to a viewer who does not hold map-overlays", async () => {
  layersData.value = layersWith([
    category("weather", [vectorOverlay("temperature-actual", ["temp-cells"])]),
  ]);
  const ctx = makeCtx(null, createMapClientSpy(vi.fn), "withheld");

  const result = await run(ctx, "studio.overlay.listAvailable", {});

  // The summary says what is not drawn and names no cause: the organization's agreement or,
  // under a publishable key, its safety rules withhold the overlays, and the viewer's answer does
  // not say which.
  expect(result).toMatchObject({
    data: { overlays: [] },
    ok: true,
    summary:
      "0 overlay(s) available: the overlays are not drawn for this viewer in the scope in view.",
  });
  expect(fetchLayersSpy).not.toHaveBeenCalled();
});

test("studio.overlay.sampleAt enables the overlay, scopes the query, and samples the point", async () => {
  layersData.value = layersWith([
    category("weather", [vectorOverlay("temperature-actual", ["temp-cells"])]),
  ]);
  const queryOverlayFeaturesAt = vi.fn((): OverlayFeature[] => [{ temperature: 21 }]);
  const map = createMapClientSpy(vi.fn, { queryOverlayFeaturesAt });
  const ctx = makeCtx(null, map);

  const result = await run(ctx, "studio.overlay.sampleAt", {
    lngLat: [6.9, 45.9],
    overlay: "temperature-actual",
  });

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().activeOverlay).toBe("temperature-actual");
  expect(map.setOverlayQueryLayers).toHaveBeenCalledWith(["temp-cells"]);
  expect(map.waitForRender).toHaveBeenCalledTimes(1);
  expect(queryOverlayFeaturesAt).toHaveBeenCalledWith([6.9, 45.9]);
  expect(result).toMatchObject({
    data: { overlay: "temperature-actual", properties: [{ temperature: 21 }] },
  });
});

test("studio.overlay.sampleAt sets the overlay timestamp before sampling a forecast", async () => {
  layersData.value = layersWith([
    category("weather", [vectorOverlay("temperature-actual", ["temp-cells"])]),
  ]);
  const ctx = makeCtx(null, createMapClientSpy(vi.fn));

  await run(ctx, "studio.overlay.sampleAt", {
    lngLat: [6.9, 45.9],
    overlay: "temperature-actual",
    timestamp: "2026-06-01T09:00:00Z",
  });

  expect(ctx.ui.getState().overlayTimestamp).toBe("2026-06-01T09:00:00Z");
});

test("studio.overlay.sampleAt rejects a raster overlay with no vector layers", async () => {
  layersData.value = layersWith([category("surface", [rasterOverlay("steepness", "image/png")])]);
  const map = createMapClientSpy(vi.fn);
  const ctx = makeCtx(null, map);

  const result = await run(ctx, "studio.overlay.sampleAt", {
    lngLat: [6.9, 45.9],
    overlay: "steepness",
  });

  expect(result.ok).toBe(false);
  // The overlay was never enabled and nothing was sampled.
  expect(ctx.ui.getState().activeOverlay).toBeNull();
  expect(map.queryOverlayFeaturesAt).not.toHaveBeenCalled();
});

test("studio.terrain.sampleAt returns the surface triple when terrain is loaded", async () => {
  const map = createMapClientSpy(vi.fn, {
    sampleOverlayAt: (): OverlayFeature => ({ aspect: 180, elevation: 2143, slope: 31 }),
  });
  const ctx = makeCtx(null, map);

  const result = await run(ctx, "studio.terrain.sampleAt", { lngLat: [6.9, 45.9] });

  expect(result.ok).toBe(true);
  expect(result).toMatchObject({
    data: { loaded: true, sample: { aspect: 180, elevation: 2143, slope: 31 } },
  });
});

test("studio.terrain.sampleAt sets the steepness band for a slope at or above 25°", async () => {
  const map = createMapClientSpy(vi.fn, {
    sampleOverlayAt: (): OverlayFeature => ({ aspect: 180, elevation: 2143, slope: 38 }),
  });
  const ctx = makeCtx(null, map);

  const result = await run(ctx, "studio.terrain.sampleAt", { lngLat: [6.9, 45.9] });

  // The band is derived from the slope via classifySteepness, the same
  // derivation the right-click tooltip applies, so the agent's reads match it.
  expect(result).toMatchObject({ data: { sample: { steepness_class: "35-40" } } });
});

test("studio.terrain.sampleAt omits the steepness band for a slope below 25°", async () => {
  const map = createMapClientSpy(vi.fn, {
    sampleOverlayAt: (): OverlayFeature => ({ aspect: 90, elevation: 1500, slope: 12 }),
  });
  const ctx = makeCtx(null, map);

  const result = await run(ctx, "studio.terrain.sampleAt", { lngLat: [6.9, 45.9] });

  expect(result.ok).toBe(true);
  if (!result.ok) {
    return;
  }

  // Below the lowest steepness threshold the overlay paints transparent, so there
  // is no band to classify: the field is absent rather than null.
  const sample = (result.data as { sample: { steepness_class?: string } }).sample;
  expect(sample.steepness_class).toBeUndefined();
});

test("studio.terrain.sampleAlongSegment sets the steepness band on each loaded sample", async () => {
  const map = createMapClientSpy(vi.fn, {
    sampleOverlayAt: (): OverlayFeature => ({ aspect: 200, elevation: 2600, slope: 42 }),
  });
  const ctx = makeCtx(
    makeItinerary([
      lineSegment("seg-a", [
        [0, 0],
        [1, 0],
      ]),
    ]),
    map,
  );

  const result = await run(ctx, "studio.terrain.sampleAlongSegment", {
    samples: 3,
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(true);
  if (!result.ok) {
    return;
  }

  const samples = (result.data as { samples: { sample?: { steepness_class?: string } }[] }).samples;
  expect(samples.every((entry) => entry.sample?.steepness_class === "40-45")).toBe(true);
});

test("studio.terrain.sampleAt returns a structured loaded:false outcome when terrain is off", async () => {
  const map = createMapClientSpy(vi.fn, { sampleOverlayAt: (): OverlayFeature | null => null });
  const ctx = makeCtx(null, map);

  const result = await run(ctx, "studio.terrain.sampleAt", { lngLat: [6.9, 45.9] });

  // It is an ok result (not a failure), so the model can frame-and-retry or
  // enable terrain rather than reading the absence as flat ground.
  expect(result.ok).toBe(true);
  expect(result).toMatchObject({ data: { loaded: false } });
});

test("studio.terrain.sampleAlongSegment samples per-point coverage along the line", async () => {
  const map = createMapClientSpy(vi.fn, {
    sampleOverlayAt: (): OverlayFeature => ({ aspect: 90, elevation: 1500, slope: 12 }),
  });
  const ctx = makeCtx(
    makeItinerary([
      lineSegment("seg-a", [
        [0, 0],
        [1, 0],
      ]),
    ]),
    map,
  );

  const result = await run(ctx, "studio.terrain.sampleAlongSegment", {
    samples: 4,
    segmentId: "seg-a",
  });

  expect(result.ok).toBe(true);
  if (!result.ok) {
    return;
  }

  const samples = (result.data as { samples: { loaded: boolean }[] }).samples;
  expect(samples).toHaveLength(4);
  expect(samples.every((sample) => sample.loaded)).toBe(true);
});

test("studio.itinerary.getActive returns each segment's stored elevation profile", async () => {
  const segment: ItinerarySegment = {
    ...lineSegment("seg-a", [
      [0, 0],
      [1, 0],
    ]),
    altitude_max: 2410,
    altitude_min: 1850,
    ascent: 620,
    descent: 540,
    gradient_max: 18,
    gradient_min: -22,
  };
  const ctx = makeCtx(makeItinerary([segment]), createMapClientSpy(vi.fn));

  const result = await run(ctx, "studio.itinerary.getActive", {});

  expect(result.ok).toBe(true);
  if (!result.ok) {
    return;
  }

  // getActive reuses the snapshot's segment summarizer, so it carries the same
  // elevation metrics studio.state.get does: the model can re-read the profile
  // fresh without the full snapshot.
  const itinerary = (
    result.data as {
      itinerary: { segments: { elevation: Record<string, number | null> }[] } | null;
    }
  ).itinerary;
  expect(itinerary?.segments[0]?.elevation).toEqual({
    altitudeMax: 2410,
    altitudeMin: 1850,
    ascent: 620,
    descent: 540,
    gradientMax: 18,
    gradientMin: -22,
  });
});

test("the introspection + inspection tools are authenticated-capability (an embed sees them not)", () => {
  const bus = studioToolBus();

  const embed = new Set(
    bus.manifest(new Set<StudioCapability>(["embedding"])).map((entry) => entry.name),
  );
  const authed = new Set(
    bus.manifest(new Set<StudioCapability>(["authenticated"])).map((entry) => entry.name),
  );

  for (const name of [
    "studio.state.get",
    "studio.overlay.listAvailable",
    "studio.overlay.getActive",
    "studio.itinerary.getActive",
    "studio.selection.get",
    "studio.map.getView",
  ]) {
    expect(embed.has(name)).toBe(false);
    expect(authed.has(name)).toBe(true);
  }

  // The DEM samplers are authenticated too, but agent-hidden: a browser read sees
  // only tiles the map has already rendered, so the agent measures the surface
  // through the Data API instead and these stay for interactive UI.
  const registered = new Map(bus.registered().map((tool) => [tool.name, tool]));
  for (const name of ["studio.terrain.sampleAt", "studio.terrain.sampleAlongSegment"]) {
    expect(registered.get(name)?.capability).toBe("authenticated");
    expect(registered.get(name)?.agentHidden).toBe(true);
    expect(embed.has(name)).toBe(false);
    expect(authed.has(name)).toBe(false);
  }

  // The overlay samplers are NOT hidden. The argument that hides the DEM ones is
  // that the Data API answers the same question without the viewport limit, and
  // weather and snow have no such server twin: hiding these would leave the model
  // unable to read an overlay's numbers at all.
  for (const name of ["studio.overlay.sampleAt", "studio.overlay.sampleAlongSegment"]) {
    expect(registered.get(name)?.capability).toBe("authenticated");
    expect(registered.get(name)?.agentHidden).toBeUndefined();
    expect(embed.has(name)).toBe(false);
    expect(authed.has(name)).toBe(true);
  }
});
