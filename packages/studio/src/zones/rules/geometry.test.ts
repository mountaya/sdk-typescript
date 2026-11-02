import type { Polygon } from "geojson";
import { expect, test } from "vitest";
import type { ZodSafeParseResult } from "zod";

import { EARTH_RADIUS_METERS } from "@mountaya/elements/geo";
import { haversineMeters } from "@mountaya/elements/profile";

import {
  destinationPoint,
  isPolygonGeometry,
  wrapZoneGeometryPastRange,
  type ZonePole,
  zoneCircleGeometry,
  zoneCircleParamsSchema,
  zoneReachPole,
  zoneSectorGeometry,
  zoneSectorParamsSchema,
  zoneSensorGeometry,
  zoneSensorParamsSchema,
} from "./geometry.js";

// A mid-latitude center keeps the longitude scaling well-conditioned, the same
// alpine band the studio's other geodesy tests use.
const CENTER: [number, number] = [6.5, 45.5];

test("destinationPoint travels the given distance along the given bearing", () => {
  const east = destinationPoint(CENTER, 1000, 90);
  const meters = haversineMeters(CENTER, east);

  // The spherical destination + the haversine inverse close to within a meter.
  expect(meters).toBeCloseTo(1000, 0);
  // Due east holds latitude and increases longitude.
  expect(east[1]).toBeCloseTo(CENTER[1], 5);
  expect(east[0]).toBeGreaterThan(CENTER[0]);
});

test("destinationPoint due north holds longitude and increases latitude", () => {
  const north = destinationPoint(CENTER, 2000, 0);

  expect(north[0]).toBeCloseTo(CENTER[0], 5);
  expect(north[1]).toBeGreaterThan(CENTER[1]);
  expect(haversineMeters(CENTER, north)).toBeCloseTo(2000, 0);
});

test("zoneCircleGeometry closes the ring and holds the radius at every vertex", () => {
  const radiusMeters = 500;
  const polygon = zoneCircleGeometry({ center: CENTER, radiusMeters, segments: 64 });
  const ring = polygon.coordinates[0] ?? [];

  expect(polygon.type).toBe("Polygon");
  // 64 segments + the explicit closing vertex.
  expect(ring).toHaveLength(65);
  // First === last: a closed linear ring.
  expect(ring[0]).toEqual(ring.at(-1));

  // Every vertex sits one radius from the center (within a meter of tolerance).
  for (const vertex of ring) {
    expect(haversineMeters(CENTER, vertex)).toBeCloseTo(radiusMeters, 0);
  }
});

test("zoneCircleGeometry honors the segment count", () => {
  const polygon = zoneCircleGeometry({ center: CENTER, radiusMeters: 300, segments: 12 });

  // 12 segment vertices + the closing repeat.
  expect(polygon.coordinates[0]).toHaveLength(13);
});

test("zoneSectorGeometry spans the requested arc from the center", () => {
  // A 90° wedge facing east: bearings 45°→135°.
  const polygon = zoneSectorGeometry({
    arcPoints: 16,
    bearingEnd: 135,
    bearingStart: 45,
    center: CENTER,
    radiusMeters: 800,
  });
  const ring = polygon.coordinates[0] ?? [];

  // center + 16 arc points + the closing repeat of the center.
  expect(ring).toHaveLength(18);
  // The slice starts and ends at the center.
  expect(ring[0]).toEqual(CENTER);
  expect(ring.at(-1)).toEqual(CENTER);

  // The first and last arc points sit at the start/end bearings, one radius out.
  const firstArc = ring[1] ?? [];
  const lastArc = ring[ring.length - 2] ?? [];
  expect(haversineMeters(CENTER, firstArc)).toBeCloseTo(800, 0);
  expect(haversineMeters(CENTER, lastArc)).toBeCloseTo(800, 0);
  // The start arc point bears north-east of center (lng and lat both increase);
  // the end arc point bears south-east (lng increases, lat decreases).
  expect(firstArc[1]).toBeGreaterThan(CENTER[1]);
  expect(lastArc[1]).toBeLessThan(CENTER[1]);
});

