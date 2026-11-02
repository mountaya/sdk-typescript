import {
  groundMetersPerPixel,
  METERS_PER_DEGREE_WEB_MERCATOR,
} from "../../geo/rules/webMercator.js";
import { DEGREES_PER_TURN, DEGREES_TO_RADIANS } from "../../units/rules/conversions.js";
import {
  type CameraPlan,
  type CameraShot,
  createCameraPlan,
  type RouteGeometry,
  refuseUnplannableRoute,
} from "./plan.js";
import { clampPitch, clampZoom } from "./poseRanges.js";
import {
  continuousLine,
  cumulativeMeters,
  cursorAtFraction,
  elevationAtFraction,
  type LngLat,
  routeHeadingDeg,
  routeLengthMeters,
  slopeDegAtFraction,
} from "./route.js";
import type { CameraMode } from "./vocabulary.js";
import { altitudeToZoom, CINEMATIC_EYE_HEIGHT_METERS } from "./zoom.js";

/**
 * GeneratorParams are the inputs a preset generator reads beyond the itinerary: the
 * whole flight's `targetDurationMs`. Held as an interface so a later input (a
 * units or framing hint) is an additive field rather than a new positional
 * argument.
 */
export interface GeneratorParams {
  targetDurationMs: number;
}

/**
 * CameraPlanGenerator builds a deterministic {@link CameraPlan} from an itinerary and the
 * generator params. The same itinerary and params always yield the same plan, so a preset
 * is reproducible and testable without a map.
 *
 * An elevation that is no finite number is not refused: the route is framed as one without
 * elevations there.
 *
 * @throws {MountayaElementsError} When the route holds a vertex that names no place, one
 *   whose longitude or latitude is no finite number. The error names the generator and the
 *   vertex as `itinerary.line[index]`: such a vertex would turn the route's length, and with
 *   it every pose of the flight, into `NaN`.
 */
export type CameraPlanGenerator = (itinerary: RouteGeometry, params: GeneratorParams) => CameraPlan;

/**
 * KEYFRAME_COUNT is how many shots a preset lays along the itinerary, including the
 * two establishing endpoints. A handful of well-placed keyframes is enough: the
 * smoothing and the Catmull-Rom pass fill the motion between them, and the itinerary
 * itself supplies the centre at every frame, so more keyframes would add cost
 * without visibly changing the flight. The first and last are the intro/outro
 * establishing beats (a wider, mode-distinct framing held for a beat); the ones
 * between them carry the mode's travelling framing.
 */
const KEYFRAME_COUNT = 9;

/**
 * ModeFraming is a mode's professional framing profile: the travelling baseline
 * the interior keyframes frame from (`basePitch`, overridden per keyframe by the
 * slope for `smart` and `chase` and a fixed tilt for the others, and `zoomBias`,
 * the wider (negative) / tighter (positive) nudge over the altitude-derived
 * zoom), plus the intro/outro establishing-beat shaping. An establishing beat
 * opens (and closes) on a distinctly-pitched shot held for a dwell so the flight
 * reads like a directed shot rather than a cut into the middle of the travel:
 * `introPitchDelta` / `outroPitchDelta` lift or drop the pitch off the baseline
 * at the endpoints, and `introHoldMs` / `outroHoldMs` are the dwell each endpoint
 * holds. The endpoints' ZOOM is not a per-mode delta: every preset opens and
 * settles on the itinerary's fit framing (routeFitZoom, the same scale the wizard
 * map shows when it opens on the itinerary), so pressing play never jumps the scale;
 * the pitch deltas and holds are what keep each mode unmistakable on the first
 * and last second. Held per mode as one literal so a mode's character is one
 * record to read and tune.
 */
interface ModeFraming {
  basePitch: number;
  introHoldMs: number;
  introPitchDelta: number;
  outroHoldMs: number;
  outroPitchDelta: number;
  zoomBias: number;
}

/**
 * modeFramings is the per-mode professional framing profile the generators read.
 * Each mode opens and closes on its own establishing beat (the itinerary's fit
 * framing at a distinctly pitched tilt, held for a dwell), so switching modes
 * visibly re-frames the flight from the very first second while every flight
 * opens at the scale the wizard map showed on open:
 * - `smart` settles in gently: a slightly raised opening pitch so the beat reads
 *   the terrain ahead, a short hold.
 * - `cinematic` reveals dramatically: a notable pitch lift on the intro and the
 *   longest hold so the establishing shot lands, then the travel pulls in tight.
 * - `drone` opens aerial: a pitch lifted the rest of the way to the tilt
 *   ceiling, a long hold for the establishing beat. Its travelling bias is mild:
 *   the mode's real altitude (modeEyeHeightMeters) does the aerial work.
 * - `helicopter` opens more overhead (−8 pitch), the TdF heli establishing pass,
 *   then side-tracks at its mid-tilt baseline.
 * - `chase` opens slightly elevated (−10 pitch), then dives to its low, tight
 *   behind-the-athlete travel (the highest basePitch, a strong positive zoom
 *   bias).
 * - `overview` carries only its holds and travelling framing here: its endpoint
 *   framing (a near-nadir start-centred whole-itinerary frame) is explicit in its
 *   generator, so its beat pitch deltas are 0.
 * The interior travelling framing stays the mode's baseline (slope-driven for
 * smart and chase). Held as a constant table so a mode's feel is one literal to
 * tune.
 */
