import type { Map as MapLibreMap } from "maplibre-gl";

import type { LayerRank } from "../../layers/rules/order.js";

/**
 * beforeIdForRank resolves the `beforeId` that inserts a layer of the given rank into its
 * deterministic position. It walks the live layer ids in their current draw order (bottom
 * to top) and returns the first one that is tracked AND ranks strictly higher: the new
 * layer inserts directly beneath it, so it lands above every lower-or-equal-ranked tracked
 * layer and below every higher-ranked one. When no tracked layer ranks higher it returns
 * undefined, meaning "add on top".
 *
 * The ids come from `getLayersOrder` rather than `getStyle`: only the id is weighed, and
 * `getStyle` serializes the entire style document on every call, a cost this resolver
 * would pay once per insertion, and a terrain switch replays every slot through it.
 *
 * Only tracked layers are weighed, so untracked base-style layers are never chosen as an
 * anchor and stay beneath the ranked ones.
 *
 * The registry has to be passed in rather than derived from the style, which is why this is
 * a function over state rather than a pure ordering: MapLibre's style carries no notion of
 * who added a layer or why, so the only way to tell a ranked layer from a base-style layer is
 * to have recorded it at insertion time.
 *
 * @param map The map whose live layers are walked.
 * @param layerRankById The rank of every tracked layer, by id.
 * @param rank The rank of the layer about to be inserted.
 * @returns The id to insert before, or `undefined` to add on top.
 */
export const beforeIdForRank = (
  map: MapLibreMap,
  layerRankById: ReadonlyMap<string, number>,
  rank: LayerRank,
): string | undefined => {
  for (const id of map.getLayersOrder()) {
    const otherRank = layerRankById.get(id);
    if (otherRank !== undefined && otherRank > rank) {
      return id;
    }
  }

  return undefined;
};
