import type { z } from "zod";

import {
  bitrateForOutput,
  type CameraOutput,
  type CameraPlan,
  type CameraPlanner,
  type CameraShot,
  cameraPlanGenerators,
  insertShotSorted,
  neutralDirectorPlan,
  type ProfileSource,
  type RouteGeometry,
  sameRouteContent,
  VideoFlightEngine,
  type VideoFlightStatus,
  videoPresets,
} from "@mountaya/elements/camera";
import type { MapClient } from "@mountaya/elements/map-client";

import type { StudioToolInputs, studioToolContracts } from "../../bus/contracts/studioTools.js";
import type { ToolFailure, ToolResult } from "../../bus/rules/types.js";
import { requireOrganizationOwned } from "../../itinerary/handlers/publicationScope.js";
import { buildExportFilename, exportFileStem } from "../../itinerary/rules/export.js";
import { studioSeamAbsences } from "../../seams/rules/seams.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";
import { entitlementWithheld } from "../../viewer/rules/viewer.js";
import { cameraOutputSchema, cameraPlanSchema } from "../contracts/cameraSchemas.js";
import {
  defaultVideoExportProfile,
  type VideoExport,
  videoExportSchema,
  videoExportStatusSchema,
} from "../stores/videoExport.js";

/**
 * The flight a studio's video wizard flies, and what it was built over.
 *
 * One `VideoFlightEngine` of `@mountaya/elements/camera` flies the wizard: it warms the route,
 * resolves and memoizes the flight, previews, parks, records and reports progress. The wizard's
 * slot stays the authority for what is flown, and the engine for how the flight is going:
 * {@link bindFlight} hands every plan, route and overlay the slot takes to the engine, and writes
 * every status the engine states to the slot. The verbs keep what names a studio: the gates, the
 * refusals, the shot vocabulary and the recording a download saves.
 */
interface VideoFlightHold {
  readonly engine: VideoFlightEngine;
  /** The wizard map the engine drives. */
  readonly map: MapClient;
  /**
   * The camera planner the last dispatch read, which the engine's planner resolves through as
   * it is called.
   */
  planner: CameraPlanner;
  /** Lets go of the slot the engine follows. */
  readonly release: () => void;
}

/**
 * flights holds the flight of each studio, keyed by the UI store its wizard slot lives in.
 *
 * Keyed and not one module value, because two studios mounted in one realm share this module:
 * with one value, a wizard opened in one studio stops the other's recording. Held weakly, so a
 * studio that is let go takes its flight with it. An open and a close reset the engine and keep
 * it: a flight they stopped gives the camera back later, and a seek of the wizard that follows
 * waits for it.
 */
const flights = new WeakMap<StudioToolContext["ui"], VideoFlightHold>();

/**
 * What the video tools keep for one wizard beside its flight.
 *
 * - `recording` is the recording in progress, from the dispatch that began it to its answer, and
 *   whether a change to what it records stopped it. The preview verbs read it to refuse.
 * - `recorded` is the last recording, kept so a download saves it without encoding again.
 * - `sequence` counts the dispatches that take the camera from a preview: a preview, a play, a
 *   recording, and the open or close that ends the wizard. A preview reads it to tell its own
 *   flight from a newer one as the engine states each.
 */
interface VideoWizardRun {
  recorded: { blob: Blob; extension: string } | null;
  recording: { outdated: boolean } | null;
  sequence: number;
}

/** wizardRuns holds the {@link VideoWizardRun} of each studio, keyed as {@link flights} is. */
const wizardRuns = new WeakMap<StudioToolContext["ui"], VideoWizardRun>();

/** wizardRunOf reads the run of the studio a dispatch is for, starting it when it has none. */
const wizardRunOf = (ctx: StudioToolContext): VideoWizardRun => {
  const held = wizardRuns.get(ctx.ui);
  if (held) {
    return held;
  }

  const run: VideoWizardRun = { recorded: null, recording: null, sequence: 0 };
  wizardRuns.set(ctx.ui, run);

  return run;
};

/**
 * storeProgress writes a status the engine states to the wizard's slot, once the status schema
 * takes it.
 *
 * A wizard map is a host's to supply, and the progress it reports is held by a type alone. A
 * status the schema refuses (a fraction outside 0 to 1 or that is no number, a phase the wizard
 * does not know) is dropped, and the status the wizard holds stands: a surface draws a bar from
 * the fraction and words the phase.
 */
const storeProgress = (ctx: StudioToolContext, report: VideoFlightStatus): void => {
  const status = videoExportStatusSchema.safeParse(report);
  if (status.success) {
    ctx.ui.getState().setVideoExportStatus(status.data);
  }
};

/**
 * bindFlight keeps an engine and a studio's wizard slot in step, and answers what lets go of the
 * slot.
 *
 * The engine takes the plan, the route, the overlay settings, its source and the glyph the slot
 * holds, at once and on every write that changes one of them, so a flight that waits on a warm
 * or on a stopped flight flies what the wizard shows once it lands. The slot takes each status
 * the engine states, through {@link storeProgress}. A closed wizard hands nothing over: an open
 * resets the engine and hands it the wizard it opens.
 */
const bindFlight = (ctx: StudioToolContext, engine: VideoFlightEngine): (() => void) => {
  const follow = (video: VideoExport, before: VideoExport | null): void => {
    if (video.plan !== before?.plan) {
      engine.setPlan(video.plan);
    }

    if (video.route !== before?.route) {
      engine.setRoute(video.route);
    }

    if (video.profile !== before?.profile) {
      engine.setProfile(video.profile ?? defaultVideoExportProfile);
    }

    if (video.profileSource !== before?.profileSource) {
      engine.setProfileSource(video.profileSource ?? null);
    }

    if (video.activityGlyphUrl !== before?.activityGlyphUrl) {
      engine.setActivityGlyph(video.activityGlyphUrl ?? null);
    }
  };

  const held = ctx.ui.getState().videoExport;
  if (held) {
    follow(held, null);
  }

  let stated = engine.getSnapshot().status;
  const unmirror = engine.subscribe(() => {
    const { status } = engine.getSnapshot();
    if (status !== stated) {
      stated = status;
      storeProgress(ctx, status);
    }
  });
  const unfollow = ctx.ui.subscribe((state, previous) => {
    if (state.videoExport) {
      follow(state.videoExport, previous.videoExport);
    }
  });

  return () => {
    unmirror();
    unfollow();
  };
};

/**
 * flightOf answers the engine that flies the wizard of the studio a dispatch is for, over the
 * wizard map it reads, with the camera planner and the brand mark that dispatch reads.
 *
 * One engine for each studio, built the first time a verb flies the wizard and kept across its
 * opens and closes. It is built again, and the one before it disposed, only when the dispatch
 * reads another wizard map. A planner or an entitlement that changes keeps it: the engine
 * resolves through the planner the last dispatch read, and records with the mark it states, so
 * a host whose seams are new objects on every render keeps the flight's warms, its memoized
 * poses and the flights a seek waits on.
 *
 * The brand mark comes off the recorded frames for a viewer holding `white-label`, and stays on
 * for everyone else: the answer the wizard's preview paints, read off the same seam so the two
 * cannot disagree about one recording. The MARK only: the tile attribution the renderer draws is
 * a licence obligation of its sources, and no entitlement removes it.
 *
 * @param video The open wizard, whose plan the engine is built on.
 */
