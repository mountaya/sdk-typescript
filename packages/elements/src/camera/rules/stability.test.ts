import { expect, test } from "vite-plus/test";

import type { TerrainSampler } from "./clearance.js";
import {
  generateChasePlan,
  generateCinematicPlan,
  generateDronePlan,
  generateHelicopterPlan,
  generateOverviewPlan,
  generateSmartPlan,
} from "./modes.js";
import type { CameraPlan, CameraShot, RouteGeometry } from "./plan.js";
import { createCameraPlan } from "./plan.js";
import { cumulativeMeters, tangentBearingAtMeters } from "./route.js";
import { resolveCameraTrack, resolveFrameProgressions, resolveRouteMarkers } from "./track.js";
import type { CameraMode } from "./vocabulary.js";
import { viewportGroundSpanMeters, zoomToAltitude } from "./zoom.js";

const LAT = 46;
const METERS_PER_DEGREE_LAT = 111_320;
const METERS_PER_DEGREE_LNG = 111_320 * Math.cos((LAT * Math.PI) / 180);
const TO_RAD = Math.PI / 180;

/** offset returns the [lng, lat] `east`/`north` meters from a lat-46 origin. */
const offset = (origin: [number, number], east: number, north: number): [number, number] => [
  origin[0] + east / METERS_PER_DEGREE_LNG,
  origin[1] + north / METERS_PER_DEGREE_LAT,
];

/**
 * switchbackRoute is six 500 m legs joined by 30 m-radius 180° hairpin turns,
 * alternating east/west and stepping north each turn (lat 46). It is the worst case
 * for the heading channel (the itinerary tangent reverses ~180° within ~94 m of trail
 * at every turn), so it exercises the bearing follow and the unwrapped smoothing
 * against a whip.
 */
const switchbackRoute = (): RouteGeometry => {
  const origin: [number, number] = [6, LAT];
  const line: [number, number][] = [];
  const legLength = 500;
  const radius = 30;
  const stepMeters = 12;
  let east = 0;
  let north = 0;
  let direction = 1;
  for (let leg = 0; leg < 6; leg += 1) {
    const steps = Math.round(legLength / stepMeters);
    for (let step = 0; step <= steps; step += 1) {
      line.push(offset(origin, east + direction * (step / steps) * legLength, north));
    }

    east += direction * legLength;
    const turnSteps = 10;
    for (let step = 1; step <= turnSteps; step += 1) {
      const theta = (step / turnSteps) * Math.PI;
      const centerEast = east;
      const centerNorth = north + radius;
      const angle = direction > 0 ? -Math.PI / 2 + theta : Math.PI / 2 + theta;
      line.push(
        offset(
          origin,
          centerEast + radius * Math.sin(angle) * direction,
          centerNorth - radius * Math.cos(angle),
        ),
      );
    }

    north += 2 * radius;
    direction = -direction;
  }

  return { line };
};

/**
 * rollingRoute is a straight eastward itinerary whose elevation alternates a ±12° grade
 * every ~433 m (lat 46). It is the worst case for the smart mode's slope-driven
 * pitch (the grade flips leg to leg), so it exercises the pitch de-pumping (the
 * smoothed slope and the rate-limited keyframe pitch) against the horizon breathing.
 */
const rollingRoute = (): RouteGeometry => {
  const origin: [number, number] = [6, LAT];
  const line: [number, number][] = [];
  const elevations: number[] = [];
  const segmentLength = 433;
  const stepMeters = 12;
  const segmentRise = segmentLength * Math.tan(12 * TO_RAD);
  const segments = 8;
  let elevation = 1_500;
  let east = 0;
  let sign = 1;
  line.push(offset(origin, 0, 0));
  elevations.push(elevation);
  for (let segment = 0; segment < segments; segment += 1) {
    const steps = Math.round(segmentLength / stepMeters);
    for (let step = 1; step <= steps; step += 1) {
      east += stepMeters;
      elevation += (sign * segmentRise) / steps;
      line.push(offset(origin, east, 0));
      elevations.push(elevation);
    }

    sign = -sign;
  }

  return { elevations, line };
};

/** straightFlatRoute is a straight eastward itinerary of `lengthM` at a constant elevation. */
const straightFlatRoute = (lengthM: number, elevationM: number): RouteGeometry => {
  const origin: [number, number] = [6, LAT];
  const line: [number, number][] = [];
  const elevations: number[] = [];
  const steps = 500;
  for (let step = 0; step <= steps; step += 1) {
    line.push(offset(origin, (step / steps) * lengthM, 0));
    elevations.push(elevationM);
  }

  return { elevations, line };
};

