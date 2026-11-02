import {
  partialMatchKey,
  type Query,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";

import type { ResourceRef } from "@mountaya/client";
import { studioResourceKey } from "@mountaya/client-react";
import type { StudioCache, StudioCacheRef, StudioCacheValues } from "@mountaya/studio";

/**
 * The TanStack Query binding of {@link StudioCache}: the answer for an application whose reads
 * go through this package's hooks.
 *
 * `StudioCache` names RESOURCES; this is the one place that decides what a resource is in a
 * cache, and it decides it as the published operation key the corresponding hook already reads
 * under. That correspondence is the whole contract: invalidating `{ kind: "itinerary", id }` has
 * to drop the entry `getItinerary` wrote, or a write-through leaves the editor showing what the
 * server no longer holds. `studioCache.test.ts` holds every pair.
 *
 * A host that caches some other way implements the seam itself, `evict` included where its
 * cache can remove an entry. That is no fallback: it is why the seam is functions over
 * resources and no key convention.
 */

/**
 * StudioCachedBody is what an entry under a resource key holds: the operation's answer as the
 * client returns it, with the record under `data`.
 */
interface StudioCachedBody<T> {
  readonly data: T;
}

/**
 * namesAnyOf builds the predicate that picks every cached query one of `keys` names, under
 * whichever credential it was cached.
 *
 * Every credential's copy, and that asymmetry with `get` and `set` is deliberate. The scope
 * segment exists to stop one credential's answer being SEEDED into another's entry, which is a
 * real authorization hazard: a share link uses its first read as the token's probe, so a
 * pre-seeded entry lets a rotated token resolve out of cache without reaching the platform.
 * Dropping is the opposite direction and carries none of that: "this resource changed on the
 * server" is true whoever asks. Scoped to one credential, a page that mounts the studio over a
 * cookie and an embed preview under a publishable key would show the old name in the preview
 * after a rename, indefinitely.
 *
 * The target is rebuilt for the CANDIDATE's own scope rather than compared with the scope
 * segment skipped, so `partialMatchKey` keeps doing the prefix matching, which is what makes
 * `{ kind: "itineraries" }` reach every narrowed listing.
 *
 * The targets are built once per scope and remembered, because the scope is the only thing
 * they vary by: `studioResourceKey` is pure, and two candidate queries under one credential
 * resolve the same list. A key build per candidate would be `resources × cached queries` for a
 * job that needs `resources × scopes`. The map lives as long as the predicate, which is one
 * pass over the cache, so it cannot go stale.
 */
const namesAnyOf = (keys: readonly ResourceRef[]): ((query: Query) => boolean) => {
  const targetsByScope = new Map<string, readonly QueryKey[]>();
  const targetsFor = (scope: string): readonly QueryKey[] => {
    const known = targetsByScope.get(scope);
    if (known !== undefined) {
      return known;
    }

    const built = keys.map((key) => studioResourceKey(scope, key));
    targetsByScope.set(scope, built);

    return built;
  };

  return (query) => {
    const candidateScope = query.queryKey[1];

    return (
      typeof candidateScope === "string" &&
      targetsFor(candidateScope).some((target) => partialMatchKey(query.queryKey, target))
    );
  };
};

/**
 * createStudioCache binds a resource-named cache to a QueryClient under one credential.
 *
 * The `scope` is the credential's, and it is not optional for the same reason `mountayaKeys` of
 * `@mountaya/client-react` makes it the second segment: one cache serves the whole application, so
 * a write made under a session token must not drop, or worse seed, the entry a share link read
 * under its own. `useStudioCache` binds it from the provider and is what a React caller should
 * reach for.
 *
 * `get` and `set` read and write this credential's entry. `invalidate` and `evict` reach every
 * credential's: `invalidate` marks each entry stale and leaves it answering until a read replaces
 * it, and `evict` removes each, so a later `get` of a deleted resource answers `undefined`.
 *
 * @param queryClient - The application's query cache, the one its hooks read through.
 * @param scope - The client's `credentialScope`, which `get` and `set` key every entry under.
 * @returns The cache seam a tool context's `api.cache` takes, with `evict` stated.
 *
 * @example
 * ```ts
 * import type { ItineraryWithDetails } from "@mountaya/client";
 * import type { QueryClient } from "@tanstack/react-query";
 *
 * declare const queryClient: QueryClient;
 * declare const mountaya: Mountaya;
 * declare const itinerary: ItineraryWithDetails;
 *
 * const cache = createStudioCache(queryClient, mountaya.transport.credentialScope);
 *
 * cache.set({ id: "itin_1", kind: "itinerary" }, itinerary);
 * await cache.invalidate({ id: "itin_1", kind: "itinerary" }, { kind: "itineraries" });
 * cache.evict?.({ id: "itin_1", kind: "itinerary" });
 * ```
 */
export const createStudioCache = (queryClient: QueryClient, scope: string): StudioCache => ({
  evict: (key: ResourceRef): void => {
    queryClient.removeQueries({ predicate: namesAnyOf([key]) });
  },
  // An entry holds the operation's body, as every read of `@mountaya/client-react` caches it; the
  // seam answers and takes the record, so `get` reads the body's `data` and `set` writes it there,
  // keeping whatever else the body states.
  get: <Kind extends keyof StudioCacheValues>(
    key: StudioCacheRef<Kind>,
  ): StudioCacheValues[Kind] | undefined =>
    queryClient.getQueryData<StudioCachedBody<StudioCacheValues[Kind]>>(
      studioResourceKey(scope, key),
    )?.data,
  invalidate: async (...keys: readonly ResourceRef[]): Promise<void> => {
    // ONE pass over the cache, not one per resource. A write is almost never one resource: a
    // create touches the entity, its listing and its collections.
    await queryClient.invalidateQueries({ predicate: namesAnyOf(keys) });
  },
  set: <Kind extends keyof StudioCacheValues>(
    key: StudioCacheRef<Kind>,
    value: StudioCacheValues[Kind],
  ): void => {
    queryClient.setQueryData<StudioCachedBody<StudioCacheValues[Kind]>>(
      studioResourceKey(scope, key),
      (old) => ({
        ...old,
        data: value,
      }),
    );
  },
});
