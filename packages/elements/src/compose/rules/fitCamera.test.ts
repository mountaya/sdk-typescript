import type { Map as MapLibreMap } from "maplibre-gl";
import { expect, test } from "vite-plus/test";

import { cameraForBounds } from "../../camera/rules/fit.js";
import { fitCameraOn } from "./fitCamera.js";

/**
 * A map whose container lays out at the size given. A stand-in rather than a map: the read asks
 * the renderer for its container and nothing else.
 */
const mapIn = (clientWidth: number, clientHeight: number): MapLibreMap =>
  ({ getContainer: () => ({ clientHeight, clientWidth }) }) as never;

/** A valley, 0.15 degrees wide and 0.1 high. */
const valley: [number, number, number, number] = [6.8, 45.8, 6.95, 45.9];

/** The zoom window a map is built with when it is given none. */
const unbounded = { max: 22, min: -2 };

test("frames a box on the canvas the map's container lays out", () => {
  const fit = { maxZoom: 15, padding: { bottom: 200, left: 300, right: 20, top: 20 } };

  expect(fitCameraOn(mapIn(1000, 600), valley, { ...fit, window: unbounded })).toEqual(
    cameraForBounds(valley, { ...fit, canvas: [1000, 600], window: unbounded }),
  );
});

test("frames a box on MapLibre's own canvas where the container lays out at none", () => {
  expect(fitCameraOn(mapIn(0, 0), valley, { window: unbounded })).toEqual(
    cameraForBounds(valley, { canvas: [400, 300], window: unbounded }),
  );
});

test("answers no camera where the padding leaves the canvas no room", () => {
  expect(fitCameraOn(mapIn(800, 600), valley, { padding: 300, window: unbounded })).toBeNull();
});
