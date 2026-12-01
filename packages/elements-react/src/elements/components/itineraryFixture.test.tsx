import type { Geometry, Position } from "geojson";
import { describe, expect, test } from "vite-plus/test";

import { itineraryWaypoints } from "@mountaya/elements/data";
import { haversineMeters, type Waypoint } from "@mountaya/elements/profile";

import { itineraryFixture } from "../../../test/itineraryFixture.js";

/**
 * The fixture the profile's and the tables' suites state an itinerary through.
 *
 * It sits beside those suites because `test/` holds helpers and no suite. What it holds is the
 * fixture's own arithmetic: a place stated by its distance is put on the wire as a coordinate,
 * and a place's details are put back in the wire's spelling. A fixture wrong about either hands
 * every suite over it an itinerary that says something other than what the case wrote.
 */

const lineOf = (coordinates: Position[]): Geometry => ({ coordinates, type: "LineString" });

/** Three vertices up one meridian, about 111 meters apart. */
const MERIDIAN: Position[] = [
  [6, 45.0, 1000],
  [6, 45.001, 1100],
  [6, 45.002, 1250],
];

/** Where the fixture put the place it was handed, as the wire states it. */
const placedAt = (coordinates: Position[], place: Waypoint): Position => {
  const [stored] = itineraryFixture({ places: [place], route: lineOf(coordinates) }).waypoints;
  const [point] = stored?.geojson?.type === "GeometryCollection" ? stored.geojson.geometries : [];
  if (point?.type !== "Point") {
    throw new Error("The fixture stored the place as something other than one point.");
  }

  return point.coordinates;
};

describe("a place stated by its distance is put on the wire as a coordinate", () => {
  test("at no distance it is the itinerary's first vertex", () => {
    expect(placedAt(MERIDIAN, { distance: 0, id: "start" })).toEqual([6, 45.0]);
  });

  test("past the itinerary's end it is the last vertex", () => {
    expect(placedAt(MERIDIAN, { distance: 1_000_000, id: "past" })).toEqual([6, 45.002]);
  });

  test("at a vertex's own distance it is that vertex", () => {
    const toSecond = haversineMeters([6, 45.0], [6, 45.001]);
    const [longitude, latitude] = placedAt(MERIDIAN, { distance: toSecond, id: "second" });

    expect(longitude).toBe(6);
    expect(latitude).toBeCloseTo(45.001, 12);
  });

  test("inside a span it lies in proportion along it", () => {
    const span = haversineMeters([6, 45.0], [6, 45.001]);
    const [longitude, latitude] = placedAt(MERIDIAN, { distance: span * 1.25, id: "quarter" });

    // A quarter of the way along the second span.
    expect(longitude).toBe(6);
    expect(latitude).toBeCloseTo(45.00125, 9);
  });

  test("inside a span that also moves east it is interpolated on both axes", () => {
    const diagonal: Position[] = [
      [6, 45],
      [6.002, 45.002],
    ];
    const span = haversineMeters([6, 45], [6.002, 45.002]);
    const [longitude, latitude] = placedAt(diagonal, { distance: span / 2, id: "half" });

    expect(longitude).toBeCloseTo(6.001, 9);
    expect(latitude).toBeCloseTo(45.001, 9);
  });

  test("a span of no length is crossed without dividing by it", () => {
    // Two legs that repeat a vertex where they meet: the span between the twins is zero meters.
    const doubled: Position[] = [
      [6, 45.0],
      [6, 45.0],
      [6, 45.001],
    ];

    expect(placedAt(doubled, { distance: 0, id: "start" })).toEqual([6, 45.0]);

    const [longitude, latitude] = placedAt(doubled, { distance: 50, id: "after" });
    expect(longitude).toBe(6);
    expect(latitude).toBeGreaterThan(45.0);
    expect(latitude).toBeLessThan(45.001);
  });

  test("an itinerary with no geometry places it at the origin, as a number", () => {
    const [stored] = itineraryFixture({ places: [{ distance: 120, id: "nowhere" }] }).waypoints;

    expect(stored?.geojson).toEqual({
      geometries: [{ coordinates: [0, 0], type: "Point" }],
      type: "GeometryCollection",
    });
  });

  test("a place stated on a coordinate keeps it", () => {
    expect(placedAt(MERIDIAN, { id: "hut", lngLat: [6.86, 45.83] })).toEqual([6.86, 45.83]);
  });

  test("the distance is read along every leg in turn", () => {
    const first = lineOf(MERIDIAN.slice(0, 2));
    const second = lineOf(MERIDIAN.slice(1));
    const toEnd =
      haversineMeters([6, 45.0], [6, 45.001]) + haversineMeters([6, 45.001], [6, 45.002]);
    const [stored] = itineraryFixture({
      legs: [
        { geojson: first, id: "climb" },
        { geojson: second, id: "summit" },
      ],
      places: [{ distance: toEnd, id: "end" }],
    }).waypoints;
    const [point] = stored?.geojson?.type === "GeometryCollection" ? stored.geojson.geometries : [];

    expect(point?.type === "Point" ? point.coordinates[1] : undefined).toBeCloseTo(45.002, 9);
  });
});

