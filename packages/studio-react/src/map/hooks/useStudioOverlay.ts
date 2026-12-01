import { useEffect } from "react";

import { useMountayaLayersManifest } from "@mountaya/elements-react";
import type { MapClient } from "@mountaya/elements/editor";
import { permittedClassicOverlay } from "@mountaya/studio";

import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioOverlaysEntitled } from "./useStudioOverlaysEntitled.js";

/**
 * useStudioOverlay renders the user-selected category overlay (the store's activeOverlay
 * slug) onto the map.
 *
 * It resolves the slug to its overlay in the GET /v1/tile-layers manifest and hands that overlay
 * to `client.setCategoryOverlay`, the exclusive slot a category overlay is drawn in, so
 * changing the selection replaces the drawn set and clearing it (slug null) removes it. The
 * always-on zones + itineraries overlays are owned by useTileLayers; this hook owns only the
 * one active category overlay, so it keys off activeOverlay rather than churning the
 * always-on sources.
 *
 * Everything that follows from the slot is the map's, not this hook's: the layers
 * land at their ranks, a layer hidden before its overlay arrived is born hidden,
 * the camera eases into the overlay's paint range so an overlay that only paints
 * above (or below) the current zoom never reads as "I picked it but nothing
 * appeared", and a terrain switch (style reload) replays the whole thing.
 *
 * What stays here is the query scope: the right-click overlay-feature query is
 * pointed at the active overlay's vector layers, so a vector overlay (e.g.
 * weather) reads its feature under the cursor while a raster overlay yields no
 * vector layers and the query stays a no-op. The scope is cleared on cleanup and
 * whenever no overlay is active, so the readout never leaks the previous
 * overlay's features. It is a desired scope re-read on each query rather than
 * anything drawn, which is why it needs no replay.
 *
 * The overlay drawn is `permittedClassicOverlay` of `@mountaya/studio`, which is where the
 * `map-overlays` gate is enforced for the classic slot. The scope in view answers that gate, from
 * the organization's agreement and, under a publishable key, its safety rules, and a slug can
 * arrive from a link, an embed prop or an agent tool call without passing the layers panel, so a
 * viewer without the entitlement is drawn no overlay and fires no tile request the API would
 * refuse. The viewer is the one the studio's context states, read live, and a context that states
 * none draws no overlay. The store keeps the slug, so it draws once the viewer's entitlement
 * lands, as it does when the reader switches into a scope that answers it.
 *
 * @param client The map to draw on, or null while none is mounted.
 */
export const useStudioOverlay = (client: MapClient | null): void => {
  const overlaysEntitled = useStudioOverlaysEntitled();
  const { manifest: layers } = useMountayaLayersManifest();
  const activeOverlay = useUiStore((state) => state.activeOverlay);

  useEffect(() => {
    if (!client) {
      return;
    }

    const overlay = layers
      ? permittedClassicOverlay(layers, activeOverlay, overlaysEntitled)
      : null;

    // Scope the right-click overlay-feature query to the active overlay's vector
    // layers (raster overlays carry none, so the scope stays empty and the query
    // is a no-op). Set every run so clearing the overlay resets it to nothing.
    const vectorLayerIds = (overlay?.sources ?? [])
      .filter((source) => source.type === "vector")
      .flatMap((source) => source.layers.map((layer) => layer.id));
    client.setOverlayQueryLayers(vectorLayerIds);

    client.setCategoryOverlay(overlay);

    return () => {
      client.setCategoryOverlay(null);
      client.setOverlayQueryLayers([]);
    };
  }, [client, layers, activeOverlay, overlaysEntitled]);
};
