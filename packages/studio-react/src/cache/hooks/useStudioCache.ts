import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { useMemo } from "react";

import type { ResourceRef } from "@mountaya/client";
import { studioResourceKey, useMountaya } from "@mountaya/client-react";
import type { StudioCache } from "@mountaya/studio";

import { createStudioCache } from "../rules/studioCache.js";

/**
 * useStudioCache is {@link createStudioCache} with the provider's credential already bound.
 *
 * Memoized on the client and the scope, because the value is threaded into a tool context that
 * a host builds once: a fresh object each render would rebuild it on every pass.
 */
export const useStudioCache = (queryClient: QueryClient): StudioCache => {
  const scope = useMountaya().transport.credentialScope;

  return useMemo(() => createStudioCache(queryClient, scope), [queryClient, scope]);
};

/**
 * useStudioResourceKey resolves a resource to its cache key under the provider's credential.
 *
 * The read-side twin of {@link useStudioCache}: a hook writes under it, a tool invalidates
 * through the cache, and both land on the same entry. A caller reaching past the hooks for an
 * entry (reading one a surface already holds, watching or removing it) wants this rather than a
 * key spelled at the call site, because `getQueryData` answers `undefined` to a near miss instead
 * of failing.
 *
 * Not for SEEDING a record. An entry holds the operation's body, with the record under `data`,
 * so a bare record written under this key is an entry the cache reads as empty, and
 * `studio.itinerary.activate` answers that it is not loaded. A host that holds a record already
 * seeds it through {@link useStudioCache}'s `set`, which writes that shape.
 */
export const useStudioResourceKey = (): ((key: ResourceRef) => QueryKey) => {
  const scope = useMountaya().transport.credentialScope;

  return useMemo(() => (key: ResourceRef) => studioResourceKey(scope, key), [scope]);
};