/** circularDelta is the absolute shortest angular distance in degrees between two headings. */
const circularDelta = (a: number, b: number): number => {
  const d = (((a - b) % 360) + 360) % 360;

  return Math.min(d, 360 - d);
};

/** groundDistance is the planar (local equirectangular) distance in meters at lat 46. */
const groundDistance = (a: [number, number], b: [number, number]): number => {
  const dEast = (a[0] - b[0]) * METERS_PER_DEGREE_LNG;
  const dNorth = (a[1] - b[1]) * METERS_PER_DEGREE_LAT;

  return Math.hypot(dEast, dNorth);
};

/** shot builds a full CameraShot from a partial, filling the defaulted fields. */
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

/** directorPlan parses a director plan from shots and overrides its target duration. */
const directorPlan = (shots: CameraShot[], targetDurationMs: number): CameraPlan => {
  const parsed = createCameraPlan({ mode: "director", shots });

  return { ...parsed, targetDurationMs };
};

/** atDuration regenerates a preset plan at the requested target duration. */
const atDuration = (plan: CameraPlan, targetDurationMs: number): CameraPlan => ({
  ...plan,
  targetDurationMs,
});

const switchback = switchbackRoute();
const rolling = rollingRoute();

test("the bearing never whips on a switchback and stays within the per-mode rate", () => {
  // The hard anti-snap guarantee: no frame may turn more than 25°. On top of that
  // each mode holds its own per-frame rate: smart, drone, overview, and helicopter
  // smooth tightly enough for a steady follow/pan, while chase and cinematic bank
  // the hardest into a corner. The 30 m-radius hairpin is a worst case, so the
  // reactive modes' rates are read against calibrated ceilings that still forbid a
  // whip.
  const limits: Record<string, number> = {
    chase: 24,
    cinematic: 22,
    drone: 4.5,
    helicopter: 8,
    overview: 6,
    smart: 7,
  };
  const generators = {
    chase: generateChasePlan,
    cinematic: generateCinematicPlan,
    drone: generateDronePlan,
    helicopter: generateHelicopterPlan,
    overview: generateOverviewPlan,
    smart: generateSmartPlan,
  };
  for (const mode of ["smart", "cinematic", "drone", "helicopter", "chase", "overview"] as const) {
    for (const ms of [20_000, 30_000]) {
      const plan = atDuration(generators[mode](switchback, { targetDurationMs: ms }), ms);
      const track = resolveCameraTrack(plan, switchback);
      let maxDelta = 0;
      for (let i = 1; i < track.length; i += 1) {
        maxDelta = Math.max(
          maxDelta,
          circularDelta(track[i]?.bearing ?? 0, track[i - 1]?.bearing ?? 0),
        );
      }

      expect(maxDelta, `${mode} ${ms / 1000}s`).toBeLessThanOrEqual(limits[mode] ?? 25);
      expect(maxDelta, `${mode} ${ms / 1000}s anti-snap`).toBeLessThan(25);
    }
  }
});

test("the smart heading tracks the itinerary tangent through a switchback rather than lagging far behind", () => {
  // The smoothed follow heading should sit close to the itinerary's own anticipated
  // tangent at the athlete. On a switchback the heading deliberately eases through
  // each 180° reversal (it must not whip), so the mean error is read against a
  // calibrated ceiling that still proves the heading follows the path.
  const plan = atDuration(generateSmartPlan(switchback, { targetDurationMs: 20_000 }), 20_000);
  const track = resolveCameraTrack(plan, switchback);
  const fractions = resolveFrameProgressions(plan);
  const cumulative = cumulativeMeters(switchback.line);
  const routeMeters = cumulative[cumulative.length - 1] ?? 0;

  let sum = 0;
  for (let i = 0; i < track.length; i += 1) {
    const meters = (fractions[i] ?? 0) * routeMeters;
    // Compare against the itinerary tangent at the smart mode's own 120 m follow
    // lookahead (the heading the camera is actually aiming at), so the metric reads
    // the follow accuracy, not the (deliberate) lag behind the instantaneous tangent
    // through a hairpin.
    const tangent = tangentBearingAtMeters(switchback.line, meters, 120, cumulative);
    sum += circularDelta(track[i]?.bearing ?? 0, tangent);
  }

  expect(sum / track.length).toBeLessThanOrEqual(20);
});

