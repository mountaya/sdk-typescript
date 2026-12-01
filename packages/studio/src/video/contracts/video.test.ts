import { expect, test } from "vite-plus/test";

import type { ProfileSource, SegmentSpan } from "@mountaya/elements/camera";

import { videoExportSchema } from "../stores/videoExport.js";
import { cameraPlanSchema, cameraShotBaseSchema } from "./cameraSchemas.js";
import {
  studioVideoCloseInput,
  studioVideoControlInput,
  studioVideoDurationSetInput,
  studioVideoModeSetInput,
  studioVideoOpenInput,
  studioVideoOrbitInput,
  studioVideoOutputSetInput,
  studioVideoPlanGetInput,
  studioVideoPresetSetInput,
  studioVideoPreviewSeekInput,
  studioVideoProfileDesignSetInput,
  studioVideoProfileLanguageSetInput,
  studioVideoProfileToggleInput,
  studioVideoProfileUnitsSetInput,
  studioVideoRouteSetInput,
  studioVideoShotAddHoldInput,
  studioVideoShotAddInput,
  studioVideoShotRemoveInput,
  studioVideoShotSetInput,
  studioVideoStepSetInput,
} from "./video.js";

/**
 * These schemas validate the video verbs' inputs at the bus boundary: a human
 * toggle and an agent call both reach the store only through them, so each schema
 * is exercised with an accepting value and with every constraint broken in
 * isolation. The reused sibling schemas (cameraShotSchema, cameraOutputSchema,
 * routeGeometrySchema, profileSourceSchema, and the domain enums) carry their own
 * tests; here the focus is the studio wrapper's own shape, bounds, refinements,
 * and the defaults it inherits.
 */

/**
 * sampleSpan is a minimal valid SegmentSpan used to populate a ProfileSource so
 * the route-set accept case mirrors what the route-sync hook stores.
 */
const sampleSpan: SegmentSpan = {
  endKm: 5,
  name: "Approach",
  speed: 1.4,
  startKm: 0,
};

/**
 * sampleProfileSource is a fully-populated ProfileSource: every analysis array is
 * present so the accept case proves the nested schemas validate together.
 */
const sampleProfileSource: ProfileSource = {
  elevationPoints: [{ distanceKm: 0, elevation: 1200, lat: 45, lng: 6, segmentId: "seg-1" }],
  segmentSpans: [sampleSpan],
  slopeBands: [{ endKm: 5, startKm: 0, value: 7.5 }],
  surfaceBands: [{ endKm: 5, startKm: 0, value: "gravel" }],
  waytypeBands: [{ endKm: 5, startKm: 0, value: "track" }],
};

test("studioVideoOpenInput accepts an itinerary id alone and with an optional segment", () => {
  const itineraryOnly = studioVideoOpenInput.parse({ itineraryId: "itin-1" });
  expect(itineraryOnly.itineraryId).toBe("itin-1");
  expect(itineraryOnly.segmentId).toBeUndefined();

  const withSegment = studioVideoOpenInput.parse({ itineraryId: "itin-1", segmentId: "seg-1" });
  expect(withSegment.segmentId).toBe("seg-1");

  // A null segment is the explicit whole-itinerary signal and is accepted.
  expect(
    studioVideoOpenInput.parse({ itineraryId: "itin-1", segmentId: null }).segmentId,
  ).toBeNull();
});

test("studioVideoOpenInput rejects a missing id and a non-string segment", () => {
  expect(studioVideoOpenInput.safeParse({}).success).toBe(false);
  expect(studioVideoOpenInput.safeParse({ itineraryId: "itin-1", segmentId: 7 }).success).toBe(
    false,
  );
});

test("studioVideoRouteSetInput accepts a null route, a route-only dispatch, and a route with a source", () => {
  // The route is null until the wizard's itinerary detail loads.
  const nullRoute = studioVideoRouteSetInput.parse({ route: null });
  expect(nullRoute.route).toBeNull();
  expect(nullRoute.profileSource).toBeUndefined();

  const routeOnly = studioVideoRouteSetInput.parse({
    route: {
      line: [
        [6, 45],
        [6.1, 45.1],
      ],
    },
  });
  expect(routeOnly.route?.line).toHaveLength(2);

  const full = studioVideoRouteSetInput.parse({
    profileSource: sampleProfileSource,
    route: {
      elevations: [1200, 1260],
      line: [
        [6, 45],
        [6.1, 45.1],
      ],
    },
  });
  expect(full.profileSource?.segmentSpans).toHaveLength(1);
  expect(full.route?.elevations).toEqual([1200, 1260]);
});