const flightOf = (
  ctx: StudioToolContext,
  map: MapClient,
  video: VideoExport,
): VideoFlightEngine => {
  const planner = ctx.cameraPlanner ?? studioSeamAbsences.cameraPlanner;
  const watermark = !ctx.viewer.hasEntitlement("white-label");
  const held = flights.get(ctx.ui);
  if (held?.map === map) {
    held.planner = planner;
    held.engine.setWatermark(watermark);

    return held.engine;
  }

  held?.release();
  held?.engine.dispose();
  const engine = new VideoFlightEngine({
    map,
    plan: video.plan,
    planner: {
      resolveSamples: (...args) => hold.planner.resolveSamples(...args),
      resolveTrack: (...args) => hold.planner.resolveTrack(...args),
    },
    watermark,
  });
  const hold: VideoFlightHold = { engine, map, planner, release: bindFlight(ctx, engine) };
  flights.set(ctx.ui, hold);

  return engine;
};

/**
 * landIdle lands the wizard's status on idle, unless it reads idle already: the engine states
 * idle as it stops a run, and the slot takes that status from it.
 */
const landIdle = (ctx: StudioToolContext): void => {
  if (ctx.ui.getState().videoExport?.status.kind !== "idle") {
    ctx.ui.getState().setVideoExportStatus({ kind: "idle" });
  }
};

/**
 * voidRecording drops the last recording and stops one in progress.
 *
 * Every verb that changes the plan, the route or the overlay calls it. The file then differs
 * from what the wizard shows, so a later download must never save it, and a recording still
 * running is capturing a flight other than the one the wizard describes. The stopped recording
 * answers `conflict`. The wizard is released at once: the status lands on idle here, and not
 * when the recorder next reads its signal. Idempotent.
 */
const voidRecording = (ctx: StudioToolContext): void => {
  const run = wizardRunOf(ctx);
  run.recorded = null;

  const recording = run.recording;
  if (!recording) {
    return;
  }

  recording.outdated = true;
  run.recording = null;
  flights.get(ctx.ui)?.engine.stop();
  landIdle(ctx);
};

/**
 * endWizardRun ends the wizard an open or a close lets go of: the engine is reset, which stops
 * its run, overtakes a seek still warming and forgets its warms, its memo and its paused flight,
 * and the wizard's run is let go with the recording a download would save.
 */
const endWizardRun = (ctx: StudioToolContext): void => {
  const run = wizardRuns.get(ctx.ui);
  if (run) {
    // A preview of the wizard that ends reads no further status of the engine as its own.
    run.sequence += 1;
    wizardRuns.delete(ctx.ui);
  }

  flights.get(ctx.ui)?.engine.reset();
};

/** wizardClosed is what a verb that acts on the wizard answers while none is open. */
const wizardClosed: ToolFailure = {
  code: "no-session",
  error: "video wizard is not open",
  ok: false,
};

/** mapNotMounted is what a verb that drives the wizard map answers while none is mounted. */
const mapNotMounted: ToolFailure = {
  code: "no-map",
  error: "video wizard map is not mounted",
  ok: false,
};

/**
 * routeMissing is what a flight answers while the wizard holds no route: its itinerary's detail
 * has not loaded, or holds no line a camera can follow.
 */
const routeMissing: ToolFailure = {
  code: "not-found",
  error: "no usable route geometry for the itinerary",
  ok: false,
};

/**
 * recordingInFlight is what a preview verb answers while a recording runs.
 *
 * A recording holds the camera from its first warm to its last frame, so a preview verb that
 * took it would end the capture and the file with it. A recording ends on
 * `studio.video.cancel`, on a close, on a newer recording, or on a change to what it records.
 */
const recordingInFlight: ToolFailure = {
  code: "edit-in-progress",
  error: "a video recording is in progress: cancel it with studio.video.cancel first",
  ok: false,
};

/**
 * requireVideoExport refuses a viewer without the `video-export` entitlement, else answers null.
 * Every video verb but the organization modes runs it first, so a viewer the host withholds the
 * export from, or that viewer's agent, cannot drive the wizard at all.
 */
const requireVideoExport = (ctx: StudioToolContext): ToolFailure | null =>
  ctx.viewer.hasEntitlement("video-export") ? null : entitlementWithheld("video-export");

/**
 * personalWizard refuses an open wizard whose itinerary the session knows to be PERSONAL, with
 * `forbidden`, else answers null.
 *
 * A video belongs to an organization, so a personal itinerary is made into none: no verb that
 * configures, runs or hands over its video goes through. `studio.video.open` refuses one, and the
 * open lets an unknown owner through, so the record can land after it: each verb reads the owner
 * again. A wizard that is not open names no itinerary and is refused by the verb itself.
 */
const personalWizard = (ctx: StudioToolContext): ToolFailure | null => {
  const itineraryId = ctx.ui.getState().videoExport?.itineraryId;

  return itineraryId === undefined ? null : requireOrganizationOwned(ctx, itineraryId, "recorded");
};

/**
 * requireExportable refuses a verb that configures, runs or hands over the open wizard's video,
 * else answers null: a viewer without `video-export` ({@link requireVideoExport}), then a personal
 * itinerary ({@link personalWizard}). The entitlement comes first, since it is the reason that
 * applies to the viewer whatever itinerary the wizard holds.
 *
 * Each such verb states it as its `precondition` and runs it again first in its handler.
 */
const requireExportable = (ctx: StudioToolContext): ToolFailure | null =>
  requireVideoExport(ctx) ?? personalWizard(ctx);

/**
 * requireOrganizationModes refuses a verb of the organization modes, else answers null. The verbs
 * that author a bespoke camera plan (director mode, every shot edit, orbit, a custom output) state
 * it as their `precondition` and run it again first, the boundary the wizard's Director card
 * states in the UI. Two refusals, in order:
 *
 * - A viewer without the `video-organization-modes` entitlement is refused with
 *   `upgrade-required`. A second entitlement rather than a stricter reading of the export: a
 *   host grants the two independently, and the viewer seam answers each on its own.
 * - A personal itinerary is refused with `forbidden` ({@link personalWizard}).
 */
const requireOrganizationModes = (ctx: StudioToolContext): ToolFailure | null =>
  ctx.viewer.hasEntitlement("video-organization-modes")
    ? personalWizard(ctx)
    : entitlementWithheld("video-organization-modes");

/**
 * openRefusal is what `studio.video.open` refuses before it runs: a viewer without `video-export`
 * ({@link requireVideoExport}), then an itinerary the session knows to be personal, since a video
 * belongs to an organization ({@link personalWizard}). A gate for the UI and for an agent, not the
 * security boundary: the API publishes no personal itinerary, so a wizard over one would mount
 * over a blank map.
 */
const openRefusal = (
  ctx: StudioToolContext,
  input: StudioToolInputs["studio.video.open"],
): ToolFailure | null =>
  requireVideoExport(ctx) ?? requireOrganizationOwned(ctx, input.itineraryId, "recorded");

/**
 * modeRefusal is what `studio.video.mode.set` refuses before it runs: director is one of the
 * organization modes, and a preset comes with the export itself.
 */
const modeRefusal = (
  ctx: StudioToolContext,
  input: StudioToolInputs["studio.video.mode.set"],
): ToolFailure | null =>
  input.mode === "director" ? requireOrganizationModes(ctx) : requireExportable(ctx);

/**
 * currentPlan reads the Camera Plan off the open wizard, or null when the wizard
 * is closed. The plan-editing tools read it to derive their next plan; absent a
 * wizard they return a structured failure rather than mutating nothing.
 */
const currentPlan = (ctx: StudioToolContext): CameraPlan | null =>
  ctx.ui.getState().videoExport?.plan ?? null;

/**
 * sameProfileSource reports whether two overlay sources hold the same content, or are both
 * absent.
 *
 * By content, for the reason `sameRouteContent` compares routes by content: the route-sync hook
 * builds a fresh source for each dispatch. Both arrive through the one contract, which states
 * their members in one order, so two sources hold the same content exactly when they serialize
 * to the same text.
 */
