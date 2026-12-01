import {
  keepPreviousData,
  QueryClient,
  QueryClientProvider,
  type UseInfiniteQueryResult,
  type UseQueryResult,
  useQuery,
} from "@tanstack/react-query";
import { act, cleanup, render, renderHook, waitFor } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vite-plus/test";

import type {
  MountayaError,
  ResourceKind,
  ResourceRef,
  Session,
  SessionTokenSource,
} from "@mountaya/client";
import { Mountaya, type RestSchema } from "@mountaya/client";

import { MountayaProvider } from "../providers/MountayaProvider.js";
import * as builders from "../rules/studioQueryOptions.js";
import { studioResourceKey } from "../rules/studioResourceKey.js";
import { useMountayaQuery } from "./mountayaQueries.js";
import * as resources from "./studioResources.js";
// A member the record's type marks required and nullable, which this fixture leaves out, reads
// null as the answer is decoded, so a record is matched by the members it states.
import { useSessionToken } from "./useSessionToken.js";

/**
 * The studio reads, and the one property they all have to hold: a hook writes under the key the
 * cache invalidates.
 *
 * Both sides resolve through `studioResourceKey`, so the KEY SHAPES cannot drift, but which
 * resource a hook names, and which argument fills its id, are still decisions each hook makes
 * alone. `useZone` naming `{ kind: "collection" }` would type-check and cache perfectly well; it
 * would simply never be dropped by the write that changed the zone, and the editor would go on
 * rendering a shape the server no longer holds with nothing failing.
 *
 * So the table below drives every hook and reads back the key it landed on. It is derived from
 * the module's own exports and from `ResourceKind`, which is what stops a hook from being
 * added without an answer.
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
 * arguments, neither of which a body would tell us more about, and a typed fixture for each
 * response shape would be one more restatement of the contract to keep current per hook.
 * The happy paths below use real fixtures for the two smallest shapes, where the data flow is
 * what is being asserted.
 */
interface Row {
  /** The operation the hook must call, and the arguments it must call it with. */
  readonly expectedArgs: unknown;
  readonly mount: () => unknown;
  readonly resource: ResourceRef;
  readonly stub: (client: Mountaya) => ReturnType<typeof vi.spyOn>;
  /**
   * The same hook with nothing to address, which must not reach the network at all, whatever
   * `enabled` its caller passes.
   */
  readonly unaddressed: ((options?: CallerGate) => UseQueryResult<unknown, MountayaError>) | null;
}

/** The one option a host passes to hold a read back: its own gate, beside the id's. */
interface CallerGate {
  readonly enabled: boolean;
}

const rejection = new Error("the operation is stubbed; this test reads the key, not the body");

const rows = (): Readonly<Record<string, Row>> => ({
  useCollection: {
    expectedArgs: { collection_id: COLLECTION_ID },
    mount: () => resources.useCollection(COLLECTION_ID),
    resource: { id: COLLECTION_ID, kind: "collection" },
    stub: (client) =>
      vi.spyOn(client.studio.collections, "getCollection").mockRejectedValue(rejection),
    unaddressed: (options) => resources.useCollection(undefined, options),
  },
  useCollectionSpecification: {
    expectedArgs: { collection_id: COLLECTION_ID },
    mount: () => resources.useCollectionSpecification(COLLECTION_ID),
    resource: { id: COLLECTION_ID, kind: "collectionSpecification" },
    stub: (client) =>
      vi.spyOn(client.tiles, "getCollectionSpecification").mockRejectedValue(rejection),
    unaddressed: (options) => resources.useCollectionSpecification(undefined, options),
  },
  useItinerary: {
    expectedArgs: { itinerary_id: ITINERARY_ID, query: undefined },
    mount: () => resources.useItinerary(ITINERARY_ID),
    resource: { id: ITINERARY_ID, kind: "itinerary" },
    stub: (client) =>
      vi.spyOn(client.studio.itineraries, "getItinerary").mockRejectedValue(rejection),
    unaddressed: (options) => resources.useItinerary(undefined, options),
  },
  useItinerarySpecification: {
    expectedArgs: { itinerary_id: ITINERARY_ID },
    mount: () => resources.useItinerarySpecification(ITINERARY_ID),
    resource: { id: ITINERARY_ID, kind: "itinerarySpecification" },
    stub: (client) =>
      vi.spyOn(client.tiles, "getItinerarySpecification").mockRejectedValue(rejection),
    unaddressed: (options) => resources.useItinerarySpecification(undefined, options),
  },
  useZone: {
    expectedArgs: { zone_id: ZONE_ID },
    mount: () => resources.useZone(ZONE_ID),
    resource: { id: ZONE_ID, kind: "zone" },
    stub: (client) => vi.spyOn(client.studio.zones, "getZone").mockRejectedValue(rejection),
    unaddressed: (options) => resources.useZone(undefined, options),
  },
});

/**
 * The reads a hook makes under an option that narrows them to an entry of their own: a zone's
 * publication, a collection's specification with its layers named. Each lands on the key its
 * own resource names, as the plain read of its hook does.
 */
