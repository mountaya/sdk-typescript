import { expect, test } from "vite-plus/test";

import type { ItinerarySegment, ItineraryWaypoint, ItineraryWithDetails } from "./itinerary.js";
import {
  segmentGeometries,
  segmentsForSelection,
  waypointGeometries,
  waypointsForSelection,
} from "./selectors.js";

const makeSegment = (id: string, geojson: ItinerarySegment["geojson"]): ItinerarySegment => ({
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
});

const makeLineSegment = (id: string): ItinerarySegment =>
  makeSegment(id, {
    geometries: [
      {
        coordinates: [
          [6, 45],
          [6.01, 45],
        ],
        type: "LineString",
      },
    ],
    type: "GeometryCollection",
  });

const makeDirectionsSegment = (id: string): ItinerarySegment =>
  makeSegment(id, {
    geometries: [
      {
        coordinates: [
          [6, 45],
          [6.01, 45],
        ],
        type: "LineString",
      },
      { coordinates: [[6.005, 45]], type: "MultiPoint" },
    ],
    type: "GeometryCollection",
  });

const makeWaypoint = (
  id: string,
  position: number,
  geojson: ItineraryWaypoint["geojson"],
): ItineraryWaypoint => ({
  amenities: [],
  color: null,
  contact: null,
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  geojson,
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
  count: { groups: 0, segments: 3, waypoints: 2 },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  distance: 12500,
  etag: '"d1"',
  groups: [],
  has_unpublished_changes: false,
  id: "itin-1",
  is_private: true,
  is_verified: false,
  name: "Test itinerary",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  segments: [makeLineSegment("a"), makeLineSegment("b"), makeLineSegment("c")],
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [
    makeWaypoint("p", 0, {
      geometries: [{ coordinates: [6, 45], type: "Point" }],
      type: "GeometryCollection",
    }),
    makeWaypoint("q", 1, null),
  ],
});

test("segmentsForSelection returns one segment by id, or every segment when null", () => {
  const itinerary = makeItinerary(); // segments: [a,b,c]
  expect(segmentsForSelection(itinerary, "b").map((s) => s.id)).toEqual(["b"]);
  expect(segmentsForSelection(itinerary, null).map((s) => s.id)).toEqual(["a", "b", "c"]);
  expect(segmentsForSelection(itinerary, "missing")).toEqual([]);
});

test("segmentsForSelection returns an empty list when there is no itinerary", () => {
  expect(segmentsForSelection(null, null)).toEqual([]);
});

test("segmentGeometries flattens each segment's GeometryCollection to its leaves and drops null geojson", () => {
  const segments = [makeLineSegment("a"), makeSegment("flat", null)];
  const geometries = segmentGeometries(segments);
  // The one linestring segment contributes its single leaf LineString; the
  // null-geometry segment contributes nothing.
  expect(geometries).toHaveLength(1);
  expect(geometries[0]?.type).toBe("LineString");
});

test("segmentGeometries yields both leaves of a directions segment (itinerary line + via points)", () => {
  const geometries = segmentGeometries([makeDirectionsSegment("a")]);
  expect(geometries.map((geometry) => geometry.type)).toEqual(["LineString", "MultiPoint"]);
});

test("waypointsForSelection returns one waypoint by id, or every waypoint when null", () => {
  const itinerary = makeItinerary(); // waypoints: [p,q]
  expect(waypointsForSelection(itinerary, "p").map((w) => w.id)).toEqual(["p"]);
  expect(waypointsForSelection(itinerary, null).map((w) => w.id)).toEqual(["p", "q"]);
  expect(waypointsForSelection(itinerary, "missing")).toEqual([]);
});

test("waypointsForSelection returns an empty list when there is no itinerary", () => {
  expect(waypointsForSelection(null, null)).toEqual([]);
});

test("waypointGeometries extracts the Point from each waypoint's GeometryCollection and drops null geojson", () => {
  const itinerary = makeItinerary(); // waypoint q has null geojson
  const geometries = waypointGeometries(itinerary.waypoints);
  expect(geometries).toHaveLength(1);
  expect(geometries[0]).toEqual({ coordinates: [6, 45], type: "Point" });
});

test("every segment and every waypoint, in chain order, whatever order they arrived in", () => {
  const itinerary = makeItinerary();
  const [a, b, c] = itinerary.segments;
  const [p, q] = itinerary.waypoints;
  if (!a || !b || !c || !p || !q) {
    throw new Error("the fixture holds three segments and two waypoints");
  }

  const shuffled = {
    ...itinerary,
    segments: [
      { ...c, position: 2 },
      { ...a, position: 0 },
      { ...b, position: 1 },
    ],
    waypoints: [q, p],
  };

  expect(segmentsForSelection(shuffled, null).map((s) => s.id)).toEqual(["a", "b", "c"]);
  expect(waypointsForSelection(shuffled, null).map((w) => w.id)).toEqual(["p", "q"]);
});

test("a chain already in order is handed back as it is", () => {
  const itinerary = makeItinerary();

  expect(segmentsForSelection(itinerary, null)).toBe(itinerary.segments);
  expect(waypointsForSelection(itinerary, null)).toBe(itinerary.waypoints);
});
