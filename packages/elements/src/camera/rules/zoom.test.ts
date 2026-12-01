import { expect, test } from "vite-plus/test";

import { TILE_ZOOM_MAX, TILE_ZOOM_MIN } from "../../geo/rules/camera.js";
import { groundMetersPerPixel } from "../../geo/rules/webMercator.js";
import * as cameraEntry from "../index.js";
import { modeEyeHeightMeters } from "./modes.js";
import { altitudeToZoom, zoomControlsDisabled, zoomLimitReached, zoomToAltitude } from "./zoom.js";

/**
 * expectRelative asserts a figure within a relative 1e-12 of the one pinned: room for the last
 * bit a degree gains or loses on its way to a radian, and for nothing larger.
 */
const expectRelative = (actual: number, expected: number): void => {
  expect(Math.abs(actual / expected - 1)).toBeLessThan(1e-12);
};

test("the zoom model shrinks the Web Mercator circumference by the latitude's cosine", () => {
  // Absolute figures, which the round trips below cannot give: a round trip holds under any
  // angle factor its two directions share. At the equator the cosine is one, so a zoom-0 tile's
  // 512 pixels span the whole circumference.
  expect(groundMetersPerPixel(0, 0)).toBe(40_075_016.686 / 512);
  expectRelative(groundMetersPerPixel(10, 45.85), 53.24138767511387);
  expectRelative(altitudeToZoom(8_000, 45), 13.019234191118963);
  expectRelative(zoomToAltitude(12, 45), 16_214.742310429368);
});

test("zoomToAltitude inverts altitudeToZoom across the flight zoom range", () => {
  // altitudeToZoom clamps to [4, 16], so the round-trip is exact only for zooms
  // whose altitude maps back inside that band. Sweep mid-range zooms at a few
  // latitudes and assert the round-trip recovers the zoom within tolerance.
  for (const zoom of [6, 8, 10, 12, 14]) {
    for (const latitude of [0, 45, 60]) {
      const altitude = zoomToAltitude(zoom, latitude);
      const roundTripped = altitudeToZoom(altitude, latitude);
      expect(roundTripped).toBeCloseTo(zoom, 5);
    }
  }
});

test("altitudeToZoom inverts zoomToAltitude across a range of altitudes", () => {
  // The other direction: an altitude in the band the flight uses maps to a zoom
  // and back to the same altitude. Altitudes here all yield an in-[4, 16] zoom (a
  // smaller altitude would clamp to zoom 16 and not round-trip).
  for (const altitude of [3_000, 8_000, 20_000, 100_000]) {
    for (const latitude of [0, 45]) {
      const zoom = altitudeToZoom(altitude, latitude);
      const roundTripped = zoomToAltitude(zoom, latitude);
      expect(roundTripped).toBeCloseTo(altitude, 3);
    }
  }
});

test("zoomToAltitude shrinks the altitude as the zoom climbs", () => {
  // A higher zoom is a closer camera, so the altitude must fall monotonically as
  // the zoom rises: the inverse relation the clearance pass relies on to widen
  // the view by lowering the zoom.
  const near = zoomToAltitude(15, 45);
  const far = zoomToAltitude(9, 45);
  expect(far).toBeGreaterThan(near);
});

test("zoomToAltitude returns a finite positive altitude for a non-finite zoom", () => {
  // A degenerate input must not produce NaN/Infinity downstream: the eye-height
  // math divides by the altitude, so the guard returns a safe positive meters.
  expect(zoomToAltitude(Number.NaN, 45)).toBeGreaterThan(0);
  expect(Number.isFinite(zoomToAltitude(Number.POSITIVE_INFINITY, 45))).toBe(true);
});

test("zoomToAltitude honours the live viewport height", () => {
  // The perspective model scales altitude with the canvas height, so a taller
  // viewport places the same zoom at a proportionally higher altitude.
  const nominal = zoomToAltitude(12, 45, 800);
  const taller = zoomToAltitude(12, 45, 1_600);
  expect(taller).toBeCloseTo(nominal * 2, 3);
});

test("the camera entry publishes the zoom a camera lands at on a point", () => {
  // One declaration for every surface that flies to a point naming no extent: a search result,
  // a zone's anchor, a tool call with no zoom. Inside the span tiles are baked for.
  expect(cameraEntry).toHaveProperty("POINT_ZOOM", 13);
  expect(cameraEntry.POINT_ZOOM).toBeGreaterThan(TILE_ZOOM_MIN);
  expect(cameraEntry.POINT_ZOOM).toBeLessThan(TILE_ZOOM_MAX);
});

test("the published cinematic eye height is the height the cinematic preset flies at", () => {
  expect(modeEyeHeightMeters.cinematic).toBe(cameraEntry.CINEMATIC_EYE_HEIGHT_METERS);
});

test.each([
  [14, { max: 14, min: 10 }, "ceiling"],
  [14.5, { max: 14, min: 10 }, "ceiling"],
  [10, { max: 14, min: 10 }, "floor"],
  [9, { max: 14, min: 10 }, "floor"],
  [12, { max: 14, min: 10 }, "none"],
  // Unrounded: a camera a fraction under the ceiling stands at neither end.
  [13.999, { max: 14, min: 10 }, "none"],
  [12, { max: 12, min: 12 }, "both"],
])("a camera at %s in %j stands at %s", (zoom, window, reached) => {
  expect(zoomLimitReached(zoom, window)).toBe(reached);
});

test("each end disables the zoom control toward it, and a window of one zoom both", () => {
  expect(zoomControlsDisabled).toEqual({
    both: ["zoom-in", "zoom-out"],
    ceiling: ["zoom-in"],
    floor: ["zoom-out"],
    none: [],
  });
});