const variantRows = (): Readonly<Record<string, Row>> => ({
  "useCollectionSpecification, with its zones asked for": {
    expectedArgs: { collection_id: COLLECTION_ID, query: { with_zones: true } },
    mount: () =>
      resources.useCollectionSpecification(COLLECTION_ID, { query: { with_zones: true } }),
    resource: { id: COLLECTION_ID, kind: "collectionSpecification", query: { with_zones: true } },
    stub: (client) =>
      vi.spyOn(client.tiles, "getCollectionSpecification").mockRejectedValue(rejection),
    unaddressed: (options) =>
      resources.useCollectionSpecification(undefined, { ...options, query: { with_zones: true } }),
  },
  "useZone, published": {
    expectedArgs: { query: { surface: "published" }, zone_id: ZONE_ID },
    mount: () => resources.useZone(ZONE_ID, { surface: "published" }),
    resource: { id: ZONE_ID, kind: "zone", surface: "published" },
    stub: (client) => vi.spyOn(client.studio.zones, "getZone").mockRejectedValue(rejection),
    unaddressed: (options) => resources.useZone(undefined, { ...options, surface: "published" }),
  },
});

/**
 * One row per listing hook: how to stub the operation it calls, how to mount it with a filter,
 * and the ref, narrowed by that filter, whose invalidation reaches the walk it caches.
 */
interface ListingRow {
  /** The arguments the hook must call its operation with for its first page. */
  readonly expectedArgs: unknown;
  /** The ref naming every listing of the operation, whatever its filters. */
  readonly family: ResourceRef;
  readonly mount: () => UseInfiniteQueryResult<unknown, MountayaError>;
  readonly resource: ResourceRef;
  readonly stub: (client: Mountaya) => ReturnType<typeof vi.spyOn>;
}

const listingRows = (): Readonly<Record<string, ListingRow>> => ({
  useCollections: {
    expectedArgs: { query: { cursor: undefined, itinerary_id: ITINERARY_ID } },
    family: { kind: "collections" },
    mount: () => resources.useCollections({ itinerary_id: ITINERARY_ID }),
    resource: { filters: { itinerary_id: ITINERARY_ID }, kind: "collections" },
    stub: (client) =>
      vi.spyOn(client.studio.collections, "getCollections").mockRejectedValue(rejection),
  },
  useItineraries: {
    expectedArgs: { query: { cursor: undefined, organization_id: ORGANIZATION_ID } },
    family: { kind: "itineraries" },
    mount: () => resources.useItineraries({ organization_id: ORGANIZATION_ID }),
    resource: { filters: { organization_id: ORGANIZATION_ID }, kind: "itineraries" },
    stub: (client) =>
      vi.spyOn(client.studio.itineraries, "getItineraries").mockRejectedValue(rejection),
  },
  useZones: {
    expectedArgs: { query: { cursor: undefined, level: "danger" } },
    family: { kind: "zones" },
    mount: () => resources.useZones({ level: "danger" }),
    resource: { filters: { level: "danger" }, kind: "zones" },
    stub: (client) => vi.spyOn(client.studio.zones, "getZones").mockRejectedValue(rejection),
  },
});

afterEach(() => {
  cleanup();
});

/**
 * What a mount or a rerender leaves to run, under `act`, on no timer of this suite's: a read that
 * starts has called its operation, and reached `fetch`, by the time it resolves, which "the
 * settling of a mount" holds, so an absence asserted after it is an absence.
 */
const settle = (): Promise<void> =>
  act(async () => {
    await Promise.resolve();
  });

