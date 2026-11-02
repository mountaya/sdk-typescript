/**
 * The wire types this package renders.
 *
 * Type-only imports from `@mountaya/client`, never value imports. The client is a peer
 * dependency here purely so these names resolve; the built bundle contains no client code
 * at all, which is what keeps "the rendering family never calls fetch" true even though
 * the two packages share a vocabulary. `boundary.test.ts` enforces both halves.
 */

import type { TileSchema } from "@mountaya/client";

/** The sources and layers the Tile API states for a map, as the wire carries them. */
export type TileSpecification = TileSchema.TileSpecification;

/** One tile source of a {@link TileSpecification}, with the layers drawn from it. */
export type TileSource = TileSchema.TileSource;

/** One render layer of a {@link TileSource}. */
export type TileLayer = TileSchema.TileLayer;

/** The kind of a {@link TileSource}: vector tiles, raster tiles or an elevation raster. */
export type TileSourceType = TileSchema.TileSourceType;
