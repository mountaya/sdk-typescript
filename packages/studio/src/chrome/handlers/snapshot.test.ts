import { beforeEach, expect, test, vi } from "vite-plus/test";
import { ZodError } from "zod";

import type {
  CategoryOverlays,
  ItinerarySegment,
  ItineraryWithDetails,
  Layers,
  Overlay,
  TileSchema,
  Zone,
} from "@mountaya/client";
import type { MapClient } from "@mountaya/elements/editor";
import { MountayaElementsError } from "@mountaya/elements/errors";
import { activityCatalog, createMapClientStub } from "@mountaya/elements/testing";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { restStudioPersistence } from "../../data/rules/persistence.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeStudioCache, fakeViewer } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { studioSnapshotSchema } from "../contracts/snapshot.js";
import { stateToolContracts } from "../contracts/state.js";
import { createUiStore } from "../stores/uiStore.js";
import { buildOverlayCatalog, buildStudioSnapshot } from "./snapshot.js";

// buildStudioSnapshot resolves the overlay catalog from the manifest via the
// hookless fetchLayers, so a hoisted holder backs that one module while every
// other REST call stays real.
const layersData = vi.hoisted(() => ({ value: undefined as Layers | undefined }));
const fetchLayersSpy = vi.hoisted(() => vi.fn(async () => layersData.value as Layers));

vi.mock("../../layers/handlers/restLayers.js", async () => {
  const actual = await vi.importActual<typeof import("../../layers/handlers/restLayers.js")>(
    "../../layers/handlers/restLayers.js",
  );

  return { ...actual, fetchLayers: fetchLayersSpy };
});

/**
 * overlay builds a manifest overlay with the given slug, content type, and a
 * single source spanning [zoomMin, zoomMax], with the client timestamp
 * capability flag. The kind is derived by classifyOverlay from the content type
 * and the owning category slug.
 */
const overlay = (
  slug: string,
  contentType: Overlay["content_type"],
  options: { timestamp?: boolean; zoomMax?: number; zoomMin?: number } = {},
): Overlay =>
  ({
    capabilities: {
      client: { timestamp: options.timestamp ?? false },
      server: { timestamp: false },
    },
    content_type: contentType,
    slug,
    sources: [
      {
        id: `${slug}-src`,
        // One layer drawn over the source's own window, the common shape.
        layers: [{ zoom_max: options.zoomMax ?? 14, zoom_min: options.zoomMin ?? 0 }],
        tiles: [],
        type: contentType === "application/x-protobuf" ? "vector" : "raster",
        zoom_max: options.zoomMax ?? 14,
        zoom_min: options.zoomMin ?? 0,
      },
    ],
  }) as unknown as Overlay;

/** category packs overlays under a category slug into one manifest category. */
const category = (slug: string, children: Overlay[]): CategoryOverlays =>
  ({ children, slug }) as unknown as CategoryOverlays;

/** layersWith assembles a manifest carrying the given overlay categories. */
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
  name: `Segment ${id}`,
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
  count: { groups: 0, segments: segments.length, waypoints: 1 },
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
  waypoints: [
    {
      // The enrichment fields in their absent states: a snapshot test is about
      // what the store keeps, not about what a waypoint says about its place.
      amenities: [],
      color: null,
      contact: null,
      created_at: new Date("2024-01-01T00:00:00Z"),
      created_by: { id: "user-1" },
      description: null,
      geojson: { coordinates: [1, 1], type: "Point" },
      icon: null,
      id: "wp-1",
      itinerary_id: "itin-1",
      media: null,
      mode: "point",
      name: "Trailhead",
      position: 0,
      properties: null,
      revision: 1,
      timing: null,
    },
  ],
});

/**
 * servedActivities is the activity catalog a suite's api seam holds: what the platform serves,
 * which is not every member of the contract's `ActivitySlug`. Gravel and mountain biking are
 * members the platform has switched off, so a catalog of hiking and road cycling is the shape a
 * snapshot must read its activities from.
 */
const servedActivities = () =>
  activityCatalog([
    { id: "act-hike", slug: "hiking-and-trail" },
    { id: "act-road", slug: "road-cycling" },
  ]);

