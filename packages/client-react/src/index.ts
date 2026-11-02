/**
 * @mountaya/client-react: React bindings for the Mountaya API client.
 *
 * It renders nothing and holds no transport. It is an adapter over `@mountaya/client`:
 * a provider, the session-token lifecycle, and query hooks whose defaults account for the
 * client already retrying.
 *
 * Every chunk of this entry is marked `"use client"`. The key builders and read options it
 * republishes are published without the directive from `@mountaya/client-react/query`, the
 * import a Server Component prefetches with.
 *
 * For map rendering, use `@mountaya/elements-react`. The two are separate packages so a
 * headless React application never pulls a MapLibre peer it does not load.
 */

export {
  // The bound key builder's own type. A consumer holding one in a field, a context or a prop
  // has nothing to name it with otherwise, because the hook builds it inside a `useMemo`.
  type MountayaKeys,
  type MountayaListingQueryOptions,
  type MountayaQueryOptions,
  type MountayaResourceQueryOptions,
  useMountayaCustomQuery,
  useMountayaKeys,
  useMountayaMutation,
  useMountayaQuery,
} from "./hooks/mountayaQueries.js";
export {
  useCollection,
  useCollectionSpecification,
  useCollections,
  useItineraries,
  useItinerary,
  useItinerarySpecification,
  useZone,
  useZones,
} from "./hooks/studioResources.js";
export { useActivities } from "./hooks/useActivities.js";
export { useLayers } from "./hooks/useLayers.js";
export {
  type UseSessionTokenOptions,
  type UseSessionTokenResult,
  useSessionToken,
} from "./hooks/useSessionToken.js";
export {
  MountayaProvider,
  type MountayaProviderProps,
  useMountaya,
  useMountayaOrNull,
} from "./providers/MountayaProvider.js";
export { activitiesQueryKey, layersQueryKey } from "./rules/catalogKeys.js";
export { activitiesQueryOptions, layersQueryOptions } from "./rules/catalogQueryOptions.js";
export {
  mountayaKeys,
  // The two halves of a typed key. `mountayaKeys.operation`'s own signature names them, so a
  // consumer writing a helper around it ("invalidate this operation for these arguments") has
  // no way to spell its parameters without them.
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