test("the smart pitch and zoom do not pump on rolling terrain", () => {
  // The de-pump: with the slope flipping ±12° every ~433 m, the smart pitch must
  // not breathe and the zoom must not pulse leg to leg. The rate is measured over
  // the steady travel (away from the deliberate establishing-beat push-in/settle at
  // the ends), so it isolates the rolling motion the smoothing governs.
  const plan = atDuration(generateSmartPlan(rolling, { targetDurationMs: 20_000 }), 20_000);
  const track = resolveCameraTrack(plan, rolling);
  const from = Math.floor(track.length * 0.2);
  const to = Math.ceil(track.length * 0.8);
  let maxDeltaZoom = 0;
  let maxDeltaPitch = 0;
  for (let i = from + 1; i <= to; i += 1) {
    maxDeltaZoom = Math.max(
      maxDeltaZoom,
      Math.abs((track[i]?.zoom ?? 0) - (track[i - 1]?.zoom ?? 0)),
    );
    maxDeltaPitch = Math.max(
      maxDeltaPitch,
      Math.abs((track[i]?.pitch ?? 0) - (track[i - 1]?.pitch ?? 0)),
    );
  }

  expect(maxDeltaZoom).toBeLessThanOrEqual(0.05);
  expect(maxDeltaPitch).toBeLessThanOrEqual(0.25);
});

test("the smart interior keyframe pitch range stays narrow on rolling terrain", () => {
  // The slope smoothing and the 8° rate limit collapse the per-keyframe pitch swing a
  // raw slope read would produce on alternating grades. The residual reflects the
  // genuine sustained grade the 800 m lookahead still sees, not a leg-to-leg pump.
  const plan = generateSmartPlan(rolling, { targetDurationMs: 20_000 });
  const interior = plan.shots.slice(1, -1).map((shot) => shot.pitchDeg);
  const range = Math.max(...interior) - Math.min(...interior);

  expect(range).toBeLessThanOrEqual(3.5);
  // No two adjacent interior keyframes step more than the rate limit.
  let maxStep = 0;
  for (let i = 1; i < interior.length; i += 1) {
    maxStep = Math.max(maxStep, Math.abs((interior[i] ?? 0) - (interior[i - 1] ?? 0)));
  }

  expect(maxStep).toBeLessThanOrEqual(8);
});

test("the athlete stays within the framing budget on a switchback for every preset", () => {
  // The divergence budget bounds how far the look-at centre may drift from the
  // moving marker, as a fraction of the viewport's ground span. Every preset on the
  // hairpins, and a tight zoom-17 director follow (which would otherwise let the
  // centre and the athlete pull far apart), keep the athlete inside the budget on
  // every frame.
  const generators = {
    chase: generateChasePlan,
    cinematic: generateCinematicPlan,
    drone: generateDronePlan,
    helicopter: generateHelicopterPlan,
    overview: generateOverviewPlan,
    smart: generateSmartPlan,
  };
  const plans: CameraPlan[] = [
    atDuration(generators.smart(switchback, { targetDurationMs: 20_000 }), 20_000),
    atDuration(generators.cinematic(switchback, { targetDurationMs: 20_000 }), 20_000),
    atDuration(generators.drone(switchback, { targetDurationMs: 20_000 }), 20_000),
    atDuration(generators.helicopter(switchback, { targetDurationMs: 20_000 }), 20_000),
    atDuration(generators.chase(switchback, { targetDurationMs: 20_000 }), 20_000),
    atDuration(generators.overview(switchback, { targetDurationMs: 20_000 }), 20_000),
    directorPlan(
      [
        shot({ at: 0, id: "a", zoom: 17 }),
        shot({ at: 0.5, id: "b", zoom: 17 }),
        shot({ at: 1, id: "c", zoom: 17 }),
      ],
      20_000,
    ),
  ];
  for (const plan of plans) {
    const track = resolveCameraTrack(plan, switchback);
    const markers = resolveRouteMarkers(plan, switchback);
    for (let i = 0; i < track.length; i += 1) {
      const pose = track[i];
      const marker = markers[i];
      if (!pose || !marker) {
        continue;
      }

      const span = viewportGroundSpanMeters(pose.zoom, pose.center[1]);
      expect(groundDistance(pose.center, marker) / span).toBeLessThanOrEqual(0.34);
    }
  }
});