describe("a place's details are put back in the wire's spelling", () => {
  const stored = (place: Waypoint) => itineraryFixture({ places: [place] }).waypoints[0];

  test("each member a place states is folded onto the wire's own key, over nulls for the rest", () => {
    const hut = stored({
      details: {
        contact: {
          bookingUrl: "https://book.example/fioux",
          openingHours: "June to September",
          phone: "+33 4 50 00 00 00",
        },
        timing: { cutoffAt: "2026-07-01T10:00:00Z", stopDuration: 600 },
      },
      id: "hut",
      lngLat: [6.86, 45.83],
    });

    expect(hut?.contact).toEqual({
      address: null,
      booking_url: "https://book.example/fioux",
      email: null,
      opening_hours: "June to September",
      phone: "+33 4 50 00 00 00",
      website: null,
    });
    expect(hut?.timing).toEqual({ cutoff_at: "2026-07-01T10:00:00Z", stop_duration: 600 });
  });

  test("a group of details a place leaves out is null, never an object of nulls", () => {
    const bare = stored({ id: "bare", lngLat: [6.86, 45.83] });

    expect(bare?.contact).toBeNull();
    expect(bare?.media).toBeNull();
    expect(bare?.timing).toBeNull();
    expect(bare?.properties).toBeNull();
    expect(bare?.amenities).toEqual([]);
    expect(bare?.description).toBeNull();
    expect(bare?.name).toBeNull();
    expect(bare?.color).toBeNull();
    expect(bare?.icon).toBeNull();
  });

  test("a group stated with one member keeps the others as nulls", () => {
    const hut = stored({
      details: { media: { photos: [{ url: "https://refuge.example/hut.jpg" }] } },
      id: "hut",
      lngLat: [6.86, 45.83],
    });

    expect(hut?.media).toEqual({
      links: null,
      photos: [{ url: "https://refuge.example/hut.jpg" }],
    });
  });

  test("the place's glyph is stored as the wire's icon, and its position is its order", () => {
    const { waypoints } = itineraryFixture({
      places: [
        { glyph: "refuge", id: "hut", lngLat: [6.86, 45.83], name: "Hut" },
        { color: "#c92a2a", id: "col", lngLat: [6.87, 45.84] },
      ],
    });

    expect(waypoints.map(({ icon, id, position }) => [id, position, icon])).toEqual([
      ["hut", 0, "refuge"],
      ["col", 1, null],
    ]);
    expect(waypoints[1]?.color).toBe("#c92a2a");
  });

  test("what the element reads back off the fixture is the place it was handed", () => {
    // The fixture inverts the adapter an element reads an itinerary through. Read back through
    // that adapter, a place says what the case wrote.
    const hut: Waypoint = {
      color: "#c92a2a",
      details: {
        amenities: ["water", "hot-meal"],
        contact: { phone: "+33 4 50 00 00 00", website: "https://refuge.example" },
        description: "The last hut before the col.",
        media: { links: [{ label: "Topo", url: "https://refuge.example/topo" }] },
        properties: [{ key: "beds", label: "Beds", value: "24" }],
        timing: { cutoffAt: "2026-07-01T10:00:00Z", stopDuration: 600 },
      },
      glyph: "refuge",
      id: "hut",
      lngLat: [6.86, 45.83],
      name: "Refuge du Fioux",
    };

    expect(itineraryWaypoints(itineraryFixture({ places: [hut] }))).toEqual([hut]);
  });
});

