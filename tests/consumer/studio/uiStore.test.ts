/**
 * The studio store's contract, read from outside the package that ships it.
 *
 * `createUiStore` and its slices are `@mountaya/studio`'s, and that package tests them against
 * fixtures its own author wrote. This suite is the other reader: it reaches the store the way a
 * consumer does (by specifier, through `exports`, with no relative path into a source tree)
 * and seeds every draft, selection and edit session from `ItineraryWithDetails` and `Zone` as
 * `@mountaya/client` publishes them rather than from shapes the store itself declares. A field
 * that means one thing in the contract and another in the shape the store actually holds is
 * visible here and in no suite that builds its fixtures from the types it declares itself.
 *
 * It sits outside `packages/` rather than beside its subject, and that is the point rather than
 * a filing decision: a suite inside `packages/studio` that imports `@mountaya/studio` resolves
 * that package's own `dist/`, and would then prove whatever the last build happened to hold.
 * The `@mountaya/source` condition in this directory's vitest config is what makes the
 * specifier mean `src/`.
 */

import type { Geometry, Polygon } from "geojson";
import { expect, test } from "vite-plus/test";

import type {
  ItinerarySegment,
  ItineraryWaypoint,
  ItineraryWithDetails,
  Zone,
  ZoneSource,
} from "@mountaya/client";
import {
  type ContextMenu,
  contextMenuSchema,
  createUiStore,
  DEFAULT_ENABLED_POI_GROUP_IDS,
  embedUiBaseline,
  type ItineraryDraft,
  overlayFeatureSchema,
  POI_GROUP_IDS,
  poiInfoSchema,
  type SuggestionCandidate,
  selectActiveDraft,
  selectActiveDraftSession,
  selectActiveEditEngine,
  selectAgentEntityLocked,
  selectBaseMapLocked,
  selectEditDirtyTick,
  selectEmbed,
  selectProfileSheetSnap,
  selectSelectedSuggestionCandidate,
  selectVideoExport,
  selectVideoExportPlan,
  selectVideoExportRoute,
  selectVideoExportStatus,
  selectZoneCreateSetup,
  selectZoneEditDirty,
  type VideoExport,
  videoExportSchema,
  videoExportStatusSchema,
  type WaypointDraft,
  type WaypointEditBegin,
  waypointDraftSchema,
  waypointEditIntentSchema,
  waypointEditModeSchema,
  waypointPoiSeedSchema,
  type ZoneEditBegin,
  zoneEditLevelSchema,
  zoneEditModeSchema,
  zonePreviewQueryKey,
} from "@mountaya/studio";

/** poisEnabled reports whether the POIs source is in the active enrichment set. */
const poisEnabled = (enrichments: readonly string[]): boolean => enrichments.includes("pois");

const lineGeometry = (lng: number): Geometry => ({
  coordinates: [
    [lng, 45],
    [lng + 1, 46],
  ],
  type: "LineString",
});

/** polygonGeometry builds a small square Polygon anchored at the given longitude. */
const polygonGeometry = (lng: number): Polygon => ({
  coordinates: [
    [
      [lng, 45],
      [lng + 1, 45],
      [lng + 1, 46],
      [lng, 46],
      [lng, 45],
    ],
  ],
  type: "Polygon",
});

/** zoneBegin builds a ZoneEditBegin with sensible defaults a test can override. */
const zoneBegin = (overrides: Partial<ZoneEditBegin> = {}): ZoneEditBegin => ({
  intent: "create",
  level: "warning",
  mode: "polygon",
  zoneId: "zone-new",
  ...overrides,
});

/** makeZone builds a canonical Zone the activeZone-slot tests bind to. */
const makeZone = (id: string): Zone => ({
  created_at: new Date("2026-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: "Saved zone",
  end_at: null,
  etag: '"d1"',
  geojson: { geometry: polygonGeometry(6), properties: {}, type: "Feature" } as Zone["geojson"],
  has_unpublished_changes: false,
  id,
  is_private: true,
  level: "warning",
  mode: "polygon",
  name: "Saved zone",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  source: null,
  start_at: null,
  status: "draft",
  updated_at: new Date("2026-01-01T00:00:00Z"),
});

const baseSegment = (id: string): ItinerarySegment => ({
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
  geojson: { coordinates: [], type: "LineString" },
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
  speed_info: [],
  start_at: null,
  steps: [],
  surface_info: [],
  trail_difficulty_info: [],
  way_type_info: [],
});

const baseWaypoint = (id: string, position: number): ItineraryWaypoint => ({
  amenities: [],
  color: null,
  contact: null,
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  geojson: { coordinates: [6, 45], type: "Point" },
  icon: null,
  id,
  itinerary_id: "itin-1",
  media: null,
  mode: "point",
  name: id,
  position,
  properties: null,
  revision: 1,
  timing: null,
});

const makeItinerary = (): ItineraryWithDetails => ({
  activity_id: "activity-1",
  ascent: 420,
  count: { groups: 0, segments: 2, waypoints: 2 },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  distance: 12500,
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
  segments: [baseSegment("seg-a"), baseSegment("seg-b")],
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [baseWaypoint("wp-a", 0), baseWaypoint("wp-b", 1)],
});

const waypointBegin = (overrides: Partial<WaypointEditBegin> = {}): WaypointEditBegin => ({
  initialColor: "#1c7ed6",
  initialIcon: "map-pin",
  initialLngLat: null,
  initialName: "",
  intent: "create",
  mode: "point",
  waypointId: "wp-new",
  ...overrides,
});

test("createUiStore starts on the default terrain slug, light variant, and no active itinerary", () => {
  const store = createUiStore();

  expect(store.getState().terrain).toBe("topo");
  expect(store.getState().terrainVariant).toBe("light");
  expect(store.getState().activeItinerary).toBeNull();
  expect(store.getState().selection).toBeNull();
  // The default-on critical POI groups render on first load, so the POIs source
  // is seeded into the enrichment set (kept in lockstep with activePoiGroups).
  expect(store.getState().activeEnrichments).toEqual(["pois"]);
  expect(store.getState().overlayTimestamp).toBeNull();
  expect(store.getState().segmentEditSession).toBeNull();
  expect(store.getState().waypointEditSession).toBeNull();
  expect(store.getState().agentDriving).toBe(false);
  expect(store.getState().agentEditLocks).toEqual({});
});

test("setAgentDriving mirrors the agent run-state lock and clears back to false", () => {
  const store = createUiStore();

  store.getState().setAgentDriving(true);
  expect(store.getState().agentDriving).toBe(true);

  store.getState().setAgentDriving(false);
  expect(store.getState().agentDriving).toBe(false);
});

test("agentLockEntity marks a segment and a waypoint the run touched, keyed by kind/id", () => {
  const store = createUiStore();

  store.getState().agentLockEntity("segment", "seg-a");
  store.getState().agentLockEntity("waypoint", "wp-a");

  // The locks accumulate under the shared "{kind}/{id}" key vocabulary, so a
  // segment and a waypoint of the same run coexist in one map.
  expect(store.getState().agentEditLocks).toEqual({ "segment/seg-a": true, "waypoint/wp-a": true });
  expect(selectAgentEntityLocked("segment", "seg-a")(store.getState())).toBe(true);
  expect(selectAgentEntityLocked("waypoint", "wp-a")(store.getState())).toBe(true);
  // An unlocked entity, and an entity of the wrong kind under the same id, reads false.
  expect(selectAgentEntityLocked("segment", "seg-b")(store.getState())).toBe(false);
  expect(selectAgentEntityLocked("waypoint", "seg-a")(store.getState())).toBe(false);
});

test("agentLockEntity is idempotent: re-locking the same entity keeps the same map reference", () => {
  const store = createUiStore();
  store.getState().agentLockEntity("segment", "seg-a");
  const first = store.getState().agentEditLocks;

  // A repeated tool call on the same entity must not hand a fresh object to row
  // subscribers: the equality guard preserves the reference so no row re-renders.
  store.getState().agentLockEntity("segment", "seg-a");

  expect(store.getState().agentEditLocks).toBe(first);
});

test("agentClearEditLocks drops every lock and no-ops (same reference) when already empty", () => {
  const store = createUiStore();
  const empty = store.getState().agentEditLocks;

  // Clearing an already-empty set preserves the reference so an idle clear (a run
  // yielding with nothing touched) does not churn subscribers.
  store.getState().agentClearEditLocks();
  expect(store.getState().agentEditLocks).toBe(empty);

  store.getState().agentLockEntity("segment", "seg-a");
  store.getState().agentLockEntity("waypoint", "wp-a");
  expect(store.getState().agentEditLocks).toEqual({ "segment/seg-a": true, "waypoint/wp-a": true });

  store.getState().agentClearEditLocks();
  expect(store.getState().agentEditLocks).toEqual({});
});

test("agentClearEditLocks spares the entity the run left in an open edit session", () => {
  const store = createUiStore();
  store.getState().agentLockEntity("segment", "seg-a");
  store.getState().agentLockEntity("segment", "seg-b");
  store.getState().agentLockEntity("waypoint", "wp-a");

  // The run touched three entities but handed ONE back as an open draft. That draft
  // outlives the run, so its badge has to as well: sweeping it would erase the
  // co-pilot marker from the only row where it is still true.
  store.getState().agentClearEditLocks({ id: "seg-b", kind: "segment" });

  expect(store.getState().agentEditLocks).toEqual({ "segment/seg-b": true });
  expect(selectAgentEntityLocked("segment", "seg-b")(store.getState())).toBe(true);
  expect(selectAgentEntityLocked("segment", "seg-a")(store.getState())).toBe(false);
  expect(selectAgentEntityLocked("waypoint", "wp-a")(store.getState())).toBe(false);
});

test("agentClearEditLocks sweeps everything when the spared entity was never locked", () => {
  const store = createUiStore();
  store.getState().agentLockEntity("segment", "seg-a");

  // A session the run did not open (the user armed it themselves before the run)
  // is not the co-pilot's to badge, so it spares nothing and the sweep is total.
  store.getState().agentClearEditLocks({ id: "seg-z", kind: "segment" });

  expect(store.getState().agentEditLocks).toEqual({});
});

test("agentClearEditLocks keeps the same map reference when the spared entity is the only lock", () => {
  const store = createUiStore();
  store.getState().agentLockEntity("segment", "seg-a");
  const only = store.getState().agentEditLocks;

  // Nothing to drop, so a subscriber's equality check must not churn: the common
  // case (a run that touched exactly the entity it handed over) is a true no-op.
  store.getState().agentClearEditLocks({ id: "seg-a", kind: "segment" });

  expect(store.getState().agentEditLocks).toBe(only);
});

test("setAgentHandoff names the entity the run handed back and clears with null", () => {
  const store = createUiStore();

  store.getState().setAgentHandoff({ id: "seg-a", kind: "segment" });
  expect(store.getState().agentHandoff).toEqual({ id: "seg-a", kind: "segment" });

  store.getState().setAgentHandoff(null);
  expect(store.getState().agentHandoff).toBeNull();
});

test("setAgentHandoff is idempotent: re-proposing the same entity keeps the same reference", () => {
  const store = createUiStore();
  store.getState().setAgentHandoff({ id: "seg-a", kind: "segment" });
  const first = store.getState().agentHandoff;

  // The agent iterates on its own open proposal by re-calling editPropose on the same
  // segment, so an equal-value write must not churn the controls reading the carve-out.
  store.getState().setAgentHandoff({ id: "seg-a", kind: "segment" });

  expect(store.getState().agentHandoff).toBe(first);
});

test("setAgentHandoff replaces the slot when the run hands back a different entity", () => {
  const store = createUiStore();
  store.getState().setAgentHandoff({ id: "seg-a", kind: "segment" });

  // At most one engine is armed, so a second hand-off supersedes the first rather than
  // accumulating: the opposite of agentEditLocks, which accumulates on purpose.
  store.getState().setAgentHandoff({ id: "wp-a", kind: "waypoint" });

  expect(store.getState().agentHandoff).toEqual({ id: "wp-a", kind: "waypoint" });
});

test("setEnrichment adds a slug when enabled and removes it when disabled", () => {
  const store = createUiStore();
  // Start from a clean enrichment set so this exercises the toggle primitive in
  // isolation; the seeded POIs source is dropped by clearing every POI group.
  store.getState().setAllPoiGroups(false);
  expect(store.getState().activeEnrichments).toEqual([]);

  store.getState().setEnrichment("hillshade", true);
  expect(store.getState().activeEnrichments).toEqual(["hillshade"]);

  store.getState().setEnrichment("hillshade", false);
  expect(store.getState().activeEnrichments).toEqual([]);
});

test("setEnrichment is dedup-safe: enabling an already-active slug keeps the same array", () => {
  const store = createUiStore();
  store.getState().setAllPoiGroups(false);

  store.getState().setEnrichment("hillshade", true);
  const first = store.getState().activeEnrichments;

  store.getState().setEnrichment("hillshade", true);
  const second = store.getState().activeEnrichments;

  expect(second).toBe(first);
  expect(second).toEqual(["hillshade"]);
});

test("setEnrichment disabling an inactive slug leaves the active set untouched", () => {
  const store = createUiStore();
  store.getState().setAllPoiGroups(false);

  store.getState().setEnrichment("hillshade", true);
  store.getState().setEnrichment("surface", false);

  expect(store.getState().activeEnrichments).toEqual(["hillshade"]);
});

test("setOverlayTimestamp stores an RFC3339 timestamp and null clears it back to now", () => {
  const store = createUiStore();

  store.getState().setOverlayTimestamp("2024-06-01T12:00:00.000Z");
  expect(store.getState().overlayTimestamp).toBe("2024-06-01T12:00:00.000Z");

  store.getState().setOverlayTimestamp(null);
  expect(store.getState().overlayTimestamp).toBeNull();
});

test("setTerrain stores an arbitrary terrain slug", () => {
  const store = createUiStore();
  store.getState().setTerrain("satellite");

  expect(store.getState().terrain).toBe("satellite");
});

test("setTerrainVariant switches the light/dark tint", () => {
  const store = createUiStore();
  store.getState().setTerrainVariant("dark");

  expect(store.getState().terrainVariant).toBe("dark");
});

test("select stores a segment selection and null clears it to the whole itinerary", () => {
  const store = createUiStore();
  store.getState().select({ id: "seg-b", kind: "segment" });
  expect(store.getState().selection).toEqual({ id: "seg-b", kind: "segment" });

  store.getState().select(null);
  expect(store.getState().selection).toBeNull();
});

test("select stores a waypoint selection tagged by kind", () => {
  const store = createUiStore();
  store.getState().select({ id: "wp-a", kind: "waypoint" });

  expect(store.getState().selection).toEqual({ id: "wp-a", kind: "waypoint" });
});

test("setActiveItinerary stores the itinerary in chain order", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItinerary());

  const segments = store.getState().activeItinerary?.segments ?? [];
  expect(segments.map((segment) => segment.id)).toEqual(["seg-a", "seg-b"]);
});

