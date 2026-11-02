import type { MapClient } from "@mountaya/elements/map-client";
import type { TileSpecification } from "@mountaya/elements/style";

import { useHeldTileSources } from "./useHeldTileSources.js";

/**
 * useSpecificationLayers draws the sources a tile specification lists on a map client, an
 * itinerary's or a collection's, for as long as the caller is mounted with it.
 *
 * The specification is drawn as it is served: what an itinerary or a collection exposes to the
 * caller is decided where the specification is answered. Nothing is drawn while there is no
 * client or no specification, so a caller with nothing configured hands `undefined`. Each source
 * is held through {@link useHeldTileSources}: a change of the specification or of the client
 * takes down what the previous one drew, and a source another hold still names stays on the map.
 *
 * @param client - The map client to draw on, or null before it is ready.
 * @param specification - The specification to draw, or `undefined` while it loads or where none
 * is configured.
 */
export const useSpecificationLayers = (
  client: MapClient | null,
  specification: TileSpecification | undefined,
): void => {
  useHeldTileSources(client, specification?.sources);
};
