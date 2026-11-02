import type { StudioToolDefinition } from "../../viewer/rules/context.js";

/**
 * detailsOpen opens the details dialog on one waypoint: it seeds the slot with the id, which is all
 * the store holds. The dialog reads the waypoint itself out of the open itinerary, so what it shows
 * follows a peer's rename or the co-pilot's edit rather than freezing at the click.
 *
 * It runs NO gate of its own beyond its `embedding` capability. The dialog is a READER first: what a
 * waypoint declares about itself (its services, its cut-off, how to reach it) is exactly what an
 * embed or share visitor wants from a marker they clicked, and the form half is withheld by the
 * dialog reading its own capability set, not by refusing the open.
 *
 * `agentHidden`, like every other dialog-opening verb: it opens a surface that then waits for a
 * human to fill it in, and the co-pilot already has `studio.itinerary.waypoint.setDetails` to write
 * the same fields in one call. A run that opened this instead would be asking the user to finish
 * its own work.
 */
export const detailsOpen: StudioToolDefinition<"studio.itinerary.waypoint.detailsOpen"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    ctx.ui.getState().setWaypointDetailsDialog({ waypointId: input.waypointId });

    return {
      ok: true,
      summary: `Opened the details dialog for waypoint ${input.waypointId}.`,
    };
  },
};

/** detailsClose closes the details dialog by clearing the slot. Ungated like its twin. */
export const detailsClose: StudioToolDefinition<"studio.itinerary.waypoint.detailsClose"> = {
  agentHidden: true,
  handler: (ctx) => {
    ctx.ui.getState().setWaypointDetailsDialog(null);

    return { ok: true, summary: "Closed the waypoint details dialog." };
  },
};
