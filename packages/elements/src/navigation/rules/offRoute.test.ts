import type { LineString } from "geojson";
import { describe, expect, it } from "vite-plus/test";

import { METERS_PER_DEGREE_MEAN_SPHERE } from "../../geo/rules/geodesy.js";
import { isOffRoute, isOffRouteAt, OFF_ROUTE_METERS } from "./offRoute.js";

const eastward: LineString = {
  coordinates: [
    [6.86, 45.85],
    [6.9, 45.85],
  ],
  type: "LineString",
};

describe("isOffRoute", () => {
  it("is on route at the threshold and within it, and off it past it", () => {
    expect(OFF_ROUTE_METERS).toBe(50);
    expect(isOffRoute(OFF_ROUTE_METERS)).toBe(false);
    expect(isOffRoute(OFF_ROUTE_METERS - 0.01)).toBe(false);
    expect(isOffRoute(OFF_ROUTE_METERS + 0.01)).toBe(true);
    expect(isOffRoute(Number.POSITIVE_INFINITY)).toBe(true);
  });
});

describe("isOffRouteAt", () => {
  it("measures a position to the route as a corridor is measured", () => {
    // A degree of latitude is the mean sphere's anywhere, so these offsets are exact in meters.
    const north = (meters: number): [number, number] => [
      6.88,
      45.85 + meters / METERS_PER_DEGREE_MEAN_SPHERE,
    ];

    expect(isOffRouteAt(north(0), [eastward])).toBe(false);
    expect(isOffRouteAt(north(49), [eastward])).toBe(false);
    expect(isOffRouteAt(north(51), [eastward])).toBe(true);
  });

  it("measures across the antimeridian the short way", () => {
    const across: LineString = {
      coordinates: [
        [-179.9998, -1],
        [-179.9998, 1],
      ],
      type: "LineString",
    };

    expect(isOffRouteAt([179.9999, 0], [across])).toBe(false);
  });

  it("is off a route of one vertex everywhere, its vertex included", () => {
    const point: LineString = { coordinates: [[6.88, 45.85]], type: "LineString" };

    expect(isOffRouteAt([6.88, 45.85], [point])).toBe(true);
  });
});
