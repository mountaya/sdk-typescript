import { fc, test as propertyTest } from "@fast-check/vitest";
import { describe, expect, test } from "vite-plus/test";

import type { CameraShot, RouteGeometry } from "./plan.js";
import { bearingDegBetween } from "./route.js";
import {
  buildCameraSpline,
  evalSpline,
  modeSmoothingSigmas,
  planDurationMs,
  sigmaFramesForMeters,
  smoothCircularSeries,
  smoothPositionSeries,
  smoothSeries,
  uniformCatmullRom,
  unwrapBearings,
} from "./spline.js";

const shot = (overrides: Partial<CameraShot>): CameraShot => ({
  at: 0,
  bearingDeg: 0,
  bearingMode: "value",
  holdMs: 0,
  id: "s",
  pitchDeg: 60,
  speedScale: 1,
  zoom: 14,
  ...overrides,
});

// An equator-aligned itinerary so progress maps cleanly onto longitude.
const itinerary: RouteGeometry = {
  line: [
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 0],
  ],
};

const variance = (values: readonly number[]): number => {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;

  return values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
};

test("evalSpline hits the endpoint pitch and zoom at t=0 and t=1", () => {
  const shots = [
    shot({ at: 0, id: "a", pitchDeg: 40, zoom: 10 }),
    shot({ at: 0.5, id: "b", pitchDeg: 70, zoom: 16 }),
    shot({ at: 1, id: "c", pitchDeg: 50, zoom: 12 }),
  ];
  const spline = buildCameraSpline(shots, itinerary, "cinematic");

  const start = evalSpline(spline, 0);
  const end = evalSpline(spline, 1);

  expect(start.pitch).toBeCloseTo(40, 5);
  expect(start.zoom).toBeCloseTo(10, 5);
  expect(end.pitch).toBeCloseTo(50, 5);
  expect(end.zoom).toBeCloseTo(12, 5);
});

test("evalSpline takes the centre from the itinerary endpoints", () => {
  const shots = [shot({ at: 0, id: "a" }), shot({ at: 1, id: "b" })];
  const spline = buildCameraSpline(shots, itinerary, "cinematic");

  expect(evalSpline(spline, 0).center[0]).toBeCloseTo(0, 5);
  expect(evalSpline(spline, 1).center[0]).toBeCloseTo(3, 5);
});

test("evalSpline interpolates bearing the short way across the 360/0 wrap", () => {
  const shots = [
    shot({ at: 0, bearingDeg: 350, id: "a" }),
    shot({ at: 1, bearingDeg: 10, id: "b" }),
  ];
  const spline = buildCameraSpline(shots, itinerary, "cinematic");

  const mid = evalSpline(spline, 0.5).bearing;
  // The short way from 350 to 10 passes through 0, not through 180.
  const distanceToZero = Math.min(mid, 360 - mid);
  expect(distanceToZero).toBeLessThan(5);
});

test("evalSpline yields a static framing for a one-shot plan", () => {
  const shots = [shot({ at: 0, id: "only", pitchDeg: 55, zoom: 13 })];
  const spline = buildCameraSpline(shots, itinerary, "cinematic");

  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    const pose = evalSpline(spline, t);
    expect(pose.pitch).toBeCloseTo(55, 5);
    expect(pose.zoom).toBeCloseTo(13, 5);
  }
});

test("evalSpline returns a usable pose for an empty spline", () => {
  const spline = buildCameraSpline([], itinerary, "director");

  const pose = evalSpline(spline, 0.5);

  expect(pose.center[0]).toBeCloseTo(1.5, 5);
  expect(pose.pitch).toBeGreaterThan(0);
  expect(pose.zoom).toBeGreaterThan(0);
});

test("evalSpline clamps the parameter to the itinerary endpoints", () => {
  const shots = [shot({ at: 0, id: "a" }), shot({ at: 1, id: "b" })];
  const spline = buildCameraSpline(shots, itinerary, "cinematic");

  expect(evalSpline(spline, -1).center[0]).toBeCloseTo(0, 5);
  expect(evalSpline(spline, 2).center[0]).toBeCloseTo(3, 5);
});

