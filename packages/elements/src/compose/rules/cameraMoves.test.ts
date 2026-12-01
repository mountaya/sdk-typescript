import { expect, test } from "vite-plus/test";

import { controlMoveTarget } from "./cameraMoves.js";

/** A camera turned and tilted, between the ends of the window a map is built with. */
const camera = { bearing: 37, center: [6.86, 45.83] as [number, number], pitch: 45, zoom: 12.4 };

/** The zoom window a map is built with when it is given none. */
const unbounded = { max: 22, min: -2 };

test("a zoom step moves one level from the zoom the camera stands at, unrounded", () => {
  expect(controlMoveTarget(camera, unbounded, "zoom-in")).toEqual({ ...camera, zoom: 13.4 });
  expect(controlMoveTarget(camera, unbounded, "zoom-out").zoom).toBeCloseTo(11.4, 12);
});

test("a zoom step past an end of the window stops at it", () => {
  expect(controlMoveTarget({ ...camera, zoom: 21.6 }, unbounded, "zoom-in").zoom).toBe(22);
  expect(controlMoveTarget({ ...camera, zoom: 2.5 }, { max: 22, min: 2 }, "zoom-out").zoom).toBe(2);
  expect(controlMoveTarget({ ...camera, zoom: 22 }, unbounded, "zoom-in").zoom).toBe(22);
});

test("a reset of north turns the bearing and the pitch to 0 and keeps the centre and the zoom", () => {
  expect(controlMoveTarget(camera, unbounded, "reset-north")).toEqual({
    bearing: 0,
    center: [6.86, 45.83],
    pitch: 0,
    zoom: 12.4,
  });
});
