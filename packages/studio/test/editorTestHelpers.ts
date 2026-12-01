import { type Mock, vi } from "vite-plus/test";

import type {
  CategoryActivities,
  ItinerarySegment,
  ItineraryWaypoint,
  ItineraryWithDetails,
  Mountaya,
} from "@mountaya/client";
import type { MapClient } from "@mountaya/elements/editor";
import { activityCatalog, createMapClientSpy } from "@mountaya/elements/testing";

import { createUiStore } from "../src/chrome/stores/uiStore.js";
import type { StudioCache } from "../src/data/rules/cache.js";
import { restStudioPersistence } from "../src/data/rules/persistence.js";
import { inertStudioSaveFile } from "../src/seams/rules/saveFile.js";
import {
  type FakeStudioCache,
  type FakeViewer,
  fakeStudioCache,
  fakeViewer,
} from "../src/testing/studio.js";
import type { StudioCapability } from "../src/viewer/rules/capabilities.js";
import type {
  CollabEntityRef,
  CollabSeam,
  StudioApi,
  StudioToolContext,
} from "../src/viewer/rules/context.js";
import type { StudioScopeSeam } from "../src/viewer/rules/scope.js";
import { dataClientStub } from "./dataTestHelpers.js";

/**
 * collabSeamSpy builds a ctx.collab whose acquireLock resolves to the given outcome
 * and whose releaseLock/clearDraft are spies, so a test drives the lock-aware
 * editBegin / editPropose / commit / cancel lifecycle without a live collaboration
 * session. Defaults to granting the lock, since most tests care about what happens
 * AFTER the claim; pass `{ acquired: false, holderId }` to exercise contention.
 */
export const collabSeamSpy = (
  outcome: { acquired: boolean; holderId?: string } = { acquired: true },
): CollabSeam => ({
  acquireLock: vi.fn(async (_entity: CollabEntityRef) => outcome),
  clearDraft: vi.fn((_entity: CollabEntityRef) => {}),
  releaseLock: vi.fn(async (_entity: CollabEntityRef) => {}),
});

const makeSegment = (id: string): ItinerarySegment => ({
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
  geojson: {
    coordinates: [
      [6, 45],
      [6.01, 45],
    ],
    type: "LineString",
  },
  gradient_max: null,
  gradient_min: null,
  group_id: null,
  id,
  itinerary_id: "itin-1",
  mode: "directions",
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

const makeWaypoint = (id: string, position: number): ItineraryWaypoint => ({
  // The enrichment fields in their absent states. These helpers exist to give a
  // waypoint an id and a position; what it says about the place is another
  // test's subject.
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
  mode: "poi",
  name: id,
  position,
  properties: null,
  revision: 1,
  timing: null,
});

/**
 * makeItinerary builds an unpublished draft with segments [seg-a, seg-b] and
 * waypoints [wp-a(0), wp-b(1)], ungrouped.
 */
export const makeItinerary = (): ItineraryWithDetails => ({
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
  segments: [makeSegment("seg-a"), makeSegment("seg-b")],
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [makeWaypoint("wp-a", 0), makeWaypoint("wp-b", 1)],
});

/**
 * directionsCatalog is the activity catalog the editPropose handlers read from
 * the query cache to resolve the itinerary's activity slug + prove it routes.
 * The single entry's id matches makeItinerary's activity_id so activityForId
 * finds it; directions:true makes defaultEngineForActivity return "directions",
 * the gate the segment propose tool checks.
 */
export const directionsCatalog = activityCatalog([{ id: "activity-1", slug: "hiking-and-trail" }]);

/**
 * linestringCatalog is the same catalog for an activity with no road network under it:
 * backcountry skiing routes through nothing, so its lines are drawn rather than solved
 * and defaultEngineForActivity answers "linestring".
 */
export const linestringCatalog = activityCatalog([
  { analysis: false, directions: false, id: "activity-1", slug: "backcountry-skiing" },
]);

/**
 * cacheWithCatalog seeds the activity catalog so the editPropose handlers resolve the
 * itinerary's activity (the itinerary carries only the immutable activity_id). Every other
 * resource reads undefined, the empty-cache floor.
 */
export const cacheWithCatalog = (catalog: CategoryActivities[]): FakeStudioCache => {
  const cache = fakeStudioCache();
  cache.seed({ kind: "activities" }, catalog);

  return cache;
};

/**
 * dataSpies are the Data-API operations the editor tools call, as spies a test drives.
 *
 * The editor reaches `client.data.directions(…)` and `client.data.analyzeGeometry(…)`
 * directly, so the seam a test controls is the client it hands to the bus, not a module. A
 * mock that intercepts by NAME goes on passing after the name it referred to is gone, and the
 * tool underneath then issues a real request with nothing to show for it.
 */
export const dataSpies: { analyzeGeometry: Mock; directions: Mock } = {
  analyzeGeometry: vi.fn(),
  directions: vi.fn(),
};

/**
 * dataStub is the client the editor tools run through: {@link dataSpies} behind the published
 * operation names, so the route-preview tool's "has data-api" guard passes and a test asserts on
 * the input the tool actually sent.
 *
 * One client, not one per surface. The REST half is never reached (those calls are module-level
 * stubs), so a single stub carries the whole seam, which is also what the real context carries.
 */
export const dataStub: Mountaya = dataClientStub(dataSpies);

/**
 * makeApiCtx wires a ctx with the persistence + data seam (the one stub client, a recording
 * cache) and a spying map client, so the editor tools run their write-through and map-command
 * paths.
 */
export const makeApiCtx = (
  capabilities: StudioCapability[],
  cache: StudioCache,
  overrides: { api?: Partial<StudioApi>; viewer?: FakeViewer; map?: MapClient } = {},
): StudioToolContext => ({
  api: {
    cache,
    client: dataStub,
    // REST over the stub client, which is what `MountayaStudioHost` resolves an unset
    // `data.persistence` to. So every `apiSpies.*` assertion below still reads the wire call and
    // its `(client, id, params)` tuple: the seam is proved to be a pass-through by the
    // expectations a direct call would meet.
    persistence: restStudioPersistence(dataStub),
    ...overrides.api,
  },
  capabilities: new Set(capabilities),
  map: overrides.map ?? createMapClientSpy(vi.fn),
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: overrides.viewer ?? fakeViewer(),
});

/**
 * LAPSED_ORGANIZATION_ID is an organization whose agreement does not include Map Studio, under
 * {@link hostWriteScope}.
 */
export const LAPSED_ORGANIZATION_ID = "org-lapsed";

/**
 * hostWriteScope is the scope seam of a host whose personal space (an absent or null id) holds
 * itineraries and collections and no zone, and whose {@link LAPSED_ORGANIZATION_ID} takes no
 * write at all. Every other organization takes every write.
 */
export const hostWriteScope: StudioScopeSeam = {
  isPersonalScope: (organizationId) => organizationId === null || organizationId === undefined,
  writeRefusal: (resource, organizationId) => {
    if (organizationId === null || organizationId === undefined) {
      return resource === "zone" ? "personal" : null;
    }

    return organizationId === LAPSED_ORGANIZATION_ID ? "agreement" : null;
  },
};
