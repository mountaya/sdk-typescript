import { expect, test } from "vite-plus/test";

import {
  EQUATORIAL_CIRCUMFERENCE_METERS,
  groundMetersPerPixel,
  METERS_PER_DEGREE_WEB_MERCATOR,
  TILE_SIZE_PX,
} from "./webMercator.js";

test("groundMetersPerPixel spans the circumference over the tile at zoom 0 on the equator", () => {
  expect(groundMetersPerPixel(0, 0)).toBeCloseTo(EQUATORIAL_CIRCUMFERENCE_METERS / TILE_SIZE_PX, 6);
});

test("groundMetersPerPixel halves with each zoom and narrows with the latitude's cosine", () => {
  expect(groundMetersPerPixel(1, 0)).toBeCloseTo(groundMetersPerPixel(0, 0) / 2, 6);
  expect(groundMetersPerPixel(0, 60)).toBeCloseTo(groundMetersPerPixel(0, 0) / 2, 6);
});

test("groundMetersPerPixel answers no span for a zoom that is no finite number", () => {
  expect(groundMetersPerPixel(Number.NaN, 0)).toBe(0);
  expect(groundMetersPerPixel(Number.POSITIVE_INFINITY, 0)).toBe(0);
});

test("METERS_PER_DEGREE_WEB_MERCATOR is the circumference over a turn", () => {
  expect(METERS_PER_DEGREE_WEB_MERCATOR * 360).toBeCloseTo(EQUATORIAL_CIRCUMFERENCE_METERS, 6);
});
