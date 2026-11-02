import { useEffect, useMemo, useState } from "react";

import type { Layers, MountayaMap } from "@mountaya/elements";
import { errorFrom } from "@mountaya/elements/errors";

import { useMountayaMap } from "../headless/providers/MountayaElementsProvider.js";

/** What the manifest read has answered so far. */
export interface UseMountayaLayersManifestResult {
  /** The catalogue of the provider's map, or null until it has been read from that map. */
  readonly manifest: Layers | null;
  /**
   * Why the read failed, so a caller can show a real reason rather than a blank, and null
   * while this map's read has not failed. Always an `Error`, as every element's `onError` is:
   * the one the map rejected with, or a `MountayaElementsRejectionError` holding as its `cause`
   * a value that is no `Error`, which a seam of the host's own rejected with.
   */
  readonly error: Error | null;
}

/**
 * What a failed read reports where the map rejected with a value that is no `Error`: the
 * sentence `errorFrom` opens its wrap with.
 */
const MANIFEST_FAILURE =
  "The layers catalogue read failed. Check what the map's transport rejects with.";

/**
 * One map's answer: the catalogue read from it or the failure of that read, with the map both
 * belong to. Kept as one value so neither outlives the map it was read from.
 */
interface ManifestRead extends UseMountayaLayersManifestResult {
  readonly map: MountayaMap | null;
}

/** What a map answers before anything is read from it: the catalogue it already holds, if any. */
const heldBy = (map: MountayaMap | null): ManifestRead => ({
  error: null,
  manifest: map?.getLayers() ?? null,
  map,
});

/**
 * useMountayaLayersManifest reads the layers catalogue the map already holds.
 *
 * `MountayaMap.loadLayers()` caches for the life of the map and every terrain, overlay and
 * enrichment method resolves its slug through the same object, so a surface that draws off the
 * manifest and the map that draws the tiles are reading one catalogue, not two that agree most
 * of the time. Two caches over one endpoint is not merely wasteful: they can answer differently
 * across a credential change or a refetch, and the symptom is an overlay a picker offers and the
 * map refuses, which reads as a broken toggle.
 *
 * **Synchronous once resolved, not synchronous.** The initial state comes from
 * `MountayaMap.getLayers()`, which answers what the map is already holding and never fetches. A
 * COLD first mount therefore still renders once with `manifest` null, because nothing has read
 * the catalogue yet and something has to. What this avoids is the second mount: a surface that
 * opens a panel, closes it and opens it again reads the resolved catalogue in its first render
 * every time after the first, rather than flashing an empty list while a promise that resolved
 * minutes ago is awaited again.
 *
 * This is the manifest and nothing else, and that is its merit: a surface reading it renders when
 * the catalogue lands and never when the selection moves. {@link useMountayaLayers} answers the
 * same manifest beside the selection and the map's slots, which is what a PICKER wants, and
 * renders at each change of the selection; a surface that only looks something up in the
 * catalogue reads this one instead.
 *
 * The answer belongs to the map it was read from. A render that carries another map answers
 * what that map already holds and no failure, and one that carries no map answers nothing: a
 * replaced map never reads as the previous map's catalogue while its own read is in flight, and
 * a read that lands for a map the provider no longer holds is dropped.
 *
 * It follows the map's `layerschange` too. A map whose studio scope moves
 * (`MountayaMap.setLayersOrganization`) drops the catalogue it held, and this answers null until
 * the new scope's read lands, rather than the previous scope's overlays, whose tiles the new
 * scope may not draw.
 *
 * Inert with no map in context: the catalogue is the map's, so there is nothing to read yet
 * rather than an error to raise. A caller renders whatever it renders while `manifest` is null.
 */
export const useMountayaLayersManifest = (): UseMountayaLayersManifestResult => {
  const map = useMountayaMap();

  const [stored, setStored] = useState(() => heldBy(map));
  // Adjusted during render rather than in an effect, so no commit pairs this map with the
  // previous map's catalogue or its failure.
  const read = stored.map === map ? stored : heldBy(map);
  if (read !== stored) {
    setStored(read);
  }

  useEffect(() => {
    if (map === null) {
      return;
    }

    // `attached` rather than an AbortSignal: the read is cached on the map, so cancelling it
    // would throw away work the next mount needs. What must not happen is a write after the
    // caller has gone or the map was replaced, which is what this guards.
    let attached = true;
    const show = (manifest: Layers | null, error: Error | null): void => {
      setStored((current) =>
        current.map === map && current.manifest === manifest && current.error === error
          ? current
          : { error, manifest, map },
      );
    };

    const read = (): void => {
      // The synchronous read first, for a map whose catalogue landed between the render and
      // this effect, or through another reader. A provider handed its map after the style
      // loaded is the ordinary case, and the render above answered it already, which this then
      // leaves.
      const already = map.getLayers();
      if (already !== undefined) {
        show(already, null);

        return;
      }

      // Nothing held: a map not read yet, or one whose scope moved and dropped its catalogue,
      // which is then no longer shown.
      show(null, null);
      void map.loadLayers().then(
        (layers) => {
          if (attached) {
            show(layers, null);
          }
        },
        (cause: unknown) => {
          if (attached) {
            show(null, errorFrom(cause, MANIFEST_FAILURE));
          }
        },
      );
    };

    read();
    const release = map.on("layerschange", read);

    return () => {
      attached = false;
      release();
    };
  }, [map]);

  return useMemo(() => ({ error: read.error, manifest: read.manifest }), [read]);
};
