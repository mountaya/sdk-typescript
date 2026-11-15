import type { StudioToolDefinition } from "../../viewer/rules/context.js";

/**
 * roadAccessOpen opens the dialog telling about a restricted stretch: it seeds the slot with the
 * stretch, which is all the store holds.
 *
 * It runs no gate beyond its `embedding` capability, on the waypoint details dialog's reasoning:
 * the dialog changes nothing, and a visitor on an embed or a share link meets the same warning
 * on the route an author does.
 *
 * `agentHidden`, like every other dialog-opening verb: the co-pilot reads a segment's restrictions
 * out of the itinerary, and a dialog it opened would wait on a person to close it.
 */
export const roadAccessOpen: StudioToolDefinition<"studio.itinerary.segment.roadAccessOpen"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    ctx.ui.getState().setRoadAccessDialog(input);

    return {
      ok: true,
      summary: `Opened the ${input.kind} restriction on segment ${input.segmentId}.`,
    };
  },
};

/** roadAccessClose closes the dialog by clearing the slot. Ungated like its twin. */
export const roadAccessClose: StudioToolDefinition<"studio.itinerary.segment.roadAccessClose"> = {
  agentHidden: true,
  handler: (ctx) => {
    ctx.ui.getState().setRoadAccessDialog(null);

    return { ok: true, summary: "Closed the road-access dialog." };
  },
};
