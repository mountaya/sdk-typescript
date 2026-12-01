import type { Geometry, Position } from "geojson";
import { expect, test } from "vite-plus/test";

import { itineraryToRouteGeometry, resolveProfileSamples } from "@mountaya/elements/camera";
import type { ItinerarySegment, ItineraryWithDetails } from "@mountaya/elements/data";
import { buildElevationPoints, buildInfoBands } from "@mountaya/elements/profile";

import { cameraPlanSchema, profileSourceSchema } from "../contracts/cameraSchemas.js";
import { videoProfileSource } from "./profileSource.js";
import { videoRouteSpans } from "./routeSpans.js";

/** segment builds a segment over one line, with one band of each analysis over all of it. */
const segment = (id: string, coordinates: Position[]): ItinerarySegment => {
  const geojson: Geometry = {
    geometries: [{ coordinates, type: "LineString" }],
    type: "GeometryCollection",
  };
  const whole = { from_index: 0, to_index: coordinates.length - 1 };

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
    name: `Leg ${id}`,
    position: 0,
    revision: 1,
    road_access_info: null,
    slope_info: [{ ...whole, value: id === "a" ? 3 : 7 }],
    speed: 18,
    speed_info: [],
    start_at: null,
    steps: [],
    surface_info: [{ ...whole, value: id === "a" ? "asphalt" : "gravel" }],
    trail_difficulty_info: [],
    way_type_info: [{ ...whole, value: id === "a" ? "road" : "path" }],
  };
};

/** itinerary builds an itinerary over the given chain. */
const itinerary = (segments: ItinerarySegment[]): ItineraryWithDetails => ({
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
  status: "published",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [],
});

/** Two legs with an elevation at every vertex: east along the 45th parallel, then north. */
const a = segment("a", [
  [6, 45, 1000],
  [6.01, 45, 1040],
  [6.02, 45, 1100],
]);
const b = segment("b", [
  [6.02, 45, 1100],
  [6.02, 45.03, 1300],
]);

test("the whole itinerary's source holds every channel over one axis", () => {
  const source = videoProfileSource(itinerary([a, b]), null);

  expect(source).toEqual({
    elevationPoints: buildElevationPoints([a, b]),
    segmentSpans: videoRouteSpans(itinerary([a, b]), null),
    slopeBands: buildInfoBands([a, b], (entry) => entry.slope_info),
    surfaceBands: buildInfoBands([a, b], (entry) => entry.surface_info),
    waytypeBands: buildInfoBands([a, b], (entry) => entry.way_type_info),
  });
  // One axis: the last point, the last span and the last band of each channel end together.
  const endKm = source.segmentSpans.at(-1)?.endKm;
  expect(source.elevationPoints.at(-1)?.distanceKm).toBe(endKm);
  expect(source.slopeBands.at(-1)?.endKm).toBe(endKm);
  expect(source.surfaceBands.map((band) => band.value)).toEqual(["asphalt", "gravel"]);
  expect(source.waytypeBands.map((band) => band.value)).toEqual(["road", "path"]);
});

test("a single-segment recording starts every channel at kilometer zero", () => {
  const source = videoProfileSource(itinerary([a, b]), "b");

  expect(source.elevationPoints[0]).toMatchObject({ distanceKm: 0, segmentId: "b" });
  expect(source.segmentSpans).toEqual([
    { endKm: source.elevationPoints.at(-1)?.distanceKm, name: "Leg b", speed: 5, startKm: 0 },
  ]);
  expect(source.slopeBands).toEqual([
    { endKm: source.segmentSpans[0]?.endKm, startKm: 0, value: 7 },
  ]);
});

test("a selection the itinerary does not hold answers an empty source", () => {
  expect(videoProfileSource(itinerary([a, b]), "missing")).toEqual({
    elevationPoints: [],
    segmentSpans: [],
    slopeBands: [],
    surfaceBands: [],
    waytypeBands: [],
  });
});

test("the source is what studio.video.route.set validates and what a flight samples", () => {
  const whole = itinerary([a, b]);
  const source = videoProfileSource(whole, null);
  const route = itineraryToRouteGeometry(whole, null);

  expect(profileSourceSchema.parse(source)).toEqual(source);
  expect(route).not.toBeNull();
  if (route) {
    const samples = resolveProfileSamples(cameraPlanSchema.parse({ mode: "smart" }), route, source);
    // The last frame reads the end of the last span, on the last segment.
    expect(samples.at(-1)?.segmentName).toBe("Leg b");
  }
});
