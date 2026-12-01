import { expect, test } from "vite-plus/test";

import { generateSmartPlan } from "./modes.js";
import type { CameraShot, RouteGeometry } from "./plan.js";
import { clampPitch, clampZoom } from "./poseRanges.js";
import { buildCameraSpline, evalSpline } from "./spline.js";

test("clampPitch holds a pitch within the tilt a renderer takes", () => {
  expect(clampPitch(60)).toBe(60);
  expect(clampPitch(0)).toBe(0);
  expect(clampPitch(85)).toBe(85);
  expect(clampPitch(-5)).toBe(0);
  expect(clampPitch(120)).toBe(85);
  expect(clampPitch(Number.POSITIVE_INFINITY)).toBe(60);
});

test("clampZoom holds a zoom within the range a shot states one in", () => {
  expect(clampZoom(13.5)).toBe(13.5);
  expect(clampZoom(0)).toBe(0);
  expect(clampZoom(22)).toBe(22);
  expect(clampZoom(-1)).toBe(0);
  expect(clampZoom(30)).toBe(22);
  expect(clampZoom(Number.NEGATIVE_INFINITY)).toBe(14);
});

test("a pitch or a zoom that is no number reads as the neutral pose", () => {
  expect(clampPitch(Number.NaN)).toBe(60);
  expect(clampZoom(Number.NaN)).toBe(14);
});

test("a generator and the resolver answer one zoom for a value that is no number", () => {
  // A route written past a pole has no ground scale at its latitude, so a generator has nothing
  // to derive the zoom that frames it from, and a shot whose zoom is no number gives the
  // resolver nothing to interpolate. Both hold the value through one rule, so both answer one
  // zoom.
  const pastThePole: RouteGeometry = {
    line: [
      [6, 100],
      [6.1, 100],
      [6.2, 100],
    ],
  };
  const establishing = generateSmartPlan(pastThePole, { targetDurationMs: 20_000 }).shots[0];

  const shot: CameraShot = {
    at: 0.5,
    bearingMode: "follow",
    holdMs: 0,
    id: "s",
    pitchDeg: Number.NaN,
    speedScale: 1,
    zoom: Number.NaN,
  };
  const resolved = evalSpline(
    buildCameraSpline([shot], {
      line: [
        [6, 45],
        [6.2, 45],
      ],
    }),
    0.5,
  );

  expect(establishing?.zoom).toBe(resolved.zoom);
  expect(establishing?.zoom).toBe(clampZoom(Number.NaN));
  expect(resolved.pitch).toBe(clampPitch(Number.NaN));
});
