import { expect, test } from "vite-plus/test";

import {
  type ClearanceFrame,
  type ClearanceOptions,
  clearanceSampleStride,
  resolveClearanceAdjustments,
  type TerrainSampler,
} from "./clearance.js";
import type { RouteGeometry } from "./plan.js";
import { sigmaFramesForMeters } from "./spline.js";
import type { CameraMode } from "./vocabulary.js";
import { viewportGroundSpanMeters, zoomToAltitude } from "./zoom.js";

/**
 * itinerary is a short eastward line at the equator. The clearance pass reads it only
 * for the centre-ground fallback and the anticipation window's itinerary length, so a
 * flat 2D line (no elevations) exercises the sampler-driven path: the DEM sample is
 * the height of record, the itinerary is the fallback when the sampler returns null.
 */
const itinerary: RouteGeometry = {
  line: [
    [0, 0],
    [0.1, 0],
    [0.2, 0],
  ],
};

/**
 * frame builds a clearance channel with flight defaults (a 60° pitch and an eastward heading,
 * so the eye sits to the west of the look-at point), overriding only what a case needs. The
 * centre sits at the given longitude on the equator.
 */
const frame = (overrides: Partial<ClearanceFrame> = {}): ClearanceFrame => ({
  bearing: 90,
  center: [0.1, 0],
  fraction: 0.5,
  pitch: 60,
  zoom: 12,
  ...overrides,
});

/** flatTerrain reports a uniform low ground everywhere, so no constraint is ever hit. */
const flatTerrain: TerrainSampler = () => 100;

/** nullTerrain reports no coverage anywhere: the no-DEM degenerate case. */
const nullTerrain: TerrainSampler = () => null;

test("a tall ridge between the eye and the target reframes the affected frames", () => {
  // The eye sits west of the centre (eastward heading), so a tall band of terrain
  // west of the look-at point lies on the eye→target sightline. The pass must clear
  // it (tilting toward top-down, widening the view, or both), so a frame is reframed
  // off its input on at least one channel: a lower pitch (toward top-down) or a
  // lower zoom (wider eye).
  const ridge: TerrainSampler = ([lng]) => (lng < 0.1 ? 6_000 : 100);
  const frames = Array.from({ length: 30 }, () => frame());

  const { pitch, zoom } = resolveClearanceAdjustments(frames, itinerary, ridge, {});

  for (let i = 0; i < frames.length; i += 1) {
    const reframed = (pitch[i] ?? 60) < 60 - 1e-6 || (zoom[i] ?? 12) < 12 - 1e-6;
    expect(reframed).toBe(true);
  }
});

test("an occluding ridge lowers the pitch toward top-down before widening the zoom", () => {
  // The same occluding ridge: tilting the camera toward top-down slides the eye over
  // the target so the ridge no longer crosses the sightline, which is the cheaper
  // reframe than an extreme pull-back. So the pitch must drop below the mode pitch.
  const ridge: TerrainSampler = ([lng]) => (lng < 0.1 ? 6_000 : 100);
  const frames = Array.from({ length: 30 }, () => frame({ pitch: 65 }));

  const { pitch } = resolveClearanceAdjustments(frames, itinerary, ridge, {});

  for (const value of pitch) {
    expect(value).toBeLessThan(65);
  }
});

test("the clearance pitch never drops below the pitch floor", () => {
  // An impossibly tall wall the tilt can never clear: the pitch reduction must stop
  // at the ~20° floor (and the zoom fallback takes over) rather than driving the
  // camera fully overhead. Pins that a real obstruction flattens the view only so
  // far, keeping some mode character.
  const wall: TerrainSampler = ([lng]) => (lng < 0.1 ? 30_000 : 100);
  const frames = Array.from({ length: 20 }, () => frame({ pitch: 70 }));

  const { pitch } = resolveClearanceAdjustments(frames, itinerary, wall, {});

  for (const value of pitch) {
    expect(value).toBeGreaterThanOrEqual(20 - 1e-6);
  }
});

test("a clear shot keeps the mode pitch and the input zoom", () => {
  // Low, uniform ground clears both constraints with room to spare, so the pass is a
  // smoothed copy of the input channels: every frame keeps its authored pitch and
  // zoom, and the tilt acts only on a real obstruction.
  const frames = Array.from({ length: 20 }, () => frame({ pitch: 62, zoom: 12 }));

  const { pitch, zoom } = resolveClearanceAdjustments(frames, itinerary, flatTerrain, {});

  for (const value of pitch) {
    expect(value).toBeCloseTo(62, 5);
  }

  for (const value of zoom) {
    expect(value).toBeCloseTo(12, 5);
  }
});

test("a buried, occluded eye is repositioned clear of the tall terrain", () => {
  // The look-at ground is low (centre at lng 0.1), but the terrain to the west, where
  // the eye sits at this pitch, is tall, so the eye is both buried beneath it and
  // looking through it at the low target. The clearance must reposition the camera
  // clear of that terrain on some channel: tilting toward top-down (lower pitch lifts
  // the eye over the target), widening the view (lower zoom), or both. Compared against
  // a flat run to confirm a real constraint fired.
  const buriedEye: TerrainSampler = ([lng]) => (lng < 0.05 ? 9_000 : 80);
  const frames = Array.from({ length: 20 }, () => frame({ zoom: 13 }));

  const { pitch, zoom } = resolveClearanceAdjustments(frames, itinerary, buriedEye, {});
  const baseline = resolveClearanceAdjustments(frames, itinerary, flatTerrain, {});

  for (let i = 0; i < zoom.length; i += 1) {
    const repositioned =
      (pitch[i] ?? 60) < (baseline.pitch[i] ?? 60) - 1e-6 ||
      (zoom[i] ?? 13) < (baseline.zoom[i] ?? 13) - 1e-6;
    expect(repositioned).toBe(true);
  }
});

test("flat terrain leaves the zoom and pitch unchanged", () => {
  // Low, uniform ground clears both constraints with room to spare, so the pass is
  // a smoothed copy of the input: every frame stays at the authored zoom and pitch.
  const frames = Array.from({ length: 20 }, () => frame({ pitch: 60, zoom: 12 }));

  const { pitch, zoom } = resolveClearanceAdjustments(frames, itinerary, flatTerrain, {});

  for (const value of zoom) {
    expect(value).toBeCloseTo(12, 5);
  }

  for (const value of pitch) {
    expect(value).toBeCloseTo(60, 5);
  }
});

