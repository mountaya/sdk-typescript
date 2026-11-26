/**
 * What a point query answers for each feature the renderer found: a GeoJSON feature, with the
 * layer that drew it and the source layer it was read from.
 *
 * A renderer answers a feature as an object of its own, with its whole layer, its source, a state
 * and the tile it was cut from. A host reads none of that, and a second renderer has none of it to
 * give, so a query answers what both can: the feature's id, its properties, its geometry, and which
 * layer drew it, once for each layer that drew it.
 */

import type { Geometry } from "geojson";

import type { QueriedFeature } from "./types.js";

/** The part of a feature a renderer answers that a query reads. */
interface RenderedFeature {
  readonly geometry: Geometry;
  readonly id?: number | string | undefined;
  readonly layer: { readonly id: string };
  readonly properties: Readonly<Record<string, unknown>> | null;
  readonly sourceLayer?: string | undefined;
}

/**
 * queriedFeature answers a feature a renderer found as a point query states it: its id where it
 * has one, its properties that are a string, a number, a boolean or null, its geometry, the id of
 * the layer that drew it, and the source layer where its layer reads a vector source.
 *
 * A property holding a list or an object is left out: a vector tile carries none, and a GeoJSON
 * source's one is the renderer's own encoding of it, which no two renderers write alike.
 *
 * @param feature The feature as the renderer answered it.
 */
export const queriedFeature = (feature: RenderedFeature): QueriedFeature => {
  const properties: Record<string, boolean | number | string | null> = {};
  for (const [key, value] of Object.entries(feature.properties ?? {})) {
    if (
      value === null ||
      typeof value === "boolean" ||
      typeof value === "number" ||
      typeof value === "string"
    ) {
      properties[key] = value;
    }
  }

  return {
    geometry: feature.geometry,
    ...(feature.id === undefined ? {} : { id: feature.id }),
    layer: feature.layer.id,
    properties,
    ...(feature.sourceLayer === undefined ? {} : { sourceLayer: feature.sourceLayer }),
    type: "Feature",
  };
};
