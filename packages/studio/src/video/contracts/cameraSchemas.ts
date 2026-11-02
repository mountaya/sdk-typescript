import * as z from "zod";

import type { ProfileSource, SegmentSpan } from "@mountaya/elements/camera";
import {
  BITRATE_MBPS_MAX,
  BITRATE_MBPS_MIN,
  CAMERA_ASPECTS,
  CAMERA_BEARING_MODES,
  CAMERA_FPS,
  CAMERA_MODES,
  CAMERA_OUTPUT_FORMATS,
  CAMERA_RESOLUTIONS,
  type CameraOutput,
  type CameraPlan,
  type CameraShot,
  DEFAULT_TARGET_DURATION_MS,
  defaultCameraOutput,
  defaultCameraShot,
  PROFILE_DESIGNS,
  QUALITY_TIERS,
  type RouteGeometry,
  VIDEO_PRESETS_AVAILABLE,
} from "@mountaya/elements/camera";
import { SEGMENT_MIN_VIAS } from "@mountaya/elements/geo";
import type { InfoBand } from "@mountaya/elements/profile";
import { DEGREES_PER_TURN } from "@mountaya/elements/units";

import { CAMERA_PITCH_MAX } from "../../search/rules/params.js";
import { routeProfilePointSchema } from "./profileSchemas.js";

/**
 * The camera plan as the boundary validates it.
 *
 * Every vocabulary here is `z.enum(TUPLE)` over a tuple declared in
 * `@mountaya/elements/camera`, and every object schema is pinned to the interface declared
 * beside it with `satisfies`. Neither the names nor the shapes are stated twice: what IS stated
 * here, and can only be stated here, is the BOUNDS: a shot's progress in `0..1`, a pitch under
 * MapLibre's 85° ceiling, a flight between twenty seconds and two minutes. A type cannot say
 * those, and a plan that arrives from a generator, a control or an agent has to be held to them.
 *
 * The defaults live here too, for the same reason: a default is what an absent field BECOMES at
 * a boundary, which is a parsing decision rather than a fact about the shape.
 */

/** SHOT_HOLD_MAX_MS is the longest a shot holds the camera still, in milliseconds. */
const SHOT_HOLD_MAX_MS = 10_000;

/**
 * SHOT_SPEED_SCALE_MIN is the slowest a shot paces the flight past it, as a share of the plan's
 * own pace.
 */
const SHOT_SPEED_SCALE_MIN = 0.1;

/**
 * SHOT_SPEED_SCALE_MAX is the fastest a shot paces the flight past it, as a multiple of the
 * plan's own pace.
 */
const SHOT_SPEED_SCALE_MAX = 10;

/** SHOT_ZOOM_MAX is the closest zoom a shot frames at. */
const SHOT_ZOOM_MAX = 22;

/** TARGET_DURATION_MIN_MS is the shortest flight a plan targets, in milliseconds. */
const TARGET_DURATION_MIN_MS = 20_000;

/** TARGET_DURATION_MAX_MS is the longest flight a plan targets, in milliseconds. */
const TARGET_DURATION_MAX_MS = 120_000;

/** cameraBearingModeSchema validates how a shot chooses its heading. */
export const cameraBearingModeSchema = z.enum(CAMERA_BEARING_MODES);

/** cameraModeSchema validates the camera direction a plan is authored in. */
export const cameraModeSchema = z.enum(CAMERA_MODES);

/** cameraOutputFormatSchema validates the encoder container/codec a recording targets. */
export const cameraOutputFormatSchema = z.enum(CAMERA_OUTPUT_FORMATS);

/** cameraResolutionSchema validates the recording's vertical resolution. */
export const cameraResolutionSchema = z.enum(CAMERA_RESOLUTIONS);

/**
 * cameraFpsSchema validates the recording frame rate against the rates the encoder supports.
 *
 * `z.literal(TUPLE)` rather than `z.enum(TUPLE)` because the vocabulary is NUMERIC, and zod's
 * enum is for string members. It reads the same tuple every other vocabulary here reads, which
 * is the point: the frame rate the picker offers, the value the track resolver divides by, and
 * the set this rejects outside of are one list.
 */
export const cameraFpsSchema = z.literal(CAMERA_FPS);

/** cameraAspectSchema validates the frame shape a recording is composed for. */
const cameraAspectSchema = z.enum(CAMERA_ASPECTS);