describe("the settling of a mount", () => {
  // The controls of every absence this file asserts after `settle`: were it too short for a read
  // to start, each of those cases would pass over a read that had started.
  it("sees the operation of a read that starts", async () => {
    const client = mountaya(PUBLISHABLE_KEY);
    const getItinerary = vi
      .spyOn(client.studio.itineraries, "getItinerary")
      .mockReturnValue(new Promise(() => {}));

    const view = renderHook(() => resources.useItinerary(ITINERARY_ID), {
      wrapper: wrapper(client, queryClient()),
    });
    await settle();

    expect(getItinerary).toHaveBeenCalledTimes(1);
    expect(view.result.current.fetchStatus).toBe("fetching");
  });

  it("sees the request of a read that starts, through the client's own transport", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(() => new Promise(() => {}));
    const client = new Mountaya({ credential: { publishableKey: PUBLISHABLE_KEY }, fetch });

    renderHook(() => resources.useItinerary(ITINERARY_ID), {
      wrapper: wrapper(client, queryClient()),
    });
    await settle();

    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("the studio reads", () => {
  it("covers every hook the module publishes", () => {
    // Derived rather than counted: a hook added without a row would otherwise be tested by
    // nothing here, and the one property this file exists to hold is the one it would miss.
    const hooks = Object.keys(resources).filter((name) => name.startsWith("use"));

    expect([...Object.keys(rows()), ...Object.keys(listingRows())].sort()).toEqual(hooks.sort());
  });

  it("binds every read twice, once for a component and once for a route loader", () => {
    // A prefetch and the component that consumes it have to land on one entry. A builder with
    // no hook, or a hook with no builder, is how one of the two ends up spelling the read a
    // second way, and the surface then flashes empty on a navigation that had already paid for
    // the data. The builders are read from the module that declares them and the hooks from
    // theirs, so the comparison holds whichever of the two a name is added to.
    const built = Object.keys(builders)
      .filter((name) => name.endsWith("QueryOptions"))
      .map((name) => name.replace(/(Infinite)?QueryOptions$/, ""));
    const hooks = Object.keys(resources)
      .filter((name) => name.startsWith("use"))
      .map((name) => `${name.charAt(3).toLowerCase()}${name.slice(4)}`);

    // Control: a namespace that resolved to nothing would compare two empty lists.
    expect(built).toContain("itinerary");
    expect(built.sort()).toEqual(hooks.sort());
  });

  it("publishes hooks alone from the hooks' module", () => {
    // A builder republished here would be a second import path for one declaration, and the
    // case above would then pass over a hook module that had quietly become the builders' home.
    expect(Object.keys(resources).filter((name) => !name.startsWith("use"))).toEqual([]);
  });

  it("covers every cacheable resource except the two catalogs and a collection's contents", () => {
    // The complement, from the client's own union. Every member is required, so a kind added to
    // `ResourceKind` fails to compile here until it is listed, and fails below until a hook
    // reads it or it is stated as a catalog. `activities` is a catalog on purpose: it is no
    // studio resource, `useActivities` reads it, and `studioResourceKey` resolves it to the key
    // `catalogKeys.ts` owns, so the two cannot disagree. `layers` is the second catalog: the
    // manifest `useLayers` reads, under the key `catalogKeys.ts` owns. A collection's contents
    // are read by `mountayaInfiniteQueryOptions` of their operation, whose key
    // `studioResourceKey` names, and by no hook of this module.
    const declared: Readonly<Record<ResourceKind, "catalog" | "listing" | "resource">> = {
      activities: "catalog",
      collection: "resource",
      collectionItineraries: "listing",
      collectionSpecification: "resource",
      collectionZones: "listing",
      collections: "resource",
      itineraries: "resource",
      itinerary: "resource",
      itinerarySpecification: "resource",
      layers: "catalog",
      zone: "resource",
      zones: "resource",
    };
    const kindsHeldAs = (role: "catalog" | "listing" | "resource"): string[] =>
      Object.entries(declared)
        .filter(([, held]) => held === role)
        .map(([kind]) => kind);
    const covered = new Set<string>(
      [...Object.values(rows()), ...Object.values(listingRows())].map((row) => row.resource.kind),
    );

    expect(kindsHeldAs("resource").filter((kind) => !covered.has(kind))).toEqual([]);
    // A catalog is read by its own hook and by no row of this file, and a row reads no kind
    // the record does not hold.
    expect(kindsHeldAs("catalog").filter((kind) => covered.has(kind))).toEqual([]);
    expect(kindsHeldAs("listing").filter((kind) => covered.has(kind))).toEqual([]);
    expect([...covered].filter((kind) => !Object.hasOwn(declared, kind))).toEqual([]);
  });

  for (const [name, row] of Object.entries({ ...rows(), ...variantRows() })) {
    it(`${name} lands on the key its resource invalidates`, async () => {
      const client = mountaya(PUBLISHABLE_KEY);
      const operation = row.stub(client);
      const queries = queryClient();

      const view = renderHook(row.mount, { wrapper: wrapper(client, queries) });

      await waitFor(() => expect(operation).toHaveBeenCalledTimes(1));
      // The second argument is the per-call options every generated operation takes, carrying
      // TanStack's own AbortSignal. Asserted rather than ignored: a read that stopped
      // forwarding it would run to completion after the component that asked for it unmounted,
      // and nothing else here would notice.
      expect(operation).toHaveBeenCalledWith(
        row.expectedArgs,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );

      const key = studioResourceKey(client.transport.credentialScope, row.resource);
      expect(queries.getQueryCache().find({ exact: true, queryKey: key })).toBeDefined();
      expect(view.result.current).toBeDefined();
    });

    const unaddressed = row.unaddressed;
    if (unaddressed !== null) {
      it(`${name} fetches nothing before it has something to address`, async () => {
        // A blank studio, a closed picker and a create flow all render before the id exists.
        // Left to the caller this is the gate everyone forgets, and forgetting it spends a
        // metered call on `/undefined`.
        const client = mountaya(PUBLISHABLE_KEY);
        const operation = row.stub(client);
        const queries = queryClient();

        renderHook(() => unaddressed(), { wrapper: wrapper(client, queries) });

        await Promise.resolve();
        expect(operation).not.toHaveBeenCalled();
      });

      it(`${name} stays idle with nothing to address, whatever enabled its caller passes`, async () => {
        // A host holds its reads until the session token lands and passes that as `enabled`.
        // The caller's gate joins the id's: were it to replace it, the fetcher would run with
        // no id the moment the token arrived, and a blank studio would report an error.
        const client = mountaya(PUBLISHABLE_KEY);
        const operation = row.stub(client);

        const view = renderHook(() => unaddressed({ enabled: true }), {
          wrapper: wrapper(client, queryClient()),
        });
        await settle();

        expect(view.result.current.fetchStatus).toBe("idle");
        expect(view.result.current.isError).toBe(false);
        expect(view.result.current.error).toBeNull();
        expect(operation).not.toHaveBeenCalled();
      });
    }
  }
});

describe("the studio listings", () => {
  for (const [name, row] of Object.entries(listingRows())) {
    it(`${name} caches its walk where its narrowed ref and its family invalidate it`, async () => {
      const client = mountaya(PUBLISHABLE_KEY);
      const operation = row.stub(client);
      const queries = queryClient();

      renderHook(row.mount, { wrapper: wrapper(client, queries) });

      await waitFor(() => expect(operation).toHaveBeenCalledTimes(1));
      expect(operation).toHaveBeenCalledWith(
        row.expectedArgs,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );

      const scope = client.transport.credentialScope;
      expect(
        queries.getQueryCache().findAll({ queryKey: studioResourceKey(scope, row.resource) }),
      ).toHaveLength(1);
      expect(
        queries.getQueryCache().findAll({ queryKey: studioResourceKey(scope, row.family) }),
      ).toHaveLength(1);
    });
  }
});

/**
 * The two fixtures are typed off the published schemas rather than sketched: vitest does NOT
 * type-check, so a shape that drifts from the contract runs green here and is caught only by
 * `tsc -p tsconfig.test.json`.
 */
const _collection = (id: string): RestSchema.Collection => ({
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

describe("useItinerary's two surfaces", () => {
  it("asks for the publication only when it was asked for", async () => {
    const client = mountaya(PUBLISHABLE_KEY);
    const getItinerary = vi
      .spyOn(client.studio.itineraries, "getItinerary")
      .mockRejectedValue(rejection);

    renderHook(() => resources.useItinerary(ITINERARY_ID, { surface: "published" }), {
      wrapper: wrapper(client, queryClient()),
    });

    await waitFor(() => expect(getItinerary).toHaveBeenCalledTimes(1));
    expect(getItinerary).toHaveBeenCalledWith(
      { itinerary_id: ITINERARY_ID, query: { surface: "published" } },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });
});

describe("a caller's own enabled", () => {
  it("holds a read that has its id, and lets it go once the caller says so", async () => {
    // A host holding a read back with its own gate: the id is known and the host is still
    // deciding.
    const client = mountaya(PUBLISHABLE_KEY);
    const getItinerary = vi
      .spyOn(client.studio.itineraries, "getItinerary")
      .mockRejectedValue(rejection);
    let ready = false;

    const view = renderHook(() => resources.useItinerary(ITINERARY_ID, { enabled: ready }), {
      wrapper: wrapper(client, queryClient()),
    });
    await settle();
    expect(view.result.current.fetchStatus).toBe("idle");
    expect(getItinerary).not.toHaveBeenCalled();

    ready = true;
    view.rerender();

    await waitFor(() => expect(getItinerary).toHaveBeenCalledTimes(1));
  });

  it("is asked as a function only once there is an id to read", async () => {
    // TanStack takes `enabled` as a function of the query too. With no id the gate is shut
    // before the caller's function is consulted, and with one the function decides.
    const client = mountaya(PUBLISHABLE_KEY);
    const getItinerary = vi
      .spyOn(client.studio.itineraries, "getItinerary")
      .mockRejectedValue(rejection);
    const gate = vi.fn(() => true);

    const blank = renderHook(() => resources.useItinerary(undefined, { enabled: gate }), {
      wrapper: wrapper(client, queryClient()),
    });
    await settle();
    expect(blank.result.current.fetchStatus).toBe("idle");
    expect(gate).not.toHaveBeenCalled();
    expect(getItinerary).not.toHaveBeenCalled();

    renderHook(() => resources.useItinerary(ITINERARY_ID, { enabled: gate }), {
      wrapper: wrapper(client, queryClient()),
    });

    await waitFor(() => expect(getItinerary).toHaveBeenCalledTimes(1));
    expect(gate).toHaveBeenCalled();
  });
});

/** A read that never settles, for the answer that is still in flight when a case ends. */
const inFlight = <T,>(): Promise<T> => new Promise<T>(() => {});

/** The envelope a listing's page answers in, around the rows a case names. */
const listed = <T,>(data: T[], nextCursor: string | null = null) => ({
  data,
  extensions: { metadata: { pagination: { limit: 50, next_cursor: nextCursor } } },
});

describe("a listing across a change of filter", () => {
  /** Answers the first page with no rows, and leaves every later read in flight. */
  const firstPage = (client: Mountaya): readonly RestSchema.Itinerary[] => {
    const rows: RestSchema.Itinerary[] = [];
    vi.spyOn(client.studio.itineraries, "getItineraries")
      .mockResolvedValueOnce(listed(rows))
      .mockReturnValue(inFlight());

    return rows;
  };

  it("keeps the previous filter's rows on screen while the next listing is in flight", async () => {
    // The reader changed a filter on a list they are looking at, and an empty frame there is a
    // list that unmounts to a spinner.
    const client = mountaya(PUBLISHABLE_KEY);
    const rows = firstPage(client);
    let organizationId: string | undefined;

    const view = renderHook(() => resources.useItineraries({ organization_id: organizationId }), {
      wrapper: wrapper(client, queryClient()),
    });
    await waitFor(() => expect(view.result.current.data).toEqual(rows));
    const shown = view.result.current.data;

    organizationId = ORGANIZATION_ID;
    view.rerender();
    await settle();

    expect(view.result.current.data).toBe(shown);
    expect(view.result.current.isPlaceholderData).toBe(true);
  });

  it("answers nothing of the previous filter while its caller holds it disabled", async () => {
    const client = mountaya(PUBLISHABLE_KEY);
    const rows = firstPage(client);
    let organizationId: string | undefined;

    const view = renderHook(
      () =>
        resources.useItineraries(
          { organization_id: organizationId },
          { enabled: organizationId === undefined },
        ),
      { wrapper: wrapper(client, queryClient()) },
    );
    await waitFor(() => expect(view.result.current.data).toEqual(rows));

    organizationId = ORGANIZATION_ID;
    view.rerender();
    await settle();

    expect(view.result.current.data).toBeUndefined();
    expect(view.result.current.status).toBe("pending");
    expect(view.result.current.isPlaceholderData).toBe(false);
  });

  it("keeps no previous rows under a gate passed as a function, open or not", async () => {
    // TanStack takes `enabled` as a function of the query, which the hook cannot ask at render,
    // so it keeps the previous rows only under a gate it knows to be open, the boolean true.
    const client = mountaya(PUBLISHABLE_KEY);
    const rows = firstPage(client);
    let organizationId: string | undefined;

    const view = renderHook(
      () => resources.useItineraries({ organization_id: organizationId }, { enabled: () => true }),
      { wrapper: wrapper(client, queryClient()) },
    );
    await waitFor(() => expect(view.result.current.data).toEqual(rows));

    organizationId = ORGANIZATION_ID;
    view.rerender();
    await settle();

    expect(view.result.current.data).toBeUndefined();
    expect(view.result.current.isPlaceholderData).toBe(false);
    expect(view.result.current.fetchStatus).toBe("fetching");
  });

  it("hands a caller's own placeholder to a read under a gate passed as a function", async () => {
    const client = mountaya(PUBLISHABLE_KEY);
    const rows = firstPage(client);
    let organizationId: string | undefined;

    const view = renderHook(
      () =>
        resources.useItineraries(
          { organization_id: organizationId },
          { enabled: () => true, placeholderData: keepPreviousData },
        ),
      { wrapper: wrapper(client, queryClient()) },
    );
    await waitFor(() => expect(view.result.current.data).toEqual(rows));
    const shown = view.result.current.data;

    organizationId = ORGANIZATION_ID;
    view.rerender();
    await settle();

    expect(view.result.current.data).toBe(shown);
    expect(view.result.current.isPlaceholderData).toBe(true);
  });
});

describe("a listing read a page at a time", () => {
  it("joins the next page to the rows when the caller asks for it, and ends at the last", async () => {
    const client = mountaya(PUBLISHABLE_KEY);
    const getCollections = vi
      .spyOn(client.studio.collections, "getCollections")
      .mockResolvedValueOnce(listed([_collection("c-1")], "next"))
      .mockResolvedValueOnce(listed([_collection("c-2")]));

    const view = renderHook(() => resources.useCollections({ sort: "name" }), {
      wrapper: wrapper(client, queryClient()),
    });
    await waitFor(() => expect(view.result.current.data?.map(({ id }) => id)).toEqual(["c-1"]));
    expect(view.result.current.hasNextPage).toBe(true);

    await act(async () => {
      await view.result.current.fetchNextPage();
    });

    await waitFor(() =>
      expect(view.result.current.data?.map(({ id }) => id)).toEqual(["c-1", "c-2"]),
    );
    expect(view.result.current.hasNextPage).toBe(false);
    expect(getCollections).toHaveBeenLastCalledWith(
      { query: { cursor: "next", sort: "name" } },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });
});

describe("a resource hook in the window before the first session token", () => {
  it("goes out under the key alone, and the token's arrival reads it again under the session", async () => {
    // `getItinerary` takes the key alone, so the read is sent with no session and the API answers
    // at the read tier a key alone opens: the published snapshot, where a session is served the
    // draft. The client's credential scope marks whether a session is present, so the token's
    // arrival keys the read anew and the session's answer is never the key alone's.
    let token: string | undefined;
    const sessions: Array<string | null> = [];
    const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const session = new Headers(init?.headers).get("X-Session-Token");
      sessions.push(session);
      const name = session === null ? "As published" : "As drafted";

      return new Response(JSON.stringify({ data: { id: ITINERARY_ID, name } }), {
        headers: { "Content-Type": "application/json" },
        status: 200,
      });
    });
    const client = new Mountaya({
      credential: { publishableKey: PUBLISHABLE_KEY, sessionToken: () => token },
      fetch,
    });
    const view = renderHook(() => resources.useItinerary(ITINERARY_ID), {
      wrapper: wrapper(client, queryClient()),
    });

    await waitFor(() => {
      expect(view.result.current.data?.name).toBe("As published");
    });
    expect(sessions).toEqual([null]);

    token = `sess_${"1".repeat(32)}`;
    view.rerender();

    await waitFor(() => {
      expect(view.result.current.data?.name).toBe("As drafted");
    });
    expect(sessions).toEqual([null, token]);
  });
});

describe("one entry, one shape", () => {
  /** A client whose every request is answered with the given record as the body's `data`. */
  const answering = (record: unknown) => {
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ data: record }), {
          headers: { "Content-Type": "application/json" },
          status: 200,
        }),
    );

    return {
      client: new Mountaya({ credential: { publishableKey: PUBLISHABLE_KEY }, fetch }),
      fetch,
    };
  };

  it("shares one entry with a generic read of the same operation, each answering its own shape", async () => {
    // The generic read caches the operation's answer as the client returns it, the body. A
    // resource hook reading the same operation lands on the same key, so it has to cache the
    // same shape and project the record out of it: were it to cache the record, whichever read
    // mounted first would decide the shape the other one reads.
    const record = { id: ITINERARY_ID, name: "Tour du Mont Blanc", segments: [] };
    const { client, fetch } = answering(record);

    const view = renderHook(
      () => ({
        generic: useMountayaQuery("rest", "getItinerary", { itinerary_id: ITINERARY_ID }),
        resource: resources.useItinerary(ITINERARY_ID),
      }),
      { wrapper: wrapper(client, queryClient()) },
    );

    await waitFor(() => {
      expect(view.result.current.generic.isSuccess).toBe(true);
      expect(view.result.current.resource.isSuccess).toBe(true);
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(view.result.current.generic.data).toMatchObject({ data: record });
    expect(view.result.current.resource.data).toMatchObject(record);
  });

  it("answers the record whichever of the two mounted first", async () => {
    const record = { id: ITINERARY_ID, name: "Haute Route", segments: [] };
    const { client, fetch } = answering(record);

    const view = renderHook(
      () => ({
        resource: resources.useItinerary(ITINERARY_ID),
        generic: useMountayaQuery("rest", "getItinerary", { itinerary_id: ITINERARY_ID }),
      }),
      { wrapper: wrapper(client, queryClient()) },
    );

    await waitFor(() => {
      expect(view.result.current.generic.isSuccess).toBe(true);
      expect(view.result.current.resource.isSuccess).toBe(true);
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(view.result.current.generic.data).toMatchObject({ data: record });
    expect(view.result.current.resource.data).toMatchObject(record);
  });
});

describe("a builder handed to TanStack's own hooks", () => {
  it("fails once where the client has stopped retrying, whatever TanStack's own default", async () => {
    // `useQuery(itineraryQueryOptions(...))` is the idiomatic use of a builder, and TanStack
    // retries three times by default over the client's own retries.
    const fetch = vi.fn(async () => new Response(JSON.stringify({ errors: [] }), { status: 500 }));
    const client = new Mountaya({
      credential: { publishableKey: PUBLISHABLE_KEY },
      fetch,
      retry: { maxRetries: 0 },
    });
    const queries = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });

    const view = renderHook(() => useQuery(builders.itineraryQueryOptions(client, ITINERARY_ID)), {
      wrapper: wrapper(client, queries),
    });

    await waitFor(() => expect(view.result.current.isError).toBe(true));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("answers the record through the builder's own select", async () => {
    const record = { id: ITINERARY_ID, name: "GR20", segments: [] };
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ data: record }), {
          headers: { "Content-Type": "application/json" },
          status: 200,
        }),
    );
    const client = new Mountaya({ credential: { publishableKey: PUBLISHABLE_KEY }, fetch });
    const queries = queryClient();

    const view = renderHook(() => useQuery(builders.itineraryQueryOptions(client, ITINERARY_ID)), {
      wrapper: wrapper(client, queries),
    });

    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    expect(view.result.current.data).toMatchObject(record);
    const cached = queries.getQueryData(
      builders.itineraryQueryOptions(client, ITINERARY_ID).queryKey,
    );
    expect(cached).toMatchObject({ data: record });
    expectTypeOf(cached).toEqualTypeOf<
      Awaited<ReturnType<Mountaya["studio"]["itineraries"]["getItinerary"]>> | undefined
    >();
  });
});

describe("a listing hook's own projection", () => {
  it("selects into a type of its own", async () => {
    const client = mountaya(PUBLISHABLE_KEY);
    vi.spyOn(client.studio.collections, "getCollections").mockResolvedValue(
      listed([_collection(COLLECTION_ID)]),
    );

    const view = renderHook(
      () => resources.useCollections(undefined, { select: (rows) => rows.length }),
      { wrapper: wrapper(client, queryClient()) },
    );

    await waitFor(() => expect(view.result.current.data).toBe(1));
    expectTypeOf(view.result.current.data).toEqualTypeOf<number | undefined>();
  });
});

describe("a resource hook beside the session hook that mints its token", () => {
  it("waits for the first mint, then reads once, under the scope the mint settles", async () => {
    // Children subscribe before their host does, so a read is keyed before the first mint has
    // landed. The scope then names a session and not yet the user the token names, so the read
    // holds until the mint settles it: it carries the session, never the key alone, and it is
    // keyed and sent once, with one mint.
    const token = `sess_${"2".repeat(32)}`;
    const sessions: Array<string | null> = [];
    const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      sessions.push(new Headers(init?.headers).get("X-Session-Token"));

      return new Response(JSON.stringify({ data: { id: ITINERARY_ID, name: "As drafted" } }), {
        headers: { "Content-Type": "application/json" },
        status: 200,
      });
    });
    const mint = vi.fn(async (): Promise<Session> => {
      await Promise.resolve();

      return { expires_at: new Date(Date.now() + 10 * 60 * 1000), token, user_id: null };
    });
    const names: Array<string | undefined> = [];

    const Reader = () => {
      names.push(resources.useItinerary(ITINERARY_ID).data?.name);

      return null;
    };
    const Host = () => {
      const { session } = useSessionToken({ mint });
      const [client] = useState(
        () =>
          new Mountaya({
            credential: { publishableKey: PUBLISHABLE_KEY, sessionToken: session },
            fetch,
          }),
      );

      return (
        <MountayaProvider client={client}>
          <Reader />
        </MountayaProvider>
      );
    };

    render(
      <QueryClientProvider client={queryClient()}>
        <Host />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(names.at(-1)).toBe("As drafted"));
    expect(sessions).toEqual([token]);
    expect(mint).toHaveBeenCalledTimes(1);
  });
});