test("the camera leads the athlete along the itinerary mid-flight while the endpoints stay pinned", () => {
  // On a straight flight the look-at point sits ahead of the athlete by ~the mode's
  // screen-fraction lead, signed forward, so the trail the rider is about to take
  // opens in frame. The lead ramps to 0 at both ends, so frame 0 sits on the itinerary
  // start and the last frame on the finish.
  const itinerary = straightFlatRoute(5_000, 1_000);
  const plan = atDuration(generateSmartPlan(itinerary, { targetDurationMs: 20_000 }), 20_000);
  const track = resolveCameraTrack(plan, itinerary);
  const markers = resolveRouteMarkers(plan, itinerary);
  const mid = Math.floor(track.length / 2);
  const midPose = track[mid];
  const midMarker = markers[mid];
  expect(midPose).toBeDefined();
  expect(midMarker).toBeDefined();

  const span = viewportGroundSpanMeters(midPose?.zoom ?? 0, LAT);
  const signedLead = ((midPose?.center[0] ?? 0) - (midMarker?.[0] ?? 0)) * METERS_PER_DEGREE_LNG;
  const ratio = signedLead / span;
  // Signed forward (positive: ahead along the eastward itinerary) and ~0.16 of the span.
  expect(ratio).toBeGreaterThanOrEqual(0);
  expect(ratio).toBeGreaterThanOrEqual(0.16 * 0.75);
  expect(ratio).toBeLessThanOrEqual(0.16 * 1.25);

  const first = track[0];
  const last = track[track.length - 1];
  const start = itinerary.line[0];
  const end = itinerary.line[itinerary.line.length - 1];
  expect(groundDistance(first?.center ?? [0, 0], start ?? [0, 0])).toBeLessThanOrEqual(1);
  expect(groundDistance(last?.center ?? [0, 0], end ?? [0, 0])).toBeLessThanOrEqual(1);
});

test("a generated smart intro hold dwells statically and pushes in, the outro settles out", () => {
  // The hold becomes a deliberate beat: the marker freezes, pitch and bearing hold,
  // and the zoom eases monotonically from a wider establishing framing onto the
  // keyframe (intro) and out to a wider settle (outro), by the mode's reveal/settle
  // amount. Marker creep across the dwell is essentially zero.
  const plan = generateSmartPlan(switchback, { targetDurationMs: 20_000 });
  const track = resolveCameraTrack(plan, switchback);
  const markers = resolveRouteMarkers(plan, switchback);
  const introHoldMs = plan.shots[0]?.holdMs ?? 0;
  const outroHoldMs = plan.shots[plan.shots.length - 1]?.holdMs ?? 0;
  const totalMs = plan.targetDurationMs + plan.shots.reduce((sum, shot) => sum + shot.holdMs, 0);
  const lastFrame = track.length - 1;
  const introEnd = Math.floor((introHoldMs / totalMs) * lastFrame);
  const outroStart = Math.ceil(((totalMs - outroHoldMs) / totalMs) * lastFrame);

  // Marker frozen and pitch/bearing static across the intro dwell.
  const introMarker = markers[0];
  const introPose = track[0];
  for (let i = 1; i <= introEnd; i += 1) {
    expect(groundDistance(markers[i] ?? [0, 0], introMarker ?? [0, 0])).toBeLessThanOrEqual(0.5);
    expect(Math.abs((track[i]?.pitch ?? 0) - (introPose?.pitch ?? 0))).toBeLessThanOrEqual(1e-6);
    expect(circularDelta(track[i]?.bearing ?? 0, introPose?.bearing ?? 0)).toBeLessThanOrEqual(
      1e-6,
    );
  }

  // Intro zoom rises monotonically and lands the reveal amount above its start.
  for (let i = 1; i <= introEnd; i += 1) {
    expect(track[i]?.zoom ?? 0).toBeGreaterThanOrEqual((track[i - 1]?.zoom ?? 0) - 1e-9);
  }

  const introRise = (track[introEnd]?.zoom ?? 0) - (track[0]?.zoom ?? 0);
  expect(Math.abs(introRise - 0.42)).toBeLessThanOrEqual(0.05);

  // Outro zoom settles monotonically wider by the settle amount.
  for (let i = outroStart + 1; i <= lastFrame; i += 1) {
    expect(track[i]?.zoom ?? 0).toBeLessThanOrEqual((track[i - 1]?.zoom ?? 0) + 1e-9);
  }

  const outroWiden = (track[outroStart]?.zoom ?? 0) - (track[lastFrame]?.zoom ?? 0);
  expect(Math.abs(outroWiden - 0.3)).toBeLessThanOrEqual(0.05);
});