/** videoPresetSchema validates the framing preset the wizard's first choice applies. */
export const videoPresetSchema = z.enum(VIDEO_PRESETS_AVAILABLE);

/** qualitySchema validates the encoder quality tier the Custom matrix exposes. */
export const qualitySchema = z.enum(QUALITY_TIERS);

/**
 * cameraShotBaseSchema is the no-default field definition for one keyframe.
 *
 * It carries the same shape, bounds and enums as {@link cameraShotSchema} but leaves
 * `bearingMode`, `holdMs` and `speedScale` without their `.default()`, so an absent key parses as
 * undefined rather than as the default value. It is the source the defaulted schema extends, and
 * the base a partial edit input wraps, so a single-field edit carries only that field, never
 * silently restating the defaults over the shot it merges into.
 *
 * A heading is bounded by one full turn, `DEGREES_PER_TURN` from `@mountaya/elements/units`, the
 * declaration a heading field reads its bound from too. A pitch is bounded by
 * `CAMERA_PITCH_MAX`, the steepest tilt the studio's other camera bounds state. Every other
 * bound is a constant of this module, written once.
 */
export const cameraShotBaseSchema = z.object({
  at: z.number().min(0).max(1),
  bearingDeg: z.number().min(0).max(DEGREES_PER_TURN).optional(),
  bearingMode: cameraBearingModeSchema,
  holdMs: z.number().min(0).max(SHOT_HOLD_MAX_MS),
  id: z.string(),
  pitchDeg: z.number().min(0).max(CAMERA_PITCH_MAX),
  speedScale: z.number().min(SHOT_SPEED_SCALE_MIN).max(SHOT_SPEED_SCALE_MAX),
  zoom: z.number().min(0).max(SHOT_ZOOM_MAX),
});

/**
 * cameraShotSchema is {@link cameraShotBaseSchema} with the optional fields given defaults. The
 * hold and the pace keep the base's bounds: each is the base's own member with a default.
 */
export const cameraShotSchema = cameraShotBaseSchema.extend({
  bearingMode: cameraBearingModeSchema.default(defaultCameraShot.bearingMode),
  holdMs: cameraShotBaseSchema.shape.holdMs.default(defaultCameraShot.holdMs),
  speedScale: cameraShotBaseSchema.shape.speedScale.default(defaultCameraShot.speedScale),
}) satisfies z.ZodType<CameraShot>;

/**
 * cameraOutputBaseSchema is the no-default field definition for the encoder configuration.
 *
 * The bitrate bounds are read from the preset table rather than restated, so the ceiling is
 * `bitrateForOutput`'s own top tier (2160p/60/high) by construction rather than by two numbers
 * happening to agree.
 */
export const cameraOutputBaseSchema = z.object({
  aspect: cameraAspectSchema,
  bitrateMbps: z.number().min(BITRATE_MBPS_MIN).max(BITRATE_MBPS_MAX).optional(),
  format: cameraOutputFormatSchema,
  fps: cameraFpsSchema,
  preset: videoPresetSchema,
  quality: qualitySchema,
  resolution: cameraResolutionSchema,
});

/**
 * cameraOutputSchema is {@link cameraOutputBaseSchema} with every field defaulted, so a plan
 * parses from an empty object.
 *
 * Every default is READ from `defaultCameraOutput` rather than restated. The values are the
 * same ones `createCameraPlan` fills in process, so a plan built by a generator and the same plan
 * round-tripped through this parse cannot disagree. A disagreement would show up as a
 * recording framed differently from its preview, with nothing throwing anywhere.
 */
export const cameraOutputSchema = cameraOutputBaseSchema.extend({
  aspect: cameraAspectSchema.default(defaultCameraOutput.aspect),
  format: cameraOutputFormatSchema.default(defaultCameraOutput.format),
  fps: cameraFpsSchema.default(defaultCameraOutput.fps),
  preset: videoPresetSchema.default(defaultCameraOutput.preset),
  quality: qualitySchema.default(defaultCameraOutput.quality),
  resolution: cameraResolutionSchema.default(defaultCameraOutput.resolution),
}) satisfies z.ZodType<CameraOutput>;