test("an all-null sampler leaves the zoom and pitch unchanged", () => {
  // No DEM coverage means no sample ever constrains the camera, so the clearance
  // envelope is the input zoom and pitch unchanged: the no-terrain no-op on BOTH
  // channels.
  const frames = Array.from({ length: 20 }, () => frame({ pitch: 58, zoom: 11 }));

  const { pitch, zoom } = resolveClearanceAdjustments(frames, itinerary, nullTerrain, {});

  for (const value of zoom) {
    expect(value).toBeCloseTo(11, 5);
  }

  for (const value of pitch) {
    expect(value).toBeCloseTo(58, 5);
  }
});

test("clearance never zooms in or tilts up past the input", () => {
  // Even with terrain that varies frame to frame, the pass only ever lowers (widens)
  // the zoom and lowers (steepens) the pitch. Raising either above the input would
  // push the camera closer into the terrain it is meant to clear.
  const varied: TerrainSampler = ([lng]) => (lng < 0.1 ? 4_000 : 200);
  const frames = Array.from({ length: 40 }, (_, i) => frame({ fraction: i / 39, zoom: 12 }));

  const { pitch, zoom } = resolveClearanceAdjustments(frames, itinerary, varied, {});

  for (const value of zoom) {
    expect(value).toBeLessThanOrEqual(12 + 1e-6);
  }

  for (const value of pitch) {
    expect(value).toBeLessThanOrEqual(60 + 1e-6);
  }
});

test("clearance never tilts a frame up past an input pitch under the floor it tilts down to", () => {
  // A near-nadir frame, as an overview's endpoints are, sits under the pitch the pass stops
  // tilting down at. The pass has nothing to lower there, and the frame keeps its own pitch even
  // while a ridge constrains the frames around it.
  const ridge: TerrainSampler = ([lng]) => (lng < 0.1 ? 4_000 : 200);
  const nadir = Array.from({ length: 40 }, (_, i) => frame({ fraction: i / 39, pitch: 12 }));

  const flat = resolveClearanceAdjustments(nadir, itinerary, ridge, {});

  expect(flat.zoom.some((value) => value < 12 - 1e-6)).toBe(true);
  for (const value of flat.pitch) {
    expect(value).toBeLessThanOrEqual(12 + 1e-6);
  }

  // The same holds frame by frame where the input varies: a pitch that dips for a few frames
  // is never answered above its own value by the smoothing around it.
  const dipping = Array.from({ length: 60 }, (_, i) =>
    frame({ fraction: i / 59, pitch: i >= 28 && i <= 30 ? 8 : 60, zoom: i % 7 === 0 ? 10 : 12 }),
  );
  const varied = resolveClearanceAdjustments(dipping, itinerary, ridge, {});

  dipping.forEach((input, index) => {
    expect(varied.pitch[index]).toBeLessThanOrEqual(input.pitch + 1e-6);
    expect(varied.zoom[index]).toBeLessThanOrEqual(input.zoom + 1e-6);
  });

  // The pass stops tilting down at 20 degrees. A frame planned above that is never answered
  // under it: the dip beside it is its neighbour's own pitch, not a tilt the terrain asks for.
  const plannedAboveTheFloor = varied.pitch.filter((_value, index) => index < 28 || index > 30);

  expect(plannedAboveTheFloor).toHaveLength(57);
  expect(Math.min(...plannedAboveTheFloor)).toBeGreaterThanOrEqual(20 - 1e-6);
});

test("the sampler is asked in the range a longitude is written in, across the antimeridian", () => {
  // A flight across the antimeridian is resolved over continuous longitudes, so its frames sit
  // past 180. A sampler indexes terrain by the longitude the wire writes, and one asked at
  // 180.05 for the place it knows as -179.95 would answer that it holds nothing there.
  const asked: number[] = [];
  const ridgeEastOfTheLine: TerrainSampler = ([lng]) => {
    asked.push(lng);

    return lng < 0 && lng > -179.96 ? 6_000 : 100;
  };
  const across: RouteGeometry = {
    line: [
      [179.9, 0],
      [-179.9, 0],
    ],
  };
  const frames = Array.from({ length: 30 }, (_, i) =>
    frame({ bearing: 270, center: [180.02, 0], fraction: i / 29 }),
  );

  const { pitch, zoom } = resolveClearanceAdjustments(frames, across, ridgeEastOfTheLine, {});

  expect(asked.length).toBeGreaterThan(0);
  for (const lng of asked) {
    expect(lng).toBeGreaterThanOrEqual(-180);
    expect(lng).toBeLessThanOrEqual(180);
  }

  // The eye sits east of the look-at point, on the side the ridge is on, so the ridge is found.
  expect(pitch.some((value) => value < 60 - 1e-6) || zoom.some((value) => value < 12 - 1e-6)).toBe(
    true,
  );
});

test("a sampler that answers no number constrains nothing and leaves every frame finite", () => {
  // A terrain source can answer NaN where its data has a hole. Read as a height, it would turn
  // the eye the pass solves for into NaN, and the zoom and the pitch with it.
  const holed: TerrainSampler = ([lng]) => (lng < 0.1 ? Number.NaN : 100);
  const frames = Array.from({ length: 30 }, (_, i) => frame({ fraction: i / 29 }));

  const { pitch, zoom } = resolveClearanceAdjustments(frames, itinerary, holed, {});

  expect(pitch.every(Number.isFinite)).toBe(true);
  expect(zoom.every(Number.isFinite)).toBe(true);
  for (const value of pitch) {
    expect(value).toBeLessThanOrEqual(60 + 1e-6);
  }

  // And a sampler that answers nothing but NaN is terrain that is absent everywhere.
  const absent = resolveClearanceAdjustments(frames, itinerary, () => Number.NaN, {});

  expect(absent.pitch).toEqual(frames.map((entry) => entry.pitch));
  expect(absent.zoom).toEqual(frames.map((entry) => entry.zoom));
});