const modeFramings: Record<Exclude<CameraMode, "director">, ModeFraming> = {
  chase: {
    basePitch: 77,
    introHoldMs: 1_000,
    introPitchDelta: -10,
    outroHoldMs: 1_100,
    outroPitchDelta: -6,
    zoomBias: 1.7,
  },
  cinematic: {
    basePitch: 68,
    introHoldMs: 1_600,
    introPitchDelta: 8,
    outroHoldMs: 1_400,
    outroPitchDelta: -4,
    zoomBias: 0.8,
  },
  drone: {
    basePitch: 75,
    introHoldMs: 1_500,
    introPitchDelta: 10,
    outroHoldMs: 1_300,
    outroPitchDelta: 6,
    zoomBias: -0.6,
  },
  helicopter: {
    basePitch: 56,
    introHoldMs: 1_500,
    introPitchDelta: -8,
    outroHoldMs: 1_400,
    outroPitchDelta: -6,
    zoomBias: -0.9,
  },
  overview: {
    basePitch: 58,
    introHoldMs: 1_800,
    introPitchDelta: 0,
    outroHoldMs: 1_600,
    outroPitchDelta: 0,
    zoomBias: -0.4,
  },
  smart: {
    basePitch: 62,
    introHoldMs: 1_100,
    introPitchDelta: 6,
    outroHoldMs: 1_000,
    outroPitchDelta: 3,
    zoomBias: 0,
  },
};

/**
 * modeEyeHeightMeters is the camera's eye height above the itinerary-surface
 * elevation per mode, in meters: the altitude the zoom is derived from. Real
 * altitude, not just a zoom bias, is what separates the aerial modes' parallax from
 * the grounded ones: `chase` rides the lowest (a genuinely low behind-the-athlete
 * eye), `cinematic` grounded, `smart` and `overview` mid, `helicopter` high for
 * the broadcast lateral, `drone` the highest aerial. A consumer framing shots of its
 * own reads a preset's altitude here, the table the generators read.
 */
export const modeEyeHeightMeters: Readonly<Record<Exclude<CameraMode, "director">, number>> = {
  chase: 170,
  cinematic: CINEMATIC_EYE_HEIGHT_METERS,
  drone: 650,
  helicopter: 500,
  overview: 350,
  smart: 300,
};

/**
 * SMART_MAX_SLOPE_TRIM caps how far the smart mode eases its pitch down on a
 * steep leg. The interior keyframes start from the mode baseline and tilt down by
 * the absolute local slope (flat ground keeps the most upward tilt to read the
 * terrain ahead, a steep climb or descent lowers the pitch to keep the path in
 * frame), clamped here so even the steepest leg keeps a usable tilt.
 */
const SMART_MAX_SLOPE_TRIM = 28;

/** SMART_LOOKAHEAD_METERS is the window the smart mode measures its local slope over. */
const SMART_LOOKAHEAD_METERS = 800;

/**
 * SMART_MAX_PITCH_STEP caps how far the smart mode's slope-derived pitch may change
 * between two adjacent interior keyframes. An itinerary whose slope alternates leg to
 * leg (rolling terrain) would otherwise pump the pitch up and down keyframe to
 * keyframe and read as the horizon breathing; clamping each step to ~8° lets the
 * camera still respond to a sustained grade while suppressing the per-leg pump. A
 * sustained (monotone) climb or descent changes by less than this between
 * keyframes, so the cap is a no-op there and the mode's slope tracking is intact.
 */
const SMART_MAX_PITCH_STEP = 8;

/**
 * SMART_STEEP_SLOWDOWN_MAX is the largest speedScale reduction the smart mode
 * paces a steep interior leg with: at SMART_SLOWDOWN_FULL_SLOPE_DEG and beyond the
 * approach runs at 1 − this (0.7), so the steepest sections get up to ~40 % more
 * screen time. The timeline normalizes leg weights to the target duration, so the
 * pacing redistributes time toward the steeps without changing the flight length,
 * exactly how a human editor paces a climb.
 */
const SMART_STEEP_SLOWDOWN_MAX = 0.3;

/**
 * SMART_SLOWDOWN_FULL_SLOPE_DEG is the absolute slope at which the smart mode's
 * steep-section pacing (and its framing widen) saturates: a 20° grade (a serious
 * climb or descent) earns the full slowdown and the full widen; gentler grades
 * scale linearly.
 */
const SMART_SLOWDOWN_FULL_SLOPE_DEG = 20;

/**
 * SMART_STEEP_WIDEN_ZOOM is how many zoom levels the smart mode pulls an interior
 * keyframe's framing out at full steepness, so a wall is shown with its context
 * rather than filled by it. The widen feeds the keyframe's zoom bias and the
 * pitchZoom smoothing glides it in and out.
 */
const SMART_STEEP_WIDEN_ZOOM = 0.6;

/**
 * CINEMATIC_HIGHLIGHT_MIN_SLOPE_DEG is the absolute local slope an interior
 * keyframe must reach for the cinematic mode to direct its one mid-itinerary
 * highlight beat there. Below it the itinerary has no beat-worthy feature and the
 * flight travels straight through, identical to a flat itinerary.
 */
const CINEMATIC_HIGHLIGHT_MIN_SLOPE_DEG = 6;

/** CINEMATIC_HIGHLIGHT_LOOKAHEAD_METERS is the window the highlight scan measures slope over. */
const CINEMATIC_HIGHLIGHT_LOOKAHEAD_METERS = 400;

/** CINEMATIC_HIGHLIGHT_HOLD_MS is the dwell the cinematic highlight beat holds for. */
const CINEMATIC_HIGHLIGHT_HOLD_MS = 900;

/**
 * CINEMATIC_HIGHLIGHT_APPROACH_SPEED is the speedScale of the leg approaching the
 * highlight beat: slightly under 1 so the camera eases into the dwell rather than
 * arriving at full travel speed.
 */
const CINEMATIC_HIGHLIGHT_APPROACH_SPEED = 0.85;

