/**
 * The video wizard: framing a fly-through, previewing it, and recording it.
 *
 * One namespace per module, assembled in `studioToolContracts` (`bus/contracts/studioTools.ts`).
 * The split is not filing: a namespace is the unit a consumer adopts and the unit a reviewer
 * reads, and a single table of every verb in the studio is neither.
 *
 * The flight is resolved against a route the caller SUPPLIES. `studio.video.open` names an
 * itinerary and `studio.video.route.set` hands over the flattened geometry once its detail
 * loads; nothing here reads the studio's active itinerary. That is what lets a list row export
 * an itinerary other than the one on screen, and it is why a freshly opened wizard has a plan
 * with no shots until the route arrives.
 *
 * Every verb is `authenticated`, and each handler also asks the viewer seam for an entitlement:
 * `video-export` for the wizard, the framing presets, the overlay and the transport, and
 * `video-organization-modes` for the director's explicit shot sequence (`mode.set` to `director`,
 * `shot.*`, `orbit`) and the field-by-field encoder matrix behind `output.set`. A viewer without
 * the entitlement is refused with `upgrade-required`. A video belongs to an organization, so no
 * video is made of a personal itinerary: `open` refuses an itinerary the session knows to be
 * personal with `forbidden`, and every verb that configures, runs or hands over the video refuses
 * one again, since the itinerary's record can land after the open. Each states the refusal as its
 * `precondition`. Closing, cancelling, pausing, stopping, stepping, reading the plan and feeding
 * the route (`route.set`) stay open, so a wizard over such an itinerary can always be left.
 *
 * `preset.set` and `output.set` are not two spellings of one thing. A preset stamps one of the
 * platform-true templates over the encoder output; `output.set` names the fields. The
 * same distinction runs through the camera: a preset `mode.set` regenerates the whole plan from
 * the route, while `director` seeds an empty one for the shot verbs to fill.
 */

import * as z from "zod";

import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import {
  languageSchema,
  unitLengthSchema,
  unitPaceSchema,
  unitSlopeSchema,
} from "../../search/rules/params.js";
import { videoExportSchema } from "../stores/videoExport.js";
import {
  cameraModeSchema,
  cameraOutputBaseSchema,
  cameraPlanBaseSchema,
  cameraPlanSchema,
  cameraShotBaseSchema,
  cameraShotSchema,
  profileDesignSchema,
  profileSourceSchema,
  routeGeometrySchema,
} from "./cameraSchemas.js";

/**
 * The members of a camera shot the director's verbs take: a progress, a hold, a pitch and a
 * zoom, each with the bounds {@link cameraShotBaseSchema} declares.
 *
 * Read from the shot's schema, the one declaration of each bound, so a verb that frames the
 * camera refuses exactly what the plan it writes into refuses.
 */
const {
  at: shotAtSchema,
  holdMs: shotHoldMsSchema,
  pitchDeg: shotPitchDegSchema,
  zoom: shotZoomSchema,
} = cameraShotBaseSchema.shape;

/** ORBIT_TURNS_MAX is the most full rotations one orbit sweeps. */
const ORBIT_TURNS_MAX = 4;

/** ORBIT_DWELL_DEFAULT_MS is how long an orbit's sweep spans when the call names no dwell. */
const ORBIT_DWELL_DEFAULT_MS = 4_000;

/**
 * studioVideoOpenInput validates the itinerary the video export wizard opens for,
 * plus an optional segment to narrow the flight to one segment (absent/null = the
 * whole itinerary). An itinerary row passes only the id; a segment row passes the
 * segment id so the same wizard records a single segment.
 */
export const studioVideoOpenInput = z.object({
  itineraryId: z.string(),
  segmentId: z.string().nullable().optional(),
});

/**
 * StudioVideoOpenInput is the validated video-wizard open payload, derived from
 * studioVideoOpenInput.
 */
export type StudioVideoOpenInput = z.infer<typeof studioVideoOpenInput>;

