import { expect, test } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { bandValueAt, haversineKm, type InfoBand } from "../../profile/rules/routeProfile.js";
import type { CameraPlan, RouteGeometry } from "./plan.js";
import { createCameraPlan, defaultCameraOutput, defaultCameraShot } from "./plan.js";
import { type ProfileSource, resolveProfileSamples } from "./profileSamples.js";
import { routeGroundMeters, routeLengthMeters } from "./route.js";
import { resolveCameraTrack, resolveRouteMarkers } from "./track.js";

const itinerary: RouteGeometry = {
  line: [
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 0],
  ],
};

const routeKm = routeLengthMeters(itinerary.line) / 1_000;

const plan = (): CameraPlan =>
  createCameraPlan({
    mode: "cinematic",
    output: {
      ...defaultCameraOutput,
      aspect: "16:9",
      format: "mp4",
      fps: 30,
      resolution: "1080p",
    },
    shots: [
      { ...defaultCameraShot, at: 0, id: "a", pitchDeg: 60, zoom: 14 },
      { ...defaultCameraShot, at: 1, id: "b", pitchDeg: 60, zoom: 14 },
    ],
    targetDurationMs: 20_000,
  });

/**
 * source builds a ProfileSource spanning the whole itinerary: two elevation samples
 * (start + end), one surface band over the first half and another over the second,
 * a single way-type band and slope band across the whole itinerary, and two segment
 * spans (so the per-segment speed + name resolve and a segment boundary exists).
 */
const source = (): ProfileSource => {
  const mid = routeKm / 2;

  return {
    elevationPoints: [
      { distanceKm: 0, elevation: 1_000, lat: 0, lng: 0, segmentId: "seg-1" },
      { distanceKm: routeKm, elevation: 1_600, lat: 0, lng: 3, segmentId: "seg-2" },
    ],
    segmentSpans: [
      { endKm: mid, name: "Day 1", speed: 1.5, startKm: 0 },
      { endKm: routeKm, name: "Day 2", speed: null, startKm: mid },
    ],
    slopeBands: [{ endKm: routeKm, startKm: 0, value: 7.5 }],
    surfaceBands: [
      { endKm: mid, startKm: 0, value: "asphalt" },
      { endKm: routeKm, startKm: mid, value: "gravel" },
    ],
    waytypeBands: [{ endKm: routeKm, startKm: 0, value: "track" }],
  };
};

test("bandValueAt returns the value of the band containing the distance", () => {
  const bands: InfoBand<string>[] = [
    { endKm: 1, startKm: 0, value: "asphalt" },
    { endKm: 2, startKm: 1, value: "gravel" },
  ];
  expect(bandValueAt(bands, 0)).toBe("asphalt");
  expect(bandValueAt(bands, 0.5)).toBe("asphalt");
  // The end is exclusive, so the shared boundary hands off to the next band.
  expect(bandValueAt(bands, 1)).toBe("gravel");
  expect(bandValueAt(bands, 1.5)).toBe("gravel");
  // The final band claims its own end so the very last sample still resolves.
  expect(bandValueAt(bands, 2)).toBe("gravel");
});

test("bandValueAt returns null when no band covers the distance", () => {
  const bands: InfoBand<number>[] = [
    { endKm: 1, startKm: 0, value: 5 },
    { endKm: 3, startKm: 2, value: 9 },
  ];
  // Before the first band, inside the gap between bands, and past the last band.
  expect(bandValueAt(bands, -0.5)).toBeNull();
  expect(bandValueAt(bands, 1.5)).toBeNull();
  expect(bandValueAt(bands, 4)).toBeNull();
  expect(bandValueAt([], 0)).toBeNull();
});

