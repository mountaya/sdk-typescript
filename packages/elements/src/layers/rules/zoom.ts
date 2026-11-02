/**
 * PaintedLayers is the part of a tile specification this module reads: every source, and the
 * zoom window each of its layers declares. A `/v1/tile-layers` overlay and a Tile API specification
 * both have it, which is why the argument names the shape rather than either type.
 */
export interface PaintedLayers {
  readonly layers: ReadonlyArray<{ readonly zoom_max: number; readonly zoom_min: number }>;
}

/**
 * paintZoomRange is the zoom window a specification PAINTS across, which is its layers' and not
 * its sources'.
 *
 * A source's `zoom_min` and `zoom_max` say where its tiles are served. Past a source's `zoom_max`
 * the map overzooms the deepest tile it holds, and a layer drawing from that source keeps
 * painting to its own `zoom_max`: a points-of-interest source served to zoom 15 carries layers
 * drawn to 22, as terrain served to 14 does. So the window runs from the lowest `zoom_min` to the
 * highest `zoom_max` across every layer of every source. A source's own `zoom_max` belongs where
 * the renderer reads it, as that source's `maxzoom`, and it bounds nothing here.
 *
 * `null` for sources that hold no layer: nothing paints at any zoom, so a camera eased into the
 * window would have nowhere to go.
 */
export const paintZoomRange = (
  sources: readonly PaintedLayers[],
): { readonly maxzoom: number; readonly minzoom: number } | null => {
  let minzoom = Number.POSITIVE_INFINITY;
  let maxzoom = Number.NEGATIVE_INFINITY;

  for (const source of sources) {
    for (const layer of source.layers) {
      minzoom = Math.min(minzoom, layer.zoom_min);
      maxzoom = Math.max(maxzoom, layer.zoom_max);
    }
  }

  return Number.isFinite(minzoom) && Number.isFinite(maxzoom) ? { maxzoom, minzoom } : null;
};
