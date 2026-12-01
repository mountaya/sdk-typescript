import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { ResourceRef } from "@mountaya/client";
import { Mountaya, type RestSchema } from "@mountaya/client";
import * as studio from "@mountaya/client-react";
import {
  itinerariesInfiniteQueryOptions,
  MountayaProvider,
  studioResourceKey,
} from "@mountaya/client-react";

import { createStudioCache } from "./studioCache.js";

/**
 * The write-through invariant, asserted where both halves are visible.
 *
 * `studioResourceKey` decides where a resource lives in a query cache and stays in
 * `@mountaya/client-react` with the hooks that read under it; `createStudioCache` is the seam a
 * studio invalidates through and lives here with the vocabulary it is typed in. The one thing
 * that must hold between them is that invalidating `{ kind: "itinerary", id }` drops the entry
 * `useItinerary` wrote, and only this package can see both sides to say so.
 */

const PUBLISHABLE_KEY = "pk_test_0123456789abcdef";
const ITINERARY_ID = "11111111-1111-1111-1111-111111111111";
const COLLECTION_ID = "22222222-2222-2222-2222-222222222222";
const ZONE_ID = "33333333-3333-3333-3333-333333333333";
const ORGANIZATION_ID = "44444444-4444-4444-4444-444444444444";
const USER_ID = "55555555-5555-5555-5555-555555555555";

const queryClient = (): QueryClient =>
  new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });

const wrapper = (client: Mountaya, queries: QueryClient) => {
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queries}>
      <MountayaProvider client={client}>{children}</MountayaProvider>
    </QueryClientProvider>
  );

  return Wrapper;
};

const mountaya = (publishableKey: string): Mountaya =>
  new Mountaya({ credential: { publishableKey } });

/**
 * One row per hook: how to stub the operation it calls, how to mount it, and the resource it is
 * the read of.
 *
 * The stub REJECTS rather than resolving, because the subject here is the key and the request
 * arguments, neither of which a body tells more about, and a typed fixture for every response
 * shape would restate the contract once more for each. The happy paths below use real fixtures
 * for the two smallest shapes, where the data flow is what is being asserted.
 */
interface Row {
  /** The operation the hook must call, and the arguments it must call it with. */
  readonly expectedArgs: unknown;
  readonly mount: () => unknown;
  readonly resource: ResourceRef;
  readonly stub: (client: Mountaya) => ReturnType<typeof vi.spyOn>;
  /** The same hook with nothing to address, which must not reach the network at all. */
  readonly unaddressed: (() => unknown) | null;
}

const rejection = new Error("the operation is stubbed; this test reads the key, not the body");

const _rows = (): Readonly<Record<string, Row>> => ({
  useCollection: {
    expectedArgs: { collection_id: COLLECTION_ID },
    mount: () => studio.useCollection(COLLECTION_ID),
    resource: { id: COLLECTION_ID, kind: "collection" },
    stub: (client) =>
      vi.spyOn(client.studio.collections, "getCollection").mockRejectedValue(rejection),
    unaddressed: () => studio.useCollection(undefined),
  },
  useCollectionSpecification: {
    expectedArgs: { collection_id: COLLECTION_ID },
    mount: () => studio.useCollectionSpecification(COLLECTION_ID),
    resource: { id: COLLECTION_ID, kind: "collectionSpecification" },
    stub: (client) =>
      vi.spyOn(client.tiles, "getCollectionSpecification").mockRejectedValue(rejection),
    unaddressed: () => studio.useCollectionSpecification(undefined),
  },
  useCollections: {
    expectedArgs: { query: { cursor: undefined, zone_id: ZONE_ID } },
    mount: () => studio.useCollections({ zone_id: ZONE_ID }),
    resource: { filters: { zone_id: ZONE_ID }, kind: "collections" },
    stub: (client) =>
      vi.spyOn(client.studio.collections, "getCollections").mockRejectedValue(rejection),
    // A listing has nothing to address: a filter left out lists the wider listing.
    unaddressed: null,
  },
  useItinerary: {
    expectedArgs: { itinerary_id: ITINERARY_ID, query: undefined },
    mount: () => studio.useItinerary(ITINERARY_ID),
    resource: { id: ITINERARY_ID, kind: "itinerary" },
    stub: (client) =>
      vi.spyOn(client.studio.itineraries, "getItinerary").mockRejectedValue(rejection),
    unaddressed: () => studio.useItinerary(undefined),
  },
  useItineraries: {
    expectedArgs: { query: { cursor: undefined, organization_id: ORGANIZATION_ID } },
    mount: () => studio.useItineraries({ organization_id: ORGANIZATION_ID }),
    resource: { filters: { organization_id: ORGANIZATION_ID }, kind: "itineraries" },
    stub: (client) =>
      vi.spyOn(client.studio.itineraries, "getItineraries").mockRejectedValue(rejection),
    unaddressed: null,
  },
  useItinerarySpecification: {
    expectedArgs: { itinerary_id: ITINERARY_ID },
    mount: () => studio.useItinerarySpecification(ITINERARY_ID),
    resource: { id: ITINERARY_ID, kind: "itinerarySpecification" },
    stub: (client) =>
      vi.spyOn(client.tiles, "getItinerarySpecification").mockRejectedValue(rejection),
    unaddressed: () => studio.useItinerarySpecification(undefined),
  },
  useZone: {
    expectedArgs: { zone_id: ZONE_ID },
    mount: () => studio.useZone(ZONE_ID),
    resource: { id: ZONE_ID, kind: "zone" },
    stub: (client) => vi.spyOn(client.studio.zones, "getZone").mockRejectedValue(rejection),
    unaddressed: () => studio.useZone(undefined),
  },
  useZones: {
    expectedArgs: { query: { cursor: undefined, level: "danger" } },
    mount: () => studio.useZones({ level: "danger" }),
    resource: { filters: { level: "danger" }, kind: "zones" },
    stub: (client) => vi.spyOn(client.studio.zones, "getZones").mockRejectedValue(rejection),
    unaddressed: null,
  },
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/**
 * The two fixtures are typed off the published schemas rather than sketched: vitest does NOT
 * type-check, so a shape that drifts from the contract runs green here and is caught only by
 * `tsc -p tsconfig.test.json`.
 */
const collection = (id: string): RestSchema.Collection => ({
  count: { itineraries: 0, zones: 0 },
  created_at: new Date("2026-01-01T00:00:00.000Z"),
  created_by: { id: USER_ID },
  description: null,
  etag: '"d1"',
  id,
  is_private: false,
  name: "Alps",
  organization_id: ORGANIZATION_ID,
  role: "owner",
  sources: [],
  updated_at: new Date("2026-01-01T00:00:00.000Z"),
});

describe("a write-through drops what a hook read", () => {
  it("invalidating the resource refetches the hook's entry", async () => {
    // The end-to-end shape of the invariant the table asserts one side of: a studio tool holds a
    // `StudioCache` and names a resource; the hook holds a query. Nothing in between compares
    // them, so this drives both halves against one client.
    const client = mountaya(PUBLISHABLE_KEY);
    const getCollections = vi.spyOn(client.studio.collections, "getCollections").mockResolvedValue({
      data: [collection(COLLECTION_ID)],
      extensions: { metadata: { pagination: { limit: 50, next_cursor: null } } },
    });
    const queries = queryClient();

    const view = renderHook(() => studio.useCollections({ zone_id: ZONE_ID }), {
      wrapper: wrapper(client, queries),
    });
    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    expect(getCollections).toHaveBeenCalledTimes(1);

    const cache = createStudioCache(queries, client.transport.credentialScope);
    await cache.invalidate({ filters: { zone_id: ZONE_ID }, kind: "collections" });

    await waitFor(() => expect(getCollections).toHaveBeenCalledTimes(2));
  });

  it("invalidating a different resource leaves it alone", async () => {
    // The control. An `invalidate` that dropped everything would pass the test above while
    // making every write refetch the whole studio.
    const client = mountaya(PUBLISHABLE_KEY);
    const getCollection = vi
      .spyOn(client.studio.collections, "getCollection")
      .mockResolvedValue({ data: collection(COLLECTION_ID) });
    const queries = queryClient();

    const view = renderHook(() => studio.useCollection(COLLECTION_ID), {
      wrapper: wrapper(client, queries),
    });
    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));

    const cache = createStudioCache(queries, client.transport.credentialScope);
    await cache.invalidate({ id: ZONE_ID, kind: "zone" });

    expect(getCollection).toHaveBeenCalledTimes(1);
  });
});

