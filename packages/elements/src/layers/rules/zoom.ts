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

/**
 * zoomIntoRange answers the zoom a camera moves to so that a window of zooms paints, or null where
 * it stays where it is.
 *
 * A layer outside its zoom window paints nothing and reports nothing, so a camera below the window
 * moves up to its floor and one above it down to its ceiling: the nearer edge, the shortest move
 * that shows the content. A camera inside the window, its edges included, stays, and so does any
 * camera before a window with an end that is no finite number or a floor above its ceiling, which
 * no move satisfies.
 *
 * @param zoom The camera's zoom.
 * @param window The zoom window a specification paints across ({@link paintZoomRange}), or one a
 *   layer states.
 * @returns The zoom to move to, or null to stay.
 *
 * @example
 * ```ts
 * import { zoomIntoRange } from "@mountaya/elements/layers";
 *
 * zoomIntoRange(6, { maxzoom: 14, minzoom: 10 }); // 10
 * zoomIntoRange(12, { maxzoom: 14, minzoom: 10 }); // null
 * ```
 */
export const zoomIntoRange = (
  zoom: number,
  window: { readonly maxzoom: number; readonly minzoom: number },
): number | null => {
  const { maxzoom: max, minzoom: min } = window;
  if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) {
    return null;
  }

  if (zoom >= min && zoom <= max) {
    return null;
  }

  return zoom < min ? min : max;
};