/**
 * studioVideoRouteSetInput validates what the open wizard's Camera Plan resolves against.
 *
 * - `route`: the flattened route, null until the wizard's itinerary detail loads and the route
 *   is computed.
 * - `profileSource` (optional): the plan-independent source the live profile overlay resolves
 *   per-frame samples from; null when the route is null, absent when the caller computes no
 *   overlay source.
 * - `activityGlyphUrl` (optional): the resolved silhouette URL for the itinerary's activity
 *   that the moving focus dot masks; null when the itinerary carries no activity, absent when
 *   the caller resolves no glyph.
 *
 * The wizard fetches its exported itinerary by id, computes the three from its segments and
 * activity, and dispatches them together, so the route, the overlay source and the marker glyph
 * are decoupled from the studio's active itinerary. The two optional members let a route-only
 * dispatch validate. Reusing routeGeometrySchema and profileSourceSchema keeps the accepted
 * shapes in lockstep with what the resolvers consume; the glyph is a plain URL string, so no
 * host asset or ActivitySlug crosses into the studio's state.
 */
export const studioVideoRouteSetInput = z.object({
  activityGlyphUrl: z.string().nullable().optional(),
  profileSource: profileSourceSchema.nullable().optional(),
  route: routeGeometrySchema.nullable(),
});

/**
 * StudioVideoRouteSetInput is the validated route-set payload, derived from
 * studioVideoRouteSetInput.
 */
export type StudioVideoRouteSetInput = z.infer<typeof studioVideoRouteSetInput>;

/** studioVideoCloseInput takes no fields: closing the wizard clears its slot. */
export const studioVideoCloseInput = z.object({});

/**
 * studioVideoStepSetInput validates the wizard step to switch to: the format
 * picker, the profile-overlay step, the camera/preview step, or the review/record
 * step. The steps are the ones `videoExportSchema` declares for the wizard's own state, read
 * from it, so the bus rejects at the boundary exactly the step the store would not hold.
 */
export const studioVideoStepSetInput = z.object({
  step: videoExportSchema.shape.step,
});

/**
 * StudioVideoStepSetInput is the validated wizard-step payload, derived from
 * studioVideoStepSetInput.
 */
export type StudioVideoStepSetInput = z.infer<typeof studioVideoStepSetInput>;

/**
 * studioVideoModeSetInput validates the camera mode to author the plan in: a
 * preset (any mode but `director`) regenerates the plan deterministically, while
 * `director` seeds a neutral empty plan an explicit shot sequence fills. Reusing
 * cameraModeSchema keeps the accepted vocabulary in lockstep with the plan.
 */
export const studioVideoModeSetInput = z.object({
  mode: cameraModeSchema,
});

/**
 * StudioVideoModeSetInput is the validated mode-set payload, derived from
 * studioVideoModeSetInput.
 */
export type StudioVideoModeSetInput = z.infer<typeof studioVideoModeSetInput>;

/**
 * studioVideoDurationSetInput validates the whole flight's target wall-clock
 * length in milliseconds (20..120 s), so an out-of-range duration is rejected at the
 * boundary: a value below the floor no UI path emits but an agent dispatch could.
 *
 * The window is `cameraPlanSchema`'s own `targetDurationMs`, read without the default the
 * plan gives a missing one, since the verb that sets a duration takes one.
 */
export const studioVideoDurationSetInput = z.object({
  targetDurationMs: cameraPlanSchema.shape.targetDurationMs.unwrap(),
});

/**
 * StudioVideoDurationSetInput is the validated duration-set payload, derived from
 * studioVideoDurationSetInput.
 */
export type StudioVideoDurationSetInput = z.infer<typeof studioVideoDurationSetInput>;

/**
 * studioVideoOutputSetInput validates a partial encoder-output reconfiguration:
 * any subset of the output fields (format, resolution, fps, aspect, bitrate). It
 * is cameraOutputBaseSchema (the no-default field set) made partial so a caller
 * updates one field (the aspect, say) without restating the rest, and an absent
 * field stays absent rather than parsing to a default. The handler merges only the
 * present fields over the plan's current output, so a single-field update never
 * resets its siblings. At least one field is required so an empty update is
 * rejected. The base must carry no field-level defaults: a `.default()` would
 * survive `.partial()` and pre-fill every key, making this refinement inert and
 * the merge a full-output reset.
 */
export const studioVideoOutputSetInput = cameraOutputBaseSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "output.set requires at least one field",
  });

/**
 * StudioVideoOutputSetInput is the validated partial output payload, derived from
 * studioVideoOutputSetInput.
 */
export type StudioVideoOutputSetInput = z.infer<typeof studioVideoOutputSetInput>;