test("uniformCatmullRom returns endpoint values outside the knot range", () => {
  const knots = [0, 0.25, 0.5, 0.75, 1];
  const values = [10, 12, 16, 14, 11];

  expect(uniformCatmullRom(knots, values, -1)).toBe(10);
  expect(uniformCatmullRom(knots, values, 2)).toBe(11);
});

test("uniformCatmullRom passes through its control points at the knots", () => {
  const knots = [0, 0.25, 0.5, 0.75, 1];
  const values = [10, 12, 16, 14, 11];

  expect(uniformCatmullRom(knots, values, 0.5)).toBeCloseTo(16, 5);
});

test("smoothSeries reduces the variance of a noisy series", () => {
  const noisy = [0, 20, 0, 20, 0, 20, 0, 20, 0, 20];
  const smoothed = smoothSeries(noisy, 2);

  expect(variance(smoothed)).toBeLessThan(variance(noisy));
});

test("smoothSeries keeps a constant series constant", () => {
  const constant = [12, 12, 12, 12, 12];

  for (const value of smoothSeries(constant, 1.5)) {
    expect(value).toBeCloseTo(12, 6);
  }
});

test("smoothCircularSeries averages across the 360/0 wrap without jumping to 180", () => {
  const wrapped = [350, 355, 0, 5, 10];
  const smoothed = smoothCircularSeries(wrapped, 1.5);

  for (const value of smoothed) {
    const distanceToZero = Math.min(value, 360 - value);
    expect(distanceToZero).toBeLessThan(20);
  }
});

test("sigmaFramesForMeters converts an itinerary-meter σ to the proportional frame-sample σ", () => {
  // 120 m of σ over a 1200 m itinerary at 600 frames spans a tenth of the itinerary, i.e.
  // 60 frame samples: sigmaMeters * frameCount / routeLengthMeters.
  expect(sigmaFramesForMeters(120, 600, 1_200)).toBeCloseTo(60, 6);
});

test("sigmaFramesForMeters is duration-invariant for a fixed itinerary-distance fraction", () => {
  // The same σ-as-fraction-of-itinerary yields the same FRACTION of the frame grid no
  // matter how many frames the grid has: 200 m over a 1000 m itinerary is a fifth of the
  // itinerary either way, so the frame σ is a fifth of the frame count at both grids.
  const short = sigmaFramesForMeters(200, 90, 1_000);
  const long = sigmaFramesForMeters(200, 1_800, 1_000);
  expect(short / 90).toBeCloseTo(long / 1_800, 6);
});

test("sigmaFramesForMeters clamps to a small floor so a short flight still smooths", () => {
  // A tiny σ relative to the itinerary over a short grid would convert to a sub-sample
  // window; the floor (~2) keeps a light smoothing pass rather than a no-op.
  expect(sigmaFramesForMeters(1, 30, 100_000)).toBeGreaterThanOrEqual(2);
});

test("sigmaFramesForMeters caps the window at a third of the frame grid", () => {
  // A σ wider than the itinerary would otherwise span the whole grid; the ceiling at
  // frameCount / 3 keeps the window from swallowing the entire flight.
  expect(sigmaFramesForMeters(10_000, 90, 100)).toBeCloseTo(30, 6);
});

test("sigmaFramesForMeters falls back to a third of the grid for a zero-length itinerary", () => {
  // A degenerate itinerary (no measurable length) would divide by zero; the fallback is
  // a moderate window proportional to the grid instead of a blow-up.
  expect(sigmaFramesForMeters(120, 90, 0)).toBeCloseTo(30, 6);
});

