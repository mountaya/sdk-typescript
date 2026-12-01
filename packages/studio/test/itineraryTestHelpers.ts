import { vi } from "vite-plus/test";

import type { ItinerarySegment, ItineraryWaypoint, ItineraryWithDetails } from "@mountaya/client";
import type { MapClient, MapViewport } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";

import { createUiStore } from "../src/chrome/stores/uiStore.js";
import type { StudioCache } from "../src/data/rules/cache.js";
import { restStudioPersistence } from "../src/data/rules/persistence.js";
import { inertStudioSaveFile } from "../src/seams/rules/saveFile.js";
import { type FakeStudioBus, type FakeViewer, fakeViewer } from "../src/testing/studio.js";
import type { StudioCapability } from "../src/viewer/rules/capabilities.js";
import type { StudioToolContext } from "../src/viewer/rules/context.js";
import { fakeStudioClient } from "./clientTestHelpers.js";

/**
 * fakeMapClient returns a MapClient whose commands are spies, so tool tests can
 * assert which camera/layer commands a handler issued without a real map. The
 * viewport is seeded with a stable camera so its return type is satisfied.
 */
export const fakeMapClient = (): MapClient =>
  createMapClientSpy(vi.fn, {
    getViewport: (): MapViewport => ({ center: [6.88, 45.85], zoom: 11 }),
  });

export const makeSegment = (id: string): ItinerarySegment => ({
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

export const makeCtx = (capabilities: StudioCapability[]): StudioToolContext => ({
  capabilities: new Set(capabilities),
  map: fakeMapClient(),
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

/**
 * openImportDraft puts an import draft in the editor, so a test can drive the
 * persisted-itinerary-only guard the chain, group, publish, and duplicate verbs run
 * (guardNoActiveDraft). The draft is deliberately empty: the guard reads only whether
 * one is open, never what it holds, so a fixture with entities would suggest the
 * refusal depends on them.
 *
 * It shows the import surface as well: a draft answers for the editor only while its surface
 * shows, so one seeded behind no surface is a draft the guard does not see.
 */
export const openImportDraft = (ctx: StudioToolContext): void => {
  ctx.ui.getState().openImport("gpx");
  ctx.ui.getState().setImportDraft({ activityId: null, segments: [], waypoints: [] });
  ctx.ui.getState().setOpenContent("import");
};

/**
 * makeApiCtx is a ctx wired with the persistence seam: a real-ish REST config and a recording
 * cache, so the persisting tools (rename, delete) run their write-then-invalidate path. The
 * config's baseUrl is unused because the REST fns are stubbed.
 */
export const makeApiCtx = (
  capabilities: StudioCapability[],
  cache: StudioCache,
  overrides: { viewer?: FakeViewer } = {},
): StudioToolContext => ({
  api: {
    cache,
    client: fakeStudioClient(),
    // REST over the stub client, which is what `MountayaStudioHost` resolves an unset
    // `data.persistence` to: every `toHaveBeenCalledWith(client, ...)` assertion downstream
    // still reads the wire call, so the seam is pinned as a pass-through by the expectations
    // a direct call would meet.
    persistence: restStudioPersistence(fakeStudioClient()),
  },
  capabilities: new Set(capabilities),
  map: fakeMapClient(),
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: overrides.viewer ?? fakeViewer(),
});

/**
 * directionsCatalog is a one-activity catalog whose single activity is
 * directions-routable, keyed at activitiesQueryKey so the post-create arm can
 * resolve "activity-route" to a directions engine. The itinerary's activity_id is
 * set to this id below so the arm fires.
 */
export const directionsCatalog = [
  {
    children: [
      {
        capabilities: { analysis: true, default_speed: 5, directions: true, linestring: true },
        id: "activity-route",
        locales: {
          de: null,
          en: { name: "Hiking" },
          es: null,
          fr: null,
          it: null,
          ja: null,
          zh: null,
        },
        slug: "hiking-and-trail",
      },
    ],
    id: "category-foot",
    locales: {
      de: null,
      en: { name: "On foot" },
      es: null,
      fr: null,
      it: null,
      ja: null,
      zh: null,
    },
    slug: "byfoot",
  },
];

/**
 * makeDirectionsItinerary builds an itinerary whose first segment is a directions
 * segment: its geometry is the canonical GeometryCollection of the routed
 * LineString plus the via MultiPoint, so extractVias yields the editable handles the
 * post-create arm seeds from. The activity is the directions-routable one in
 * directionsCatalog so the arm fires.
 */
export const makeDirectionsItinerary = (): ItineraryWithDetails => ({
  ...makeItinerary(),
  activity_id: "activity-route",
  id: "itin-armed",
  segments: [
    {
      ...makeSegment("seg-a"),
      geojson: {
        geometries: [
          {
            coordinates: [
              [6, 45],
              [6.02, 45.02],
            ],
            type: "LineString",
          },
          {
            coordinates: [
              [6, 45],
              [6.02, 45.02],
            ],
            type: "MultiPoint",
          },
        ],
        type: "GeometryCollection",
      },
      mode: "directions",
    },
    makeSegment("seg-b"),
  ],
});

/**
 * armCtx wires a ctx with the persistence seam (the caller's cache holds the itinerary + the
 * catalog), the bus the arm fire-and-forgets editBegin through, and the map seam. The cache is
 * the caller's so the test can drive a second activate pass against the same resolved
 * itinerary.
 */
export const armCtx = (bus: FakeStudioBus, cache: StudioCache): StudioToolContext => {
  return {
    api: {
      cache,
      client: fakeStudioClient(),
      // REST over the stub client, which is what `MountayaStudioHost` resolves an unset
      // `data.persistence` to: every `toHaveBeenCalledWith(client, ...)` assertion downstream
      // still reads the wire call, so the seam is pinned as a pass-through by the expectations
      // a direct call would meet.
      persistence: restStudioPersistence(fakeStudioClient()),
    },
    bus,
    // The real signed-in studio grant: activate is "embedding"-capable and the arm's
    // editBegin is "editor"-gated, so the ctx holds all three a signed-in studio does.
    capabilities: new Set(["authenticated", "editor", "embedding"]),
    map: fakeMapClient(),
    saveFile: inertStudioSaveFile,
    ui: createUiStore(),
    viewer: fakeViewer(),
  };
};