test("both resolvers are deterministic", () => {
  const plan = atDuration(generateSmartPlan(switchback, { targetDurationMs: 20_000 }), 20_000);
  expect(resolveCameraTrack(plan, switchback)).toEqual(resolveCameraTrack(plan, switchback));
  expect(resolveRouteMarkers(plan, switchback)).toEqual(resolveRouteMarkers(plan, switchback));
});

test("a helicopter intro hold still pushes in despite its value bearings", () => {
  // The hold shaping exempts only a DIRECTOR's authored non-follow dwell; a
  // preset's value-bearing beat is part of its character, so the helicopter's
  // intro reveal opens wider and pushes in monotonically onto the establishing
  // keyframe exactly like a following preset's.
  const plan = generateHelicopterPlan(switchback, { targetDurationMs: 20_000 });
  const track = resolveCameraTrack(plan, switchback);
  const introHoldMs = plan.shots[0]?.holdMs ?? 0;
  const totalMs = plan.targetDurationMs + plan.shots.reduce((sum, shot) => sum + shot.holdMs, 0);
  const lastFrame = track.length - 1;
  const introEnd = Math.floor((introHoldMs / totalMs) * lastFrame);

  for (let i = 1; i <= introEnd; i += 1) {
    expect(track[i]?.zoom ?? 0).toBeGreaterThanOrEqual((track[i - 1]?.zoom ?? 0) - 1e-9);
  }

  const introRise = (track[introEnd]?.zoom ?? 0) - (track[0]?.zoom ?? 0);
  expect(Math.abs(introRise - 0.8)).toBeLessThanOrEqual(0.05);
});

test("a director's value-shot dwell stays exactly as authored, with no breathe", () => {
  // The narrowed gate: a hand-placed non-follow hold is the author's framing, so
  // no reveal/settle/breathe is layered onto it, and the zoom is constant across the
  // whole dwell.
  const straight = straightFlatRoute(3_000, 1_000);
  const plan = directorPlan(
    [
      shot({ at: 0, id: "a", zoom: 14 }),
      shot({ at: 0.5, bearingDeg: 90, bearingMode: "value", holdMs: 3_000, id: "held", zoom: 15 }),
      shot({ at: 1, id: "c", zoom: 14 }),
    ],
    20_000,
  );
  const track = resolveCameraTrack(plan, straight);
  const markers = resolveRouteMarkers(plan, straight);

  // The dwell is the frames whose marker is frozen at the itinerary midpoint; collect
  // them and assert the zoom never moves across the window.
  const mid = markers[Math.floor(markers.length / 2)];
  const dwellZooms: number[] = [];
  for (let i = 0; i < track.length; i += 1) {
    if (groundDistance(markers[i] ?? [0, 0], mid ?? [0, 0]) <= 0.5) {
      dwellZooms.push(track[i]?.zoom ?? 0);
    }
  }

  expect(dwellZooms.length).toBeGreaterThan(10);
  const min = Math.min(...dwellZooms);
  const max = Math.max(...dwellZooms);
  expect(max - min).toBeLessThanOrEqual(1e-9);
});