test("zoneSectorGeometry wraps a sweep that crosses north", () => {
  // 350°→10° is a 20° wedge straddling north, not a 340° reflex slice.
  const polygon = zoneSectorGeometry({
    arcPoints: 8,
    bearingEnd: 10,
    bearingStart: 350,
    center: CENTER,
    radiusMeters: 1000,
  });
  const ring = polygon.coordinates[0] ?? [];
  const firstArc = ring[1] ?? [];
  const lastArc = ring[ring.length - 2] ?? [];

  // Both arc ends bear roughly north (latitude above the center) and straddle it
  // in longitude: the start (350°) just west, the end (10°) just east.
  expect(firstArc[1]).toBeGreaterThan(CENTER[1]);
  expect(lastArc[1]).toBeGreaterThan(CENTER[1]);
  expect(firstArc[0]).toBeLessThan(CENTER[0]);
  expect(lastArc[0]).toBeGreaterThan(CENTER[0]);
});

test("zoneSensorGeometry builds a closed annular band between the two radii", () => {
  const polygon = zoneSensorGeometry({
    arcPoints: 12,
    bearingEnd: 120,
    bearingStart: 60,
    center: CENTER,
    innerRadiusMeters: 400,
    outerRadiusMeters: 1000,
  });
  const ring = polygon.coordinates[0] ?? [];

  expect(polygon.type).toBe("Polygon");
  // outer arc (12) + inner arc (12) + closing repeat.
  expect(ring).toHaveLength(25);
  expect(ring[0]).toEqual(ring.at(-1));

  // The first half of the ring rides the outer radius, the second half the inner.
  const outerVertex = ring[3] ?? [];
  const innerVertex = ring[15] ?? [];
  expect(haversineMeters(CENTER, outerVertex)).toBeCloseTo(1000, 0);
  expect(haversineMeters(CENTER, innerVertex)).toBeCloseTo(400, 0);
  // The center is never a vertex of an annular band.
  expect(ring).not.toContainEqual(CENTER);
});

test("zoneCircleParamsSchema rejects a non-positive radius", () => {
  expect(zoneCircleParamsSchema.safeParse({ center: CENTER, radiusMeters: 0 }).success).toBe(false);
  expect(zoneCircleParamsSchema.safeParse({ center: CENTER, radiusMeters: -5 }).success).toBe(
    false,
  );
});

test("zoneCircleParamsSchema rejects an out-of-range center", () => {
  expect(zoneCircleParamsSchema.safeParse({ center: [200, 0], radiusMeters: 100 }).success).toBe(
    false,
  );
});

test("zoneSectorParamsSchema rejects an out-of-range bearing", () => {
  const result = zoneSectorParamsSchema.safeParse({
    bearingEnd: 400,
    bearingStart: 0,
    center: CENTER,
    radiusMeters: 100,
  });

  expect(result.success).toBe(false);
});

test("zoneSensorParamsSchema rejects an outer radius that does not exceed the inner", () => {
  const result = zoneSensorParamsSchema.safeParse({
    bearingEnd: 90,
    bearingStart: 0,
    center: CENTER,
    innerRadiusMeters: 500,
    outerRadiusMeters: 500,
  });

  expect(result.success).toBe(false);
});

test("a full-turn sector is the disc: its ring never visits the center, and holds the radius", () => {
  const radiusMeters = 500;
  for (const [bearingStart, bearingEnd] of [
    [0, 360],
    [180, 180],
    [0, 0],
  ] as const) {
    const ring =
      zoneSectorGeometry({ bearingEnd, bearingStart, center: CENTER, radiusMeters })
        .coordinates[0] ?? [];

    expect(ring[0]).toEqual(ring.at(-1));
    expect(ring.some(([lng, lat]) => lng === CENTER[0] && lat === CENTER[1])).toBe(false);
    for (const vertex of ring) {
      expect(haversineMeters(CENTER, vertex)).toBeCloseTo(radiusMeters, 0);
    }
    // No position but the closing one repeats, so the ring touches itself nowhere.
    const distinct = new Set(ring.slice(0, -1).map((position) => position.join(",")));
    expect(distinct.size).toBe(ring.length - 1);
  }
});

test("a full-turn sector holds at least the fewest edges a circle takes, whatever arc count it is given", () => {
  const ring =
    zoneSectorGeometry({
      arcPoints: 2,
      bearingEnd: 90,
      bearingStart: 90,
      center: CENTER,
      radiusMeters: 500,
    }).coordinates[0] ?? [];

  expect(ring.length).toBeGreaterThanOrEqual(9);
});

/**
 * widestStep is the widest difference of longitude between two neighbours of a ring, in degrees.
 * A ring that jumps from one edge of the map to the other holds a step near a whole turn.
 */
