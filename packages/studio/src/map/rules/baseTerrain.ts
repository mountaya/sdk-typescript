import type { RestSchema } from "@mountaya/client";
import type { BaseTerrainConfig } from "@mountaya/elements/map-client";

import type { TerrainVariant } from "../../search/rules/params.js";

type Terrain = RestSchema.Terrain;

/**
 * resolveBaseTerrain turns a terrain slug and a tint into the {@link BaseTerrainConfig} a map
 * client renders, or null when the manifest lists no terrain at all, or when the terrain it
 * resolves to publishes no tint.
 *
 * It picks the terrain `slug` names among `terrains` (the layers manifest's), reads the style
 * url of its `variant` tint, and carries `demUrl`, the elevation raster the relief is baked
 * from, when one is named. `resolveDemUrl` answers that address. Without one the config has no
 * `demUrl` member and the map renders flat, where an address assembled from nothing would be
 * requested per tile and fail each time.
 *
 * **An unknown slug falls back, on purpose.** A slug the manifest does not hold selects the
 * manifest's first terrain, and a tint the terrain does not publish selects the one it does:
 * its light tint, or its dark one when light is the tint missing. The wire schema declares both
 * tints, so a terrain that carries one alone is a manifest that breaks it, and the terrain is
 * drawn in the tint it has and never thrown on.
 *
 * The slug a studio holds is a stored preference: it arrives from a URL, an embed config or a
 * past session, and the manifest it is read against can lose a terrain from one visit to the
 * next. A studio that opened on no base map for it would punish a reader for a link they did not
 * write. `MountayaMap.setTerrain` in `@mountaya/elements` gives the other answer to the same
 * question and throws `MountayaElementsNotFoundError`: there the slug is an argument a
 * developer wrote, and a typo is worth failing on. The difference is deliberate, and the
 * answers are not to be merged.
 *
 * A studio has more than one map, which is why this is a rule: the main map applies it from the
 * store, and a secondary one (a mini-map beside a panorama, a recording preview, a boundary
 * editor) seeds itself with the same lookup before any binding has mounted.
 *
 * @example
 * ```ts
 * declare const layers: RestSchema.Layers;
 * declare const client: MapClient;
 *
 * const demUrl = resolveDemUrl(layers, undefined);
 * const config = resolveBaseTerrain(layers.terrains, "topo", "dark", demUrl);
 *
 * if (config) {
 *   client.setBaseTerrain(config);
 * }
 * ```
 */
export const resolveBaseTerrain = (
  terrains: Terrain[],
  slug: string,
  variant: TerrainVariant,
  demUrl: string | undefined,
): BaseTerrainConfig | null => {
  const terrain = terrains.find((candidate) => candidate.slug === slug) ?? terrains[0];
  if (!terrain) {
    return null;
  }

  // The manifest crosses a wire boundary, so a tint its type marks present can be absent: the
  // tint asked for, then light, then dark.
  const tint = terrain.variants[variant] ?? terrain.variants.light ?? terrain.variants.dark;
  if (!tint) {
    return null;
  }

  const config: BaseTerrainConfig = { styleUrl: tint.style.url };

  if (demUrl) {
    config.demUrl = demUrl;
  }

  return config;
};
