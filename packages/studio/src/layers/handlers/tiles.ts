import type { StudioToolDefinition } from "../../viewer/rules/context.js";

/**
 * refreshItineraryTiles tells the map to refetch every itinerary vector tile in place, so a
 * change made on the server (a freshly imported GPX, a route computed again) shows at the
 * current camera without a pan or a zoom change to evict the cache. The write-through path
 * drives it on each successful itinerary mutation; this tool exposes the same seam to the agent
 * so an automated flow that landed work on the server can sync the map without a UI mutation.
 *
 * A `revision` token rides the tiles' `revision` query parameter, which serves the latest
 * content under a token-scoped immutable cache entry; without one the map busts its cache by
 * the wall clock over the itinerary tile sources it holds mounted. With no map mounted it
 * answers `no-map` rather than throwing. ctx is the first positional parameter.
 */
export const refreshItineraryTiles: StudioToolDefinition<"studio.itinerary.tiles.refresh"> = {
  handler: (ctx, input) => {
    if (!ctx.map) {
      return { code: "no-map", error: "no map is currently mounted", ok: false };
    }

    ctx.map.refreshItineraryTiles(input.revision);

    return { ok: true, summary: "Refreshed itinerary tiles." };
  },
};
