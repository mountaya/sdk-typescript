/**
 * STREETVIEW_MIN_ZOOM is the lowest zoom a Street View panorama is aimed from.
 *
 * Below it the coverage raster `MountayaMap.setStreetviewCoverage` draws is too coarse to tell a
 * road that holds imagery from the one beside it, so a pegman control is inert there, and a
 * surface that offers anything at a precise point of the map (a panorama, a place's details)
 * offers it from this zoom up.
 *
 * @example
 * ```ts
 * import { STREETVIEW_MIN_ZOOM } from "@mountaya/elements/layers";
 *
 * const aimable = (zoom: number): boolean => zoom >= STREETVIEW_MIN_ZOOM;
 * ```
 */
export const STREETVIEW_MIN_ZOOM = 13;