test("planDurationMs adds the shot holds to the target duration", () => {
  const duration = planDurationMs({
    mode: "smart",
    output: {
      aspect: "16:9",
      format: "mp4",
      fps: 30,
      preset: "widescreen",
      quality: "high",
      resolution: "1080p",
    },
    shots: [shot({ at: 0, holdMs: 1_000, id: "a" }), shot({ at: 1, holdMs: 500, id: "b" })],
    targetDurationMs: 20_000,
    version: 1,
  });

  expect(duration).toBe(21_500);
});

test("unwrapBearings accumulates the shortest arc so a 350->10 step is a small positive delta", () => {
  // 350 -> 10 is +20 the short way (through 360/0), not -340: the unwrapped series
  // is monotone with a small step a scalar spline can interpolate without the wrap.
  const unwrapped = unwrapBearings([350, 10]);

  expect(unwrapped[0]).toBe(350);
  expect(unwrapped[1]).toBeCloseTo(370, 6);
});

test("unwrapBearings resolves an antipodal step to a deterministic positive arc", () => {
  // 90 -> 270 is a 180° tie; the unwrap picks the positive arc deterministically, so
  // it never collapses the way independent cos/sin splines do at antipodal values.
  const unwrapped = unwrapBearings([90, 270]);

  expect(unwrapped[1]).toBeCloseTo(270, 6);
});

test("unwrapBearings returns an empty or singleton series unchanged", () => {
  expect(unwrapBearings([])).toEqual([]);
  expect(unwrapBearings([42])).toEqual([42]);
});

test("evalSpline follows the live itinerary tangent with full follow weight on a follow leg", () => {
  // Both keyframes follow, so the heading is the per-frame itinerary tangent (not a
  // sparse keyframe sample) and the follow weight is 1. On the eastward equator
  // itinerary the tangent is due east (90°).
  const shots = [
    shot({ at: 0, bearingMode: "follow", id: "a" }),
    shot({ at: 1, bearingMode: "follow", id: "b" }),
  ];
  const spline = buildCameraSpline(shots, itinerary, "smart");

  const pose = evalSpline(spline, 0.5);
  expect(pose.followWeight).toBe(1);
  expect(pose.bearing).toBeCloseTo(90, 3);
});

test("evalSpline interpolates authored bearings with zero follow weight on a non-follow leg", () => {
  // Both keyframes are value-bearing, so the heading comes from the keyframe
  // interpolation (unwrapped) and the follow weight is 0: the camera holds the
  // authored bearings, ignoring the itinerary tangent.
  const shots = [
    shot({ at: 0, bearingDeg: 30, bearingMode: "value", id: "a" }),
    shot({ at: 1, bearingDeg: 80, bearingMode: "value", id: "b" }),
  ];
  const spline = buildCameraSpline(shots, itinerary, "cinematic");

  const start = evalSpline(spline, 0);
  const end = evalSpline(spline, 1);
  expect(start.followWeight).toBe(0);
  expect(end.followWeight).toBe(0);
  expect(start.bearing).toBeCloseTo(30, 4);
  expect(end.bearing).toBeCloseTo(80, 4);
});

test("evalSpline hits a non-follow keyframe bearing exactly on a mixed leg", () => {
  // A value shot adjacent to follow shots: the smoothstep blend is oriented so the
  // weight is exactly 0 at the value keyframe, so its authored bearing is hit
  // exactly there, and the follow weight rises toward the following neighbour.
  const shots = [
    shot({ at: 0, bearingMode: "follow", id: "a" }),
    shot({ at: 0.5, bearingDeg: 200, bearingMode: "value", id: "v" }),
    shot({ at: 1, bearingMode: "follow", id: "b" }),
  ];
  const spline = buildCameraSpline(shots, itinerary, "cinematic");

  const atValue = evalSpline(spline, 0.5);
  expect(atValue.bearing).toBeCloseTo(200, 4);
  expect(atValue.followWeight).toBeCloseTo(0, 6);

  // A little past the value keyframe the follow weight has risen off 0.
  const past = evalSpline(spline, 0.75);
  expect(past.followWeight).toBeGreaterThan(0);
});