test("an all-locked plan holds a constant bearing and a value orbit hits its authored bearing", () => {
  // Authoring is respected: a plan of locked shots never spins (the heading is the
  // itinerary's overall first-to-last bearing on every frame), and a value-bearing
  // orbit shot reaches its authored bearing at its keyframe. During the orbit's
  // hold no lead is applied: the look-at point stays essentially on the athlete,
  // unlike a following shot which rides ahead.
  const locked = directorPlan(
    [
      shot({ at: 0, bearingMode: "locked", id: "a", zoom: 13 }),
      shot({ at: 1, bearingMode: "locked", id: "b", zoom: 13 }),
    ],
    20_000,
  );
  const lockedTrack = resolveCameraTrack(locked, switchback);
  const lockedBearing = lockedTrack[0]?.bearing ?? 0;
  for (const pose of lockedTrack) {
    expect(circularDelta(pose.bearing, lockedBearing)).toBeLessThanOrEqual(1e-6);
  }

  // The orbit sits on a straight stretch so the centre-glide does not itself pull
  // the look-at point off the athlete: any gap there would be lead, which the value
  // shot must not take.
  const straight = straightFlatRoute(3_000, 1_000);
  const orbit = directorPlan(
    [
      shot({ at: 0, id: "a", zoom: 14 }),
      shot({ at: 0.5, bearingDeg: 123, bearingMode: "value", holdMs: 3_000, id: "orb", zoom: 15 }),
      shot({ at: 1, id: "c", zoom: 14 }),
    ],
    20_000,
  );
  const orbitTrack = resolveCameraTrack(orbit, straight);
  const orbitMarkers = resolveRouteMarkers(orbit, straight);
  let minBearingError = Number.POSITIVE_INFINITY;
  let maxCenterMarker = 0;
  for (let i = 0; i < orbitTrack.length; i += 1) {
    const pose = orbitTrack[i];
    const marker = orbitMarkers[i];
    if (!pose || !marker) {
      continue;
    }

    const error = circularDelta(pose.bearing, 123);
    minBearingError = Math.min(minBearingError, error);
    if (error < 2) {
      maxCenterMarker = Math.max(maxCenterMarker, groundDistance(pose.center, marker));
    }
  }

  expect(minBearingError).toBeLessThanOrEqual(1.5);
  // The centre must stay pinned to the athlete through the orbit: a value shot
  // takes no lead (which would read as tens to hundreds of meters). The dozen-meter
  // allowance absorbs the centre-glide smoothing sampled densely across the hold's
  // shoulders on the wall-clock frame grid.
  expect(maxCenterMarker).toBeLessThanOrEqual(12);
});

// The clearance constants, mirrored from clearance.ts so the end-to-end eye
// reconstruction below reads the same margins the pass enforces.
const EYE_CLEARANCE_MARGIN = 120;
const RAY_CLEARANCE_MARGIN = 90;
const modeEyeClearanceScale: Record<CameraMode, number> = {
  chase: 1.0,
  cinematic: 1.1,
  director: 1.0,
  drone: 1.4,
  helicopter: 1.3,
  overview: 1.15,
  smart: 1.0,
};
const PEAK_MODES: CameraMode[] = [
  "smart",
  "cinematic",
  "drone",
  "helicopter",
  "chase",
  "overview",
  "director",
];

/**
 * peakRoute is a straight eastward itinerary at lat 46 that climbs a hill: the elevation
 * rises from a base to a `peakM` summit at the itinerary midpoint and falls back, so the
 * trail itself goes over high ground in the middle. It is the worst case for the
 * clearance pass: the camera flying a hill must keep the eye and the framed terrain
 * above the summit rather than punching through it.
 */
const peakRoute = (lengthM: number, baseM: number, peakM: number): RouteGeometry => {
  const origin: [number, number] = [6, LAT];
  const line: [number, number][] = [];
  const elevations: number[] = [];
  const steps = 400;
  for (let step = 0; step <= steps; step += 1) {
    const fraction = step / steps;
    line.push(offset(origin, fraction * lengthM, 0));
    // A raised cosine bump: base at the ends, peakM at the midpoint.
    elevations.push(baseM + (peakM - baseM) * Math.sin(Math.PI * fraction) ** 2);
  }

  return { elevations, line };
};

/**
 * peakSampler is a DEM field matching peakRoute: a 2D raised-cosine ridge centred on
 * the itinerary midpoint that returns the summit height near the middle and the base
 * height at the ends, with a Gaussian falloff perpendicular to the itinerary so the eye
 * (which trails behind the look-at) and the forward fan both read the high ground. It
 * is non-null everywhere, so the reconstructed centre ground is the sample directly
 * (no itinerary fallback), which keeps the eye reconstruction exact.
 */
const peakSampler = (
  itinerary: RouteGeometry,
  lengthM: number,
  baseM: number,
  peakM: number,
): TerrainSampler => {
  const start = itinerary.line[0] ?? [6, LAT];
  return ([lng, lat]) => {
    const east = (lng - start[0]) * METERS_PER_DEGREE_LNG;
    const north = (lat - start[1]) * METERS_PER_DEGREE_LAT;
    const along = Math.min(1, Math.max(0, east / lengthM));
    const ridge = baseM + (peakM - baseM) * Math.sin(Math.PI * along) ** 2;
    // Perpendicular falloff over ~600 m so the ridge has a finite width the eye and
    // the lateral probes sit within near the summit.
    const falloff = Math.exp(-((north / 600) ** 2));

    return baseM + (ridge - baseM) * falloff;
  };
};