const widestStep = (ring: readonly number[][]): number => {
  let widest = 0;
  for (let index = 1; index < ring.length; index += 1) {
    const step = Math.abs((ring[index]?.[0] ?? 0) - (ring[index - 1]?.[0] ?? 0));
    widest = Math.max(widest, step);
  }

  return widest;
};

/** longitudesOf lists a ring's longitudes. */
const longitudesOf = (ring: readonly number[][]): number[] =>
  ring.map((position) => position[0] ?? 0);

test("a circle astride the antimeridian is one ring whose longitudes run past 180, never across the map", () => {
  // Taveuni, Fiji: the island the antimeridian crosses.
  const center: [number, number] = [179.9, -16.8];
  const radiusMeters = 50_000;
  const ring = zoneCircleGeometry({ center, radiusMeters }).coordinates[0] ?? [];
  const longitudes = longitudesOf(ring);

  // No two neighbours stand half a turn apart, so a planar reader draws the disc.
  expect(widestStep(ring)).toBeLessThan(180);
  // The eastern half lies past 180, and the western half below it.
  expect(Math.max(...longitudes)).toBeGreaterThan(180);
  expect(Math.max(...longitudes)).toBeCloseTo(180.37, 1);
  expect(Math.min(...longitudes)).toBeCloseTo(179.43, 1);
  expect(ring[0]).toEqual(ring.at(-1));
  for (const vertex of ring) {
    expect(haversineMeters(center, vertex)).toBeCloseTo(radiusMeters, 0);
  }
});

test("a circle astride the antimeridian from its eastern side runs below -180", () => {
  const center: [number, number] = [-179.9, 0];
  const ring = zoneCircleGeometry({ center, radiusMeters: 50_000 }).coordinates[0] ?? [];
  const longitudes = longitudesOf(ring);

  expect(widestStep(ring)).toBeLessThan(180);
  expect(Math.min(...longitudes)).toBeLessThan(-180);
  expect(Math.max(...longitudes)).toBeGreaterThan(-180);
});

test("a circle centred on the antimeridian itself keeps the longitude its center is written with", () => {
  for (const lng of [180, -180]) {
    const ring =
      zoneCircleGeometry({ center: [lng, 0], radiusMeters: 50_000 }).coordinates[0] ?? [];
    const longitudes = longitudesOf(ring);

    expect(widestStep(ring)).toBeLessThan(180);
    expect(Math.min(...longitudes)).toBeLessThan(lng);
    expect(Math.max(...longitudes)).toBeGreaterThan(lng);
  }
});

test("a sector and a sensor astride the antimeridian keep their rings continuous", () => {
  const center: [number, number] = [179.9, -16.8];
  // A wedge facing east, across the line.
  const sector =
    zoneSectorGeometry({
      bearingEnd: 135,
      bearingStart: 45,
      center,
      radiusMeters: 50_000,
    }).coordinates[0] ?? [];
  const sensor =
    zoneSensorGeometry({
      bearingEnd: 135,
      bearingStart: 45,
      center,
      innerRadiusMeters: 20_000,
      outerRadiusMeters: 50_000,
    }).coordinates[0] ?? [];

  expect(widestStep(sector)).toBeLessThan(180);
  expect(Math.max(...longitudesOf(sector))).toBeGreaterThan(180);
  // The slice still opens and closes on its center, as written.
  expect(sector[0]).toEqual(center);
  expect(sector.at(-1)).toEqual(center);

  expect(widestStep(sensor)).toBeLessThan(180);
  // Both arcs lie east of the line, so every position of the band is past 180.
  expect(Math.min(...longitudesOf(sensor))).toBeGreaterThan(180);
});

test("a full-turn sensor astride the antimeridian keeps its slit ring continuous", () => {
  const ring =
    zoneSensorGeometry({
      bearingEnd: 0,
      bearingStart: 0,
      center: [179.9, -16.8],
      innerRadiusMeters: 20_000,
      outerRadiusMeters: 50_000,
    }).coordinates[0] ?? [];

  expect(widestStep(ring)).toBeLessThan(180);
  expect(Math.max(...longitudesOf(ring))).toBeGreaterThan(180);
});

test("a ring away from the antimeridian stays within -180 and 180", () => {
  const longitudes = longitudesOf(
    zoneCircleGeometry({ center: CENTER, radiusMeters: 50_000 }).coordinates[0] ?? [],
  );

  expect(Math.min(...longitudes)).toBeGreaterThan(-180);
  expect(Math.max(...longitudes)).toBeLessThan(180);
});

