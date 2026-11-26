import type { RestSchema } from "@mountaya/client";

import { findOverlay } from "./overlays.js";

/** TimestampedSource is one tile source, and the tile addresses that ask it for an instant. */
export interface TimestampedSource {
  /** The source's id in the layers catalogue, which a map draws it under. */
  readonly sourceId: string;
  /** The source's tile address templates, each carrying the instant as `timestamp`. */
  readonly tiles: string[];
}

/** The query parameter a server reads a stamped overlay's instant from. */
export const TIMESTAMP_PARAMETER = "timestamp";

/** A scheme: a letter, then letters, digits, `+`, `-` or `.`, then `:`. */
const scheme = /^[A-Za-z][A-Za-z0-9+.-]*:/;

/**
 * isTimestampPair reports whether one pair of a query sets {@link TIMESTAMP_PARAMETER}, however
 * its name is spelled on the wire: `+` for a space, a percent-encoded letter. A name that does not
 * decode names another parameter.
 */
const isTimestampPair = (pair: string): boolean => {
  const equalsAt = pair.indexOf("=");
  const name = (equalsAt === -1 ? pair : pair.slice(0, equalsAt)).replaceAll("+", " ");

  try {
    return decodeURIComponent(name) === TIMESTAMP_PARAMETER;
  } catch {
    return false;
  }
};

/**
 * withTimestamp answers a tile address template with its {@link TIMESTAMP_PARAMETER} set to
 * `stamp`, the instant already encoded.
 *
 * The address is edited as text and never parsed and written again, since serializing a parsed
 * address spells every parameter anew: the fragment from the first `#` and the query from the
 * first `?` before it are set apart, and the query split at each `&`. The parameter takes the
 * place of the first pair that names it, or is appended after every other pair; every other such
 * pair and every empty pair, the stray `&` a server reads as nothing, are dropped. The path, the
 * braces of `{z}/{x}/{y}` a renderer substitutes by their literal spelling, the fragment and every
 * other pair are kept byte for byte, so a signature computed over a parameter still verifies.
 *
 * An address with no scheme is kept as it is.
 */
const withTimestamp = (tile: string, stamp: string): string => {
  if (!scheme.test(tile)) {
    return tile;
  }

  const fragmentAt = tile.indexOf("#");
  const fragment = fragmentAt === -1 ? "" : tile.slice(fragmentAt);
  const address = fragmentAt === -1 ? tile : tile.slice(0, fragmentAt);
  const queryAt = address.indexOf("?");
  const path = queryAt === -1 ? address : address.slice(0, queryAt);
  const pairs = queryAt === -1 ? [] : address.slice(queryAt + 1).split("&");

  const stamped = `${TIMESTAMP_PARAMETER}=${stamp}`;
  const kept: string[] = [];
  let placed = false;
  for (const pair of pairs) {
    if (!isTimestampPair(pair)) {
      if (pair !== "") {
        kept.push(pair);
      }
    } else if (!placed) {
      kept.push(stamped);
      placed = true;
    }
  }

  if (!placed) {
    kept.push(stamped);
  }

  return `${path}?${kept.join("&")}${fragment}`;
};

/**
 * stampedSources answers the sources of one overlay asked for `instant`, where the catalogue says
 * the server resolves the overlay's time (`capabilities.server.timestamp`), and none otherwise: an
 * overlay whose time the client resolves on data it holds asks the server for nothing.
 *
 * The overlay is the caller's to have found: {@link timestampedSources} finds it among the
 * classic categories, and a map stamps the classic overlay it draws.
 */
export const stampedSources = (
  overlay: Pick<RestSchema.Overlay, "capabilities" | "sources">,
  instant: Date,
): TimestampedSource[] => {
  if (!overlay.capabilities.server.timestamp || Number.isNaN(instant.getTime())) {
    return [];
  }

  // In UTC to the millisecond, its colons encoded: a server decodes them on read.
  const stamp = encodeURIComponent(instant.toISOString());

  return overlay.sources.map((source) => ({
    sourceId: source.id,
    tiles: source.tiles.map((tile) => withTimestamp(tile, stamp)),
  }));
};

/**
 * timestampedSources answers the tile sources a map asks again for an instant: those of the
 * selected classic overlay, where the catalogue says the server resolves its time
 * (`capabilities.server.timestamp`), each with tile addresses that carry the instant as their
 * `timestamp` parameter, in UTC to the millisecond.
 *
 * The overlay is looked up among the catalogue's classic categories alone, every category but the
 * one keyed `enrichment`: an enrichment is never stamped. None is answered with no overlay
 * selected, for a slug no classic category holds, for an overlay the server does not stamp, and
 * for an `instant` that names no moment (an Invalid Date), which has no spelling to stamp an
 * address with.
 *
 * Each address keeps every other part as written: an existing `timestamp` is replaced where it
 * stands, a repeated one and every empty pair are dropped, and an address with no scheme is kept
 * as it is. A caller swaps each source's tiles in place, so the overlay asks again with no remove
 * and add.
 *
 * @param catalogue The layers catalogue.
 * @param overlay The slug of the classic overlay a layers selection holds, or null.
 * @param instant The instant to ask for, as `overlayInstant` answers it.
 *
 * @example
 * ```ts
 * import { timestampedSources } from "@mountaya/elements/layers";
 * import type { RestSchema } from "@mountaya/client";
 *
 * declare const catalogue: RestSchema.Layers;
 *
 * const sources = timestampedSources(catalogue, "snow-depth", new Date("2026-03-14T09:00:00Z"));
 * ```
 */
export const timestampedSources = (
  catalogue: Pick<RestSchema.Layers, "overlays">,
  overlay: string | null,
  instant: Date,
): TimestampedSource[] => {
  const found = overlay === null ? null : findOverlay(catalogue, overlay, "classic");

  return found === null ? [] : stampedSources(found, instant);
};
