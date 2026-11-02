/**
 * The paint diff a layer drawn again is written through: which of its paint properties changed,
 * and whether two specifications of one layer differ in their paint alone, which a live layer
 * takes through `setPaintProperty` without being rebuilt.
 */

import type { AddLayerObject, PaintPropertyEntry } from "maplibre-gl";

/** A paint property of a layer of any kind, as MapLibre names and types it. */
type PaintProperty = NonNullable<PaintPropertyEntry>;

/** LayerPaint is the paint of a layer of any kind, by the names `setPaintProperty` takes. */
type LayerPaint = { readonly [K in PaintProperty["name"]]?: PaintProperty["value"] };

/** paintOf reads the paint a layer states, and none for a layer that states no paint. */
export const paintOf = (layer: AddLayerObject): LayerPaint =>
  "paint" in layer && layer.paint !== undefined ? layer.paint : {};

/**
 * paintProperties lists the properties a paint states. `Object.keys` answers `string[]` for any
 * object, and these are the keys of an object MapLibre's own types hold to its paint properties.
 */
export const paintProperties = (paint: LayerPaint): PaintProperty["name"][] =>
  Object.keys(paint) as PaintProperty["name"][];

/**
 * sameValue tells two values MapLibre would draw alike, written as JSON: a paint value, or a
 * layer specification whole. Read as `unknown` because nothing of either is read, only compared.
 */
export const sameValue = (a: unknown, b: unknown): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * sameButPaint tells whether two specifications of one layer differ in their paint alone, which
 * is the one difference a live layer takes without being rebuilt.
 */
export const sameButPaint = (a: AddLayerObject, b: AddLayerObject): boolean =>
  sameValue({ ...a, paint: undefined }, { ...b, paint: undefined });
