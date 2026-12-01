import { expect, expectTypeOf, test } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { metersToRoute } from "../../geo/rules/corridor.js";
import { haversineMeters } from "../../geo/rules/geodesy.js";
import type { TerrainSampler } from "./clearance.js";
import { cameraPlanGenerators, generateSmartPlan } from "./modes.js";
import type { CameraOutput, CameraPlan, CameraShot, RouteGeometry, ShotCamera } from "./plan.js";
import { createCameraPlan, defaultCameraOutput } from "./plan.js";
import { cumulativeMeters } from "./route.js";
import { planDurationMs } from "./spline.js";
import {
  clearanceStrideFor,
  posePlanSignature,
  representativeStillFraction,
  resolveCameraTrack,
  resolveFrameProgressions,
  resolveRouteMarkers,
} from "./track.js";

const itinerary: RouteGeometry = {
  line: [
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 0],
  ],
};

/**
 * pointToSegmentDistanceMeters is the planar perpendicular distance, in meters,
 * from a point to the nearest of a polyline's segments. Each vertex is projected to
 * local equirectangular meters about the point's latitude (exact at the small spans
 * the marker assertions use), the point is projected onto each segment with the
 * parameter clamped to [0, 1] so an endpoint is the nearest feature past a segment's
 * extent, and the smallest distance over all segments is returned. A marker that
 * lies on the itinerary polyline yields ~0. Kept local to these tests rather than
 * importing a geometry helper so the on-segment assertion is self-contained.
 */
const pointToSegmentDistanceMeters = (
  point: [number, number],
  line: [number, number][],
): number => {
  const metersPerDegLat = 111_320;
  const metersPerDegLng = metersPerDegLat * Math.cos((point[1] * Math.PI) / 180);
  const px = point[0] * metersPerDegLng;
  const py = point[1] * metersPerDegLat;

  let best = Number.POSITIVE_INFINITY;
  for (let index = 1; index < line.length; index += 1) {
    const a = line[index - 1];
    const b = line[index];
    if (!a || !b) {
      continue;
    }

    const ax = a[0] * metersPerDegLng;
    const ay = a[1] * metersPerDegLat;
    const bx = b[0] * metersPerDegLng;
    const by = b[1] * metersPerDegLat;
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSq = dx * dx + dy * dy;
    const t =
      lengthSq === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / lengthSq));
    const cx = ax + dx * t;
    const cy = ay + dy * t;
    best = Math.min(best, Math.hypot(px - cx, py - cy));
  }

  return best;
};

const shot = (overrides: Partial<CameraShot>): CameraShot => ({
  at: 0,
  bearingMode: "follow",
  holdMs: 0,
  id: "s",
  pitchDeg: 60,
  speedScale: 1,
  zoom: 14,
  ...overrides,
});

/**
 * PlanOverrides loosens a camera plan to the shape these tests author: every plan
 * field optional and `output` a partial, so a case can set just the fps or aspect
 * and leave the rest of the encoder configuration to the shared defaults.
 */
type PlanOverrides = Partial<Omit<CameraPlan, "output">> & { output?: Partial<CameraOutput> };

/**
 * plan builds a camera plan from a partial, then re-applies targetDurationMs directly.
 *
 * The resolver maths is duration-agnostic and these cases assert exact frame counts for short
 * durations (4–6 s) that sit below the wizard's 20 s authoring floor, so the override after the
 * build keeps the resolver exercised at those lengths.
 *
 * The output partial is merged onto `defaultCameraOutput` rather than parsed through the
 * studio's `cameraPlanSchema`. Those defaults are the same object the schema reads its own
 * from, so the fixture is identical either way, and an elements suite that parsed through the
 * studio's schema would be a suite reaching a package that depends on it.
 */
const plan = (overrides: PlanOverrides = {}): CameraPlan => {
  const { targetDurationMs, output, ...rest } = overrides;
  const built = createCameraPlan({
    mode: "cinematic",
    ...rest,
    output: { ...defaultCameraOutput, ...output },
  });

  return targetDurationMs === undefined ? built : { ...built, targetDurationMs };
};

test("the frame count is ceil(planDurationMs / 1000 * fps)", () => {
  // No holds, so the plan's wall-clock is the base duration: 4 s * 30 fps.
  const track = resolveCameraTrack(
    plan({
      output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
      shots: [shot({ at: 0, id: "a" }), shot({ at: 1, id: "b" })],
      targetDurationMs: 4_000,
    }),
    itinerary,
  );

  expect(track).toHaveLength(120);
});

test("the frame count honours a 24 fps output", () => {
  const track = resolveCameraTrack(
    plan({
      output: { aspect: "16:9", format: "mp4", fps: 24, resolution: "1080p" },
      shots: [shot({ at: 0, id: "a" }), shot({ at: 1, id: "b" })],
      targetDurationMs: 5_000,
    }),
    itinerary,
  );

  expect(track).toHaveLength(120);
});

test("an empty-shots plan still yields a non-empty track", () => {
  const track = resolveCameraTrack(
    plan({
      mode: "director",
      output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
      shots: [],
      targetDurationMs: 6_000,
    }),
    itinerary,
  );

  expect(track.length).toBe(180);
  expect(track[0]).toBeDefined();
});

test("an empty-shots plan sweeps the camera across the whole itinerary", () => {
  const track = resolveCameraTrack(
    plan({
      mode: "director",
      output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
      shots: [],
      targetDurationMs: 6_000,
    }),
    itinerary,
  );

  const first = track[0];
  const last = track[track.length - 1];
  expect(first?.center[0]).toBeCloseTo(0, 4);
  expect(last?.center[0]).toBeCloseTo(3, 4);
});