test("a resolve measures the route once, however many frames it solves", () => {
  // A route of 2,000 vertices with elevations, and 200 frames along it. Each frame reads the
  // route's elevation at its progress, which is a lookup in the route's cumulative length:
  // measured again per frame, a record of a long itinerary costs frames times vertices.
  const vertices = 2_000;
  const line = Array.from({ length: vertices }, (_, i): [number, number] => [i * 0.0001, 0]);
  let vertexReads = 0;
  const counted = new Proxy(line, {
    get: (target, property, receiver) => {
      if (typeof property === "string" && /^\d+$/.test(property)) {
        vertexReads += 1;
      }

      return Reflect.get(target, property, receiver);
    },
  });
  const long: RouteGeometry = {
    elevations: Array.from({ length: vertices }, (_, i) => 500 + (i % 50)),
    line: counted,
  };
  const frames = Array.from({ length: 200 }, (_, i) =>
    frame({ center: [(i / 199) * 0.1999, 0], fraction: i / 199 }),
  );

  resolveClearanceAdjustments(frames, long, nullTerrain, {});

  expect(vertexReads).toBeGreaterThan(0);
  expect(vertexReads).toBeLessThan(vertices * 10);
});

test("a clear frame samples its frustum once", () => {
  // The terrain is the costliest read of a resolve: each sample is a DEM query against the
  // live map. A frame that clears at its own pitch is solved by one pass over its frustum, and
  // a second pass over the same points for the zoom would double a record's terrain reads.
  const asked: string[] = [];
  const counted: TerrainSampler = (lngLat) => {
    asked.push(lngLat.join(","));

    return 100;
  };

  const { pitch, zoom } = resolveClearanceAdjustments([frame()], itinerary, counted, {});

  expect(pitch).toEqual([60]);
  expect(zoom).toEqual([12]);
  const places = new Set(asked).size;
  expect(places).toBeGreaterThan(8);
  // Every place of the frustum once, and the look-at's own ground once more at most.
  expect(asked.length).toBeLessThanOrEqual(places + 1);
});

test("a frame that tilts to clear a ridge reads one frustum for each pitch it tries, and none again", () => {
  /** How many times a solve of one frame asks the terrain, with what it answered. */
  const solve = (terrain: TerrainSampler): { asked: number; pitch: number } => {
    let asked = 0;
    const counted: TerrainSampler = (lngLat) => {
      asked += 1;

      return terrain(lngLat);
    };
    const { pitch } = resolveClearanceAdjustments([frame()], itinerary, counted, {});

    return { asked, pitch: pitch[0] ?? Number.NaN };
  };
  const ridge: TerrainSampler = ([lng]) => (lng < 0.1 ? 6_000 : 100);

  // A clear frame is the look-at's ground and one pass over its frustum.
  const perPass = solve(flatTerrain).asked - 1;
  const tilted = solve(ridge);
  // The pitch steps down five degrees a try from sixty, to the first that clears.
  const tries = Math.round((60 - tilted.pitch) / 5) + 1;

  expect(tilted.pitch).toBeLessThan(60);
  // A second pass at the pitch it lands on, for the zoom, would be one try more.
  expect(tilted.asked).toBe(1 + tries * perPass);
});

/** refuted compiles only when the probe it is handed is `false`. */
const refuted = <T extends false>(_probe: T): void => {};

test("ClearanceOptions takes no fps, because the anticipation window is a distance", () => {
  // The window is sized in route meters, so a frame rate has nothing to set. A member that
  // compiled and changed nothing would read as a setting.
  refuted<"fps" extends keyof ClearanceOptions ? true : false>(false);

  const options: Required<{ [Key in keyof ClearanceOptions]: true }> = {
    anticipationMeters: true,
    mode: true,
    sampleStride: true,
    viewportHeightPx: true,
  };

  expect(Object.keys(options).sort()).toEqual([
    "anticipationMeters",
    "mode",
    "sampleStride",
    "viewportHeightPx",
  ]);
});

test("an occluding ridge never widens the zoom more than the cap below the planned zoom", () => {
  // An impossibly tall wall the tilt can never fully clear, so the zoom fallback
  // takes over. The widening must be bounded: the resolved zoom stays within
  // MAX_CLEARANCE_WIDEN (5) levels of the planned zoom rather than collapsing toward
  // the schema floor, so a degenerate solve at an itinerary end cannot blow the framing
  // out. The tilt (asserted elsewhere) handles what the cap leaves uncleared.
  const wall: TerrainSampler = ([lng]) => (lng < 0.1 ? 30_000 : 100);
  const plannedZoom = 12;
  const frames = Array.from({ length: 20 }, () => frame({ pitch: 70, zoom: plannedZoom }));

  const { zoom } = resolveClearanceAdjustments(frames, itinerary, wall, {});

  for (const value of zoom) {
    expect(value).toBeGreaterThanOrEqual(plannedZoom - 5 - 1e-6);
  }
});

test("the anticipation window reframes the camera before the peak frame", () => {
  // A single tall-ridge frame in the middle of an otherwise flat flight. The
  // windowed-minimum dilation must pull the clearing response into the frames
  // BEFORE the peak, so a frame a little earlier is already reframed (lower pitch
  // and/or zoom) rather than snapping only at the peak.
  const peakIndex = 50;
  const frames = Array.from({ length: 100 }, (_, index) =>
    frame({ center: [0.1, 0], fraction: index / 99, zoom: 12 }),
  );
  // Vary the centre so only the peak frame's eye/sightline crosses tall terrain; the
  // other frames look out over flat ground far to the east.
  const peakFrames = frames.map((channel, index) =>
    index === peakIndex ? channel : { ...channel, center: [10, 0] as [number, number] },
  );
  const ridge: TerrainSampler = ([lng]) => (lng < 0.1 ? 6_000 : 100);

  const { pitch, zoom } = resolveClearanceAdjustments(peakFrames, itinerary, ridge, {
    anticipationMeters: 40,
  });

  const reframed = (index: number): boolean =>
    (pitch[index] ?? 60) < 60 - 1e-6 || (zoom[index] ?? 12) < 12 - 1e-6;
  expect(reframed(peakIndex)).toBe(true);
  // A frame a few frames before the peak is inside the anticipation window, so it is
  // already reframed rather than snapping only at the peak frame.
  expect(reframed(peakIndex - 3)).toBe(true);
});

