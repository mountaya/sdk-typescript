import type { UseInfiniteQueryResult, UseQueryResult } from "@tanstack/react-query";

import type { MountayaError, RestSchema, TileSchema } from "@mountaya/client";

import { useMountaya } from "../providers/MountayaProvider.js";
import {
  collectionQueryOptions,
  collectionSpecificationQueryOptions,
  collectionsInfiniteQueryOptions,
  type ItineraryReadOptions,
  itinerariesInfiniteQueryOptions,
  itineraryQueryOptions,
  itinerarySpecificationQueryOptions,
  type ZoneReadOptions,
  zoneQueryOptions,
  zonesInfiniteQueryOptions,
} from "../rules/studioQueryOptions.js";
import type {
  MountayaListingQueryOptions,
  MountayaResourceQueryOptions,
} from "./mountayaQueries.js";
import { useMountayaListingQuery } from "./useMountayaListingQuery.js";
import { useMountayaResourceQuery } from "./useMountayaResourceQuery.js";

/**
 * The hooks over the reads a map studio is built on: each binds one `...QueryOptions` builder of
 * `rules/studioQueryOptions.ts` to the provider's client, which is where the reads, their keys and
 * their freshness are defined.
 *
 * Each answers the record its operation's body carries, projected through the caller's own
 * `select` where one is given, so `useItinerary(itineraryId, { select: (record) => record.name })`
 * answers a string. A listing hook answers the rows of every page read so far, and reads the next
 * page when the caller asks for it with `fetchNextPage`.
 */

/**
 * useItineraries is {@link itinerariesInfiniteQueryOptions} bound to the provider's client.
 *
 * It answers the itineraries of every page read so far; `hasNextPage` says whether the listing
 * goes on, and `fetchNextPage` reads the next page.
 *
 * @param query The listing's filters, its `sort` and its page size. Omitted, every itinerary the
 *   credential reaches, most recently changed first.
 * @param options TanStack's options: `enabled` gates the read, and `select` is handed the rows.
 *
 * @example
 * ```tsx
 * import { useItineraries } from "@mountaya/client-react";
 *
 * const ItineraryNames = () => {
 *   const { data, fetchNextPage, hasNextPage } = useItineraries({ sort: "name" });
 *
 *   return (
 *     <ul>
 *       {data?.map((itinerary) => <li key={itinerary.id}>{itinerary.name}</li>)}
 *       {hasNextPage ? (
 *         <li>
 *           <button onClick={() => void fetchNextPage()} type="button">
 *             More
 *           </button>
 *         </li>
 *       ) : null}
 *     </ul>
 *   );
 * };
 * ```
 */
export const useItineraries = <TData = RestSchema.Itinerary[]>(
  query?: Parameters<typeof itinerariesInfiniteQueryOptions>[1],
  options?: MountayaListingQueryOptions<RestSchema.Itinerary[], TData>,
): UseInfiniteQueryResult<TData, MountayaError> =>
  useMountayaListingQuery(itinerariesInfiniteQueryOptions(useMountaya(), query), options);

/**
 * useItinerary is {@link itineraryQueryOptions} bound to the provider's client.
 *
 * @param itineraryId The itinerary to read. The read stays idle while it is `undefined` or
 *   empty.
 * @param options TanStack's options, with `surface` beside them: the draft by default, or
 *   `"published"` for the last publication. `enabled` joins the id's gate, and `select` is
 *   handed the record.
 */
export const useItinerary = <TData = RestSchema.ItineraryWithDetails>(
  itineraryId: string | undefined,
  options?: MountayaResourceQueryOptions<RestSchema.ItineraryWithDetails, TData> &
    ItineraryReadOptions,
): UseQueryResult<TData, MountayaError> => {
  const { surface, ...rest } = options ?? {};

  return useMountayaResourceQuery(
    itineraryQueryOptions(useMountaya(), itineraryId, { surface }),
    rest,
  );
};

/**
 * useItinerarySpecification is {@link itinerarySpecificationQueryOptions} bound to the provider's
 * client.
 *
 * @param itineraryId The itinerary whose specification to read. The read stays idle while it is
 *   `undefined` or empty.
 * @param options TanStack's options: `enabled` joins the id's gate, and `select` is handed the
 *   specification.
 */