const sameProfileSource = (a: ProfileSource | null, b: ProfileSource | null): boolean =>
  a === b || (a !== null && b !== null && JSON.stringify(a) === JSON.stringify(b));

/**
 * recordingStopped answers a recording that was stopped before it produced a file.
 *
 * One a change to the plan, the route or the overlay stopped ({@link voidRecording}) answers
 * `conflict`: it lost to a newer state of what it records, and recording again takes that
 * state. One a cancel, a close or a newer recording stopped answers `canceled`, the code for a
 * run its caller ended before it produced its answer: nothing failed, so a surface says the
 * recording was cancelled and not that something went wrong.
 */
const recordingStopped = (recording: { outdated: boolean }): ToolFailure =>
  recording.outdated
    ? {
        code: "conflict",
        error: "recording stopped: the plan, the route or the overlay changed while it ran",
        ok: false,
      }
    : { code: "canceled", error: "recording cancelled", ok: false };

/**
 * recordingUnavailable answers a recording the wizard map could not start, which nobody
 * cancelled: a map with no recorder, no drawing buffer to read, a canvas under the minimum
 * size, a first frame that read black. The recorder states it as `reason: "unavailable"`
 * beside the cancel's shape, and `no-map` is the code for a map that cannot do what the verb
 * drives it to.
 */
const recordingUnavailable: ToolFailure = {
  code: "no-map",
  error: "recording unavailable: the wizard map could not start a capture",
  ok: false,
};

/**
 * previewStopped answers a preview that a pause, a stop, a cancel, a close or a newer run
 * ended while it was still warming. Nothing flew, and that is what its caller asked for.
 */
const previewStopped: ToolResult<undefined> = {
  ok: true,
  summary: "Stopped the video preview before it flew.",
};

/**
 * startPreview is `studio.video.preview.start` and `studio.video.preview.play` past their gate:
 * the engine's `preview` or `play` over the wizard's plan on the wizard map, with no frame
 * captured.
 *
 * `start` flies from the first frame. `play` resumes a flight `studio.video.preview.pause`
 * stopped in the air, flies on from the frame a seek parked the camera on, and flies from the
 * first frame when there is neither. The park a plan's refresh makes is a seek followed by a
 * pause (`previewRefreshDisposition`), which lands the status on idle with no flight paused, so
 * the next play flies the whole plan. The flight is of the plan the wizard holds once the warms
 * have settled, and every exit lands the status on idle unless a newer run or a stop already
 * did. A map whose `previewPoses` rejects with what a frame threw is answered as that throw,
 * which the bus answers as `internal`.
 *
 * It answers a structured failure while a recording runs, while the wizard map is not mounted,
 * while the wizard is closed and while it holds no route, and {@link previewStopped} for a
 * preview stopped before it flew.
 */
const startPreview = async (
  ctx: StudioToolContext,
  options: { resume: boolean },
): Promise<ToolResult<undefined>> => {
  const map = ctx.videoMap;
  if (!map) {
    return mapNotMounted;
  }

  const run = wizardRunOf(ctx);
  if (run.recording) {
    return recordingInFlight;
  }

  const video = ctx.ui.getState().videoExport;
  if (!video) {
    return wizardClosed;
  }

  if (!video.route) {
    return routeMissing;
  }

  const engine = flightOf(ctx, map, video);
  run.sequence += 1;
  const sequence = run.sequence;
  // Where this flight starts, as the engine states it once the flight is in the air. Read while
  // no newer dispatch has taken the camera, so another flight's start is never taken for it.
  let from: number | null = null;
  const unwatch = engine.subscribe(() => {
    const { status } = engine.getSnapshot();
    if (from === null && run.sequence === sequence && status.kind === "previewing") {
      from = status.fraction;
    }
  });

  let outcome: Awaited<ReturnType<VideoFlightEngine["preview"]>>;
  try {
    outcome = await (options.resume ? engine.play() : engine.preview());
  } finally {
    unwatch();
  }

  if (!outcome.ok) {
    switch (outcome.reason) {
      case "failed":
        throw outcome.error;
      case "no-map":
        return mapNotMounted;
      case "no-route":
        return routeMissing;
      case "aborted":
        if (from === null) {
          return previewStopped;
        }
    }
  }

  if (from !== null && from > 0) {
    return { ok: true, summary: "Resumed the video preview." };
  }

  return {
    ok: true,
    summary: options.resume ? "Played the video preview." : "Previewed the video flight.",
  };
};

/**
 * presetPlan builds the plan for a non-director preset the wizard switches to,
 * preserving the current output and target duration so a mode change never resets
 * the encoder settings or the length. The generated plan's output is overwritten
 * with the preserved one so the user's format/aspect choices survive the switch.
 * Director mode is handled separately (it seeds a neutral empty plan and needs no
 * route), so this only takes the preset modes that have a generator.
 */
const presetPlan = (
  mode: Exclude<CameraPlan["mode"], "director">,
  previous: CameraPlan,
  route: RouteGeometry,
): CameraPlan => ({
  ...cameraPlanGenerators[mode](route, { targetDurationMs: previous.targetDurationMs }),
  output: previous.output,
});

/**
 * SHOT_ID_PREFIX is the stem the camera-edit tools mint shot ids from. A run
 * counter keeps each minted id unique within a session so two added shots (or two
 * orbits) never collide, and the prefix marks an interactively-authored shot apart
 * from a preset's deterministic `${mode}-${index}` ids.
 */
const SHOT_ID_PREFIX = "shot";

/** shotCounter increments per minted shot id so interactively-added shots never collide. */
let shotCounter = 0;

/** mintShotId returns a fresh, unique shot id for an interactively-added keyframe. */
const mintShotId = (): string => {
  shotCounter += 1;

  return `${SHOT_ID_PREFIX}-${shotCounter}`;
};

/**
 * ORBIT_PROGRESS_SPAN is the tiny route-progress window an orbit's swept
 * keyframes are laid across, so the orbit's fixed-bearing shots have distinct
 * ascending `at` values (the spline needs unique knots) while the camera barely
 * moves along the route, reading as a rotation in place rather than a travel.
 */
const ORBIT_PROGRESS_SPAN = 0.0005;

/**
 * ORBIT_STEP_DEG is the bearing increment between an orbit's swept keyframes. It
 * is below 180° so the circular bearing interpolation advances each leg in the
 * intended direction (a step of exactly 180° is ambiguous, and a larger step
 * would interpolate the short way backward), so stacking these steps sweeps a
 * full turn the chosen way.
 */
const ORBIT_STEP_DEG = 120;

/**
 * orbitShots expands an orbit request into the run of fixed-bearing keyframes the
 * resolver sweeps between: `turns` full rotations stepped by ORBIT_STEP_DEG,
 * clockwise or counter-clockwise, laid across a tiny progress window starting at
 * `at` so the knots stay unique while the camera holds its ground. The dwell is
 * split evenly across the steps so the whole sweep spans `dwellMs`.
 *
 * An orbit asked for within the window's width of the route's end is laid back from the end,
 * so its keyframes stay distinct and ascending there too: started where it was asked, every
 * one past the end would be held at 1, on one knot.
 */
const orbitShots = (
  input: z.infer<(typeof studioToolContracts)["studio.video.orbit"]["input"]>,
): CameraShot[] => {
  const steps = Math.max(1, Math.round((360 * input.turns) / ORBIT_STEP_DEG));
  const direction = input.clockwise ? 1 : -1;
  const holdPerStep = input.dwellMs / (steps + 1);
  const start = Math.min(input.at, 1 - ORBIT_PROGRESS_SPAN);
  const shots: CameraShot[] = [];
  for (let step = 0; step <= steps; step += 1) {
    const fraction = Math.min(1, start + (ORBIT_PROGRESS_SPAN * step) / Math.max(1, steps));
    const bearing = (((direction * step * ORBIT_STEP_DEG) % 360) + 360) % 360;
    shots.push({
      at: fraction,
      bearingDeg: bearing,
      bearingMode: "value",
      holdMs: holdPerStep,
      id: mintShotId(),
      pitchDeg: input.pitchDeg,
      speedScale: 1,
      zoom: input.zoom,
    });
  }

  return shots;
};