test("destinationPoint answers one position within -180 and 180, across the antimeridian too", () => {
  const east = destinationPoint([179.9, 0], 50_000, 90);
  const west = destinationPoint([-179.9, 0], 50_000, 270);

  expect(east[0]).toBeCloseTo(-179.65, 2);
  expect(west[0]).toBeCloseTo(179.65, 2);
});

test("isPolygonGeometry takes every shape the builders answer", () => {
  expect(isPolygonGeometry(zoneCircleGeometry({ center: CENTER, radiusMeters: 500 }))).toBe(true);
  expect(
    isPolygonGeometry(
      zoneSectorGeometry({ bearingEnd: 90, bearingStart: 0, center: CENTER, radiusMeters: 500 }),
    ),
  ).toBe(true);
  expect(
    isPolygonGeometry(
      zoneSensorGeometry({
        bearingEnd: 90,
        bearingStart: 0,
        center: CENTER,
        innerRadiusMeters: 200,
        outerRadiusMeters: 500,
      }),
    ),
  ).toBe(true);
});

test("isPolygonGeometry refuses what is no polygon a zone can be drawn from", () => {
  expect(isPolygonGeometry(null)).toBe(false);
  expect(isPolygonGeometry("Polygon")).toBe(false);
  expect(isPolygonGeometry({ type: "Polygon" })).toBe(false);
  expect(isPolygonGeometry({ coordinates: [], type: "Polygon" })).toBe(false);
  expect(isPolygonGeometry({ coordinates: [6, 45], type: "Point" })).toBe(false);
  expect(isPolygonGeometry({ coordinates: [[[6, 45]]], type: "Polygon" })).toBe(false);
});

test("a circle drawn with no edge count takes sixty-four edges, and its ring is closed", () => {
  const [ring = []] = zoneCircleGeometry({ center: CENTER, radiusMeters: 1_000 }).coordinates;

  expect(ring).toHaveLength(64 + 1);
  expect(ring.at(-1)).toEqual(ring[0]);
  expect(new Set(ring.slice(0, -1).map((position) => position.join(","))).size).toBe(64);
});

test("a sector drawn with no arc count takes thirty-two points on its arc, after the center", () => {
  const [ring = []] = zoneSectorGeometry({
    bearingEnd: 90,
    bearingStart: 0,
    center: CENTER,
    radiusMeters: 1_000,
  }).coordinates;

  // The center, the arc, and the center again to close the ring.
  expect(ring).toHaveLength(1 + 32 + 1);
  expect(ring[0]).toEqual(CENTER);
  expect(ring.at(-1)).toEqual(CENTER);
});

test("a sensor drawn with no arc count takes thirty-two points on each of its arcs", () => {
  const [ring = []] = zoneSensorGeometry({
    bearingEnd: 90,
    bearingStart: 0,
    center: CENTER,
    innerRadiusMeters: 500,
    outerRadiusMeters: 1_000,
  }).coordinates;

  expect(ring).toHaveLength(32 + 32 + 1);
  expect(ring.at(-1)).toEqual(ring[0]);
});

test("the schemas take the fewest and the most edges a shape is drawn with, and nothing past either", () => {
  const circle = { center: CENTER, radiusMeters: 1_000 };
  const sector = { bearingEnd: 90, bearingStart: 0, center: CENTER, radiusMeters: 1_000 };

  expect(zoneCircleParamsSchema.safeParse({ ...circle, segments: 8 }).success).toBe(true);
  expect(zoneCircleParamsSchema.safeParse({ ...circle, segments: 512 }).success).toBe(true);
  expect(zoneCircleParamsSchema.safeParse({ ...circle, segments: 7 }).success).toBe(false);
  expect(zoneCircleParamsSchema.safeParse({ ...circle, segments: 513 }).success).toBe(false);
  expect(zoneCircleParamsSchema.safeParse({ ...circle, segments: 64.5 }).success).toBe(false);

  expect(zoneSectorParamsSchema.safeParse({ ...sector, arcPoints: 2 }).success).toBe(true);
  expect(zoneSectorParamsSchema.safeParse({ ...sector, arcPoints: 512 }).success).toBe(true);
  expect(zoneSectorParamsSchema.safeParse({ ...sector, arcPoints: 1 }).success).toBe(false);
  expect(zoneSectorParamsSchema.safeParse({ ...sector, arcPoints: 513 }).success).toBe(false);
});

