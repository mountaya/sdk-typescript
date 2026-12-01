import { expect, test } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { groundMetersPerPixel } from "../../geo/rules/webMercator.js";
import {
  cameraPlanGenerators,
  generateChasePlan,
  generateCinematicPlan,
  generateDronePlan,
  generateHelicopterPlan,
  generateOverviewPlan,
  generateSmartPlan,
} from "./modes.js";
import type { CameraPlan, RouteGeometry } from "./plan.js";
import { bearingDegBetween, cumulativeMeters, cursorAtFraction, type LngLat } from "./route.js";
import { resolveCameraTrack } from "./track.js";

const params = { targetDurationMs: 20_000 };

// An equator-aligned itinerary: every point on it has latitude 0, so "lies on the
// itinerary" reduces to checking the resolved centre's latitude is ~0 and its
// longitude is inside the itinerary's span.
const equatorRoute: RouteGeometry = {
  line: [
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 0],
    [4, 0],
  ],
};

const climbingRoute: RouteGeometry = {
  elevations: [1_000, 1_200, 1_500, 1_900, 2_400],
  line: [
    [6, 45],
    [6.05, 45.02],
    [6.1, 45.05],
    [6.15, 45.09],
    [6.2, 45.14],
  ],
};

// The climb run in reverse: the same line descending the whole way, so the chase
// mode's descent acceleration has an itinerary to fire on while the climb has none.
const descendingRoute: RouteGeometry = {
  elevations: [2_400, 1_900, 1_500, 1_200, 1_000],
  line: climbingRoute.line,
};

// An itinerary flat at both ends with one abrupt 600 m rise between the 4th and 5th
// vertex (~785 m apart at lat 45, a ~37° wall). Exactly one deep-interior keyframe
// (index 3, at the wall's foot) reads a slope past the cinematic highlight
// threshold, so the directed beat lands there deterministically.
const steepMidRoute: RouteGeometry = {
  elevations: [1_000, 1_000, 1_000, 1_000, 1_600, 1_600, 1_600, 1_600, 1_600],
  line: [
    [6, 45],
    [6.01, 45],
    [6.02, 45],
    [6.03, 45],
    [6.04, 45],
    [6.05, 45],
    [6.06, 45],
    [6.07, 45],
    [6.08, 45],
  ],
};

/** introShot is a plan's first keyframe: its intro establishing beat. */
const introShot = (plan: CameraPlan) => plan.shots[0];

/** outroShot is a plan's last keyframe: its outro establishing beat. */
const outroShot = (plan: CameraPlan) => plan.shots[plan.shots.length - 1];

/** interiorShot is a plan's middle travelling keyframe (not an endpoint beat). */
const interiorShot = (plan: CameraPlan) => plan.shots[Math.floor(plan.shots.length / 2)];