/**
 * open opens the video export wizard for an itinerary (optionally narrowed to one
 * segment): it seeds the videoExport slot with a default `smart` plan and a null
 * route, then starts on the format step. The route is sourced separately (the
 * wizard fetches the exported itinerary's detail by id and dispatches it through
 * route.set once it loads), so the wizard is decoupled from the studio's active
 * itinerary (it is opened from a list row, which is not necessarily the active
 * one). The Smart plan opens with no shots; route.set regenerates it the moment
 * the detail lands, so the preview and the presets have a real flight to resolve.
 * Any prior run is stopped and the last recording dropped, so a reopen starts clean.
 * Refuses before it runs ({@link openRefusal}): a viewer without `video-export`, then an
 * itinerary the session knows to be personal.
 */
export const open: StudioToolDefinition<"studio.video.open"> = {
  handler: (ctx, input) => {
    const gate = openRefusal(ctx, input);
    if (gate) {
      return gate;
    }

    // A fresh wizard warms its own route and resolves its flights from scratch: the engine is
    // reset, which stops the run before it, overtakes a seek still warming for it, and lets go
    // of its warms, its memo and its paused flight. The flight it stopped still gives the
    // camera back to the engine, for the seek that follows. The recording goes with the wizard.
    endWizardRun(ctx);
    // Built through the slot's own schema, which fills what an open leaves out: no route, no
    // profile source and no glyph yet, and the profile block on its seed.
    ctx.ui.getState().setVideoExport(
      videoExportSchema.parse({
        itineraryId: input.itineraryId,
        plan: { mode: "smart" },
        segmentId: input.segmentId ?? null,
        status: { kind: "idle" },
        step: "format",
      }),
    );

    return {
      ok: true,
      summary: `Opened the video export wizard for itinerary ${input.itineraryId}.`,
    };
  },
  precondition: (ctx, input) => openRefusal(ctx, input),
};

/**
 * setRoute stores the flattened route the open wizard's Camera Plan resolves
 * against, then, when the plan is on a preset (any non-director mode) and a
 * non-null route arrived, regenerates the plan from that route (preserving the
 * output and target duration) so the preview has a real flight to fly. The wizard
 * fetches its exported itinerary's detail by id, flattens it to a route, and
 * dispatches this, which is how the feature stays decoupled from the studio's
 * active itinerary. Alongside the route it stores the plan-independent
 * `profileSource` (the per-segment elevation/surface/slope analysis the route-sync
 * hook derives from the same itinerary detail), so the live profile overlay can
 * sample it per frame without reaching back into the itinerary at record time; an
 * absent source clears the slot. Director mode keeps its authored shots untouched
 * (they are not derived from the route). A null route just clears the slot (the
 * detail is still loading or has no usable line). Feature-gated like the rest of
 * the wizard; a no-op-with-failure when the wizard is closed.
 *
 * A route equal to the stored one (`sameRouteContent`: every vertex, elevation and jump) updates
 * the profile source and the glyph alone. The stored route, its memoized flights and the plan
 * stay as they are, and so does the last recording when the glyph and the source hold what the
 * wizard already held ({@link sameProfileSource}). A glyph or a source that differs drops the
 * last recording and stops one in progress, as any other route does when it replaces the stored
 * one.
 *
 * Another route also stops a preview that is flying the one before it, and lands the status on
 * idle: the camera would go on flying a route the wizard has let go of, under a status that
 * says so. A preview still warming flies the route that arrived. A `parked` status lands on
 * idle as well: the frame it states is one of the route that left, so the next
 * `studio.video.preview.play` flies the route that arrived from its first frame.
 */
export const setRoute: StudioToolDefinition<"studio.video.route.set"> = {
  handler: (ctx, input) => {
    const gate = requireVideoExport(ctx);
    if (gate) {
      return gate;
    }

    const plan = currentPlan(ctx);
    if (!plan) {
      return wizardClosed;
    }

    // Idempotent on route CONTENT. The route-sync hook resolves the activity glyph from a
    // separate catalog query, so on a cold cache it re-dispatches a SECOND route.set with a
    // fresh but content-identical route object once the glyph resolves. Compare the incoming
    // route's content against the stored one BEFORE any mutation.
    const currentRoute = ctx.ui.getState().videoExport?.route ?? null;
    const sameContent =
      currentRoute !== null && input.route !== null && sameRouteContent(currentRoute, input.route);

    if (sameContent) {
      // A content-identical re-dispatch updates ONLY the glyph and profile source. It must
      // not drop the recording or regenerate the plan, and the stored route object is left as
      // is: the engine keeps its warms and its memo for a route whose content holds, so the
      // DEM-heavy flight warm and a full resolve do not run again.
      const held = ctx.ui.getState().videoExport;
      const profileSource = input.profileSource ?? null;
      const activityGlyphUrl = input.activityGlyphUrl ?? null;
      // A recording is handed the glyph and the source as it begins. One that holds another
      // glyph or another source than the wizard shows is not the wizard's: the file is
      // dropped and a run in progress is stopped, as for any other change to the overlay.
      if (
        (held?.activityGlyphUrl ?? null) !== activityGlyphUrl ||
        !sameProfileSource(held?.profileSource ?? null, profileSource)
      ) {
        voidRecording(ctx);
      }

      ctx.ui.getState().setVideoExportProfileSource(profileSource);
      ctx.ui.getState().setVideoExportActivityGlyph(activityGlyphUrl);

      return { ok: true, summary: "Updated the video route glyph." };
    }

    voidRecording(ctx);
    // The engine follows the route stored here: another route's flights and warms are no use
    // to it, and neither is a flight paused over the one that leaves. A preview in the air is
    // stopped and a `parked` status lands on idle, since each states a frame of the route that
    // leaves. A preview or a seek still warming flies, or parks on, the route stored here.
    ctx.ui.getState().setVideoExportRoute(input.route);
    // Store the plan-independent profile source alongside the route so the overlay
    // samples it per frame at record time; the route-sync hook derives it from the
    // same itinerary detail, and an absent source clears the slot.
    ctx.ui.getState().setVideoExportProfileSource(input.profileSource ?? null);
    // Store the resolved activity glyph URL the moving dot masks; the route-sync hook
    // resolves it from the same itinerary's activity, and an absent glyph clears the
    // slot (a plain disc). It rides the route-set payload so the marker, the route, and
    // the overlay source all land together, decoupled from the active itinerary.
    ctx.ui.getState().setVideoExportActivityGlyph(input.activityGlyphUrl ?? null);

    // Regenerate a preset plan from the freshly-loaded route so the preview and
    // the chosen preset reflect the real flight; director mode authors its shots
    // explicitly, so its plan is left as-is, and a null route has nothing to
    // regenerate from.
    if (input.route && plan.mode !== "director") {
      ctx.ui.getState().setVideoExportPlan(presetPlan(plan.mode, plan, input.route));
    }

    return { ok: true, summary: "Set the video route geometry." };
  },
};

/**
 * close closes the video export wizard: it stops any in-flight preview or
 * recording, drops the last recording, and clears the videoExport slot. Gated on
 * `video-export` for consistency with open (a viewer without it has no wizard to close).
 */
