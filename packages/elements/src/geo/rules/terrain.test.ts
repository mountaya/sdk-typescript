import { describe, expect, test } from "vite-plus/test";

import { slopeAspectFromNeighbours } from "./terrain.js";

describe("slopeAspectFromNeighbours", () => {
  test.each([
    ["north", { east: 1200, north: 1199, south: 1201, west: 1200 }, 0],
    ["east", { east: 1199, north: 1200, south: 1200, west: 1201 }, 90],
    ["south", { east: 1200, north: 1201, south: 1199, west: 1200 }, 180],
    ["west", { east: 1201, north: 1200, south: 1200, west: 1199 }, 270],
  ])("faces %s where the ground falls that way", (_way, neighbours, aspect) => {
    expect(slopeAspectFromNeighbours(neighbours, 45.9, 0.0001).aspect).toBeCloseTo(aspect, 9);
  });

  test("answers flat ground as a slope of 0 that faces nowhere", () => {
    expect(
      slopeAspectFromNeighbours({ east: 5, north: 5, south: 5, west: 5 }, 45.9, 0.0001),
    ).toEqual({ aspect: null, slope: 0 });
  });

  test("measures the east-west span shrunk by the latitude, so the same fall is steeper further north", () => {
    const neighbours = { east: 1199, north: 1200, south: 1200, west: 1201 };

    expect(slopeAspectFromNeighbours(neighbours, 60, 0.0001).slope).toBeGreaterThan(
      slopeAspectFromNeighbours(neighbours, 0, 0.0001).slope,
    );
  });
});