/**
 * CINEMATIC_HIGHLIGHT_PITCH_TRIM lowers the highlight keyframe's pitch off the
 * cinematic baseline so the beat visibly re-frames onto the terrain feature it
 * dwells on rather than holding the travel framing frozen.
 */
const CINEMATIC_HIGHLIGHT_PITCH_TRIM = 6;

/**
 * CHASE_SLOPE_LOOKAHEAD_METERS is the window the chase mode measures its local
 * slope over: tighter than smart's so the low camera reacts to the pitch of the
 * ground it is actually riding.
 */
const CHASE_SLOPE_LOOKAHEAD_METERS = 400;

/**
 * CHASE_MAX_SLOPE_TRIM caps how far the chase mode eases its pitch down on a
 * steep leg. The trim is gentler than smart's (half the slope, capped at 12°):
 * the chase wants to stay low and horizon-filled even on a grade, only flattening
 * enough to keep the trail readable.
 */
const CHASE_MAX_SLOPE_TRIM = 12;

/** CHASE_SLOPE_TRIM_FACTOR scales the absolute slope into the chase pitch trim. */
const CHASE_SLOPE_TRIM_FACTOR = 0.5;

/**
 * CHASE_DESCENT_SPEEDUP_MAX is the largest speedScale increase a descending chase
 * leg earns: at CHASE_DESCENT_FULL_SLOPE_DEG downhill and beyond the approach runs
 * at 1 + this (1.5), the action-cam acceleration into a drop. Climbs hold 1, so the
 * chase never drags a climb out. Duration stays invariant through the timeline's
 * leg-weight normalization.
 */
const CHASE_DESCENT_SPEEDUP_MAX = 0.5;

/**
 * CHASE_DESCENT_FULL_SLOPE_DEG is the descending slope at which the chase mode's
 * speed-up saturates; gentler descents scale linearly toward it.
 */
const CHASE_DESCENT_FULL_SLOPE_DEG = 15;

/**
 * HELICOPTER_TANGENT_LOOKAHEAD_METERS is the window the helicopter derives the
 * itinerary tangent over before offsetting it to the side: long enough that the
 * lateral eye pans steadily through dense vertices rather than jittering with
 * every small bend.
 */
const HELICOPTER_TANGENT_LOOKAHEAD_METERS = 500;

/**
 * HELICOPTER_SIDE_OFFSET_DEG turns the itinerary tangent into the broadcast lateral:
 * the camera looks at `tangent + 90`, so the eye hangs off the itinerary's side and
 * the trail crosses the frame left-to-right (the TdF grammar). The side is fixed
 * (always +90) deliberately: alternating sides would feed 180° whips into the
 * bearing unwrap.
 */
const HELICOPTER_SIDE_OFFSET_DEG = 90;

/**
 * OVERVIEW_ENDPOINT_PITCH is the near-nadir tilt the overview's endpoint frames
 * hold: 12° reads as a map (the whole itinerary legible below) while keeping just
 * enough perspective that the dive into the trail has somewhere to go.
 */
const OVERVIEW_ENDPOINT_PITCH = 12;

/**
 * OVERVIEW_FRAME_FACTOR scales the itinerary's farthest-vertex RADIUS from a frame's
 * centre into the ground span the overview's endpoint zoom frames. The centre is the
 * itinerary START for the opening frame and its END for the closing one (not the
 * centroid), so each frame must reach the farthest vertex from its own centre in
 * every direction: distanceZoom's 1.5× headroom puts the viewport half-span at
 * 0.75 × the span, so a factor of 1.6 covers the radius with ~20 % margin.
 * Framing by the radius, not the unrolled itinerary length, keeps a switchbacking
 * or looping itinerary from opening absurdly wide.
 */
const OVERVIEW_FRAME_FACTOR = 1.6;

/**
 * generateSmartPlan lays an adaptive `smart` flight: its interior pitch is derived
 * per keyframe from the local slope (flatter ground tilts the camera up to read
 * the terrain ahead, a steep climb or descent lowers the pitch to keep the path in
 * frame), framed at a balanced baseline. The per-keyframe slopes are first
 * low-passed with a short 3-tap kernel and the resulting pitch is rate-limited
 * between adjacent interior keyframes (SMART_MAX_PITCH_STEP), so rolling terrain
 * whose grade flips leg to leg does not pump the pitch up and down (the horizon
 * breathing); a sustained grade is preserved because the smoothing and the rate
 * limit are both no-ops on a monotone slope. The same smoothed slopes drive two
 * more channels: interior legs SLOW toward the steeps (speedScale down to 0.7 at
 * full grade, so the steepest sections get up to ~40 % more screen time, duration
 * invariant through the timeline's normalization) and the framing WIDENS by up to
 * SMART_STEEP_WIDEN_ZOOM so a wall is read with its context. The zoom comes from
 * the itinerary-surface elevation plus the mode's eye height, so the camera holds a
 * consistent height above the path the viewer is watching. It opens and closes on
 * a gentle establishing beat (the itinerary's fit framing at a slightly raised pitch,
 * held for a short beat), so the flight settles in rather than cutting into the
 * middle of the travel. Centres are anchored on the itinerary at each keyframe
 * fraction.
 *
 * @throws {MountayaElementsError} When the route holds a vertex whose longitude or latitude is
 * no finite number, as {@link CameraPlanGenerator} states.
 */