test("every resolved pose carries finite, in-range framing", () => {
  const track = resolveCameraTrack(
    plan({
      output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
      shots: [
        shot({ at: 0, id: "a", pitchDeg: 50, zoom: 12 }),
        shot({ at: 0.5, id: "b", pitchDeg: 70, zoom: 16 }),
        shot({ at: 1, id: "c", pitchDeg: 55, zoom: 13 }),
      ],
      targetDurationMs: 4_000,
    }),
    itinerary,
  );

  for (const pose of track) {
    expect(Number.isFinite(pose.pitch)).toBe(true);
    expect(pose.pitch).toBeGreaterThanOrEqual(0);
    expect(pose.pitch).toBeLessThanOrEqual(85);
    expect(pose.zoom).toBeGreaterThanOrEqual(0);
    expect(pose.zoom).toBeLessThanOrEqual(22);
    expect(pose.bearing).toBeGreaterThanOrEqual(0);
    expect(pose.bearing).toBeLessThan(360);
  }
});

test("a hold extends the time the camera dwells at its keyframe", () => {
  const held = resolveCameraTrack(
    plan({
      output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
      shots: [shot({ at: 0, holdMs: 4_000, id: "a" }), shot({ at: 1, id: "b" })],
      targetDurationMs: 4_000,
    }),
    itinerary,
  );

  // Frame count derives from planDurationMs: the 4 s hold extends the count
  // along with the wall-clock, (4 s + 4 s) * 30 fps = 240 frames, so an encoder
  // stamping 1/fps per frame plays the dwell at its real duration.
  expect(held).toHaveLength(240);
  // With a 4 s intro hold over an 8 s total flight, the camera is still near the
  // itinerary start at the halfway frame rather than at the midpoint.
  const middle = held[Math.floor(held.length / 2)];
  expect(middle?.center[0]).toBeLessThan(1);
});

test("preview and export share one wall-clock: the fixed-fps track spans planDurationMs", () => {
  // The rehearsal paces the pose grid over planDurationMs while the encoder
  // stamps one frame per 1/fps: the two run the same total only if the grid is
  // sized to the plan's full wall-clock, holds included. A 4 s flight carrying
  // 1.5 s + 0.5 s of holds must therefore export (4 + 2) s * 30 fps of frames.
  const flightPlan = plan({
    output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
    shots: [
      shot({ at: 0, holdMs: 1_500, id: "a" }),
      shot({ at: 0.5, holdMs: 500, id: "b" }),
      shot({ at: 1, id: "c" }),
    ],
    targetDurationMs: 4_000,
  });

  const track = resolveCameraTrack(flightPlan, itinerary);

  expect(track).toHaveLength(
    Math.ceil((planDurationMs(flightPlan) / 1_000) * flightPlan.output.fps),
  );
  expect(track.length / flightPlan.output.fps).toBeCloseTo(6, 9);
});

test("an itinerary of many tiny turns yields a steady camera path that still spans it", () => {
  // A generally-eastward itinerary buried under a high-frequency lateral zigzag
  // (GPS-noise-like tiny turns): the camera centre must glide over the wiggle
  // rather than trace every vertex, yet still start and end on the itinerary.
  const line: [number, number][] = [];
  for (let index = 0; index <= 200; index += 1) {
    const t = index / 200;
    line.push([6 + t * 0.4, 45 + (index % 2 === 0 ? 0.002 : -0.002)]);
  }

  const noisyRoute: RouteGeometry = { line };
  const track = resolveCameraTrack(
    plan({
      mode: "smart",
      output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
      shots: [shot({ at: 0, id: "a" }), shot({ at: 1, id: "b" })],
      targetDurationMs: 20_000,
    }),
    noisyRoute,
  );

  const pathMeters = (points: [number, number][]): number => {
    const cumulative = cumulativeMeters(points);

    return cumulative[cumulative.length - 1] ?? 0;
  };

  // The smoothed centre rounds out the zigzag, so the camera travels a far
  // shorter, steadier path than tracing every vertex of the noisy itinerary.
  expect(pathMeters(track.map((pose) => pose.center))).toBeLessThan(pathMeters(line) * 0.7);

  // ...but the flight still starts and ends on the itinerary (endpoints are re-pinned).
  expect(track[0]?.center[0]).toBeCloseTo(6, 2);
  expect(track[track.length - 1]?.center[0]).toBeCloseTo(6.4, 2);
});