test("destinationPoint answers a point on the antimeridian as -180, whichever sign its origin is written with", () => {
  // The range is closed at -180 and open at 180, so the one meridian has one spelling.
  expect(destinationPoint([180, 0], 0, 0)[0]).toBe(-180);
  expect(destinationPoint([-180, 0], 0, 0)[0]).toBe(-180);
  expect(destinationPoint([180, 45], 10_000, 0)[0]).toBeCloseTo(-180, 9);
});

test("destinationPoint leaves a longitude inside the range as it is, and a distance of zero where it started", () => {
  expect(destinationPoint([179.999, 0], 0, 0)[0]).toBeCloseTo(179.999, 9);
  expect(destinationPoint([-179.999, 0], 0, 0)[0]).toBeCloseTo(-179.999, 9);
  expect(destinationPoint(CENTER, 0, 123)).toEqual([
    expect.closeTo(CENTER[0], 9),
    expect.closeTo(CENTER[1], 9),
  ]);
});

test("a circle near a pole keeps every vertex at its radius and at a latitude the globe has", () => {
  // Three kilometers from the pole, with a radius of five: the disc holds the pole.
  const center: [number, number] = [20, 89.973];
  const [ring = []] = zoneCircleGeometry({ center, radiusMeters: 5_000 }).coordinates;

  for (const position of ring) {
    const [longitude = 0, latitude = 0] = position;

    expect(latitude).toBeLessThanOrEqual(90);
    expect(latitude).toBeGreaterThan(89.9);
    expect(haversineMeters(center, [longitude, latitude])).toBeCloseTo(5_000, 0);
  }
  expect(ring.at(-1)).toEqual(ring[0]);
});

/** ringBetween is a closed square ring from one longitude to another, between two latitudes. */
const ringBetween = (west: number, east: number): Polygon => ({
  coordinates: [
    [
      [west, -17],
      [east, -17],
      [east, -16],
      [west, -16],
      [west, -17],
    ],
  ],
  type: "Polygon",
});

test("a ring that lies whole past 180 comes back inside the range by one turn", () => {
  // A zone seeded from 170 to 175 and dragged fourteen degrees east is answered from 184 to 189.
  expect(wrapZoneGeometryPastRange(ringBetween(184, 189))).toEqual(ringBetween(-176, -171));
});

test("a ring that lies whole below -180 comes back inside the range by one turn", () => {
  expect(wrapZoneGeometryPastRange(ringBetween(-189, -184))).toEqual(ringBetween(171, 176));
});

test("a ring astride the antimeridian is answered as it came, on the side its edit gave it", () => {
  const eastward = ringBetween(179.4, 180.6);
  const westward = ringBetween(-180.6, -179.4);

  expect(wrapZoneGeometryPastRange(eastward)).toBe(eastward);
  expect(wrapZoneGeometryPastRange(westward)).toBe(westward);
});

test("a ring inside the range, and one that touches the antimeridian, is answered as it came", () => {
  const inside = ringBetween(6, 6.1);
  const touchingEast = ringBetween(180, 185);
  const touchingWest = ringBetween(-185, -180);

  expect(wrapZoneGeometryPastRange(inside)).toBe(inside);
  expect(wrapZoneGeometryPastRange(touchingEast)).toBe(touchingEast);
  expect(wrapZoneGeometryPastRange(touchingWest)).toBe(touchingWest);
});

test("a ring several turns past the range comes back by as many turns as bring it inside", () => {
  expect(wrapZoneGeometryPastRange(ringBetween(544, 549))).toEqual(ringBetween(-176, -171));
  expect(wrapZoneGeometryPastRange(ringBetween(-549, -544))).toEqual(ringBetween(171, 176));
});

test("a ring brought back keeps its latitudes, its closing position and every member past the second", () => {
  const raised: Polygon = {
    coordinates: [
      [
        [184, -17, 12],
        [189, -17, 14],
        [189, -16, 9],
        [184, -17, 12],
      ],
    ],
    type: "Polygon",
  };

  const [ring = []] = wrapZoneGeometryPastRange(raised).coordinates;

  expect(ring).toEqual([
    [-176, -17, 12],
    [-171, -17, 14],
    [-171, -16, 9],
    [-176, -17, 12],
  ]);
  expect(ring.at(-1)).toEqual(ring[0]);
});

test("a polygon with a hole comes back with its hole, every ring by the same turns", () => {
  const holed: Polygon = {
    coordinates: [
      ringBetween(184, 189).coordinates[0] ?? [],
      [
        [185, -16.8],
        [186, -16.8],
        [186, -16.4],
        [185, -16.8],
      ],
    ],
    type: "Polygon",
  };

  expect(wrapZoneGeometryPastRange(holed).coordinates[1]).toEqual([
    [-175, -16.8],
    [-174, -16.8],
    [-174, -16.4],
    [-175, -16.8],
  ]);
});

