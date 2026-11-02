import type { StudioToolDefinition } from "../../viewer/rules/context.js";

/**
 * setOverlayTimestamp sets the timestamp shared by time-aware overlays (e.g. the
 * weather tiles and the hillshade sun azimuth), or clears it back to now when
 * passed null. ctx is the first positional parameter.
 */
export const setOverlayTimestamp: StudioToolDefinition<"studio.overlay.timestamp.set"> = {
  handler: (ctx, input) => {
    ctx.ui.getState().setOverlayTimestamp(input.timestamp);

    return {
      ok: true,
      summary: input.timestamp
        ? `Set the overlay time to ${input.timestamp}.`
        : "Cleared the overlay time to now.",
    };
  },
};