// The clearance constants, mirrored from clearance.ts so the frustum reconstruction
// below tests against the same margins the pass enforces. Kept as literals (not
// exported from the module) so a constant change shows up here as a deliberate test
// update rather than silently tracking the source.
const EYE_CLEARANCE_MARGIN = 120;
const modeEyeClearanceScale: Record<CameraMode, number> = {
  chase: 1.0,
  cinematic: 1.1,
  director: 1.0,
  drone: 1.4,
  helicopter: 1.3,
  overview: 1.15,
  smart: 1.0,
};
const RAY_CLEARANCE_MARGIN = 90;
const MAX_CLEARANCE_WIDEN = 5;
const SIGHTLINE_SAMPLES = 8;
const FORWARD_FAN_SAMPLES = 4;
const FORWARD_STEP_SPAN_FRACTION = 0.4;
const LATERAL_OFFSET_SPAN_FRACTION = 0.25;
const TO_RAD = Math.PI / 180;
const METERS_PER_DEGREE_LAT = 111_320;

const ALL_MODES: CameraMode[] = [
  "smart",
  "cinematic",
  "drone",
  "helicopter",
  "chase",
  "overview",
  "director",
];

/**
 * movePoint mirrors the clearance pass's flat-earth step: the [lng, lat] reached by
 * travelling `meters` from `origin` along compass `bearing`. Replicated here so the
 * reconstructed eye and the off-ray frustum samples land where the pass placed them.
 */
const movePoint = (origin: [number, number], bearing: number, meters: number): [number, number] => {
  if (meters === 0) {
    return origin;
  }

  const bearingRad = bearing * TO_RAD;
  const dNorth = Math.cos(bearingRad) * meters;
  const dEast = Math.sin(bearingRad) * meters;
  const metersPerDegreeLng = METERS_PER_DEGREE_LAT * Math.cos(origin[1] * TO_RAD);
  const dLat = dNorth / METERS_PER_DEGREE_LAT;
  const dLng = metersPerDegreeLng > 0 ? dEast / metersPerDegreeLng : 0;

  return [origin[0] + dLng, origin[1] + dLat];
};

/**
 * ReconstructedEye is the camera eye rebuilt from a resolved frame: the footprint
 * `lngLat`, its ASL height, the cosine of the pitch, and the centre ground it looks
 * at. It is the same geometry frameClearanceAdjustment derives, recomputed from the
 * pass's OUTPUT zoom + pitch so a test can assert the resolved camera clears terrain.
 */
interface ReconstructedEye {
  aslHeight: number;
  centerGround: number;
  cosPitch: number;
  lngLat: [number, number];
}

/**
 * reconstructEye rebuilds the camera eye for a resolved frame the way the clearance
 * pass does: altitude from the (output) zoom, eye height `centerGround + altitude *
 * cos(pitch)`, footprint `altitude * sin(pitch)` behind the look-at along
 * `bearing + 180`. `centerGround` prefers the live DEM under the centre and falls
 * back to the itinerary surface (here a flat 2D itinerary, so sea level), the same
 * fallback the pass uses. Hazard terrain is not applied to the centre (the centre is
 * the look-at, framed deliberately), matching the pass.
 */
const reconstructEye = (
  frame: ClearanceFrame,
  zoom: number,
  pitch: number,
  sampler: TerrainSampler,
): ReconstructedEye => {
  const lat = frame.center[1];
  const altitude = zoomToAltitude(zoom, lat);
  const cosPitch = Math.max(0.05, Math.cos(pitch * TO_RAD));
  const sinPitch = Math.max(0, Math.sin(pitch * TO_RAD));
  const centerGround = sampler(frame.center) ?? 0;

  return {
    aslHeight: centerGround + altitude * cosPitch,
    centerGround,
    cosPitch,
    lngLat: movePoint(frame.center, frame.bearing + 180, altitude * sinPitch),
  };
};

/**
 * FrustumProbe is one reconstructed frustum sample: where to read the terrain and the
 * ray parameter s along the eye→target axis its straight-ray height is read at.
 */
interface FrustumProbe {
  lngLat: [number, number];
  margin: number;
  s: number;
}

/**
 * axisParameter projects an off-ray point onto the eye→target axis, returning its
 * normalised position (0 at the eye, 1 at the look-at), the same projection the pass
 * uses for the forward-fan and lateral samples.
 */
const axisParameter = (
  eye: ReconstructedEye,
  center: [number, number],
  point: [number, number],
): number => {
  const lat = center[1];
  const metersPerDegLng = METERS_PER_DEGREE_LAT * Math.cos(lat * TO_RAD);
  const axisEast = (center[0] - eye.lngLat[0]) * metersPerDegLng;
  const axisNorth = (center[1] - eye.lngLat[1]) * METERS_PER_DEGREE_LAT;
  const axisLengthSquared = axisEast * axisEast + axisNorth * axisNorth;
  if (axisLengthSquared <= 0) {
    return 1;
  }

  const pointEast = (point[0] - eye.lngLat[0]) * metersPerDegLng;
  const pointNorth = (point[1] - eye.lngLat[1]) * METERS_PER_DEGREE_LAT;

  return (pointEast * axisEast + pointNorth * axisNorth) / axisLengthSquared;
};

/**
 * reconstructFrustum rebuilds the frustum probe set the pass tests per frame from a
 * resolved eye: the eye footprint, the interior ray samples, two near-foreground
 * points, the forward fan past the look-at, and the lateral shoulders. Mirrors
 * frustumSamples so a test can assert every probe clears its ray height by its margin
 * after the adjustment.
 */