/**
 * studioVideoPresetSetInput validates the ready-made framing preset to apply:
 * `vertical`, `widescreen`, or `square`, the platform-true templates. The `custom`
 * member of the preset enum is not a template, so it is excluded here: the custom path is
 * `studio.video.output.set`, gated on the `video-organization-modes` entitlement, not a preset
 * stamp. The handler spreads the chosen videoPresets template over the plan's output and stamps
 * the preset name.
 */
export const studioVideoPresetSetInput = z.object({
  preset: z.enum(["vertical", "widescreen", "square"]),
});

/**
 * StudioVideoPresetSetInput is the validated preset-set payload, derived from
 * studioVideoPresetSetInput.
 */
export type StudioVideoPresetSetInput = z.infer<typeof studioVideoPresetSetInput>;

/**
 * studioVideoProfileToggleInput validates the live profile overlay enable flag: whether the
 * Tour-de-France-style data overlay is composited into the preview and the recording. Shared
 * with the profile-toggle tool so the bus drives the same flip for a human click and an agent
 * call.
 */
export const studioVideoProfileToggleInput = z.object({
  enabled: z.boolean(),
});

/**
 * StudioVideoProfileToggleInput is the validated profile-toggle payload, derived
 * from studioVideoProfileToggleInput.
 */
export type StudioVideoProfileToggleInput = z.infer<typeof studioVideoProfileToggleInput>;

/**
 * studioVideoProfileDesignSetInput validates the live profile overlay design to
 * switch to: `graph` (elevation curve), `strip` (compact band) or `minimal` (a single
 * pill). Reusing profileDesignSchema keeps the accepted vocabulary in lockstep with the
 * overlay renderer registry.
 */
export const studioVideoProfileDesignSetInput = z.object({
  design: profileDesignSchema,
});

/**
 * StudioVideoProfileDesignSetInput is the validated profile-design payload, derived
 * from studioVideoProfileDesignSetInput.
 */
export type StudioVideoProfileDesignSetInput = z.infer<typeof studioVideoProfileDesignSetInput>;

/**
 * studioVideoProfileUnitsSetInput validates the video-scoped units the profile
 * overlay formats with: the `length` unit (metric/imperial), the `pace` form
 * (per-time/per-distance) and the `slope` unit (degrees/percentage). `pace` is here
 * because the overlay states a travel rate in its readout, so the export inherits the
 * same choice between a speed and its reciprocal that the studio offers. These are
 * local to the export (they never touch the global preferences or the map), so the
 * overlay reads them straight into the param-based formatters. Reusing the domain unit
 * schemas keeps the values as the shared domain types, never free strings.
 */
export const studioVideoProfileUnitsSetInput = z.object({
  length: unitLengthSchema,
  pace: unitPaceSchema,
  slope: unitSlopeSchema,
});

/**
 * StudioVideoProfileUnitsSetInput is the validated profile-units payload, derived
 * from studioVideoProfileUnitsSetInput.
 */
export type StudioVideoProfileUnitsSetInput = z.infer<typeof studioVideoProfileUnitsSetInput>;

/**
 * studioVideoProfileLanguageSetInput validates the video-scoped language the
 * profile overlay localizes its labels in. Like the units, it is local to the
 * export and reused as the domain Language type via languageSchema rather than a
 * free string.
 */
export const studioVideoProfileLanguageSetInput = z.object({
  language: languageSchema,
});

/**
 * StudioVideoProfileLanguageSetInput is the validated profile-language payload,
 * derived from studioVideoProfileLanguageSetInput.
 */
export type StudioVideoProfileLanguageSetInput = z.infer<typeof studioVideoProfileLanguageSetInput>;

/**
 * studioVideoShotAddInput validates a new keyframe added to the plan: every
 * cameraShot field except `id` (the tool mints a stable id). The schema's bounds
 * and defaults apply, so a sparse `{ at, pitchDeg, zoom }` parses with `follow`
 * bearing, no hold, and unit speed.
 */
export const studioVideoShotAddInput = cameraShotSchema.omit({ id: true });

/**
 * StudioVideoShotAddInput is the validated shot-add payload, derived from
 * studioVideoShotAddInput.
 */
export type StudioVideoShotAddInput = z.infer<typeof studioVideoShotAddInput>;

