/**
 * @mountaya/client-react/query: the query keys and read options, with no React behind them.
 *
 * The package root is marked `"use client"`, and a Server Component that imports a client module
 * receives a reference to each export in place of the function, so it cannot call
 * `itineraryQueryOptions` to prefetch the read a client component renders. This entry publishes
 * the same builders without the directive: nothing it loads imports React, a hook or the
 * provider, so a server prefetches with them and the client component reads the entry they
 * wrote.
 *
 * ```tsx
 * const queryClient = new QueryClient();
 * await queryClient.prefetchQuery(itineraryQueryOptions(mountaya, itineraryId));
 *
 * return <HydrationBoundary state={dehydrate(queryClient)}>{children}</HydrationBoundary>;
 * ```
 *
 * The root republishes every name here, so a client component imports them from either. The two
 * entries are separate bundles holding no state, so a key built through one equals the key built
 * through the other.
 *
 * A prefetch lands on the entry a browser reads when both clients hold the same credential (the
 * same publishable key, or the same share token), because the credential's scope is the second
 * segment of every key the `*QueryOptions` builders and `layersQueryKey` build.
 * `activitiesQueryKey` is shared by every credential, since the activity taxonomy is the same list
 * for all of them.
 *
 * A secret key authenticates `postSession` alone, so the client refuses it on every read these
 * builders describe, with `MountayaConfigurationError`, before anything is sent. `prefetchQuery`
 * does not throw that refusal, and `dehydrate` leaves the failed read out, so the browser makes
 * the read itself.
 */

export { activitiesQueryKey, layersQueryKey } from "./rules/catalogKeys.js";
export { activitiesQueryOptions, layersQueryOptions } from "./rules/catalogQueryOptions.js";
export {
  mountayaKeys,
  type OperationAnswerOf,
  type OperationArgsOf,
  type OperationIdOf,
  type OperationSelectionOf,
} from "./rules/mountayaKeys.js";
export {
  mountayaInfiniteQueryOptions,
  mountayaQueryOptions,
  type OperationInfiniteQueryOptions,
  type OperationQueryOptions,
  type OperationRequestOptions,
  type PagedOperationIdOf,
} from "./rules/operationQueryOptions.js";
export {
  collectionQueryOptions,
  collectionSpecificationQueryOptions,
  collectionsInfiniteQueryOptions,
  type ItineraryReadOptions,
  itinerariesInfiniteQueryOptions,
  itineraryQueryOptions,
  itinerarySpecificationQueryOptions,
  type StudioInfiniteQueryOptions,
  type StudioQueryOptions,
  type ZoneReadOptions,
  zoneQueryOptions,
  zonesInfiniteQueryOptions,
} from "./rules/studioQueryOptions.js";
export { studioResourceKey } from "./rules/studioResourceKey.js";
