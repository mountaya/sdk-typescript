/**
 * The concepts a map draws, named by the manifest's keys, read off the content it holds.
 *
 * A `key` is the wire's stable, human-readable slug for a map concept (`"parking"`,
 * `"hillshade"`), and it may repeat across several layers of one overlay when a concept takes more
 * than one to draw, a fill and its label being the usual case. A picker offers the key rather
 * than the layer, so these walks are what it reads: which keys are drawn, and which layers draw
 * one.
 *
 * The empty key names no concept. The wire gives it to a layer that belongs to none, an
 * itinerary's own lines among them, so it is never listed and a layer carrying it is no key's:
 * grouped with the rest, every unnamed layer would read as one concept a picker offers.
 */

import { rankForTileLayer } from "../../layers/rules/order.js";
import type { TileLayer } from "../../rules/types.js";

/** KeyedContent is what the walks read of one content the map holds: its sources' layers. */
interface KeyedContent {
  readonly sources: readonly { readonly layers: readonly TileLayer[] }[];
}

/** namesConcept reports whether a key names a concept: every key but the empty one. */
const namesConcept = (key: string): boolean => key !== "";

/**
 * drawnKeys answers the keys a map's content draws, each listed once, in the order its content
 * was first asked for and its layers listed, narrowed to one band where `rank` names one. The
 * empty key is never listed.
 *
 * A key is in a band when any of its layers draws there, so a concept drawn as a fill and its
 * label is one key, not two.
 *
 * @param contents What the map holds, in the order each content was first asked for.
 * @param ranks The rank table each layer is placed by ({@link rankForTileLayer}).
 * @param rank The band to narrow to, or undefined for every band.
 * @returns The keys.
 */
export const drawnKeys = (
  contents: Iterable<KeyedContent>,
  ranks: Readonly<Record<string, number>>,
  rank?: number,
): string[] => {
  const keys: string[] = [];

  for (const content of contents) {
    for (const source of content.sources) {
      for (const layer of source.layers) {
        if (!namesConcept(layer.key)) {
          continue;
        }

        if (rank !== undefined && rankForTileLayer(layer, ranks) !== rank) {
          continue;
        }

        if (!keys.includes(layer.key)) {
          keys.push(layer.key);
        }
      }
    }
  }

  return keys;
};

/**
 * keyLayerIds answers the ids of every drawn layer carrying one key, each listed once, empty for
 * a key nothing draws and for the empty key, which names no concept.
 *
 * @param contents What the map holds, in the order each content was first asked for.
 * @param key The manifest key.
 * @returns The ids.
 */
export const keyLayerIds = (contents: Iterable<KeyedContent>, key: string): string[] => {
  const ids: string[] = [];
  if (!namesConcept(key)) {
    return ids;
  }

  for (const content of contents) {
    for (const source of content.sources) {
      for (const layer of source.layers) {
        if (layer.key === key && !ids.includes(layer.id)) {
          ids.push(layer.id);
        }
      }
    }
  }

  return ids;
};
