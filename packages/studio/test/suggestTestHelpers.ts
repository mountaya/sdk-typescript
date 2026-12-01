import type { LineString } from "geojson";
import { type Mock, vi } from "vite-plus/test";

import type {
  CategoryActivities,
  DataSchema,
  ItineraryWithDetails,
  Mountaya,
} from "@mountaya/client";
import type { MapClient } from "@mountaya/elements/editor";
import { activityCatalog } from "@mountaya/elements/testing";

import { createUiStore } from "../src/chrome/stores/uiStore.js";
import { restStudioPersistence } from "../src/data/rules/persistence.js";
import { routedSegmentToDraft } from "../src/itinerary/rules/import.js";
import { inertStudioSaveFile } from "../src/seams/rules/saveFile.js";
import {
  type FakeStudioBus,
  type FakeStudioCache,
  fakeStudioCache,
  fakeViewer,
} from "../src/testing/studio.js";
import type { StudioCapability } from "../src/viewer/rules/capabilities.js";
import type { StudioApi, StudioToolContext } from "../src/viewer/rules/context.js";
import type { StudioUrlSeam } from "../src/viewer/rules/url.js";
import { dataClientStub } from "./dataTestHelpers.js";

const line = (offset: number): LineString => ({
  coordinates: [
    [offset, offset],
    [offset + 1, offset + 1],
  ],
  type: "LineString",
});

/**
 * line3d is the 2-point routed line a directions call echoes, carrying a 3rd
 * (elevation) ordinate on each vertex: the shape startFrom routes a 2D candidate
 * into, and the shape a candidate that ALREADY carries elevation matches so
 * startFrom uses it directly with no routing call.
 */
export const line3d = (offset: number): LineString => ({
  coordinates: [
    [offset, offset, 1000],
    [offset + 1, offset + 1, 1200],
  ],
  type: "LineString",
});

/**
 * directionsResult is the wire DirectionsResult the directions spy echoes for a
 * routed 2D candidate: one route carrying a 3D line + distance/duration. The
 * elevation + analysis blocks are minimal: startFrom reads only the geometry +
 * metrics off it (the routedSegmentToDraft base), not the live-recomputed profile.
 */
export const directionsResult = (
  distance: number,
  duration: number,
): DataSchema.DirectionsResult => ({
  routes: [
    {
      analysis: {
        advisories: {
          restrictedAccess: false,
          roadAccessInfo: [],
          tollway: false,
          tollwayInfo: [],
        },
        elevation: {
          altitude: { max: 1200, min: 1000 },
          ascent: 200,
          descent: 0,
          gradient: { max: 10, min: 0 },
        },
        elevations: [],
        slopeInfo: [],
        speedInfo: [],
        surfaceInfo: [],
        trailDifficultyInfo: [],
        wayTypeInfo: [],
      },
      avoidance: "NOT_REQUESTED",
      distance,
      duration,
      elevation: {
        altitude: { max: 1200, min: 1000 },
        ascent: 200,
        descent: 0,
        gradient: { max: 10, min: 0 },
      },
      geometry: line3d(0),
      steps: [],
      summary: "Routed",
    },
  ],
});

/**
 * routeFixture is one wire SuggestionRoute for the seed it carries. The elevation
 * summary's ascent/descent project onto the candidate; the analysis arrays and the
 * full elevation range are not seeded into the candidate, so they are minimal here.
 */
export const routeFixture = (seed: number): DataSchema.SuggestionRoute => ({
  analysis: {
    advisories: {
      restrictedAccess: false,
      roadAccessInfo: [],
      tollway: false,
      tollwayInfo: [],
    },
    elevation: {
      altitude: { max: 2000, min: 1000 },
      ascent: 0,
      descent: 0,
      gradient: { max: 0, min: 0 },
    },
    elevations: [],
    slopeInfo: [],
    speedInfo: [],
    surfaceInfo: [],
    trailDifficultyInfo: [],
    wayTypeInfo: [],
  },
  distance: 10000 + seed,
  duration: 7200 + seed,
  elevation: {
    altitude: { max: 2000, min: 1000 },
    ascent: 800,
    descent: 800,
    gradient: { max: 12, min: -12 },
  },
  geometry: line(seed),
  seed,
  steps: [],
  summary: `Route ${seed}`,
});

export const suggestionsResult = (seeds: number[]): DataSchema.SuggestionsResult => ({
  routes: seeds.map((seed) => routeFixture(seed)),
});

/**
 * catalogFixture is the one-category, one-activity catalog the generate handler reads
 * from the query cache: the activity id the session points at maps to the REST slug
 * `hiking-and-trail`, which toDataActivity turns into the Data-API enum.
 */
export const catalogFixture = (): CategoryActivities[] =>
  activityCatalog([{ id: "act-hike", slug: "hiking-and-trail" }], "cat-foot");

