import { useEffect, useRef } from "react";

import type { MapClient } from "@mountaya/elements/editor";
import { useMountayaLayersManifest } from "@mountaya/elements-react";
import { poiLayerVisibility } from "@mountaya/studio";

import { useUiStore } from "../../headless/hooks/useUiStore.js";

/**
 * useStudioPoiLayers shows and hides the render layers of the points-of-interest overlay to
 * match the store's active groups.
 *
 * `poiLayerVisibility` in `@mountaya/studio` answers each layer's visibility: a layer shows
 * when the group that owns its key is active, and a layer no group owns shows always. This
 * hook writes that answer with `client.setTileLayerVisibility`.
 *
 * It owns the layers' visibility and nothing else. Whether the overlay's tile source is on
 * the map is `useStudioEnrichment`'s, and the store keeps the active groups and the active
 * enrichments in step. The client records a layer's visibility before its source is added and
 * replays it across style reloads, so the order the hooks run in does not matter.
 *
 * **It writes only what changed.** The effect depends on the whole manifest, so a refetch that
 * answers an identical document runs it again, and one toggle runs it for every layer of
 * every group. Each write reaches the renderer's layout, which marks the style dirty and
 * schedules a repaint whether or not the value moved, so an unconditional pass turns one
 * checkbox into a repaint of dozens of layers. The last value written per layer is kept and
 * compared first.
 *
 * @param client The map whose layers are toggled, or null while none is mounted.
 */
export const useStudioPoiLayers = (client: MapClient | null): void => {
  const { manifest: layers } = useMountayaLayersManifest();
  const activePoiGroups = useUiStore((state) => state.activePoiGroups);

  // What was last written, and to which client. A visibility record lives on the client, so a
  // second client knows nothing and every layer is written again. Keeping the values without
  // the client would leave a remounted map missing the layers this hook believes it has set.
  const written = useRef<{ client: MapClient | null; visibility: Map<string, boolean> }>({
    client: null,
    visibility: new Map(),
  });

  useEffect(() => {
    if (!client || !layers) {
      return;
    }

    const wanted = poiLayerVisibility(layers, activePoiGroups);
    if (wanted.length === 0) {
      return;
    }

    if (written.current.client !== client) {
      written.current = { client, visibility: new Map() };
    }

    const { visibility } = written.current;
    for (const { layerId, visible } of wanted) {
      if (visibility.get(layerId) === visible) {
        continue;
      }

      visibility.set(layerId, visible);
      client.setTileLayerVisibility(layerId, visible);
    }
  }, [client, activePoiGroups, layers]);
};