const reconstructFrustum = (
  frame: ClearanceFrame,
  eye: ReconstructedEye,
  zoom: number,
  eyeMargin: number,
): FrustumProbe[] => {
  const lat = frame.center[1];
  const span = viewportGroundSpanMeters(zoom, lat);
  const forwardStep = FORWARD_STEP_SPAN_FRACTION * span;
  const lateralOffset = LATERAL_OFFSET_SPAN_FRACTION * span;
  const pointAlong = (s: number): [number, number] => [
    eye.lngLat[0] + (frame.center[0] - eye.lngLat[0]) * s,
    eye.lngLat[1] + (frame.center[1] - eye.lngLat[1]) * s,
  ];
  const probes: FrustumProbe[] = [{ lngLat: eye.lngLat, margin: eyeMargin, s: 0 }];

  for (let step = 1; step <= SIGHTLINE_SAMPLES; step += 1) {
    const s = step / (SIGHTLINE_SAMPLES + 1);
    probes.push({ lngLat: pointAlong(s), margin: RAY_CLEARANCE_MARGIN, s });
  }

  const firstRayS = 1 / (SIGHTLINE_SAMPLES + 1);
  for (const frac of [0.33, 0.66]) {
    const s = firstRayS * frac;
    probes.push({ lngLat: pointAlong(s), margin: RAY_CLEARANCE_MARGIN, s });
  }

  for (let step = 1; step <= FORWARD_FAN_SAMPLES; step += 1) {
    const point = movePoint(frame.center, frame.bearing, (step / 2) * forwardStep);
    probes.push({
      lngLat: point,
      margin: RAY_CLEARANCE_MARGIN,
      s: axisParameter(eye, frame.center, point),
    });
  }

  for (const along of [1, 2 / 3]) {
    const base = along >= 1 ? frame.center : pointAlong(along);
    for (const side of [90, -90]) {
      const point = movePoint(base, frame.bearing + side, lateralOffset);
      probes.push({
        lngLat: point,
        margin: RAY_CLEARANCE_MARGIN,
        s: axisParameter(eye, frame.center, point),
      });
    }
  }

  return probes;
};

/** eyeMarginFor is the mode-scaled eye-floor margin the pass keeps the eye above terrain by. */
const eyeMarginFor = (mode: CameraMode): number =>
  EYE_CLEARANCE_MARGIN * (modeEyeClearanceScale[mode] ?? 1);

test("a tall central peak keeps the eye and the whole frustum clear of terrain for every mode", () => {
  // A tall band of terrain west of the look-at point lies on the eye→target
  // sightline (the eye sits west at an eastward heading). The terrain is uniform
  // frame to frame, so the dilation and smoothing of the per-frame solve is the
  // identity on a constant series: the resolved channels equal the raw per-frame
  // clearance, and the eye-clears-terrain guarantee is exact. For every mode the
  // reconstructed eye must sit at least its mode-scaled margin above the terrain
  // beneath it, and every frustum probe must clear its ray height by the ray margin.
  const peak: TerrainSampler = ([lng]) => (lng < 0.1 ? 3_000 : 200);
  const frames = Array.from({ length: 24 }, () => frame({ pitch: 60, zoom: 12 }));

  for (const mode of ALL_MODES) {
    const { pitch, zoom } = resolveClearanceAdjustments(frames, itinerary, peak, { mode });
    const eyeMargin = eyeMarginFor(mode);
    for (let i = 0; i < frames.length; i += 1) {
      const channel = frames[i];
      if (!channel) {
        continue;
      }

      const eye = reconstructEye(channel, zoom[i] ?? 12, pitch[i] ?? 60, peak);
      const eyeGround = peak(eye.lngLat);
      if (eyeGround !== null) {
        expect(eye.aslHeight, `${mode} eye frame ${i}`).toBeGreaterThanOrEqual(
          eyeGround + eyeMargin - 1,
        );
      }

      for (const probe of reconstructFrustum(channel, eye, zoom[i] ?? 12, eyeMargin)) {
        const ground = peak(probe.lngLat);
        if (ground === null) {
          continue;
        }

        // The straight-ray height uses the clamped parameter, the same grazing line
        // the pass holds a forward (s >= 1) sample to, so a benign patch of ground
        // beyond the look-at is not read as an occluder. The STRONG form of the
        // guarantee: the ray passes at least the probe's TAPERED clearance
        // (margin * (1 - s): full at the eye, nothing at the ground being filmed)
        // above the terrain, the same boundary the solve lands on, so a graze
        // can never survive.
        const s = Math.min(0.95, Math.max(0, probe.s));
        const rayHeight = eye.aslHeight + (eye.centerGround - eye.aslHeight) * s;
        expect(ground, `${mode} probe s=${probe.s.toFixed(2)} frame ${i}`).toBeLessThanOrEqual(
          rayHeight - probe.margin * (1 - s) + 1,
        );
      }
    }
  }
});

test("a tall peak forces the widen path bounded by the cap while the eye still clears", () => {
  // A peak tall enough that the tilt to the floor cannot lift the sightline over it,
  // so the zoom widening fallback engages. The widening is bounded (the resolved
  // zoom never drops more than MAX_CLEARANCE_WIDEN below the planned zoom), yet the
  // reconstructed eye still clears the terrain beneath it (the tilt floor carries the
  // residual the cap leaves). Uniform terrain so the resolved channels are exact.
  const plannedZoom = 13;
  const peak: TerrainSampler = ([lng]) => (lng < 0.1 ? 9_000 : 150);
  const frames = Array.from({ length: 24 }, () => frame({ pitch: 70, zoom: plannedZoom }));

  const { pitch, zoom } = resolveClearanceAdjustments(frames, itinerary, peak, {
    mode: "smart",
  });
  const eyeMargin = eyeMarginFor("smart");
  let widened = false;
  for (let i = 0; i < frames.length; i += 1) {
    const channel = frames[i];
    if (!channel) {
      continue;
    }

    const frameZoom = zoom[i] ?? plannedZoom;
    expect(frameZoom).toBeGreaterThanOrEqual(plannedZoom - MAX_CLEARANCE_WIDEN - 1e-6);
    if (frameZoom < plannedZoom - 1e-6) {
      widened = true;
    }

    const eye = reconstructEye(channel, frameZoom, pitch[i] ?? 70, peak);
    const eyeGround = peak(eye.lngLat);
    if (eyeGround !== null) {
      expect(eye.aslHeight, `eye frame ${i}`).toBeGreaterThanOrEqual(eyeGround + eyeMargin - 1);
    }
  }

  expect(widened).toBe(true);
});