test("distance-domain smoothing is duration-invariant: a short and a long flight smooth the same itinerary-distance", () => {
  // A generally-eastward itinerary under a high-frequency lateral zigzag (GPS-noise-like
  // tiny turns). Because the smoothing σ is an itinerary DISTANCE, the same itinerary flown
  // over a short and a long duration must smooth the same stretch of trail, so the
  // smoothed centre path rounds the zigzag by the same amount in both. A time-domain
  // σ would over-smooth the short flight (its fixed-seconds window spans a larger
  // fraction of the itinerary), shortening its centre path far more than the long one.
  const line: [number, number][] = [];
  for (let index = 0; index <= 200; index += 1) {
    const t = index / 200;
    line.push([6 + t * 0.06, 45 + (index % 2 === 0 ? 0.00008 : -0.00008)]);
  }

  const noisyRoute: RouteGeometry = { line };
  const flightPlan = (targetDurationMs: number): CameraPlan =>
    plan({
      mode: "cinematic",
      output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
      shots: [shot({ at: 0, id: "a" }), shot({ at: 1, id: "b" })],
      targetDurationMs,
    });

  const pathMeters = (points: [number, number][]): number => {
    const cumulative = cumulativeMeters(points);

    return cumulative[cumulative.length - 1] ?? 0;
  };

  // The metric is the smoothed centre-path length as a fraction of the raw itinerary
  // length: how much the camera straightened the wiggle. It is independent of the
  // duration if and only if the smoothing window spans the same itinerary distance.
  const shortTrack = resolveCameraTrack(flightPlan(4_000), noisyRoute);
  const longTrack = resolveCameraTrack(flightPlan(40_000), noisyRoute);
  const rawLength = pathMeters(line);
  const shortRatio = pathMeters(shortTrack.map((pose) => pose.center)) / rawLength;
  const longRatio = pathMeters(longTrack.map((pose) => pose.center)) / rawLength;

  // Both flights round the zigzag substantially (a real spatial smoothing), and the
  // two straightening ratios land close together: the short flight is not
  // over-smoothed relative to the long one.
  expect(shortRatio).toBeLessThan(0.9);
  expect(longRatio).toBeLessThan(0.9);
  expect(Math.abs(shortRatio - longRatio)).toBeLessThan(0.1);
});

test("a mid-itinerary ridge reframes the camera there when a terrain sampler is supplied", () => {
  // A tall band of terrain straddling the middle of the itinerary. With the DEM sampler
  // injected, the clearance pass must reframe the camera over the ridge region
  // (tilting toward top-down, where a lower pitch slides the eye over the trail,
  // widening the view with a lower zoom, or both), so the camera clears the ridge,
  // while a flat sampler leaves the framing alone. The reframing fires where the ridge
  // actually crosses the eye→trail sightline (around it, not necessarily on the single
  // frame whose centre is the band's midpoint), so the test scans the ridge frames
  // rather than probing one.
  const ridge: TerrainSampler = ([lng]) => (lng > 1.2 && lng < 1.8 ? 7_000 : 100);
  const flat: TerrainSampler = () => 100;
  const flightPlan = plan({
    output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
    shots: [shot({ at: 0, id: "a" }), shot({ at: 1, id: "b" })],
    targetDurationMs: 6_000,
  });

  const withRidge = resolveCameraTrack(flightPlan, itinerary, ridge);
  const withFlat = resolveCameraTrack(flightPlan, itinerary, flat);

  // At least one frame over the ridge band is reframed off the flat baseline on
  // pitch or zoom; the flat run is the un-cleared reference at the same frame.
  const reframed = withRidge.some((pose, index) => {
    const base = withFlat[index];
    if (!base) {
      return false;
    }

    return pose.pitch < base.pitch - 1e-6 || pose.zoom < base.zoom - 1e-6;
  });
  expect(reframed).toBe(true);
});

test("the resolved track is identical with no sampler and with an all-null sampler", () => {
  // The clearance is opt-in: without a sampler the track is the un-cleared output,
  // and a sampler that never reports coverage imposes no constraint, so the two
  // resolve to the same poses. This pins the no-regression guarantee for the embed
  // and every render-free caller that flies without a map.
  const nullSampler: TerrainSampler = () => null;
  const flightPlan = plan({
    output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
    shots: [shot({ at: 0, id: "a", zoom: 13 }), shot({ at: 1, id: "b", zoom: 13 })],
    targetDurationMs: 4_000,
  });

  const withoutSampler = resolveCameraTrack(flightPlan, itinerary);
  const withNullSampler = resolveCameraTrack(flightPlan, itinerary, nullSampler);

  expect(withNullSampler).toEqual(withoutSampler);
});

test("resolveRouteMarkers returns one marker per frame, matching the track length", () => {
  const flightPlan = plan({
    output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
    shots: [shot({ at: 0, id: "a" }), shot({ at: 1, id: "b" })],
    targetDurationMs: 4_000,
  });

  const markers = resolveRouteMarkers(flightPlan, itinerary);
  const track = resolveCameraTrack(flightPlan, itinerary);

  // 4 s * 30 fps = 120 frames, and the marker array aligns frame-for-frame with the
  // pose array so the map can set markers[i] on pose i.
  expect(markers).toHaveLength(120);
  expect(markers).toHaveLength(track.length);
});

test("every resolveRouteMarkers point lies on the itinerary", () => {
  // The itinerary runs along the equator from lng 0 to lng 3, so every marker (the
  // exact itinerary point at its frame's progress) sits on a segment (perpendicular
  // distance ~0) and within the longitude span, unlike the smoothed camera centre
  // which may glide off the path.
  const markers = resolveRouteMarkers(
    plan({
      output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
      shots: [shot({ at: 0, id: "a" }), shot({ at: 1, id: "b" })],
      targetDurationMs: 6_000,
    }),
    itinerary,
  );

  for (const marker of markers) {
    expect(pointToSegmentDistanceMeters(marker, itinerary.line)).toBeLessThan(1e-6);
    expect(marker[0]).toBeGreaterThanOrEqual(0);
    expect(marker[0]).toBeLessThanOrEqual(3);
  }
});