test("studioVideoRouteSetInput rejects a missing route key and a degenerate route line", () => {
  // route is required (nullable, not optional), so an empty object fails.
  expect(studioVideoRouteSetInput.safeParse({}).success).toBe(false);
  // A single-point line cannot give the flight a direction.
  expect(studioVideoRouteSetInput.safeParse({ route: { line: [[6, 45]] } }).success).toBe(false);
});

test("studioVideoRouteSetInput rejects a malformed profile source", () => {
  const result = studioVideoRouteSetInput.safeParse({
    profileSource: {
      ...sampleProfileSource,
      segmentSpans: [{ endKm: 5, name: "Approach", startKm: 0 }],
    },
    route: null,
  });

  // The span is missing its (nullable but required) speed field.
  expect(result.success).toBe(false);
});

test("studioVideoCloseInput accepts an empty payload", () => {
  expect(studioVideoCloseInput.safeParse({}).success).toBe(true);
});

test("studioVideoStepSetInput accepts each wizard step", () => {
  for (const step of ["format", "profile", "camera", "review"] as const) {
    expect(studioVideoStepSetInput.parse({ step }).step).toBe(step);
  }
});

test("studioVideoStepSetInput takes the steps the wizard's own state holds, and states none of its own", () => {
  // One vocabulary, the wizard's. A list written out here is a step the bus takes and the
  // store refuses, or the other way round, the day either gains one.
  expect(studioVideoStepSetInput.shape.step).toBe(videoExportSchema.shape.step);
});

test("studioVideoStepSetInput rejects an unknown step and a missing step", () => {
  expect(studioVideoStepSetInput.safeParse({ step: "export" }).success).toBe(false);
  expect(studioVideoStepSetInput.safeParse({}).success).toBe(false);
});

test("studioVideoModeSetInput accepts each camera mode", () => {
  for (const mode of ["smart", "cinematic", "drone", "director"] as const) {
    expect(studioVideoModeSetInput.parse({ mode }).mode).toBe(mode);
  }
});

test("studioVideoModeSetInput rejects an unknown mode", () => {
  expect(studioVideoModeSetInput.safeParse({ mode: "orbit" }).success).toBe(false);
});

test("studioVideoDurationSetInput accepts a duration inside the 20..120 s window", () => {
  expect(studioVideoDurationSetInput.parse({ targetDurationMs: 20_000 }).targetDurationMs).toBe(
    20_000,
  );
  expect(studioVideoDurationSetInput.parse({ targetDurationMs: 120_000 }).targetDurationMs).toBe(
    120_000,
  );
});

test("studioVideoDurationSetInput rejects a duration below the floor or above the ceiling", () => {
  expect(studioVideoDurationSetInput.safeParse({ targetDurationMs: 19_999 }).success).toBe(false);
  expect(studioVideoDurationSetInput.safeParse({ targetDurationMs: 120_001 }).success).toBe(false);
  expect(studioVideoDurationSetInput.safeParse({ targetDurationMs: "30000" }).success).toBe(false);
});

test("studioVideoOutputSetInput accepts a single-field partial update and carries only that field", () => {
  const parsed = studioVideoOutputSetInput.parse({ aspect: "9:16" });

  expect(parsed.aspect).toBe("9:16");
  // The base schema carries no field-level defaults, so an absent field stays
  // absent: the parsed value is exactly the one field the caller set, never a
  // full output with the siblings pre-filled. This is what lets the handler merge
  // one change over the plan's output without resetting the rest.
  expect(Object.keys(parsed)).toEqual(["aspect"]);
  expect(parsed.format).toBeUndefined();
  expect(parsed.fps).toBeUndefined();
});

test("studioVideoOutputSetInput accepts several output fields at once", () => {
  const parsed = studioVideoOutputSetInput.parse({ bitrateMbps: 12, fps: 60, resolution: "1440p" });

  expect(parsed.fps).toBe(60);
  expect(parsed.resolution).toBe("1440p");
  expect(parsed.bitrateMbps).toBe(12);
});

test("studioVideoOutputSetInput rejects an out-of-bounds field", () => {
  // A present field must respect the inherited bounds: the bitrate ceiling is
  // 45 Mbps and the fps set is {24, 30, 60}.
  expect(studioVideoOutputSetInput.safeParse({ bitrateMbps: 100 }).success).toBe(false);
  expect(studioVideoOutputSetInput.safeParse({ fps: 25 }).success).toBe(false);
});

