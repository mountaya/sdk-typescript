import { useEffect, useRef } from "react";

import { useMountayaLayersManifest } from "@mountaya/elements-react";
import type { MapClient } from "@mountaya/elements/editor";
import { permittedEnrichmentOverlays } from "@mountaya/studio";

import { useStudioViewer } from "../../headless/hooks/useStudioViewer.js";
import { useStudioViewerEntitlement } from "../../headless/hooks/useStudioViewerEntitlement.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioOverlaysEntitled } from "./useStudioOverlaysEntitled.js";

/**
 * useStudioEnrichment draws the store's active enrichments on the map, stacked over the active
 * overlay.
 *
 * `permittedEnrichmentOverlays` in `@mountaya/studio` resolves each active slug against the
 * manifest, and draws the points of interest only for a viewer who holds `map-pois` and every
 * other enrichment only for one who holds `map-overlays`. This hook is where that gate is
 * enforced: a slug can arrive from a link or a tool call without passing a panel, but every one
 * of them reaches the map through here, and an enrichment the viewer may not see costs no tile
 * request the API would refuse. The viewer is the one the studio's context states, read live, so
 * a viewer who stops holding an entitlement has the enrichments drawn under it removed, and a
 * context that states none draws none.
 *
 * What the binding adds to the rule:
 *
 * - **It diffs the set and never restates it.** A slug that entered is added with
 *   `addEnrichmentOverlay`, one that left is removed with `removeEnrichmentOverlay`, and one
 *   already drawn is left as it is. Restating the set would tear down and redraw every other
 *   slug's layers on each toggle, and the camera would ease into an active overlay's paint
 *   range again, which reads as the map pulling itself back after a reader zoomed out. A
 *   render that carries the same active set leaves the map untouched.
 * - **It removes the whole stack** when the hook unmounts or the client is replaced.
 * - **It draws the whole stack again for another manifest.** A manifest is read for one studio
 *   scope, and every tile URL of an overlay it lists names that scope, so an enrichment drawn
 *   from the manifest before is drawn from the one that replaced it rather than kept as it was.
 *
 * Everything that follows from a slot is the map client's: the layers land at their ranks, a
 * layer hidden before its overlay arrived is born hidden (the points-of-interest groups rely
 * on that), the camera eases into the overlay's paint range, and a terrain switch replays the
 * stack. The always-on zones and itineraries and the active overlay have hooks of their own.
 *
 * The manifest is the one the map holds, read with the map's own credential, so every hook on
 * a surface resolves a slug against the same one.
 *
 * @param client The map to draw on, or null while none is mounted.
 */
export const useStudioEnrichment = (client: MapClient | null): void => {
  const overlaysEntitled = useStudioOverlaysEntitled();
  const poisEntitled = useStudioViewerEntitlement(useStudioViewer(), "map-pois");
  const { manifest: layers } = useMountayaLayersManifest();
  const activeEnrichments = useUiStore((state) => state.activeEnrichments);

  // The slugs on the map, so each run diffs against what is drawn and not against what the
  // previous render asked for, and the manifest they were drawn from.
  const drawnSlugsRef = useRef<Set<string>>(new Set());
  const drawnFromRef = useRef<typeof layers>(null);

  useEffect(() => {
    if (!client || !layers) {
      return;
    }

    // Another manifest is another scope's catalogue: what was drawn from the one before goes, and
    // the diff below draws every permitted slug from this one.
    if (drawnFromRef.current !== null && drawnFromRef.current !== layers) {
      for (const slug of drawnSlugsRef.current) {
        client.removeEnrichmentOverlay(slug);
      }
      drawnSlugsRef.current = new Set();
    }
    drawnFromRef.current = layers;

    const permitted = permittedEnrichmentOverlays(
      layers,
      activeEnrichments,
      overlaysEntitled,
      poisEntitled,
    );
    const next = new Set(permitted.map((overlay) => overlay.slug));
    const drawn = drawnSlugsRef.current;

    // Departures first, so a slug that left releases its layers before the newcomers rank
    // themselves against what remains.
    for (const slug of drawn) {
      if (!next.has(slug)) {
        client.removeEnrichmentOverlay(slug);
      }
    }

    for (const overlay of permitted) {
      if (!drawn.has(overlay.slug)) {
        client.addEnrichmentOverlay(overlay);
      }
    }

    drawnSlugsRef.current = next;
  }, [client, layers, activeEnrichments, overlaysEntitled, poisEntitled]);

  // The teardown is an effect of its own because the one above must not clean up between runs:
  // a cleanup there would remove every slug before each diff and turn the diff back into a
  // restatement. Keyed on the client alone, so it reaches the client that drew the stack and
  // the next client starts from nothing drawn.
  useEffect(() => {
    if (!client) {
      return;
    }

    return () => {
      for (const slug of drawnSlugsRef.current) {
        client.removeEnrichmentOverlay(slug);
      }
      drawnSlugsRef.current = new Set();
      drawnFromRef.current = null;
    };
  }, [client]);
};
