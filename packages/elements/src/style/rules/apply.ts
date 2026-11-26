/**
 * Turning a Tile API specification into MapLibre state.
 *
 * `GET /v1/{resource}/specification` answers a `TileSpecification`: an ordered list of
 * sources, each carrying its tile URL templates, zoom bounds and the render-layers that
 * draw from it. The spec is authored to be passed through (its own field descriptions say
 * "pass to the `tileSize` option of `map.addSource()`"), so this module is a mechanical
 * translation rather than an interpretation.
 *
 * It is worth having anyway, for three reasons a hand-rolled loop gets wrong: layers must
 * be added in the order the specification lists them or the paint order is wrong; a source
 * that is already registered must be skipped rather than re-added, because MapLibre throws
 * on a duplicate id; and removal has to happen layers-first, since MapLibre refuses to
 * remove a source that still has layers attached.
 */

import type { AddLayerObject, Map as MapLibreMap, SourceSpecification } from "maplibre-gl";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { printValue } from "../../errors/rules/print.js";
import type { TileSpecification } from "../../rules/types.js";

// Published from here, where a specification is applied, and declared in the package's own
// `rules/types.ts` as the Tile API's wire shape.
export type { TileSpecification } from "../../rules/types.js";

/**
 * The subset of the MapLibre map this module touches.
 *
 * Picked from MapLibre's own `Map` rather than declared structurally. A hand-written
 * structural interface would look more decoupled and is not: MapLibre's specification types
 * are interfaces, so they carry no implicit index signature and a `Record<string, unknown>`
 * is assignable to them in neither direction, so the "decoupled" version does not accept a
 * real map. This package is named for MapLibre; typing against it is honest.
 */
export type StyleTarget = Pick<
  MapLibreMap,
  "addSource" | "removeSource" | "getSource" | "addLayer" | "removeLayer" | "getLayer"
>;

/**
 * The layer kinds that read a raster source. The wire declares six; these are the two.
 *
 * `source-layer` and `filter` name a sub-layer and a feature predicate inside a VECTOR tile,
 * so neither is meaningful for these, and MapLibre does not ignore them. Its style validator
 * rejects the layer outright ("layer X requires a vector source"), which takes the whole
 * overlay down rather than the one property.
 *
 * A deny list rather than an allow list of the four vector kinds, because the failure is
 * asymmetric. A raster kind added to the contract and missed here emits a field MapLibre
 * refuses, loudly. A vector kind added and missed under an allow list would silently drop
 * the sub-layer that binds it to its data, and render nothing at all.
 */
const rasterLayerTypes: ReadonlySet<string> = new Set(["hillshade", "raster"]);

/** The kinds of source the contract declares, in the order a refusal names them. */
const tileSourceTypes: readonly string[] = ["vector", "raster", "raster-dem"];

/**
 * tileSourceSpec builds the object for `map.addSource()` from one specification entry.
 *
 * Exported for a caller adding sources to a map on its own schedule: a synchronous
 * add-and-assert path, or one that must interleave its own work between the source and the
 * layers. `applySpecification` is the same translation with the loop and the idempotence.
 *
 * A source of every kind states its tiles, its zoom range and, where the wire holds one, its
 * attribution. A `raster` and a `raster-dem` source also state the wire's `size` as MapLibre's
 * `tileSize`, and a `vector` source states none.
 *
 * @throws {MountayaElementsError} For a kind the contract does not declare, which a newer
 *   version of the Tile API may add: read as one this package knows, its tiles would be fetched
 *   and decoded as what they are not, with nothing reported.
 */
export const tileSourceSpec = (
  source: TileSpecification["sources"][number],
): SourceSpecification => {
  // Read as the wire wrote it, which may be a kind no version of the contract this package
  // speaks declares.
  const type: string = source.type;
  if (!tileSourceTypes.includes(type)) {
    throw new MountayaElementsError(
      `tileSourceSpec: type is ${printValue(type)} for the source ${printValue(source.id)}; ` +
        'a specification draws a "vector", a "raster" or a "raster-dem" source.',
    );
  }

  // What a source of every kind states. An attribution the wire omits is left out.
  const shared = {
    maxzoom: source.zoom_max,
    minzoom: source.zoom_min,
    tiles: [...source.tiles],
    ...(source.attribution === undefined ? {} : { attribution: source.attribution }),
  };

  // A vector source has no tile size, and the contract states none for one.
  if (source.type === "vector") {
    return { ...shared, type: source.type };
  }

  // The wire's `size` is MapLibre's `tileSize`, and the rename is the whole point of the
  // line: passed through under its own name it reaches no option, and a raster source
  // declaring 256 renders at MapLibre's default 512 with nothing reported.
  const sized = source.size === undefined ? shared : { ...shared, tileSize: source.size };

  // The kind is the wire's own, narrowed to the two raster kinds here, so the object is checked
  // against MapLibre's specification for them member by member, with no cast.
  return { ...sized, type: source.type };
};

/**
 * tileLayerSpec builds the object for `map.addLayer()` from one render-layer.
 *
 * Exported alongside {@link tileSourceSpec}, and `hidden` is optional here because a caller
 * placing layers itself usually has no visibility state to express.
 */