test("a polygon that holds no position, or a longitude that is no number, is answered as it came", () => {
  const empty: Polygon = { coordinates: [], type: "Polygon" };
  const broken: Polygon = {
    coordinates: [
      [
        [Number.NaN, 0],
        [185, 0],
        [185, 1],
        [Number.NaN, 0],
      ],
    ],
    type: "Polygon",
  };

  expect(wrapZoneGeometryPastRange(empty)).toBe(empty);
  expect(wrapZoneGeometryPastRange(broken)).toBe(broken);
});

/** refusalOf is the sentences a schema refuses a value with, and none for a value it takes. */
const refusalOf = (
  schema: { safeParse: (value: unknown) => ZodSafeParseResult<unknown> },
  value: unknown,
): string[] => {
  const parsed = schema.safeParse(value);

  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
};

// Thirty degrees of arc from latitude 60 is a little under 3336 km on the declared sphere.
const POLE_REACH_SHORT_METERS = 3_300_000;
const POLE_REACH_LONG_METERS = 3_400_000;

test("a circle whose reach holds a pole is refused, with the pole named, and one short of it is taken", () => {
  const north = { center: [20, 60], radiusMeters: POLE_REACH_LONG_METERS };
  const south = { center: [20, -60], radiusMeters: POLE_REACH_LONG_METERS };

  expect(refusalOf(zoneCircleParamsSchema, north)).toEqual([expect.stringContaining("North Pole")]);
  expect(refusalOf(zoneCircleParamsSchema, south)).toEqual([expect.stringContaining("South Pole")]);
  expect(
    refusalOf(zoneCircleParamsSchema, { center: [20, 60], radiusMeters: POLE_REACH_SHORT_METERS }),
  ).toEqual([]);
});

test("a circle's refusal lands on its radius", () => {
  const parsed = zoneCircleParamsSchema.safeParse({
    center: [20, 60],
    radiusMeters: POLE_REACH_LONG_METERS,
  });

  expect(parsed.success ? [] : parsed.error.issues.map((issue) => issue.path)).toEqual([
    ["radiusMeters"],
  ]);
});

test("a sector is refused when the pole is within its sweep and its radius, and taken when its sweep looks away", () => {
  const towards = { bearingEnd: 45, bearingStart: 315, center: [20, 60] };
  const away = { bearingEnd: 135, bearingStart: 45, center: [20, 60] };

  expect(
    refusalOf(zoneSectorParamsSchema, { ...towards, radiusMeters: POLE_REACH_LONG_METERS }),
  ).toEqual([expect.stringContaining("North Pole")]);
  expect(
    refusalOf(zoneSectorParamsSchema, { ...towards, radiusMeters: POLE_REACH_SHORT_METERS }),
  ).toEqual([]);
  expect(
    refusalOf(zoneSectorParamsSchema, { ...away, radiusMeters: POLE_REACH_LONG_METERS }),
  ).toEqual([]);
  // Due south is the bearing of the South Pole, and a sweep from 135 to 225 holds it.
  expect(
    refusalOf(zoneSectorParamsSchema, {
      bearingEnd: 225,
      bearingStart: 135,
      center: [20, -60],
      radiusMeters: POLE_REACH_LONG_METERS,
    }),
  ).toEqual([expect.stringContaining("South Pole")]);
});

test("a sector whose sweep starts or ends on the pole's bearing holds the pole, and a full turn holds it", () => {
  const reach = { center: [20, 60], radiusMeters: POLE_REACH_LONG_METERS };

  expect(refusalOf(zoneSectorParamsSchema, { ...reach, bearingEnd: 90, bearingStart: 0 })).toEqual([
    expect.stringContaining("North Pole"),
  ]);
  expect(
    refusalOf(zoneSectorParamsSchema, { ...reach, bearingEnd: 360, bearingStart: 270 }),
  ).toEqual([expect.stringContaining("North Pole")]);
  expect(
    refusalOf(zoneSectorParamsSchema, { ...reach, bearingEnd: 120, bearingStart: 120 }),
  ).toEqual([expect.stringContaining("North Pole")]);
});