test("smoothCircularSeries carries the previous value when the window mean cancels", () => {
  // A perfectly antipodal alternation (0, 180, 0, 180, ...) has a window mean vector
  // that cancels to ~0; the degenerate guard carries the previous output (the raw
  // value at the first frame) rather than snapping to an arbitrary atan2 angle. The
  // result is finite and deterministic.
  const antipodal = [0, 180, 0, 180, 0, 180, 0, 180];
  const smoothed = smoothCircularSeries(antipodal, 1.5);

  for (const value of smoothed) {
    expect(Number.isFinite(value)).toBe(true);
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(360);
  }

  // Deterministic across calls.
  expect(smoothCircularSeries(antipodal, 1.5)).toEqual(smoothed);
});

/**
 * The circular pass written out by hand, sample by sample: the weighted mean of the cosines and
 * of the sines of the entries within three sigmas, read back as an angle.
 */
const circularPassByHand = (values: readonly number[], sigmaSamples: number): number[] => {
  const radiansPerDegree = Math.PI / 180;
  const sigma = Math.max(1e-3, sigmaSamples);
  const reach = Math.max(1, Math.ceil(sigma * 3));
  const out: number[] = [];
  for (let i = 0; i < values.length; i += 1) {
    let cosines = 0;
    let sines = 0;
    let weights = 0;
    for (let j = Math.max(0, i - reach); j <= Math.min(values.length - 1, i + reach); j += 1) {
      const value = values[j];
      if (value === undefined || !Number.isFinite(value)) {
        continue;
      }

      const weight = Math.exp(-((j - i) * (j - i)) / (2 * sigma * sigma));
      cosines += Math.cos(value * radiansPerDegree) * weight;
      sines += Math.sin(value * radiansPerDegree) * weight;
      weights += weight;
    }

    if (weights === 0) {
      out.push(values[i] ?? 0);
    } else if (Math.hypot(cosines / weights, sines / weights) < 1e-3) {
      out.push(i === 0 ? (values[0] ?? 0) : (out[i - 1] ?? 0));
    } else {
      const mean = Math.atan2(sines / weights, cosines / weights) * (180 / Math.PI);
      out.push(((mean % 360) + 360) % 360);
    }
  }

  return out;
};

/** A heading as a route can hold one, or an entry that is no finite number. */
const headingOrGap = fc.oneof(
  { arbitrary: fc.double({ max: 720, min: -720, noNaN: true }), weight: 8 },
  { arbitrary: fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY), weight: 1 },
);

propertyTest.prop([
  fc.array(headingOrGap, { maxLength: 40 }),
  fc.oneof(fc.double({ max: 30, min: 0, noNaN: true }), fc.constantFrom(1e-6, 1.5, 400)),
])(
  "smoothCircularSeries is the one Gaussian pass over the cosines and the sines, digit for digit",
  (values, sigmaSamples) => {
    expect(smoothCircularSeries(values, sigmaSamples)).toEqual(
      circularPassByHand(values, sigmaSamples),
    );
  },
);

test("smoothCircularSeries weighs its window as smoothSeries weighs one", () => {
  // Headings within a quarter turn: the mean of the cosines and of the sines is the plain
  // pass over each, so the two smoothers share one kernel.
  const headings = [10, 14, 22, 31, 37, 40, 52, 58];
  const radiansPerDegree = Math.PI / 180;
  const cosines = smoothSeries(
    headings.map((heading) => Math.cos(heading * radiansPerDegree)),
    2,
  );
  const sines = smoothSeries(
    headings.map((heading) => Math.sin(heading * radiansPerDegree)),
    2,
  );

  expect(smoothCircularSeries(headings, 2)).toEqual(
    headings.map((_, index) => {
      const mean = Math.atan2(sines[index] ?? 0, cosines[index] ?? 0) * (180 / Math.PI);

      // Written within a turn the way the pass writes it, so the last digits agree.
      return ((mean % 360) + 360) % 360;
    }),
  );
});

