/**
 * Where a map reads the layers manifest: the Tile API's catalogue of every terrain, overlay and
 * enrichment a credential may draw, which a map built with no style reads for itself.
 */

import type { TileSchema } from "@mountaya/client";

/**
 * LAYERS_MANIFEST_PATH is the layers manifest's path on the Tile API, held to the contract's own
 * list of paths, so a path the contract renames fails here at compile time. A map names it for one
 * purpose: the address an access refusal carries when the manifest itself is refused.
 */
export const LAYERS_MANIFEST_PATH = "/v1/tile-layers" satisfies keyof TileSchema.paths;

/**
 * layersManifestAddress answers the address the layers manifest is read at: the Tile API's
 * address, as the client reaches it, with the manifest's path joined on and no slash doubled.
 *
 * The read goes through the client, whose refusal carries a status and no address, so this is the
 * address a refusal of the manifest is reported with.
 *
 * @param tilesBaseUrl The Tile API's address, as the client is built with it.
 * @returns The manifest's address.
 */
export const layersManifestAddress = (tilesBaseUrl: string): string =>
  `${tilesBaseUrl.replace(/\/+$/u, "")}${LAYERS_MANIFEST_PATH}`;
