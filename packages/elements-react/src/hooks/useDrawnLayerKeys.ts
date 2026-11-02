import { useCallback, useSyncExternalStore } from "react";

import type { LayerRank } from "@mountaya/elements";

import { useMountayaMap } from "../headless/providers/MountayaElementsProvider.js";

/** What a tree with no map lists. One array, so the answer keeps its identity across renders. */
const NO_KEYS: readonly string[] = [];

/** What a tree with no map unsubscribes with: it subscribed to nothing, so it releases nothing. */
const releaseNothing = (): void => undefined;

/**
 * useDrawnLayerKeys reads the manifest keys the provider's map draws, and renders its caller
 * again whenever the map reports a change of what it draws or shows.
 *
 * The map's `displaychange` and its `drawnLayerKeys` are the pair `useSyncExternalStore` takes:
 * the getter answers one frozen array from a change to the next, and a new one after each. So
 * the caller renders once per change, whoever made it (another surface, a handler, the caller
 * itself), and never for a camera move. A reading made in that render, `isKeyVisible` or
 * `layerIdsForKey`, is as current as the list.
 *
 * @param rank Narrows the list to the keys drawn at one rank. Every drawn key when omitted.
 * @returns The keys, in the order their layers were mounted. Empty with no map and in a server
 *   render.
 */
export const useDrawnLayerKeys = (rank?: LayerRank): readonly string[] => {
  const map = useMountayaMap();

  const subscribe = useCallback(
    (onChange: () => void) => (map === null ? releaseNothing : map.on("displaychange", onChange)),
    [map],
  );
  const drawn = useCallback(() => (map === null ? NO_KEYS : map.drawnLayerKeys(rank)), [map, rank]);

  return useSyncExternalStore(subscribe, drawn, drawn);
};