test("a ridge off the central ray clips the old central-only set but the lateral probes catch it", () => {
  // A narrow tall spike placed at a lateral offset (perpendicular to the heading at
  // the look-at), inside the frame edge but off the central eye→target ray. A
  // central-only set (the eye footprint plus six on-ray samples) never reads the spike,
  // so it would leave the camera unadjusted; the lateral probes read it and force a
  // reframe. The spike is the same for every frame, so the response is uniform.
  const lat = 0;
  const span = viewportGroundSpanMeters(12, lat);
  const lateralOffset = LATERAL_OFFSET_SPAN_FRACTION * span;
  // The spike centre: the look-at offset perpendicular (north, bearing 90 + 90) by
  // the lateral probe distance. A tight radius so only a sample within ~80 m reads it.
  const spikeCenter = movePoint([0.1, 0], 180, lateralOffset);
  const spikeRadius = 80;
  const spike: TerrainSampler = ([lng, lat2]) => {
    const dEast = (lng - spikeCenter[0]) * METERS_PER_DEGREE_LAT * Math.cos(lat2 * TO_RAD);
    const dNorth = (lat2 - spikeCenter[1]) * METERS_PER_DEGREE_LAT;
    return Math.hypot(dEast, dNorth) < spikeRadius ? 5_000 : 150;
  };
  const frames = Array.from({ length: 20 }, () => frame({ pitch: 60, zoom: 12 }));

  // Reconstruct a central-only set (eye footprint + six on-ray samples) from the mode
  // pose and confirm none of them reads the spike: the gap the lateral probes close.
  const sample = frames[0];
  expect(sample).toBeDefined();
  if (sample) {
    const eye = reconstructEye(sample, 12, 60, spike);
    const oldSet: [number, number][] = [eye.lngLat];
    for (let step = 1; step <= 6; step += 1) {
      const s = step / 7;
      oldSet.push([
        eye.lngLat[0] + (sample.center[0] - eye.lngLat[0]) * s,
        eye.lngLat[1] + (sample.center[1] - eye.lngLat[1]) * s,
      ]);
    }

    for (const point of oldSet) {
      expect(spike(point)).toBe(150);
    }
  }

  // The pass reframes: the lateral probe reads the spike and lowers a channel.
  const { pitch, zoom } = resolveClearanceAdjustments(frames, itinerary, spike, {
    mode: "smart",
  });
  for (let i = 0; i < frames.length; i += 1) {
    const reframed = (pitch[i] ?? 60) < 60 - 1e-6 || (zoom[i] ?? 12) < 12 - 1e-6;
    expect(reframed, `frame ${i}`).toBe(true);
  }
});

test("a null DEM over the peak is treated as a hazard and reframes the camera", () => {
  // The itinerary carries elevations (so the itinerary surface is a known floor), but the DEM
  // is unloaded west of the look-at, exactly where a tall ridge would sit. The pass
  // must treat the null samples as a possible ridge (itinerary surface + the hazard
  // margin) and reframe, rather than reading the gap as clear air. Compared against a
  // flat baseline to confirm a real constraint fired.
  const elevatedRoute: RouteGeometry = {
    elevations: [1_500, 1_500, 1_500],
    line: [
      [0, 0],
      [0.1, 0],
      [0.2, 0],
    ],
  };
  // A low flight (zoom 16, steep pitch) so the eye sits a few hundred meters above
  // the 1500 m surface, the scale at which the +150 m hazard bump matters. At a high
  // aerial the eye is kilometers up and a 150 m bump is correctly below the frame.
  const nullWest: TerrainSampler = ([lng]) => (lng < 0.1 ? null : 1_500);
  const frames = Array.from({ length: 20 }, () => frame({ pitch: 70, zoom: 16 }));

  const hazard = resolveClearanceAdjustments(frames, elevatedRoute, nullWest, {
    mode: "smart",
  });
  const flat: TerrainSampler = () => 1_500;
  const baseline = resolveClearanceAdjustments(frames, elevatedRoute, flat, {
    mode: "smart",
  });

  for (let i = 0; i < frames.length; i += 1) {
    const reframed =
      (hazard.pitch[i] ?? 62) < (baseline.pitch[i] ?? 62) - 1e-6 ||
      (hazard.zoom[i] ?? 12) < (baseline.zoom[i] ?? 12) - 1e-6;
    expect(reframed, `frame ${i}`).toBe(true);
  }
});

test("an itinerary with no elevations and an all-null sampler stays the no-DEM no-op", () => {
  // The genuine no-terrain case: a 2D itinerary (no elevations) AND no DEM coverage
  // anywhere. No sample has any known ground to estimate a hazard from, so no frame
  // is constrained and the input zoom and pitch pass through unchanged: the embed /
  // render-free no-op the hazard treatment must preserve.
  const nullTerrainEverywhere: TerrainSampler = () => null;
  const frames = Array.from({ length: 20 }, () => frame({ pitch: 57, zoom: 11 }));

  const { pitch, zoom } = resolveClearanceAdjustments(frames, itinerary, nullTerrainEverywhere, {
    mode: "drone",
  });

  for (const value of zoom) {
    expect(value).toBeCloseTo(11, 5);
  }

  for (const value of pitch) {
    expect(value).toBeCloseTo(57, 5);
  }
});