const mean = (values: number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

test("generateSmartPlan derives a finite, in-range pitch from the slope", () => {
  const plan = generateSmartPlan(climbingRoute, params);

  for (const shot of plan.shots) {
    expect(Number.isFinite(shot.pitchDeg)).toBe(true);
    expect(shot.pitchDeg).toBeGreaterThanOrEqual(0);
    expect(shot.pitchDeg).toBeLessThanOrEqual(85);
  }
});

test("generateCinematicPlan frames its interior travel at the cinematic baseline pitch", () => {
  const plan = generateCinematicPlan(climbingRoute, params);

  expect(plan.mode).toBe("cinematic");
  // The interior travelling keyframes hold the fixed cinematic baseline; the
  // intro/outro endpoints take the establishing beat's distinct pitch instead.
  for (const shot of plan.shots.slice(1, -1)) {
    expect(shot.pitchDeg).toBe(68);
  }
});

test("generateDronePlan frames its interior travel higher and wider than cinematic", () => {
  const drone = generateDronePlan(climbingRoute, params);
  const cinematic = generateCinematicPlan(climbingRoute, params);

  expect(drone.mode).toBe("drone");
  // The drone's interior travel holds the fixed top-down baseline; the endpoints
  // are the establishing beats, lifted further toward the tilt ceiling.
  for (const shot of drone.shots.slice(1, -1)) {
    expect(shot.pitchDeg).toBe(75);
  }

  // The drone's negative zoom bias pulls every keyframe wider (lower zoom) than
  // the cinematic preset over the same itinerary.
  const droneMaxZoom = Math.max(...drone.shots.map((shot) => shot.zoom));
  const cinematicMaxZoom = Math.max(...cinematic.shots.map((shot) => shot.zoom));
  expect(droneMaxZoom).toBeLessThan(cinematicMaxZoom);
});

test("every preset opens and closes on a held establishing beat", () => {
  for (const generate of Object.values(cameraPlanGenerators)) {
    const plan = generate(climbingRoute, params);
    const intro = introShot(plan);
    const outro = outroShot(plan);

    // The endpoints dwell (a held opening/closing beat) while the interior travel
    // never holds, so the flight settles in and out rather than cutting abruptly.
    expect(intro?.holdMs ?? 0).toBeGreaterThan(0);
    expect(outro?.holdMs ?? 0).toBeGreaterThan(0);
    for (const shot of plan.shots.slice(1, -1)) {
      expect(shot.holdMs).toBe(0);
    }
  }
});

test("every preset's intro establishing beat frames wider than its interior travel", () => {
  for (const generate of Object.values(cameraPlanGenerators)) {
    const plan = generate(climbingRoute, params);
    const intro = introShot(plan);
    const interior = interiorShot(plan);

    // A lower zoom is a wider view: the intro pulls out to an establishing shot
    // before the travel pulls in, so the opening reads as a deliberate reveal.
    expect(intro?.zoom ?? 0).toBeLessThan(interior?.zoom ?? 0);
  }
});

test("the three presets open on measurably distinct establishing-beat pitches", () => {
  const smart = introShot(generateSmartPlan(climbingRoute, params))?.pitchDeg ?? 0;
  const cinematic = introShot(generateCinematicPlan(climbingRoute, params))?.pitchDeg ?? 0;
  const drone = introShot(generateDronePlan(climbingRoute, params))?.pitchDeg ?? 0;

  // smart settles in at a balanced tilt, cinematic lifts more level for its
  // reveal, drone opens near the top-down ceiling, each gap wide enough to read.
  expect(cinematic - smart).toBeGreaterThan(3);
  expect(drone - cinematic).toBeGreaterThan(3);
});

test("the three presets resolve to visibly distinct flights", () => {
  const trackFor = (mode: "cinematic" | "drone" | "smart") =>
    resolveCameraTrack(cameraPlanGenerators[mode](climbingRoute, params), climbingRoute);

  const cinematic = trackFor("cinematic");
  const drone = trackFor("drone");
  const smart = trackFor("smart");
  const meanPitch = (track: typeof cinematic): number => mean(track.map((pose) => pose.pitch));

  // Pitch climbs smart < cinematic < drone, each gap wide enough to read on screen,
  // so switching presets visibly re-frames the flight rather than nudging it.
  expect(meanPitch(cinematic) - meanPitch(smart)).toBeGreaterThan(3);
  expect(meanPitch(drone) - meanPitch(cinematic)).toBeGreaterThan(3);
  // Framing scale separates them in the travel: the establishing beats share the
  // itinerary-fit scale BY DESIGN (every preset opens and settles at the frame the
  // wizard map shows), so the scale distinctness is a travel property, measured
  // over the middle of the flight, clear of the endpoint dwells.
  const interiorZoom = (track: typeof cinematic): number => {
    const start = Math.floor(track.length * 0.2);
    const end = Math.ceil(track.length * 0.8);

    return mean(track.slice(start, end).map((pose) => pose.zoom));
  };
  expect(interiorZoom(cinematic) - interiorZoom(drone)).toBeGreaterThan(1.2);
});

test("every follow preset opens and settles at the itinerary's fit framing", () => {
  // The establishing beats share one zoom across modes: the itinerary's fit framing
  // (the scale the wizard map shows when it opens on the itinerary), so pressing play
  // never jumps the scale, whatever preset is selected. Overview is excluded: its
  // endpoints deliberately frame the whole itinerary from the START (a wider,
  // cartographic scale). The shared value itself stays mode-agnostic, so pin the
  // presets against each other rather than against a re-derived constant.
  const intros = (["smart", "cinematic", "drone", "helicopter", "chase"] as const).map((mode) => {
    const plan = cameraPlanGenerators[mode](climbingRoute, params);
    const first = plan.shots[0];
    const last = plan.shots[plan.shots.length - 1];

    // Each preset settles its outro on the same fit framing it opened with.
    expect(last?.zoom).toBeCloseTo(first?.zoom ?? Number.NaN, 9);

    return first?.zoom ?? Number.NaN;
  });

  for (const zoom of intros) {
    expect(zoom).toBeCloseTo(intros[0] ?? Number.NaN, 9);
  }
});

test("every generated plan resolves to centres that lie on the itinerary", () => {
  for (const generate of Object.values(cameraPlanGenerators)) {
    const plan = generate(equatorRoute, params);
    const track = resolveCameraTrack(plan, equatorRoute);

    for (const pose of track) {
      expect(pose.center[1]).toBeCloseTo(0, 6);
      expect(pose.center[0]).toBeGreaterThanOrEqual(0);
      expect(pose.center[0]).toBeLessThanOrEqual(4);
    }
  }
});

test("generateSmartPlan caps the pitch step between adjacent interior keyframes", () => {
  // An itinerary whose grade flips hard leg to leg would, on a raw slope-to-pitch map,
  // pump the per-keyframe pitch up and down. The slope smoothing plus the adjacent
  // step cap hold the interior pitch within SMART_MAX_PITCH_STEP (8°) keyframe to
  // keyframe, so the horizon does not breathe.
  const rollingPitchRoute: RouteGeometry = {
    // Alternating steep climb / steep descent every couple of vertices.
    elevations: [1_000, 1_400, 1_000, 1_400, 1_000, 1_400, 1_000, 1_400, 1_000],
    line: [
      [6, 45],
      [6.02, 45],
      [6.04, 45],
      [6.06, 45],
      [6.08, 45],
      [6.1, 45],
      [6.12, 45],
      [6.14, 45],
      [6.16, 45],
    ],
  };
  const plan = generateSmartPlan(rollingPitchRoute, params);
  const interior = plan.shots.slice(1, -1).map((shot) => shot.pitchDeg);
  for (let index = 1; index < interior.length; index += 1) {
    expect(Math.abs((interior[index] ?? 0) - (interior[index - 1] ?? 0))).toBeLessThanOrEqual(
      8 + 1e-6,
    );
  }
});

test("generateSmartPlan leaves a sustained climb's pitch tilting down without a pump", () => {
  // The slope smoothing and the step cap do not flatten a sustained grade: a
  // steepening climb still tilts the camera progressively down overall (the first
  // interior keyframe sits higher than the last), and every adjacent interior step
  // stays within the cap, so the de-pump adds no oscillation of its own.
  const plan = generateSmartPlan(climbingRoute, params);
  const interior = plan.shots.slice(1, -1).map((shot) => shot.pitchDeg);
  const first = interior[0] ?? 0;
  const last = interior[interior.length - 1] ?? 0;
  // The climb steepens overall, so the pitch trends down from the first interior
  // keyframe to the last.
  expect(last).toBeLessThan(first);
  for (let index = 1; index < interior.length; index += 1) {
    expect(Math.abs((interior[index] ?? 0) - (interior[index - 1] ?? 0))).toBeLessThanOrEqual(
      8 + 1e-6,
    );
  }
});

test("generateSmartPlan paces the steeps: interior legs slow on a climb and hold 1 on the flat", () => {
  const climbing = generateSmartPlan(climbingRoute, params);
  const flat = generateSmartPlan(equatorRoute, params);

  // Every interior approach on the sustained climb runs under 1 (the steeps get
  // more screen time; the timeline re-normalizes so the duration is invariant),
  // bounded by the 0.7 slowdown floor. The endpoints' establishing beats never
  // re-pace, and a flat itinerary paces nothing.
  for (const shot of climbing.shots.slice(1, -1)) {
    expect(shot.speedScale).toBeLessThan(1);
    expect(shot.speedScale).toBeGreaterThanOrEqual(0.7);
  }

  expect(climbing.shots[0]?.speedScale).toBe(1);
  expect(climbing.shots[climbing.shots.length - 1]?.speedScale).toBe(1);
  for (const shot of flat.shots) {
    expect(shot.speedScale).toBe(1);
  }
});

test("generateSmartPlan widens the framing into a steep section", () => {
  // On the wall itinerary the keyframe at the wall's foot (index 3) and a flat-region
  // keyframe (index 1) sit at the SAME surface elevation, so their altitude-derived
  // base zoom is identical: any zoom gap between them is exactly the steep widen.
  // The smoothed slope at the wall's foot is ~0.93 of the full ramp, so the wall
  // keyframe frames roughly half a zoom level wider than the flat one.
  const plan = generateSmartPlan(steepMidRoute, params);
  const flatZoom = plan.shots[1]?.zoom ?? 0;
  const wallZoom = plan.shots[3]?.zoom ?? 0;
  const widen = flatZoom - wallZoom;

  expect(widen).toBeGreaterThan(0.3);
  expect(widen).toBeLessThan(0.7);

  // The same steepness paces the wall approach near the slowdown floor.
  expect(plan.shots[3]?.speedScale ?? 1).toBeLessThan(0.8);
});

test("generateCinematicPlan directs exactly one highlight beat at the steepest interior keyframe", () => {
  const plan = generateCinematicPlan(steepMidRoute, params);

  // The wall between the 4th and 5th vertex is read by exactly one deep-interior
  // keyframe, which becomes the directed beat: an eased approach, a re-framed
  // pitch, and a dwell the mid-hold shaping animates.
  const beats = plan.shots.slice(1, -1).filter((shot) => shot.holdMs > 0);
  expect(beats).toHaveLength(1);
  const beat = beats[0];
  expect(beat?.holdMs).toBe(900);
  expect(beat?.speedScale).toBe(0.85);
  expect(beat?.pitchDeg).toBe(62);

  // Every other interior keyframe keeps the plain travelling framing.
  for (const shot of plan.shots.slice(1, -1)) {
    if (shot.id === beat?.id) {
      continue;
    }

    expect(shot.holdMs).toBe(0);
    expect(shot.speedScale).toBe(1);
    expect(shot.pitchDeg).toBe(68);
  }
});

test("generateCinematicPlan directs no beat on a flat itinerary", () => {
  const plan = generateCinematicPlan(equatorRoute, params);

  // No slope reaches the threshold, so the flight travels straight through: no
  // interior keyframe becomes a beat.
  for (const shot of plan.shots.slice(1, -1)) {
    expect(shot.holdMs).toBe(0);
    expect(shot.speedScale).toBe(1);
    expect(shot.pitchDeg).toBe(68);
  }
});

test("generateHelicopterPlan pins every keyframe's bearing perpendicular to the itinerary tangent", () => {
  const plan = generateHelicopterPlan(climbingRoute, params);
  const line = climbingRoute.line.map((coordinate): LngLat => [coordinate[0], coordinate[1]]);
  const cumulative = cumulativeMeters(line);

  const circularDelta = (a: number, b: number): number => {
    const d = (((a - b) % 360) + 360) % 360;

    return Math.min(d, 360 - d);
  };

  for (const shot of plan.shots) {
    // Every shot is a pinned lateral: bearingMode value, aimed at the tangent
    // (over the mode's long lookahead) offset +90°. The eye hangs off the
    // itinerary's side and the trail crosses the frame, the broadcast grammar.
    expect(shot.bearingMode).toBe("value");
    const tangent = cursorAtFraction(line, shot.at, 500, cumulative).bearingDeg;
    const lateral = (((tangent + 90) % 360) + 360) % 360;
    expect(circularDelta(shot.bearingDeg ?? 0, lateral)).toBeLessThanOrEqual(1e-6);
  }
});

test("generateChasePlan accelerates descents and never a climb", () => {
  const descending = generateChasePlan(descendingRoute, params);
  const climbing = generateChasePlan(climbingRoute, params);

  // Interior approaches on the sustained descent run over 1 (the action-cam drop),
  // bounded by the 1.5 speed-up ceiling; the same line climbed holds exactly 1
  // everywhere, and the endpoints' beats never re-pace.
  for (const shot of descending.shots.slice(1, -1)) {
    expect(shot.speedScale).toBeGreaterThan(1);
    expect(shot.speedScale).toBeLessThanOrEqual(1.5);
  }

  expect(descending.shots[0]?.speedScale).toBe(1);
  expect(descending.shots[descending.shots.length - 1]?.speedScale).toBe(1);
  for (const shot of climbing.shots) {
    expect(shot.speedScale).toBe(1);
  }
});

test("generateChasePlan rides the lowest and tightest of the presets", () => {
  const chase = generateChasePlan(climbingRoute, params);
  const cinematic = generateCinematicPlan(climbingRoute, params);

  // The chase's travelling pitch fills the frame with the horizon beyond even
  // cinematic (its slope trim is gentler than smart's), and its low eye + strong
  // positive bias frame tighter (higher zoom) than every other preset.
  const meanInterior = (plan: CameraPlan, read: (shot: (typeof plan.shots)[number]) => number) =>
    mean(plan.shots.slice(1, -1).map(read));
  expect(meanInterior(chase, (shot) => shot.pitchDeg)).toBeGreaterThan(
    meanInterior(cinematic, (shot) => shot.pitchDeg),
  );
  expect(meanInterior(chase, (shot) => shot.zoom)).toBeGreaterThan(
    meanInterior(cinematic, (shot) => shot.zoom),
  );
});

test("generateOverviewPlan bookends the flight with near-nadir whole-itinerary frames on one heading", () => {
  const plan = generateOverviewPlan(climbingRoute, params);
  const intro = introShot(plan);
  const outro = outroShot(plan);

  // The endpoints are the cartographic map frames: near-nadir, held the longest, and framing
  // the whole itinerary, at least a couple of zoom levels wider than the interior travel so the
  // dive reads.
  for (const endpoint of [intro, outro]) {
    expect(endpoint?.pitchDeg).toBe(12);
    expect(endpoint?.holdMs ?? 0).toBeGreaterThan(0);
  }

  // Both face the itinerary's overall heading. The intro holds it as a locked first shot. The
  // outro states it, because a locked shot there would hold the heading of the travelling shot
  // before it and close on a map turned away from the one the flight opened on.
  const overallHeading = bearingDegBetween([6, 45], [6.2, 45.14]);

  expect(intro?.bearingMode).toBe("locked");
  expect(outro?.bearingMode).toBe("value");
  expect(outro?.bearingDeg).toBeCloseTo(overallHeading, 9);

  // The resolved flight opens and closes within the heading smoothing's reach of it.
  const track = resolveCameraTrack(plan, climbingRoute);

  expect(Math.abs((track[0]?.bearing ?? 0) - overallHeading)).toBeLessThan(5);
  expect(Math.abs((track[track.length - 1]?.bearing ?? 0) - overallHeading)).toBeLessThan(5);

  const interiorZooms = plan.shots.slice(1, -1).map((shot) => shot.zoom);
  const interiorMean = mean(interiorZooms);
  expect(intro?.zoom ?? 0).toBeLessThan(interiorMean - 1.5);
  expect(outro?.zoom ?? 0).toBeLessThan(interiorMean - 1.5);

  // The interior travel is a plain follow at the mode's mid-tilt baseline.
  for (const shot of plan.shots.slice(1, -1)) {
    expect(shot.bearingMode).toBe("follow");
    expect(shot.pitchDeg).toBe(58);
  }
});

test("the aerial presets genuinely fly higher: drone frames wider than smart, chase tighter than both", () => {
  const trackFor = (plan: CameraPlan) => resolveCameraTrack(plan, climbingRoute);
  const meanZoom = (track: ReturnType<typeof trackFor>): number =>
    mean(track.map((pose) => pose.zoom));

  const drone = meanZoom(trackFor(generateDronePlan(climbingRoute, params)));
  const smart = meanZoom(trackFor(generateSmartPlan(climbingRoute, params)));
  const chase = meanZoom(trackFor(generateChasePlan(climbingRoute, params)));

  // Real per-mode eye heights order the framing scale: the 650 m drone flies well
  // wider than the 300 m smart, and the 170 m chase rides tighter than both.
  expect(drone).toBeLessThan(smart - 0.5);
  expect(chase).toBeGreaterThan(smart + 0.5);
});

/**
 * A 60 km route along latitude -16.8 that crosses the antimeridian, by the longitudes its
 * vertices are written with, and the same shape a quarter turn west of it, where no vertex is
 * near the line.
 */
const acrossLongitudes = [179.72, 179.8, 179.9, 179.98, -179.94, -179.86, -179.76, -179.7];
const routeAlong = (longitudes: readonly number[]): RouteGeometry => ({
  line: longitudes.map((lng, index): [number, number] => [lng, -16.8 + index * 0.004]),
});
const acrossRoute = routeAlong(acrossLongitudes);
const shiftedRoute = routeAlong(acrossLongitudes.map((lng) => (lng > 0 ? lng - 90 : lng + 270)));

test.each(["smart", "cinematic", "drone", "helicopter", "chase", "overview"] as const)(
  "the %s preset frames a route across the antimeridian by its real extent",
  (mode) => {
    const across = cameraPlanGenerators[mode](acrossRoute, params);
    const shifted = cameraPlanGenerators[mode](shiftedRoute, params);

    // The same shape a quarter turn away is framed at the same zooms, shot for shot. Read as
    // written, the route's longitudes span 359.7 degrees and its establishing frames show the
    // whole world.
    expect(across.shots.map((shot) => shot.zoom)).toEqual(
      shifted.shots.map((shot) => expect.closeTo(shot.zoom, 6)),
    );
    expect(Math.min(...across.shots.map((shot) => shot.zoom))).toBeGreaterThan(8);
  },
);

test("a route cut in two at the antimeridian is framed as the one route it is", () => {
  // The GeoJSON specification asks for a line across the antimeridian to be cut there, so the
  // meridian is written 180 and then -180.
  const cut = routeAlong([179.72, 179.8, 179.9, 180, -180, -179.86, -179.76, -179.7]);

  for (const mode of ["smart", "overview"] as const) {
    const plan = cameraPlanGenerators[mode](cut, params);

    expect(Math.min(...plan.shots.map((shot) => shot.zoom))).toBeGreaterThan(8);
  }
});

test("generateOverviewPlan frames its closing map from the route's end, where it is centred", () => {
  // From the start 8 km west, back through the start, then 8 km east. The farthest vertex is
  // 8 km from the start and 16 km from the end, and each map frame is centred on the route
  // point at its own progress: the opening one on the start, the closing one on the end.
  const eightKm = 8_000 / 111_319.490_793_273_57;
  const thereAndPast: RouteGeometry = {
    line: [
      [0, 0],
      [-eightKm, 0],
      [0, 0],
      [eightKm, 0],
    ],
  };
  const plan = generateOverviewPlan(thereAndPast, params);
  const intro = introShot(plan);
  const outro = outroShot(plan);
  /** The ground a frame spans across the width its zoom is sized for, in meters. */
  const framedMeters = (zoom: number): number => groundMetersPerPixel(zoom, 0) * 768;

  // Each frame reaches the farthest vertex from its own centre, with the preset's margin.
  expect(framedMeters(intro?.zoom ?? 0)).toBeCloseTo(8_000 * 1.6, 3);
  expect(framedMeters(outro?.zoom ?? 0)).toBeCloseTo(16_000 * 1.6, 3);
});

test.each([
  ["smart", "generateSmartPlan"],
  ["cinematic", "generateCinematicPlan"],
  ["drone", "generateDronePlan"],
  ["helicopter", "generateHelicopterPlan"],
  ["chase", "generateChasePlan"],
  ["overview", "generateOverviewPlan"],
] as const)(
  "the %s preset refuses a route holding a vertex that names no place, by name",
  (mode, operation) => {
    // One such vertex turns the route's length into NaN and every pose with it, so the six
    // presets answer one way: the generator's own name and the vertex as the caller wrote it.
    const noLongitude: RouteGeometry = {
      elevations: [1_000, 1_100, 1_200],
      line: [
        [6, 45],
        [Number.NaN, 45.1],
        [6.2, 45.2],
      ],
    };
    const noLatitude: RouteGeometry = {
      line: [
        [6, 45],
        [6.1, 45.1],
        [6.2, Number.POSITIVE_INFINITY],
      ],
    };

    expect(() => cameraPlanGenerators[mode](noLongitude, params)).toThrow(MountayaElementsError);
    expect(() => cameraPlanGenerators[mode](noLongitude, params)).toThrow(
      `${operation}: itinerary.line[1] is [NaN, 45.1]; pass a finite longitude and latitude for every vertex, or build the route with itineraryToRouteGeometry, which leaves out a vertex that names no place.`,
    );
    expect(() => cameraPlanGenerators[mode](noLatitude, params)).toThrow(
      `${operation}: itinerary.line[2] is [6.2, Infinity]; pass a finite longitude and latitude`,
    );
  },
);

test.each(["smart", "cinematic", "drone", "helicopter", "chase", "overview"] as const)(
  "the %s preset plans a finite flight over a route whose elevations are no numbers",
  (mode) => {
    // An elevation that is no finite number is no usable elevation: the route is framed as a
    // 2D one, and nothing is refused.
    const route: RouteGeometry = {
      elevations: [1_000, Number.NaN, 1_200, Number.POSITIVE_INFINITY, 1_400],
      line: climbingRoute.line,
    };
    const plan = cameraPlanGenerators[mode](route, params);
    const poses = resolveCameraTrack(plan, route);

    expect(poses.length).toBeGreaterThan(0);
    for (const pose of poses) {
      expect(
        [pose.bearing, pose.center[0], pose.center[1], pose.pitch, pose.zoom].every(
          Number.isFinite,
        ),
      ).toBe(true);
    }
  },
);
