import type { AddLayerObject } from "maplibre-gl";

import type { LayerRank } from "../../layers/rules/order.js";

/**
 * LayerPlacement is the pair of stacking-registry operations a renderer borrows so its layers
 * land at their rank instead of on top of everything.
 *
 * The registry has to be the ONE the rest of a map's layers record into: `beforeIdForRank` picks
 * an anchor by walking the layers it knows about, so a private registry would see no overlays,
 * zones or POIs and would place against nothing, which renders as an itinerary drawn under its
 * own overlay rather than as an error.
 *
 * It arrives as a callback pair rather than as the map itself because a host builds every
 * borrower before the thing that owns the registry, and these are only ever invoked later,
 * during a paint. {@link MountayaMap.addLayer} is the same operation with the registry already
 * bound, and is what a host reaches for when it holds the façade rather than a raw map.
 */
export interface LayerPlacement {
  addLayerOrdered: (spec: AddLayerObject, rank: LayerRank) => void;
  forgetLayerRank: (layerId: string) => void;
}