export const tileLayerSpec = (
  layer: TileSpecification["sources"][number]["layers"][number],
  sourceId: string,
  hidden = false,
): AddLayerObject => {
  const spec: Record<string, unknown> = {
    id: layer.id,
    source: layer.source ?? sourceId,
    type: layer.type,
  };

  // paint and layout are nullable on the wire (null means "use the style defaults"), and
  // MapLibre wants the key absent rather than null in that case. A member the answer leaves out
  // says the same, and is read the same way: carried as `undefined`, MapLibre's layer validator
  // refuses the whole layer, so the overlay never draws and nothing reports it.
  if (layer.paint !== null && layer.paint !== undefined) {
    spec.paint = layer.paint;
  }
  // A hidden layer is born hidden rather than shown and then corrected. Writing the layout
  // property after the add paints one frame of a layer the caller has already switched off,
  // which is visible as a flash whenever a specification mounts into a state that was
  // decided before it arrived.
  if (hidden) {
    spec.layout = { ...(layer.layout ?? {}), visibility: "none" };
  } else if (layer.layout !== null && layer.layout !== undefined) {
    spec.layout = layer.layout;
  }
  // Both are vector-tile concepts, so both are gated on the layer kind as well as on being
  // present (see rasterLayerTypes). The wire spells the sub-layer with an underscore where
  // MapLibre spells it with a hyphen, and an empty string is how the wire says there is none:
  // emitting `"source-layer": ""` binds the layer to a sub-layer that does not exist, so it
  // renders nothing.
  const carriesVectorFields = !rasterLayerTypes.has(layer.type);

  if (carriesVectorFields && layer.filter !== undefined) {
    spec.filter = layer.filter;
  }
  if (carriesVectorFields && layer.source_layer !== "") {
    spec["source-layer"] = layer.source_layer;
  }
  if (layer.zoom_min !== undefined) {
    spec.minzoom = layer.zoom_min;
  }
  if (layer.zoom_max !== undefined) {
    spec.maxzoom = layer.zoom_max;
  }

  // The cast is at the boundary and nowhere else. The wire type is an open map of
  // MapLibre paint/layout properties the Tile API validated on the way out; MapLibre's
  // own type is a closed discriminated union over every layer kind. Narrowing that from
  // an OpenAPI-generated shape would mean re-declaring MapLibre's entire style spec here.
  return spec as AddLayerObject;
};

/** One render-layer of a specification, as the wire declares it. */
type SpecificationLayer = TileSpecification["sources"][number]["layers"][number];

/** Where {@link applySpecification} inserts each layer, and which layers it adds hidden. */
export interface ApplySpecificationOptions {
  /** A fixed insertion anchor for every layer. */
  readonly before?: string | undefined;
  /**
   * Resolves the insertion anchor per layer, overriding `before`.
   *
   * This is what `MountayaMap` passes to place each layer at its `LayerRank` instead of at
   * the end of the style. It runs immediately BEFORE the layer is added, so a caller
   * maintaining a registry of what it has placed can record this layer from inside the
   * callback: the layer is not in the live style yet, so it cannot anchor against itself.
   */
  readonly anchorFor?: ((layer: SpecificationLayer) => string | undefined) | undefined;
  /**
   * Layer ids to add with `visibility: "none"` baked into their layout.
   *
   * For a caller holding visibility as intent rather than reading it back off the style,
   * which is the only way to hold it, since a style swap wipes the layers the answer lives
   * on. Passing the set here rather than correcting the layers afterwards is what makes a
   * layer that mounts into an already-decided state never paint a frame of the other one.
   */
  readonly hidden?: ReadonlySet<string> | undefined;
}

/**
 * applySpecification registers every source and layer of a specification on a map.
 *
 * Idempotent: an id already present is left alone rather than re-added, so calling this
 * twice, which happens whenever a style reload races a specification fetch, is safe.
 *
 * @param map The map, or any object holding the methods {@link StyleTarget} picks.
 * @param specification The specification the Tile API answered.
 * @param options Where each layer is inserted, and which layers are added hidden.
 * @returns Every source and layer id of the specification, those already on the map included,
 * which is what {@link removeSpecification} removes.
 * @throws {MountayaElementsError} For a source of a kind the contract does not declare, as
 *   {@link tileSourceSpec} throws, before anything of the specification is added.
 */
export const applySpecification = (
  map: StyleTarget,
  specification: TileSpecification,
  options: ApplySpecificationOptions = {},
): { readonly sourceIds: string[]; readonly layerIds: string[] } => {
  const sourceIds: string[] = [];
  const layerIds: string[] = [];
  // Every source is read before any is added, so a specification refused for one of them draws
  // none of the others.
  const read = specification.sources.map((source) => ({ source, spec: tileSourceSpec(source) }));

  for (const { source, spec } of read) {
    if (map.getSource(source.id) === undefined) {
      map.addSource(source.id, spec);
    }
    sourceIds.push(source.id);

    // Order is the paint order. The specification lists layers back-to-front, so they are
    // added in sequence and never sorted; an anchor, when one is resolved, overrides that
    // sequence with the deterministic stacking rank.
    for (const layer of source.layers) {
      if (map.getLayer(layer.id) === undefined) {
        const before = options.anchorFor === undefined ? options.before : options.anchorFor(layer);
        map.addLayer(
          tileLayerSpec(layer, source.id, options.hidden?.has(layer.id) === true),
          before,
        );
      }
      layerIds.push(layer.id);
    }
  }

  return { layerIds, sourceIds };
};

/**
 * removeSpecification unregisters what applySpecification registered.
 *
 * Layers first, then sources. MapLibre refuses to remove a source that still has layers
 * attached, and the error names the source rather than the layer holding it, which sends
 * people looking in the wrong place.
 */
export const removeSpecification = (
  map: StyleTarget,
  registered: { readonly sourceIds: readonly string[]; readonly layerIds: readonly string[] },
): void => {
  for (const id of registered.layerIds) {
    if (map.getLayer(id) !== undefined) {
      map.removeLayer(id);
    }
  }

  for (const id of registered.sourceIds) {
    if (map.getSource(id) !== undefined) {
      map.removeSource(id);
    }
  }
};