test("bandValueAt reads a distance a rounding past the last band's end as that end", () => {
  const endKm = 9.765301220608855;
  const bands: InfoBand<string>[] = [
    { endKm: 1, startKm: 0, value: "asphalt" },
    { endKm, startKm: 1, value: "gravel" },
  ];

  // The next number a sum can land on.
  expect(bandValueAt(bands, 9.765301220608857)).toBe("gravel");
  // A millimeter past the end is past the route.
  expect(bandValueAt(bands, endKm + 1e-6)).toBeNull();
  // The slack is the last band's alone: a gap between two bands stays a gap.
  expect(
    bandValueAt(
      [
        { endKm: 1, startKm: 0, value: "asphalt" },
        { endKm: 3, startKm: 2, value: "gravel" },
      ],
      1 + 1e-9,
    ),
  ).toBeNull();
});

test("the last frame reads the last band and the last span, where the flight's length stands a rounding past their end", () => {
  // A flight's length is summed in meters and converted once. A band's end is summed a leg at a
  // time in kilometers, so the two ends of one route can differ in their last digit.
  const rounded: RouteGeometry = {
    line: [
      [6.8, 45.9],
      [6.82, 45.9],
      [6.82, 45.96],
      [6.84, 45.96],
    ],
  };
  const flightKm = routeLengthMeters(rounded.line) / 1_000;
  const axisKm = rounded.line
    .slice(1)
    .reduce((km, vertex, index) => km + haversineKm(rounded.line[index] ?? vertex, vertex), 0);
  // The premise of the case: the flight ends past the axis its bands are laid on, by a rounding.
  expect(flightKm).toBeGreaterThan(axisKm);
  expect(flightKm - axisKm).toBeLessThan(1e-12);

  const last = resolveProfileSamples(plan(), rounded, {
    elevationPoints: [],
    segmentSpans: [{ endKm: axisKm, name: "Day 1", speed: 1.5, startKm: 0 }],
    slopeBands: [{ endKm: axisKm, startKm: 0, value: 7.5 }],
    surfaceBands: [{ endKm: axisKm, startKm: 0, value: "gravel" }],
    waytypeBands: [{ endKm: axisKm, startKm: 0, value: "track" }],
  }).at(-1);

  expect(last?.distanceKm).toBe(flightKm);
  expect(last).toMatchObject({
    segmentName: "Day 1",
    slopeDeg: 7.5,
    speed: 1.5,
    surface: "gravel",
    waytype: "track",
  });
});

test("resolveProfileSamples yields one sample per frame, aligned with the itinerary markers", () => {
  const flightPlan = plan();
  const samples = resolveProfileSamples(flightPlan, itinerary, source());
  const markers = resolveRouteMarkers(flightPlan, itinerary);

  // The samples share the per-frame fraction sequence the markers + poses use, so
  // samples[i] is the overlay readout for marker[i] and pose[i].
  expect(samples).toHaveLength(markers.length);
  expect(samples.length).toBeGreaterThan(0);
});

test("the first sample sits at the itinerary start and the last at the itinerary end", () => {
  const samples = resolveProfileSamples(plan(), itinerary, source());
  const first = samples[0];
  const last = samples[samples.length - 1];

  expect(first?.distanceKm).toBeCloseTo(0, 6);
  expect(first?.progress).toBeCloseTo(0, 6);
  expect(last?.distanceKm).toBeCloseTo(routeKm, 4);
  expect(last?.progress).toBeCloseTo(1, 6);
});

test("the categorical channels resolve from the bands and spans at each frame", () => {
  const samples = resolveProfileSamples(plan(), itinerary, source());
  const first = samples[0];
  const last = samples[samples.length - 1];

  // The first frame is on the asphalt half / segment Day 1; the last is on the
  // gravel half / segment Day 2 (whose speed is null).
  expect(first?.surface).toBe("asphalt");
  expect(first?.segmentName).toBe("Day 1");
  expect(first?.speed).toBe(1.5);
  expect(first?.waytype).toBe("track");
  expect(first?.slopeDeg).toBe(7.5);
  expect(first?.elevation).toBe(1_000);

  expect(last?.surface).toBe("gravel");
  expect(last?.segmentName).toBe("Day 2");
  expect(last?.speed).toBeNull();
  expect(last?.elevation).toBe(1_600);
});