/**
 * studioVideoShotSetInput validates an edit to one existing keyframe: the `id` of
 * the shot to change plus any subset of its editable fields. The fields are the
 * cameraShotBaseSchema fields (the no-default set, sans id) made optional, so a
 * caller nudges one property (the pitch, the hold) without restating the shot, and
 * an absent field stays absent rather than parsing to a default. The handler
 * merges only the present fields over the matching shot and re-sorts if `at`
 * moved, so a single-field edit never resets its siblings. At least one editable
 * field is required. The base must carry no field-level defaults: a `.default()`
 * would survive `.partial()` and pre-fill the non-id keys, making this refinement
 * inert and an id-only edit a silent reset of bearingMode, holdMs, and speedScale.
 */
export const studioVideoShotSetInput = cameraShotBaseSchema
  .omit({ id: true })
  .partial()
  .extend({ id: z.string() })
  .refine((value) => Object.keys(value).some((key) => key !== "id"), {
    message: "shot.set requires at least one field to change",
  });

/**
 * StudioVideoShotSetInput is the validated shot-edit payload, derived from
 * studioVideoShotSetInput.
 */
export type StudioVideoShotSetInput = z.infer<typeof studioVideoShotSetInput>;

/** studioVideoShotRemoveInput validates the id of the keyframe to remove. */
export const studioVideoShotRemoveInput = z.object({
  id: z.string(),
});

/**
 * StudioVideoShotRemoveInput is the validated shot-remove payload, derived from
 * studioVideoShotRemoveInput.
 */
export type StudioVideoShotRemoveInput = z.infer<typeof studioVideoShotRemoveInput>;

/**
 * studioVideoShotAddHoldInput validates a hold beat added to the plan: a keyframe
 * at progress `at` that dwells for `holdMs` while framing the itinerary with the given
 * `pitchDeg`/`zoom`. It is the director's "pause here" verb, distinct from a
 * travelling shot: the camera parks at the point for the dwell. The bounds match
 * cameraShotSchema's so an out-of-range hold or framing is rejected.
 */
export const studioVideoShotAddHoldInput = z.object({
  at: shotAtSchema,
  holdMs: shotHoldMsSchema,
  pitchDeg: shotPitchDegSchema,
  zoom: shotZoomSchema,
});

/**
 * StudioVideoShotAddHoldInput is the validated hold-beat payload, derived from
 * studioVideoShotAddHoldInput.
 */
export type StudioVideoShotAddHoldInput = z.infer<typeof studioVideoShotAddHoldInput>;

/**
 * studioVideoOrbitInput validates an orbit around the point at progress `at`: the
 * camera parks there and sweeps its heading through `turns` full rotations (1..4,
 * default 1) over a short progress window, framing with the given `pitchDeg` and
 * `zoom`, `clockwise` choosing the direction (default true), and `dwellMs` the
 * total time the sweep spans (the orbit's hold budget). It is the director's
 * "circle this spot" verb: the tool expands it into a run of explicit
 * fixed-bearing keyframes the resolver sweeps between.
 */
export const studioVideoOrbitInput = z.object({
  at: shotAtSchema,
  clockwise: z.boolean().default(true),
  dwellMs: shotHoldMsSchema.default(ORBIT_DWELL_DEFAULT_MS),
  pitchDeg: shotPitchDegSchema,
  turns: z.number().int().min(1).max(ORBIT_TURNS_MAX).default(1),
  zoom: shotZoomSchema,
});

/**
 * StudioVideoOrbitInput is the validated orbit payload, derived from
 * studioVideoOrbitInput.
 */
export type StudioVideoOrbitInput = z.infer<typeof studioVideoOrbitInput>;

/** studioVideoPlanGetInput takes no fields: it reads the current plan. */
export const studioVideoPlanGetInput = z.object({});

/** studioVideoPreviewSeekInput validates the progress fraction (0..1) to seek the preview to. */
export const studioVideoPreviewSeekInput = z.object({
  fraction: z.number().min(0).max(1),
});

/**
 * StudioVideoPreviewSeekInput is the validated preview-seek payload, derived from
 * studioVideoPreviewSeekInput.
 */
export type StudioVideoPreviewSeekInput = z.infer<typeof studioVideoPreviewSeekInput>;