test("the first marker is the itinerary start and the last is the itinerary end", () => {
  const markers = resolveRouteMarkers(
    plan({
      output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
      shots: [shot({ at: 0, id: "a" }), shot({ at: 1, id: "b" })],
      targetDurationMs: 6_000,
    }),
    itinerary,
  );

  const first = markers[0];
  const last = markers[markers.length - 1];
  expect(first?.[0]).toBeCloseTo(0, 4);
  expect(first?.[1]).toBeCloseTo(0, 4);
  expect(last?.[0]).toBeCloseTo(3, 4);
  expect(last?.[1]).toBeCloseTo(0, 4);
});

test("a hold freezes the marker near the itinerary start across the dwell", () => {
  // A 4 s intro hold over an 8 s total flight: at the halfway frame the marker is
  // still near the start, the same way the camera dwells there (resolveRouteMarkers
  // shares the timeline mapping resolveCameraTrack uses).
  const markers = resolveRouteMarkers(
    plan({
      output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
      shots: [shot({ at: 0, holdMs: 4_000, id: "a" }), shot({ at: 1, id: "b" })],
      targetDurationMs: 4_000,
    }),
    itinerary,
  );

  const middle = markers[Math.floor(markers.length / 2)];
  expect(middle?.[0]).toBeLessThan(1);
});

test("an empty-shots plan still sweeps the marker across the whole itinerary", () => {
  const markers = resolveRouteMarkers(
    plan({
      mode: "director",
      output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
      shots: [],
      targetDurationMs: 6_000,
    }),
    itinerary,
  );

  expect(markers).toHaveLength(180);
  expect(markers[0]?.[0]).toBeCloseTo(0, 4);
  expect(markers[markers.length - 1]?.[0]).toBeCloseTo(3, 4);
});

/**
 * sparseVertexLine is a four-leg itinerary whose vertices are spaced kilometers apart
 * and whose legs change heading sharply at each vertex (a long staircase). Sparse
 * vertices are where a Gaussian marker smoothing would visibly drift: the symmetric
 * window straddling a far-apart vertex pair would pull the dot well off the chord. Each
 * marker must still land exactly on a segment.
 */
const sparseVertexLine = (): [number, number][] => [
  [6, 45],
  [6.04, 45.02],
  [6.05, 45],
  [6.09, 45.03],
  [6.1, 45],
];

/**
 * hairpinLine is an eastward run into a tight 180° switchback and back west: the
 * itinerary reverses heading across a few closely-spaced vertices. A perpendicular
 * smoothing window centred on the turn cuts the corner the hardest here, so the dot
 * drifts farthest off the polyline; every exact marker must still sit on a segment.
 */
const hairpinLine = (): [number, number][] => [
  [6, 45],
  [6.02, 45],
  [6.03, 45],
  [6.031, 45.0008],
  [6.03, 45.0016],
  [6.01, 45.0016],
  [5.99, 45.0016],
];

const onSegmentFlightPlan = (): CameraPlan =>
  plan({
    mode: "cinematic",
    output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
    shots: [shot({ at: 0, id: "a" }), shot({ at: 1, id: "b" })],
    targetDurationMs: 20_000,
  });

test("every marker lies exactly on a multi-segment itinerary", () => {
  // The marker is sampled on the polyline, never smoothed, so on the straight
  // east-west multi-segment itinerary every dot sits on a segment (perpendicular
  // distance ~0) rather than gliding off it the way the smoothed camera centre may.
  const markers = resolveRouteMarkers(onSegmentFlightPlan(), itinerary);

  for (const marker of markers) {
    expect(pointToSegmentDistanceMeters(marker, itinerary.line)).toBeLessThan(1e-6);
  }
});

test("every marker lies exactly on a sparse-vertex itinerary", () => {
  // Sparse, far-apart vertices are where a Gaussian marker smoothing would visibly pull
  // the dot off the chord. Sampling exactly on the polyline keeps every marker on a
  // segment regardless of the gap between vertices.
  const line = sparseVertexLine();
  const markers = resolveRouteMarkers(onSegmentFlightPlan(), { line });

  for (const marker of markers) {
    expect(pointToSegmentDistanceMeters(marker, line)).toBeLessThan(1e-6);
  }
});

test("every marker lies exactly on a hairpin itinerary", () => {
  // The hairpin reverses the itinerary heading across a few close vertices, the worst
  // case for a perpendicular smoothing window, which would cut the corner. The exact
  // sample sits on a segment through the switchback, so the dot tracks the trail around
  // the bend.
  const line = hairpinLine();
  const markers = resolveRouteMarkers(onSegmentFlightPlan(), { line });

  for (const marker of markers) {
    expect(pointToSegmentDistanceMeters(marker, line)).toBeLessThan(1e-6);
  }
});

test("the marker endpoints stay pinned to the itinerary start and finish on a hairpin", () => {
  // The exact samples at fraction 0 and 1 are the itinerary's first and last vertices,
  // so the dot begins at the start and ends at the finish with no explicit re-pin,
  // even on the hairpin itinerary whose ends face opposite directions.
  const line = hairpinLine();
  const markers = resolveRouteMarkers(onSegmentFlightPlan(), { line });

  const first = markers[0];
  const last = markers[markers.length - 1];
  const start = line[0];
  const end = line[line.length - 1];
  expect(first?.[0]).toBeCloseTo(start?.[0] ?? 0, 9);
  expect(first?.[1]).toBeCloseTo(start?.[1] ?? 0, 9);
  expect(last?.[0]).toBeCloseTo(end?.[0] ?? 0, 9);
  expect(last?.[1]).toBeCloseTo(end?.[1] ?? 0, 9);
});