/**
 * reconstructEyeAsl rebuilds the camera eye's ASL height for a resolved pose the way
 * the clearance pass does: altitude from the zoom, plus `altitude * cos(pitch)` above
 * the centre ground the sampler reports under the look-at. Used to assert the resolved
 * camera clears the terrain end to end.
 */
const reconstructEyeAsl = (
  pose: { center: [number, number]; pitch: number; zoom: number },
  sampler: TerrainSampler,
): number => {
  const altitude = zoomToAltitude(pose.zoom, pose.center[1]);
  const centerGround = sampler(pose.center) ?? 0;

  return centerGround + altitude * Math.max(0.05, Math.cos(pose.pitch * TO_RAD));
};

/**
 * reconstructEyeLngLat rebuilds the eye footprint for a resolved pose (the point
 * `altitude * sin(pitch)` behind the look-at along `bearing + 180`), so the terrain
 * directly beneath the eye can be sampled and compared against the eye height.
 */
const reconstructEyeLngLat = (pose: {
  bearing: number;
  center: [number, number];
  pitch: number;
  zoom: number;
}): [number, number] => {
  const altitude = zoomToAltitude(pose.zoom, pose.center[1]);
  const groundOffset = altitude * Math.max(0, Math.sin(pose.pitch * TO_RAD));
  const bearingRad = (pose.bearing + 180) * TO_RAD;
  const dNorth = Math.cos(bearingRad) * groundOffset;
  const dEast = Math.sin(bearingRad) * groundOffset;
  const metersPerDegLng = METERS_PER_DEGREE_LAT * Math.cos(pose.center[1] * TO_RAD);

  return [
    pose.center[0] + (metersPerDegLng > 0 ? dEast / metersPerDegLng : 0),
    pose.center[1] + dNorth / METERS_PER_DEGREE_LAT,
  ];
};

test("the camera clears a peak end to end for every mode when a sampler is wired", () => {
  // A full preset flight over a 600 m hill (base 1000 m, summit 1600 m). For every
  // mode the resolved track must keep the eye above the terrain beneath it by a
  // healthy fraction of the mode-scaled margin on every frame: the camera flies over
  // the hill, never through it. The end-to-end track is dilated and Gaussian-smoothed,
  // so the exact per-frame margin erodes slightly at the smoothing shoulders; the
  // assertion keeps a generous half-margin buffer that still proves clearance. The
  // central sightline to the look-at must also clear the terrain.
  const lengthM = 6_000;
  const baseM = 1_000;
  const peakM = 1_600;
  const itinerary = peakRoute(lengthM, baseM, peakM);
  const sampler = peakSampler(itinerary, lengthM, baseM, peakM);
  const generators: Record<
    string,
    (itinerary: RouteGeometry, params: { targetDurationMs: number }) => CameraPlan
  > = {
    chase: generateChasePlan,
    cinematic: generateCinematicPlan,
    drone: generateDronePlan,
    helicopter: generateHelicopterPlan,
    overview: generateOverviewPlan,
    smart: generateSmartPlan,
  };

  for (const mode of PEAK_MODES) {
    const plan =
      mode === "director"
        ? directorPlan(
            [
              shot({ at: 0, id: "a", zoom: 13 }),
              shot({ at: 0.5, id: "b", zoom: 13 }),
              shot({ at: 1, id: "c", zoom: 13 }),
            ],
            20_000,
          )
        : atDuration(
            (generators[mode] ?? generateSmartPlan)(itinerary, { targetDurationMs: 20_000 }),
            20_000,
          );
    const track = resolveCameraTrack(plan, itinerary, sampler);
    const margin = EYE_CLEARANCE_MARGIN * (modeEyeClearanceScale[mode] ?? 1);
    // The eye-floor buffer each mode must keep above the terrain beneath it. The
    // roomy modes hold half their scaled margin comfortably (measured minima run
    // 178 m cinematic → 1.8 km helicopter on this hill). Chase is the deliberate
    // exception: at its 77° travelling pitch almost all of the camera altitude
    // projects horizontally (cos 77° ≈ 0.22), so the release-shoulder smoothing of
    // the pitch and zoom envelopes erodes the reconstructed eye floor far more than
    // for any other mode. Its measured minimum is ~25 m, a low, daring but
    // clearing pass. The sightline assertion below stays at full margin strength
    // for every mode, so nothing ever punches into the frame.
    const eyeFloor = mode === "chase" ? 20 : margin * 0.5;

    for (let i = 0; i < track.length; i += 1) {
      const pose = track[i];
      if (!pose) {
        continue;
      }

      const eyeAsl = reconstructEyeAsl(pose, sampler);
      const eyeGround = sampler(reconstructEyeLngLat(pose)) ?? 0;
      expect(eyeAsl, `${mode} eye frame ${i}`).toBeGreaterThanOrEqual(eyeGround + eyeFloor);

      // The central eye→target sightline clears the terrain it crosses: sample a few
      // interior points and assert none pokes above the straight ray by more than the
      // ray clearance margin it was solved against. The anticipation dilation and
      // Gaussian smoothing erode the exact margin by a meter or two at the summit
      // shoulder, so the bound is the margin rather than a hairline, which still proves
      // the sightline is not punching into the mountain.
      const eyeLngLat = reconstructEyeLngLat(pose);
      const centerGround = sampler(pose.center) ?? 0;
      for (let step = 1; step <= 6; step += 1) {
        const s = step / 7;
        const point: [number, number] = [
          eyeLngLat[0] + (pose.center[0] - eyeLngLat[0]) * s,
          eyeLngLat[1] + (pose.center[1] - eyeLngLat[1]) * s,
        ];
        const ground = sampler(point) ?? 0;
        const rayHeight = eyeAsl + (centerGround - eyeAsl) * s;
        expect(ground, `${mode} sightline s=${s.toFixed(2)} frame ${i}`).toBeLessThanOrEqual(
          rayHeight + RAY_CLEARANCE_MARGIN,
        );
      }
    }
  }
});