/**
 * A session token source the test moves by hand: each `set` replaces the snapshot and tells every
 * subscriber, as an engine does when a mint lands.
 */
const movableSession = (initial: ReturnType<SessionTokenSource["getSnapshot"]>) => {
  let snapshot = initial;
  const listeners = new Set<() => void>();
  const source: SessionTokenSource = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    set: (next: ReturnType<SessionTokenSource["getSnapshot"]>) => {
      snapshot = next;
      for (const listener of listeners) {
        listener();
      }
    },
    source,
  };
};

/** The snapshot of a source holding `token`, minted for `userId`. */
const holding = (token: string, userId: string | null) => ({
  error: undefined,
  isLoading: false,
  token,
  userId,
});

/**
 * A fetch double answering each request with the record and the listing of the person whose
 * token it carries, holding back every request a case names until that case releases it.
 */
const answeringPerPerson = (names: Readonly<Record<string, string>>) => {
  const held = new Set<string>();
  const releases: Array<() => void> = [];
  const sent: Array<{ readonly path: string; readonly token: string | null }> = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const token = new Headers(init?.headers).get("X-Session-Token");
    const path = new URL(String(input)).pathname;
    sent.push({ path, token });
    if (token !== null && held.has(token)) {
      await new Promise<void>((resolve) => {
        releases.push(resolve);
      });
    }

    const name = token === null ? "the key alone's" : (names[token] ?? "nobody's");
    const record = { id: ITINERARY_ID, name };
    const body = path.endsWith(ITINERARY_ID) ? { data: record } : listed([record]);

    return new Response(JSON.stringify(body), {
      headers: { "Content-Type": "application/json" },
      status: 200,
    });
  });

  return {
    fetch,
    hold: (token: string) => {
      held.add(token);
    },
    release: () => {
      for (const release of releases.splice(0)) {
        release();
      }
    },
    sent,
  };
};

