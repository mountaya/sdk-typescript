import { useEffect, useRef } from "react";

import type { Layers } from "@mountaya/elements";
import type { MapClient } from "@mountaya/elements/editor";
import { useMountayaLayersManifest } from "@mountaya/elements-react";
import {
  POIS_OVERLAY_SLUG,
  permittedEnrichmentOverlays,
  poiLayerVisibility,
} from "@mountaya/studio";

import { useStudioViewer } from "../../headless/hooks/useStudioViewer.js";
import { useStudioViewerEntitlement } from "../../headless/hooks/useStudioViewerEntitlement.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioOverlaysEntitled } from "./useStudioOverlaysEntitled.js";

/**
 * The drawing of the overlay a record of written values belongs to: the client it was written to,
 * the manifest the overlay was drawn from, and whether it is on the map at all.
 */
interface PoiDrawing {
  readonly client: MapClient;
  readonly drawn: boolean;
  readonly layers: Layers;
}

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
 * replays it across style reloads, so a first drawing takes the values whichever hook runs
 * first. Mount it after `useStudioEnrichment`, as `useStudioMapBindings` does, for the drawings
 * that follow (below).
 *
 * **It writes only what changed.** The effect depends on the whole manifest, so a refetch that
 * answers an identical document runs it again, and one toggle runs it for every layer of
 * every group. Each write reaches the renderer's layout, which marks the style dirty and
 * schedules a repaint whether or not the value moved, so an unconditional pass turns one
 * checkbox into a repaint of dozens of layers. The last value written per layer is kept and
 * compared first.
 *
 * **What it kept belongs to one drawing of the overlay.** A client forgets the visibility of
 * every layer it takes off the map, so the overlay drawn again comes back with every layer
 * shown. It is drawn again whenever `useStudioEnrichment` removes it and adds it back: from
 * another scope's manifest, after the last group was switched off and one back on, and for a
 * viewer who holds `map-pois` again.
 * Each of those ends the record, and every layer is written again. The client writes a value
 * after a removal queued before it, so with this hook mounted after `useStudioEnrichment` the
 * removal cannot forget what it writes.
 *
 * @param client The map whose layers are toggled, or null while none is mounted.
 */
export const useStudioPoiLayers = (client: MapClient | null): void => {
  const { manifest: layers } = useMountayaLayersManifest();
  const activePoiGroups = useUiStore((state) => state.activePoiGroups);
  // Whether the overlay is on the map, read through the gate `useStudioEnrichment` draws it by, so
  // the two hooks agree on every drawing. The slug alone is read from the store, so a toggle of
  // another enrichment renders nothing here.
  const poisActive = useUiStore((state) => state.activeEnrichments.includes(POIS_OVERLAY_SLUG));
  const overlaysEntitled = useStudioOverlaysEntitled();
  const poisEntitled = useStudioViewerEntitlement(useStudioViewer(), "map-pois");

  // What was last written, and for which drawing. A visibility record lives on the client and
  // lasts as long as the overlay holding the layer, so a second client, another manifest and
  // an overlay drawn again each know nothing, and every layer is written again.
  const written = useRef<{ drawing: PoiDrawing | null; visibility: Map<string, boolean> }>({
    drawing: null,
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

    const drawn =
      permittedEnrichmentOverlays(
        layers,
        poisActive ? [POIS_OVERLAY_SLUG] : [],
        overlaysEntitled,
        poisEntitled,
      ).length > 0;
    const held = written.current.drawing;
    if (held === null || held.client !== client || held.layers !== layers || held.drawn !== drawn) {
      written.current = { drawing: { client, drawn, layers }, visibility: new Map() };
    }

    const { visibility } = written.current;
    for (const { layerId, visible } of wanted) {
      if (visibility.get(layerId) === visible) {
        continue;
      }

      visibility.set(layerId, visible);
      client.setTileLayerVisibility(layerId, visible);
    }
  }, [client, activePoiGroups, layers, overlaysEntitled, poisActive, poisEntitled]);
};
