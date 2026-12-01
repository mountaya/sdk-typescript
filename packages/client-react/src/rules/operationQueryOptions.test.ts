import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vite-plus/test";

import { Mountaya, MountayaConfigurationError } from "@mountaya/client";

import { mountayaKeys } from "./mountayaKeys.js";
import {
  keepPreviousDataWithinScope,
  mountayaInfiniteQueryOptions,
  mountayaQueryOptions,
  type PagedOperationIdOf,
} from "./operationQueryOptions.js";

/**
 * The walk of a paged listing as TanStack's infinite query: where it starts, how it follows each
 * page's cursor, where it ends, and the entry it caches under.
 */

const PUBLISHABLE_KEY = "pk_test_0123456789abcdef";
const ORGANIZATION_ID = "44444444-4444-4444-4444-444444444444";

const queryClient = (): QueryClient =>
  new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });

/** A client answering each page its cursor names, and keeping the address of each request. */
const pagedBy = (pages: Readonly<Record<string, { next: string | null; rows: unknown[] }>>) => {
  const requested: URL[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    requested.push(url);
    const page = pages[url.searchParams.get("cursor") ?? "first"] ?? { next: null, rows: [] };

    return new Response(
      JSON.stringify({
        data: page.rows,
        extensions: { metadata: { pagination: { limit: 50, next_cursor: page.next } } },
      }),
      { headers: { "Content-Type": "application/json" }, status: 200 },
    );
  });
  const client = new Mountaya({
    credential: { publishableKey: PUBLISHABLE_KEY, sessionToken: "sess_test_member" },
    fetch,
  });

  return { client, requested };
};

describe("mountayaInfiniteQueryOptions", () => {
  it("walks a listing from its first page to the page that names no cursor", async () => {
    const { client, requested } = pagedBy({
      first: { next: "c2", rows: [{ user_id: "a" }] },
      c2: { next: null, rows: [{ user_id: "b" }] },
    });
    const { getNextPageParam, initialPageParam, queryFn, queryKey } = mountayaInfiniteQueryOptions(
      client,
      "getOrganizationMembers",
      { organization_id: ORGANIZATION_ID, query: { limit: 10 } },
    );

    const walked = await queryClient().fetchInfiniteQuery({
      getNextPageParam,
      initialPageParam,
      pages: 5,
      queryFn,
      queryKey,
    });

    expect(walked.pages.flatMap((page) => page.data)).toEqual([{ user_id: "a" }, { user_id: "b" }]);
    expect(requested.map((url) => url.pathname)).toEqual([
      `/v1/organizations/${ORGANIZATION_ID}/members`,
      `/v1/organizations/${ORGANIZATION_ID}/members`,
    ]);
    expect(requested.map((url) => url.searchParams.get("cursor"))).toEqual([null, "c2"]);
    expect(requested.map((url) => url.searchParams.get("limit"))).toEqual(["10", "10"]);
  });

  it("starts at the cursor the arguments name", async () => {
    const { client, requested } = pagedBy({ resume: { next: null, rows: [] } });
    const options = mountayaInfiniteQueryOptions(client, "getItineraries", {
      query: { cursor: "resume" },
    });

    expect(options.initialPageParam).toBe("resume");
    await options.queryFn({ pageParam: options.initialPageParam });

    expect(requested[0]?.searchParams.get("cursor")).toBe("resume");
  });

  it("ends the walk at a page that names no next cursor", () => {
    const options = mountayaInfiniteQueryOptions(
      new Mountaya({ credential: { publishableKey: PUBLISHABLE_KEY } }),
      "getItineraries",
    );
    const page = {
      data: [],
      extensions: { metadata: { pagination: { limit: 50, next_cursor: null } } },
    };

    expect(options.getNextPageParam(page)).toBeNull();
    expect(
      options.getNextPageParam({
        ...page,
        extensions: { metadata: { pagination: { limit: 50, next_cursor: "c2" } } },
      }),
    ).toBe("c2");
  });

  it("caches under the operation's key, apart from a read of one page", () => {
    // A walk holds TanStack's pages and a read of one page holds the body: one key for both
    // would let whichever ran first decide the shape the other reads.
    const client = new Mountaya({ credential: { publishableKey: PUBLISHABLE_KEY } });
    const args = { query: { sort: "name" } } as const;
    const walk = mountayaInfiniteQueryOptions(client, "getItineraries", args).queryKey;
    const page = mountayaQueryOptions(client, "rest", "getItineraries", args).queryKey;

    expect(walk).not.toEqual(page);
    expect(walk.slice(0, page.length)).toEqual(page);
    expect(walk.slice(0, 4)).toEqual(
      mountayaKeys.operation(client.transport.credentialScope, "rest", "getItineraries"),
    );
    expect(mountayaInfiniteQueryOptions(client, "getItineraries").retry).toBe(false);
  });

  it("refuses an operation the surface does not name, as the fetcher's rejection", async () => {
    const client = new Mountaya({ credential: { publishableKey: PUBLISHABLE_KEY } });
    const options = mountayaInfiniteQueryOptions(
      client,
      // A name from outside the types, as a JavaScript caller passes one.
      "getNothing" as PagedOperationIdOf,
    );

    await expect(options.queryFn({ pageParam: null })).rejects.toBeInstanceOf(
      MountayaConfigurationError,
    );
  });

  it("takes a listing that pages and refuses a read of one resource, by type", () => {
    const paged: "getItineraries" extends PagedOperationIdOf ? true : false = true;
    const members: "getOrganizationMembers" extends PagedOperationIdOf ? true : false = true;
    const single: "getItinerary" extends PagedOperationIdOf ? true : false = false;
    const catalog: "getActivities" extends PagedOperationIdOf ? true : false = false;

    expect([paged, members, single, catalog]).toEqual([true, true, false, false]);
  });
});

