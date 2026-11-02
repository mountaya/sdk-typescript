import { POINT_ZOOM } from "@mountaya/elements/camera";
import { segmentGeometries, segmentsForSelection } from "@mountaya/elements/data";
import { boundsOf } from "@mountaya/elements/geo";
import type { MapClient } from "@mountaya/elements/map-client";
import { DEGREES_PER_TURN } from "@mountaya/elements/units";

import type { ToolErrorCode, ToolFailure, ToolResult } from "../../bus/rules/types.js";
import type { MapAlert } from "../../chrome/stores/chrome.js";
import { studioSeamAbsences } from "../../seams/rules/seams.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";
import { ITINERARY_FIT_MAX_ZOOM } from "../rules/itineraryFit.js";

/**
 * ITINERARY_FIT_DEFAULT_PADDING is the breathing room (CSS pixels) the itinerary fit
 * keeps between the route and the viewport edges when a caller passes none, so the
 * in-app open-itinerary fit never frames edge-to-edge. The embed passes its own
 * profile-aware padding, which overrides this default.
 */
export const ITINERARY_FIT_DEFAULT_PADDING = 96;

/**
 * fitBounds is a client tool: it drives the map client (a leaf surface) to fit
 * the given bounds. Returns a failure result when no map is mounted rather than
 * throwing, so the agent receives a structured outcome.
 *
 * The padding, the zoom ceiling and the ease are the caller's, each left to the renderer when
 * it is absent: the embed frames a collection's extent with its profile-aware padding, the
 * itinerary fit's ceiling and `animate: false`, so its cold load jumps straight to the
 * collection under the loading cover, as `fitBoundsToSegment` does for an itinerary.
 */
export const fitBounds: StudioToolDefinition<"studio.map.fitBounds"> = {
  handler: (ctx, input) => {
    if (!ctx.map) {
      return { code: "no-map", error: "no map is currently mounted", ok: false };
    }

    ctx.map.fitBounds(input.bounds, input.padding, input.maxZoom, input.animate);

    return { ok: true, summary: "Map fitted to bounds." };
  },
};

/**
 * fitBoundsOrFly moves the camera to frame a result: when `bounds` is present it fits the
 * bounding box (preferred, since the box reveals the whole extent), otherwise it flies to
 * `point` at the given zoom. It is the shared camera move the search seam dispatches when
 * activating a result, so the same path runs whether a place pin (point + zoom), a polyline
 * way (bounds), or a POI (point) is selected. Returns a structured failure when no map is
 * mounted, so the agent still receives an outcome.
 */
export const fitBoundsOrFly: StudioToolDefinition<"studio.map.fitBoundsOrFly"> = {
  handler: (ctx, input) => {
    if (!ctx.map) {
      return { code: "no-map", error: "no map is currently mounted", ok: false };
    }

    if (input.bounds) {
      ctx.map.fitBounds(input.bounds);

      return { ok: true, summary: "Map fitted to bounds." };
    }

    if (input.point) {
      ctx.map.setViewport({ center: input.point, zoom: input.zoom ?? POINT_ZOOM });

      return { ok: true, summary: "Map flown to point." };
    }

    // The contract refuses an input that names neither, so this answers only a handler reached
    // past it.
    return {
      code: "invalid-input",
      error: "fitBoundsOrFly requires either bounds or point",
      ok: false,
    };
  },
};

/**
 * fitBoundsToSegment fits the viewport to a segment's geometry (null = the whole itinerary).
 * It composes the itinerary selectors with the map's boundsOf helper to derive the box, then
 * issues a camera command on the map client. It bakes the outdoor-friendly framing every
 * itinerary fit wants: a default breathing padding when the caller passes none (so the in-app
 * open-itinerary fit is never edge-to-edge) and a default maxZoom ceiling (so a short route
 * frames with its surroundings rather than zooming to street level).
 *
 * A caller's explicit padding and maxZoom override the defaults: the embed forwards its
 * profile-aware padding so the route clears the docked profile, plus `animate: false` so its
 * cold-load framing jumps straight to the route (no visible pan) under the loading cover.
 * Returns a structured failure and never throws: `no-map` with no map mounted, `no-session`
 * with no itinerary open, `not-found` for a segment the open itinerary does not hold and
 * `invalid-input` for a selection that holds no geometry to fit.
 */