test("resolveProfileSamples leaves categorical channels null when the source carries no bands", () => {
  const empty: ProfileSource = {
    elevationPoints: [],
    segmentSpans: [],
    slopeBands: [],
    surfaceBands: [],
    waytypeBands: [],
  };
  const samples = resolveProfileSamples(plan(), itinerary, empty);
  const first = samples[0];

  expect(first?.elevation).toBeNull();
  expect(first?.slopeDeg).toBeNull();
  expect(first?.surface).toBeNull();
  expect(first?.waytype).toBeNull();
  expect(first?.speed).toBeNull();
  expect(first?.segmentName).toBeNull();
  expect(first?.ascentM).toBeNull();
  // Distance + progress are always present even with no analysis.
  expect(first?.distanceKm).toBeCloseTo(0, 6);
});

/**
 * ascentSource builds a ProfileSource whose elevation profile is supplied directly, so
 * the ascent-accumulation tests can shape the climb pattern (rising-only, rolling,
 * descending) independent of the itinerary geometry. The points span the itinerary's full
 * distance, evenly spaced, and carry no bands (ascent is read from the elevation
 * series, not the bands).
 */
const ascentSource = (elevations: number[]): ProfileSource => ({
  elevationPoints: elevations.map((elevation, index) => ({
    distanceKm: (routeKm * index) / (elevations.length - 1),
    elevation,
    lat: 0,
    lng: (3 * index) / (elevations.length - 1),
    segmentId: "seg",
  })),
  segmentSpans: [],
  slopeBands: [],
  surfaceBands: [],
  waytypeBands: [],
});

test("ascentM sums every positive elevation delta on a monotonically rising profile", () => {
  // A pure climb 1000 → 1400: the final ascent equals the full gain (400 m), and the
  // very first sample (at the start point) has accumulated nothing yet.
  const samples = resolveProfileSamples(
    plan(),
    itinerary,
    ascentSource([1_000, 1_100, 1_250, 1_400]),
  );
  const first = samples[0];
  const last = samples[samples.length - 1];

  expect(first?.ascentM).toBeCloseTo(0, 6);
  expect(last?.ascentM).toBeCloseTo(400, 6);
});

test("ascentM ignores descents: a pure downhill profile accumulates no ascent", () => {
  // A pure descent 1400 → 1000 contributes only negative deltas, so D+ stays 0 at the
  // end (a descent is not climbing).
  const samples = resolveProfileSamples(
    plan(),
    itinerary,
    ascentSource([1_400, 1_250, 1_100, 1_000]),
  );
  const last = samples[samples.length - 1];

  expect(last?.ascentM).toBeCloseTo(0, 6);
});

test("ascentM sums only the positive deltas on a rolling profile", () => {
  // Up 200, down 150, up 100, down 50: D+ counts the two climbs (200 + 100 = 300) and
  // ignores both descents.
  const samples = resolveProfileSamples(
    plan(),
    itinerary,
    ascentSource([1_000, 1_200, 1_050, 1_150, 1_100]),
  );
  const last = samples[samples.length - 1];

  expect(last?.ascentM).toBeCloseTo(300, 6);
});

test("ascentM is monotonically non-decreasing across the flight", () => {
  // The running ascent only ever grows or holds, frame to frame, because it is a
  // prefix sum of clamped-positive deltas read at a non-decreasing distance.
  const samples = resolveProfileSamples(
    plan(),
    itinerary,
    ascentSource([1_000, 1_200, 1_050, 1_150, 1_100, 1_300]),
  );

  for (let index = 1; index < samples.length; index += 1) {
    expect(samples[index]?.ascentM ?? 0).toBeGreaterThanOrEqual(samples[index - 1]?.ascentM ?? 0);
  }
});

test("ascentM is null when the source carries no elevation points", () => {
  const empty: ProfileSource = {
    elevationPoints: [],
    segmentSpans: [],
    slopeBands: [],
    surfaceBands: [],
    waytypeBands: [],
  };
  const samples = resolveProfileSamples(plan(), itinerary, empty);

  expect(samples.length).toBeGreaterThan(0);
  // Every frame's ascent is null when there is no elevation series to accumulate.
  for (const sample of samples) {
    expect(sample.ascentM).toBeNull();
  }
});