export const generateSmartPlan: CameraPlanGenerator = (itinerary, params) => {
  refuseUnplannableRoute("generateSmartPlan", itinerary);

  const framing = modeFramings.smart;
  const line = toLine(itinerary);
  const cumulative = cumulativeMeters(line);
  const lengthMeters = routeLengthMeters(line);
  const fractions = keyframeFractions();

  // Resolve the slope at every keyframe first, low-pass the whole series with a
  // short symmetric kernel (a no-op on a monotone grade, a de-pump on an
  // alternating one), then map each smoothed slope to a travelling pitch and
  // rate-limit the interior keyframes so the pitch cannot jump leg to leg.
  const slopes = fractions.map((fraction) =>
    slopeDegAtFraction(itinerary, fraction, SMART_LOOKAHEAD_METERS),
  );
  const smoothedSlopes = smoothTriTap(slopes);
  const travelPitches = limitInteriorPitchSteps(
    smoothedSlopes.map((slopeDeg) => slopePitch(framing.basePitch, slopeDeg)),
  );

  // The establishing beats open and settle at the itinerary's fit framing (the
  // scale the wizard map already shows), so play never jumps the scale.
  const fitZoom = routeFitZoom(line);

  const shots = fractions.map((fraction, index): CameraShot => {
    const cursor = cursorAtFraction(line, fraction, SMART_LOOKAHEAD_METERS, cumulative);
    // Steepness in 0..1: how far along the slope ramp this keyframe sits. It
    // drives the pacing (slower into the steeps) and the widen (more context on
    // a wall); both are interior-only so the establishing beats stay untouched.
    const interior = !(isIntro(index) || isOutro(index));
    const steepness = Math.min(
      1,
      Math.abs(smoothedSlopes[index] ?? 0) / SMART_SLOWDOWN_FULL_SLOPE_DEG,
    );
    const steepWiden = interior ? SMART_STEEP_WIDEN_ZOOM * steepness : 0;

    return {
      at: fraction,
      bearingMode: "follow",
      holdMs: holdForKeyframe(framing, index),
      id: shotId("smart", index),
      pitchDeg: pitchForKeyframe(framing, index, travelPitches[index] ?? framing.basePitch),
      speedScale: interior ? 1 - SMART_STEEP_SLOWDOWN_MAX * steepness : 1,
      zoom: interior
        ? zoomFor(
            itinerary,
            fraction,
            cursor.point[1],
            lengthMeters,
            framing.zoomBias - steepWiden,
            modeEyeHeightMeters.smart,
          )
        : fitZoom,
    };
  });

  return parsePlan("smart", shots, params);
};

/**
 * slopePitch maps a local slope in degrees to the smart mode's travelling pitch:
 * flat ground keeps the full base pitch (the most upward tilt to read the terrain
 * ahead) and the pitch eases down by the absolute slope as the grade steepens
 * (capped by SMART_MAX_SLOPE_TRIM) so a steep leg keeps the trail in the lower
 * frame. Clamped to MapLibre's tilt range.
 */
const slopePitch = (basePitch: number, slopeDeg: number): number =>
  clampPitch(basePitch - Math.min(SMART_MAX_SLOPE_TRIM, Math.abs(slopeDeg)));

/**
 * smoothTriTap low-passes a short series with the symmetric 3-tap kernel
 * [0.25, 0.5, 0.25], clamping the window at the ends (the first and last samples
 * reuse themselves for the missing neighbour). It is exactly value-preserving on a
 * monotone or constant series and damps a single-sample alternation, so the smart
 * mode's pitch de-pumps on rolling terrain without shifting a sustained grade. A
 * series shorter than three is returned unchanged.
 */
const smoothTriTap = (values: readonly number[]): number[] => {
  const length = values.length;
  if (length < 3) {
    return [...values];
  }

  const out = new Array<number>(length);
  for (let i = 0; i < length; i += 1) {
    const previous = values[Math.max(0, i - 1)] ?? 0;
    const current = values[i] ?? 0;
    const next = values[Math.min(length - 1, i + 1)] ?? 0;
    out[i] = previous * 0.25 + current * 0.5 + next * 0.25;
  }

  return out;
};

/**
 * limitInteriorPitchSteps rate-limits the interior keyframe pitches (indices 1..n-2)
 * so no adjacent interior pair differs by more than SMART_MAX_PITCH_STEP, in a
 * single forward pass: each interior pitch is pulled to within the cap of the
 * previous interior pitch. The endpoint keyframes are left untouched (their pitch
 * is the establishing beat, set later by pitchForKeyframe), and a monotone interior
 * sequence whose steps are already within the cap is returned unchanged. The input
 * array is not mutated.
 */
const limitInteriorPitchSteps = (pitches: readonly number[]): number[] => {
  const out = [...pitches];
  for (let index = 2; index < out.length - 1; index += 1) {
    const previous = out[index - 1] ?? 0;
    const current = out[index] ?? previous;
    const delta = current - previous;
    if (delta > SMART_MAX_PITCH_STEP) {
      out[index] = previous + SMART_MAX_PITCH_STEP;
    } else if (delta < -SMART_MAX_PITCH_STEP) {
      out[index] = previous - SMART_MAX_PITCH_STEP;
    }
  }

  return out;
};

/**
 * generateCinematicPlan lays a narrative, expressive `cinematic` flight: a tight,
 * grounded fixed pitch that fills the frame with the horizon, a positive zoom bias
 * that pulls in close to the trail, and (through the mode's short bearing
 * lookahead) a snappy heading that banks into corners. It opens on a dramatic
 * establishing reveal (the itinerary's fit framing at a raised, more level pitch,
 * held the longest of the presets), then the travel pulls in tight; it settles
 * back on the fit framing at a lower outro pitch. It also makes one directorial decision per
 * flight: the steepest interior keyframe (≥ CINEMATIC_HIGHLIGHT_MIN_SLOPE_DEG,
 * the first index winning a tie, so the choice is deterministic) becomes a mid-itinerary
 * highlight beat. The approach eases (speedScale 0.85), the camera re-frames onto the
 * terrain (pitch trimmed 6°), and the shot dwells 900 ms, which the mid-hold breathe
 * animates. A flat itinerary has no beat and travels straight through. Zoom tracks the
 * itinerary-surface elevation at the mode's eye height before the bias. Centres lie
 * on the itinerary.
 *
 * @throws {MountayaElementsError} When the route holds a vertex whose longitude or latitude is
 * no finite number, as {@link CameraPlanGenerator} states.
 */