/** What one render of {@link SessionReader} showed: the record's name and the listing's names. */
interface Shown {
  readonly listing: readonly string[] | undefined;
  readonly placeholder: boolean;
  readonly record: string | undefined;
}

/** Mounts one entity read and one listing read beside each other, recording every render. */
const sessionReader = (shown: Shown[]) => () => {
  const record = resources.useItinerary(ITINERARY_ID);
  const listing = resources.useItineraries({ organization_id: ORGANIZATION_ID });
  shown.push({
    listing: listing.data?.map(({ name }) => name),
    placeholder: listing.isPlaceholderData,
    record: record.data?.name,
  });

  return null;
};

describe("a session's first token, which refines the scope of the same credential", () => {
  it("holds every read until the token names its person, then reads each once under that person", async () => {
    // The refinement of one credential: the scope names a session before the token lands and the
    // person it names after. A read made before would be keyed under the first and read again
    // under the second, so it holds instead, which costs nothing: its request would have waited
    // for the same token.
    const { set, source } = movableSession({ error: undefined, isLoading: true, token: undefined });
    const { fetch, sent } = answeringPerPerson({ sess_a: "A's" });
    const client = new Mountaya({
      credential: { publishableKey: PUBLISHABLE_KEY, sessionToken: source },
      fetch,
    });
    const queries = queryClient();
    const shown: Shown[] = [];
    const SessionReader = sessionReader(shown);

    render(
      <QueryClientProvider client={queries}>
        <MountayaProvider client={client}>
          <SessionReader />
        </MountayaProvider>
      </QueryClientProvider>,
    );
    const pendingScope = client.transport.credentialScope;
    await settle();

    expect(client.transport.credentialScopePending).toBe(true);
    expect(fetch).not.toHaveBeenCalled();

    act(() => {
      set(holding("sess_a", "usr_a"));
    });
    await waitFor(() =>
      expect(shown.at(-1)).toEqual({ listing: ["A's"], placeholder: false, record: "A's" }),
    );

    // One request per read, each carrying the token it waited for.
    expect(sent).toEqual([
      { path: `/v1/itineraries/${ITINERARY_ID}`, token: "sess_a" },
      { path: "/v1/itineraries", token: "sess_a" },
    ]);
    // Nothing was ever cached under the scope the token refined.
    expect(queries.getQueryCache().findAll({ queryKey: ["mountaya", pendingScope] })).toEqual([]);
    expect(
      queries.getQueryCache().findAll({ queryKey: ["mountaya", client.transport.credentialScope] }),
    ).toHaveLength(2);
  });

  it("reads once when the token settles a scope it does not move, from a source that does not tell the client whom its token names", async () => {
    const { set, source } = movableSession({ error: undefined, isLoading: true, token: undefined });
    const { fetch, sent } = answeringPerPerson({ sess_untold: "the untold person's" });
    const client = new Mountaya({
      credential: { publishableKey: PUBLISHABLE_KEY, sessionToken: source },
      fetch,
    });
    const shown: Shown[] = [];
    const SessionReader = sessionReader(shown);

    render(
      <QueryClientProvider client={queryClient()}>
        <MountayaProvider client={client}>
          <SessionReader />
        </MountayaProvider>
      </QueryClientProvider>,
    );
    const before = client.transport.credentialScope;
    await settle();
    expect(fetch).not.toHaveBeenCalled();

    act(() => {
      set({ error: undefined, isLoading: false, token: "sess_untold" });
    });
    await waitFor(() => expect(shown.at(-1)?.record).toBe("the untold person's"));

    expect(client.transport.credentialScope).toBe(before);
    expect(sent.map(({ token }) => token)).toEqual(["sess_untold", "sess_untold"]);
  });
});

