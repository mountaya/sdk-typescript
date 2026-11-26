/**
 * Which of a map's layers a point query asks the renderer about.
 *
 * A map answers for what it drew, never for its base map: an unscoped hit-test answers the base
 * map's roads and landuse too, which is no answer to "what did I click on". So each query names
 * the layers the map placed in its rank bands ({@link LayerRank}), and of those only the ones the
 * live style still holds, since a renderer refuses a layer it does not hold where it could have
 * skipped it, and a layer is gone for a beat as a base-map switch replays the map.
 */

import { LayerRank } from "../../layers/rules/order.js";

/** PointQuery names a map's point queries by what each answers. */
export type PointQuery = "features" | "itineraries" | "pois" | "zones";

/**
 * The bands each query but `features` reads: the itinerary's routed lines and its waypoints, the
 * points of interest, and the zones. `features` reads every band.
 */
const queryBands: Readonly<Record<Exclude<PointQuery, "features">, readonly number[]>> = {
  itineraries: [LayerRank.ITINERARY_LINE, LayerRank.ITINERARY_POINT],
  pois: [LayerRank.POI],
  zones: [LayerRank.ZONE],
};

/**
 * queryLayerIds answers the layers a point query asks the renderer about, in the order the map
 * placed them: every layer the map placed in a band the query reads that the live style holds.
 *
 * @param query The query.
 * @param ranks The rank of every layer the map placed, by id, in the order it placed them.
 * @param isLive Whether the live style holds a layer.
 * @returns The layer ids, or null where none is left, which asks the renderer nothing.
 */
export const queryLayerIds = (
  query: PointQuery,
  ranks: ReadonlyMap<string, number>,
  isLive: (id: string) => boolean,
): readonly string[] | null => {
  const bands = query === "features" ? null : queryBands[query];
  const ids = [...ranks]
    .filter(([id, rank]) => (bands === null || bands.includes(rank)) && isLive(id))
    .map(([id]) => id);

  return ids.length === 0 ? null : ids;
};