test("the frame before the first elevation point reports zero ascent", () => {
  // A profile whose first elevation point sits past the itinerary start: the earliest
  // frames resolve to that first point (the nearest), whose prefix ascent is 0, never
  // a negative or a leaked later value.
  const source: ProfileSource = {
    elevationPoints: [
      { distanceKm: routeKm * 0.5, elevation: 1_000, lat: 0, lng: 1.5, segmentId: "seg" },
      { distanceKm: routeKm, elevation: 1_300, lat: 0, lng: 3, segmentId: "seg" },
    ],
    segmentSpans: [],
    slopeBands: [],
    surfaceBands: [],
    waytypeBands: [],
  };
  const samples = resolveProfileSamples(plan(), itinerary, source);

  expect(samples[0]?.ascentM).toBeCloseTo(0, 6);
});

test("ascentM and elevation are read from the same nearest index", () => {
  // The elevation and the running ascent must come from the same resolved point, so
  // they never disagree: at every frame the elevation matches a point whose prefix
  // ascent is the reported ascentM. Build a strictly rising profile so each point's
  // elevation is unique and the pairing is unambiguous.
  const elevations = [1_000, 1_100, 1_250, 1_400, 1_600];
  const source = ascentSource(elevations);
  const samples = resolveProfileSamples(plan(), itinerary, source);

  // Reconstruct the prefix-ascent for each elevation point, then assert every sample's
  // (elevation, ascentM) pair appears together in the source: the two share an index.
  const prefix: number[] = [];
  let total = 0;
  for (let index = 0; index < elevations.length; index += 1) {
    if (index > 0) {
      total += Math.max(0, (elevations[index] ?? 0) - (elevations[index - 1] ?? 0));
    }

    prefix[index] = total;
  }

  for (const sample of samples) {
    const pointIndex = elevations.indexOf(sample.elevation ?? Number.NaN);
    expect(pointIndex).toBeGreaterThanOrEqual(0);
    expect(sample.ascentM).toBeCloseTo(prefix[pointIndex] ?? 0, 6);
  }
});

/**
 * climbSource lays a categorized climb in the middle of the itinerary: flat at
 * 1000 m to km 100, an 8 % ramp rising 400 m from km 100 to km 105 (score
 * 40 000 → Cat 2), then flat to the itinerary end. The ramp region is sampled every
 * 100 m so the detector's rolling windows read real grades.
 */
const climbSource = (): ProfileSource => {
  const elevationPoints = [{ distanceKm: 0, elevation: 1_000, lat: 0, lng: 0, segmentId: "seg-1" }];
  for (let km = 98; km <= 108 + 1e-9; km += 0.1) {
    const onRamp = km > 100 && km <= 105;
    const elevation = km <= 100 ? 1_000 : onRamp ? 1_000 + (km - 100) * 80 : 1_400;
    elevationPoints.push({ distanceKm: km, elevation, lat: 0, lng: 1, segmentId: "seg-1" });
  }

  elevationPoints.push({
    distanceKm: routeKm,
    elevation: 1_400,
    lat: 0,
    lng: 3,
    segmentId: "seg-1",
  });

  return {
    elevationPoints,
    segmentSpans: [],
    slopeBands: [],
    surfaceBands: [],
    waytypeBands: [],
  };
};

test("a frame on a categorized climb carries its badge, grade, and summit distance", () => {
  const samples = resolveProfileSamples(plan(), itinerary, climbSource());

  // A frame midway up the ramp badges the Cat 2 climb, reads its ~8 % average
  // grade, and points at the summit near km 105 so "to summit" resolves.
  const onClimb = samples.find(
    (sample) => sample.distanceKm > 102 && sample.distanceKm < 104 && sample.climbCategory !== null,
  );
  expect(onClimb).toBeDefined();
  expect(onClimb?.climbCategory).toBe("2");
  expect(onClimb?.climbAvgGradePercent ?? 0).toBeGreaterThan(6.5);
  expect(onClimb?.climbAvgGradePercent ?? 0).toBeLessThan(9.5);
  expect(onClimb?.climbEndKm ?? 0).toBeCloseTo(105, 0);
});