describe("invalidation reaches every credential that read a resource", () => {
  it("drops a second credential's copy of the same resource", async () => {
    // A page that mounts the studio over a cookie and an embed preview under a publishable key
    // holds two entries for one collection. Scoping the eviction to the writer's credential
    // leaves the preview rendering the old name after a rename, indefinitely, and nothing
    // fails, so nothing says so.
    const writer = mountaya(PUBLISHABLE_KEY);
    const reader = mountaya("pk_live_fedcba9876543210");
    const queries = queryClient();
    const resource: ResourceRef = { id: COLLECTION_ID, kind: "collection" };

    const readerKey = studioResourceKey(reader.transport.credentialScope, resource);
    queries.setQueryData(readerKey, { data: collection(COLLECTION_ID) });
    queries.setQueryData(studioResourceKey(writer.transport.credentialScope, resource), {
      data: collection(COLLECTION_ID),
    });

    await createStudioCache(queries, writer.transport.credentialScope).invalidate(resource);

    expect(queries.getQueryState(readerKey)?.isInvalidated).toBe(true);
  });

  it("still leaves a different resource alone under every credential", async () => {
    // The control for the widening. An eviction that matched on the resource but ignored WHICH
    // resource would pass the test above while making every write refetch the whole studio.
    const writer = mountaya(PUBLISHABLE_KEY);
    const reader = mountaya("pk_live_fedcba9876543210");
    const queries = queryClient();

    const readerKey = studioResourceKey(reader.transport.credentialScope, {
      id: ZONE_ID,
      kind: "zone",
    });
    queries.setQueryData(readerKey, { data: collection(COLLECTION_ID) });

    await createStudioCache(queries, writer.transport.credentialScope).invalidate({
      id: COLLECTION_ID,
      kind: "collection",
    });

    expect(queries.getQueryState(readerKey)?.isInvalidated).toBe(false);
  });

  it("keeps the family prefix dropping every narrowed listing", async () => {
    // `{ kind: "itineraries" }` with no filters is a PREFIX of each walk of the listing, however
    // it was filtered, which is what a create or a delete needs: it cannot know which listing a
    // reader has open. Rebuilding the target per candidate scope rather than skipping the scope
    // segment is what keeps that prefix matching intact.
    const client = mountaya(PUBLISHABLE_KEY);
    const queries = queryClient();
    const narrowed = itinerariesInfiniteQueryOptions(client, {
      organization_id: ORGANIZATION_ID,
      sort: "name",
    }).queryKey;
    queries.setQueryData(narrowed, { pageParams: [null], pages: [] });

    await createStudioCache(queries, client.transport.credentialScope).invalidate({
      kind: "itineraries",
    });

    expect(queries.getQueryState(narrowed)?.isInvalidated).toBe(true);
  });
});