export const generateCinematicPlan: CameraPlanGenerator = (itinerary, params) => {
  refuseUnplannableRoute("generateCinematicPlan", itinerary);

  const framing = modeFramings.cinematic;
  const line = toLine(itinerary);
  const lengthMeters = routeLengthMeters(line);
  const fractions = keyframeFractions();
  const fitZoom = routeFitZoom(line);

  const shots = fractions.map(
    (fraction, index): CameraShot => ({
      at: fraction,
      bearingMode: "follow",
      holdMs: holdForKeyframe(framing, index),
      id: shotId("cinematic", index),
      pitchDeg: pitchForKeyframe(framing, index, framing.basePitch),
      speedScale: 1,
      zoom:
        isIntro(index) || isOutro(index)
          ? fitZoom
          : zoomFor(
              itinerary,
              fraction,
              latAtFraction(line, fraction),
              lengthMeters,
              framing.zoomBias,
              modeEyeHeightMeters.cinematic,
            ),
    }),
  );

  // The one directorial decision: scan the deep-interior keyframes (2..n-3, never
  // adjacent to an establishing beat) for the steepest local grade; the first
  // strict maximum at or above the threshold becomes the highlight beat. The
  // mutation is deterministic: same itinerary, same beat.
  let highlightIndex = -1;
  let highlightSlope = 0;
  for (let index = 2; index <= KEYFRAME_COUNT - 3; index += 1) {
    const slope = Math.abs(
      slopeDegAtFraction(itinerary, fractions[index] ?? 0, CINEMATIC_HIGHLIGHT_LOOKAHEAD_METERS),
    );
    if (slope >= CINEMATIC_HIGHLIGHT_MIN_SLOPE_DEG && slope > highlightSlope) {
      highlightIndex = index;
      highlightSlope = slope;
    }
  }

  const highlight = shots[highlightIndex];
  if (highlight) {
    shots[highlightIndex] = {
      ...highlight,
      holdMs: CINEMATIC_HIGHLIGHT_HOLD_MS,
      pitchDeg: clampPitch(framing.basePitch - CINEMATIC_HIGHLIGHT_PITCH_TRIM),
      speedScale: CINEMATIC_HIGHLIGHT_APPROACH_SPEED,
    };
  }

  return parsePlan("cinematic", shots, params);
};

/**
 * generateDronePlan lays an aerial bird's-eye `drone` flight: the steepest fixed
 * pitch, a genuinely high eye (modeEyeHeightMeters.drone, real altitude with real
 * parallax rather than a zoom trick) with a mild wider bias on top, paired with the mode's
 * long, steady bearing lookahead for a floaty aerial glide. It opens on the itinerary's fit
 * framing at a pitch lifted to the tilt ceiling, held for a long reveal, and settles back
 * on it high. Zoom still tracks the itinerary-surface elevation so the camera stays a
 * sensible height above varied terrain. Centres lie on the itinerary.
 *
 * @throws {MountayaElementsError} When the route holds a vertex whose longitude or latitude is
 * no finite number, as {@link CameraPlanGenerator} states.
 */
export const generateDronePlan: CameraPlanGenerator = (itinerary, params) => {
  refuseUnplannableRoute("generateDronePlan", itinerary);

  const framing = modeFramings.drone;
  const line = toLine(itinerary);
  const lengthMeters = routeLengthMeters(line);
  const fitZoom = routeFitZoom(line);

  const shots = keyframeFractions().map(
    (fraction, index): CameraShot => ({
      at: fraction,
      bearingMode: "follow",
      holdMs: holdForKeyframe(framing, index),
      id: shotId("drone", index),
      pitchDeg: pitchForKeyframe(framing, index, framing.basePitch),
      speedScale: 1,
      zoom:
        isIntro(index) || isOutro(index)
          ? fitZoom
          : zoomFor(
              itinerary,
              fraction,
              latAtFraction(line, fraction),
              lengthMeters,
              framing.zoomBias,
              modeEyeHeightMeters.drone,
            ),
    }),
  );

  return parsePlan("drone", shots, params);
};

/**
 * generateHelicopterPlan lays the broadcast lateral `helicopter` flight: every
 * keyframe's bearing is pinned (`value`) to the itinerary tangent + 90°, so the eye
 * hangs off the itinerary's side looking ACROSS at the athlete and the trail crosses
 * the frame left-to-right: the TdF side-tracking grammar, expressed entirely
 * inside the centre-on-cursor pose model. The tangent is read over a long window
 * so the pan is steady through dense vertices, and the side is fixed (always +90°)
 * so the bearing unwrap never sees a 180° side-swap whip. It opens on a more
 * overhead establishing pass at the itinerary's fit framing and holds broadcast-steady speed
 * throughout; the eye rides high (modeEyeHeightMeters.helicopter). Because no
 * keyframe follows, the athlete stays dead-centre (correct for a lateral track),
 * and the preset hold beats still get their reveal/settle shaping.
 *
 * @throws {MountayaElementsError} When the route holds a vertex whose longitude or latitude is
 * no finite number, as {@link CameraPlanGenerator} states.
 */
