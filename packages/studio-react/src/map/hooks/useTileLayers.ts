import { useMemo } from "react";

import type { TileSource } from "@mountaya/elements";
import type { MapClient } from "@mountaya/elements/map-client";
import { useMountayaLayersManifest } from "@mountaya/elements-react";

import { useHeldTileSources } from "./useHeldTileSources.js";

/**
 * useTileLayers draws the viewer's itineraries and zones on a map client, from the layers
 * manifest of the map the enclosing `MountayaElementsProvider` states.
 *
 * Nothing is drawn while there is no client or the manifest has not landed. Once both are
 * present the itineraries' and the zones' sources are held through {@link useHeldTileSources},
 * so a client swap or an unmount takes down exactly those sources, and a source another hold
 * still names stays on the map. The manifest read authenticates as the map's client does.
 *
 * @param client - The map client to draw on, or null before it is ready.
 */
export const useTileLayers = (client: MapClient | null): void => {
  const { manifest: layers } = useMountayaLayersManifest();

  // Held on the manifest, so the list keeps its identity from one render to the next.
  const sources = useMemo<readonly TileSource[] | undefined>(
    () =>
      layers === null
        ? undefined
        : [...(layers.itineraries?.sources ?? []), ...(layers.zones?.sources ?? [])],
    [layers],
  );

  useHeldTileSources(client, sources);
};
