import { describe, expect, it } from "vite-plus/test";

import type { ProfileSample } from "../../../camera/rules/profileSamples.js";
import * as videoEntry from "../../index.js";
import { alongFlight, buildProfileCurve } from "./curve.js";

describe("alongFlight", () => {
  it("is the sample's distance over the flight's extent", () => {
    expect(alongFlight({ distanceKm: 0, progress: 0 }, 10)).toBe(0);
    expect(alongFlight({ distanceKm: 2.5, progress: 0.9 }, 10)).toBe(0.25);
    expect(alongFlight({ distanceKm: 10, progress: 1 }, 10)).toBe(1);
  });

  it("reads a director flight that ends before its route as a whole flight at its last frame", () => {
    // The flight covers four of the route's ten kilometers: its last frame is the right edge.
    expect(alongFlight({ distanceKm: 4, progress: 1 }, 4)).toBe(1);
  });

  it("answers the sample's own progress with no extent to divide by", () => {
    expect(alongFlight({ distanceKm: 0, progress: 0.4 }, null)).toBe(0.4);
    expect(alongFlight({ distanceKm: 0, progress: 0.4 }, 0)).toBe(0.4);
  });

  it("is published from the video entry, beside the renderer seam a host writes against", () => {
    // A host-written `ProfileRenderer` places its own cursor on the curve `buildProfileCurve`
    // answers, and this is the rule that curve's vertices are placed by.
    expect(videoEntry).toHaveProperty("alongFlight", alongFlight);
  });
});

/** A sample at a distance and an elevation, with every other reading left empty. */
const curveSample = (
  distanceKm: number,
  elevation: number | null,
  stated: Partial<ProfileSample> = {},
): ProfileSample => ({
  ascentM: null,
  climbAvgGradePercent: null,
  climbCategory: null,
  climbEndKm: null,
  distanceKm,
  elevation,
  progress: distanceKm / 10,
  segmentName: null,
  slopeDeg: null,
  speed: null,
  surface: null,
  waytype: null,
  ...stated,
});

describe("buildProfileCurve", () => {
  it("marks the summit on the first of two samples at the highest elevation", () => {
    const curve = buildProfileCurve([
      curveSample(0, 1_000),
      curveSample(4, 1_800),
      curveSample(6, 1_800),
      curveSample(10, 1_200),
    ]);

    expect(curve.maxElevation).toBe(1_800);
    expect(curve.highPointX).toBeCloseTo(0.4, 12);
  });

  it("plots no vertex for a sample with no elevation, between two that have one", () => {
    const curve = buildProfileCurve([
      curveSample(0, 1_000),
      curveSample(5, null),
      curveSample(10, 1_400),
    ]);

    expect(curve.points.map((point) => point.x)).toEqual([0, 1]);
    // The sample still counts for the flight's extent, which the two vertices are placed in.
    expect(curve.totalKm).toBe(10);
  });

  it("plots one vertex for each sample of a hold, all at the place the camera stands", () => {
    const curve = buildProfileCurve([
      curveSample(0, 1_000),
      curveSample(5, 1_200),
      curveSample(5, 1_200),
      curveSample(5, 1_200),
      curveSample(10, 1_400),
    ]);

    expect(curve.points.map((point) => point.x)).toEqual([0, 0.5, 0.5, 0.5, 1]);
    expect(new Set(curve.points.slice(1, 4).map((point) => point.y)).size).toBe(1);
  });

  it("reads the climb and the extent as the largest a sample states, in whatever order they come", () => {
    const curve = buildProfileCurve([
      curveSample(10, 1_400, { ascentM: 400 }),
      curveSample(0, 1_000, { ascentM: 0 }),
      curveSample(5, 1_200, { ascentM: 200 }),
    ]);

    expect(curve.totalAscentM).toBe(400);
    expect(curve.totalKm).toBe(10);
  });

  it("says a flight crosses segments only where its samples name more than one", () => {
    const one = buildProfileCurve([
      curveSample(0, 1_000, { segmentName: "Approach" }),
      curveSample(10, 1_400, { segmentName: "Approach" }),
    ]);
    const two = buildProfileCurve([
      curveSample(0, 1_000, { segmentName: "Approach" }),
      curveSample(10, 1_400, { segmentName: "Summit push" }),
    ]);
    const unnamed = buildProfileCurve([curveSample(0, 1_000), curveSample(10, 1_400)]);

    expect([one, two, unnamed].map((curve) => curve.hasMultipleSegments)).toEqual([
      false,
      true,
      false,
    ]);
  });

  it("carries each vertex's slope, a missing one as it is", () => {
    const curve = buildProfileCurve([
      curveSample(0, 1_000, { slopeDeg: 4 }),
      curveSample(10, 1_400),
    ]);

    expect(curve.points.map((point) => point.slopeDeg)).toEqual([4, null]);
  });

  it("answers a flight with no sample a curve of no vertex and no bound", () => {
    expect(buildProfileCurve([])).toEqual({
      hasMultipleSegments: false,
      highPointX: null,
      maxElevation: null,
      minElevation: null,
      points: [],
      totalAscentM: null,
      totalKm: null,
    });
  });

  it("hands each flight with no sample a curve of its own, so a vertex one caller adds reaches no other", () => {
    const first = buildProfileCurve([]);
    first.points.push({ slopeDeg: null, x: 0, y: 0 });

    expect(buildProfileCurve([]).points).toEqual([]);
  });
});