describe("an itinerary's legs", () => {
  test("a route alone is one leg, named and drawn as a line", () => {
    const { groups, segments } = itineraryFixture({ route: lineOf(MERIDIAN) });

    expect(groups).toEqual([]);
    expect(segments).toHaveLength(1);
    expect(segments[0]).toMatchObject({
      color: null,
      geojson: lineOf(MERIDIAN),
      id: "leg",
      mode: "linestring",
      name: "Route",
      position: 0,
    });
  });

  test.each([[undefined], [null]])("a route of %j is an itinerary with no leg", (route) => {
    const { groups, segments, waypoints } = itineraryFixture({ route });

    expect(segments).toEqual([]);
    expect(waypoints).toEqual([]);
    // Present and empty: the element folds the groups over the chain and reads their length.
    expect(groups).toEqual([]);
  });

  test("legs win over a route, and keep the order, mode, colour and name they state", () => {
    const { segments } = itineraryFixture({
      legs: [
        { color: "#0f766e", geojson: lineOf(MERIDIAN.slice(0, 2)), id: "climb", name: "Climb" },
        { geojson: lineOf(MERIDIAN.slice(1)), id: "summit", mode: "hiking" },
      ],
      route: lineOf(MERIDIAN),
    });

    expect(
      segments.map(({ color, id, mode, name, position }) => [id, position, mode, name, color]),
    ).toEqual([
      ["climb", 0, "linestring", "Climb", "#0f766e"],
      ["summit", 1, "hiking", null, null],
    ]);
  });

  test("the server's figures land on the first leg alone, in the wire's spelling", () => {
    // The itinerary's totals are the sum over its legs. Stated on each, they would be counted
    // once per leg.
    const { segments } = itineraryFixture({
      characteristics: {
        altitudeMax: 1250,
        altitudeMin: 1000,
        ascent: 250,
        descent: 0,
        distance: 222,
        duration: 600,
        slopeMax: 12,
        slopeMin: 0,
      },
      legs: [
        { geojson: lineOf(MERIDIAN.slice(0, 2)), id: "climb" },
        { geojson: lineOf(MERIDIAN.slice(1)), id: "summit" },
      ],
    });

    expect(segments[0]).toMatchObject({
      altitude_max: 1250,
      altitude_min: 1000,
      ascent: 250,
      descent: 0,
      distance: 222,
      duration: 600,
      gradient_max: 12,
      gradient_min: 0,
    });
    for (const figure of [
      "altitude_max",
      "ascent",
      "descent",
      "distance",
      "duration",
      "gradient_max",
    ]) {
      expect(segments[1]).not.toHaveProperty(figure);
    }
  });

  test("a figure the case leaves out is null on the first leg, which is the wire's word for not computed", () => {
    const { segments } = itineraryFixture({
      characteristics: { ascent: 250 },
      route: lineOf(MERIDIAN),
    });

    expect(segments[0]).toMatchObject({
      ascent: 250,
      descent: null,
      distance: null,
      duration: null,
    });
  });
});