test("a floaty mode keeps the eye higher than a grounded mode on the same peak", () => {
  // The per-mode scale lifts the resolved clearance per mode without homogenising the
  // modes: on the same modest peak the drone clearance (scale 1.4) raises the eye
  // higher than the smart clearance (scale 1.0). The peak is sub-cap (the widen does
  // not saturate MAX_CLEARANCE_WIDEN for either mode), so the scaled lift difference
  // shows in the resolved eye rather than both pinning at the cap floor. The terrain
  // is uniform frame to frame, so the resolved channels are exact. The eye is
  // reconstructed from each mode's own zoom AND pitch, so the comparison holds even
  // if the modes settle at different pitches.
  const peak: TerrainSampler = ([lng]) => (lng < 0.1 ? 2_000 : 200);
  const frames = Array.from({ length: 24 }, () => frame({ pitch: 60, zoom: 13 }));

  const drone = resolveClearanceAdjustments(frames, itinerary, peak, { mode: "drone" });
  const smart = resolveClearanceAdjustments(frames, itinerary, peak, { mode: "smart" });

  // Every frame: drone's eye sits at least as high as smart's (the scale only ever
  // lifts). At the mid frame the peak constraint is active and sub-cap, so drone is
  // strictly higher.
  for (let i = 0; i < frames.length; i += 1) {
    const channel = frames[i];
    if (!channel) {
      continue;
    }

    const droneEye = reconstructEye(channel, drone.zoom[i] ?? 13, drone.pitch[i] ?? 60, peak);
    const smartEye = reconstructEye(channel, smart.zoom[i] ?? 13, smart.pitch[i] ?? 60, peak);
    expect(droneEye.aslHeight, `frame ${i}`).toBeGreaterThanOrEqual(smartEye.aslHeight - 1e-6);
  }

  const mid = Math.floor(frames.length / 2);
  const channel = frames[mid];
  expect(channel).toBeDefined();
  if (channel) {
    const droneEye = reconstructEye(channel, drone.zoom[mid] ?? 13, drone.pitch[mid] ?? 60, peak);
    const smartEye = reconstructEye(channel, smart.zoom[mid] ?? 13, smart.pitch[mid] ?? 60, peak);
    expect(droneEye.aslHeight).toBeGreaterThan(smartEye.aslHeight);
  }
});

test("an anticipatory mode begins its reframe further ahead of the peak than a reactive one", () => {
  // A single tall-ridge frame in the middle of an otherwise unconstrained flight,
  // over a short itinerary so the per-mode anticipation distances convert to clearly
  // distinct frame windows (drone 480 m vs cinematic 220 m over ~2.2 km / 100
  // frames ≈ radius 22 vs 10). With no explicit anticipationMeters override the
  // pass reads the mode's own table entry: the drone's clearing response must set
  // in strictly earlier before the peak, and release strictly later after it, than
  // cinematic's on the identical constraint.
  const shortRoute: RouteGeometry = {
    line: [
      [0, 0],
      [0.01, 0],
      [0.02, 0],
    ],
  };
  const peakIndex = 50;
  const frames = Array.from({ length: 100 }, (_, index) =>
    frame({
      center: index === peakIndex ? [0.1, 0] : ([10, 0] as [number, number]),
      fraction: index / 99,
      zoom: 12,
    }),
  );
  const ridge: TerrainSampler = ([lng]) => (lng < 0.1 ? 6_000 : 100);

  const onsetSpan = (mode: CameraMode): { first: number; last: number } => {
    const { pitch, zoom } = resolveClearanceAdjustments(frames, shortRoute, ridge, {
      mode,
    });
    let first = -1;
    let last = -1;
    for (let i = 0; i < frames.length; i += 1) {
      if ((pitch[i] ?? 60) < 60 - 1e-6 || (zoom[i] ?? 12) < 12 - 1e-6) {
        if (first === -1) {
          first = i;
        }

        last = i;
      }
    }

    return { first, last };
  };

  const drone = onsetSpan("drone");
  const cinematic = onsetSpan("cinematic");
  expect(drone.first).toBeGreaterThanOrEqual(0);
  expect(cinematic.first).toBeGreaterThanOrEqual(0);
  expect(drone.first).toBeLessThan(cinematic.first);
  expect(drone.last).toBeGreaterThan(cinematic.last);
});

test("a flat itinerary returns the input channels bit-identically across modes", () => {
  // A flat itinerary fires no constraint for any mode (the per-mode eye scale never
  // enlarges a margin where no eye-floor constraint is hit), so the pass returns the
  // input zoom and pitch verbatim (bit-identical, not merely close) on both channels
  // for every mode. This is the all-clear short-circuit the no-op rests on.
  const inputs = Array.from({ length: 20 }, (_, i) =>
    frame({ pitch: 55 + (i % 5), zoom: 11 + (i % 3) }),
  );
  const inputZooms = inputs.map((channel) => channel.zoom);
  const inputPitches = inputs.map((channel) => channel.pitch);

  for (const mode of ALL_MODES) {
    const { pitch, zoom } = resolveClearanceAdjustments(inputs, itinerary, flatTerrain, {
      mode,
    });
    expect(zoom, `${mode} zoom`).toEqual(inputZooms);
    expect(pitch, `${mode} pitch`).toEqual(inputPitches);
  }
});

/**
 * marchingRampFrames builds a long flight whose centre marches east across a smooth
 * westward terrain ramp, so the clearance response varies smoothly frame to frame
 * (rather than being uniform). It is the fixture the decimation tests compare a
 * strided solve against a per-frame solve over.
 */
const marchingRampFrames = (count: number): ClearanceFrame[] =>
  Array.from({ length: count }, (_, i) =>
    frame({ center: [0.02 + (0.14 * i) / (count - 1), 0], fraction: i / (count - 1), zoom: 12 }),
  );

/** rampTerrain is a smooth westward ramp: tall in the west, tapering to a low floor east. */
const rampTerrain: TerrainSampler = ([lng]) => 200 + Math.max(0, 0.14 - lng) * 50_000;

test("the decimated clearance pass matches the per-frame pass within a small tolerance", () => {
  // Solving every 8th frame and interpolating the gaps must reconstruct the per-frame
  // envelope closely: the dilation + Gaussian tail already averages over tens of
  // frames, far coarser than the sub-stride the interpolation spans.
  const count = 120;
  const frames = marchingRampFrames(count);

  const perFrame = resolveClearanceAdjustments(frames, itinerary, rampTerrain, {
    mode: "smart",
  });
  const decimated = resolveClearanceAdjustments(frames, itinerary, rampTerrain, {
    mode: "smart",
    sampleStride: 8,
  });

  let maxZoom = 0;
  let maxPitch = 0;
  for (let i = 0; i < count; i += 1) {
    maxZoom = Math.max(maxZoom, Math.abs((perFrame.zoom[i] ?? 0) - (decimated.zoom[i] ?? 0)));
    maxPitch = Math.max(maxPitch, Math.abs((perFrame.pitch[i] ?? 0) - (decimated.pitch[i] ?? 0)));
  }

  expect(maxZoom).toBeLessThan(0.5);
  expect(maxPitch).toBeLessThan(2);
});

