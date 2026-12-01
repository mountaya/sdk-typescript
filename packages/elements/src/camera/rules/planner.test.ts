import { expect, test, vi } from "vite-plus/test";

import type { CameraShot, RouteGeometry, ShotCamera } from "./plan.js";
import { createCameraPlan, defaultCameraOutput } from "./plan.js";
import { type CameraPlanner, measuredCameraPlanner, synchronousCameraPlanner } from "./planner.js";
import type { ProfileSample, ProfileSource } from "./profileSamples.js";

/**
 * The planner that decides which thread a flight is resolved on.
 *
 * It wraps work a caller can do for itself, so the properties worth holding differ from a host
 * seam's. There is no inert twin to check, because declining to resolve a flight is not a state
 * any surface renders. What matters instead is that the default answers exactly what the two
 * resolvers answer when called directly (anything else would make choosing a planner a behaviour
 * change), and that the measuring wrapper is exactly transparent, because an instrument that
 * altered what it measured would be worse than none.
 */

/** A short route, built the way the camera suite builds one: a flat polyline and nothing else. */
const itinerary: RouteGeometry = {
  line: [
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 0],
  ],
};

const shot = (at: number): CameraShot => ({
  at,
  bearingMode: "follow",
  holdMs: 0,
  id: `s${at}`,
  pitchDeg: 60,
  speedScale: 1,
  zoom: 14,
});

/** A real plan through the package's own constructor, so the fixture cannot drift from it. */
const plan = createCameraPlan({
  mode: "cinematic",
  output: { ...defaultCameraOutput, fps: 30 },
  shots: [shot(0), shot(1)],
});

/**
 * A source carrying no elevation and no bands, which is a real state: an itinerary whose
 * detail has loaded but whose analysis has not. Every categorical channel resolves null and
 * the sample count is the frame count, which is all these tests read.
 */
const source: ProfileSource = {
  elevationPoints: [],
  segmentSpans: [],
  slopeBands: [],
  surfaceBands: [],
  waytypeBands: [],
};

test("the default planner resolves a flight on the calling thread", () => {
  // The default has to answer what the resolver answers when called directly. A default that
  // differed would make choosing a planner a behaviour change dressed as a refactor.
  const poses = synchronousCameraPlanner().resolveTrack(plan, itinerary);

  expect(poses.length).toBeGreaterThan(0);
  expect(poses[0]).toMatchObject({ bearing: expect.any(Number), zoom: expect.any(Number) });
});

test("the measuring wrapper hands back exactly what the planner returned", () => {
  // Transparency is the whole contract of an instrument. This is identity, not equality: the
  // planner beneath memoizes its results, and a wrapper that copied or reshaped them would
  // silently discard that.
  const planner = synchronousCameraPlanner();
  const measured = measuredCameraPlanner(planner);

  expect(measured.resolveTrack(plan, itinerary)).toBe(planner.resolveTrack(plan, itinerary));
  expect(measured.resolveSamples(plan, itinerary, source)).toBe(
    planner.resolveSamples(plan, itinerary, source),
  );
});

test("the measuring wrapper reports a duration for each resolve", () => {
  // The number this exists to produce: whether a real plan on a real machine is worth moving
  // off the main thread. Under a few tens of milliseconds the answer is no, and the callback is
  // how a host finds that out without reading a devtools timeline.
  const durations: { name: string; durationMs: number }[] = [];
  const measured = measuredCameraPlanner(synchronousCameraPlanner(), (name, durationMs) => {
    durations.push({ durationMs, name });
  });

  measured.resolveTrack(plan, itinerary);
  measured.resolveSamples(plan, itinerary, source);

  expect(durations.map((entry) => entry.name)).toEqual([
    "mountaya.camera.resolveTrack",
    "mountaya.camera.resolveSamples",
  ]);
  for (const entry of durations) {
    expect(entry.durationMs).toBeGreaterThanOrEqual(0);
  }
});

test("the measuring wrapper forwards every argument, including the ones it cannot use", () => {
  // `sampler` and `clearanceStride` are what separate a preview resolve from a record one, and
  // dropping either is invisible: the poses still come back, resolved against no terrain at
  // full density, and the exported flight quietly stops clearing ridges.
  const resolveTrack = vi.fn((): ShotCamera[] => []);
  const resolveSamples = vi.fn((): ProfileSample[] => []);
  const sampler = () => 1_200;
  const inner: CameraPlanner = { resolveSamples, resolveTrack };

  measuredCameraPlanner(inner).resolveTrack(plan, itinerary, sampler, 4);

  expect(resolveTrack).toHaveBeenCalledWith(plan, itinerary, sampler, 4);
});

test("still measures where the runtime implements only the clock", () => {
  // `performance.now` is the member every runtime this package reaches has; `measure` is not.
  // A host collecting its own telemetry in one of those runtimes still gets its callback, which
  // is the half of this that is not a devtools convenience.
  const onMeasure = vi.fn();
  vi.stubGlobal("performance", { now: () => 0 });

  try {
    measuredCameraPlanner(synchronousCameraPlanner(), onMeasure).resolveTrack(plan, itinerary);
  } finally {
    vi.unstubAllGlobals();
  }

  expect(onMeasure).toHaveBeenCalledWith("mountaya.camera.resolveTrack", 0);
});