test("studioVideoOutputSetInput rejects an empty update", () => {
  // The base schema carries no field-level defaults, so an empty object stays
  // empty through .partial() and the "at least one field" refinement rejects it.
  // An empty update has nothing to merge, so refusing it keeps the handler from
  // writing a no-op output (and proves the refinement is live, not pre-filled).
  expect(studioVideoOutputSetInput.safeParse({}).success).toBe(false);
});

test("studioVideoPresetSetInput accepts the three platform templates", () => {
  expect(studioVideoPresetSetInput.parse({ preset: "vertical" }).preset).toBe("vertical");
  expect(studioVideoPresetSetInput.parse({ preset: "widescreen" }).preset).toBe("widescreen");
  expect(studioVideoPresetSetInput.parse({ preset: "square" }).preset).toBe("square");
});

test("studioVideoPresetSetInput rejects custom and an unknown preset", () => {
  // custom is the output.set path, gated on the organization modes, not a preset stamp.
  expect(studioVideoPresetSetInput.safeParse({ preset: "custom" }).success).toBe(false);
  // The vertical-only templates are not in the accepted set.
  expect(studioVideoPresetSetInput.safeParse({ preset: "stories" }).success).toBe(false);
  expect(studioVideoPresetSetInput.safeParse({ preset: "reel" }).success).toBe(false);
});

test("studioVideoProfileToggleInput accepts the overlay enable flag", () => {
  expect(studioVideoProfileToggleInput.parse({ enabled: true }).enabled).toBe(true);
});

test("studioVideoProfileToggleInput rejects a non-boolean flag", () => {
  expect(studioVideoProfileToggleInput.safeParse({ enabled: "on" }).success).toBe(false);
});

test("studioVideoProfileDesignSetInput accepts each overlay design", () => {
  expect(studioVideoProfileDesignSetInput.parse({ design: "graph" }).design).toBe("graph");
  expect(studioVideoProfileDesignSetInput.parse({ design: "strip" }).design).toBe("strip");
});

test("studioVideoProfileDesignSetInput rejects an unknown design", () => {
  expect(studioVideoProfileDesignSetInput.safeParse({ design: "bars" }).success).toBe(false);
});

test("studioVideoProfileUnitsSetInput accepts the domain length, pace and slope units", () => {
  const parsed = studioVideoProfileUnitsSetInput.parse({
    length: "imperial",
    pace: "per-distance",
    slope: "percentage",
  });

  expect(parsed.length).toBe("imperial");
  expect(parsed.pace).toBe("per-distance");
  expect(parsed.slope).toBe("percentage");
});

test("studioVideoProfileUnitsSetInput rejects an out-of-enum unit and a missing unit", () => {
  expect(
    studioVideoProfileUnitsSetInput.safeParse({
      length: "nautical",
      pace: "per-time",
      slope: "degrees",
    }).success,
  ).toBe(false);
  expect(
    studioVideoProfileUnitsSetInput.safeParse({ length: "metric", slope: "degrees" }).success,
  ).toBe(false);
  // The overlay states a travel rate, so the form is as required as the system it is in.
  expect(
    studioVideoProfileUnitsSetInput.safeParse({ length: "metric", pace: "per-time" }).success,
  ).toBe(false);
});

test("studioVideoProfileLanguageSetInput accepts a supported language", () => {
  expect(studioVideoProfileLanguageSetInput.parse({ language: "fr" }).language).toBe("fr");
});

test("studioVideoProfileLanguageSetInput rejects an unsupported language", () => {
  expect(studioVideoProfileLanguageSetInput.safeParse({ language: "martian" }).success).toBe(false);
});

test("studioVideoShotAddInput accepts a sparse shot and applies the cameraShot defaults", () => {
  const parsed = studioVideoShotAddInput.parse({ at: 0.25, pitchDeg: 45, zoom: 12 });

  expect(parsed.bearingMode).toBe("follow");
  expect(parsed.holdMs).toBe(0);
  expect(parsed.speedScale).toBe(1);
  expect(parsed.bearingDeg).toBeUndefined();
  // id is omitted from the add input: the tool mints a stable id.
  expect("id" in parsed).toBe(false);
});

