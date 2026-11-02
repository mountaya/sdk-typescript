/**
 * The geographic vocabulary this package speaks.
 *
 * Both types are structural subsets of MapLibre's own: a `BoundingBox` is what
 * `fitBounds` takes as an `LngLatBoundsLike` tuple, and a `FitBoundsPadding` mirrors its
 * padding option. Declaring them here rather than importing them means the geometry and
 * camera helpers below carry no `maplibre-gl` type dependency, so they are usable from a
 * worker, a server render, or a non-MapLibre renderer, and they still pass straight into
 * `map.fitBounds(...)` without translation.
 */

/**
 * LngLat is a `[longitude, latitude]` pair in WGS 84 degrees.
 *
 * Declared here rather than beside whichever helper needed it first, because more than one
 * did: the camera pipeline samples an itinerary in these, and the zone builders take one as a
 * centre. A second declaration of a two-number tuple costs nothing to write and is exactly
 * the kind of thing that stops being a tuple on one side only.
 *
 * It is a fixed-length tuple rather than GeoJSON's `Position`, which is `number[]` and may
 * carry an elevation. Where a third coordinate is meaningful, say so with `Position`.
 */
export type LngLat = [number, number];

/**
 * BoundingBox is `[west, south, east, north]` in WGS 84 degrees: the shape every
 * fit-bounds command speaks.
 */
export type BoundingBox = [number, number, number, number];

/**
 * FitBoundsPadding is the inset, in CSS pixels, the camera keeps between the fitted bounds
 * and each viewport edge.
 *
 * A single number pads all four edges equally; the per-edge object pads each side
 * independently, which is what an application reserves a larger bottom inset with when a
 * docked panel overlays the map, so the framed itinerary does not sit behind it.
 */
export type FitBoundsPadding =
  | number
  | { bottom: number; left: number; right: number; top: number };

/**
 * MapViewport is the renderer-agnostic camera state: where the map is centred, and how far in.
 *
 * It describes display state rather than an editing session, so it is declared with the
 * geographic vocabulary rather than in `./editor`. `./editor` and `./map-client` publish it too,
 * for a caller that is handed one there, and a renderer-free caller names a viewport without
 * taking the editor, which is what `timezoneViewport` needs in order to answer one.
 */
export interface MapViewport {
  center: LngLat;
  zoom: number;
}