test("recolorSegment patches the segment color in the active itinerary", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItinerary());

  store.getState().recolorSegment("seg-a", "#e8590c");

  const segment = store.getState().activeItinerary?.segments.find((s) => s.id === "seg-a");
  expect(segment?.color).toBe("#e8590c");
});

test("setSegmentGeometry replaces the segment geometry in the active itinerary", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItinerary());

  const geometry = {
    coordinates: [
      [7, 46],
      [7.1, 46.1],
    ],
    type: "LineString" as const,
  };
  store.getState().setSegmentGeometry("seg-a", geometry);

  const segment = store.getState().activeItinerary?.segments.find((s) => s.id === "seg-a");
  expect(segment?.geojson).toEqual(geometry);
});

test("moveWaypoint replaces the waypoint geometry in the active itinerary", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItinerary());

  const geometry = { coordinates: [7, 46], type: "Point" as const };
  store.getState().moveWaypoint("wp-a", geometry);

  const waypoint = store.getState().activeItinerary?.waypoints.find((w) => w.id === "wp-a");
  expect(waypoint?.geojson).toEqual(geometry);
});

test("removeSegment deletes the segment from the array", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItinerary());

  store.getState().removeSegment("seg-a");

  const segments = store.getState().activeItinerary?.segments ?? [];
  expect(segments.map((segment) => segment.id)).toEqual(["seg-b"]);
});

test("removeWaypoint deletes the waypoint and renumbers the remainder", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItinerary());

  store.getState().removeWaypoint("wp-a");

  const waypoints = store.getState().activeItinerary?.waypoints ?? [];
  expect(waypoints.map((waypoint) => waypoint.id)).toEqual(["wp-b"]);
  expect(waypoints.map((waypoint) => waypoint.position)).toEqual([0]);
});

test("setContextMenu stores the open menu state and null closes the menu", () => {
  const store = createUiStore();
  const open: ContextMenu = {
    lngLat: [6.88, 45.85],
    overlayFeatures: [{ temperature_c: 4, wind_speed: 12 }],
    point: [320, 240],
    pois: [{ category: "restaurant", id: null, name: "Refuge du Goûter" }],
    zone: {
      description: "Avalanche danger",
      endAt: 1_700_003_600,
      id: "zone-1",
      level: "danger",
      name: "Couloir Nord",
      organizationId: "org-1",
      startAt: 1_700_000_000,
    },
  };

  store.getState().setContextMenu(open);
  expect(store.getState().contextMenu).toEqual(open);

  store.getState().setContextMenu(null);
  expect(store.getState().contextMenu).toBeNull();
});

test("the context-menu POI shape stays compatible with the map package's PoiInfo", () => {
  // The map produces a PoiInfo and the context-menu slot stores it, but core
  // cannot import the map package at runtime, so the slot re-declares the shape.
  // Each side must parse a value built for the other: a named POI and an
  // unnamed-but-categorized one with no id (the cases the map emits) round-trip through
  // both schemas, so the re-declaration cannot silently drift from PoiInfo.
  const samples = [
    { category: "restaurant", id: "4021", name: "Refuge du Goûter" },
    { category: "viewpoint", id: null, name: null },
  ];

  for (const sample of samples) {
    const fromMap = poiInfoSchema.parse(sample);
    const inSlot = contextMenuSchema.parse({
      lngLat: [6, 45],
      overlayFeatures: [],
      point: [0, 0],
      pois: [fromMap],
    });

    expect(inSlot.pois[0]).toEqual(fromMap);
    // And the reverse: a POI the slot accepts is a POI the map package accepts.
    expect(poiInfoSchema.parse(inSlot.pois[0])).toEqual(sample);
  }
});

test("the context-menu overlay-feature shape stays compatible with the map package's OverlayFeature", () => {
  // The map produces an OverlayFeature and the context-menu slot stores it, but
  // core cannot import the map package at runtime, so the slot re-declares the
  // shape. Each side must parse a value built for the other: a multi-property
  // weather cell and one carrying a null-valued key (the cases the map emits)
  // round-trip through both schemas, so the re-declaration cannot silently drift
  // from OverlayFeature.
  const samples = [
    { temperature_c: 4, wind_direction: 220, wind_speed: 12 },
    { precipitation_mm: null, summary: "clear" },
  ];

  for (const sample of samples) {
    const fromMap = overlayFeatureSchema.parse(sample);
    const inSlot = contextMenuSchema.parse({
      lngLat: [6, 45],
      overlayFeatures: [fromMap],
      point: [0, 0],
      pois: [],
    });

    expect(inSlot.overlayFeatures[0]).toEqual(fromMap);
    // And the reverse: an overlay feature the slot accepts is one the map accepts.
    expect(overlayFeatureSchema.parse(inSlot.overlayFeatures[0])).toEqual(sample);
  }
});

test("beginSegmentEdit opens an empty edit session for the segment in the given mode", () => {
  const store = createUiStore();

  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  const session = store.getState().segmentEditSession;
  // Drop liveSegment from the equality: its shape is asserted in the dedicated
  // draft/persisted tests below; the empty-session shape is the rest.
  const { liveSegment: _, ...rest } = session ?? {};
  expect(rest).toEqual({
    // A fresh session has accepted no route hazards. Opening a segment that already
    // crosses a restricted way does not prompt either, but that pre-acceptance lives
    // in the routing function: the hazards of the opening shape are unknown until it
    // has been routed once.
    acknowledgedRouteHazards: [],
    activitySlug: null,
    draft: null,
    draftColor: null,
    draftName: null,
    future: [],
    gestureStart: null,
    insertAnchor: null,
    mode: "directions",
    past: [],
    // An edit opened with no neighbours to meet leaves both boundaries free: a
    // from-scratch first segment has neither a predecessor nor a successor.
    pinnedEnd: null,
    pinnedStart: null,
    // What leaving would not lose: the seed, for an edit nobody has changed yet.
    savedVias: [],
    seedVias: [],
    segmentId: "seg-a",
  });
});

test("beginSegmentEdit re-seeds the open session when the same segment + mode is re-begun with CHANGED vias", () => {
  const store = createUiStore();
  store.getState().beginSegmentEdit({
    mode: "directions",
    seedVias: [
      [6, 45],
      [6.1, 45.1],
    ],
    segmentId: "seg-a",
  });
  // Drift the draft the way a drag would, so the re-seed's stack reset is observable.
  store.getState().pushSegmentDraft(lineGeometry(7));
  expect(store.getState().segmentEditSession?.past).toHaveLength(1);

  store.getState().beginSegmentEdit({
    mode: "directions",
    seedVias: [
      [6, 45],
      [6.5, 45.5],
      [6.7, 45.7],
    ],
    segmentId: "seg-a",
  });

  // A CHANGED seed supersedes the in-flight draft: re-seeded handles, fresh draft,
  // reset undo/redo stacks. This is what lets the co-pilot re-propose new vias on
  // its own open edit, since the seedVias change re-arms the map through SegmentDraftEngine.
  const session = store.getState().segmentEditSession;
  expect(session?.seedVias).toEqual([
    [6, 45],
    [6.5, 45.5],
    [6.7, 45.7],
  ]);
  expect(session?.draft).toBeNull();
  expect(session?.past).toEqual([]);
  expect(session?.future).toEqual([]);
});

test("beginSegmentEdit stays an idempotent no-op when the same segment + mode is re-begun with an EQUAL seed", () => {
  const store = createUiStore();
  store.getState().beginSegmentEdit({
    mode: "directions",
    seedVias: [
      [6, 45],
      [6.1, 45.1],
    ],
    segmentId: "seg-a",
  });
  store.getState().pushSegmentDraft(lineGeometry(7));
  const draftBefore = store.getState().segmentEditSession?.draft;

  // A re-begin carrying an EQUAL-but-fresh via array (a re-render, or clicking the
  // already-armed draft row) must NOT rebuild the session: that would blank the
  // in-flight draft + the live elevation profile. The seed is value-compared, so
  // the fresh array still reads as unchanged and the draft + history survive.
  store.getState().beginSegmentEdit({
    mode: "directions",
    seedVias: [
      [6, 45],
      [6.1, 45.1],
    ],
    segmentId: "seg-a",
  });

  const session = store.getState().segmentEditSession;
  expect(session?.draft).toBe(draftBefore);
  expect(session?.past).toHaveLength(1);
});

test("beginWaypointEdit replaces the open session on a re-begin with a new position (fresh draft, reset history)", () => {
  const store = createUiStore();
  store
    .getState()
    .beginWaypointEdit(
      waypointBegin({ initialLngLat: [6, 45], intent: "update", waypointId: "wp-a" }),
    );
  store.getState().setWaypointDraftPosition([6.5, 45.5], null);
  expect(store.getState().waypointEditSession?.past).toHaveLength(1);

  store
    .getState()
    .beginWaypointEdit(
      waypointBegin({ initialLngLat: [8, 47], intent: "update", waypointId: "wp-a" }),
    );

  // The re-proposal supersedes the in-flight draft: seeded at the new coordinate,
  // undo/redo reset. The store side of the co-pilot iterating on a waypoint (the
  // map re-seed is driven explicitly by the editPropose tool since the hook holds
  // the seed out of its arming deps).
  const session = store.getState().waypointEditSession;
  expect(session?.draft.lngLat).toEqual([8, 47]);
  expect(session?.past).toEqual([]);
  expect(session?.future).toEqual([]);
});