test("a tall peak widens the smart flight but the eye still clears it end to end", () => {
  // A steep summit (base 1000 m, peak 3500 m) forces the clearance to widen and tilt
  // hard. The eye must still clear the terrain beneath it on every frame, and the
  // resolved zoom must have dropped somewhere (the widen engaged) relative to the
  // sampler-free track: the camera reframed for the mountain.
  const lengthM = 5_000;
  const baseM = 1_000;
  const peakM = 3_500;
  const itinerary = peakRoute(lengthM, baseM, peakM);
  const sampler = peakSampler(itinerary, lengthM, baseM, peakM);
  const plan = atDuration(generateSmartPlan(itinerary, { targetDurationMs: 20_000 }), 20_000);

  const cleared = resolveCameraTrack(plan, itinerary, sampler);
  const uncleared = resolveCameraTrack(plan, itinerary);

  let widenedSomewhere = false;
  for (let i = 0; i < cleared.length; i += 1) {
    const pose = cleared[i];
    if (!pose) {
      continue;
    }

    const eyeAsl = reconstructEyeAsl(pose, sampler);
    const eyeGround = sampler(reconstructEyeLngLat(pose)) ?? 0;
    expect(eyeAsl, `eye frame ${i}`).toBeGreaterThanOrEqual(eyeGround);
    if ((pose.zoom ?? 0) < (uncleared[i]?.zoom ?? 0) - 1e-6) {
      widenedSomewhere = true;
    }
  }

  expect(widenedSomewhere).toBe(true);
});

test("the camera track is deterministic with a sampler wired", () => {
  const lengthM = 6_000;
  const itinerary = peakRoute(lengthM, 1_000, 1_600);
  const sampler = peakSampler(itinerary, lengthM, 1_000, 1_600);
  const plan = atDuration(generateSmartPlan(itinerary, { targetDurationMs: 20_000 }), 20_000);

  expect(resolveCameraTrack(plan, itinerary, sampler)).toEqual(
    resolveCameraTrack(plan, itinerary, sampler),
  );
});

test("a flat itinerary with a sampler equals the flat itinerary without one", () => {
  // Over flat terrain the clearance pass fires no constraint, so wiring a (flat)
  // sampler must produce exactly the same track as resolving with no sampler at all:
  // the clearance no-op on an itinerary the camera never has to clear, bit-identical.
  const itinerary = straightFlatRoute(5_000, 1_000);
  const flatSampler: TerrainSampler = () => 1_000;
  const plan = atDuration(generateSmartPlan(itinerary, { targetDurationMs: 20_000 }), 20_000);

  expect(resolveCameraTrack(plan, itinerary, flatSampler)).toEqual(
    resolveCameraTrack(plan, itinerary),
  );
});