test("smoothCircularSeries answers a sigma that is no number with each heading as it is written", () => {
  // No window can be read under such a sigma, so nothing is weighed and no heading is turned
  // into 0 to 360 on the way.
  expect(smoothCircularSeries([370, -10, 20], Number.NaN)).toEqual([370, -10, 20]);
  expect(smoothCircularSeries([Number.POSITIVE_INFINITY, 5, 725], Number.NaN)).toEqual([
    Number.POSITIVE_INFINITY,
    5,
    725,
  ]);
});

test("smoothCircularSeries keeps an entry that is no number where nothing finite is in reach", () => {
  expect(smoothCircularSeries([Number.NaN, Number.NaN], 1)).toEqual([Number.NaN, Number.NaN]);
  expect(smoothCircularSeries([Number.POSITIVE_INFINITY], 1)).toEqual([Number.POSITIVE_INFINITY]);
  expect(smoothCircularSeries([], 1)).toEqual([]);
});

test("modeSmoothingSigmas keeps each preset's smoothing distinct and channel-ordered", () => {
  const { cinematic, drone, smart } = modeSmoothingSigmas;

  // drone smooths over the most itinerary-distance (a floaty, less reactive feel),
  // cinematic the least (tight and reactive), smart between, distinct enough that
  // the three presets do not collapse to the same motion. Pinned so a tune cannot
  // silently flatten the modes into one another on any channel.
  expect(drone.center).toBeGreaterThan(smart.center);
  expect(smart.center).toBeGreaterThan(cinematic.center);
  expect(drone.pitchZoom).toBeGreaterThan(smart.pitchZoom);
  expect(smart.pitchZoom).toBeGreaterThan(cinematic.pitchZoom);
  expect(drone.bearing).toBeGreaterThan(smart.bearing);
  expect(smart.bearing).toBeGreaterThan(cinematic.bearing);

  // Within every mode the channel ordering holds (bearing tracks sooner than
  // framing, which tracks sooner than the ground path), so heading leads the
  // re-frame which leads the centre glide.
  for (const sigmas of Object.values(modeSmoothingSigmas)) {
    expect(sigmas.bearing).toBeLessThan(sigmas.pitchZoom);
    expect(sigmas.pitchZoom).toBeLessThan(sigmas.center);
  }
});

test("uniformCatmullRom never collapses toward zero across the first and last segments", () => {
  // The clamped neighbour index at the first/last segment duplicates the endpoint
  // knot (t0 == t1 / t2 == t3). The blend must take the analytic limit there:
  // dividing the cancelled numerator by an epsilon instead would manufacture a
  // phantom zero control value that drags every camera channel (zoom, pitch,
  // bearing) toward 0 across the whole opening and closing legs of every flight.
  const knots = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];
  const values = [13.5, 15.4, 15.3, 15.2, 15.2, 15.1, 15.1, 15.1, 13.5];

  for (let step = 0; step <= 1_000; step += 1) {
    const value = uniformCatmullRom(knots, values, step / 1_000);

    // Catmull-Rom overshoot past the knot range is bounded by the neighbour
    // slopes (well under one unit here), nothing remotely like a dive to 0.
    expect(value).toBeGreaterThan(12.5);
    expect(value).toBeLessThan(16.5);
  }
});

// A route heading due north along a meridian, and a loop that ends where it starts.
const northbound: RouteGeometry = {
  line: [
    [6, 45],
    [6, 45.1],
    [6, 45.2],
  ],
};
const loop: RouteGeometry = {
  line: [
    [6, 45],
    [6.1, 45],
    [6.1, 45.1],
    [6, 45.1],
    [6, 45],
  ],
};

test("a locked shot holds the heading of the shot before it", () => {
  // The vocabulary's own sentence. The route heads north, the first shot looks east, and the
  // locked shot after it keeps looking east.
  const spline = buildCameraSpline(
    [
      shot({ at: 0, bearingDeg: 90, bearingMode: "value" }),
      shot({ at: 0.5, bearingMode: "locked" }),
    ],
    northbound,
  );

  expect(spline.bearings).toEqual([90, 90]);
});