export const close: StudioToolDefinition<"studio.video.close"> = {
  handler: (ctx) => {
    const gate = requireVideoExport(ctx);
    if (gate) {
      return gate;
    }

    // The run is stopped, a seek still warming is overtaken, a flight warm still sweeping is
    // ended, and the wizard's run is let go.
    endWizardRun(ctx);
    ctx.ui.getState().setVideoExport(null);

    return { ok: true, summary: "Closed the video export wizard." };
  },
};

/**
 * setStep switches the wizard's active step (format / camera / profile /
 * review). Feature-gated. Returns a structured failure when the wizard is closed.
 */
export const setStep: StudioToolDefinition<"studio.video.step.set"> = {
  handler: (ctx, input) => {
    const gate = requireVideoExport(ctx);
    if (gate) {
      return gate;
    }

    if (!currentPlan(ctx)) {
      return wizardClosed;
    }

    ctx.ui.getState().setVideoExportStep(input.step);

    return { ok: true, summary: `Switched the video wizard to the ${input.step} step.` };
  },
};

/**
 * setMode switches the camera mode and regenerates the plan from it, preserving
 * the output and target duration. A preset (any non-director mode: Smart,
 * Cinematic, Drone, Helicopter, Chase, Overview) needs `video-export`; switching to
 * `director` needs `video-organization-modes`, the entitlement that covers the AI Director.
 * The preset regenerate reads the route off the wizard
 * slice (set once the itinerary detail loads); when the route is present it
 * regenerates the shots from it, and when it has not loaded yet it still switches
 * the mode with empty shots so the radio selection always lands (the preview
 * simply resolves nothing until route.set arrives). The entitlement gate is the real
 * boundary.
 *
 * Naming the mode the plan already has changes nothing: the plan keeps its reference, a
 * director's authored shots stay, and so does the last recording. A model that restates the
 * mode at the head of a turn therefore empties no shot list.
 */
export const setMode: StudioToolDefinition<"studio.video.mode.set"> = {
  handler: (ctx, input) => {
    const gate = modeRefusal(ctx, input);
    if (gate) {
      return gate;
    }

    const plan = currentPlan(ctx);
    if (!plan) {
      return wizardClosed;
    }

    if (plan.mode === input.mode) {
      return { ok: true, summary: `The video camera is already in ${input.mode} mode.` };
    }

    voidRecording(ctx);
    if (input.mode === "director") {
      // Director seeds a neutral empty plan an explicit shot sequence fills; it
      // needs no route, and the preserved output/duration carry over.
      const seeded = neutralDirectorPlan({ targetDurationMs: plan.targetDurationMs });
      ctx.ui.getState().setVideoExportPlan({ ...seeded, output: plan.output });

      return { ok: true, summary: "Switched the video camera to Director mode." };
    }

    // Regenerate the shots from the slice route when it has loaded; otherwise
    // switch the mode and clear the shots so the radio selection always lands:
    // route.set regenerates the shots the moment the itinerary detail arrives.
    const route = ctx.ui.getState().videoExport?.route ?? null;
    const next = route
      ? presetPlan(input.mode, plan, route)
      : { ...plan, mode: input.mode, shots: [] };
    ctx.ui.getState().setVideoExportPlan(next);

    return { ok: true, summary: `Switched the video camera to ${input.mode} mode.` };
  },
  precondition: (ctx, input) => modeRefusal(ctx, input),
};

/**
 * setDuration sets the plan's whole-flight target duration, leaving the mode,
 * shots, and output untouched (shots are anchored by progress, not wall-clock, so
 * retiming never invalidates them). Feature-gated. Returns a structured failure
 * when the wizard is closed.
 */
export const setDuration: StudioToolDefinition<"studio.video.duration.set"> = {
  handler: (ctx, input) => {
    const gate = requireExportable(ctx);
    if (gate) {
      return gate;
    }

    const plan = currentPlan(ctx);
    if (!plan) {
      return wizardClosed;
    }

    voidRecording(ctx);
    ctx.ui.getState().setVideoExportPlan({ ...plan, targetDurationMs: input.targetDurationMs });

    return { ok: true, summary: `Set the video duration to ${input.targetDurationMs} ms.` };
  },
  precondition: (ctx) => requireExportable(ctx),
};

/**
 * setOutput merges a partial encoder-output reconfiguration over the plan's
 * current output (format, resolution, fps, aspect, bitrate). Needs
 * `video-organization-modes`: the custom encoder matrix is one of them. Returns a structured
 * failure when the wizard is closed.
 *
 * The bitrate follows the tiers. A change to the resolution, the frame rate or the quality
 * that names no bitrate stores the one `bitrateForOutput` gives the merged output, so the
 * recording is encoded at the fidelity the plan states whoever dispatched the change, and
 * never at the bitrate an earlier preset or tier left behind. A bitrate the caller names is
 * kept as named, and a change that moves no tier (the aspect, the container, the preset's
 * name) leaves the bitrate as it is.
 */
export const setOutput: StudioToolDefinition<"studio.video.output.set"> = {
  handler: (ctx, input) => {
    const gate = requireOrganizationModes(ctx);
    if (gate) {
      return gate;
    }

    const plan = currentPlan(ctx);
    if (!plan) {
      return wizardClosed;
    }

    // Member by member and not by a spread of the input: a member the caller states as
    // `undefined` is one it left out, and a spread would write the `undefined` over the plan's.
    const held = plan.output;
    const merged: CameraOutput = {
      ...held,
      aspect: input.aspect ?? held.aspect,
      format: input.format ?? held.format,
      fps: input.fps ?? held.fps,
      preset: input.preset ?? held.preset,
      quality: input.quality ?? held.quality,
      resolution: input.resolution ?? held.resolution,
      ...(input.bitrateMbps === undefined ? {} : { bitrateMbps: input.bitrateMbps }),
    };
    const movesTier =
      input.resolution !== undefined || input.fps !== undefined || input.quality !== undefined;
    const output: CameraOutput =
      input.bitrateMbps === undefined && movesTier
        ? {
            ...merged,
            bitrateMbps: bitrateForOutput(merged.resolution, merged.fps, merged.quality),
          }
        : merged;

    voidRecording(ctx);
    ctx.ui.getState().setVideoExportPlan({ ...plan, output });

    return { ok: true, summary: "Updated the video encoder output." };
  },
  precondition: (ctx) => requireOrganizationModes(ctx),
};

/**
 * setPreset applies a ready-made framing preset (Vertical / Widescreen / Square) to
 * the plan's output: it spreads the videoPresets template (format, resolution,
 * aspect, fps, bitrate) over the current output and stamps `preset` so a later read
 * knows which template seeded it, leaving the mode, shots, and target duration
 * untouched. The templates share one broadcast recipe (1080p H.264 30 fps,
 * 12 Mbps) and differ only in frame shape, so a preset change reframes the map
 * without touching the fidelity. The merged output is parsed again through
 * cameraOutputSchema (then the whole plan through cameraPlanSchema) so a stamped
 * preset can never drift the encoder configuration out of its validated shape. A
 * fresh plan object is minted so the preview's plan-ref watcher restarts the fly,
 * the same way the other plan mutators do. Refused by {@link requireExportable}: presets come
 * with the export, while the Custom encoder matrix behind output.set needs the organization
 * modes. Returns a structured failure when the wizard is closed.
 */
export const setPreset: StudioToolDefinition<"studio.video.preset.set"> = {
  handler: (ctx, input) => {
    const gate = requireExportable(ctx);
    if (gate) {
      return gate;
    }

    const plan = currentPlan(ctx);
    if (!plan) {
      return wizardClosed;
    }

    // Spread the preset template over the current output and stamp the preset
    // name, then re-parse so the merged output stays inside cameraOutputSchema.
    const output: CameraOutput = cameraOutputSchema.parse({
      ...plan.output,
      ...videoPresets[input.preset],
      preset: input.preset,
    });
    // Mint a fresh plan through the schema so the preview's plan-ref watcher sees a
    // new reference and restarts, leaving mode/shots/targetDurationMs as they were.
    const next = cameraPlanSchema.parse({ ...plan, output });
    voidRecording(ctx);
    ctx.ui.getState().setVideoExportPlan(next);

    return { ok: true, summary: `Applied the ${input.preset} video preset.` };
  },
  precondition: (ctx) => requireExportable(ctx),
};

