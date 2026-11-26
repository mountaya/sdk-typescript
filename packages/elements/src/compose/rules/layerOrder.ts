import type { Map as MapLibreMap } from "maplibre-gl";

import type { LayerRank } from "../../layers/rules/order.js";

/**
 * lowestRankedAbove walks a draw order bottom to top and answers the first layer that is tracked
 * AND ranks strictly higher than `rank`, leaving `skipped` out of the walk, or undefined where no
 * tracked layer does.
 */
const lowestRankedAbove = (
  order: Iterable<string>,
  layerRankById: ReadonlyMap<string, number>,
  rank: number,
  skipped?: string,
): string | undefined => {
  for (const id of order) {
    const otherRank = id === skipped ? undefined : layerRankById.get(id);
    if (otherRank !== undefined && otherRank > rank) {
      return id;
    }
  }

  return undefined;
};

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
): string | undefined => lowestRankedAbove(map.getLayersOrder(), layerRankById, rank);

/**
 * placeRanked answers where a ranked layer is placed, or that it stays where it is.
 *
 * A ranked layer is placed beneath the lowest layer of a greater rank and above every other, so
 * layers of one rank stack in the order they were placed, and a base map's own layers, which
 * carry no rank, stay beneath every rank. A layer placed again at the rank it holds keeps its
 * place, and one placed again at another rank moves to the top of its new band: its own entry
 * is left out of the walk, so it never anchors against itself.
 *
 * Pure over the draw order and the registry, so a map placing a layer of the caller's own and a
 * double standing in for that map answer the same: the caller adds or moves the layer beneath
 * the answer, and records its rank.
 *
 * @param order The ids of the layers the style draws, bottom first.
 * @param layerRankById The rank of every layer the map placed, by id.
 * @param id The layer being placed.
 * @param rank The rank it is placed at.
 * @returns `null` where the layer is drawn at that rank already and stays where it is, and
 *   otherwise `beforeId`: the layer to insert it beneath, or `undefined` for the top.
 */
export const placeRanked = (
  order: readonly string[],
  layerRankById: ReadonlyMap<string, number>,
  id: string,
  rank: number,
): { readonly beforeId: string | undefined } | null =>
  order.includes(id) && layerRankById.get(id) === rank
    ? null
    : { beforeId: lowestRankedAbove(order, layerRankById, rank, id) };