test("beginZoneEdit replaces the open session on a re-begin with a new geometry (fresh draft, reset history)", () => {
  const store = createUiStore();
  store
    .getState()
    .beginZoneEdit(
      zoneBegin({ mode: "polygon", seedGeometry: polygonGeometry(6), zoneId: "zone-a" }),
    );
  store.getState().pushZoneDraft(polygonGeometry(7));
  expect(store.getState().zoneEditSession?.past).toHaveLength(1);

  store
    .getState()
    .beginZoneEdit(
      zoneBegin({ mode: "polygon", seedGeometry: polygonGeometry(9), zoneId: "zone-a" }),
    );

  // The re-proposal supersedes the in-flight draft: seeded with the new shape,
  // undo/redo reset. The store side of the co-pilot iterating on a zone.
  const session = store.getState().zoneEditSession;
  expect(session?.draft).toEqual(polygonGeometry(9));
  expect(session?.past).toEqual([]);
  expect(session?.future).toEqual([]);
});

test("beginZoneEdit stores the create's owning organization, defaulting to null when omitted", () => {
  const store = createUiStore();

  // A create opened for a specific org carries it onto the session, so the locked
  // create surface, the co-pilot entry, and the commit all read one source.
  store.getState().beginZoneEdit(zoneBegin({ organizationId: "org-7", zoneId: "zone-a" }));
  expect(store.getState().zoneEditSession?.organizationId).toBe("org-7");

  // An omitted org (an edit of a saved zone, whose org is fixed on the record) defaults
  // to null rather than lingering as undefined.
  store.getState().beginZoneEdit(zoneBegin({ zoneId: "zone-b" }));
  expect(store.getState().zoneEditSession?.organizationId).toBeNull();
});

test("beginSegmentEdit on an existing persisted segment leaves liveSegment null until a route resolves", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary({
    segments: [{ color: "#fa5252", geojson: null, id: "seg-a", name: "Wild Trail" } as never],
    waypoints: [],
  } as never);

  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  // A persisted entry already carries the segment, so the live slot stays empty:
  // the directions route preview writes it once the engine resolves.
  expect(store.getState().segmentEditSession?.liveSegment).toBeNull();
});

test("beginSegmentEdit clears a prior selection so the in-flight edit reads against the itinerary-wide emphasis", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary({
    segments: [{ color: null, geojson: null, id: "seg-prior", name: "Prior" } as never],
    waypoints: [],
  } as never);
  store.getState().select({ id: "seg-prior", kind: "segment" });
  expect(store.getState().selection).not.toBeNull();

  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-new" });

  // The prior selection is gone: the editor's focus is on the segment being
  // edited, not on whichever entity was selected before, and the emphasis paint
  // can fall back to the itinerary-wide mode.
  expect(store.getState().selection).toBeNull();
});

test("beginSegmentEdit on a from-scratch segment projects a synthetic liveSegment from the draft name and color", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary({
    id: "itin-x",
    segments: [],
    waypoints: [],
  } as never);

  store.getState().beginSegmentEdit({
    draftColor: "#fa5252",
    draftName: "Golden Ridge",
    mode: "directions",
    segmentId: "seg-new",
  });

  const live = store.getState().segmentEditSession?.liveSegment;
  expect(live?.id).toBe("seg-new");
  expect(live?.name).toBe("Golden Ridge");
  expect(live?.color).toBe("#fa5252");
});

test("beginSegmentEdit is a no-op when the same segment + mode is already armed, so a re-arm keeps the live edit", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary({ id: "itin-x", segments: [], waypoints: [] } as never);

  store.getState().beginSegmentEdit({
    draftName: "Golden Ridge",
    mode: "directions",
    segmentId: "seg-new",
  });
  const armed = store.getState().segmentEditSession;
  const armedLive = armed?.liveSegment;

  // Re-arming the SAME segment + mode (e.g. clicking the already-edited draft row) must
  // not rebuild the session: a rebuild would reset liveSegment to a fresh stub and blank
  // the live elevation profile. The session and its resolved live segment are preserved.
  store.getState().beginSegmentEdit({
    draftName: "Golden Ridge",
    mode: "directions",
    segmentId: "seg-new",
  });

  expect(store.getState().segmentEditSession).toBe(armed);
  expect(store.getState().segmentEditSession?.liveSegment).toBe(armedLive);
});

test("recolorSegmentEditLive recolors the live segment and draft color so the elevation profile tracks a mid-edit recolor", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary({ id: "itin-x", segments: [], waypoints: [] } as never);

  // A from-scratch edit seeds a synthetic liveSegment carrying the draft color.
  store.getState().beginSegmentEdit({
    draftColor: "#fa5252",
    draftName: "Golden Ridge",
    mode: "directions",
    segmentId: "seg-new",
  });
  expect(store.getState().segmentEditSession?.liveSegment?.color).toBe("#fa5252");

  store.getState().recolorSegmentEditLive("#228be6");

  // Both the session draftColor and the live segment's color move, so a re-route keeps the
  // new hue and the elevation panel (which plots liveSegment) recolors immediately.
  expect(store.getState().segmentEditSession?.draftColor).toBe("#228be6");
  expect(store.getState().segmentEditSession?.liveSegment?.color).toBe("#228be6");
});

test("selectBaseMapLocked is true only while a segment edit engine is armed", () => {
  const store = createUiStore();
  expect(selectBaseMapLocked(store.getState())).toBe(false);

  store.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });
  expect(selectBaseMapLocked(store.getState())).toBe(true);

  store.getState().commitSegmentEdit();
  expect(selectBaseMapLocked(store.getState())).toBe(false);
});

test("setSegmentEditDraft replaces the current draft without recording a history step", () => {
  const store = createUiStore();
  store.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });

  store.getState().setSegmentEditDraft(lineGeometry(6));
  store.getState().setSegmentEditDraft(lineGeometry(7));

  const session = store.getState().segmentEditSession;
  expect(session?.draft).toEqual(lineGeometry(7));
  expect(session?.past).toEqual([]);
  expect(session?.future).toEqual([]);
});

test("setSegmentEditDraft is a no-op when no segment edit session is active", () => {
  const store = createUiStore();

  store.getState().setSegmentEditDraft(lineGeometry(6));

  expect(store.getState().segmentEditSession).toBeNull();
});

test("pushSegmentDraft moves the prior draft onto the past stack and clears redo", () => {
  const store = createUiStore();
  store.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });

  store.getState().pushSegmentDraft(lineGeometry(6));
  store.getState().pushSegmentDraft(lineGeometry(7));

  // The first push records the empty (null) seed the edit started from, so undo
  // can return to it; the second push records the lng=6 draft.
  const session = store.getState().segmentEditSession;
  expect(session?.draft).toEqual(lineGeometry(7));
  expect(session?.past.map((snapshot) => snapshot.draft)).toEqual([null, lineGeometry(6)]);
  expect(session?.future).toEqual([]);
});

test("undoSegmentDraft exposes the previous draft and redoSegmentDraft re-applies the undone one", () => {
  const store = createUiStore();
  store.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });
  store.getState().pushSegmentDraft(lineGeometry(6));
  store.getState().pushSegmentDraft(lineGeometry(7));

  store.getState().undoSegmentDraft();
  let session = store.getState().segmentEditSession;
  expect(session?.draft).toEqual(lineGeometry(6));
  expect(session?.past.map((snapshot) => snapshot.draft)).toEqual([null]);
  expect(session?.future.map((snapshot) => snapshot.draft)).toEqual([lineGeometry(7)]);

  store.getState().redoSegmentDraft();
  session = store.getState().segmentEditSession;
  expect(session?.draft).toEqual(lineGeometry(7));
  expect(session?.past.map((snapshot) => snapshot.draft)).toEqual([null, lineGeometry(6)]);
  expect(session?.future).toEqual([]);
});

test("undoSegmentDraft and redoSegmentDraft restore the routed liveSegment so the elevation profile tracks the geometry", () => {
  const store = createUiStore();
  store.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });

  // Each geometry state carries the routed liveSegment the elevation profile plots. The push
  // snapshots the CURRENT (draft, liveSegment) pair before advancing the draft, so undo/redo
  // restore the elevation in lockstep with the geometry.
  const liveAtSeed = { ...baseSegment("seg-a"), ascent: 500 };
  const liveAt6 = { ...baseSegment("seg-a"), ascent: 600 };
  store.getState().setSegmentEditLiveSegment(liveAtSeed);
  store.getState().pushSegmentDraft(lineGeometry(6));
  store.getState().setSegmentEditLiveSegment(liveAt6);

  // Undo restores the seed geometry (null) AND the segment it routed to (liveAtSeed), not the
  // current liveAt6, so the profile reflects the restored geometry at once.
  store.getState().undoSegmentDraft();
  let session = store.getState().segmentEditSession;
  expect(session?.draft).toBeNull();
  expect(session?.liveSegment).toBe(liveAtSeed);

  // Redo restores the lng=6 geometry AND its live segment (liveAt6) together.
  store.getState().redoSegmentDraft();
  session = store.getState().segmentEditSession;
  expect(session?.draft).toEqual(lineGeometry(6));
  expect(session?.liveSegment).toBe(liveAt6);
});

test("recolorSegmentEditLive recolors the live segment and every history snapshot so undo keeps the new hue", () => {
  const store = createUiStore();
  store.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });
  store.getState().setSegmentEditLiveSegment({ ...baseSegment("seg-a"), color: "#111111" });
  store.getState().pushSegmentDraft(lineGeometry(6));
  store.getState().setSegmentEditLiveSegment({ ...baseSegment("seg-a"), color: "#111111" });

  store.getState().recolorSegmentEditLive("#22cc88");

  // The live segment AND the snapshot on the past stack both carry the new hue, so an undo
  // restores the recolored segment rather than the pre-recolor one.
  const session = store.getState().segmentEditSession;
  expect(session?.draftColor).toBe("#22cc88");
  expect(session?.liveSegment?.color).toBe("#22cc88");
  expect(session?.past.map((snapshot) => snapshot.liveSegment?.color)).toEqual(["#22cc88"]);

  store.getState().undoSegmentDraft();
  expect(store.getState().segmentEditSession?.liveSegment?.color).toBe("#22cc88");
});

test("a fresh segment-draft push after an undo clears the redo stack", () => {
  const store = createUiStore();
  store.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });
  store.getState().pushSegmentDraft(lineGeometry(6));
  store.getState().pushSegmentDraft(lineGeometry(7));

  store.getState().undoSegmentDraft(); // draft back to lng=6, future holds lng=7
  store.getState().pushSegmentDraft(lineGeometry(8)); // diverge from history

  const session = store.getState().segmentEditSession;
  expect(session?.draft).toEqual(lineGeometry(8));
  expect(session?.past.map((snapshot) => snapshot.draft)).toEqual([null, lineGeometry(6)]);
  expect(session?.future).toEqual([]);
});

test("undoSegmentDraft and redoSegmentDraft are no-ops at the ends of the history", () => {
  const store = createUiStore();
  store.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-a" });
  store.getState().pushSegmentDraft(lineGeometry(6));

  store.getState().redoSegmentDraft(); // nothing to redo
  expect(store.getState().segmentEditSession?.draft).toEqual(lineGeometry(6));

  store.getState().undoSegmentDraft(); // back to the null seed draft
  expect(store.getState().segmentEditSession?.draft).toBeNull();
  expect(store.getState().segmentEditSession?.future.map((snapshot) => snapshot.draft)).toEqual([
    lineGeometry(6),
  ]);

  store.getState().undoSegmentDraft(); // nothing left to undo
  expect(store.getState().segmentEditSession?.draft).toBeNull();
  expect(store.getState().segmentEditSession?.past).toEqual([]);
});

test("cancelSegmentEdit and commitSegmentEdit both clear the session and discard its history", () => {
  const store = createUiStore();

  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  store.getState().pushSegmentDraft(lineGeometry(6));
  store.getState().cancelSegmentEdit();
  expect(store.getState().segmentEditSession).toBeNull();

  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-b" });
  store.getState().pushSegmentDraft(lineGeometry(7));
  store.getState().commitSegmentEdit();
  expect(store.getState().segmentEditSession).toBeNull();
});

test("editDirtyTick starts at zero and the selector reads it from the state", () => {
  const store = createUiStore();

  expect(store.getState().editDirtyTick).toBe(0);
  expect(selectEditDirtyTick(store.getState())).toBe(0);
});