export const generateHelicopterPlan: CameraPlanGenerator = (itinerary, params) => {
  refuseUnplannableRoute("generateHelicopterPlan", itinerary);

  const framing = modeFramings.helicopter;
  const line = toLine(itinerary);
  const cumulative = cumulativeMeters(line);
  const lengthMeters = routeLengthMeters(line);
  const fitZoom = routeFitZoom(line);

  const shots = keyframeFractions().map((fraction, index): CameraShot => {
    const cursor = cursorAtFraction(
      line,
      fraction,
      HELICOPTER_TANGENT_LOOKAHEAD_METERS,
      cumulative,
    );

    return {
      at: fraction,
      bearingDeg: normalizeBearing(cursor.bearingDeg + HELICOPTER_SIDE_OFFSET_DEG),
      bearingMode: "value",
      holdMs: holdForKeyframe(framing, index),
      id: shotId("helicopter", index),
      pitchDeg: pitchForKeyframe(framing, index, framing.basePitch),
      speedScale: 1,
      zoom:
        isIntro(index) || isOutro(index)
          ? fitZoom
          : zoomFor(
              itinerary,
              fraction,
              cursor.point[1],
              lengthMeters,
              framing.zoomBias,
              modeEyeHeightMeters.helicopter,
            ),
    };
  });

  return parsePlan("helicopter", shots, params);
};

/**
 * generateChasePlan lays the low behind-the-athlete `chase` flight: the highest
 * travelling pitch (nearly horizon-filled), a strong positive zoom bias over the
 * lowest eye of the presets (modeEyeHeightMeters.chase: the camera genuinely
 * rides just above and behind the athlete), and the tightest smoothing and
 * shortest lookahead so it banks hard into corners with action-cam energy. Its
 * pitch is slope-trimmed like smart's but gentler (half the slope, capped at
 * 12°), through the same de-pump smoothing and rate limit. Descents ACCELERATE:
 * a leg dropping at CHASE_DESCENT_FULL_SLOPE_DEG or steeper runs up to 1.5× while
 * climbs hold 1, with the flight duration invariant through the timeline's
 * normalization. It opens slightly elevated on the itinerary's fit framing, then dives
 * into the chase.
 *
 * @throws {MountayaElementsError} When the route holds a vertex whose longitude or latitude is
 * no finite number, as {@link CameraPlanGenerator} states.
 */
export const generateChasePlan: CameraPlanGenerator = (itinerary, params) => {
  refuseUnplannableRoute("generateChasePlan", itinerary);

  const framing = modeFramings.chase;
  const line = toLine(itinerary);
  const lengthMeters = routeLengthMeters(line);
  const fractions = keyframeFractions();

  const slopes = fractions.map((fraction) =>
    slopeDegAtFraction(itinerary, fraction, CHASE_SLOPE_LOOKAHEAD_METERS),
  );
  const smoothedSlopes = smoothTriTap(slopes);
  const travelPitches = limitInteriorPitchSteps(
    smoothedSlopes.map((slopeDeg) =>
      clampPitch(
        framing.basePitch -
          Math.min(CHASE_MAX_SLOPE_TRIM, Math.abs(slopeDeg) * CHASE_SLOPE_TRIM_FACTOR),
      ),
    ),
  );

  const fitZoom = routeFitZoom(line);

  const shots = fractions.map((fraction, index): CameraShot => {
    const interior = !(isIntro(index) || isOutro(index));

    return {
      at: fraction,
      bearingMode: "follow",
      holdMs: holdForKeyframe(framing, index),
      id: shotId("chase", index),
      pitchDeg: pitchForKeyframe(framing, index, travelPitches[index] ?? framing.basePitch),
      speedScale: interior ? chaseDescentSpeedScale(smoothedSlopes[index] ?? 0) : 1,
      zoom: interior
        ? zoomFor(
            itinerary,
            fraction,
            latAtFraction(line, fraction),
            lengthMeters,
            framing.zoomBias,
            modeEyeHeightMeters.chase,
          )
        : fitZoom,
    };
  });

  return parsePlan("chase", shots, params);
};

/**
 * chaseDescentSpeedScale maps a smoothed local slope to the chase mode's approach
 * speed: a descent (negative slope) accelerates linearly up to
 * 1 + CHASE_DESCENT_SPEEDUP_MAX at CHASE_DESCENT_FULL_SLOPE_DEG downhill; flat
 * ground and climbs hold exactly 1.
 */
const chaseDescentSpeedScale = (slopeDeg: number): number => {
  const descent = Math.min(1, Math.max(0, -slopeDeg) / CHASE_DESCENT_FULL_SLOPE_DEG);

  return 1 + CHASE_DESCENT_SPEEDUP_MAX * descent;
};

/**
 * generateOverviewPlan lays the cartographic `overview` reveal. The endpoints are
 * explicit near-nadir whole-itinerary frames, each held long enough for the map to
 * read (the longest intro of any mode):
 *
 * - pitch OVERVIEW_ENDPOINT_PITCH;
 * - bearing along the itinerary's overall heading (the intro as a `locked` first shot,
 *   which holds it; the outro as a `value` shot stating the same heading, since a
 *   locked shot there would hold the heading of the travelling shot before it);
 * - zoom framing OVERVIEW_FRAME_FACTOR × the farthest-vertex radius around the frame's
 *   own centre, the itinerary START for the intro and its END for the outro. That span
 *   keeps every vertex in a frame centred there, so a switchbacking climb or a loop
 *   opens at a readable map scale rather than the unrolled length's.
 *
 * The interior keyframes are a standard mid-tilt follow at the mode's eye height, so the
 * flight DIVES from the opening map into the trail over the first leg (the
 * Catmull-Rom pitch/zoom channels and the locked→follow bearing smoothstep
 * rotate it in), travels the itinerary, and pulls back out to the closing map. It is
 * the "here is the whole itinerary" bookend every itinerary-share video wants.
 *
 * @throws {MountayaElementsError} When the route holds a vertex whose longitude or latitude is
 * no finite number, as {@link CameraPlanGenerator} states.
 */