describe("a change of the person a session acts as", () => {
  it("reads the next person under a scope of their own, and never shows the last person's answer meanwhile", async () => {
    // A switch between two people the client knows: user A's entries are dropped, user B's are
    // read under a scope of B's, and no frame shows A's record or A's rows while B's load, the
    // listing's kept placeholder included.
    const { set, source } = movableSession(holding("sess_a", "usr_a"));
    const { fetch, hold, release, sent } = answeringPerPerson({ sess_a: "A's", sess_b: "B's" });
    const client = new Mountaya({
      credential: { publishableKey: PUBLISHABLE_KEY, sessionToken: source },
      fetch,
    });
    const queries = queryClient();
    const shown: Shown[] = [];
    const SessionReader = sessionReader(shown);

    render(
      <QueryClientProvider client={queries}>
        <MountayaProvider client={client}>
          <SessionReader />
        </MountayaProvider>
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(shown.at(-1)).toEqual({ listing: ["A's"], placeholder: false, record: "A's" }),
    );
    const scopeOfA = client.transport.credentialScope;
    const shownToA = shown.length;

    hold("sess_b");
    act(() => {
      set(holding("sess_b", "usr_b"));
    });
    await settle();

    expect(client.transport.credentialScope).not.toBe(scopeOfA);
    expect(shown.at(-1)).toEqual({ listing: undefined, placeholder: false, record: undefined });
    expect(queries.getQueryCache().findAll({ queryKey: ["mountaya", scopeOfA] })).toEqual([]);

    await act(async () => {
      release();
    });
    await waitFor(() =>
      expect(shown.at(-1)).toEqual({ listing: ["B's"], placeholder: false, record: "B's" }),
    );

    const shownToB = shown.slice(shownToA);
    expect(
      shownToB.some(({ listing, record }) => record === "A's" || listing?.includes("A's")),
    ).toBe(false);
    expect(sent.map(({ token }) => token)).toEqual(["sess_a", "sess_a", "sess_b", "sess_b"]);
  });

  it("reads under a scope of its own once the session is minted without user_id, showing nothing of the person before", async () => {
    const { set, source } = movableSession(holding("sess_a", "usr_a"));
    const { fetch, hold, release } = answeringPerPerson({ sess_a: "A's" });
    const client = new Mountaya({
      credential: { publishableKey: PUBLISHABLE_KEY, sessionToken: source },
      fetch,
    });
    const shown: Shown[] = [];
    const SessionReader = sessionReader(shown);

    render(
      <QueryClientProvider client={queryClient()}>
        <MountayaProvider client={client}>
          <SessionReader />
        </MountayaProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(shown.at(-1)?.record).toBe("A's"));
    const shownToA = shown.length;

    hold("sess_nobody");
    act(() => {
      set(holding("sess_nobody", null));
    });
    await settle();
    expect(shown.at(-1)).toEqual({ listing: undefined, placeholder: false, record: undefined });

    await act(async () => {
      release();
    });
    await waitFor(() => expect(shown.at(-1)?.record).toBe("nobody's"));
    expect(shown.slice(shownToA).some(({ record }) => record === "A's")).toBe(false);
  });
});