/**
 * studioVideoControlInput is the empty input shared by the parameterless
 * preview/record control tools (preview start/play/pause/stop, record, cancel,
 * download): they act on the open wizard's plan and the run singleton, carrying
 * no payload of their own.
 */
export const studioVideoControlInput = z.object({});

/**
 * addedShotSchema is what the two verbs that mint a keyframe answer: the `id` the plan holds it
 * under, which is the id `studio.video.shot.set` and `studio.video.shot.remove` take.
 */
const addedShotSchema = z.strictObject({ id: cameraShotBaseSchema.shape.id });

/** heldPlanSchema is what `studio.video.plan.get` answers: the plan the open wizard holds. */
const heldPlanSchema = z.strictObject({ plan: cameraPlanBaseSchema });

/**
 * previewSeekSchema is what `studio.video.preview.seek` answers: whether the seek parked the
 * preview on its frame.
 *
 * `parked` is false for a seek a newer command overtook while it warmed. That seek moved
 * nothing, so a caller that pauses after a seek pauses only where it reads true.
 */
const previewSeekSchema = z.strictObject({ parked: z.boolean() });

/** Every `studio.video` verb a consumer can drive, keyed by the name the bus dispatches. */
export const videoToolContracts = {
  "studio.video.cancel": {
    capability: "authenticated",
    description:
      "Cancel the video recording in progress, or stop the live video preview flight in progress.",
    input: studioVideoControlInput,
    output: toolNoDataSchema,
  },
  "studio.video.close": {
    capability: "authenticated",
    description: "Close the export-as-video wizard, stopping any preview or recording in progress.",
    input: studioVideoCloseInput,
    output: toolNoDataSchema,
  },
  "studio.video.download": {
    capability: "authenticated",
    description:
      "Download the recorded video file. Refused while the wizard's itinerary is personal.",
    input: studioVideoControlInput,
    output: toolNoDataSchema,
  },
  "studio.video.duration.set": {
    capability: "authenticated",
    description:
      "Set the total length of the video flight in milliseconds. Refused while the wizard's itinerary is personal.",
    input: studioVideoDurationSetInput,
    output: toolNoDataSchema,
  },
  "studio.video.mode.set": {
    capability: "authenticated",
    description:
      "Set the video camera mode: a Smart/Cinematic/Drone/Helicopter/Chase/Overview preset regenerates the plan; Director seeds an empty plan for an explicit shot sequence. Refused while the wizard's itinerary is personal.",
    input: studioVideoModeSetInput,
    output: toolNoDataSchema,
  },
  "studio.video.open": {
    capability: "authenticated",
    description:
      "Open the export-as-video wizard for an itinerary (optionally limited to a single segment), seeded with the Smart camera preset. Refused for a personal itinerary: only an organization's itineraries can be made into a video.",
    input: studioVideoOpenInput,
    output: toolNoDataSchema,
  },
  "studio.video.orbit": {
    capability: "authenticated",
    description:
      "Add an orbit to the video plan: hold at a point and sweep the heading around it. Refused while the wizard's itinerary is personal.",
    input: studioVideoOrbitInput,
    output: toolNoDataSchema,
  },
  "studio.video.output.set": {
    capability: "authenticated",
    description:
      "Reconfigure the video encoder output (format, resolution, fps, aspect, or bitrate). Refused while the wizard's itinerary is personal.",
    input: studioVideoOutputSetInput,
    output: toolNoDataSchema,
  },
  "studio.video.plan.get": {
    capability: "authenticated",
    description: "Read the current camera plan of the open video export wizard.",
    input: studioVideoPlanGetInput,
    output: heldPlanSchema,
  },
  "studio.video.preset.set": {
    capability: "authenticated",
    description:
      "Apply a ready-made video preset (Vertical 9:16, Widescreen 16:9, or Square 1:1) to the encoder output. Refused while the wizard's itinerary is personal.",
    input: studioVideoPresetSetInput,
    output: toolNoDataSchema,
  },
  "studio.video.preview.pause": {
    capability: "authenticated",
    description: "Pause the live video preview flight.",
    input: studioVideoControlInput,
    output: toolNoDataSchema,
  },
  "studio.video.preview.play": {
    capability: "authenticated",
    description:
      "Resume the paused video preview flight, fly on from the frame a seek parked the camera on, or fly from the first frame when there is neither. Refused while the wizard's itinerary is personal.",
    input: studioVideoControlInput,
    output: toolNoDataSchema,
  },
  "studio.video.preview.seek": {
    capability: "authenticated",
    description:
      "Seek the video preview to a progress fraction (0..1) along the flight: the camera is parked on that frame and the wizard's status reads `parked` at the fraction, with nothing flying. A flight in the air is stopped first. Answers `parked`: false when a newer preview, recording or seek took the camera before this one parked. Refused while the wizard's itinerary is personal.",
    input: studioVideoPreviewSeekInput,
    output: previewSeekSchema,
  },
  "studio.video.preview.start": {
    capability: "authenticated",
    description:
      "Start a live preview flight of the current video plan on the wizard map. Refused while the wizard's itinerary is personal.",
    input: studioVideoControlInput,
    output: toolNoDataSchema,
  },
  "studio.video.preview.stop": {
    capability: "authenticated",
    description: "Stop the live video preview flight and reset it.",
    input: studioVideoControlInput,
    output: toolNoDataSchema,
  },
  "studio.video.profile.design.set": {
    capability: "authenticated",
    description:
      "Set the live profile overlay design: the full elevation graph, a compact stats strip, or a minimal distance chip. Refused while the wizard's itinerary is personal.",
    input: studioVideoProfileDesignSetInput,
    output: toolNoDataSchema,
  },
  "studio.video.profile.language.set": {
    capability: "authenticated",
    description:
      "Set the video-scoped language the profile overlay localizes its labels in. Refused while the wizard's itinerary is personal.",
    input: studioVideoProfileLanguageSetInput,
    output: toolNoDataSchema,
  },
  "studio.video.profile.toggle": {
    capability: "authenticated",
    description:
      "Toggle the live profile-details overlay on the video preview and recording. Refused while the wizard's itinerary is personal.",
    input: studioVideoProfileToggleInput,
    output: toolNoDataSchema,
  },
  "studio.video.profile.units.set": {
    capability: "authenticated",
    description:
      "Set the video-scoped units the profile overlay formats with: the length system, the travel-rate form (a speed or its reciprocal) and the slope unit. Refused while the wizard's itinerary is personal.",
    input: studioVideoProfileUnitsSetInput,
    output: toolNoDataSchema,
  },
  "studio.video.record": {
    capability: "authenticated",
    description:
      "Record and encode the current video plan into a downloadable video file. Returns `canceled` when a cancel, a close or a newer recording ended the run before it produced a file, and `conflict` when the plan, the route or the overlay changed while it ran. Refused while the wizard's itinerary is personal.",
    input: studioVideoControlInput,
    output: toolNoDataSchema,
  },
  "studio.video.route.set": {
    capability: "authenticated",
    description:
      "Set the route geometry the video camera plan is resolved against, regenerating a preset plan from it.",
    input: studioVideoRouteSetInput,
    output: toolNoDataSchema,
  },
  "studio.video.shot.add": {
    capability: "authenticated",
    description:
      "Add a camera keyframe to the video plan at a progress fraction along the route. Refused while the wizard's itinerary is personal.",
    input: studioVideoShotAddInput,
    output: addedShotSchema,
  },
  "studio.video.shot.addHold": {
    capability: "authenticated",
    description:
      "Add a hold beat to the video plan: pause the camera at a point for a dwell. Refused while the wizard's itinerary is personal.",
    input: studioVideoShotAddHoldInput,
    output: addedShotSchema,
  },
  "studio.video.shot.remove": {
    capability: "authenticated",
    description:
      "Remove a camera keyframe from the video plan by id. Refused while the wizard's itinerary is personal.",
    input: studioVideoShotRemoveInput,
    output: toolNoDataSchema,
  },
  "studio.video.shot.set": {
    capability: "authenticated",
    description:
      "Edit an existing camera keyframe in the video plan by id. Refused while the wizard's itinerary is personal.",
    input: studioVideoShotSetInput,
    output: toolNoDataSchema,
  },
  "studio.video.step.set": {
    capability: "authenticated",
    description:
      "Switch the video export wizard to the Format, Camera, Overlay (profile), or Review step.",
    input: studioVideoStepSetInput,
    output: toolNoDataSchema,
  },
} as const;