export const fitBoundsToSegment: StudioToolDefinition<"studio.map.fitBoundsToSegment"> = {
  handler: (ctx, input) => {
    if (!ctx.map) {
      return { code: "no-map", error: "no map is currently mounted", ok: false };
    }

    const itinerary = ctx.ui.getState().activeItinerary;
    if (!itinerary) {
      return { code: "no-session", error: "no itinerary is currently open", ok: false };
    }

    const segments = segmentsForSelection(itinerary, input.segmentId);
    if (input.segmentId !== null && segments.length === 0) {
      return { code: "not-found", error: `segment not found: ${input.segmentId}`, ok: false };
    }

    const bounds = boundsOf(segmentGeometries(segments));
    if (!bounds) {
      return {
        code: "invalid-input",
        error:
          input.segmentId === null
            ? "the open itinerary has no geometry to fit"
            : `segment ${input.segmentId} has no geometry to fit`,
        ok: false,
      };
    }

    ctx.map.fitBounds(
      bounds,
      input.padding ?? ITINERARY_FIT_DEFAULT_PADDING,
      input.maxZoom ?? ITINERARY_FIT_MAX_ZOOM,
      input.animate,
    );

    return { ok: true, summary: "Map fitted to the segment." };
  },
};

/**
 * wrapBearing answers a bearing in degrees as the same heading between zero, included, and a
 * whole turn, excluded: 270 for minus 90, and zero for a whole turn.
 */
const wrapBearing = (bearing: number): number =>
  ((bearing % DEGREES_PER_TURN) + DEGREES_PER_TURN) % DEGREES_PER_TURN;

/**
 * applyCamera applies a partial camera view (center, zoom, bearing, pitch), leaving an omitted
 * channel where it is. It is the embed's default-view seam: the embedded studio dispatches the
 * publisher's captured anchor so the surface opens on exactly that view.
 *
 * The bearing is taken from half a turn west of north to a whole turn and handed to the map
 * client wrapped between zero and a whole turn ({@link wrapBearing}). `studio.map.getView`
 * answers the renderer's bearing, which is negative west of north, so a view read with that
 * verb is one this verb applies. The other bounds are the ones an embed's captured view is
 * clamped to, so a value that went through a snippet is always in range.
 *
 * With a center the client jumps to the full anchor at once (no fit-then-pan). Without one it
 * overlays the angle and the zoom on the current center. Returns a structured failure when no
 * map is mounted.
 */
export const applyCamera: StudioToolDefinition<"studio.map.applyCamera"> = {
  handler: (ctx, input) => {
    if (!ctx.map) {
      return { code: "no-map", error: "no map is currently mounted", ok: false };
    }

    // A bearing arrives west of north as a negative number or as one past half a turn. The map
    // client is handed the second spelling, the one an embed's captured view states.
    ctx.map.applyCamera(
      input.bearing === undefined ? input : { ...input, bearing: wrapBearing(input.bearing) },
    );

    return { ok: true, summary: "Default view applied." };
  },
};

/**
 * zoomIn is a client tool: it increments the map zoom by one step. Returns a
 * structured failure when no map is mounted rather than throwing, so the
 * agent receives an outcome. It is a view-level display verb that drives
 * only the map viewport. ctx is the first positional parameter.
 */
export const zoomIn: StudioToolDefinition<"studio.map.zoomIn"> = {
  handler: (ctx) => {
    if (!ctx.map) {
      return { code: "no-map", error: "no map is currently mounted", ok: false };
    }

    ctx.map.zoomIn();

    return { ok: true, summary: "Zoomed in." };
  },
};