describe("mountayaQueryOptions", () => {
  it("reads an operation of either unit by its name, through the client's transport", async () => {
    // The REST surface is both units': `getActivities` is the core's, which `new Mountaya` binds,
    // and `getOrganization` the admin unit's, which `new MountayaAdmin(mountaya)` binds. A read
    // names either by its operation id, and each is sent as a call of the client's would be.
    const { client, requested } = pagedBy({ first: { next: null, rows: [] } });
    const cache = queryClient();

    await cache.fetchQuery(mountayaQueryOptions(client, "rest", "getActivities"));
    await cache.fetchQuery(
      mountayaQueryOptions(client, "rest", "getOrganization", { organization_id: ORGANIZATION_ID }),
    );

    expect(requested.map((url) => url.pathname)).toEqual([
      "/v1/activities",
      `/v1/organizations/${ORGANIZATION_ID}`,
    ]);
  });
});

describe("a read while the credential scope is pending", () => {
  /** A client over a session token source whose snapshot the case names. */
  const over = (snapshot: { isLoading: boolean; token: string | undefined }) =>
    new Mountaya({
      credential: {
        publishableKey: PUBLISHABLE_KEY,
        sessionToken: {
          getSnapshot: () => ({ error: undefined, userId: undefined, ...snapshot }),
          subscribe: () => () => {},
        },
      },
    });

  it("holds a read and a walk until the source's first token lands, and runs both after", () => {
    const pending = over({ isLoading: true, token: undefined });
    const settled = over({ isLoading: false, token: "sess_1" });
    const args = { organization_id: ORGANIZATION_ID } as const;

    expect(mountayaQueryOptions(pending, "rest", "getOrganization", args).enabled).toBe(false);
    expect(mountayaInfiniteQueryOptions(pending, "getOrganizationMembers", args).enabled).toBe(
      false,
    );
    expect(mountayaQueryOptions(settled, "rest", "getOrganization", args).enabled).toBe(true);
    expect(mountayaInfiniteQueryOptions(settled, "getOrganizationMembers", args).enabled).toBe(
      true,
    );
  });

  it("runs at once for a credential with nothing on its way", () => {
    expect(
      mountayaQueryOptions(
        new Mountaya({ credential: { publishableKey: PUBLISHABLE_KEY } }),
        "rest",
        "getActivities",
      ).enabled,
    ).toBe(true);
    expect(
      mountayaQueryOptions(over({ isLoading: false, token: undefined }), "rest", "getActivities")
        .enabled,
    ).toBe(true);
  });
});

describe("keepPreviousDataWithinScope", () => {
  it("keeps the previous answer only where it was read under the same credential scope", () => {
    const keep = keepPreviousDataWithinScope(
      mountayaKeys.operation("scope b", "rest", "getItineraries"),
    );
    const rows = [{ id: "a" }];

    expect(
      keep(rows, {
        queryKey: mountayaKeys.operation("scope b", "rest", "getItineraries", { query: {} }),
      }),
    ).toBe(rows);
    expect(
      keep(rows, { queryKey: mountayaKeys.operation("scope a", "rest", "getItineraries") }),
    ).toBeUndefined();
    expect(keep(rows, undefined)).toBeUndefined();
  });
});