export const generateOverviewPlan: CameraPlanGenerator = (itinerary, params) => {
  refuseUnplannableRoute("generateOverviewPlan", itinerary);

  const framing = modeFramings.overview;
  const line = toLine(itinerary);
  const lengthMeters = routeLengthMeters(line);
  // Each map frame is centred on the route point at its own progress, so each reaches the
  // farthest vertex from there: the start for the opening frame, the end for the closing one.
  const introRadiusMeters = farthestVertexMeters(line, line[0]);
  const outroRadiusMeters = farthestVertexMeters(line, line[line.length - 1]);
  // Both map frames face the route's overall heading, so the flight closes on the map it
  // opened on.
  const overallHeading = normalizeBearing(routeHeadingDeg(line));

  const shots = keyframeFractions().map((fraction, index): CameraShot => {
    const endpoint = isIntro(index) || isOutro(index);
    const latitude = latAtFraction(line, fraction);

    return {
      at: fraction,
      ...(isOutro(index) ? { bearingDeg: overallHeading } : {}),
      bearingMode: isIntro(index) ? "locked" : isOutro(index) ? "value" : "follow",
      holdMs: holdForKeyframe(framing, index),
      id: shotId("overview", index),
      pitchDeg: endpoint ? OVERVIEW_ENDPOINT_PITCH : clampPitch(framing.basePitch),
      speedScale: 1,
      zoom: endpoint
        ? distanceZoom(
            (isIntro(index) ? introRadiusMeters : outroRadiusMeters) * OVERVIEW_FRAME_FACTOR,
            latitude,
          )
        : zoomFor(
            itinerary,
            fraction,
            latitude,
            lengthMeters,
            framing.zoomBias,
            modeEyeHeightMeters.overview,
          ),
    };
  });

  return parsePlan("overview", shots, params);
};

/**
 * neutralDirectorPlan seeds an empty `director` plan: no shots, just the mode and
 * the target duration. An explicit shot sequence (a control or an agent's camera
 * edits) fills it; until then the resolver falls back to a full-itinerary follow shot
 * so a preview is never blank.
 */
export const neutralDirectorPlan = (params: GeneratorParams): CameraPlan =>
  createCameraPlan({
    mode: "director",
    shots: [],
    targetDurationMs: params.targetDurationMs,
  });

/**
 * cameraPlanGenerators dispatches a non-director mode to its deterministic
 * generator. `director` is excluded because it has no generator (its plan is
 * seeded empty by {@link neutralDirectorPlan} and filled by explicit shots), so a
 * caller picking a generator handles only the modes that produce one.
 */
export const cameraPlanGenerators: Readonly<
  Record<Exclude<CameraMode, "director">, CameraPlanGenerator>
> = {
  chase: generateChasePlan,
  cinematic: generateCinematicPlan,
  drone: generateDronePlan,
  helicopter: generateHelicopterPlan,
  overview: generateOverviewPlan,
  smart: generateSmartPlan,
};

/**
 * SHORT_ROUTE_METERS is the itinerary length below which the altitude model would
 * over-zoom a tiny path; under it the distance heuristic in zoomFor governs so a
 * short itinerary is framed whole instead of magnified.
 */
const SHORT_ROUTE_METERS = 200;

/** isIntro is true for the first keyframe (the intro establishing beat). */
const isIntro = (index: number): boolean => index === 0;

/** isOutro is true for the last keyframe (the outro establishing beat). */
const isOutro = (index: number): boolean => index === KEYFRAME_COUNT - 1;

/** keyframeFractions returns the KEYFRAME_COUNT evenly-spaced progress fractions 0..1. */
const keyframeFractions = (): number[] => {
  const last = KEYFRAME_COUNT - 1;

  return Array.from({ length: KEYFRAME_COUNT }, (_unused, index) => index / last);
};

/**
 * holdForKeyframe returns the establishing-beat dwell for the endpoint keyframes
 * (the mode's intro hold at the start, its outro hold at the end), 0 for the
 * interior travelling keyframes. The hold extends the plan's wall-clock, and the
 * frame count with it (frameCountFor reads planDurationMs), so the dwell is
 * encoded at its real duration and the per-frame pose / marker / profile arrays
 * stay aligned.
 */
const holdForKeyframe = (framing: ModeFraming, index: number): number => {
  if (isIntro(index)) {
    return framing.introHoldMs;
  }

  if (isOutro(index)) {
    return framing.outroHoldMs;
  }

  return 0;
};

/**
 * pitchForKeyframe returns the pitch a keyframe frames at: the intro/outro endpoints
 * take the mode's establishing pitch (the travelling baseline plus the mode's
 * intro/outro delta, a distinct opening/closing tilt), and the interior keyframes
 * take the travelling pitch passed in (the slope-derived value for smart and chase,
 * the fixed baseline for the others). Clamped to MapLibre's tilt range.
 */
const pitchForKeyframe = (framing: ModeFraming, index: number, travelPitch: number): number => {
  if (isIntro(index)) {
    return clampPitch(framing.basePitch + framing.introPitchDelta);
  }

  if (isOutro(index)) {
    return clampPitch(framing.basePitch + framing.outroPitchDelta);
  }

  return clampPitch(travelPitch);
};

/**
 * routeFitZoom returns the zoom that frames the itinerary's whole bounding extent:
 * the same scale the wizard map shows when it opens fitted to the itinerary. Every
 * preset's establishing beats open and settle at this zoom, so pressing play
 * never jumps the scale away from the frame the user is already looking at, and
 * a switchbacking itinerary is framed by its EXTENT rather than its unrolled length
 * (which would zoom far too wide). The span runs through distanceZoom, whose
 * built-in 1.5× headroom is the fit padding. Degenerate lines (a point, empty)
 * fall back to distanceZoom's own 50 m floor.
 */