/**
 * zoomOut is a client tool: it decrements the map zoom by one step. Returns
 * a structured failure when no map is mounted rather than throwing. It is a
 * view-level display verb that drives only the map viewport.
 */
export const zoomOut: StudioToolDefinition<"studio.map.zoomOut"> = {
  handler: (ctx) => {
    if (!ctx.map) {
      return { code: "no-map", error: "no map is currently mounted", ok: false };
    }

    ctx.map.zoomOut();

    return { ok: true, summary: "Zoomed out." };
  },
};

/**
 * resetNorth is a client tool: it resets the map bearing and pitch to north
 * (top-down). Returns a structured failure when no map is mounted. It is a
 * view-level display verb that drives only the map viewport.
 */
export const resetNorth: StudioToolDefinition<"studio.map.resetNorth"> = {
  handler: (ctx) => {
    if (!ctx.map) {
      return { code: "no-map", error: "no map is currently mounted", ok: false };
    }

    ctx.map.resetNorth();

    return { ok: true, summary: "Map orientation reset to north." };
  },
};

/** Why a fix failed: the reasons a map client and a geolocation seam both answer. */
type GeolocateFailureReason = "denied" | "no_api" | "unavailable";

/**
 * GeolocateFailure is what a failed fix comes to for one reason: the alert a reader is shown,
 * and the refusal the verb answers.
 */
interface GeolocateFailure {
  /**
   * A CODE and a severity, and no sentence. This package renders nothing and translates
   * nothing, so the surface resolves the code through `StudioStrings.alerts`, which ships every
   * language the studio does.
   */
  readonly alert: MapAlert;
  /** The refusal's code, of the bus's closed vocabulary. */
  readonly code: ToolErrorCode;
  /** The refusal's sentence, for a model and a log: the reason in parentheses, and what to do. */
  readonly error: string;
}

/**
 * geolocateFailures maps the reason a fix failed to its alert and its refusal: a denied
 * permission gets a settings-recovery cue and `forbidden`, an unreachable sensor reads as a
 * transient unavailability, a missing API surfaces the environment limitation.
 *
 * The last two answer `unavailable`, the code for what the device or the page does not give: a
 * position its sensor did not determine, and a page nothing locates from. Nothing went wrong in
 * the studio, so neither is `internal`, and the sentence carries which of the two it is.
 *
 * One table, read by {@link locateThroughMap} for a fix the map could not take and by
 * {@link locate} for a seam that locates nobody, so both raise the same alert and answer the
 * same refusal for one reason.
 */
const geolocateFailures: Record<GeolocateFailureReason, GeolocateFailure> = {
  denied: {
    alert: { code: "geolocate_denied", level: "warning" },
    code: "forbidden",
    error:
      "locate: the permission to read the device's position is refused (denied). Allow location for this site in the browser's settings, then locate again.",
  },
  no_api: {
    alert: { code: "geolocate_unsupported", level: "error" },
    code: "unavailable",
    error:
      "locate: nothing here reads the device's position (no_api). The environment has no geolocation API, or the studio names no geolocation seam.",
  },
  unavailable: {
    alert: { code: "geolocate_unavailable", level: "error" },
    code: "unavailable",
    error:
      "locate: the device gave no position (unavailable). Its sensor did not answer in time: locate again.",
  },
};

/**
 * failFix raises the alert of a fix that failed and answers its refusal.
 *
 * The alert is how a reader is told, and the refusal is how a caller is: a host or a model that
 * reads `ok` alone never takes a failed fix for a located device.
 */
const failFix = (ctx: StudioToolContext, reason: GeolocateFailureReason): ToolFailure => {
  const { alert, code, error } = geolocateFailures[reason];
  ctx.ui.getState().setMapAlert(alert);

  return { code, error, ok: false };
};