/**
 * createdItineraryFixture is the itinerary the confirmItineraryImport spy echoes for
 * the commit tests: empty segment/waypoint lists, the activity the suggest session
 * carried. The commit sets it active and seeds its detail cache.
 *
 * It is a fully typed literal rather than a narrowed shape, because the store and the
 * query cache both take it as an ItineraryWithDetails: a partial one would type-check
 * behind a cast and then hand every downstream reader a value missing fields the wire
 * always carries. The values say what a freshly created itinerary is: an unpublished
 * draft with nothing published behind it and no groups.
 */
export const createdItineraryFixture = (): ItineraryWithDetails => ({
  activity_id: "act-hike",
  ascent: null,
  count: { groups: 0, segments: 0, waypoints: 0 },
  created_at: new Date("2026-01-01T00:00:00.000Z"),
  created_by: { id: "user-1" },
  description: null,
  distance: null,
  groups: [],
  has_unpublished_changes: false,
  id: "itin-new",
  is_private: true,
  is_verified: false,
  name: "Wild Trail",
  organization_id: "org-7",
  published_at: null,
  revision: 1,
  etag: '"d1"',
  segments: [],
  status: "draft",
  updated_at: new Date("2026-01-01T00:00:00.000Z"),
  waypoints: [],
});

interface SpyApi {
  api: StudioApi;
  cache: FakeStudioCache;
  /** The one client the ctx carries, so a case can hand it to a builder directly. */
  client: Mountaya;
}

/**
 * suggestDataSpies are the two Data-API operations the suggest flow calls: `suggestions`
 * for the candidate set, and `directions` for the route a chosen candidate commits as.
 *
 * Module-level rather than built per {@link makeApi} call, because a test arranges the
 * response before it builds the seam. They are the seam itself: the tools reach
 * `client.data.suggestions(…)`, so a test controls the client it hands to the bus rather
 * than mocking a module. A `vi.mock` intercepting a wrapper by name goes on passing after the
 * wrapper is gone, and the handler underneath would then issue a real request.
 *
 * Reset them in a `beforeEach`; nothing here does it, because a helper that reset shared
 * state on import would do it once for a whole file.
 */
export const suggestDataSpies: { directions: Mock; suggestions: Mock } = {
  directions: vi.fn(),
  suggestions: vi.fn(),
};

/**
 * makeApi wires an api seam whose client is the suggestions + directions seam the generate +
 * startFrom tools run through, and whose cache serves the activity catalog. The cache records
 * what it was told, so the commit test asserts the detail seed and the listing eviction.
 */
export const makeApi = (catalog: CategoryActivities[] | undefined): SpyApi => {
  const client = dataClientStub(suggestDataSpies);
  const cache = fakeStudioCache();
  if (catalog) {
    cache.seed({ kind: "activities" }, catalog);
  }

  return {
    api: { cache, client, persistence: restStudioPersistence(client) },
    cache,
    client,
  };
};

export const makeCtx = (
  options: {
    api?: StudioApi;
    capabilities?: StudioCapability[];
    map?: MapClient | null;
    url?: StudioUrlSeam;
  } = {},
): StudioToolContext => ({
  api: options.api,
  capabilities: new Set(options.capabilities ?? ["authenticated", "editor"]),
  map: options.map ?? null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  url: options.url,
  viewer: fakeViewer(),
});

/** openSession opens a fresh suggest session and seeds the minimum to generate. */
export const openSession = async (bus: FakeStudioBus, ctx: StudioToolContext): Promise<void> => {
  await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});
  await bus.dispatch(ctx, "studio.itinerary.suggest.setActivity", { activityId: "act-hike" });
  await bus.dispatch(ctx, "studio.itinerary.suggest.setDistance", { distanceMeters: 20000 });
  await bus.dispatch(ctx, "studio.itinerary.suggest.setStart", { lngLat: [6.86, 45.83] });
};

/**
 * primeStartFrom opens a session, generates, and selects a candidate: the common
 * arrange the startFrom tests share. The caller wires the directions spy per test
 * (a 2D candidate routes through it; a candidate seeded 3D does not).
 */
export const primeStartFrom = async (bus: FakeStudioBus, ctx: StudioToolContext): Promise<void> => {
  await openSession(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});
  await bus.dispatch(ctx, "studio.itinerary.suggest.select", { seed: 3 });
};

/**
 * seedCommitSession opens a suggest session and seeds a committable draft + name on
 * it: a single routed directions segment built the way the UI builds one
 * (routedSegmentToDraft), under the session's activity. The caller wires the
 * confirmItineraryImport spy per test.
 */
export const seedCommitSession = (
  ctx: StudioToolContext,
  options: { name?: string } = {},
): void => {
  const ui = ctx.ui.getState();
  ui.openSuggest();
  ui.setSuggestActivity("act-hike");
  ui.setSuggestDraft(
    routedSegmentToDraft({
      activityId: "act-hike",
      analysis: null,
      color: "#1c7ed6",
      distanceMeters: 12000,
      durationSeconds: 5400,
      elevation: null,
      name: "First Leg",
      routedGeometry: {
        coordinates: [
          [6.86, 45.83],
          [6.9, 45.86],
        ],
        type: "LineString",
      },
      vias: [
        [6.86, 45.83],
        [6.9, 45.86],
      ],
    }),
  );
  ui.setSuggestName(options.name ?? "Wild Trail");
};
