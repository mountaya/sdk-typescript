import { expect, test } from "vite-plus/test";
/**
 * The published itinerary fixture's own conformance gate.
 *
 * It travelled here with the builder it describes, and it is the half a consumer relies on
 * without ever reading it: a fixture that stopped satisfying `ItineraryWithDetails`, lost its
 * climb segment or dropped the third coordinate would compile on their side and fail in a
 * surface they wrote correctly. The annotation below is the compile-time half; the assertions
 * are the shape half.
 */

import type { ItineraryWithDetails } from "@mountaya/elements/data";

import { itineraryFixture, makeLineSegment, makePoiWaypoint } from "./itinerary.js";

test("fixture conforms to ItineraryWithDetails, has a climb segment, and carries 3D lines", () => {
  // The annotation is the compile-time conformance gate: tsc fails the build if
  // the fixture is missing any required ItineraryWithDetails field.
  const itinerary: ItineraryWithDetails = itineraryFixture;

  expect(itinerary.segments.length).toBeGreaterThanOrEqual(2);
  expect(itinerary.waypoints.length).toBeGreaterThanOrEqual(1);

  const climb = itinerary.segments.find((segment) => segment.name === "The Climb");
  expect(climb).toBeDefined();
  if (!climb) {
    throw new Error("expected a segment named 'The Climb'");
  }

  // Segment geometry is a GeometryCollection carrying the route LineString.
  const geojson = climb.geojson;
  expect(geojson?.type).toBe("GeometryCollection");
  if (geojson?.type !== "GeometryCollection") {
    throw new Error("expected the climb geojson to be a GeometryCollection");
  }

  const lineString = geojson.geometries.find((geometry) => geometry.type === "LineString");
  expect(lineString).toBeDefined();
  if (lineString?.type !== "LineString") {
    throw new Error("expected the climb GeometryCollection to carry a LineString");
  }

  const firstCoordinate = lineString.coordinates[0];
  expect(firstCoordinate).toBeDefined();
  if (!firstCoordinate) {
    throw new Error("expected the climb LineString to have at least one coordinate");
  }

  expect(firstCoordinate).toHaveLength(3);
});

test("a line of two hundred thousand positions builds without overflowing the stack", () => {
  // A recorded track is this long, and a spread of its altitudes into `Math.max` passes each
  // one as an argument: past the engine's limit the call throws a RangeError.
  const positions = Array.from({ length: 200_000 }, (_, index): GeoJSON.Position => [
    6.86,
    45.83,
    1_000 + (index % 900),
  ]);

  const segment = makeLineSegment({
    coordinates: positions,
    id: "seg-long",
    name: "A recorded day",
  });

  expect(segment.altitude_max).toBe(1_899);
  expect(segment.altitude_min).toBe(1_000);
});

test("a line with no position states no altitude", () => {
  const segment = makeLineSegment({ coordinates: [], id: "seg-empty", name: "Nothing drawn yet" });

  expect(segment.altitude_max).toBeNull();
  expect(segment.altitude_min).toBeNull();
});

test("the seeded chain is numbered in chain order", () => {
  // A surface that orders a chain by `position` draws the seed in the order it was written.
  expect(itineraryFixture.segments.map(({ id, position }) => ({ id, position }))).toEqual([
    { id: "seg-a", position: 0 },
    { id: "seg-b", position: 1 },
    { id: "seg-c", position: 2 },
  ]);
});

test("a builder takes the members it overrides by name, and defaults the rest", () => {
  const segment = makeLineSegment({ group_id: "g1", id: "seg-x", mode: "linestring", position: 4 });
  const waypoint = makePoiWaypoint({ coordinate: [7, 46], icon: "hut", id: "wp-x" });

  expect(segment).toMatchObject({ group_id: "g1", id: "seg-x", mode: "linestring", position: 4 });
  expect(segment.itinerary_id).toBe("itin-1");
  expect(waypoint).toMatchObject({ icon: "hut", id: "wp-x", position: 0 });
});

test("a waypoint carries the bare Point the API answers, never a collection holding one", () => {
  const waypoint = makePoiWaypoint({ coordinate: [7, 46], id: "wp-x" });

  expect(waypoint.geojson).toEqual({ coordinates: [7, 46], type: "Point" });
  expect(makePoiWaypoint({ id: "wp-default" }).geojson?.type).toBe("Point");
});

test("a directions segment holds its line and the two vias it was routed between", () => {
  // The API routes between 2 and 45 vias, so a stored route names two at least: here the line's
  // ends, beside the routed line, in the two-member collection a directions segment is read in.
  const line: GeoJSON.Position[] = [
    [6.86, 45.83, 1035],
    [6.87, 45.84, 1400],
    [6.88, 45.85, 1850],
  ];
  const segment = makeLineSegment({ coordinates: line, id: "seg-routed" });

  expect(segment.mode).toBe("directions");
  expect(segment.geojson).toEqual({
    geometries: [
      { coordinates: line, type: "LineString" },
      {
        coordinates: [
          [6.86, 45.83, 1035],
          [6.88, 45.85, 1850],
        ],
        type: "MultiPoint",
      },
    ],
    type: "GeometryCollection",
  });
});

test("a linestring segment is the bare LineString, as one kept without resampling is answered", () => {
  const line: GeoJSON.Position[] = [
    [6.86, 45.83, 1035],
    [6.87, 45.84, 1400],
  ];
  const segment = makeLineSegment({ coordinates: line, id: "seg-drawn", mode: "linestring" });

  expect(segment.geojson).toEqual({ coordinates: line, type: "LineString" });
});

test("a directions segment drawing no position names no via", () => {
  const segment = makeLineSegment({ coordinates: [], id: "seg-empty" });

  expect(segment.geojson).toEqual({
    geometries: [
      { coordinates: [], type: "LineString" },
      { coordinates: [], type: "MultiPoint" },
    ],
    type: "GeometryCollection",
  });
});

test("a geometry named among the overrides wins over the derived one", () => {
  const geojson: GeoJSON.LineString = { coordinates: [[0, 0]], type: "LineString" };

  expect(makeLineSegment({ geojson, id: "seg-own" }).geojson).toBe(geojson);
});

test("the seeded itinerary holds no collection of one member, which the API never answers", () => {
  const geometries = [
    ...itineraryFixture.segments.map((segment) => segment.geojson),
    ...itineraryFixture.waypoints.map((waypoint) => waypoint.geojson),
  ];

  for (const geometry of geometries) {
    if (geometry?.type === "GeometryCollection") {
      expect(geometry.geometries.length).toBeGreaterThan(1);
    }
  }

  expect(itineraryFixture.waypoints.map((waypoint) => waypoint.geojson?.type)).toEqual(["Point"]);
});
