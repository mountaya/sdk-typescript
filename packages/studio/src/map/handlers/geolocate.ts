import type { StudioToolDefinition } from "../../viewer/rules/context.js";
import { locateThroughMap } from "./map.js";

/**
 * openGeolocatePrompt opens the studio's pre-prompt modal that asks the viewer
 * to share their location before the browser's own permission UI fires. The
 * modal lets the studio frame why it needs the fix and lets a previously-denied
 * viewer recover by deep-linking into site settings. ctx is the first positional
 * parameter.
 */
export const openGeolocatePrompt: StudioToolDefinition<"studio.geolocate.prompt.open"> = {
  handler: (ctx) => {
    ctx.ui.getState().setGeolocatePromptOpen(true);

    return { ok: true, summary: "Opened the geolocate prompt." };
  },
};

/**
 * closeGeolocatePrompt closes the pre-prompt modal without asking the browser
 * for a location fix.
 */
export const closeGeolocatePrompt: StudioToolDefinition<"studio.geolocate.prompt.close"> = {
  handler: (ctx) => {
    ctx.ui.getState().setGeolocatePromptOpen(false);

    return { ok: true, summary: "Closed the geolocate prompt." };
  },
};

/**
 * confirmGeolocate is the pre-prompt's confirm: it closes the modal and takes the fix through
 * the map client.
 *
 * The fix is `locateThroughMap`, the one `studio.map.locate` takes when asking is already
 * granted: the locating flag is raised while a fix is in flight (the geolocate control reads as
 * busy), a fix lands silently with the camera framed, and a denied permission, a sensor that
 * does not answer or a missing API each raises the alert for its reason and answers that
 * reason's refusal. Returns a structured failure when no map is mounted, with the modal closed
 * all the same.
 */
export const confirmGeolocate: StudioToolDefinition<"studio.geolocate.confirm"> = {
  handler: async (ctx) => {
    ctx.ui.getState().setGeolocatePromptOpen(false);

    if (!ctx.map) {
      return { code: "no-map", error: "no map is currently mounted", ok: false };
    }

    return locateThroughMap(ctx, ctx.map);
  },
};
