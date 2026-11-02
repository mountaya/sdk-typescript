import type { LineString, MultiPoint } from "geojson";

import type {
  CategoryActivities,
  ItineraryImportPreview,
  ItineraryWithDetails,
} from "@mountaya/client";
import type { MapClient } from "@mountaya/elements/editor";

import { createUiStore } from "../src/chrome/stores/uiStore.js";
import { restStudioPersistence } from "../src/data/rules/persistence.js";
import { inertStudioSaveFile } from "../src/seams/rules/saveFile.js";
import { type FakeStudioCache, fakeStudioCache, fakeViewer } from "../src/testing/studio.js";
import type { StudioCapability } from "../src/viewer/rules/capabilities.js";
import type { StudioApi, StudioToolContext } from "../src/viewer/rules/context.js";
import type { StudioUrlSeam } from "../src/viewer/rules/url.js";
import { fakeStudioClient } from "./clientTestHelpers.js";

const routedLine: LineString = {
  coordinates: [
    [0, 0],
    [1, 1],
  ],
  type: "LineString",
};
const vias: MultiPoint = {
  coordinates: [
    [0, 0],
    [1, 1],
  ],
  type: "MultiPoint",
};
const freehandLine: LineString = {
  coordinates: [
    [10, 10],
    [11, 11],
  ],
  type: "LineString",
};

/**
 * trackFile is a picked file an import previews, the one input a preview takes. A name of its
 * own tells two picks apart where a case needs to.
 */
export const trackFile = (name = "track.gpx"): File =>
  new File(["<gpx/>"], name, { type: "application/gpx+xml" });

/**
 * previewFixture is a two-segment preview: segment 0 carries both candidates
 * (toggleable), segment 1 carries only a linestring (the activity could not
 * route). A test asserts the draft seeded from it and the toggle guard.
 */
export const previewFixture = (): ItineraryImportPreview => ({
  activity_id: "act-1",
  name: "Imported loop",
  segments: [
    {
      color: "#1c7ed6",
      directions: {
        geojson: { geometries: [routedLine, vias], type: "GeometryCollection" },
        mode: "directions",
      },
      linestring: {
        geojson: { geometries: [freehandLine], type: "GeometryCollection" },
        mode: "linestring",
      },
      name: "Approach",
      recommendation: "directions",
      recommendation_reason: null,
    },
    {
      color: "",
      linestring: {
        geojson: { geometries: [freehandLine], type: "GeometryCollection" },
        mode: "linestring",
      },
      name: "Off-trail",
      recommendation: "linestring",
      recommendation_reason: "route-failed",
    },
  ],
  warnings: [],
  waypoints: [
    { geojson: { coordinates: [5, 5], type: "Point" }, icon: "camping", mode: "poi", name: "Hut" },
  ],
});

/** createdItinerary is the (fully-shaped) itinerary the confirm endpoint echoes back. */
export const createdItinerary = (): ItineraryWithDetails => ({
  activity_id: "act-1",
  ascent: 420,
  count: { groups: 0, segments: 0, waypoints: 0 },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  distance: 12500,
  groups: [],
  has_unpublished_changes: false,
  id: "itin-imported",
  is_private: false,
  is_verified: false,
  name: "Imported loop",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  etag: '"d1"',
  segments: [],
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [],
});

interface SpyApi {
  api: StudioApi;
  cache: FakeStudioCache;
}

export const makeApi = (catalog?: CategoryActivities[]): SpyApi => {
  const cache = fakeStudioCache();
  // The activity catalog is the one cache read the import tools do: setActivity resolves a slug
  // or an id against it. A test that passes no catalog leaves it cold, which is itself a case
  // worth exercising.
  if (catalog) {
    cache.seed({ kind: "activities" }, catalog);
  }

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
    cache,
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