test("the climb fields stay constant across every frame on the same climb", () => {
  const samples = resolveProfileSamples(plan(), itinerary, climbSource());

  const climbFrames = samples.filter((sample) => sample.climbCategory !== null);
  expect(climbFrames.length).toBeGreaterThan(1);
  const first = climbFrames[0];
  for (const sample of climbFrames) {
    expect(sample.climbCategory).toBe(first?.climbCategory ?? null);
    expect(sample.climbEndKm).toBe(first?.climbEndKm ?? null);
    expect(sample.climbAvgGradePercent).toBe(first?.climbAvgGradePercent ?? null);
  }
});

test("a frame off any climb carries null climb fields", () => {
  const samples = resolveProfileSamples(plan(), itinerary, climbSource());

  // The itinerary start is flat, far from the ramp, so the climb channels are null.
  const offClimb = samples[0];
  expect(offClimb?.climbCategory).toBeNull();
  expect(offClimb?.climbEndKm).toBeNull();
  expect(offClimb?.climbAvgGradePercent).toBeNull();
});

test("an itinerary with no elevation points carries null climb fields on every frame", () => {
  const empty: ProfileSource = {
    elevationPoints: [],
    segmentSpans: [],
    slopeBands: [],
    surfaceBands: [],
    waytypeBands: [],
  };
  const samples = resolveProfileSamples(plan(), itinerary, empty);

  for (const sample of samples) {
    expect(sample.climbCategory).toBeNull();
    expect(sample.climbEndKm).toBeNull();
    expect(sample.climbAvgGradePercent).toBeNull();
  }
});

test("resolves one sample set per (plan, itinerary, source) and hands it back", () => {
  // The preview resolves the samples to draw the overlay and the recorder resolves them again
  // to composite the same overlay into the file. This is what makes "identical samples" in the
  // docblock literal rather than a claim about two walks agreeing, and each walk is a frame
  // per sample, thousands for a minute at 60 fps, over a climb detection built per call.
  const flightPlan = plan();
  const profileSource = source();

  expect(resolveProfileSamples(flightPlan, itinerary, profileSource)).toBe(
    resolveProfileSamples(flightPlan, itinerary, profileSource),
  );
});

test("keeps two sources apart for one plan and itinerary", () => {
  // The source carries the elevation points and the bands every frame reads, so two of them
  // are two different readouts of the same flight. A memo that could not tell them apart would
  // composite one itinerary's surface and slope onto another's.
  const flightPlan = plan();

  expect(resolveProfileSamples(flightPlan, itinerary, source())).not.toBe(
    resolveProfileSamples(flightPlan, itinerary, source()),
  );
});

test("a route holding a vertex that names no place is refused by name, never read as NaN", () => {
  // The poses and the markers of the same flight are refused over such a route, and a readout
  // resolved for it would state a distance of NaN on every frame.
  const unplaced: RouteGeometry = {
    line: [
      [6, 45],
      [6.1, Number.NaN],
      [6.2, 45.2],
    ],
  };

  expect(() => resolveProfileSamples(plan(), unplaced, source())).toThrow(MountayaElementsError);
  expect(() => resolveProfileSamples(plan(), unplaced, source())).toThrow(
    "resolveProfileSamples: itinerary.line[1] is [6.1, NaN]; pass a finite longitude and latitude for every vertex, or build the route with itineraryToRouteGeometry, which leaves out a vertex that names no place.",
  );
});

/**
 * Two lines a degree apart on the equator, flown end to end: the flight crosses three degrees
 * and the itinerary covers two.
 */
const apart: RouteGeometry = {
  jumps: [2],
  line: [
    [0, 0],
    [1, 0],
    [2, 0],
    [3, 0],
  ],
};

/** Where each line of {@link apart} ends on the itinerary's axis, in kilometers. */
const [, DEGREE_KM = 0, , APART_KM = 0] = routeGroundMeters(apart).map((meters) => meters / 1_000);