/**
 * The fixes in flight per studio, keyed by its UI store.
 *
 * The locating flag is one boolean and a fix is a dispatch: a double press, or the control and
 * an agent, put two in flight at once. Counted here, the flag is lowered by the last one to
 * settle and by no other.
 */
const fixesInFlight = new WeakMap<StudioToolContext["ui"], number>();

/**
 * locateThroughMap asks the map client for the device's position and frames it, with the
 * locating flag raised for as long as a fix is in flight, and answers the outcome.
 *
 * It is the one fix `studio.map.locate` and `studio.geolocate.confirm` share. A fix that fails
 * raises the alert {@link geolocateFailures} holds for its reason and answers that reason's
 * refusal ({@link failFix}): nothing is thrown. The map client owns the marker and the camera,
 * and this owns the flag, so the control reflects the fix in flight without subscribing to the
 * client.
 */
export const locateThroughMap = async (
  ctx: StudioToolContext,
  map: MapClient,
): Promise<ToolResult<undefined>> => {
  fixesInFlight.set(ctx.ui, (fixesInFlight.get(ctx.ui) ?? 0) + 1);
  ctx.ui.getState().setLocating(true);

  try {
    const result = await map.tryGeolocate();
    if (!result.ok) {
      return failFix(ctx, result.reason);
    }
  } finally {
    const left = (fixesInFlight.get(ctx.ui) ?? 1) - 1;
    if (left > 0) {
      fixesInFlight.set(ctx.ui, left);
    } else {
      fixesInFlight.delete(ctx.ui);
      ctx.ui.getState().setLocating(false);
    }
  }

  return { ok: true, summary: "Locating the device." };
};

/** noMapMounted is the refusal of a verb that drives a map while none is mounted. */
const noMapMounted: ToolFailure = {
  code: "no-map",
  error: "no map is currently mounted",
  ok: false,
};

/**
 * locate centers the map on the device's current location, or opens the studio's pre-prompt
 * when asking for it would prompt.
 *
 * The geolocation seam is asked what asking would do, and the answer decides:
 *
 * - `granted`: the map client takes the fix ({@link locateThroughMap}).
 * - `prompt` or `unknown`: the pre-prompt modal opens, and its confirm dispatches
 *   `studio.geolocate.confirm`, which takes the fix once the reader agrees. `unknown` is read
 *   as `prompt` because a seam that will not say what asking would do is the case the modal
 *   exists for.
 * - `denied`: the seam is asked all the same. A seam that refuses prompts nobody, and its
 *   reason tells two refusals apart. A reader who blocked the page (`denied`) is shown the
 *   pre-prompt, whose note points at the site's settings. A studio that locates nobody
 *   (`no_api`) has nothing to agree to and nothing to recover, so no prompt opens: the alert
 *   for that reason is raised and the answer is that reason's refusal, as it is for a fix the
 *   map could not take.
 *
 * A context that names no geolocation seam is answered by `studioSeamAbsences.geolocation`,
 * the inert form, which is that last case: a headless host is located through no page, and one
 * that locates people names its seam. Returns `no-map` when no map is mounted, before the seam
 * is asked or once it has answered, since a host may unmount the map meanwhile. It is a
 * view-level display verb that drives only the map viewport and the UI store.
 */
export const locate: StudioToolDefinition<"studio.map.locate"> = {
  handler: async (ctx) => {
    if (!ctx.map) {
      return noMapMounted;
    }

    const seam = ctx.geolocation ?? studioSeamAbsences.geolocation;
    const permission = await seam.permission();
    if (permission === "granted") {
      // Read again: a host may have unmounted the map while the seam was asked.
      const map = ctx.map;

      return map ? locateThroughMap(ctx, map) : noMapMounted;
    }

    if (permission === "denied") {
      const fix = await seam.locate();
      if (!fix.ok && fix.reason === "no_api") {
        return failFix(ctx, fix.reason);
      }
    }

    ctx.ui.getState().setGeolocatePromptOpen(true);

    return { ok: true, summary: "Opened the geolocate prompt." };
  },
};