test("editDirtyTick bumps on every segment edit-cycle action that changes the elevation model's inputs", () => {
  const store = createUiStore();
  const start = store.getState().editDirtyTick;

  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });
  expect(store.getState().editDirtyTick).toBe(start + 1);

  store.getState().pushSegmentDraft(lineGeometry(6));
  expect(store.getState().editDirtyTick).toBe(start + 2);

  store.getState().pushSegmentDraft(lineGeometry(7));
  expect(store.getState().editDirtyTick).toBe(start + 3);

  store.getState().undoSegmentDraft();
  expect(store.getState().editDirtyTick).toBe(start + 4);

  store.getState().redoSegmentDraft();
  expect(store.getState().editDirtyTick).toBe(start + 5);

  store.getState().setSegmentEditLiveSegment(null);
  expect(store.getState().editDirtyTick).toBe(start + 6);

  store.getState().cancelSegmentEdit();
  expect(store.getState().editDirtyTick).toBe(start + 7);

  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-b" });
  store.getState().commitSegmentEdit();
  // beginSegmentEdit bumps once and commitSegmentEdit bumps once.
  expect(store.getState().editDirtyTick).toBe(start + 9);
});

test("bumpEditDirtyTick is callable directly so future tool paths can opt in without touching the core actions", () => {
  const store = createUiStore();
  const start = store.getState().editDirtyTick;

  store.getState().bumpEditDirtyTick();
  store.getState().bumpEditDirtyTick();

  expect(store.getState().editDirtyTick).toBe(start + 2);
});

test("removeSegment closes the edit session when the removed segment is the one under edit", () => {
  // The live slot holds a projection of the segment under edit; if the segment
  // goes away from the persisted chain without closing the edit, the panel and
  // the map keep painting a ghost of a deleted entry. The store closes the
  // session in the same set() so the invariant lives next to the action and
  // every caller (the bus's remove tool, a future drag-to-delete) inherits it.
  const store = createUiStore();
  store.getState().setActiveItinerary({
    ...makeItinerary(),
    segments: [baseSegment("seg-1"), baseSegment("seg-2")],
  });
  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-1" });
  const tickBefore = store.getState().editDirtyTick;

  store.getState().removeSegment("seg-1");

  expect(store.getState().segmentEditSession).toBeNull();
  expect(store.getState().editDirtyTick).toBe(tickBefore + 1);
  expect(store.getState().activeItinerary?.segments).toHaveLength(1);
  expect(store.getState().activeItinerary?.segments[0]?.id).toBe("seg-2");
});

test("removeSegment leaves an unrelated edit session intact", () => {
  // An edit on a different segment than the one removed is not affected: the
  // close-on-remove rule only fires when the removed id matches the session's
  // segmentId, so an unrelated remove preserves the in-flight edit.
  const store = createUiStore();
  store.getState().setActiveItinerary({
    ...makeItinerary(),
    segments: [baseSegment("seg-1"), baseSegment("seg-2")],
  });
  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-1" });
  const sessionBefore = store.getState().segmentEditSession;

  store.getState().removeSegment("seg-2");

  expect(store.getState().segmentEditSession).toBe(sessionBefore);
  expect(store.getState().segmentEditSession?.segmentId).toBe("seg-1");
  expect(store.getState().activeItinerary?.segments).toHaveLength(1);
  expect(store.getState().activeItinerary?.segments[0]?.id).toBe("seg-1");
});

test("selectActiveEditEngine returns null when no session is open and stays stable on unrelated mutations", () => {
  // The active-engine oracle is the dirty signal the router guard subscribes
  // to; a narrow selector contract means the oracle's value depends ONLY on
  // the two session slots, so a typing keystroke in the search box never
  // re-evaluates a navigation block. The regression locks the selector to the
  // slots it derives from so a future refactor can't widen the dependency
  // silently.
  const store = createUiStore();
  expect(selectActiveEditEngine(store.getState())).toBeNull();

  store.getState().setSearchQuery("ridge climb");
  store.getState().setOpenPanel("layers");
  store.getState().setActiveOverlay("trails");

  expect(selectActiveEditEngine(store.getState())).toBeNull();
});

test("waypointEditModeSchema accepts the two engine modes and rejects others", () => {
  expect(waypointEditModeSchema.parse("point")).toBe("point");
  expect(waypointEditModeSchema.parse("poi-pick")).toBe("poi-pick");
  expect(waypointEditModeSchema.safeParse("move").success).toBe(false);
  expect(waypointEditModeSchema.safeParse("").success).toBe(false);
});

test("waypointEditIntentSchema accepts create and update and rejects others", () => {
  expect(waypointEditIntentSchema.parse("create")).toBe("create");
  expect(waypointEditIntentSchema.parse("update")).toBe("update");
  expect(waypointEditIntentSchema.safeParse("move").success).toBe(false);
});

test("waypointPoiSeedSchema parses category + name + sourceFeatureId and tolerates a null id and null name", () => {
  expect(
    waypointPoiSeedSchema.parse({
      category: "restaurant",
      name: "Le Vieux Sapin",
      sourceFeatureId: "feat-42",
    }),
  ).toEqual({ category: "restaurant", name: "Le Vieux Sapin", sourceFeatureId: "feat-42" });
  expect(
    waypointPoiSeedSchema.parse({ category: "viewpoint", name: null, sourceFeatureId: null }),
  ).toEqual({
    category: "viewpoint",
    name: null,
    sourceFeatureId: null,
  });
});

test("waypointDraftSchema parses the in-flight draft shape across point and POI-pick modes", () => {
  // A point-mode draft mid-flight (position landed, name still empty) and a
  // POI-pick draft after a capture (carrying the seed) both round-trip
  // through the schema.
  const samples: WaypointDraft[] = [
    {
      color: "#fa5252",
      icon: "map-pin",
      lngLat: [6.5, 45.2],
      name: "",
      poiSeed: null,
    },
    {
      color: "#e53935",
      icon: "cutlery",
      lngLat: [7.0, 46.1],
      name: "Café Centrale",
      poiSeed: { category: "restaurant", name: "Café Centrale", sourceFeatureId: "f-1" },
    },
  ];

  for (const sample of samples) {
    expect(waypointDraftSchema.parse(sample)).toEqual(sample);
  }
});

test("beginWaypointEdit opens a create session with the supplied initial draft attributes", () => {
  const store = createUiStore();
  expect(store.getState().waypointEditSession).toBeNull();

  store.getState().beginWaypointEdit(
    waypointBegin({
      initialColor: "#1c7ed6",
      initialIcon: "map-pin",
      initialName: "",
      mode: "point",
      waypointId: "wp-new",
    }),
  );

  const session = store.getState().waypointEditSession;
  expect(session).not.toBeNull();
  expect(session?.intent).toBe("create");
  expect(session?.mode).toBe("point");
  expect(session?.waypointId).toBe("wp-new");
  expect(session?.draft).toEqual({
    color: "#1c7ed6",
    icon: "map-pin",
    lngLat: null,
    name: "",
    poiSeed: null,
  });
  expect(session?.past).toEqual([]);
  expect(session?.future).toEqual([]);
});

test("beginWaypointEdit snapshots the current activeEnrichments so commit/cancel can restore them verbatim", () => {
  const store = createUiStore();
  // Start from a clean enrichment set so the snapshot reads exactly the slug
  // this test enables, not the seeded POIs source.
  store.getState().setAllPoiGroups(false);
  store.getState().setEnrichment("hillshade", true);

  store.getState().beginWaypointEdit(waypointBegin({ mode: "poi-pick" }));

  expect(store.getState().waypointEditSession?.enrichmentSnapshot).toEqual(["hillshade"]);
});

test("beginWaypointEdit snapshots the current activePoiGroups alongside the enrichment set", () => {
  const store = createUiStore();
  store.getState().setPoiGroups(["water", "parking"]);

  store.getState().beginWaypointEdit(waypointBegin({ mode: "poi-pick" }));

  // The pre-session POI visibility is captured verbatim so commit/cancel can
  // return to it after a poi-pick reveals every group.
  expect(store.getState().waypointEditSession?.poiGroupSnapshot).toEqual(["water", "parking"]);
});

test("beginWaypointEdit on an update intent seeds the saved coordinate", () => {
  const store = createUiStore();

  store.getState().beginWaypointEdit(
    waypointBegin({
      initialColor: "#fa5252",
      initialIcon: "camping",
      initialLngLat: [6.5, 45.2],
      initialName: "Old Camp",
      intent: "update",
      waypointId: "wp-existing",
    }),
  );

  const session = store.getState().waypointEditSession;
  expect(session?.intent).toBe("update");
  expect(session?.draft.lngLat).toEqual([6.5, 45.2]);
  expect(session?.draft.name).toBe("Old Camp");
});

test("setWaypointDraftPosition records the prior draft on past and writes the new coordinate", () => {
  const store = createUiStore();
  store.getState().beginWaypointEdit(waypointBegin());

  store.getState().setWaypointDraftPosition([6.5, 45.2], null);
  store.getState().setWaypointDraftPosition([6.6, 45.3], {
    category: "restaurant",
    name: "Brasserie Sapin",
    sourceFeatureId: "feat-7",
  });

  const session = store.getState().waypointEditSession;
  expect(session?.draft.lngLat).toEqual([6.6, 45.3]);
  expect(session?.draft.poiSeed).toEqual({
    category: "restaurant",
    name: "Brasserie Sapin",
    sourceFeatureId: "feat-7",
  });
  expect(session?.past).toHaveLength(2);
  expect(session?.future).toEqual([]);
});

test("setWaypointDraftIcon, setWaypointDraftColor, and setWaypointDraftName each record one history entry", () => {
  const store = createUiStore();
  store.getState().beginWaypointEdit(waypointBegin());

  store.getState().setWaypointDraftIcon("camping");
  store.getState().setWaypointDraftColor("#e8590c");
  store.getState().setWaypointDraftName("Refuge");

  const session = store.getState().waypointEditSession;
  expect(session?.draft.icon).toBe("camping");
  expect(session?.draft.color).toBe("#e8590c");
  expect(session?.draft.name).toBe("Refuge");
  expect(session?.past).toHaveLength(3);
});

test("undoWaypointDraft and redoWaypointDraft round-trip the draft state", () => {
  const store = createUiStore();
  store.getState().beginWaypointEdit(waypointBegin());

  store.getState().setWaypointDraftName("First");
  store.getState().setWaypointDraftName("Second");

  store.getState().undoWaypointDraft();
  let session = store.getState().waypointEditSession;
  expect(session?.draft.name).toBe("First");
  expect(session?.future).toHaveLength(1);

  store.getState().redoWaypointDraft();
  session = store.getState().waypointEditSession;
  expect(session?.draft.name).toBe("Second");
  expect(session?.future).toEqual([]);
});

test("a fresh waypoint-draft push after an undo clears the redo stack", () => {
  const store = createUiStore();
  store.getState().beginWaypointEdit(waypointBegin());

  store.getState().setWaypointDraftName("A");
  store.getState().setWaypointDraftName("B");
  store.getState().undoWaypointDraft();

  store.getState().setWaypointDraftName("C");

  const session = store.getState().waypointEditSession;
  expect(session?.draft.name).toBe("C");
  expect(session?.future).toEqual([]);
});

test("undoWaypointDraft and redoWaypointDraft are no-ops at the ends of the history", () => {
  const store = createUiStore();
  store.getState().beginWaypointEdit(waypointBegin());

  store.getState().redoWaypointDraft();
  expect(store.getState().waypointEditSession?.draft.name).toBe("");

  store.getState().undoWaypointDraft();
  expect(store.getState().waypointEditSession?.past).toEqual([]);
});

test("commitWaypointEdit clears the session of an update", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItinerary());
  store.getState().beginWaypointEdit(
    waypointBegin({
      initialColor: "#1c7ed6",
      initialIcon: "map-pin",
      initialLngLat: [6, 45],
      initialName: "wp-a",
      intent: "update",
      waypointId: "wp-a",
    }),
  );

  store.getState().setWaypointDraftName("Edited");
  store.getState().commitWaypointEdit();

  expect(store.getState().waypointEditSession).toBeNull();
});

test("cancelWaypointEdit on an update intent closes the session and leaves the itinerary as it stands", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItinerary());

  store.getState().beginWaypointEdit(
    waypointBegin({
      initialColor: "#fa5252",
      initialIcon: "camping",
      initialLngLat: [6, 45],
      initialName: "wp-a",
      intent: "update",
      waypointId: "wp-a",
    }),
  );

  // A rename and a recolour made while the edit is open are saved state: a cancel writes
  // nothing over either.
  store.getState().renameWaypoint("wp-a", "Half-edited");
  store.getState().recolorWaypoint("wp-a", "#fa5252");

  store.getState().cancelWaypointEdit();

  const waypoint = store.getState().activeItinerary?.waypoints.find((w) => w.id === "wp-a");
  expect(waypoint?.color).toBe("#fa5252");
  expect(waypoint?.name).toBe("Half-edited");
  expect(store.getState().waypointEditSession).toBeNull();
});