test("a sampleStride of 1 is bit-identical to omitting the stride", () => {
  // The default (absent) stride and an explicit stride of 1 both solve every frame and
  // interpolate nothing, so the resolved envelopes are equal to the last bit: the
  // guarantee every per-frame test rests on.
  const ridge: TerrainSampler = ([lng]) => (lng < 0.1 ? 6_000 : 100);
  const frames = Array.from({ length: 40 }, (_, i) => frame({ fraction: i / 39, zoom: 12 }));

  const omitted = resolveClearanceAdjustments(frames, itinerary, ridge, { mode: "smart" });
  const strideOne = resolveClearanceAdjustments(frames, itinerary, ridge, {
    mode: "smart",
    sampleStride: 1,
  });

  expect(strideOne.zoom).toEqual(omitted.zoom);
  expect(strideOne.pitch).toEqual(omitted.pitch);
});

test("an interpolated frame stays within its two bracketing sampled frames", () => {
  // The smooth westward ramp makes the resolved envelope monotone along the flight, so
  // a frame between two solved samples (a linear interpolation of them before the
  // monotone-preserving smoothing tail) stays within the range the two bracketing
  // sampled frames span: a monotone series has no interior excursion.
  const count = 100;
  const stride = 10;
  const frames = marchingRampFrames(count);

  const { pitch, zoom } = resolveClearanceAdjustments(frames, itinerary, rampTerrain, {
    mode: "smart",
    sampleStride: stride,
  });

  // Frame 45 sits between the solved samples at 40 and 50.
  const below = 40;
  const above = 50;
  const interior = 45;
  const within = (series: number[]): boolean => {
    const lo = Math.min(series[below] ?? 0, series[above] ?? 0) - 1e-6;
    const hi = Math.max(series[below] ?? 0, series[above] ?? 0) + 1e-6;

    return (series[interior] ?? 0) >= lo && (series[interior] ?? 0) <= hi;
  };
  expect(within(zoom)).toBe(true);
  expect(within(pitch)).toBe(true);
});

test("the decimated pass still reframes over a ridge", () => {
  // A tall uniform ridge west of every look-at: even solving only every 8th frame, the
  // strided pass must reframe the flight off its input (a lower pitch and/or zoom).
  const ridge: TerrainSampler = ([lng]) => (lng < 0.1 ? 6_000 : 100);
  const frames = Array.from({ length: 60 }, () => frame({ pitch: 60, zoom: 12 }));

  const { pitch, zoom } = resolveClearanceAdjustments(frames, itinerary, ridge, {
    mode: "smart",
    sampleStride: 8,
  });

  const reframed = frames.some(
    (_, i) => (pitch[i] ?? 60) < 60 - 1e-6 || (zoom[i] ?? 12) < 12 - 1e-6,
  );
  expect(reframed).toBe(true);
});

test("the decimated pass respects the pitch floor over an impassable wall", () => {
  // An impossibly tall wall the tilt can never clear: even strided, the resolved pitch
  // must stop at the ~20° floor rather than driving fully overhead.
  const wall: TerrainSampler = ([lng]) => (lng < 0.1 ? 30_000 : 100);
  const frames = Array.from({ length: 60 }, () => frame({ pitch: 70, zoom: 12 }));

  const { pitch } = resolveClearanceAdjustments(frames, itinerary, wall, {
    mode: "smart",
    sampleStride: 8,
  });

  for (const value of pitch) {
    expect(value).toBeGreaterThanOrEqual(20 - 1e-6);
  }
});

test("the decimated pass is a no-op on flat terrain", () => {
  // Low uniform ground fires no constraint, so the pass returns the input channels
  // verbatim whatever the stride (the all-clear short-circuit precedes the sampling).
  const frames = Array.from({ length: 60 }, () => frame({ pitch: 60, zoom: 12 }));

  const { pitch, zoom } = resolveClearanceAdjustments(frames, itinerary, flatTerrain, {
    mode: "smart",
    sampleStride: 8,
  });

  for (const value of zoom) {
    expect(value).toBeCloseTo(12, 5);
  }

  for (const value of pitch) {
    expect(value).toBeCloseTo(60, 5);
  }
});

test("clearanceSampleStride is 1 for a small flight, grows with the frame count, and caps the solves", () => {
  const routeLen = 5_000;

  // A short flight solves every frame.
  expect(clearanceSampleStride(30, routeLen, { mode: "smart" })).toBe(1);

  // A far longer flight over the same itinerary strides above 1 (fewer solves than frames).
  const longStride = clearanceSampleStride(3_600, routeLen, { mode: "smart" });
  expect(longStride).toBeGreaterThan(1);

  // However long the flight, the stride keeps the solve count within MAX_CLEARANCE_SOLVES
  // (300): a 120 s / 60 fps track is 7200 frames, whose strided solve count stays capped.
  const hugeCount = 7_200;
  const hugeStride = clearanceSampleStride(hugeCount, routeLen, { mode: "smart" });
  expect(Math.ceil(hugeCount / hugeStride)).toBeLessThanOrEqual(300);
});

test("clearanceSampleStride never exceeds the smoothing window", () => {
  // On a long itinerary the solve-budget floor (ceil(count / MAX_CLEARANCE_SOLVES)) could push
  // the stride past the smoothing window, dropping below one solved frame per window and
  // letting a window-wide ridge fall between samples. The stride is clamped to the window,
  // so a decimated preview never clips terrain the full-density export clears. The window is
  // mirrored here from the same math the pass uses (smart anticipation is 300 m).
  const windowFor = (count: number, routeLen: number): number =>
    Math.max(1, Math.round(sigmaFramesForMeters(300, count, routeLen)));

  // Long / high-fps mountain itineraries reachable at the defaults: 120 s / 30 fps over ~90 km
  // and ~120 km, and 120 s / 60 fps over ~65 km, plus a short flight for contrast.
  const cases: [number, number][] = [
    [600, 5_000],
    [3_600, 90_000],
    [3_600, 120_000],
    [7_200, 65_000],
  ];
  for (const [count, routeLen] of cases) {
    const stride = clearanceSampleStride(count, routeLen, { mode: "smart" });
    const label = `count=${count} routeLen=${routeLen}`;
    expect(stride, label).toBeGreaterThanOrEqual(1);
    expect(stride, label).toBeLessThanOrEqual(windowFor(count, routeLen));
  }
});