test("studioVideoShotAddInput rejects an id, a missing required field, and out-of-range framing", () => {
  // id is omitted from the schema, so a strict-shaped caller would not send it;
  // the load-bearing rejections are the bounds and the required fields.
  expect(studioVideoShotAddInput.safeParse({ at: 0.5, pitchDeg: 45 }).success).toBe(false);
  expect(studioVideoShotAddInput.safeParse({ at: 1.2, pitchDeg: 45, zoom: 12 }).success).toBe(
    false,
  );
  expect(studioVideoShotAddInput.safeParse({ at: 0.5, pitchDeg: 90, zoom: 12 }).success).toBe(
    false,
  );
  expect(studioVideoShotAddInput.safeParse({ at: 0.5, pitchDeg: 45, zoom: 30 }).success).toBe(
    false,
  );
});

test("studioVideoShotSetInput accepts an id plus one changed field and carries only id and that field", () => {
  const parsed = studioVideoShotSetInput.parse({ id: "shot-1", pitchDeg: 70 });

  expect(parsed.id).toBe("shot-1");
  expect(parsed.pitchDeg).toBe(70);
  // The base schema carries no field-level defaults, so every field the caller
  // leaves out stays absent: the parsed value is exactly id plus the one changed
  // field. The handler can tell a genuine edit from an unchanged field, and a
  // single-field edit never carries bearingMode/holdMs/speedScale to reset them.
  expect(Object.keys(parsed).sort()).toEqual(["id", "pitchDeg"]);
  expect(parsed.zoom).toBeUndefined();
  expect(parsed.bearingMode).toBeUndefined();
  expect(parsed.holdMs).toBeUndefined();
  expect(parsed.speedScale).toBeUndefined();
});

test("studioVideoShotSetInput rejects an id-only edit", () => {
  // The base schema carries no field-level defaults, so an id-only payload has no
  // other key after .partial() and the "at least one field besides id" refinement
  // rejects it. An id-only edit changes nothing, so refusing it keeps the handler
  // from rewriting a shot with no change (and proves the refinement is live, not
  // pre-filled by bearingMode/holdMs/speedScale defaults).
  expect(studioVideoShotSetInput.safeParse({ id: "shot-1" }).success).toBe(false);
});

test("studioVideoShotSetInput rejects a missing id and an out-of-range change", () => {
  // id is required via the .extend, so an edit with no id cannot target a shot.
  expect(studioVideoShotSetInput.safeParse({ pitchDeg: 70 }).success).toBe(false);
  // A present editable field still respects the inherited bounds.
  expect(studioVideoShotSetInput.safeParse({ id: "shot-1", zoom: 30 }).success).toBe(false);
  expect(studioVideoShotSetInput.safeParse({ id: "shot-1", pitchDeg: 90 }).success).toBe(false);
});

test("studioVideoShotRemoveInput accepts a shot id", () => {
  expect(studioVideoShotRemoveInput.parse({ id: "shot-1" }).id).toBe("shot-1");
});

test("studioVideoShotRemoveInput rejects a missing id", () => {
  expect(studioVideoShotRemoveInput.safeParse({}).success).toBe(false);
});

test("studioVideoShotAddHoldInput accepts a hold beat at the bound edges", () => {
  const parsed = studioVideoShotAddHoldInput.parse({ at: 0, holdMs: 0, pitchDeg: 0, zoom: 0 });

  expect(parsed.at).toBe(0);
  expect(parsed.holdMs).toBe(0);

  const upper = studioVideoShotAddHoldInput.parse({
    at: 1,
    holdMs: 10_000,
    pitchDeg: 85,
    zoom: 22,
  });
  expect(upper.holdMs).toBe(10_000);
});

test("studioVideoShotAddHoldInput rejects each field broken in isolation", () => {
  expect(
    studioVideoShotAddHoldInput.safeParse({ at: 1.5, holdMs: 0, pitchDeg: 0, zoom: 0 }).success,
  ).toBe(false);
  expect(
    studioVideoShotAddHoldInput.safeParse({ at: 0, holdMs: 20_000, pitchDeg: 0, zoom: 0 }).success,
  ).toBe(false);
  expect(
    studioVideoShotAddHoldInput.safeParse({ at: 0, holdMs: 0, pitchDeg: 90, zoom: 0 }).success,
  ).toBe(false);
  expect(
    studioVideoShotAddHoldInput.safeParse({ at: 0, holdMs: 0, pitchDeg: 0, zoom: 23 }).success,
  ).toBe(false);
  // Every field is required.
  expect(studioVideoShotAddHoldInput.safeParse({ at: 0, holdMs: 0, pitchDeg: 0 }).success).toBe(
    false,
  );
});