test("cancelWaypointEdit on a create intent just clears the session", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItinerary());
  const before = store.getState().activeItinerary;

  store.getState().beginWaypointEdit(waypointBegin({ intent: "create" }));
  store.getState().cancelWaypointEdit();

  expect(store.getState().waypointEditSession).toBeNull();
  expect(store.getState().activeItinerary).toBe(before);
});

test("removeWaypoint closes the waypoint session when the removed waypoint is the one under edit", () => {
  // The session shape mirrors the segment side's invariant: closing the session
  // when its target goes away from the persisted chain keeps the engine from
  // arming a draw/pick seam against a now-deleted entity.
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItinerary());
  store.getState().beginWaypointEdit(waypointBegin({ waypointId: "wp-a" }));

  store.getState().removeWaypoint("wp-a");

  expect(store.getState().waypointEditSession).toBeNull();
  expect(store.getState().activeItinerary?.waypoints.find((w) => w.id === "wp-a")).toBeUndefined();
});

test("removeWaypoint leaves an unrelated waypoint session intact", () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItinerary());

  store.getState().beginWaypointEdit(waypointBegin({ waypointId: "wp-b" }));
  const sessionBefore = store.getState().waypointEditSession;

  store.getState().removeWaypoint("wp-a");

  expect(store.getState().waypointEditSession).toBe(sessionBefore);
});

test("selectActiveEditEngine names the directions engine while a directions segment edit is open", () => {
  const store = createUiStore();
  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "seg-a" });

  expect(selectActiveEditEngine(store.getState())).toEqual({
    kind: "directions",
    segmentId: "seg-a",
  });
});

test("selectActiveEditEngine names the linestring engine while a linestring segment edit is open", () => {
  const store = createUiStore();
  store.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-b" });

  expect(selectActiveEditEngine(store.getState())).toEqual({
    kind: "linestring",
    segmentId: "seg-b",
  });
});

test("selectActiveEditEngine names the point engine while a point waypoint edit is open", () => {
  const store = createUiStore();
  store.getState().beginWaypointEdit(waypointBegin({ mode: "point", waypointId: "wp-1" }));

  expect(selectActiveEditEngine(store.getState())).toEqual({
    kind: "point",
    waypointId: "wp-1",
  });
});

test("selectActiveEditEngine names the poi-pick engine while a poi-pick waypoint edit is open", () => {
  const store = createUiStore();
  store.getState().beginWaypointEdit(waypointBegin({ mode: "poi-pick", waypointId: "wp-2" }));

  expect(selectActiveEditEngine(store.getState())).toEqual({
    kind: "poi-pick",
    waypointId: "wp-2",
  });
});

test("selectBaseMapLocked is true while a waypoint session is in flight", () => {
  const store = createUiStore();
  expect(selectBaseMapLocked(store.getState())).toBe(false);

  store.getState().beginWaypointEdit(waypointBegin({ mode: "point" }));
  expect(selectBaseMapLocked(store.getState())).toBe(true);

  store.getState().cancelWaypointEdit();
  expect(selectBaseMapLocked(store.getState())).toBe(false);
});

test("the store seeds activePoiGroups to the default-on critical groups with the POIs source present", () => {
  const store = createUiStore();

  // The default subset (water, toilets, parking) is on, and the
  // whole-source enrichment is present because the set is non-empty: the
  // `"pois" ∈ activeEnrichments ⇔ activePoiGroups.length > 0` invariant.
  expect(store.getState().activePoiGroups).toEqual([...DEFAULT_ENABLED_POI_GROUP_IDS]);
  expect(poisEnabled(store.getState().activeEnrichments)).toBe(true);
});

test("the profile sheet opens at half and the setter moves it", () => {
  const store = createUiStore();

  // The chart is the profile's headline, so a compact viewport opens on it; the
  // key figures and the analysis are each one drag away.
  expect(selectProfileSheetSnap(store.getState())).toBe("half");

  store.getState().setProfileSheetSnap("full");
  expect(selectProfileSheetSnap(store.getState())).toBe("full");

  store.getState().setProfileSheetSnap("peek");
  expect(selectProfileSheetSnap(store.getState())).toBe("peek");
});

test("the embed baseline seeds no enrichments and no POI groups", () => {
  const store = createUiStore(embedUiBaseline);

  // The embed family has no POI control and no credential the tile API accepts for
  // overlay tiles, so its store starts with nothing to draw, and both fields empty
  // keeps the `"pois" ∈ activeEnrichments ⇔ activePoiGroups.length > 0` invariant.
  expect(store.getState().activePoiGroups).toEqual([]);
  expect(store.getState().activeEnrichments).toEqual([]);
  expect(poisEnabled(store.getState().activeEnrichments)).toBe(false);
});

test("the embed baseline leaves the actions and the rest of the initial state intact", () => {
  const store = createUiStore(embedUiBaseline);

  // The override patches state only: every slice action still resolves, and a slug
  // the surface does activate lands normally.
  store.getState().setEnrichment("hillshade", true);
  expect(store.getState().activeEnrichments).toEqual(["hillshade"]);
  expect(store.getState().terrain).toBe(createUiStore().getState().terrain);
});

test("setPoiGroup adds and removes one group and keeps the POIs invariant", () => {
  const store = createUiStore();
  store.getState().setPoiGroups([]); // start with nothing visible
  expect(poisEnabled(store.getState().activeEnrichments)).toBe(false);

  store.getState().setPoiGroup("lodging", true);
  expect(store.getState().activePoiGroups).toEqual(["lodging"]);
  // Turning one group on re-adds the source.
  expect(poisEnabled(store.getState().activeEnrichments)).toBe(true);

  store.getState().setPoiGroup("lodging", false);
  expect(store.getState().activePoiGroups).toEqual([]);
  // Turning the last group off removes the source: the safety guard.
  expect(poisEnabled(store.getState().activeEnrichments)).toBe(false);
});

test("setPoiGroup removing one of several groups keeps the POIs source while any remain", () => {
  const store = createUiStore();
  store.getState().setPoiGroups(["water", "parking"]);

  store.getState().setPoiGroup("water", false);

  // Parking is still visible, so the source stays present.
  expect(store.getState().activePoiGroups).toEqual(["parking"]);
  expect(poisEnabled(store.getState().activeEnrichments)).toBe(true);
});

test("setPoiGroup preserves the activeEnrichments reference on a mid-state toggle so the source does not churn", () => {
  const store = createUiStore();
  store.getState().setPoiGroups(["water", "parking"]);
  const before = store.getState().activeEnrichments;

  // Toggling a group while POIs stay enabled must NOT hand a fresh array to the
  // enrichment hook: a new reference would make it remove + re-add the whole
  // POIs source, flashing every layer visible for a frame before the per-layer
  // visibility re-hides the off groups.
  store.getState().setPoiGroup("viewpoints", true);

  expect(poisEnabled(store.getState().activeEnrichments)).toBe(true);
  expect(store.getState().activeEnrichments).toBe(before);
});

test("setPoiGroup is dedup-safe: enabling an already-visible group does not duplicate it", () => {
  const store = createUiStore();
  store.getState().setPoiGroups(["water"]);

  store.getState().setPoiGroup("water", true);

  expect(store.getState().activePoiGroups).toEqual(["water"]);
});

test("setAllPoiGroups true enables every group and false hides every group, reconciling the source", () => {
  const store = createUiStore();

  store.getState().setAllPoiGroups(true);
  expect(store.getState().activePoiGroups).toEqual([...POI_GROUP_IDS]);
  expect(poisEnabled(store.getState().activeEnrichments)).toBe(true);

  store.getState().setAllPoiGroups(false);
  expect(store.getState().activePoiGroups).toEqual([]);
  expect(poisEnabled(store.getState().activeEnrichments)).toBe(false);
});

test("setPoiGroups replaces the set wholesale, de-dupes, drops unknown ids, and reconciles the source", () => {
  const store = createUiStore();

  store.getState().setPoiGroups(["food", "food", "not-a-group", "health"]);

  // Duplicates collapse and the unknown id is dropped; the source is present
  // because a known group remains.
  expect(store.getState().activePoiGroups).toEqual(["food", "health"]);
  expect(poisEnabled(store.getState().activeEnrichments)).toBe(true);
});

test("setPoiGroups with only unknown ids clears the set and removes the source", () => {
  const store = createUiStore();

  store.getState().setPoiGroups(["not-a-group", "also-bogus"]);

  expect(store.getState().activePoiGroups).toEqual([]);
  expect(poisEnabled(store.getState().activeEnrichments)).toBe(false);
});

test("setPoiGroups re-adds the POIs source when toggled from empty back to a group", () => {
  const store = createUiStore();
  store.getState().setPoiGroups([]);
  expect(poisEnabled(store.getState().activeEnrichments)).toBe(false);

  store.getState().setPoiGroups(["viewpoints"]);

  expect(store.getState().activePoiGroups).toEqual(["viewpoints"]);
  expect(poisEnabled(store.getState().activeEnrichments)).toBe(true);
});

test("the POIs enrichment reconcile leaves unrelated enrichment slugs untouched", () => {
  const store = createUiStore();
  store.getState().setEnrichment("hillshade", true);

  // Clearing every POI group removes only the POIs source; hillshade stays.
  store.getState().setAllPoiGroups(false);
  expect(store.getState().activeEnrichments).toEqual(["hillshade"]);

  // Re-adding a group restores the POIs source alongside hillshade.
  store.getState().setPoiGroup("water", true);
  expect(store.getState().activeEnrichments).toContain("hillshade");
  expect(poisEnabled(store.getState().activeEnrichments)).toBe(true);
});

test("bumpPoiFilterNotice increments the nonce on each call", () => {
  const store = createUiStore();
  expect(store.getState().poiFilterNoticeNonce).toBe(0);

  store.getState().bumpPoiFilterNotice();
  store.getState().bumpPoiFilterNotice();

  expect(store.getState().poiFilterNoticeNonce).toBe(2);
});

const videoExportValue = (overrides: Partial<VideoExport> = {}): VideoExport =>
  videoExportSchema.parse({
    itineraryId: "itin-1",
    plan: { mode: "cinematic" },
    segmentId: null,
    status: { kind: "idle" },
    step: "format",
    ...overrides,
  });

test("the video export slot starts closed", () => {
  const store = createUiStore();

  expect(store.getState().videoExport).toBeNull();
  expect(selectVideoExport(store.getState())).toBeNull();
  expect(selectVideoExportPlan(store.getState())).toBeNull();
  expect(selectVideoExportRoute(store.getState())).toBeNull();
  expect(selectVideoExportStatus(store.getState())).toBeNull();
});

test("setVideoExport opens the wizard and clearing it closes it", () => {
  const store = createUiStore();
  const value = videoExportValue();

  store.getState().setVideoExport(value);
  expect(selectVideoExport(store.getState())).toEqual(value);
  expect(selectVideoExportPlan(store.getState())?.mode).toBe("cinematic");

  store.getState().setVideoExport(null);
  expect(store.getState().videoExport).toBeNull();
});

test("setEmbed opens the embed wizard for an itinerary and clearing it closes it", () => {
  const store = createUiStore();

  // The slot starts closed.
  expect(selectEmbed(store.getState())).toBeNull();

  store.getState().setEmbed({ id: "itin-1", kind: "itinerary" });
  expect(selectEmbed(store.getState())).toEqual({ id: "itin-1", kind: "itinerary" });

  store.getState().setEmbed(null);
  expect(selectEmbed(store.getState())).toBeNull();
});

test("setVideoExportPlan replaces the plan on the open wizard", () => {
  const store = createUiStore();
  store.getState().setVideoExport(videoExportValue());

  store
    .getState()
    .setVideoExportPlan(
      videoExportSchema.shape.plan.parse({ mode: "drone", targetDurationMs: 30_000 }),
    );

  expect(selectVideoExportPlan(store.getState())?.mode).toBe("drone");
  expect(selectVideoExportPlan(store.getState())?.targetDurationMs).toBe(30_000);
});

