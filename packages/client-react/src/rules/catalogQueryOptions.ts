import type { Mountaya } from "@mountaya/client";

import { activitiesQueryKey, layersQueryKey } from "./catalogKeys.js";
import { isScopeSettled, selectData, taggedKey } from "./operationQueryOptions.js";
import type { StudioQueryOptions } from "./studioQueryOptions.js";

/**
 * The reads of the catalogs a studio cannot draw without, the activity taxonomy and the
 * tile-layer manifest, each as the options TanStack Query takes for it.
 *
 * `useActivities` and `useLayers` bind them, and a server seeding a catalog prefetches with them
 * through `@mountaya/client-react/query`, landing on the entry the hook reads. Each reads under
 * the key `catalogKeys.ts` publishes and holds the body the client returns, as every read of
 * this package does.
 */

/**
 * CATALOG_STALE_MS is how long a catalog is served without revalidating.
 *
 * Long, because a catalog changes when Mountaya adds an activity, a terrain or an overlay, not
 * when a user does anything. TanStack's default `staleTime: 0` would refetch it on every studio
 * mount, and a studio mounts on every navigation into the editor.
 */
const CATALOG_STALE_MS = 60 * 60 * 1000;

type Activities = Mountaya["studio"]["activities"];
type Tiles = Mountaya["tiles"];

/**
 * activitiesQueryOptions reads the activity catalog: every outdoor activity type grouped by
 * category, with the routing capabilities and tile sources each one carries.
 *
 * It caches under {@link activitiesQueryKey}, which no credential scopes: the taxonomy is the
 * same list for every credential. The answer is served for an hour without revalidating.
 *
 * @param client The client that reads the catalog.
 * @returns The options `useQuery`, `prefetchQuery` and `ensureQueryData` take, with a `select`
 *   that projects the catalog out of the body the entry holds.
 */
export const activitiesQueryOptions = (
  client: Mountaya,
): StudioQueryOptions<Awaited<ReturnType<Activities["getActivities"]>>> => ({
  // Never held for a credential scope: the key names none, so a session's first token moves
  // nothing a reader keyed.
  enabled: true,
  queryFn: ({ signal }) => client.studio.activities.getActivities({ signal }),
  queryKey: taggedKey(activitiesQueryKey()),
  retry: false,
  select: selectData,
  staleTime: CATALOG_STALE_MS,
});

/**
 * layersQueryOptions reads the tile-layer manifest: the terrain bases a surface may open on, the
 * category overlays and enrichments it may draw, and whether each one requires an organization.
 *
 * It caches under {@link layersQueryKey} for the client's credential scope and the studio scope
 * it names: the API narrows the manifest to what the caller may draw in that scope, so two
 * credentials, or two scopes, never share one. The answer is served for an hour without
 * revalidating.
 *
 * @param client The client that reads the manifest, and whose credential scopes the entry.
 * @param organizationId The organization whose studio scope the manifest is read for, sent as
 *   `organization_id`, or nothing for the read that names none. An empty string names none.
 * @returns The options `useQuery`, `prefetchQuery` and `ensureQueryData` take, with a `select`
 *   that projects the manifest out of the body the entry holds.
 */
export const layersQueryOptions = (
  client: Mountaya,
  organizationId?: string,
): StudioQueryOptions<Awaited<ReturnType<Tiles["getTileLayers"]>>> => {
  // Resolved once, so the request and the entry it caches under cannot name two scopes.
  const named = organizationId === undefined || organizationId === "" ? undefined : organizationId;

  return {
    enabled: isScopeSettled(client),
    // The client omits an undefined query value, so one call shape serves both scopes.
    queryFn: ({ signal }) =>
      client.tiles.getTileLayers({ query: { organization_id: named } }, { signal }),
    queryKey: taggedKey(layersQueryKey(client.transport.credentialScope, named)),
    retry: false,
    select: selectData,
    staleTime: CATALOG_STALE_MS,
  };
};
