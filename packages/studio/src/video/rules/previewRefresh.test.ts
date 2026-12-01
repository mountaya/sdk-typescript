import { expect, test } from "vite-plus/test";

import {
  type CameraPlan,
  cameraPlanGenerators,
  neutralDirectorPlan,
  type RouteGeometry,
  representativeStillFraction,
} from "@mountaya/elements/camera";

import { previewRefreshDisposition } from "./previewRefresh.js";

const route: RouteGeometry = {
  line: [
    [6, 45],
    [6.02, 45.01],
    [6.04, 45.02],
  ],
};

/** A preset plan with shots, whose representative still stands past its opening hold. */
const plan: CameraPlan = cameraPlanGenerators.smart(route, { targetDurationMs: 30_000 });

test("a plan changed under a playing rehearsal restarts the flight", () => {
  expect(previewRefreshDisposition({ fraction: 0.4, kind: "previewing" }, plan)).toEqual({
    kind: "restart",
  });
});

test("a plan changed under a parked preview parks on the new plan's representative fraction", () => {
  const disposition = previewRefreshDisposition({ kind: "idle" }, plan);

  expect(disposition).toEqual({ fraction: representativeStillFraction(plan), kind: "park" });
  // The fraction is the new plan's own: a preset parks past its opening hold.
  expect(disposition.kind === "park" ? disposition.fraction : 0).toBeGreaterThan(0);
});

test("a plan changed under a camera a seek parked parks again, and flies nothing", () => {
  // A scrub leaves the camera at rest on a frame: no rehearsal plays, so none restarts.
  expect(previewRefreshDisposition({ fraction: 0.6, kind: "parked" }, plan)).toEqual({
    fraction: representativeStillFraction(plan),
    kind: "park",
  });
});

test("a director's plan parks on its first frame", () => {
  expect(
    previewRefreshDisposition({ kind: "idle" }, neutralDirectorPlan({ targetDurationMs: 30_000 })),
  ).toEqual({ fraction: 0, kind: "park" });
});

test("a recording keeps the camera, and so does a wizard that is closed", () => {
  expect(
    previewRefreshDisposition({ fraction: 0.2, kind: "recording", phase: "recording" }, plan),
  ).toEqual({ kind: "keep" });
  expect(previewRefreshDisposition(null, plan)).toEqual({ kind: "keep" });
});