test("setVideoExportRoute stores the route on the open wizard", () => {
  const store = createUiStore();
  store.getState().setVideoExport(videoExportValue());

  const route = videoExportSchema.shape.route.parse({
    line: [
      [6, 45],
      [6.1, 45.1],
    ],
  });
  store.getState().setVideoExportRoute(route);

  expect(selectVideoExportRoute(store.getState())).toEqual(route);

  store.getState().setVideoExportRoute(null);
  expect(selectVideoExportRoute(store.getState())).toBeNull();
});

test("setVideoExportStatus updates the progress on the open wizard", () => {
  const store = createUiStore();
  store.getState().setVideoExport(videoExportValue());

  store.getState().setVideoExportStatus({ fraction: 0.4, kind: "previewing" });
  expect(selectVideoExportStatus(store.getState())).toEqual({ fraction: 0.4, kind: "previewing" });

  store.getState().setVideoExportStatus({ fraction: 0.8, kind: "recording", phase: "encoding" });
  expect(selectVideoExportStatus(store.getState())).toEqual({
    fraction: 0.8,
    kind: "recording",
    phase: "encoding",
  });
});

test("setVideoExportStep switches the active wizard step", () => {
  const store = createUiStore();
  store.getState().setVideoExport(videoExportValue());

  store.getState().setVideoExportStep("camera");
  expect(store.getState().videoExport?.step).toBe("camera");

  store.getState().setVideoExportStep("review");
  expect(store.getState().videoExport?.step).toBe("review");
});

test("the narrow video export setters are no-ops while the wizard is closed", () => {
  const store = createUiStore();

  store.getState().setVideoExportPlan(videoExportSchema.shape.plan.parse({ mode: "smart" }));
  store.getState().setVideoExportRoute(
    videoExportSchema.shape.route.parse({
      line: [
        [6, 45],
        [6.1, 45.1],
      ],
    }),
  );
  store.getState().setVideoExportStatus({ fraction: 0.5, kind: "previewing" });
  store.getState().setVideoExportStep("review");

  expect(store.getState().videoExport).toBeNull();
});

test("videoExportSchema rejects an unknown step", () => {
  expect(() =>
    videoExportSchema.parse({
      itineraryId: "itin-1",
      plan: { mode: "cinematic" },
      segmentId: null,
      status: { kind: "idle" },
      step: "encode",
    }),
  ).toThrow();
});

test("videoExportStatusSchema accepts the known recording phases and rejects others", () => {
  // The recording phase mirrors the map's VideoRecordingPhase; the tightened enum
  // accepts each known stage and rejects anything outside it.
  for (const phase of ["preparing", "recording", "encoding"] as const) {
    expect(videoExportStatusSchema.parse({ fraction: 0.5, kind: "recording", phase })).toEqual({
      fraction: 0.5,
      kind: "recording",
      phase,
    });
  }

  expect(() =>
    videoExportStatusSchema.parse({ fraction: 0.5, kind: "recording", phase: "muxing" }),
  ).toThrow();
});

test("setActiveZone stores the zone and null clears the panel binding", () => {
  const store = createUiStore();
  const zone = makeZone("zone-1");

  store.getState().setActiveZone(zone);
  expect(store.getState().activeZone?.id).toBe("zone-1");

  store.getState().setActiveZone(null);
  expect(store.getState().activeZone).toBeNull();
});

test("beginZoneEdit opens an empty create session for the zone in the given mode and level", () => {
  const store = createUiStore();

  store.getState().beginZoneEdit(zoneBegin({ level: "danger", mode: "circle", zoneId: "draft-1" }));

  const session = store.getState().zoneEditSession;
  expect(session?.zoneId).toBe("draft-1");
  expect(session?.intent).toBe("create");
  expect(session?.mode).toBe("circle");
  expect(session?.level).toBe("danger");
  // A create opens with no drawn shape until the first gesture.
  expect(session?.draft).toBeNull();
  expect(session?.past).toEqual([]);
  expect(session?.future).toEqual([]);
});

test("beginZoneEdit seeds the draft from the seed geometry on an edit session", () => {
  const store = createUiStore();
  const seed = polygonGeometry(6);

  store
    .getState()
    .beginZoneEdit(zoneBegin({ intent: "edit", seedGeometry: seed, zoneId: "zone-1" }));

  expect(store.getState().zoneEditSession?.draft).toEqual(seed);
});

test("beginZoneEdit clears a prior selection so the edit reads against the itinerary-wide emphasis", () => {
  const store = createUiStore();
  store.getState().select({ id: "seg-a", kind: "segment" });

  store.getState().beginZoneEdit(zoneBegin());

  expect(store.getState().selection).toBeNull();
});

test("selectActiveEditEngine reports a zone engine and selectBaseMapLocked is true while it is armed", () => {
  const store = createUiStore();
  expect(selectActiveEditEngine(store.getState())).toBeNull();
  expect(selectBaseMapLocked(store.getState())).toBe(false);

  store.getState().beginZoneEdit(zoneBegin({ zoneId: "zone-1" }));
  expect(selectActiveEditEngine(store.getState())).toEqual({ kind: "zone", zoneId: "zone-1" });
  expect(selectBaseMapLocked(store.getState())).toBe(true);

  store.getState().cancelZoneEdit();
  expect(selectActiveEditEngine(store.getState())).toBeNull();
  expect(selectBaseMapLocked(store.getState())).toBe(false);
});

test("commitZoneEdit and cancelZoneEdit both clear the active session", () => {
  const store = createUiStore();

  store.getState().beginZoneEdit(zoneBegin());
  store.getState().commitZoneEdit();
  expect(store.getState().zoneEditSession).toBeNull();

  store.getState().beginZoneEdit(zoneBegin());
  store.getState().cancelZoneEdit();
  expect(store.getState().zoneEditSession).toBeNull();
});

test("setZoneEditDraft replaces the draft without recording a history step", () => {
  const store = createUiStore();
  store.getState().beginZoneEdit(zoneBegin());

  store.getState().setZoneEditDraft(polygonGeometry(7));

  const session = store.getState().zoneEditSession;
  expect(session?.draft).toEqual(polygonGeometry(7));
  // No history entry: the direct setter is the undo/redo replay seam.
  expect(session?.past).toEqual([]);
});

test("setZoneEditDraft and the history actions are no-ops when no zone session is active", () => {
  const store = createUiStore();

  store.getState().setZoneEditDraft(polygonGeometry(6));
  store.getState().pushZoneDraft(polygonGeometry(6));
  store.getState().undoZoneDraft();
  store.getState().redoZoneDraft();

  expect(store.getState().zoneEditSession).toBeNull();
});

test("setZoneEditLevel recolors the session without touching the draft history", () => {
  const store = createUiStore();
  store.getState().beginZoneEdit(zoneBegin({ level: "info" }));
  store.getState().pushZoneDraft(polygonGeometry(6));
  store.getState().pushZoneDraft(polygonGeometry(7));

  store.getState().setZoneEditLevel("danger");

  const session = store.getState().zoneEditSession;
  expect(session?.level).toBe("danger");
  // The level is metadata, not geometry, so the history is unchanged: the one step the second
  // shape recorded.
  expect(session?.past).toEqual([
    { fields: null, geometry: polygonGeometry(6), mode: "polygon", source: null },
  ]);
});

test("beginZoneEdit carries a computed proposal's source onto the session, null for a hand-drawn create", () => {
  const store = createUiStore();
  const source: ZoneSource = {
    activity: "hiking-and-trail",
    kind: "isochrones",
    location: [6, 45],
    range: 600,
    range_type: "time",
  };

  store.getState().beginZoneEdit(zoneBegin({ source, zoneId: "draft-iso" }));
  expect(store.getState().zoneEditSession?.source).toEqual(source);

  // A hand-drawn create opens with no provenance.
  store.getState().beginZoneEdit(zoneBegin({ zoneId: "draft-hand" }));
  expect(store.getState().zoneEditSession?.source).toBeNull();
});

test("pushZoneDraft detaches the session source: a human reshape of a computed draft is one-way", () => {
  const store = createUiStore();
  const source: ZoneSource = {
    activity: "road-cycling",
    kind: "isochrones",
    location: [6, 45],
    range: 1200,
    range_type: "time",
  };
  store.getState().beginZoneEdit(zoneBegin({ source, zoneId: "draft-iso" }));

  // An interactive reshape (a draw / vertex drag funnels through pushZoneDraft)
  // clears the provenance, so the next save persists the drawn geojson.
  store.getState().pushZoneDraft(polygonGeometry(6));

  expect(store.getState().zoneEditSession?.source).toBeNull();
  expect(store.getState().zoneEditSession?.draft).toEqual(polygonGeometry(6));
});

test("setZoneEditDraft and undo/redo preserve the session source; only an interactive edit detaches", () => {
  const store = createUiStore();
  const source: ZoneSource = {
    activity: "hiking-and-trail",
    kind: "isochrones",
    location: [6, 45],
    range: 600,
    range_type: "time",
  };
  // Seed a computed edit with a real baseline so a push has a prior draft to record.
  store
    .getState()
    .beginZoneEdit(zoneBegin({ intent: "edit", seedGeometry: polygonGeometry(5), source }));

  // A programmatic re-seed (the undo/redo replay seam) keeps the provenance intact.
  store.getState().setZoneEditDraft(polygonGeometry(6));
  expect(store.getState().zoneEditSession?.source).toEqual(source);

  // Undo/redo walk the geometry history without touching provenance.
  store.getState().setZoneSavedGeometry(polygonGeometry(6));
  store.getState().undoZoneDraft();
  store.getState().redoZoneDraft();
  expect(store.getState().zoneEditSession?.source).toEqual(source);
});

test("resetZoneCreate seeds the whole create state so nothing carries over", () => {
  const store = createUiStore();

  store
    .getState()
    .resetZoneCreate({ inheritItinerary: true, method: "reachability", origin: [6, 45] });
  store.getState().setZoneOriginPicking(true);

  // A second entry into the create surface must not inherit the previous one's
  // method, origin, armed pick, or itinerary context.
  store.getState().resetZoneCreate({ inheritItinerary: false, method: "draw", origin: null });
  expect(store.getState().zoneCreateMethod).toBe("draw");
  expect(store.getState().zoneCreateOrigin).toBeNull();
  expect(store.getState().zoneOriginPicking).toBe(false);
  expect(store.getState().zoneCreateInheritsItinerary).toBe(false);
});

test("setZoneCreateMethod keeps an already-placed origin across a switch", () => {
  const store = createUiStore();

  store
    .getState()
    .resetZoneCreate({ inheritItinerary: false, method: "reachability", origin: [6, 45] });
  store.getState().setZoneCreateMethod("draw");
  store.getState().setZoneCreateMethod("reachability");

  expect(store.getState().zoneCreateOrigin).toEqual([6, 45]);
});

test("setZoneCreateOrigin disarms the pick, so a map pick is one-shot", () => {
  const store = createUiStore();

  store.getState().setZoneOriginPicking(true);
  expect(store.getState().zoneOriginPicking).toBe(true);

  store.getState().setZoneCreateOrigin([6, 45]);
  expect(store.getState().zoneCreateOrigin).toEqual([6, 45]);
  expect(store.getState().zoneOriginPicking).toBe(false);
});

test("selectZoneCreateSetup is true only while the zone surface is being set up", () => {
  const store = createUiStore();

  expect(selectZoneCreateSetup(store.getState())).toBe(false);

  store.getState().setOpenContent("zone");
  expect(selectZoneCreateSetup(store.getState())).toBe(true);

  // Arming the draw engine leaves the setup step, so the co-pilot comes back
  // alongside the panel's own draw fields.
  store.getState().beginZoneEdit({
    intent: "create",
    level: "info",
    mode: "circle",
    zoneId: "zone-1",
  });
  expect(selectZoneCreateSetup(store.getState())).toBe(false);

  store.getState().cancelZoneEdit();
  expect(selectZoneCreateSetup(store.getState())).toBe(true);

  // A bound zone is an edit, not a setup.
  store.getState().setActiveZone(makeZone("zone-1"));
  expect(selectZoneCreateSetup(store.getState())).toBe(false);
});