test("resolveRouteMarkers is deterministic", () => {
  // The marker path is a pure function of the plan and itinerary, so resolving twice
  // returns bit-identical arrays.
  const flightPlan = onSegmentFlightPlan();
  const line = hairpinLine();

  expect(resolveRouteMarkers(flightPlan, { line })).toEqual(
    resolveRouteMarkers(flightPlan, { line }),
  );
});

test("the flight accelerates out of the start and decelerates into the finish", () => {
  // A hold-free two-shot plan is one travel leg carrying the lone-leg trapezoid:
  // the per-frame progress deltas ramp up over the acceleration window, cruise at
  // a constant rate, and ramp back down toward zero into the final frame, so the
  // camera, the marker, and every overlay number ease to a stop instead of
  // freezing mid-stride on the last frame.
  const fractions = resolveFrameProgressions(
    plan({
      output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
      shots: [shot({ at: 0, id: "a" }), shot({ at: 1, id: "b" })],
      targetDurationMs: 20_000,
    }),
  );

  const deltas: number[] = [];
  for (let i = 1; i < fractions.length; i += 1) {
    deltas.push((fractions[i] ?? 0) - (fractions[i - 1] ?? 0));
  }

  // The edge deltas sit well under the cruise rate: the flight genuinely leaves
  // standstill and lands back on it.
  const cruise = deltas[Math.floor(deltas.length / 2)] ?? 0;
  expect(deltas[0] ?? 0).toBeLessThan(cruise * 0.5);
  expect(deltas[deltas.length - 1] ?? 0).toBeLessThan(cruise * 0.5);

  // The ramps are monotone: non-decreasing across the acceleration window,
  // non-increasing across the deceleration window (piecewise-linear sub-nodes make
  // them stepwise, hence the epsilon).
  const ramp = Math.floor(deltas.length * 0.25);
  for (let i = 1; i < ramp; i += 1) {
    expect(deltas[i] ?? 0).toBeGreaterThanOrEqual((deltas[i - 1] ?? 0) - 1e-12);
  }

  for (let i = deltas.length - ramp; i < deltas.length; i += 1) {
    expect(deltas[i] ?? 0).toBeLessThanOrEqual((deltas[i - 1] ?? 0) + 1e-12);
  }

  // The easing redistributes time within the leg only: the flight still spans the
  // whole itinerary in the same frame count.
  expect(fractions[0]).toBe(0);
  expect(fractions[fractions.length - 1]).toBeCloseTo(1, 9);
});

test("a preset flight leaves its intro hold gently rather than at full travel speed", () => {
  // A generated preset dwells on its intro beat, then must accelerate away: the
  // first travelling frames after the hold advance well under the leg's cruise
  // rate. This is the edge easing observed through a real preset plan (holds and
  // nine keyframes), not just the bare two-shot timeline.
  const flightPlan = generateSmartPlan(itinerary, { targetDurationMs: 20_000 });
  const fractions = resolveFrameProgressions(flightPlan);
  const totalMs =
    flightPlan.targetDurationMs + flightPlan.shots.reduce((sum, s) => sum + s.holdMs, 0);
  const lastFrame = fractions.length - 1;
  const holdEnd = Math.ceil(((flightPlan.shots[0]?.holdMs ?? 0) / totalMs) * lastFrame);

  const deltaAt = (frame: number): number => (fractions[frame + 1] ?? 0) - (fractions[frame] ?? 0);
  // ~40 frames past the hold sits in the first leg's cruise (the ramp spans ~30 %
  // of a ~68-frame leg); right after the hold sits at the ramp's foot.
  expect(deltaAt(holdEnd + 1)).toBeLessThan(deltaAt(holdEnd + 40) * 0.5);
});

test("a strided clearance resolve matches the unstrided track within a small tolerance", () => {
  // The clearance stride only decimates the DEM solve; the resolved preview poses must
  // stay within a small tolerance of the full-density record track. A short itinerary with
  // a smooth westward terrain ramp keeps the clearance active over a broad, smooth
  // envelope (the regime the decimation reconstructs faithfully), and the stride is the
  // one clearanceStrideFor derives for the itinerary rather than an arbitrary value.
  const rockyRoute: RouteGeometry = {
    line: [
      [0, 0],
      [0.02, 0],
      [0.04, 0],
    ],
  };
  const ramp: TerrainSampler = ([lng]) => 100 + Math.max(0, 0.025 - lng) * 150_000;
  const flightPlan = plan({
    mode: "smart",
    output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
    shots: [shot({ at: 0, id: "a" }), shot({ at: 1, id: "b" })],
    targetDurationMs: 20_000,
  });

  // The derived stride genuinely decimates (the scenario is not trivially stride 1).
  const stride = clearanceStrideFor(flightPlan, rockyRoute);
  expect(stride).toBeGreaterThan(1);

  const full = resolveCameraTrack(flightPlan, rockyRoute, ramp, 1);
  const strided = resolveCameraTrack(flightPlan, rockyRoute, ramp, stride);

  let maxZoom = 0;
  let maxPitch = 0;
  for (let i = 0; i < full.length; i += 1) {
    maxZoom = Math.max(maxZoom, Math.abs((full[i]?.zoom ?? 0) - (strided[i]?.zoom ?? 0)));
    maxPitch = Math.max(maxPitch, Math.abs((full[i]?.pitch ?? 0) - (strided[i]?.pitch ?? 0)));
  }

  expect(maxZoom).toBeLessThan(0.5);
  expect(maxPitch).toBeLessThan(2);
});