test("a run of locked shots holds the heading of the last shot that chose one", () => {
  const spline = buildCameraSpline(
    [
      shot({ at: 0, bearingDeg: 215, bearingMode: "value" }),
      shot({ at: 0.25, bearingMode: "locked" }),
      shot({ at: 0.5, bearingMode: "locked" }),
      shot({ at: 0.75, bearingDeg: 30, bearingMode: "value" }),
      shot({ at: 1, bearingMode: "locked" }),
    ],
    northbound,
  );

  expect(spline.bearings).toEqual([215, 215, 215, 30, 30]);
});

test("a locked shot after a follow shot holds the heading the route had at that shot", () => {
  const spline = buildCameraSpline(
    [shot({ at: 0, bearingMode: "follow" }), shot({ at: 0.6, bearingMode: "locked" })],
    {
      line: [
        [6, 45],
        [6, 45.1],
        [6.2, 45.1],
      ],
    },
  );

  // The route sets out north and turns east later: the locked shot keeps north.
  expect(spline.bearings[0]).toBeCloseTo(0, 4);
  expect(spline.bearings[1]).toBe(spline.bearings[0]);
});

test("a locked first shot, with no shot before it, holds the route's first-to-last heading", () => {
  expect(
    buildCameraSpline([shot({ at: 0, bearingMode: "locked" })], northbound).bearings[0],
  ).toBeCloseTo(0, 4);
  expect(
    buildCameraSpline([shot({ at: 0, bearingMode: "locked" })], itinerary).bearings[0],
  ).toBeCloseTo(90, 4);
});

test("a locked first shot over a loop holds the heading the loop sets out on", () => {
  // A loop ends where it starts, so its first and last vertices give no heading. It sets out
  // east, and north would be a heading the route never states.
  expect(buildCameraSpline([shot({ at: 0, bearingMode: "locked" })], loop).bearings[0]).toBeCloseTo(
    bearingDegBetween([6, 45], [6.1, 45]),
    6,
  );
  expect(bearingDegBetween([6, 45], [6.1, 45])).toBeCloseTo(90, 1);
});

test("smoothPositionSeries keeps both ends of an advancing series where they were", () => {
  // A plain Gaussian over an advancing series pulls its ends inward, which would start a
  // flight partway along the route and end it short of the finish.
  const advancing = Array.from(
    { length: 40 },
    (_, index) => index * 0.01 + Math.sin(index) * 0.002,
  );
  const smoothed = smoothPositionSeries(advancing, 4);

  expect(smoothed.length).toBe(advancing.length);
  expect(smoothed[0]).toBeCloseTo(advancing[0] ?? 0, 12);
  expect(smoothed[39]).toBeCloseTo(advancing[39] ?? 0, 12);
  expect(smoothSeries(advancing, 4)[0]).toBeGreaterThan(advancing[0] ?? 0);
});

test("smoothPositionSeries smooths the interior of the series", () => {
  const noisy = Array.from(
    { length: 60 },
    (_, index) => index * 0.01 + (index % 2 ? 0.004 : -0.004),
  );
  const smoothed = smoothPositionSeries(noisy, 3);
  const steps = (series: readonly number[]): number[] =>
    series.slice(1).map((value, index) => value - (series[index] ?? 0));

  expect(variance(steps(smoothed.slice(10, 50)))).toBeLessThan(
    variance(steps(noisy.slice(10, 50))) / 100,
  );
});

test("smoothPositionSeries answers a straight advance as it is, at every sample", () => {
  // A centre that advances steadily has nothing to smooth. Re-pinned by one ramp over the whole
  // series, its second sample of thirty reads 6.0066 for 6.01: the flight sets out slower than
  // the route does, and catches up further along.
  const straight = Array.from({ length: 30 }, (_, index) => 6 + index * 0.01);
  const smoothed = smoothPositionSeries(straight, 5);

  expect(smoothed[1]).toBeCloseTo(6.01, 9);
  for (let index = 0; index < straight.length; index += 1) {
    expect(smoothed[index]).toBeCloseTo(straight[index] ?? 0, 9);
  }
});