/**
 * setProfileToggle flips the live profile overlay on or off: whether the
 * Tour-de-France-style data band is composited into the preview and the recording.
 * It merges just the `enabled` flag over the wizard's profile settings, so the
 * design, units, and language the user already chose survive the toggle.
 * Refused by {@link requireExportable}: the overlay ships with the export. Returns a structured
 * failure when the wizard is closed.
 */
export const setProfileToggle: StudioToolDefinition<"studio.video.profile.toggle"> = {
  handler: (ctx, input) => {
    const gate = requireExportable(ctx);
    if (gate) {
      return gate;
    }

    if (!currentPlan(ctx)) {
      return wizardClosed;
    }

    voidRecording(ctx);
    ctx.ui.getState().setVideoExportProfile({ enabled: input.enabled });

    return {
      ok: true,
      summary: `${input.enabled ? "Enabled" : "Disabled"} the video profile overlay.`,
    };
  },
  precondition: (ctx) => requireExportable(ctx),
};

/**
 * setProfileDesign switches the live profile overlay's design: `graph` (the full
 * Tour-de-France elevation curve with a moving readout), `strip` (the compact
 * stats band), or `minimal` (a single distance-to-go chip). It merges just the
 * `design` field over the wizard's profile settings so the enable flag, units,
 * and language are left as they were. Feature-gated. Returns a structured failure
 * when the wizard is closed.
 */
export const setProfileDesign: StudioToolDefinition<"studio.video.profile.design.set"> = {
  handler: (ctx, input) => {
    const gate = requireExportable(ctx);
    if (gate) {
      return gate;
    }

    if (!currentPlan(ctx)) {
      return wizardClosed;
    }

    voidRecording(ctx);
    ctx.ui.getState().setVideoExportProfile({ design: input.design });

    return { ok: true, summary: `Set the video profile design to ${input.design}.` };
  },
  precondition: (ctx) => requireExportable(ctx),
};

/**
 * setProfileUnits sets the video-scoped units the profile overlay formats with:
 * the `length` unit (metric/imperial), the `pace` form (per-time/per-distance) and
 * the `slope` unit (degrees/percentage). They are local to the export: the overlay
 * reads them straight into the param-based formatters, never touching the global
 * preferences or the map. It merges all three fields over the wizard's profile
 * settings, leaving the enable flag, design, and language untouched. Feature-gated.
 * Returns a structured failure when the wizard is closed.
 */
export const setProfileUnits: StudioToolDefinition<"studio.video.profile.units.set"> = {
  handler: (ctx, input) => {
    const gate = requireExportable(ctx);
    if (gate) {
      return gate;
    }

    if (!currentPlan(ctx)) {
      return wizardClosed;
    }

    voidRecording(ctx);
    ctx.ui
      .getState()
      .setVideoExportProfile({ length: input.length, pace: input.pace, slope: input.slope });

    return { ok: true, summary: "Set the video profile units." };
  },
  precondition: (ctx) => requireExportable(ctx),
};

/**
 * setProfileLanguage sets the video-scoped language the profile overlay localizes
 * its labels in. Like the units it is local to the export, merged as the sole
 * `language` field over the wizard's profile settings so the enable flag, design,
 * and units are left as they were. Feature-gated. Returns a structured failure when the
 * wizard is closed.
 */
export const setProfileLanguage: StudioToolDefinition<"studio.video.profile.language.set"> = {
  handler: (ctx, input) => {
    const gate = requireExportable(ctx);
    if (gate) {
      return gate;
    }

    if (!currentPlan(ctx)) {
      return wizardClosed;
    }

    voidRecording(ctx);
    ctx.ui.getState().setVideoExportProfile({ language: input.language });

    return { ok: true, summary: `Set the video profile language to ${input.language}.` };
  },
  precondition: (ctx) => requireExportable(ctx),
};

/**
 * addShot inserts a new keyframe into the plan (the tool mints its id), keeping
 * the shot list sorted by progress. Needs `video-organization-modes`: explicit shots are
 * the AI Director's vocabulary. Returns the minted id so a caller can target it next,
 * and a structured failure when the wizard is closed.
 */
export const addShot: StudioToolDefinition<"studio.video.shot.add"> = {
  handler: (ctx, input) => {
    const gate = requireOrganizationModes(ctx);
    if (gate) {
      return gate;
    }

    const plan = currentPlan(ctx);
    if (!plan) {
      return wizardClosed;
    }

    const id = mintShotId();
    const shots = insertShotSorted(plan.shots, { ...input, id });
    voidRecording(ctx);
    ctx.ui.getState().setVideoExportPlan({ ...plan, shots });

    return { data: { id }, ok: true, summary: `Added a camera shot at ${input.at}.` };
  },
  precondition: (ctx) => requireOrganizationModes(ctx),
};

/**
 * setShot edits one existing keyframe by id, merging the provided fields over it
 * and re-sorting the list when the progress moved (so the sorted-by-`at` invariant
 * holds). Needs `video-organization-modes`. Returns a structured failure when the wizard is
 * closed or no shot carries the id.
 */
export const setShot: StudioToolDefinition<"studio.video.shot.set"> = {
  handler: (ctx, input) => {
    const gate = requireOrganizationModes(ctx);
    if (gate) {
      return gate;
    }

    const plan = currentPlan(ctx);
    if (!plan) {
      return wizardClosed;
    }

    const { id, ...changes } = input;
    const existing = plan.shots.find((shot) => shot.id === id);
    if (!existing) {
      return { code: "not-found", error: `no camera shot with id ${id}`, ok: false };
    }

    // Member by member and not by a spread of the changes: a member the caller states as
    // `undefined` is one it left out, and a spread would write the `undefined` over the shot's.
    const merged: CameraShot = {
      ...existing,
      at: changes.at ?? existing.at,
      bearingMode: changes.bearingMode ?? existing.bearingMode,
      holdMs: changes.holdMs ?? existing.holdMs,
      pitchDeg: changes.pitchDeg ?? existing.pitchDeg,
      speedScale: changes.speedScale ?? existing.speedScale,
      zoom: changes.zoom ?? existing.zoom,
      ...(changes.bearingDeg === undefined ? {} : { bearingDeg: changes.bearingDeg }),
    };

    // Re-sort by dropping the shot and re-inserting the merged copy, so a moved
    // `at` lands it in the right place and the sorted invariant holds.
    const remaining = plan.shots.filter((shot) => shot.id !== id);
    const shots = insertShotSorted(remaining, merged);
    voidRecording(ctx);
    ctx.ui.getState().setVideoExportPlan({ ...plan, shots });

    return { ok: true, summary: `Edited camera shot ${id}.` };
  },
  precondition: (ctx) => requireOrganizationModes(ctx),
};

/**
 * removeShot drops one keyframe from the plan by id. Needs `video-organization-modes`. Returns a
 * structured failure when the wizard is closed or no shot carries the id, so a
 * stray remove is a clear no-op rather than a silent one.
 */