export const useItinerarySpecification = <TData = TileSchema.TileSpecification>(
  itineraryId: string | undefined,
  options?: MountayaResourceQueryOptions<TileSchema.TileSpecification, TData>,
): UseQueryResult<TData, MountayaError> =>
  useMountayaResourceQuery(itinerarySpecificationQueryOptions(useMountaya(), itineraryId), options);

/**
 * useCollections is {@link collectionsInfiniteQueryOptions} bound to the provider's client.
 *
 * `{ itinerary_id }` and `{ zone_id }` list the collections holding that itinerary or that zone.
 * A filter left `undefined` is not sent, so a caller whose id is still loading gates the read
 * with `enabled` rather than reading the wider listing meanwhile.
 *
 * @param query The listing's filters, its `sort` and its page size. Omitted, every collection
 *   the credential reaches, most recently changed first.
 * @param options TanStack's options: `enabled` gates the read, and `select` is handed the rows.
 */
export const useCollections = <TData = RestSchema.Collection[]>(
  query?: Parameters<typeof collectionsInfiniteQueryOptions>[1],
  options?: MountayaListingQueryOptions<RestSchema.Collection[], TData>,
): UseInfiniteQueryResult<TData, MountayaError> =>
  useMountayaListingQuery(collectionsInfiniteQueryOptions(useMountaya(), query), options);

/**
 * useCollection is {@link collectionQueryOptions} bound to the provider's client.
 *
 * @param collectionId The collection to read. The read stays idle while it is `undefined` or
 *   empty.
 * @param options TanStack's options: `enabled` joins the id's gate, and `select` is handed the
 *   record.
 */
export const useCollection = <TData = RestSchema.Collection>(
  collectionId: string | undefined,
  options?: MountayaResourceQueryOptions<RestSchema.Collection, TData>,
): UseQueryResult<TData, MountayaError> =>
  useMountayaResourceQuery(collectionQueryOptions(useMountaya(), collectionId), options);

/**
 * useCollectionSpecification is {@link collectionSpecificationQueryOptions} bound to the
 * provider's client.
 *
 * @param collectionId The collection whose specification to read. The read stays idle while it
 *   is `undefined` or empty.
 * @param options TanStack's options: `enabled` joins the id's gate, and `select` is handed the
 *   specification. `query` names the layers the specification declares, each the organization's
 *   default where it is left out.
 */
export const useCollectionSpecification = <TData = TileSchema.TileSpecification>(
  collectionId: string | undefined,
  options?: MountayaResourceQueryOptions<TileSchema.TileSpecification, TData> & {
    readonly query?: Parameters<typeof collectionSpecificationQueryOptions>[2] | undefined;
  },
): UseQueryResult<TData, MountayaError> => {
  const { query, ...rest } = options ?? {};

  return useMountayaResourceQuery(
    collectionSpecificationQueryOptions(useMountaya(), collectionId, query),
    rest,
  );
};

/**
 * useZone is {@link zoneQueryOptions} bound to the provider's client.
 *
 * @param zoneId The zone to read. The read stays idle while it is `undefined` or empty.
 * @param options TanStack's options: `enabled` joins the id's gate, and `select` is handed the
 *   record. `surface` reads the last publication instead of the draft.
 */
export const useZone = <TData = RestSchema.Zone>(
  zoneId: string | undefined,
  options?: MountayaResourceQueryOptions<RestSchema.Zone, TData> & ZoneReadOptions,
): UseQueryResult<TData, MountayaError> => {
  const { surface, ...rest } = options ?? {};

  return useMountayaResourceQuery(zoneQueryOptions(useMountaya(), zoneId, { surface }), rest);
};

/**
 * useZones is {@link zonesInfiniteQueryOptions} bound to the provider's client.
 *
 * @param query The listing's filters, its `sort` and its page size. Omitted, every zone the
 *   credential reaches, most recently changed first.
 * @param options TanStack's options: `enabled` gates the read, and `select` is handed the rows.
 */
export const useZones = <TData = RestSchema.Zone[]>(
  query?: Parameters<typeof zonesInfiniteQueryOptions>[1],
  options?: MountayaListingQueryOptions<RestSchema.Zone[], TData>,
): UseInfiniteQueryResult<TData, MountayaError> =>
  useMountayaListingQuery(zonesInfiniteQueryOptions(useMountaya(), query), options);