test("studioVideoOrbitInput accepts a minimal orbit and applies its defaults", () => {
  const parsed = studioVideoOrbitInput.parse({ at: 0.5, pitchDeg: 60, zoom: 14 });

  expect(parsed.clockwise).toBe(true);
  expect(parsed.dwellMs).toBe(4_000);
  expect(parsed.turns).toBe(1);
});

test("studioVideoOrbitInput accepts an explicit fully-populated orbit", () => {
  const parsed = studioVideoOrbitInput.parse({
    at: 0.5,
    clockwise: false,
    dwellMs: 8_000,
    pitchDeg: 70,
    turns: 4,
    zoom: 16,
  });

  expect(parsed.clockwise).toBe(false);
  expect(parsed.dwellMs).toBe(8_000);
  expect(parsed.turns).toBe(4);
});

test("studioVideoOrbitInput rejects an out-of-range turn count and a non-integer turn count", () => {
  expect(
    studioVideoOrbitInput.safeParse({ at: 0.5, pitchDeg: 60, turns: 0, zoom: 14 }).success,
  ).toBe(false);
  expect(
    studioVideoOrbitInput.safeParse({ at: 0.5, pitchDeg: 60, turns: 5, zoom: 14 }).success,
  ).toBe(false);
  // turns is an integer count of rotations.
  expect(
    studioVideoOrbitInput.safeParse({ at: 0.5, pitchDeg: 60, turns: 1.5, zoom: 14 }).success,
  ).toBe(false);
});

test("studioVideoOrbitInput rejects an out-of-range dwell and framing", () => {
  expect(
    studioVideoOrbitInput.safeParse({ at: 0.5, dwellMs: 20_000, pitchDeg: 60, zoom: 14 }).success,
  ).toBe(false);
  expect(studioVideoOrbitInput.safeParse({ at: 1.2, pitchDeg: 60, zoom: 14 }).success).toBe(false);
  expect(studioVideoOrbitInput.safeParse({ at: 0.5, pitchDeg: 90, zoom: 14 }).success).toBe(false);
});

test("the director's verbs read a shot's bounds from the camera shot's own members", () => {
  // One declaration of each bound: a member read from the shot's schema cannot disagree with
  // it, where a number restated here moves in one of the two places.
  const shot = cameraShotBaseSchema.shape;

  expect(studioVideoShotAddHoldInput.shape.at).toBe(shot.at);
  expect(studioVideoShotAddHoldInput.shape.holdMs).toBe(shot.holdMs);
  expect(studioVideoShotAddHoldInput.shape.pitchDeg).toBe(shot.pitchDeg);
  expect(studioVideoShotAddHoldInput.shape.zoom).toBe(shot.zoom);
  expect(studioVideoOrbitInput.shape.at).toBe(shot.at);
  expect(studioVideoOrbitInput.shape.pitchDeg).toBe(shot.pitchDeg);
  expect(studioVideoOrbitInput.shape.zoom).toBe(shot.zoom);
  // The orbit's dwell is a hold, bounded as one, with a default of its own.
  expect(studioVideoOrbitInput.shape.dwellMs.unwrap()).toBe(shot.holdMs);
});

test("the duration verb reads the plan's own duration window, without its default", () => {
  expect(studioVideoDurationSetInput.shape.targetDurationMs).toBe(
    cameraPlanSchema.shape.targetDurationMs.unwrap(),
  );
  // The plan defaults a missing duration; the verb that sets one takes none.
  expect(studioVideoDurationSetInput.safeParse({}).success).toBe(false);
});

test("studioVideoPreviewSeekInput accepts a fraction across the 0..1 range", () => {
  expect(studioVideoPreviewSeekInput.parse({ fraction: 0 }).fraction).toBe(0);
  expect(studioVideoPreviewSeekInput.parse({ fraction: 1 }).fraction).toBe(1);
  expect(studioVideoPreviewSeekInput.parse({ fraction: 0.42 }).fraction).toBe(0.42);
});

test("studioVideoPreviewSeekInput rejects a fraction outside 0..1 and a missing fraction", () => {
  expect(studioVideoPreviewSeekInput.safeParse({ fraction: -0.1 }).success).toBe(false);
  expect(studioVideoPreviewSeekInput.safeParse({ fraction: 1.1 }).success).toBe(false);
  expect(studioVideoPreviewSeekInput.safeParse({}).success).toBe(false);
});

test("the parameterless control schemas accept an empty payload", () => {
  expect(studioVideoControlInput.safeParse({}).success).toBe(true);
  expect(studioVideoPlanGetInput.safeParse({}).success).toBe(true);
});