const routeFitZoom = (line: readonly LngLat[]): number => {
  let west = Number.POSITIVE_INFINITY;
  let east = Number.NEGATIVE_INFINITY;
  let south = Number.POSITIVE_INFINITY;
  let north = Number.NEGATIVE_INFINITY;
  for (const [lng, lat] of line) {
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }

  if (!Number.isFinite(west) || !Number.isFinite(south)) {
    return distanceZoom(0, 0);
  }

  const midLatitude = (south + north) / 2;
  const latSpanMeters = (north - south) * METERS_PER_DEGREE_WEB_MERCATOR;
  const lngSpanMeters =
    (east - west) * METERS_PER_DEGREE_WEB_MERCATOR * Math.cos(midLatitude * DEGREES_TO_RADIANS);

  return distanceZoom(Math.max(latSpanMeters, lngSpanMeters), midLatitude);
};

/**
 * farthestVertexMeters returns the ground distance from an origin on the itinerary to the
 * itinerary's farthest vertex (equirectangular, exact enough for framing). It is the radius a
 * frame centred on that origin must reach to keep the whole itinerary in view, the span basis
 * for the overview's endpoint zooms: measured from the start for the opening frame and from the
 * end for the closing one. A line with no origin returns 0 (distanceZoom floors the span).
 */
const farthestVertexMeters = (line: readonly LngLat[], origin: LngLat | undefined): number => {
  if (!origin) {
    return 0;
  }

  let radius = 0;
  for (const [lng, lat] of line) {
    const midLatitude = ((lat + origin[1]) / 2) * DEGREES_TO_RADIANS;
    const dLat = (lat - origin[1]) * METERS_PER_DEGREE_WEB_MERCATOR;
    const dLng = (lng - origin[0]) * METERS_PER_DEGREE_WEB_MERCATOR * Math.cos(midLatitude);
    radius = Math.max(radius, Math.hypot(dLat, dLng));
  }

  return radius;
};

/** shotId builds a stable, deterministic shot id from the mode and keyframe index. */
const shotId = (mode: CameraMode, index: number): string => `${mode}-${index}`;

/**
 * toLine copies an itinerary's line into the LngLat array the itinerary helpers take, its
 * longitudes continuous ({@link continuousLine}), so the extent a fit zoom frames and the radius
 * an overview opens on are the route's own where it crosses the antimeridian.
 */
const toLine = (itinerary: RouteGeometry): LngLat[] => continuousLine(itinerary.line);

/** latAtFraction returns the latitude on the itinerary at a progress fraction. */
const latAtFraction = (line: readonly LngLat[], fraction: number): number =>
  cursorAtFraction(line, fraction, 0).point[1];

/** normalizeBearing folds a heading into [0, 360) for the shot schema's bearing range. */
const normalizeBearing = (bearingDeg: number): number =>
  ((bearingDeg % DEGREES_PER_TURN) + DEGREES_PER_TURN) % DEGREES_PER_TURN;

/**
 * zoomFor returns the keyframe zoom at an itinerary progress: the camera sits the
 * mode's eye height above the itinerary-surface elevation there and that altitude is
 * converted to a zoom via the perspective model, then nudged by the keyframe's
 * bias (the mode's travelling bias, widened further on the intro/outro beats). A
 * very short itinerary (or one with no usable elevation) falls back to a distance
 * heuristic that frames the whole path, so the camera never magnifies a tiny line
 * or collapses on a 2D itinerary.
 */
const zoomFor = (
  itinerary: RouteGeometry,
  fraction: number,
  latitude: number,
  lengthMeters: number,
  zoomBias: number,
  eyeHeightMeters: number,
): number => {
  const surface = elevationAtFraction(itinerary, fraction);
  if (surface !== null && lengthMeters >= SHORT_ROUTE_METERS) {
    return clampZoom(altitudeToZoom(surface + eyeHeightMeters, latitude) + zoomBias);
  }

  return clampZoom(distanceZoom(lengthMeters, latitude) + zoomBias);
};

/**
 * ROUTE_FRAME_PX is the screen width, in CSS pixels, distanceZoom frames an itinerary's span
 * across: one 512-pixel world tile and half as much again, roughly a viewport's width, so the
 * frame leaves headroom around the line.
 */
const ROUTE_FRAME_PX = 768;

/**
 * distanceZoom estimates a zoom that frames an itinerary of the given length when no
 * elevation is available: the zoom at which {@link ROUTE_FRAME_PX} pixels span the itinerary
 * length at that latitude, so a long itinerary zooms out and a short one in. The ground a
 * pixel spans is `groundMetersPerPixel`'s, halving with every zoom level. The overview
 * endpoints also frame with it directly (over a widened span), since a whole-itinerary map
 * frame is a span problem, not an altitude one.
 */
const distanceZoom = (lengthMeters: number, latitude: number): number => {
  const span = Math.max(lengthMeters, 50);
  const z = Math.log2((groundMetersPerPixel(0, latitude) * ROUTE_FRAME_PX) / span);

  return clampZoom(z);
};

/**
 * parsePlan assembles the generated shots into a CameraPlan, applying the defaults.
 *
 * Named for the shape a caller expects rather than for what it does: it validates nothing.
 * The generator calling it built these shots, so there is no boundary here to check, only
 * defaults to fill.
 */
const parsePlan = (
  mode: CameraMode,
  shots: readonly CameraShot[],
  params: GeneratorParams,
): CameraPlan =>
  createCameraPlan({ mode, shots: [...shots], targetDurationMs: params.targetDurationMs });
