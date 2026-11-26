/**
 * What a base-map switch carries over of the layers a caller added by hand: each layer as the
 * style the switch leaves held it, and the source it draws from, written into the style the
 * switch brings in.
 */

import type { LayerSpecification, StyleSpecification } from "maplibre-gl";

/** What a switch carries over of the caller's layers, read as the style it asked for lands. */
interface CarriedLayers {
  /**
   * The layers of the caller's own the style before held, as it held them, in its order, the
   * paint and layout written onto them since they were added included.
   */
  readonly layers: readonly LayerSpecification[];
  /** The style that lands: the one the switch asked for, with the sources those layers draw from. */
  readonly style: StyleSpecification;
}

/** What {@link carryOwnLayers} reads beside the two styles. */
interface CarryOptions {
  /**
   * The layers of the caller's own an earlier switch carried that the map has not placed again
   * yet, by id: a switch made before the style the earlier one brought in was drawn again leaves a
   * style that holds their sources and not them.
   */
  readonly held: ReadonlyMap<string, LayerSpecification>;
  /** The sources the map draws itself, which it draws again from what its content asks for. */
  readonly mapSources: ReadonlySet<string>;
  /** The ids of the layers the caller added by hand. */
  readonly own: ReadonlySet<string>;
}

/**
 * carryOwnLayers reads the layers of the caller's own off the style a switch leaves, and writes
 * the sources they draw from into the style the switch brings in, so the renderer keeps each
 * source as it is rather than fetching it again.
 *
 * A source is carried where the style brought in names none under its id, and where the map does
 * not draw it itself: a source of the map's own is drawn again with the content that holds it,
 * from what that content asks for now. The layers are not written into the style that lands: the
 * map places each again at its rank once that style has loaded, among the content it draws again.
 *
 * @param previous The style the switch leaves, as the renderer serializes it, or undefined where
 *   none had loaded.
 * @param next The style the switch brings in.
 * @returns The layers carried, and the style that lands: `next` itself where no source is carried.
 */
export const carryOwnLayers = (
  previous: StyleSpecification | undefined,
  next: StyleSpecification,
  { held, mapSources, own }: CarryOptions,
): CarriedLayers => {
  if (previous === undefined || own.size === 0) {
    return { layers: [], style: next };
  }

  const placed = previous.layers.filter((layer) => own.has(layer.id));
  const onTheStyle = new Set(placed.map((layer) => layer.id));
  const layers = [...placed, ...[...held.values()].filter((layer) => !onTheStyle.has(layer.id))];

  const sources: StyleSpecification["sources"] = {};
  for (const layer of layers) {
    const source = "source" in layer ? layer.source : undefined;
    if (
      typeof source !== "string" ||
      mapSources.has(source) ||
      Object.hasOwn(next.sources, source) ||
      !Object.hasOwn(previous.sources, source)
    ) {
      continue;
    }

    const spec = previous.sources[source];
    if (spec !== undefined) {
      sources[source] = spec;
    }
  }

  return {
    layers,
    style:
      Object.keys(sources).length === 0
        ? next
        : { ...next, sources: { ...next.sources, ...sources } },
  };
};
