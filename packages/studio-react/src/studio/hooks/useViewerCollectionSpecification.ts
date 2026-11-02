import { useCollectionSpecification } from "@mountaya/client-react";
import type { TileSpecification } from "@mountaya/elements/style";
import type { EmbedConfig } from "@mountaya/studio";

/** ViewerCollectionSpecification is the configured collection's specification as it was read. */
interface ViewerCollectionSpecification {
  /** Whether the read failed. */
  readonly failed: boolean;
  /**
   * The specification, or undefined while it loads, when its read failed, or with no collection
   * configured.
   */
  readonly specification: TileSpecification | undefined;
}

/**
 * useViewerCollectionSpecification reads the configured collection's tile specification, the one
 * read the read-only surface both draws the collection from and frames a collection embed on (its
 * `bbox`). It reads nothing with no collection configured.
 *
 * The itineraries and the zones are asked for as the configuration resolved them: the publishing
 * organization's default for each, held to its safety rule, which is what the server applies to a
 * visitor's key. A preview read under the publisher's own session, which the server does not
 * clamp, so declares the itinerary and zone layers a visitor's key is served and no other, frames
 * on the extent that key is served (the `bbox` follows the itinerary layer), and its tiles draw the
 * collection's published public itineraries and zones as last published.
 *
 * The surface is the one the tiles are asked with: the publication on a surface that reads it
 * (`publishedSurface`), and the credential's own otherwise. The specification is read through the
 * client, never through the map's request transform, so a transform that asks every tile for the
 * publication does not reach this read: stated here, the extent spans the itineraries those tiles
 * draw, and not the drafts beside them.
 *
 * @param config - The embed configuration as it stands, inbound overrides applied and clamped.
 * @param publishedSurface - Whether the surface reads the published snapshot.
 * @returns The specification as it was read, and whether its read failed.
 */
export const useViewerCollectionSpecification = (
  config: EmbedConfig,
  publishedSurface: boolean,
): ViewerCollectionSpecification => {
  const { withCollectionItineraries, withCollectionZones } = config;
  // A read that states none of the three is the bare one, which caches under no query.
  const query =
    withCollectionItineraries === null && withCollectionZones === null && !publishedSurface
      ? undefined
      : {
          ...(withCollectionItineraries === null
            ? {}
            : { with_itineraries: withCollectionItineraries }),
          ...(withCollectionZones === null ? {} : { with_zones: withCollectionZones }),
          ...(publishedSurface ? { surface: "published" as const } : {}),
        };

  const { data, isError } = useCollectionSpecification(config.collectionId ?? undefined, { query });

  return { failed: isError, specification: data };
};