test("resolveCameraTrack with clearance stride 1 equals the unstrided resolve", () => {
  // Passing stride 1 is the record path's full-density resolve; it must be bit-identical
  // to omitting the stride, so a record's downloaded artifact is unchanged by the
  // decimation seam existing at all.
  const ridge: TerrainSampler = ([lng]) => (lng > 1.2 && lng < 1.8 ? 7_000 : 100);
  const flightPlan = plan({
    output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
    shots: [shot({ at: 0, id: "a" }), shot({ at: 1, id: "b" })],
    targetDurationMs: 6_000,
  });

  const omitted = resolveCameraTrack(flightPlan, itinerary, ridge);
  const strideOne = resolveCameraTrack(flightPlan, itinerary, ridge, 1);

  expect(strideOne).toEqual(omitted);
});

test("posePlanSignature ignores encoder-only output edits but tracks pose-affecting fields", () => {
  const base = plan({
    output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
    shots: [shot({ at: 0, id: "a" }), shot({ at: 1, id: "b" })],
    targetDurationMs: 20_000,
  });
  const signature = posePlanSignature(base);

  // Encoder-only output changes never move the poses, so the signature is unchanged:
  // this is what makes a format-only edit a memo hit rather than a re-resolve.
  expect(posePlanSignature({ ...base, output: { ...base.output, aspect: "9:16" } })).toBe(
    signature,
  );
  expect(posePlanSignature({ ...base, output: { ...base.output, resolution: "2160p" } })).toBe(
    signature,
  );
  expect(posePlanSignature({ ...base, output: { ...base.output, bitrateMbps: 40 } })).toBe(
    signature,
  );
  expect(posePlanSignature({ ...base, output: { ...base.output, preset: "custom" } })).toBe(
    signature,
  );

  // Pose-affecting changes move the signature: the mode, the duration, the fps (which
  // sizes the grid), and any shot edit.
  expect(posePlanSignature({ ...base, mode: "drone" })).not.toBe(signature);
  expect(posePlanSignature({ ...base, targetDurationMs: 40_000 })).not.toBe(signature);
  expect(posePlanSignature({ ...base, output: { ...base.output, fps: 60 } })).not.toBe(signature);
  expect(
    posePlanSignature({
      ...base,
      shots: [shot({ at: 0, id: "a", zoom: 10 }), shot({ at: 1, id: "b" })],
    }),
  ).not.toBe(signature);
});

test("representativeStillFraction parks a director plan at 0 and a preset in the travel", () => {
  // A director / empty-shots plan has no preset style to show and is still being
  // authored, so it parks at the start.
  const director = plan({ mode: "director", shots: [], targetDurationMs: 20_000 });
  expect(representativeStillFraction(director)).toBe(0);

  // A director plan that holds shots is still a director plan: with or without an intro hold,
  // it parks at the start, where the first authored shot is.
  const authored = plan({
    mode: "director",
    shots: [shot({ at: 0, id: "a" }), shot({ at: 1, id: "b" })],
    targetDurationMs: 20_000,
  });
  const held = plan({
    mode: "director",
    shots: [shot({ at: 0, holdMs: 2_000, id: "a" }), shot({ at: 1, id: "b" })],
    targetDurationMs: 20_000,
  });
  expect(representativeStillFraction(authored)).toBe(0);
  expect(representativeStillFraction(held)).toBe(0);

  // A preset with no shots has no travel to park in either.
  expect(representativeStillFraction(plan({ mode: "smart", shots: [] }))).toBe(0);

  // A preset plan parks past its intro establishing beat: strictly inside the flight.
  const preset = generateSmartPlan(itinerary, { targetDurationMs: 20_000 });
  const fraction = representativeStillFraction(preset);
  expect(fraction).toBeGreaterThan(0);
  expect(fraction).toBeLessThan(1);

  // The parked frame lands past the frozen intro-hold frames, so its itinerary progress has
  // left the start: the travelling framing is engaged.
  const progressions = resolveFrameProgressions(preset);
  const index = Math.round(fraction * (progressions.length - 1));
  expect(progressions[index] ?? 0).toBeGreaterThan(0);
});

test("resolves one sampler-free track per plan and itinerary, and hands it back", () => {
  // The sampler-free call is the one made for TILE WARMING, and the record path makes it twice
  // for one flight: a spline, a timeline and a Gaussian over every frame (thousands for a
  // minute at 60 fps) to produce poses nobody looks at, only flies over to load tiles.
  const flightPlan = plan({ shots: [shot({ at: 0 }), shot({ at: 1 })] });

  expect(resolveCameraTrack(flightPlan, itinerary)).toBe(resolveCameraTrack(flightPlan, itinerary));
});