test("smoothPositionSeries leaves the interior as the plain low-pass leaves it", () => {
  // A wiggle in the first stretch moves the start's correction. The samples further from both
  // ends than the kernel reaches hold no part of it: there the series is the Gaussian's own.
  const sigma = 3;
  const reach = Math.ceil(sigma * 3);
  const advancing = Array.from(
    { length: 80 },
    (_, index) => index * 0.01 + (index < 6 ? Math.sin(index * 2) * 0.02 : 0),
  );
  const plain = smoothSeries(advancing, sigma);
  const smoothed = smoothPositionSeries(advancing, sigma);

  for (let index = reach; index < advancing.length - reach; index += 1) {
    expect(smoothed[index]).toBeCloseTo(plain[index] ?? 0, 12);
  }
  // The ends are the series' own, which the plain pass pulls inward.
  expect(smoothed[0]).toBe(advancing[0]);
  expect(smoothed[79]).toBe(advancing[79]);
  expect(plain[79]).toBeLessThan(advancing[79] ?? 0);
});

test("smoothPositionSeries keeps an advancing series advancing through both ends", () => {
  const advancing = Array.from({ length: 31 }, (_, index) => 6 + index * 0.01 + (index % 3) * 1e-3);
  const smoothed = smoothPositionSeries(advancing, 5);

  for (let index = 1; index < smoothed.length; index += 1) {
    expect(smoothed[index]).toBeGreaterThan(smoothed[index - 1] ?? 0);
  }
});

test.each([
  ["sixty samples under a kernel that reaches ninety", 60, 30],
  ["ten samples under a kernel that reaches fifteen", 10, 5],
  ["three samples under a kernel that reaches fifteen", 3, 5],
  ["two samples under a kernel that reaches three hundred", 2, 100],
])(
  "smoothPositionSeries answers a straight advance as it is where the kernel is longer than the series: %s",
  (_label, length, sigma) => {
    // The reflection through an end is as long as the series. A kernel that reads past it meets
    // the reflection's own end, and with the far end standing in for every sample beyond, sixty
    // samples at a sigma of thirty set out at 0.98 of the route's step and reach 1.21 of it.
    const step = 0.01;
    const straight = Array.from({ length }, (_, index) => 6 + index * step);
    const smoothed = smoothPositionSeries(straight, sigma);

    expect(Math.ceil(sigma * 3)).toBeGreaterThan(length - 1);
    for (let index = 0; index < length; index += 1) {
      expect(smoothed[index]).toBeCloseTo(straight[index] ?? 0, 9);
    }
  },
);

test("smoothPositionSeries continues a short series through each end in turn, at its own advance", () => {
  // Past the reflection the series runs on as itself, one turn further along: the same samples,
  // raised by twice what the series gains from its first value to its last. A wiggle on a short
  // series is smoothed toward the line through its ends, and not toward its far end.
  const wiggled = [6, 6.014, 6.016, 6.03, 6.04];
  const smoothed = smoothPositionSeries(wiggled, 40);

  expect(smoothed[0]).toBe(6);
  expect(smoothed[4]).toBe(6.04);
  for (let index = 1; index < 4; index += 1) {
    expect(smoothed[index]).toBeCloseTo(6 + index * 0.01, 3);
  }
});

test("smoothPositionSeries reads a kernel far longer than the series without walking each turn", () => {
  // Two samples under a kernel that reads three million entries either side: every entry is
  // one arithmetic step from the series, however many turns away it stands.
  const smoothed = smoothPositionSeries([6, 6.01], 1_000_000);

  expect(smoothed).toEqual([6, 6.01]);
});