/**
 * cameraPlanSchema validates the whole artifact a recording is built from.
 *
 * `shots` is kept sorted ascending by `at` as an invariant (`insertShotSorted` is what maintains
 * it), so the resolver can walk the list without sorting it again per frame.
 */
export const cameraPlanSchema = z.object({
  mode: cameraModeSchema,
  output: cameraOutputSchema.default(() => cameraOutputSchema.parse({})),
  shots: z.array(cameraShotSchema).default([]),
  targetDurationMs: z
    .number()
    .min(TARGET_DURATION_MIN_MS)
    .max(TARGET_DURATION_MAX_MS)
    .default(DEFAULT_TARGET_DURATION_MS),
  version: z.literal(1).default(1),
}) satisfies z.ZodType<CameraPlan>;

/**
 * cameraPlanBaseSchema is the no-default definition of a whole plan: {@link cameraPlanSchema}
 * with its output and its shots read through their own base schemas, and its duration and its
 * version without their `.default()`.
 *
 * It states a plan where nothing parses one. `studio.video.plan.get` answers the plan the wizard
 * holds, every member present, and a tool's `output` carries no default, since the bus parses no
 * answer. It is derived from the defaulted schema and restates no bound of it.
 */
export const cameraPlanBaseSchema = cameraPlanSchema.extend({
  output: cameraOutputBaseSchema,
  shots: z.array(cameraShotBaseSchema),
  targetDurationMs: cameraPlanSchema.shape.targetDurationMs.unwrap(),
  version: cameraPlanSchema.shape.version.unwrap(),
}) satisfies z.ZodType<CameraPlan>;

/**
 * routeGeometrySchema validates the flattened path a plan resolves against.
 *
 * The floor on the line is the bound a type cannot carry: it rejects a degenerate
 * single-point itinerary at the boundary, where a flight with no direction would otherwise
 * reach the resolver. It is `SEGMENT_MIN_VIAS` of `@mountaya/elements/geo`, the two points a
 * line needs, which a freehand segment's line is held to as well.
 *
 * `jumps` crosses the boundary as the route states it: the vertex each line after the first
 * starts on, where the route was flattened from several lines. The overlay reads each frame's
 * distance with those legs left out, so a boundary that dropped the member would charge every
 * jump as ground covered and slide the readout off its curve. An entry is any number, because
 * `RouteGeometry` reads one that names no leg of the line as no jump.
 */
export const routeGeometrySchema = z.object({
  elevations: z.array(z.number()).optional(),
  jumps: z.array(z.number()).optional(),
  line: z.array(z.tuple([z.number(), z.number()])).min(SEGMENT_MIN_VIAS),
}) satisfies z.ZodType<RouteGeometry>;

/**
 * profileDesignSchema validates the live profile overlay design a recording carries.
 */
export const profileDesignSchema = z.enum(PROFILE_DESIGNS);

/**
 * infoBandStringSchema validates one categorical analysis band on the distance axis (a surface
 * or way-type stretch), mirroring `InfoBand<string>`.
 */
const infoBandStringSchema = z.object({
  endKm: z.number(),
  startKm: z.number(),
  value: z.string(),
}) satisfies z.ZodType<InfoBand<string>>;

/** infoBandNumberSchema is the numeric-band counterpart, a slope-angle stretch. */
const infoBandNumberSchema = z.object({
  endKm: z.number(),
  startKm: z.number(),
  value: z.number(),
}) satisfies z.ZodType<InfoBand<number>>;

/** segmentSpanSchema validates one segment's stretch on the cumulative distance axis. */
export const segmentSpanSchema = z.object({
  endKm: z.number(),
  name: z.string(),
  speed: z.number().nullable(),
  startKm: z.number(),
}) satisfies z.ZodType<SegmentSpan>;

/**
 * profileSourceSchema validates the plan-independent analysis the overlay samples per frame.
 *
 * It crosses the `studio.video.route.set` boundary into the store, which is the one place it is not
 * trusted; the resolver that reads it sixty times a second takes the parsed value.
 */
export const profileSourceSchema = z.object({
  elevationPoints: z.array(routeProfilePointSchema),
  segmentSpans: z.array(segmentSpanSchema),
  slopeBands: z.array(infoBandNumberSchema),
  surfaceBands: z.array(infoBandStringSchema),
  waytypeBands: z.array(infoBandStringSchema),
}) satisfies z.ZodType<ProfileSource>;