test("reuses a sampler-free track across an encoder-only plan edit", () => {
  // The signature is what makes this true rather than object identity: changing the resolution
  // builds a new plan object whose poses are identical, and re-resolving it would be a whole
  // flight's work to arrive at the same array.
  const flightPlan = plan({
    output: { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
    shots: [shot({ at: 0 }), shot({ at: 1 })],
  });
  const reformatted = {
    ...flightPlan,
    output: { ...flightPlan.output, resolution: "2160p" },
  } as CameraPlan;

  expect(resolveCameraTrack(reformatted, itinerary)).toBe(
    resolveCameraTrack(flightPlan, itinerary),
  );
});

test("re-resolves a pose-affecting plan edit rather than answering with the old flight", () => {
  // The complement. A cache that cannot tell two framings apart is worse than none: the
  // preview would fly the shot the author just changed away from, with nothing failing.
  const flightPlan = plan({ shots: [shot({ at: 0, zoom: 12 }), shot({ at: 1 })] });
  const nudged = plan({ shots: [shot({ at: 0, zoom: 15 }), shot({ at: 1 })] });

  expect(resolveCameraTrack(nudged, itinerary)).not.toEqual(
    resolveCameraTrack(flightPlan, itinerary),
  );
});

test("never memoizes a sampled track, whose DEM is whatever happened to be loaded", () => {
  // The reason the memo is sampler-free only. The record path resolves a second time precisely
  // BECAUSE the first resolve warmed the tiles the sampler now reads, so serving that second
  // call from a cache would hand back the flight resolved against a cold DEM: the clearance
  // pass would be the one that saw no terrain, and the export would fly into a ridge.
  const flightPlan = plan({ shots: [shot({ at: 0 }), shot({ at: 1 })] });

  // A cold DEM reads flat; a warm one has the ridge in it. Same plan, same itinerary, same
  // sampler function: only what the sampler can SEE has changed, which is exactly the state
  // the memo has no way to key on.
  let loaded = false;
  const warming: TerrainSampler = ([lng]) => (loaded && lng > 1.2 && lng < 1.8 ? 7_000 : 100);

  const cold = resolveCameraTrack(flightPlan, itinerary, warming);
  loaded = true;
  const warm = resolveCameraTrack(flightPlan, itinerary, warming);

  expect(warm).not.toBe(cold);
  expect(warm).not.toEqual(cold);
});

/**
 * A 60 km route along latitude -16.8 that crosses the antimeridian, written through it: its
 * longitudes run 179.72 to 179.98 and then -179.94 to -179.7.
 */
const acrossAntimeridian: RouteGeometry = {
  line: [179.72, 179.8, 179.9, 179.98, -179.94, -179.86, -179.76, -179.7].map(
    (lng, index): [number, number] => [lng, -16.8 + index * 0.004],
  ),
};

/** The same route cut in two at the line, as the GeoJSON specification asks. */
const cutAtAntimeridian: RouteGeometry = {
  line: [179.72, 179.8, 179.9, 180, -180, -179.86, -179.76, -179.7].map(
    (lng, index): [number, number] => [lng, -16.8 + index * 0.004],
  ),
};

test.each([
  ["written through the line", acrossAntimeridian],
  ["cut at the line", cutAtAntimeridian],
])("a route across the antimeridian, %s, is flown along it by every mode", (_label, route) => {
  const routeLine = [{ coordinates: route.line, type: "LineString" as const }];
  const plans = [
    ...Object.values(cameraPlanGenerators).map((generate) =>
      generate(route, { targetDurationMs: 20_000 }),
    ),
    plan({ mode: "director", shots: [] }),
  ];

  for (const flight of plans) {
    const poses = resolveCameraTrack(flight, route);

    for (const pose of poses) {
      // The camera looks at the route, never at the far side of the planet: read as written,
      // the crossing leg is interpolated through the prime meridian and the establishing zoom
      // frames the whole world.
      expect(metersToRoute(pose.center, routeLine)).toBeLessThan(5_000);
      expect(pose.zoom).toBeGreaterThan(8);
    }

    // One continuous path: no frame jumps a turn from the one before it.
    for (let frame = 1; frame < poses.length; frame += 1) {
      const step = (poses[frame]?.center[0] ?? 0) - (poses[frame - 1]?.center[0] ?? 0);

      expect(Math.abs(step)).toBeLessThan(0.05);
    }

    for (const marker of resolveRouteMarkers(flight, route)) {
      expect(metersToRoute(marker, routeLine)).toBeLessThan(1);
    }
  }
});

test("a flight across the antimeridian starts and ends on the route's own ends", () => {
  const flight = plan({ mode: "director", shots: [] });
  const poses = resolveCameraTrack(flight, acrossAntimeridian);
  const first = acrossAntimeridian.line[0] ?? [0, 0];
  const last = acrossAntimeridian.line[acrossAntimeridian.line.length - 1] ?? [0, 0];

  expect(haversineMeters(poses[0]?.center ?? [0, 0], first)).toBeLessThan(1);
  expect(haversineMeters(poses[poses.length - 1]?.center ?? [0, 0], last)).toBeLessThan(1);
});

test("a plan of one shot that holds never steps its zoom while the camera stands still", () => {
  // One shot halfway along the route, held for two seconds, then the rest of the flight at
  // that one position. The hold opens the flight, so it is shaped as the opening beat: read as
  // a closing one, the zoom eases wider across the hold and snaps back at its end.
  const still = plan({
    mode: "director",
    shots: [shot({ at: 0.5, holdMs: 2_000 })],
    targetDurationMs: 20_000,
  });
  const poses = resolveCameraTrack(still, itinerary);

  expect(poses.length).toBe(660);
  for (let frame = 1; frame < poses.length; frame += 1) {
    const step = Math.abs((poses[frame]?.zoom ?? 0) - (poses[frame - 1]?.zoom ?? 0));

    expect(step).toBeLessThan(0.05);
  }

  // The hold lands on the shot's own zoom, and the flight stays there.
  expect(poses[60]?.zoom).toBeCloseTo(14, 6);
  expect(poses[poses.length - 1]?.zoom).toBeCloseTo(14, 6);
});

test("two shots at one progress resolve a finite flight that passes through both framings", () => {
  // Shots share a progress where a camera edit re-frames in place: the leg between them has no
  // length, so it takes no travelling time and divides nothing.
  const doubled = plan({
    mode: "director",
    shots: [
      shot({ at: 0, id: "a", zoom: 14 }),
      shot({ at: 0.5, id: "b", zoom: 14 }),
      shot({ at: 0.5, id: "c", zoom: 12 }),
      shot({ at: 1, id: "d", zoom: 12 }),
    ],
    targetDurationMs: 6_000,
  });
  const poses = resolveCameraTrack(doubled, itinerary);
  const fractions = resolveFrameProgressions(doubled);

  expect(poses.length).toBe(180);
  for (const pose of poses) {
    expect(Number.isFinite(pose.zoom)).toBe(true);
    expect(Number.isFinite(pose.pitch)).toBe(true);
    expect(Number.isFinite(pose.bearing)).toBe(true);
    expect(pose.center.every(Number.isFinite)).toBe(true);
  }

  // Progress never runs backwards, and the flight still spans the route.
  for (let frame = 1; frame < fractions.length; frame += 1) {
    expect(fractions[frame] ?? 0).toBeGreaterThanOrEqual((fractions[frame - 1] ?? 0) - 1e-12);
  }
  expect(fractions[0]).toBeCloseTo(0, 9);
  expect(fractions[fractions.length - 1]).toBeCloseTo(1, 9);
  expect(poses[0]?.zoom ?? 0).toBeGreaterThan(poses[poses.length - 1]?.zoom ?? 0);
});

test("a plan whose first shot is past the start and whose last is short of the finish flies between them", () => {
  // The shots bound the flight: it opens on the first shot's progress and closes on the last
  // one's, and never reaches the parts of the route outside them.
  const inner = plan({
    mode: "director",
    shots: [shot({ at: 0.25, id: "a" }), shot({ at: 0.75, id: "b" })],
    targetDurationMs: 6_000,
  });
  const fractions = resolveFrameProgressions(inner);
  const markers = resolveRouteMarkers(inner, itinerary);

  expect(fractions[0]).toBeCloseTo(0.25, 9);
  expect(fractions[fractions.length - 1]).toBeCloseTo(0.75, 9);
  for (const fraction of fractions) {
    expect(fraction).toBeGreaterThanOrEqual(0.25 - 1e-9);
    expect(fraction).toBeLessThanOrEqual(0.75 + 1e-9);
  }

  // The route runs from longitude 0 to 3 along the equator.
  expect(markers[0]?.[0]).toBeCloseTo(0.75, 6);
  expect(markers[markers.length - 1]?.[0]).toBeCloseTo(2.25, 6);
});

test("a route keeps a sampler-free track for the eight plans resolved last", () => {
  const route: RouteGeometry = { line: [...itinerary.line] };
  const planOf = (index: number): CameraPlan =>
    plan({ mode: "director", shots: [shot({ at: 0, zoom: 10 + index * 0.25 })] });
  const tracks = Array.from({ length: 8 }, (_, index) => resolveCameraTrack(planOf(index), route));

  // Eight plans fill the memo, and each is still answered with the track it resolved.
  tracks.forEach((track, index) => {
    expect(resolveCameraTrack(planOf(index), route)).toBe(track);
  });

  // A ninth drops the plan resolved longest ago. Reading a held track does not renew it, so the
  // first plan goes although it was read a moment before.
  resolveCameraTrack(planOf(8), route);

  for (let index = 1; index < 8; index += 1) {
    expect(resolveCameraTrack(planOf(index), route)).toBe(tracks[index]);
  }

  const again = resolveCameraTrack(planOf(0), route);

  expect(again).not.toBe(tracks[0]);
  expect(again).toEqual(tracks[0]);
});

test("a route holding a vertex that names no place is refused by name, never flown as NaN", () => {
  // A route's length is summed over its vertices, so one vertex at no place would turn every
  // pose and every marker of the flight into NaN.
  const unplaced: RouteGeometry = {
    line: [
      [6, 45],
      [6.1, Number.NaN],
      [6.2, 45.2],
    ],
  };
  const plan = createCameraPlan({ mode: "director", targetDurationMs: 4_000 });
  const terrain: TerrainSampler = () => 1_000;

  expect(() => resolveCameraTrack(plan, unplaced)).toThrow(MountayaElementsError);
  expect(() => resolveCameraTrack(plan, unplaced)).toThrow(
    "resolveCameraTrack: itinerary.line[1] is [6.1, NaN]; pass a finite longitude and latitude for every vertex, or build the route with itineraryToRouteGeometry, which leaves out a vertex that names no place.",
  );
  expect(() => resolveCameraTrack(plan, unplaced, terrain)).toThrow(
    "resolveCameraTrack: itinerary.line[1] is [6.1, NaN]",
  );
  expect(() => resolveRouteMarkers(plan, unplaced)).toThrow(MountayaElementsError);
  expect(() => resolveRouteMarkers(plan, unplaced)).toThrow(
    "resolveRouteMarkers: itinerary.line[1] is [6.1, NaN]; pass a finite longitude and latitude",
  );
});

test("a resolved track is typed read-only, since the memoized one is shared with the next caller", () => {
  expectTypeOf(resolveCameraTrack).returns.toEqualTypeOf<readonly ShotCamera[]>();
  expectTypeOf<ShotCamera>().toEqualTypeOf<Readonly<ShotCamera>>();
});