/** The profile of {@link apart} on the itinerary's axis, which charges nothing for the jump. */
const apartSource = (): ProfileSource => ({
  elevationPoints: [
    { distanceKm: 0, elevation: 1_000, lat: 0, lng: 0, segmentId: "a" },
    { distanceKm: DEGREE_KM, elevation: 1_100, lat: 0, lng: 1, segmentId: "a" },
    { distanceKm: DEGREE_KM, elevation: 2_000, lat: 0, lng: 2, segmentId: "b" },
    { distanceKm: APART_KM, elevation: 2_100, lat: 0, lng: 3, segmentId: "b" },
  ],
  segmentSpans: [
    { endKm: DEGREE_KM, name: "Day 1", speed: 1, startKm: 0 },
    { endKm: APART_KM, name: "Day 2", speed: 2, startKm: DEGREE_KM },
  ],
  slopeBands: [],
  surfaceBands: [
    { endKm: DEGREE_KM, startKm: 0, value: "asphalt" },
    { endKm: APART_KM, startKm: DEGREE_KM, value: "gravel" },
  ],
  waytypeBands: [],
});

test("a frame's distance is the itinerary's, with the jumps the flight crossed left out", () => {
  const samples = resolveProfileSamples(plan(), apart, apartSource());
  const last = samples.at(-1);

  // Read as a fraction of the flight line, the last frame stands a degree past the end of the
  // curve, and the cursor leaves it two thirds of the way through.
  expect(APART_KM).toBeCloseTo((2 * routeKm) / 3, 6);
  expect(last?.distanceKm).toBeCloseTo(APART_KM, 6);
  expect(last?.elevation).toBe(2_100);
  expect(last?.segmentName).toBe("Day 2");
  expect(Math.max(...samples.map((sample) => sample.distanceKm))).toBeCloseTo(APART_KM, 6);
});

test("a frame over a jump holds the distance the line before it ended on", () => {
  const samples = resolveProfileSamples(plan(), apart, apartSource());
  const crossing = samples.filter(
    (sample) => sample.progress > 1 / 3 + 0.01 && sample.progress < 2 / 3 - 0.01,
  );

  expect(crossing.length).toBeGreaterThan(0);
  for (const sample of crossing) {
    expect(sample.distanceKm).toBeCloseTo(DEGREE_KM, 6);
  }
});

test("a frame over the line after a jump reads that line's stretch of the profile", () => {
  const samples = resolveProfileSamples(plan(), apart, apartSource());
  const over = samples.filter((sample) => sample.progress > 2 / 3 + 0.05);

  expect(over.length).toBeGreaterThan(0);
  for (const sample of over) {
    expect(sample.surface).toBe("gravel");
    expect(sample.segmentName).toBe("Day 2");
    expect(sample.elevation).toBeGreaterThanOrEqual(2_000);
  }
});

test("a plan edited in place answers the samples of the plan as it stands, as its poses do", () => {
  // The poses are memoized on what the plan holds, so an edit in place resolves a fresh track.
  // Samples memoized on the plan object would answer the first resolve beside it, and
  // samples[i] would describe another frame than pose[i].
  const flightPlan = plan();
  const profileSource = source();
  const first = resolveProfileSamples(flightPlan, itinerary, profileSource);

  flightPlan.targetDurationMs = 40_000;
  const second = resolveProfileSamples(flightPlan, itinerary, profileSource);

  expect(second).not.toBe(first);
  expect(second).toHaveLength(resolveCameraTrack(flightPlan, itinerary).length);
  expect(second.length).toBeGreaterThan(first.length);
  expect(resolveProfileSamples(flightPlan, itinerary, profileSource)).toBe(second);
});

test("two plans that fly one flight share its samples, whatever each encodes to", () => {
  // The samples follow the frame grid and nothing an encoder reads, so a format edit, which
  // builds a new plan object, resolves no second set.
  const flightPlan = plan();
  const reformatted: CameraPlan = {
    ...flightPlan,
    output: { ...flightPlan.output, bitrateMbps: 20, resolution: "2160p" },
  };
  const profileSource = source();

  expect(resolveProfileSamples(reformatted, itinerary, profileSource)).toBe(
    resolveProfileSamples(flightPlan, itinerary, profileSource),
  );
});