test("setZonePreview holds and clears the reachability overlay the zone panel paints", () => {
  const store = createUiStore();
  expect(store.getState().zonePreview).toBeNull();

  const preview = {
    activity: "hiking-and-trail",
    bands: [
      { geometry: polygonGeometry(6), value: 600 },
      { geometry: polygonGeometry(7), value: 1200 },
    ],
    level: "info" as const,
    origin: [6, 45] as [number, number],
    queryKey: "key",
  };
  store.getState().setZonePreview(preview);
  expect(store.getState().zonePreview).toEqual(preview);

  store.getState().setZonePreview(null);
  expect(store.getState().zonePreview).toBeNull();
});

test("zonePreviewQueryKey changes with the shape inputs and ignores the rest", () => {
  const base = {
    activity: "hiking-and-trail",
    location: [6, 45] as [number, number],
    ranges: [1800],
    rangeType: "time",
  };

  // Same shape inputs, same key: this is what lets a severity recolor repaint
  // without spending a metered upstream call.
  expect(zonePreviewQueryKey(base)).toBe(zonePreviewQueryKey({ ...base }));

  expect(zonePreviewQueryKey({ ...base, ranges: [3600] })).not.toBe(zonePreviewQueryKey(base));
  expect(zonePreviewQueryKey({ ...base, location: [7, 45] })).not.toBe(zonePreviewQueryKey(base));
  expect(zonePreviewQueryKey({ ...base, rangeType: "distance" })).not.toBe(
    zonePreviewQueryKey(base),
  );
  expect(zonePreviewQueryKey({ ...base, speed: 4.5 })).not.toBe(zonePreviewQueryKey(base));
});

test("pushZoneDraft moves the prior draft onto the past stack and clears redo", () => {
  const store = createUiStore();
  store.getState().beginZoneEdit(zoneBegin());

  store.getState().pushZoneDraft(polygonGeometry(6));
  store.getState().pushZoneDraft(polygonGeometry(7));

  const session = store.getState().zoneEditSession;
  expect(session?.draft).toEqual(polygonGeometry(7));
  // The first polygon is on the past stack, with the source it had (none: this is a hand-drawn
  // create). The empty draft a create opens on is no step: its first shape records none.
  expect(session?.past).toEqual([
    { fields: null, geometry: polygonGeometry(6), mode: "polygon", source: null },
  ]);
  expect(session?.future).toEqual([]);
});

test("undoZoneDraft exposes the previous draft and redoZoneDraft re-applies the undone one", () => {
  const store = createUiStore();
  store.getState().beginZoneEdit(zoneBegin());
  store.getState().pushZoneDraft(polygonGeometry(6));
  store.getState().pushZoneDraft(polygonGeometry(7));

  store.getState().undoZoneDraft();
  expect(store.getState().zoneEditSession?.draft).toEqual(polygonGeometry(6));

  store.getState().redoZoneDraft();
  expect(store.getState().zoneEditSession?.draft).toEqual(polygonGeometry(7));
});

test("undoZoneDraft keeps the first shape of a create: the empty draft it began at is no step", () => {
  const store = createUiStore();
  store.getState().beginZoneEdit(zoneBegin());
  store.getState().pushZoneDraft(polygonGeometry(6));

  store.getState().undoZoneDraft();

  // An undo back to no shape would leave a create with nothing to save and nothing to reshape.
  expect(store.getState().zoneEditSession?.draft).toEqual(polygonGeometry(6));
  expect(store.getState().zoneEditSession?.past).toEqual([]);
});

test("a fresh zone-draft push after an undo clears the redo stack", () => {
  const store = createUiStore();
  store.getState().beginZoneEdit(zoneBegin());
  store.getState().pushZoneDraft(polygonGeometry(6));
  store.getState().pushZoneDraft(polygonGeometry(7));
  store.getState().undoZoneDraft();

  store.getState().pushZoneDraft(polygonGeometry(8));

  const session = store.getState().zoneEditSession;
  expect(session?.draft).toEqual(polygonGeometry(8));
  expect(session?.future).toEqual([]);
});

test("beginZoneEdit seeds the dirty baseline so an edit opens clean and a create opens with no baseline", () => {
  const store = createUiStore();

  // An edit of a saved zone opens with the baseline = its seed geometry, so it is
  // NOT dirty until a reshape diverges (Save disabled on open).
  store.getState().beginZoneEdit(zoneBegin({ intent: "edit", seedGeometry: polygonGeometry(6) }));
  expect(store.getState().zoneEditSession?.savedGeometry).toEqual(polygonGeometry(6));
  expect(selectZoneEditDirty(store.getState())).toBe(false);

  // A fresh create opens with a null baseline (nothing persisted yet) and a null
  // draft, so it is not dirty until a shape is drawn.
  store.getState().cancelZoneEdit();
  store.getState().beginZoneEdit(zoneBegin({ intent: "create" }));
  expect(store.getState().zoneEditSession?.savedGeometry).toBeNull();
  expect(selectZoneEditDirty(store.getState())).toBe(false);
});

test("selectZoneEditDirty is false with no session and true once a fresh create draws a shape", () => {
  const store = createUiStore();

  // No session armed → never dirty.
  expect(selectZoneEditDirty(store.getState())).toBe(false);

  store.getState().beginZoneEdit(zoneBegin({ intent: "create" }));
  expect(selectZoneEditDirty(store.getState())).toBe(false);

  // The first drawn shape is the unsaved change a create's Save persists.
  store.getState().pushZoneDraft(polygonGeometry(6));
  expect(selectZoneEditDirty(store.getState())).toBe(true);
});

test("selectZoneEditDirty flips true on a reshape and false again when the draft returns to the baseline", () => {
  const store = createUiStore();
  store.getState().beginZoneEdit(zoneBegin({ intent: "edit", seedGeometry: polygonGeometry(6) }));

  // A reshape away from the saved baseline is dirty…
  store.getState().pushZoneDraft(polygonGeometry(7));
  expect(selectZoneEditDirty(store.getState())).toBe(true);

  // …and dragging the shape back to the exact saved geometry is clean again (the
  // compare is structural, not by reference, since the draft is a fresh object).
  store.getState().pushZoneDraft(polygonGeometry(6));
  expect(selectZoneEditDirty(store.getState())).toBe(false);
});

test("setZoneSavedGeometry advances the baseline so a just-persisted draft reads not-dirty", () => {
  const store = createUiStore();
  store.getState().beginZoneEdit(zoneBegin({ intent: "create" }));
  store.getState().pushZoneDraft(polygonGeometry(6));
  expect(selectZoneEditDirty(store.getState())).toBe(true);

  // After a save the commit tool advances the baseline to the persisted shape; the
  // session stays armed but Save disables until the next change.
  store.getState().setZoneSavedGeometry(polygonGeometry(6));
  expect(store.getState().zoneEditSession?.savedGeometry).toEqual(polygonGeometry(6));
  expect(selectZoneEditDirty(store.getState())).toBe(false);

  // A subsequent reshape is dirty against the new baseline.
  store.getState().pushZoneDraft(polygonGeometry(7));
  expect(selectZoneEditDirty(store.getState())).toBe(true);
});

test("rekeyZoneEditSession swaps the id and flips to an edit session, preserving the drawn shape and history", () => {
  const store = createUiStore();
  store.getState().beginZoneEdit(zoneBegin({ intent: "create", zoneId: "draft-1" }));
  store.getState().pushZoneDraft(polygonGeometry(6));
  store.getState().pushZoneDraft(polygonGeometry(7));

  store.getState().rekeyZoneEditSession("zone-real");

  const session = store.getState().zoneEditSession;
  // The id is the server's, the intent is now an edit (a reshape session)…
  expect(session?.zoneId).toBe("zone-real");
  expect(session?.intent).toBe("edit");
  // …and the drawn shape + its history are untouched (no engine churn).
  expect(session?.draft).toEqual(polygonGeometry(7));
  expect(session?.past).toEqual([
    { fields: null, geometry: polygonGeometry(6), mode: "polygon", source: null },
  ]);
});

test("rekeyZoneEditSession and setZoneSavedGeometry are no-ops when no zone session is active", () => {
  const store = createUiStore();

  store.getState().rekeyZoneEditSession("zone-real");
  store.getState().setZoneSavedGeometry(polygonGeometry(6));

  expect(store.getState().zoneEditSession).toBeNull();
});

test("a freehand edit baseline tracks dirtiness against its Polygon seed", () => {
  const store = createUiStore();
  // A freehand zone seed is the Polygon every zone mode draws, so the dirty baseline
  // tracks a reshape of it exactly like the area modes.
  const polygon6 = polygonGeometry(6);
  const polygon7 = polygonGeometry(7);
  store
    .getState()
    .beginZoneEdit(zoneBegin({ intent: "edit", mode: "freehand", seedGeometry: polygon6 }));

  // Opens clean against the saved shape…
  expect(selectZoneEditDirty(store.getState())).toBe(false);
  // …dirty once it is reshaped.
  store.getState().pushZoneDraft(polygon7);
  expect(selectZoneEditDirty(store.getState())).toBe(true);
});

test("zoneEditModeSchema is the closed area+freehand set and excludes point/select", () => {
  expect([...zoneEditModeSchema.options].sort()).toEqual(
    ["circle", "freehand", "polygon", "sector", "sensor"].sort(),
  );
  expect(zoneEditModeSchema.safeParse("point").success).toBe(false);
  expect(zoneEditModeSchema.safeParse("select").success).toBe(false);
});

test("zoneEditLevelSchema is the unchanged severity set with resolved (not success)", () => {
  expect([...zoneEditLevelSchema.options].sort()).toEqual(
    ["danger", "info", "resolved", "warning"].sort(),
  );
  expect(zoneEditLevelSchema.safeParse("success").success).toBe(false);
});

/**
 * draftFixture is a minimal editable itinerary draft the active-draft selector
 * tests seed onto a session: an activity scope and two empty entity lists, the
 * shape the draft setters accept.
 */
const draftFixture = (): ItineraryDraft => ({
  activityId: "act-1",
  segments: [],
  waypoints: [],
});

test("selectActiveDraftSession and selectActiveDraft resolve null when neither session holds a draft", () => {
  const store = createUiStore();
  expect(selectActiveDraftSession(store.getState())).toBeNull();
  expect(selectActiveDraft(store.getState())).toBeNull();

  // An open session with NO draft still resolves null: the draft slot, not the
  // open shell, is what the selectors key on.
  store.getState().openSuggest();
  store.getState().openImport("gpx");
  expect(selectActiveDraftSession(store.getState())).toBeNull();
  expect(selectActiveDraft(store.getState())).toBeNull();
});

test("selectActiveDraft resolves the import session's draft when the import shell holds one", () => {
  const store = createUiStore();
  store.getState().openImport("gpx");
  // A staged draft answers while its surface shows.
  store.getState().setOpenContent("import");
  const draft = draftFixture();
  store.getState().setImportDraft(draft);

  expect(selectActiveDraftSession(store.getState())).toBe(store.getState().importSession);
  expect(selectActiveDraft(store.getState())).toBe(draft);
});

test("selectActiveDraft resolves the suggest session's draft when only the suggest shell holds one", () => {
  const store = createUiStore();
  store.getState().openSuggest();
  // A staged draft answers while its surface shows.
  store.getState().setOpenContent("suggest");
  const draft = draftFixture();
  store.getState().setSuggestDraft(draft);

  expect(selectActiveDraftSession(store.getState())).toBe(store.getState().suggestSession);
  expect(selectActiveDraft(store.getState())).toBe(draft);
});

/**
 * candidateFixture builds a SuggestionCandidate for the given seed, with the full elevation and
 * analysis shape: the source a selected candidate's preview profile reads.
 */
const candidateFixture = (seed: number): SuggestionCandidate => ({
  analysis: {
    slopeInfo: [],
    speedInfo: [],
    surfaceInfo: [],
    trailDifficultyInfo: [],
    wayTypeInfo: [],
  },
  ascentMeters: 800,
  color: "#fa5252",
  descentMeters: 800,
  distanceMeters: 10000,
  durationSeconds: 3600,
  elevation: {
    altitudeMax: 2000,
    altitudeMin: 1000,
    ascent: 800,
    descent: 800,
    gradientMax: 12,
    gradientMin: -12,
  },
  geometry: {
    coordinates: [
      [6, 45],
      [6.1, 45.1],
    ],
    type: "LineString",
  },
  kept: false,
  seed,
  summary: `route ${seed}`,
});

test("selectSelectedSuggestionCandidate resolves the selected candidate when no draft is open", () => {
  const store = createUiStore();
  store.getState().openSuggest();
  store.getState().setSuggestionCandidates([candidateFixture(1), candidateFixture(2)], [1, 2]);
  store.getState().selectSuggestionCandidate(2);

  const selected = selectSelectedSuggestionCandidate(store.getState());
  expect(selected?.seed).toBe(2);
});