export const removeShot: StudioToolDefinition<"studio.video.shot.remove"> = {
  handler: (ctx, input) => {
    const gate = requireOrganizationModes(ctx);
    if (gate) {
      return gate;
    }

    const plan = currentPlan(ctx);
    if (!plan) {
      return wizardClosed;
    }

    if (!plan.shots.some((shot) => shot.id === input.id)) {
      return { code: "not-found", error: `no camera shot with id ${input.id}`, ok: false };
    }

    const shots = plan.shots.filter((shot) => shot.id !== input.id);
    voidRecording(ctx);
    ctx.ui.getState().setVideoExportPlan({ ...plan, shots });

    return { ok: true, summary: `Removed camera shot ${input.id}.` };
  },
  precondition: (ctx) => requireOrganizationModes(ctx),
};

/**
 * addHold inserts a hold-beat keyframe (the camera parks at a progress point for a dwell
 * while framing the route) into the plan, the tool minting its id, and keeps the list sorted.
 * Needs `video-organization-modes`: it is part of the director's vocabulary. Returns the minted
 * id, and a structured failure when the wizard is closed.
 */
export const addHold: StudioToolDefinition<"studio.video.shot.addHold"> = {
  handler: (ctx, input) => {
    const gate = requireOrganizationModes(ctx);
    if (gate) {
      return gate;
    }

    const plan = currentPlan(ctx);
    if (!plan) {
      return wizardClosed;
    }

    const id = mintShotId();
    const shot: CameraShot = {
      at: input.at,
      bearingMode: "follow",
      holdMs: input.holdMs,
      id,
      pitchDeg: input.pitchDeg,
      speedScale: 1,
      zoom: input.zoom,
    };
    const shots = insertShotSorted(plan.shots, shot);
    voidRecording(ctx);
    ctx.ui.getState().setVideoExportPlan({ ...plan, shots });

    return { data: { id }, ok: true, summary: `Added a ${input.holdMs} ms hold at ${input.at}.` };
  },
  precondition: (ctx) => requireOrganizationModes(ctx),
};

/**
 * orbit adds an orbit around a point (the camera holds at a progress fraction and sweeps its
 * heading through one or more full turns) by expanding the request into a run of fixed-bearing
 * keyframes the resolver sweeps between. Needs `video-organization-modes`: it is the director's
 * "circle this spot" verb. Returns a structured failure when the wizard is closed.
 */
export const orbit: StudioToolDefinition<"studio.video.orbit"> = {
  handler: (ctx, input) => {
    const gate = requireOrganizationModes(ctx);
    if (gate) {
      return gate;
    }

    const plan = currentPlan(ctx);
    if (!plan) {
      return wizardClosed;
    }

    voidRecording(ctx);
    let shots = plan.shots;
    for (const shot of orbitShots(input)) {
      shots = insertShotSorted(shots, shot);
    }

    ctx.ui.getState().setVideoExportPlan({ ...plan, shots });

    return { ok: true, summary: `Added an orbit of ${input.turns} turn(s) at ${input.at}.` };
  },
  precondition: (ctx) => requireOrganizationModes(ctx),
};

/**
 * getPlan returns the open wizard's current Camera Plan as the result data, so a
 * caller (the AI Director, a test) can read the authoritative plan the presets and
 * camera edits have built. Feature-gated. Returns a structured failure when the
 * wizard is closed.
 */
export const getPlan: StudioToolDefinition<"studio.video.plan.get"> = {
  handler: (ctx) => {
    const gate = requireVideoExport(ctx);
    if (gate) {
      return gate;
    }

    const plan = currentPlan(ctx);
    if (!plan) {
      return wizardClosed;
    }

    return { data: { plan }, ok: true, summary: "Read the current camera plan." };
  },
};

/**
 * previewStart begins a live camera fly of the wizard's plan on the dedicated wizard map, from
 * its first frame and with no frame captured, reporting progress into the UI store's status
 * slot. {@link startPreview} states the run, its warms and every way it ends. Feature-gated.
 */
export const previewStart: StudioToolDefinition<"studio.video.preview.start"> = {
  handler: (ctx) => {
    const gate = requireExportable(ctx);
    if (gate) {
      return gate;
    }

    return startPreview(ctx, { resume: false });
  },
  precondition: (ctx) => requireExportable(ctx),
};

/**
 * previewPlay resumes the preview a pause stopped in the air, from the frame nearest where it
 * was, flies on from the frame a seek parked the camera on, and flies the plan from its first
 * frame when there is neither. {@link startPreview} states the run, its warms, where it starts and
 * every way it ends. Feature-gated and map-guarded as previewStart is.
 */
export const previewPlay: StudioToolDefinition<"studio.video.preview.play"> = {
  handler: (ctx) => {
    const gate = requireExportable(ctx);
    if (gate) {
      return gate;
    }

    return startPreview(ctx, { resume: true });
  },
  precondition: (ctx) => requireExportable(ctx),
};

/**
 * previewPause pauses the live preview fly by stopping its run, and lands the status on idle,
 * from `previewing` and from `parked` alike.
 * The map's `previewPoses` restores the camera from before the preview as the run stops.
 *
 * A flight stopped in the air is remembered by how far it had flown, which
 * `studio.video.preview.play` resumes from. One stopped while it was still warming had flown
 * nothing, so whatever was paused before it stays paused. Feature-gated. Refused while a
 * recording runs, which no preview verb stops. With nothing in flight it only lands the status
 * on idle.
 */
export const previewPause: StudioToolDefinition<"studio.video.preview.pause"> = {
  handler: (ctx) => {
    const gate = requireVideoExport(ctx);
    if (gate) {
      return gate;
    }

    if (wizardRunOf(ctx).recording) {
      return recordingInFlight;
    }

    flights.get(ctx.ui)?.engine.pause();
    landIdle(ctx);

    return { ok: true, summary: "Paused the video preview." };
  },
};

/**
 * previewSeek jumps the preview to a progress fraction: it parks the wizard map's camera on the
 * resolved pose nearest the fraction and states the fraction in the status slot as `parked`,
 * which the wizard's scrubber reads. `parked` and neither `previewing` nor idle: the camera rests
 * on a frame of the flight, and nothing flies. Feature-gated and map-guarded.
 *
 * A seek asked for while a flight is in the air stops that flight and parks once the flight has
 * given the camera back, as it does after a flight a pause, a stop or a
 * cancel stopped a moment before: the stopped flight restores the camera it found as its map
 * call settles, and a pose parked ahead of that restore would be overwritten by it.
 *
 * The pose parked on is one of the route and the plan the wizard holds as the camera is parked.
 * A `studio.video.route.set` or an edit of the plan overtakes no seek, so the wizard is read
 * again once every wait has settled, the warms, the resolve and the stopped flights alike: where
 * it holds another route or another plan than the poses were resolved for, the seek warms and
 * resolves again, and where it holds no route any more the seek answers `not-found` and parks
 * nothing. A seek that stopped a flight and answers so leaves the status on idle.
 *
 * A seek waits on the route's two warms like any flight and starts neither twice, so a scrubber
 * dragged on a cold route sweeps the camera once. It installs no run of its own, so it is
 * overtaken and not aborted: a preview, a recording or a seek dispatched while it warms takes
 * the camera, as a close does, and the seek then parks nothing and answers
 * `data.parked: false`. The camera and the status therefore follow the seek dispatched last,
 * whichever warm settles last. A pause, a stop or a cancel takes no camera, so a seek still
 * warming goes on to park. A seek that parked answers `data.parked: true` and forgets a paused
 * flight: the next play flies on from the parked frame, which the `parked` status states, and
 * from the first frame once a pause or a stop has landed the status on idle.
 *
 * Refused while a recording runs, which no preview verb stops.
 */
