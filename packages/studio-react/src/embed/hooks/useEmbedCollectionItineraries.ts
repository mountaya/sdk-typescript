import { useMountayaQuery } from "@mountaya/client-react";
import type { Itinerary } from "@mountaya/studio";

/** How many of a collection's itineraries one read asks for, which is the most a page holds. */
const PAGE_LIMIT = 100;

/** The listing with no rows: one array for every render that has none. */
const NO_ITINERARIES: readonly Itinerary[] = [];

/** What {@link useEmbedCollectionItineraries} answers. */
export interface EmbedCollectionItineraries {
  /** The collection's itineraries, in the collection's own order. Empty until they land. */
  readonly itineraries: readonly Itinerary[];
  /** True while the listing is on its way. */
  readonly pending: boolean;
}

/**
 * useEmbedCollectionItineraries lists the itineraries of the collection an embed is made of,
 * in the collection's own order.
 *
 * A table lists one itinerary, so a wizard opened on a collection has to offer which one. The
 * read is the collection's own listing, under the reader's session, so it holds the drafts
 * beside the published ones: the wizard says which is which, and offers to publish from there.
 *
 * It stays idle without an id, which is how a wizard opened on an itinerary asks nothing.
 *
 * @param collectionId The collection, or undefined where the embed is of one itinerary.
 * @returns The itineraries read so far, and whether the read is still out.
 */
export const useEmbedCollectionItineraries = (
  collectionId: string | undefined,
): EmbedCollectionItineraries => {
  const { data, isLoading } = useMountayaQuery(
    "rest",
    "getCollectionItineraries",
    { collection_id: collectionId ?? "", query: { limit: PAGE_LIMIT } },
    { enabled: collectionId !== undefined, select: (body) => body.data },
  );

  return { itineraries: data ?? NO_ITINERARIES, pending: isLoading };
};