test("a sensor is refused when the pole is within its sweep and its outer radius, the band beyond the pole included", () => {
  const sweep = { bearingEnd: 45, bearingStart: 315, center: [20, 60] };

  // The pole lies between the two radii.
  expect(
    refusalOf(zoneSensorParamsSchema, {
      ...sweep,
      innerRadiusMeters: 1_000_000,
      outerRadiusMeters: POLE_REACH_LONG_METERS,
    }),
  ).toEqual([expect.stringContaining("North Pole")]);
  // The pole is nearer than the inner radius: the band lies beyond it, and its arcs cross the
  // meridian behind the pole, where a longitude counted on from the center's jumps a turn.
  expect(
    refusalOf(zoneSensorParamsSchema, {
      ...sweep,
      innerRadiusMeters: POLE_REACH_LONG_METERS,
      outerRadiusMeters: 3_600_000,
    }),
  ).toEqual([expect.stringContaining("North Pole")]);
  expect(
    refusalOf(zoneSensorParamsSchema, {
      ...sweep,
      innerRadiusMeters: 1_000_000,
      outerRadiusMeters: POLE_REACH_SHORT_METERS,
    }),
  ).toEqual([]);
});

test("a sensor's refusal lands on its outer radius", () => {
  const parsed = zoneSensorParamsSchema.safeParse({
    bearingEnd: 45,
    bearingStart: 315,
    center: [20, 60],
    innerRadiusMeters: 1_000_000,
    outerRadiusMeters: POLE_REACH_LONG_METERS,
  });

  expect(parsed.success ? [] : parsed.error.issues.map((issue) => issue.path)).toEqual([
    ["outerRadiusMeters"],
  ]);
});

/** The words a schema's refusal names each pole by. */
const poleWords: Record<ZonePole, string> = { north: "North Pole", south: "South Pole" };

test("a schema's refusal names the pole zoneReachPole answers for the same shape", () => {
  for (const latitude of [60, -60]) {
    const pole = zoneReachPole([20, latitude], POLE_REACH_LONG_METERS);
    const refused = refusalOf(zoneCircleParamsSchema, {
      center: [20, latitude],
      radiusMeters: POLE_REACH_LONG_METERS,
    });

    expect(pole).not.toBeNull();
    expect(refused).toEqual([expect.stringContaining(pole === null ? "" : poleWords[pole])]);
  }
});

test("a shape centred on a pole holds it, whatever its radius and its sweep", () => {
  expect(refusalOf(zoneCircleParamsSchema, { center: [0, 90], radiusMeters: 1 })).toEqual([
    expect.stringContaining("North Pole"),
  ]);
  expect(
    refusalOf(zoneSectorParamsSchema, {
      bearingEnd: 135,
      bearingStart: 45,
      center: [0, -90],
      radiusMeters: 500,
    }),
  ).toEqual([expect.stringContaining("South Pole")]);
});

test("zoneReachPole names the pole a reach holds, the nearer first, and none for a reach short of both", () => {
  expect(zoneReachPole([20, 60], POLE_REACH_LONG_METERS)).toBe("north");
  expect(zoneReachPole([20, -60], POLE_REACH_LONG_METERS)).toBe("south");
  expect(zoneReachPole([20, 60], POLE_REACH_SHORT_METERS)).toBeNull();
  expect(zoneReachPole([6.5, 45.5], 500)).toBeNull();
  // A reach longer than half the meridian holds both poles, and the nearer is named.
  expect(zoneReachPole([20, 10], 19_000_000)).toBe("north");
  expect(zoneReachPole([20, -10], 19_000_000)).toBe("south");
  // The nearer pole is behind the sweep and the farther one is inside it.
  expect(zoneReachPole([20, 10], 19_000_000, { bearingEnd: 225, bearingStart: 135 })).toBe("south");
});

test("zoneReachPole reads a sweep clockwise from its start, through north where its end is below", () => {
  const reach = POLE_REACH_LONG_METERS;

  expect(zoneReachPole([20, 60], reach, { bearingEnd: 10, bearingStart: 350 })).toBe("north");
  expect(zoneReachPole([20, 60], reach, { bearingEnd: 350, bearingStart: 10 })).toBeNull();
  expect(zoneReachPole([20, -60], reach, { bearingEnd: 350, bearingStart: 10 })).toBe("south");
});

test("a reach that ends exactly on a pole holds it", () => {
  const quarterMeridianMeters = (Math.PI / 2) * EARTH_RADIUS_METERS;

  expect(zoneReachPole([20, 0], quarterMeridianMeters)).toBe("north");
  expect(zoneReachPole([20, 0], quarterMeridianMeters - 1)).toBeNull();
});