/**
 * counted answers a series that counts each entry read from it and refuses a read past
 * `ceiling`, so a rule that walks its kernel's reach fails where it would otherwise never end.
 */
const counted = (
  values: readonly number[],
  ceiling: number,
): { readonly reads: () => number; readonly series: readonly number[] } => {
  let reads = 0;
  const series = new Proxy(values, {
    get(target, key, receiver) {
      if (typeof key === "string" && key !== "length") {
        reads += 1;
        if (reads > ceiling) {
          throw new Error(`The rule read more than ${ceiling} entries of the series.`);
        }
      }

      return Reflect.get(target, key, receiver);
    },
  });

  return { reads: () => reads, series };
};

describe.each([
  ["no finite number", Number.POSITIVE_INFINITY],
  ["far past the series", 1e9],
])("a σ that is %s", (_label, sigma) => {
  const advancing = Array.from(
    { length: 30 },
    (_, index) => 6 + index * 0.01 + (index % 2) * 0.002,
  );
  // What a pass may read: every entry of the series for each sample, a few times over.
  const ceiling = 8 * advancing.length * advancing.length;

  test("smoothSeries reads the series alone, and answers its mean at every sample", () => {
    const { series } = counted(advancing, ceiling);
    const mean = advancing.reduce((sum, value) => sum + value, 0) / advancing.length;

    const smoothed = smoothSeries(series, sigma);

    expect(smoothed).toHaveLength(advancing.length);
    for (const value of smoothed) {
      expect(value).toBeCloseTo(mean, 6);
    }
  });

  test("smoothPositionSeries reads no further than the series is long, and keeps both ends", () => {
    const { series } = counted(advancing, ceiling);

    const smoothed = smoothPositionSeries(series, sigma);

    const first = advancing[0] ?? 0;
    const last = advancing.at(-1) ?? 0;
    expect(smoothed).toHaveLength(advancing.length);
    expect(smoothed[0]).toBe(first);
    expect(smoothed.at(-1)).toBe(last);
    // The wiggle is smoothed toward the line through the two ends.
    const step = (last - first) / (advancing.length - 1);
    for (let index = 1; index < advancing.length - 1; index += 1) {
      expect(smoothed[index]).toBeCloseTo(first + index * step, 3);
    }
  });
});

test("smoothPositionSeries pins both ends of a series shorter than its kernel", () => {
  const short = [6, 6.03, 6.04];
  const smoothed = smoothPositionSeries(short, 5);

  expect(smoothed[0]).toBe(6);
  expect(smoothed[2]).toBe(6.04);
  expect(smoothed[1]).toBeGreaterThan(6);
  expect(smoothed[1]).toBeLessThan(6.04);
});

test("smoothPositionSeries answers a series too short to smooth as a copy of it", () => {
  const single = [6.5];

  expect(smoothPositionSeries([], 3)).toEqual([]);
  expect(smoothPositionSeries(single, 3)).toEqual([6.5]);
  expect(smoothPositionSeries(single, 3)).not.toBe(single);
});

test("smoothPositionSeries carries a series that runs past 180 across the antimeridian", () => {
  // The centre channel of a route across the line, written continuously: the smoothed series
  // advances with it and never dips toward the prime meridian.
  const across = Array.from({ length: 40 }, (_, index) => 179.8 + index * 0.01);
  const smoothed = smoothPositionSeries(across, 4);

  for (const value of smoothed) {
    expect(value).toBeGreaterThanOrEqual(179.8 - 1e-9);
    expect(value).toBeLessThanOrEqual(180.19 + 1e-9);
  }
});

test("smoothPositionSeries reads past an entry that is no finite number", () => {
  const holed = [0, 1, Number.NaN, 3, 4];
  const smoothed = smoothPositionSeries(holed, 1);

  expect(smoothed[0]).toBeCloseTo(0, 12);
  expect(smoothed[4]).toBeCloseTo(4, 12);
  expect(smoothed.every(Number.isFinite)).toBe(true);
});