export const previewSeek: StudioToolDefinition<"studio.video.preview.seek"> = {
  handler: async (ctx, input) => {
    const gate = requireExportable(ctx);
    if (gate) {
      return gate;
    }

    const map = ctx.videoMap;
    if (!map) {
      return mapNotMounted;
    }

    if (wizardRunOf(ctx).recording) {
      return recordingInFlight;
    }

    const video = ctx.ui.getState().videoExport;
    if (!video) {
      return wizardClosed;
    }

    if (!video.route) {
      return routeMissing;
    }

    const outcome = await flightOf(ctx, map, video).seek(input.fraction);
    if (outcome.ok) {
      return {
        data: { parked: true },
        ok: true,
        summary: `Seeked the video preview to ${input.fraction}.`,
      };
    }

    switch (outcome.reason) {
      case "aborted":
        return {
          data: { parked: false },
          ok: true,
          summary: `Left the video preview to a newer command: the seek to ${input.fraction} parked nothing.`,
        };
      case "failed":
        throw outcome.error;
      case "no-map":
        return mapNotMounted;
      case "no-route":
        return routeMissing;
    }
  },
  precondition: (ctx) => requireExportable(ctx),
};

/**
 * previewStop stops the live preview: it stops the run, which restores the camera, returns the
 * status to idle and forgets a paused flight, so the next play starts from the first frame.
 * Feature-gated. Refused while a recording runs, which no preview verb stops.
 */
export const previewStop: StudioToolDefinition<"studio.video.preview.stop"> = {
  handler: (ctx) => {
    const gate = requireVideoExport(ctx);
    if (gate) {
      return gate;
    }

    if (wizardRunOf(ctx).recording) {
      return recordingInFlight;
    }

    flights.get(ctx.ui)?.engine.stop();
    landIdle(ctx);

    return { ok: true, summary: "Stopped the video preview." };
  },
};

/**
 * record captures and encodes the wizard's plan into a video on the dedicated wizard map,
 * through the engine's `record`, which states its progress (preparing, recording, encoding) in
 * the UI store's status slot. The blob and its extension are kept for a later download.
 * Feature-gated.
 *
 * - **What it records is what the wizard shows.** A change to the plan, the route, the overlay
 *   settings or the glyph while it runs stops it ({@link voidRecording}).
 * - **The run opens before the warms,** so a cancel during a warm stops this run before it
 *   captures a frame, and its sweep with it.
 * - **A stopped run keeps no file,** whatever the recorder resolved: a recorder a host supplies
 *   may finish a file after its signal aborted, and that file is the plan's no longer.
 *
 * Returns a structured failure, never throwing: `no-map` when the wizard map is not mounted
 * and when it could not start a capture, which the recorder states as `reason: "unavailable"`,
 * `no-session` when the wizard is closed, `not-found` when it holds no route, `conflict` when
 * a change stopped the run, `canceled` when a cancel, a close or a newer recording
 * did, and `internal` with the recorder's own message when the recorder failed (a missing
 * encoder peer, a surface or capture that could not be built, an encode that threw) or
 * resolved no video and no reason. Every exit, a throw from a warm or the recorder included,
 * returns the status to idle unless a newer run or a stop already took it over.
 */
export const record: StudioToolDefinition<"studio.video.record"> = {
  handler: async (ctx) => {
    const gate = requireExportable(ctx);
    if (gate) {
      return gate;
    }

    const map = ctx.videoMap;
    if (!map) {
      return mapNotMounted;
    }

    const video = ctx.ui.getState().videoExport;
    if (!video) {
      return wizardClosed;
    }

    if (!video.route) {
      return routeMissing;
    }

    // The recording takes the camera: the engine stops the run before it and overtakes a seek
    // still warming, and a preview stopped here reads no later status as its own.
    const engine = flightOf(ctx, map, video);
    const run = wizardRunOf(ctx);
    run.sequence += 1;
    const recording = { outdated: false };
    run.recording = recording;

    let outcome: Awaited<ReturnType<VideoFlightEngine["record"]>>;
    try {
      outcome = await engine.record();
    } finally {
      if (run.recording === recording) {
        run.recording = null;
      }
    }

    if (outcome.ok) {
      run.recorded = { blob: outcome.blob, extension: outcome.extension };

      return { ok: true, summary: "Recorded the video." };
    }

    switch (outcome.reason) {
      case "aborted":
        return recordingStopped(recording);
      // A failed run is not a cancel: the recorder's message names what went wrong and, for a
      // missing encoder peer, the install that fixes it.
      case "failed":
        return { code: "internal", error: outcome.error.message, ok: false };
      case "no-frames":
        return { code: "internal", error: "recording produced no video", ok: false };
      case "no-map":
        return mapNotMounted;
      case "no-route":
        return routeMissing;
      case "unavailable":
        return recordingUnavailable;
    }
  },
  precondition: (ctx) => requireExportable(ctx),
};

/**
 * cancel stops the recording in flight through the engine's `stop`: the recorder leaves its
 * frame loop and the camera is restored, and the status returns to idle. Feature-gated.
 *
 * It stops a preview in flight as well, as a stop does, and its summary names the run it
 * stopped. With nothing in flight it only lands the status on idle.
 */
export const cancel: StudioToolDefinition<"studio.video.cancel"> = {
  handler: (ctx) => {
    const gate = requireVideoExport(ctx);
    if (gate) {
      return gate;
    }

    wizardRunOf(ctx).recording = null;
    const stopped = flights.get(ctx.ui)?.engine.stop() ?? null;
    landIdle(ctx);

    if (stopped === "record") {
      return { ok: true, summary: "Cancelled the video recording." };
    }

    return {
      ok: true,
      summary:
        stopped === "preview"
          ? "Stopped the video preview."
          : "No video recording or preview is in progress.",
    };
  },
};

/**
 * download saves the last recorded video to disk through the host's `saveFile` seam, which
 * the itinerary export uses too. It names the file as `studio.itinerary.export` does: from the
 * published itinerary's name in the cache and the segment the wizard is narrowed to, with the
 * recording's container extension. With no published entry in the cache, the open wizard's
 * itinerary id names the file. Feature-gated. Returns a structured failure when no recording is
 * available: none was made since the wizard opened, it was stopped, or a change to the plan,
 * the route or the overlay dropped it ({@link voidRecording}).
 *
 * The recording arrives as a `Blob`, because a browser encoder is what produced it, and the
 * seam carries BYTES, so the conversion happens here, at the one place holding a platform
 * object that a native shell, a worker or a server-side host has no use for.
 */
export const download: StudioToolDefinition<"studio.video.download"> = {
  handler: async (ctx) => {
    const gate = requireExportable(ctx);
    if (gate) {
      return gate;
    }

    const recorded = wizardRunOf(ctx).recorded;
    if (!recorded) {
      return { code: "not-found", error: "no recorded video to download", ok: false };
    }

    const video = ctx.ui.getState().videoExport;
    const itineraryId = video?.itineraryId ?? "video";
    // Named as `studio.itinerary.export` names its file, from the PUBLISHED itinerary (the one a
    // video records) and the segment the wizard is narrowed to, so every studio download reads
    // alike. With no published entry in the cache, the itinerary's id names it.
    const published = ctx.api?.cache.get({
      id: itineraryId,
      kind: "itinerary",
      surface: "published",
    });
    const filename =
      published === undefined
        ? `${itineraryId}.${recorded.extension}`
        : buildExportFilename(exportFileStem(published, video?.segmentId), recorded.extension);
    // Through the host's seam and nothing else. A fallback to the browser's own would build an
    // anchor in a document a Node, worker or agent host does not have, so the context names the
    // seam (see `StudioToolContext.saveFile`).
    ctx.saveFile(
      {
        bytes: await recorded.blob.arrayBuffer(),
        contentType: recorded.blob.type === "" ? undefined : recorded.blob.type,
      },
      filename,
    );

    return { ok: true, summary: "Downloaded the recorded video." };
  },
  precondition: (ctx) => requireExportable(ctx),
};