test("a reach that is no number holds no pole, and an infinite one holds the nearer pole within its sweep", () => {
  expect(zoneReachPole([0, 0], Number.NaN)).toBeNull();
  expect(zoneReachPole([0, 90], Number.NaN)).toBeNull();
  expect(zoneReachPole([0, 10], Number.POSITIVE_INFINITY)).toBe("north");
  expect(zoneReachPole([0, -10], Number.POSITIVE_INFINITY)).toBe("south");
  expect(
    zoneReachPole([0, 10], Number.POSITIVE_INFINITY, { bearingEnd: 225, bearingStart: 135 }),
  ).toBe("south");
});

test("a center whose latitude is no number within -90 and 90 holds no pole, whatever its reach", () => {
  const reach = POLE_REACH_LONG_METERS;

  expect(zoneReachPole([0, Number.NaN], 1000)).toBeNull();
  expect(zoneReachPole([-33.87, 151.2], 500)).toBeNull();
  expect(zoneReachPole([20, 95], reach)).toBeNull();
  expect(zoneReachPole([20, -95], reach, { bearingEnd: 225, bearingStart: 135 })).toBeNull();
  expect(zoneReachPole([20, Number.POSITIVE_INFINITY], reach)).toBeNull();
  // The two bounds are latitudes of the sphere: a center on a pole holds it.
  expect(zoneReachPole([20, 90], 1)).toBe("north");
  expect(zoneReachPole([20, -90], 1)).toBe("south");
});

test("a center out of range is refused under its own member, and no pole is named beside it", () => {
  // Latitude and longitude swapped: the mistake a caller makes most.
  const swapped = { center: [-33.87, 151.2], radiusMeters: 500 };
  const sweep = { bearingEnd: 90, bearingStart: 0 };

  for (const refused of [
    refusalOf(zoneCircleParamsSchema, swapped),
    refusalOf(zoneSectorParamsSchema, { ...sweep, center: [0, 95], radiusMeters: 10 }),
    refusalOf(zoneSensorParamsSchema, {
      ...sweep,
      center: [0, -95],
      innerRadiusMeters: 5,
      outerRadiusMeters: 10,
    }),
  ]) {
    expect(refused).toHaveLength(1);
    expect(refused.join(" ")).not.toContain("Pole");
  }

  // A radius that is no number is refused the same way.
  const unmeasured = refusalOf(zoneCircleParamsSchema, {
    center: [0, 0],
    radiusMeters: Number.NaN,
  });
  expect(unmeasured).toHaveLength(1);
  expect(unmeasured.join(" ")).not.toContain("Pole");
});

test("a full-turn sensor is one ring cut by a slit along its start bearing, and never a Polygon with a hole", () => {
  const center: [number, number] = [6.5, 45.5];
  const polygon = zoneSensorGeometry({
    arcPoints: 9,
    bearingEnd: 90,
    bearingStart: 90,
    center,
    innerRadiusMeters: 400,
    outerRadiusMeters: 1_000,
  });
  const [ring = []] = polygon.coordinates;

  expect(polygon.coordinates).toHaveLength(1);
  // The outer circle, then the inner one backwards, then the first position again.
  expect(ring).toHaveLength(19);
  for (const position of ring.slice(0, 9)) {
    expect(haversineMeters(center, position)).toBeCloseTo(1_000, 0);
  }
  for (const position of ring.slice(9, 18)) {
    expect(haversineMeters(center, position)).toBeCloseTo(400, 0);
  }
  // Each circle opens and closes on the start bearing, so the two edges between them run along
  // that one radius: the slit.
  const [outerStart = [], outerEnd = [], innerEnd = [], innerStart = []] = [
    ring[0],
    ring[8],
    ring[9],
    ring[17],
  ];
  expect(outerEnd[0]).toBeCloseTo(outerStart[0] ?? 0, 9);
  expect(outerEnd[1]).toBeCloseTo(outerStart[1] ?? 0, 9);
  expect(innerStart[0]).toBeCloseTo(innerEnd[0] ?? 0, 9);
  expect(innerStart[1]).toBeCloseTo(innerEnd[1] ?? 0, 9);
  // Due east of the center, both ends of the slit sit on the center's latitude.
  expect(outerStart[1]).toBeCloseTo(innerStart[1] ?? 0, 4);
  expect(ring.at(-1)).toEqual(ring[0]);
});
