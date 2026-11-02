import type { Position } from "geojson";

/**
 * lngLatOf reads a position as the longitude and latitude a marker stands at, or null when it
 * states no finite pair. A position the wire left incomplete places no marker: one stood at 0, 0
 * would sit in the Gulf of Guinea, which is worse than none.
 *
 * @param position - A GeoJSON position, or nothing.
 * @returns The position's longitude and latitude, or null.
 */
export const lngLatOf = (position: Position | undefined): [number, number] | null => {
  const [lng, lat] = position ?? [];

  return lng !== undefined && lat !== undefined && Number.isFinite(lng) && Number.isFinite(lat)
    ? [lng, lat]
    : null;
};
