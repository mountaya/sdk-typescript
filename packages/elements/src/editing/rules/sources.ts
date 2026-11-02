import type { GeoJSONSource, Source } from "maplibre-gl";

/**
 * isGeoJsonSource reads whether a source of the style is a GeoJSON one, by the type the source
 * states, which is what tells the one kind whose data is replaced in place (`setData`) from the
 * tile sources the style's source union also admits.
 */
export const isGeoJsonSource = (source: Source | undefined): source is GeoJSONSource =>
  source?.type === "geojson";