test("selectSelectedSuggestionCandidate resolves null when no candidate is selected or no shell is open", () => {
  const store = createUiStore();

  // No suggest shell open at all.
  expect(selectSelectedSuggestionCandidate(store.getState())).toBeNull();

  // Shell open with candidates but no selection.
  store.getState().openSuggest();
  store.getState().setSuggestionCandidates([candidateFixture(1)], [1]);
  expect(selectSelectedSuggestionCandidate(store.getState())).toBeNull();
});

test("selectSelectedSuggestionCandidate steps aside (returns null) once a draft is open", () => {
  const store = createUiStore();
  store.getState().openSuggest();
  store.getState().setOpenContent("suggest");
  store.getState().setSuggestionCandidates([candidateFixture(1)], [1]);
  store.getState().selectSuggestionCandidate(1);

  // With a selection but no draft, the candidate resolves.
  expect(selectSelectedSuggestionCandidate(store.getState())?.seed).toBe(1);

  // A started-from draft is the active draft and wins the view fallback, so the
  // candidate preview steps aside: the selector returns null even though the seed
  // is still selected.
  store.getState().setSuggestDraft(draftFixture());
  expect(selectSelectedSuggestionCandidate(store.getState())).toBeNull();
  expect(selectActiveDraft(store.getState())).not.toBeNull();
});

test("setSuggestionCandidates records exhausted, and the clearing default resets it", () => {
  const store = createUiStore();
  store.getState().openSuggest();

  // Seeded not-exhausted on open.
  expect(store.getState().suggestSession?.exhausted).toBe(false);

  // A short batch marks the session exhausted (the pool is spent for the current
  // constraints).
  store
    .getState()
    .setSuggestionCandidates([candidateFixture(1), candidateFixture(2)], [1, 2], true);
  expect(store.getState().suggestSession?.exhausted).toBe(true);

  // The clear-on-constraint-change path passes two empty lists with no exhausted
  // arg; the parameter defaults false, so the stale flag lifts in the same write.
  store.getState().setSuggestionCandidates([], []);
  expect(store.getState().suggestSession?.exhausted).toBe(false);
  expect(store.getState().suggestSession?.candidates).toEqual([]);
});

test("setSuggestionCandidates clears a previewed selection the new batch no longer contains", () => {
  const store = createUiStore();
  store.getState().openSuggest();
  store.getState().setSuggestionCandidates([candidateFixture(1), candidateFixture(2)], [1, 2]);
  store.getState().selectSuggestionCandidate(2);
  expect(store.getState().suggestSession?.selectedSeed).toBe(2);

  // A regenerate that reproduces the previewed seed (it was kept) keeps the preview.
  store.getState().setSuggestionCandidates([candidateFixture(2), candidateFixture(3)], [1, 2, 3]);
  expect(store.getState().suggestSession?.selectedSeed).toBe(2);

  // A regenerate that drops the previewed seed clears the now-dangling preview, so
  // the footer's "Start from" CTA and the elevation preview never point at a
  // candidate no longer shown.
  store
    .getState()
    .setSuggestionCandidates([candidateFixture(4), candidateFixture(5)], [1, 2, 3, 4, 5]);
  expect(store.getState().suggestSession?.selectedSeed).toBeNull();

  // The clear-on-constraint-change path (an empty list) also drops the selection.
  store.getState().selectSuggestionCandidate(4);
  store.getState().setSuggestionCandidates([], []);
  expect(store.getState().suggestSession?.selectedSeed).toBeNull();
});

test("the suggest commit-field setters seed empty/private on open and write onto the open session", () => {
  const store = createUiStore();
  store.getState().openSuggest();

  // openSuggest seeds the commit fields to match the import flow's defaults.
  expect(store.getState().suggestSession?.draft).toBeNull();
  expect(store.getState().suggestSession?.name).toBe("");
  expect(store.getState().suggestSession?.organizationId).toBeNull();
  expect(store.getState().suggestSession?.isPrivate).toBe(true);
  expect(store.getState().suggestSession?.collectionIds).toEqual([]);

  store.getState().setSuggestName("Wild Trail");
  store.getState().setSuggestOrganization("org-7");
  store.getState().setSuggestPrivate(false);
  store.getState().setSuggestCollections(["col-a", "col-b"]);

  expect(store.getState().suggestSession?.name).toBe("Wild Trail");
  expect(store.getState().suggestSession?.organizationId).toBe("org-7");
  expect(store.getState().suggestSession?.isPrivate).toBe(false);
  expect(store.getState().suggestSession?.collectionIds).toEqual(["col-a", "col-b"]);
});

test("the suggest commit-field setters are no-ops while the suggest shell is closed", () => {
  const store = createUiStore();

  store.getState().setSuggestName("Wild Trail");
  store.getState().setSuggestOrganization("org-7");
  store.getState().setSuggestPrivate(false);
  store.getState().setSuggestCollections(["col-a"]);
  store.getState().setSuggestDraft(draftFixture());

  // A late field write never resurrects a closed shell, mirroring the other narrow
  // suggest setters.
  expect(store.getState().suggestSession).toBeNull();
});

test("the studio UI store exposes its full state + action surface as one merged key set", () => {
  // The store is the single mutation surface the tool bus reaches through
  // ctx.ui, so its exact key set IS the public contract: every state field and
  // every action must be present, none renamed and none dropped. The list is
  // written out in full (not snapshotted) so a key vanishing or being renamed
  // fails here against an explicit expectation a reader can audit.
  expect(Object.keys(createUiStore().getState()).sort()).toEqual([
    "acknowledgeRouteHazards",
    "activeCollectionId",
    "activeEnrichments",
    "activeItinerary",
    "activeOverlay",
    "activeOverlayCategorySlug",
    "activePoiGroups",
    "activeZone",
    "adoptCreatedSegment",
    "adoptCreatedWaypoint",
    "agentClearEditLocks",
    "agentDriving",
    "agentEditLocks",
    "agentHandoff",
    "agentLockEntity",
    "beginSegmentEdit",
    "beginWaypointEdit",
    "beginZoneEdit",
    "beginZonePreviewRequest",
    "bumpEditDirtyTick",
    "bumpPoiFilterNotice",
    "cancelSegmentEdit",
    "cancelWaypointEdit",
    "cancelZoneEdit",
    "closeImport",
    "closeSuggest",
    "collabApplyLockSnapshot",
    "collabApplyPresenceSnapshot",
    "collabByResource",
    "collabClearLock",
    "collabClearPeerDraft",
    "collabPeerJoin",
    "collabPeerLeave",
    "collabReset",
    "collabSetLock",
    "collabSetPeerDraft",
    "collabSetPeerSelection",
    "collabSetPeerZoneDraft",
    "collectionToEdit",
    "collectionsTarget",
    "commitSegmentEdit",
    "commitWaypointEdit",
    "commitZoneEdit",
    "contextMenu",
    "directionsTarget",
    "editDirtyTick",
    "editorReservation",
    "embed",
    "embedContent",
    "exportTarget",
    "geolocatePromptOpen",
    "hoveredEntity",
    "importSession",
    "itineraryDuplicate",
    "itineraryFormUnsaved",
    "locating",
    "mapAlert",
    "markSegmentDraftSaved",
    "markWaypointDraftSaved",
    "moveWaypoint",
    "openContent",
    "openImport",
    "openModal",
    "openPanel",
    "openSuggest",
    "overlayTimestamp",
    "poiFilterNoticeNonce",
    "profilePace",
    "profileSheetSnap",
    "pushSegmentDraft",
    "pushWaypointDraft",
    "pushZoneDraft",
    "recolorSegment",
    "recolorSegmentEditLive",
    "recolorWaypoint",
    "redoSegmentDraft",
    "redoWaypointDraft",
    "redoZoneDraft",
    "rekeyZoneEditSession",
    "releaseEditor",
    "removeActiveDraftSegment",
    "removeImportDraftSegment",
    "removeSegment",
    "removeWaypoint",
    "renameActiveItinerary",
    "renameSegment",
    "renameWaypoint",
    "reserveEditor",
    "resetZoneCreate",
    "roadAccessDialog",
    "searchQuery",
    "searchViewportScope",
    "segmentEditSession",
    "segmentGroupEdit",
    "segmentSplitPick",
    "segmentViaPrompt",
    "select",
    "selectSuggestionCandidate",
    "selection",
    "setActiveCollectionId",
    "setActiveDraft",
    "setActiveDraftSegmentSpeed",
    "setActiveItinerary",
    "setActiveOverlay",
    "setActiveOverlayCategorySlug",
    "setActiveZone",
    "setAgentDriving",
    "setAgentHandoff",
    "setAllPoiGroups",
    "setCollectionToEdit",
    "setCollectionsTarget",
    "setContextMenu",
    "setDirections",
    "setEmbed",
    "setEmbedContent",
    "setEnrichment",
    "setExportTarget",
    "setFormUnsaved",
    "setGeolocatePromptOpen",
    "setHoveredEntity",
    "setImportActivity",
    "setImportCollections",
    "setImportDraft",
    "setImportDraftSegmentSpeed",
    "setImportFile",
    "setImportGranularity",
    "setImportName",
    "setImportOrganization",
    "setImportPreview",
    "setImportPrivate",
    "setImportProvider",
    "setImportStatus",
    "setItineraryDuplicate",
    "setLocating",
    "setMapAlert",
    "setOpenContent",
    "setOpenModal",
    "setOpenPanel",
    "setOverlayTimestamp",
    "setPoiGroup",
    "setPoiGroups",
    "setProfilePace",
    "setProfileSheetSnap",
    "setRoadAccessDialog",
    "setSearchQuery",
    "setSearchViewportScope",
    "setSegmentEditDraft",
    "setSegmentEditLiveDraft",
    "setSegmentEditLiveSegment",
    "setSegmentGeometry",
    "setSegmentGroupEdit",
    "setSegmentSpeed",
    "setSegmentSplitPick",
    "setSegmentViaPrompt",
    "setShare",
    "setStreetview",
    "setSuggestActivity",
    "setSuggestAgentSelected",
    "setSuggestAscent",
    "setSuggestCollections",
    "setSuggestDistance",
    "setSuggestDraft",
    "setSuggestEnd",
    "setSuggestName",
    "setSuggestOrganization",
    "setSuggestPicking",
    "setSuggestPrivate",
    "setSuggestRouteType",
    "setSuggestSpeed",
    "setSuggestStart",
    "setSuggestTargetSegment",
    "setSuggestionCandidates",
    "setSuggestionStatus",
    "setTerrain",
    "setTerrainVariant",
    "setVideoExport",
    "setVideoExportActivityGlyph",
    "setVideoExportPlan",
    "setVideoExportProfile",
    "setVideoExportProfileSource",
    "setVideoExportRoute",
    "setVideoExportStatus",
    "setVideoExportStep",
    "setWaypointDetails",
    "setWaypointDetailsDialog",
    "setWaypointDraftColor",
    "setWaypointDraftIcon",
    "setWaypointDraftName",
    "setWaypointDraftPosition",
    "setWaypointIcon",
    "setZoneCreateMethod",
    "setZoneCreateOrigin",
    "setZoneCreatePickedLevel",
    "setZoneEditDraft",
    "setZoneEditLevel",
    "setZoneEditLiveDraft",
    "setZoneEditName",
    "setZoneEditOrganization",
    "setZoneFormUnsaved",
    "setZoneOriginPicking",
    "setZonePreview",
    "setZoneSavedGeometry",
    "share",
    "stageImportDraft",
    "stageSuggestDraft",
    "streetview",
    "suggestSession",
    "terrain",
    "terrainVariant",
    "toggleSuggestionKeep",
    "undoSegmentDraft",
    "undoWaypointDraft",
    "undoZoneDraft",
    "videoExport",
    "waypointDetailsDialog",
    "waypointDetailsUnsaved",
    "waypointEditSession",
    "zoneCreateInheritsItinerary",
    "zoneCreateMethod",
    "zoneCreateOrigin",
    "zoneCreatePickedLevel",
    "zoneCreateSerial",
    "zoneEditSession",
    "zoneFormUnsaved",
    "zoneOriginPicking",
    "zonePreview",
    "zonePreviewSerial",
  ]);
});