/**
 * makeCtx wires a ctx with the api seam (for the manifest fetch and the activity catalog), a
 * given map, and an active itinerary. options.noApi drops the api seam (the embed / no-data
 * path).
 */
const makeCtx = (
  itinerary: ItineraryWithDetails | null,
  map: MapClient | null,
  options: { noApi?: boolean; overlays?: "held" | "withheld" } = {},
): StudioToolContext => {
  const ui = createUiStore();
  ui.getState().setActiveItinerary(itinerary);
  // An organization member by default, so the catalog's classification is what a suite reads;
  // "withheld" is the viewer outside an organization.
  const viewer = fakeViewer();
  if (options.overlays !== "withheld") {
    viewer.setEntitlements("map-overlays");
  }

  return {
    api: options.noApi
      ? undefined
      : {
          cache: (() => {
            const cache = fakeStudioCache();
            cache.seed({ kind: "activities" }, servedActivities());

            return cache;
          })(),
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

beforeEach(() => {
  layersData.value = undefined;
  fetchLayersSpy.mockClear();
});

test("buildStudioSnapshot reports no edit session when nothing is armed", async () => {
  const ctx = makeCtx(makeItinerary([]), createMapClientStub());

  const snapshot = await buildStudioSnapshot(ctx);

  expect(snapshot.editSession).toBeNull();
});

test("buildStudioSnapshot reports an open segment edit session with its editable handles", async () => {
  const ctx = makeCtx(makeItinerary([]), createMapClientStub());
  ctx.ui.getState().beginSegmentEdit({
    mode: "directions",
    seedVias: [
      [6, 45],
      [6.1, 45.1],
    ],
    segmentId: "seg-x",
  });

  const snapshot = await buildStudioSnapshot(ctx);

  // The co-pilot reads the current editable handles so it can iterate on the
  // proposal it handed off; with no in-flight draft yet, they fall back to the seed.
  expect(snapshot.editSession).toEqual({
    id: "seg-x",
    kind: "segment",
    mode: "directions",
    vias: [
      [6, 45],
      [6.1, 45.1],
    ],
  });
});

test("buildStudioSnapshot reports an open waypoint edit session with its current position", async () => {
  const ctx = makeCtx(makeItinerary([]), createMapClientStub());
  ctx.ui.getState().beginWaypointEdit({
    initialColor: "#1c7ed6",
    initialIcon: "map-pin",
    initialLngLat: [7, 46],
    initialName: "",
    intent: "update",
    mode: "point",
    waypointId: "wp-x",
  });

  const snapshot = await buildStudioSnapshot(ctx);

  expect(snapshot.editSession).toEqual({
    id: "wp-x",
    kind: "waypoint",
    lngLat: [7, 46],
    mode: "point",
  });
});

test("buildStudioSnapshot reports an open zone edit session with its drawn geometry and level", async () => {
  const geometry = {
    coordinates: [
      [
        [6, 45],
        [6.1, 45],
        [6.1, 45.1],
        [6, 45],
      ],
    ],
    type: "Polygon" as const,
  };
  const ctx = makeCtx(makeItinerary([]), createMapClientStub());
  ctx.ui.getState().beginZoneEdit({
    intent: "create",
    level: "danger",
    mode: "circle",
    seedGeometry: geometry,
    zoneId: "zone-x",
  });

  const snapshot = await buildStudioSnapshot(ctx);

  expect(snapshot.editSession).toEqual({
    geometry,
    id: "zone-x",
    kind: "zone",
    level: "danger",
    mode: "circle",
  });
});

test("buildStudioSnapshot reports the open zone and the query a computed one is generated from", async () => {
  const ctx = makeCtx(makeItinerary([]), createMapClientStub());
  ctx.ui.getState().setActiveZone({
    created_at: new Date("2026-01-01T00:00:00Z"),
    created_by: { id: "user-1" },
    description: "45 min by hiking",
    end_at: null,
    etag: '"d1"',
    geojson: {
      geometry: { coordinates: [[]], type: "Polygon" },
      properties: {},
      type: "Feature",
    },
    has_unpublished_changes: false,
    id: "zone-1",
    is_private: true,
    level: "warning",
    mode: "polygon",
    name: "Refuge reach",
    organization_id: "org-1",
    published_at: null,
    revision: 3,
    source: {
      activity: "hiking-and-trail",
      kind: "isochrones",
      location: [6, 45],
      range: 2700,
      range_type: "time",
      speed: 3.2,
    },
    start_at: null,
    status: "draft",
    updated_at: new Date("2026-01-01T00:00:00Z"),
  } as Zone);

  const snapshot = await buildStudioSnapshot(ctx);

  expect(snapshot.zone?.id).toBe("zone-1");
  expect(snapshot.zone?.name).toBe("Refuge reach");
  expect(snapshot.zone?.description).toBe("45 min by hiking");
  expect(snapshot.zone?.level).toBe("warning");
  // The stored query is what makes "make this thirty minutes instead" and "is this
  // still current" answerable: a computed zone arms no session, so nothing else
  // in the snapshot would mention it.
  expect(snapshot.zone?.source).toEqual({
    activity: "hiking-and-trail",
    kind: "isochrones",
    range: 2700,
    range_type: "time",
    speed: 3.2,
  });
  // Geometry never rides the snapshot; it is read through the geometry tools.
  expect(snapshot.zone).not.toHaveProperty("geojson");
});

test("buildStudioSnapshot reports a null source for a hand-drawn zone", async () => {
  const ctx = makeCtx(makeItinerary([]), createMapClientStub());
  ctx.ui.getState().setActiveZone({
    created_at: new Date("2026-01-01T00:00:00Z"),
    created_by: { id: "user-1" },
    description: null,
    end_at: null,
    etag: '"d1"',
    geojson: {
      geometry: { coordinates: [[]], type: "Polygon" },
      properties: {},
      type: "Feature",
    },
    has_unpublished_changes: false,
    id: "zone-2",
    is_private: true,
    level: "danger",
    mode: "circle",
    name: "Rockfall closure",
    organization_id: "org-1",
    published_at: null,
    revision: 1,
    source: null,
    start_at: null,
    status: "draft",
    updated_at: new Date("2026-01-01T00:00:00Z"),
  } as Zone);

  const snapshot = await buildStudioSnapshot(ctx);

  expect(snapshot.zone?.id).toBe("zone-2");
  expect(snapshot.zone?.source).toBeNull();
  // A zone with no description reports null beside its name, as the API does.
  expect(snapshot.zone?.name).toBe("Rockfall closure");
  expect(snapshot.zone?.description).toBeNull();
});

test("buildOverlayCatalog classifies vector, dem-surface, and raster-visual overlays", () => {
  const catalog = buildOverlayCatalog([
    category("weather", [
      overlay("temperature-actual", "application/x-protobuf", { timestamp: true }),
    ]),
    category("snow", [overlay("snowdepth", "application/x-protobuf", { timestamp: true })]),
    category("surface", [overlay("steepness", "image/png")]),
    category("relief", [overlay("hillshade", "image/webp")]),
  ]);

  const bySlug = new Map(catalog.map((entry) => [entry.slug, entry]));
  // A protobuf overlay is vector regardless of its category.
  expect(bySlug.get("temperature-actual")?.kind).toBe("vector");
  expect(bySlug.get("snowdepth")?.kind).toBe("vector");
  // The surface category is dem-surface (sampled via the DEM, not the tiles).
  expect(bySlug.get("steepness")?.kind).toBe("dem-surface");
  // Everything else raster is display-only.
  expect(bySlug.get("hillshade")?.kind).toBe("raster-visual");
  // Timestamp-awareness rides the client capability flag.
  expect(bySlug.get("temperature-actual")?.timestampAware).toBe(true);
  expect(bySlug.get("hillshade")?.timestampAware).toBe(false);
});

test("buildOverlayCatalog reports the zoom span across an overlay's layers", () => {
  const wide = {
    ...overlay("wide", "application/x-protobuf", { zoomMax: 10, zoomMin: 4 }),
  };
  wide.sources = [
    { ...wide.sources[0], zoom_max: 10, zoom_min: 4 },
    {
      ...wide.sources[0],
      id: "wide-src-2",
      layers: [{ zoom_max: 16, zoom_min: 8 }],
      zoom_max: 16,
      zoom_min: 8,
    },
  ] as TileSchema.TileSource[];

  const [entry] = buildOverlayCatalog([category("weather", [wide])]);

  expect(entry?.minzoom).toBe(4);
  expect(entry?.maxzoom).toBe(16);
});

test("buildOverlayCatalog reports where the layers paint, past the zoom the source is served to", () => {
  // The points-of-interest shape: tiles served from 7 to 15 and overzoomed from there, layers
  // drawn from 7 to 22. The model reads this pair to decide whether the overlay can be seen at
  // the current zoom, and 15 would have it zooming a reader out of features on screen.
  const pois = overlay("pois", "application/x-protobuf", { zoomMax: 15, zoomMin: 7 });
  pois.sources = [
    { ...pois.sources[0], layers: [{ zoom_max: 22, zoom_min: 7 }] },
  ] as TileSchema.TileSource[];

  const [entry] = buildOverlayCatalog([category("pois", [pois])]);

  expect(entry?.minzoom).toBe(7);
  expect(entry?.maxzoom).toBe(22);
});

test("buildStudioSnapshot captures itinerary, overlays, view, and catalog, and round-trips the schema", async () => {
  layersData.value = layersWith([
    category("weather", [
      overlay("temperature-actual", "application/x-protobuf", { timestamp: true }),
    ]),
    category("surface", [overlay("steepness", "image/png")]),
  ]);

  const map = createMapClientStub({
    getBearing: () => 45,
    getViewport: () => ({ center: [6.9, 45.9], zoom: 12 }),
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
  ctx.ui.getState().setActiveOverlay("temperature-actual");
  ctx.ui.getState().setEnrichment("hillshade", true);
  ctx.ui.getState().setOverlayTimestamp("2026-06-01T10:00:00Z");
  ctx.ui.getState().select({ id: "seg-a", kind: "segment" });

  const snapshot = await buildStudioSnapshot(ctx);

  // The schema round-trips (buildStudioSnapshot already parsed it, so a second
  // parse must succeed identically).
  expect(() => studioSnapshotSchema.parse(snapshot)).not.toThrow();

  expect(snapshot.itinerary?.id).toBe("itin-1");
  expect(snapshot.itinerary?.segments).toHaveLength(1);
  expect(snapshot.itinerary?.segments[0]?.mode).toBe("linestring");
  expect(snapshot.itinerary?.segments[0]?.lengthKm).toBeGreaterThan(0);
  expect(snapshot.itinerary?.waypoints[0]?.position).toBe(0);

  expect(snapshot.selection).toEqual({ id: "seg-a", kind: "segment" });

  expect(snapshot.overlays.active).toBe("temperature-actual");
  expect(snapshot.overlays.enrichments).toContain("hillshade");
  expect(snapshot.overlays.timestamp).toBe("2026-06-01T10:00:00Z");

  expect(snapshot.view?.center).toEqual([6.9, 45.9]);
  expect(snapshot.view?.zoom).toBe(12);
  expect(snapshot.view?.bearing).toBe(45);

  // The catalog carries the classified overlays + the activities the catalog serves.
  const kinds = new Map(snapshot.catalog.overlays.map((entry) => [entry.slug, entry.kind]));
  expect(kinds.get("temperature-actual")).toBe("vector");
  expect(kinds.get("steepness")).toBe("dem-surface");
  expect(snapshot.catalog.activities).toContain("HIKING_AND_TRAIL");
});

test("buildStudioSnapshot offers the model the activities the catalog serves, not every contract member", async () => {
  layersData.value = layersWith([]);
  const ctx = makeCtx(makeItinerary([]), createMapClientStub());

  const snapshot = await buildStudioSnapshot(ctx);

  // Gravel and mountain biking stay in the contract's ActivitySlug while the platform has them
  // switched off: the catalog leaves them out, and so must the vocabulary the model plans with.
  expect(snapshot.catalog.activities).toEqual(["HIKING_AND_TRAIL", "ROAD_CYCLING"]);
  expect(snapshot.catalog.activities).not.toContain("GRAVEL_BIKE");
  expect(snapshot.catalog.activities).not.toContain("MOUNTAIN_BIKE");
});

test("buildStudioSnapshot offers no activity when the context holds no api", async () => {
  const ctx = makeCtx(makeItinerary([]), createMapClientStub(), { noApi: true });

  const snapshot = await buildStudioSnapshot(ctx);

  expect(snapshot.catalog.activities).toEqual([]);
});

test("buildStudioSnapshot surfaces each segment's stored elevation profile", async () => {
  layersData.value = layersWith([]);
  const segment: ItinerarySegment = {
    ...lineSegment("seg-elev", [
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
  const ctx = makeCtx(makeItinerary([segment]), createMapClientStub());

  const snapshot = await buildStudioSnapshot(ctx);

  // The summary carries the same DEM-derived metrics the elevation-profile panel
  // folds, read straight off the stored segment fields.
  expect(snapshot.itinerary?.segments[0]?.elevation).toEqual({
    altitudeMax: 2410,
    altitudeMin: 1850,
    ascent: 620,
    descent: 540,
    gradientMax: 18,
    gradientMin: -22,
  });
});

test("buildStudioSnapshot reports null elevation metrics for a 2D segment", async () => {
  layersData.value = layersWith([]);
  const ctx = makeCtx(
    makeItinerary([
      lineSegment("seg-2d", [
        [0, 0],
        [1, 0],
      ]),
    ]),
    createMapClientStub(),
  );

  const snapshot = await buildStudioSnapshot(ctx);

  // A segment with no computed elevation carries an all-null profile (absent, not
  // a misleading zero).
  expect(snapshot.itinerary?.segments[0]?.elevation).toEqual({
    altitudeMax: null,
    altitudeMin: null,
    ascent: null,
    descent: null,
    gradientMax: null,
    gradientMin: null,
  });
});

test("buildStudioSnapshot tolerates no map (view null) and no itinerary", async () => {
  layersData.value = layersWith([]);
  const ctx = makeCtx(null, null);

  const snapshot = await buildStudioSnapshot(ctx);

  expect(snapshot.view).toBeNull();
  expect(snapshot.itinerary).toBeNull();
  expect(snapshot.catalog.overlays).toEqual([]);
});

test("buildStudioSnapshot catalogs no overlay for a viewer outside an organization", async () => {
  layersData.value = layersWith([
    category("weather", [overlay("temperature-actual", "application/x-protobuf")]),
  ]);
  const ctx = makeCtx(null, null, { overlays: "withheld" });

  const snapshot = await buildStudioSnapshot(ctx);

  expect(snapshot.catalog.overlays).toEqual([]);
  expect(fetchLayersSpy).not.toHaveBeenCalled();
});

test("buildStudioSnapshot tolerates no api seam (empty catalog, no fetch)", async () => {
  const ctx = makeCtx(null, createMapClientStub(), { noApi: true });

  const snapshot = await buildStudioSnapshot(ctx);

  expect(snapshot.catalog.overlays).toEqual([]);
  expect(fetchLayersSpy).not.toHaveBeenCalled();
});

test("buildStudioSnapshot reports the vertices of a draft drawn as tracks, a MultiLineString", async () => {
  const ctx = makeCtx(makeItinerary([]), createMapClientStub());
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-tracks" });
  ctx.ui.getState().pushSegmentDraft({
    coordinates: [
      [
        [6, 45],
        [6.1, 45.1],
      ],
      [
        [6.2, 45.2],
        [6.3, 45.3],
      ],
    ],
    type: "MultiLineString",
  });

  const snapshot = await buildStudioSnapshot(ctx);

  // Every line the draft holds, end to end: the path the segment is walked along, as the
  // summary of a saved segment reads it.
  expect(snapshot.editSession).toEqual({
    id: "seg-tracks",
    kind: "segment",
    mode: "linestring",
    vias: [
      [6, 45],
      [6.1, 45.1],
      [6.2, 45.2],
      [6.3, 45.3],
    ],
  });
});

test("buildStudioSnapshot describes the store as it stands once the manifest has arrived", async () => {
  // The manifest is a request. A write that lands while it is pending is part of the instant
  // the snapshot describes, for every member it reads off the store, not for some of them.
  let arrive: (layers: Layers) => void = () => undefined;
  const manifest = new Promise<Layers>((resolve) => {
    arrive = resolve;
  });
  fetchLayersSpy.mockImplementationOnce(() => manifest);
  const first = makeItinerary([
    lineSegment("seg-a", [
      [0, 0],
      [1, 0],
    ]),
  ]);
  const ctx = makeCtx(first, createMapClientStub());
  ctx.ui.getState().select({ id: "seg-a", kind: "segment" });

  const pending = buildStudioSnapshot(ctx);
  ctx.ui.getState().setActiveItinerary({ ...first, id: "itin-2", name: "Opened meanwhile" });
  // Arming an edit clears the selection, so the selection is made after it.
  ctx.ui.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });
  ctx.ui.getState().select({ id: "wp-1", kind: "waypoint" });
  ctx.ui.getState().setActiveOverlay("snow-depth");
  arrive(layersWith([]));
  const snapshot = await pending;

  expect(snapshot.itinerary?.id).toBe("itin-2");
  expect(snapshot.selection).toEqual({ id: "wp-1", kind: "waypoint" });
  expect(snapshot.overlays.active).toBe("snow-depth");
  expect(snapshot.editSession).toMatchObject({ id: "seg-a", kind: "segment" });
});

test("buildStudioSnapshot answers an empty catalog, and the rest of the state, when the manifest request fails", async () => {
  fetchLayersSpy.mockImplementationOnce(() => Promise.reject(new Error("the manifest is down")));
  const ctx = makeCtx(
    makeItinerary([
      lineSegment("seg-a", [
        [0, 0],
        [1, 0],
      ]),
    ]),
    createMapClientStub({ getViewport: () => ({ center: [6.9, 45.9], zoom: 12 }) }),
  );

  const snapshot = await buildStudioSnapshot(ctx);

  expect(snapshot.catalog.overlays).toEqual([]);
  expect(snapshot.catalog.activities).toContain("HIKING_AND_TRAIL");
  expect(snapshot.itinerary?.id).toBe("itin-1");
  expect(snapshot.view?.center).toEqual([6.9, 45.9]);
});

test("buildStudioSnapshot refuses a state it cannot validate with the package's own error, the schema's as its cause", async () => {
  layersData.value = layersWith([]);
  const ctx = makeCtx(
    null,
    createMapClientStub({ getViewport: () => ({ center: [Number.NaN, 45.9], zoom: 12 }) }),
  );

  const failure = await buildStudioSnapshot(ctx).then(
    () => null,
    (error: unknown) => error,
  );

  expect(failure).toBeInstanceOf(MountayaElementsError);
  expect(failure).toMatchObject({
    message: expect.stringContaining("the studio state does not validate"),
  });
  expect(failure instanceof Error ? failure.cause : undefined).toBeInstanceOf(ZodError);
});

test("the view's bounds are the open itinerary's extent, and the center point when none is open", async () => {
  layersData.value = layersWith([]);
  const map = createMapClientStub({ getViewport: () => ({ center: [6.9, 45.9], zoom: 12 }) });
  const open = makeCtx(
    makeItinerary([
      lineSegment("seg-a", [
        [0, 0],
        [2, 1],
      ]),
    ]),
    map,
  );

  expect((await buildStudioSnapshot(open)).view?.bounds).toEqual([0, 0, 2, 1]);
  expect((await buildStudioSnapshot(makeCtx(null, map))).view?.bounds).toEqual([
    6.9, 45.9, 6.9, 45.9,
  ]);
});

test("studio.state.get tells the model what the view's bounds are", () => {
  // The bounds are the itinerary's extent, never the box the map shows. The description is the
  // one sentence the model reads before it reasons over them.
  expect(stateToolContracts["studio.state.get"].description).toContain(
    "`view.bounds` is the open itinerary's extent, or the center point when none is open",
  );
});
