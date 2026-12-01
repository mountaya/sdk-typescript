import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vite-plus/test";

import { Mountaya, MountayaConfigurationError, type PagedResponse } from "@mountaya/client";

import { mountayaQueryOptions } from "./operationQueryOptions.js";
import * as builders from "./studioQueryOptions.js";
import {
  collectionSpecificationQueryOptions,
  collectionsInfiniteQueryOptions,
  itinerariesInfiniteQueryOptions,
  itineraryQueryOptions,
  type StudioInfiniteQueryOptions,
  zoneQueryOptions,
  zonesInfiniteQueryOptions,
} from "./studioQueryOptions.js";

// A member the record's type marks required and nullable, which this fixture leaves out, reads
// null as the answer is decoded, so a record is matched by the members it states.

const PUBLISHABLE_KEY = "pk_test_0123456789abcdef";

const queryClient = (): QueryClient =>
  new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });

const mountaya = (publishableKey: string): Mountaya =>
  new Mountaya({ credential: { publishableKey } });

/** The builders of one resource, by name: every builder but the listings. */
type ResourceBuilderName = {
  [Name in keyof typeof builders]: Name extends `${string}InfiniteQueryOptions`
    ? never
    : Name extends `${string}QueryOptions`
      ? Name
      : never;
}[keyof typeof builders];

/** Whether one export of the module is a builder of one resource. */
const isResourceBuilder = (
  entry: [string, unknown],
): entry is [ResourceBuilderName, (typeof builders)[ResourceBuilderName]] =>
  entry[0].endsWith("QueryOptions") && !entry[0].endsWith("InfiniteQueryOptions");

describe("an absent id", () => {
  it("refuses the request rather than sending an empty one, where enabled is not a gate", async () => {
    // `ensureQueryData` and `prefetchQuery` run the fetcher whatever `enabled` says, so a loader
    // prefetching a target it has not resolved yet would send `GET /v1/itineraries/`, which is
    // the collection listing, not a 404, and reads as a successful response of the wrong shape.
    const client = mountaya(PUBLISHABLE_KEY);
    const getItinerary = vi.spyOn(client.studio.itineraries, "getItinerary");

    await expect(
      queryClient().ensureQueryData(itineraryQueryOptions(client, undefined)),
    ).rejects.toThrow(/^itineraryQueryOptions: the itinerary id is undefined/);
    expect(getItinerary).not.toHaveBeenCalled();
  });
});

describe("an empty id", () => {
  // The empty string is what a builder writes into the key of a read with nothing to address,
  // and what `params.id ?? ""` hands over for a route that has not resolved. Admitted as an id
  // it sends `GET /v1/itineraries/`, the listing, and caches that answer under the one key
  // every disabled read of the kind observes.
  const identified = Object.entries(builders).filter(isResourceBuilder);

  it("covers every builder that addresses one resource", () => {
    expect(identified.length).toBeGreaterThan(1);
    expect(identified.map(([name]) => name)).toContain("itineraryQueryOptions");
  });

  for (const [name, build] of identified) {
    it(`${name} reads an empty id as an absent one`, async () => {
      const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
      const client = new Mountaya({ credential: { publishableKey: PUBLISHABLE_KEY }, fetch });
      const options = build(client, "");

      expect(options.enabled).toBe(false);
      expect(options.queryKey).toEqual(build(client, undefined).queryKey);
      await expect(options.queryFn({})).rejects.toBeInstanceOf(MountayaConfigurationError);
      await expect(options.queryFn({})).rejects.toThrow(
        new RegExp(`^${name}: the \\w+ id is an empty string`),
      );
      expect(fetch).not.toHaveBeenCalled();
    });

    it(`${name} names itself and the next step when it refuses an absent id`, async () => {
      const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
      const client = new Mountaya({ credential: { publishableKey: PUBLISHABLE_KEY }, fetch });

      await expect(build(client, undefined).queryFn({})).rejects.toThrow(
        new RegExp(`^${name}: the \\w+ id is undefined, so there is nothing to read\\. Resolve`),
      );
      expect(fetch).not.toHaveBeenCalled();
    });
  }
});

/** An id every builder is handed in the cases below. */
const RESOURCE_ID = "11111111-1111-1111-1111-111111111111";

/** Every builder of one resource the module publishes, by name: every read but the listings. */
const everyBuilder = Object.entries(builders).filter(isResourceBuilder);

/** A client whose requests are answered by `answer`, with each request kept for the case to read. */
const answeredBy = (answer: unknown) => {
  const fetch = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ data: answer }), {
        headers: { "Content-Type": "application/json" },
        status: 200,
      }),
  );
  const client = new Mountaya({ credential: { publishableKey: PUBLISHABLE_KEY }, fetch });

  /** The address of the one request the client made. */
  const requested = (): URL => {
    expect(fetch).toHaveBeenCalledTimes(1);
    const [input] = fetch.mock.calls[0] ?? [];

    return new URL(input instanceof Request ? input.url : (input ?? ""));
  };

  return { client, fetch, requested };
};

describe("what every read carries for TanStack's own hooks", () => {
  it.each(everyBuilder)(
    "%s turns TanStack's retries off, since the client retries",
    (_name, build) => {
      expect(build(mountaya(PUBLISHABLE_KEY), RESOURCE_ID).retry).toBe(false);
    },
  );

  it.each(everyBuilder)(
    "%s projects the record out of the body its entry holds",
    (_name, build) => {
      const record = { id: RESOURCE_ID };
      const { select } = build(mountaya(PUBLISHABLE_KEY), RESOURCE_ID);

      expect(select({ data: record, extensions: { metadata: {} } } as never)).toBe(record);
    },
  );
});

describe("how long a read is served without revalidating", () => {
  const FIVE_MINUTES = 5 * 60 * 1000;

  // One resource, and the specification derived from it, is refetched by the invalidation a
  // write triggers. A listing's window is the listings' own case below.
  const windows: Readonly<Record<string, number>> = {
    collectionQueryOptions: FIVE_MINUTES,
    collectionSpecificationQueryOptions: FIVE_MINUTES,
    itineraryQueryOptions: FIVE_MINUTES,
    itinerarySpecificationQueryOptions: FIVE_MINUTES,
    zoneQueryOptions: FIVE_MINUTES,
  };

  it("states a window for every builder, so a new read cannot ship at TanStack's zero", () => {
    expect(everyBuilder.map(([name]) => name).sort()).toEqual(Object.keys(windows).sort());
  });

  it.each(everyBuilder)("%s serves its answer for its own window", (name, build) => {
    const client = mountaya(PUBLISHABLE_KEY);

    expect(build(client, RESOURCE_ID).staleTime).toBe(windows[name]);
    // The window belongs to the read and not to what it addresses.
    expect(build(client, undefined).staleTime).toBe(windows[name]);
  });
});

describe("when a read runs", () => {
  const identified = everyBuilder;

  it.each(identified)("%s is idle for an undefined id and live for a named one", (_name, build) => {
    const client = mountaya(PUBLISHABLE_KEY);

    expect(build(client, undefined).enabled).toBe(false);
    expect(build(client, RESOURCE_ID).enabled).toBe(true);
  });

  it.each(identified)(
    "%s is refused through ensureQueryData for an undefined id, and sends nothing",
    async (name, build) => {
      const { client, fetch } = answeredBy({});

      // The fetcher alone, under a key of the case's own: the builders' options are one union
      // over their bodies, and what is asked here is whether the fetcher refuses.
      const { queryFn } = build(client, undefined);

      await expect(
        queryClient().ensureQueryData<unknown>({ queryFn, queryKey: [name] }),
      ).rejects.toThrow(new RegExp(`^${name}: the \\w+ id is undefined`));
      expect(fetch).not.toHaveBeenCalled();
    },
  );
});

/**
 * A client over a session token source whose first mint is still out: its credential scope names
 * a session and not yet the user the token will name.
 */
const awaitingFirstToken = (): Mountaya =>
  new Mountaya({
    credential: {
      publishableKey: PUBLISHABLE_KEY,
      sessionToken: {
        getSnapshot: () => ({ error: undefined, isLoading: true, token: undefined }),
        subscribe: () => () => {},
      },
    },
  });

describe("a read while the credential scope is pending", () => {
  it.each(everyBuilder)(
    "%s holds a named read until the first token settles the scope",
    (_name, build) => {
      // The key names the scope, which the first token refines: a read run before it would be
      // keyed and fetched again once it lands.
      expect(build(awaitingFirstToken(), RESOURCE_ID).enabled).toBe(false);
    },
  );

  it.each([
    ["itinerariesInfiniteQueryOptions", itinerariesInfiniteQueryOptions],
    ["collectionsInfiniteQueryOptions", collectionsInfiniteQueryOptions],
    ["zonesInfiniteQueryOptions", zonesInfiniteQueryOptions],
  ] as const)(
    "%s holds the walk until the first token settles the scope, and runs it after",
    (_name, build) => {
      expect(build(awaitingFirstToken()).enabled).toBe(false);
      expect(build(mountaya(PUBLISHABLE_KEY)).enabled).toBe(true);
    },
  );
});

describe("what a read sends", () => {
  // The path each builder reads, on the surface that answers it. A builder wired to its
  // neighbour's operation sends a well-formed request and caches the wrong resource.
  const addresses: Readonly<Record<string, string>> = {
    collectionQueryOptions: `https://api.mountaya.com/v1/collections/${RESOURCE_ID}`,
    collectionSpecificationQueryOptions: `https://tiles.mountaya.com/v1/collections/${RESOURCE_ID}/specification`,
    itineraryQueryOptions: `https://api.mountaya.com/v1/itineraries/${RESOURCE_ID}`,
    itinerarySpecificationQueryOptions: `https://tiles.mountaya.com/v1/itineraries/${RESOURCE_ID}/specification`,
    zoneQueryOptions: `https://api.mountaya.com/v1/zones/${RESOURCE_ID}`,
  };

  it.each(everyBuilder)(
    "%s reads its own resource by the id it is given, and answers the response's body",
    async (name, build) => {
      const answer = { read_by: name };
      const { client, requested } = answeredBy(answer);

      await expect(build(client, RESOURCE_ID).queryFn({})).resolves.toMatchObject({ data: answer });

      expect(requested().href).toBe(addresses[name]);
    },
  );

  it.each(everyBuilder)(
    "%s stops its request when the run it belongs to is aborted",
    async (_name, build) => {
      // TanStack hands each run of a query its own signal and aborts it when the run is
      // superseded. A fetcher that dropped it would hold the connection for an answer nothing
      // reads.
      let sent: (signal: AbortSignal | undefined) => void = () => {};
      const sending = new Promise<AbortSignal | undefined>((resolve) => {
        sent = resolve;
      });
      const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const signal = (input instanceof Request ? input.signal : init?.signal) ?? undefined;

        return new Promise<Response>((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason));
          sent(signal);
        });
      });
      const client = new Mountaya({ credential: { publishableKey: PUBLISHABLE_KEY }, fetch });
      const run = new AbortController();
      const superseded = new Error("superseded by a later run");

      const reading = build(client, RESOURCE_ID).queryFn({ signal: run.signal });
      const signal = await sending;
      run.abort(superseded);

      // Read before the rejection is awaited: a request that never heard of the abort would
      // never settle.
      expect(signal?.aborted).toBe(true);
      await expect(reading).rejects.toBe(superseded);
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it("the published surface is asked for by name", async () => {
    const { client, requested } = answeredBy({});

    await itineraryQueryOptions(client, RESOURCE_ID, { surface: "published" }).queryFn({});

    expect(requested().searchParams.get("surface")).toBe("published");
  });

  it.each([["an explicit draft", "draft"] as const, ["no surface", undefined] as const])(
    "%s sends no surface, since the draft is what the route answers by default",
    async (_how, surface) => {
      const { client, requested } = answeredBy({});

      await itineraryQueryOptions(client, RESOURCE_ID, { surface }).queryFn({});

      expect(requested().search).toBe("");
    },
  );

  it("a zone's published surface is asked for by name, and its draft by none", async () => {
    // A zone is published as an itinerary is, and read the same way.
    const published = answeredBy({});
    await zoneQueryOptions(published.client, RESOURCE_ID, { surface: "published" }).queryFn({});
    expect(published.requested().searchParams.get("surface")).toBe("published");

    const draft = answeredBy({});
    await zoneQueryOptions(draft.client, RESOURCE_ID).queryFn({});
    expect(draft.requested().search).toBe("");
  });

  it("a collection's specification asks for the layers its query names, and none it leaves out", async () => {
    const asked = answeredBy({});
    await collectionSpecificationQueryOptions(asked.client, RESOURCE_ID, {
      with_zones: false,
    }).queryFn({});
    expect(asked.requested().searchParams.get("with_zones")).toBe("false");

    const left = answeredBy({});
    await collectionSpecificationQueryOptions(left.client, RESOURCE_ID).queryFn({});
    expect(left.requested().search).toBe("");
  });

  it("a collection's specification read with a query lands on an entry of its own", () => {
    const { client } = answeredBy({});

    expect(
      collectionSpecificationQueryOptions(client, RESOURCE_ID, { with_zones: true }).queryKey,
    ).not.toEqual(collectionSpecificationQueryOptions(client, RESOURCE_ID).queryKey);
  });
});

describe("a listing, read a page at a time", () => {
  /** A client answering each request with the page its cursor names, and keeping each request. */
  const pagedBy = (pages: Readonly<Record<string, { rows: unknown[]; next: string | null }>>) => {
    const fetch = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : input);
      const page = pages[url.searchParams.get("cursor") ?? "first"] ?? { next: null, rows: [] };

      return new Response(
        JSON.stringify({
          data: page.rows,
          extensions: { metadata: { pagination: { limit: 50, next_cursor: page.next } } },
        }),
        { headers: { "Content-Type": "application/json" }, status: 200 },
      );
    });
    const client = new Mountaya({ credential: { publishableKey: PUBLISHABLE_KEY }, fetch });
    const requested = (): URL[] =>
      fetch.mock.calls.map(
        ([input]) => new URL(input instanceof Request ? input.url : (input ?? "")),
      );

    return { client, requested };
  };

  /** Walks one listing to its end through TanStack, and answers the rows its `select` joins. */
  const walk = async <TPage extends PagedResponse<unknown>>(
    options: StudioInfiniteQueryOptions<TPage>,
  ): Promise<TPage["data"]> => {
    const { getNextPageParam, initialPageParam, queryFn, queryKey, select } = options;
    const walked = await queryClient().fetchInfiniteQuery({
      getNextPageParam,
      initialPageParam,
      pages: 3,
      queryFn,
      queryKey,
    });

    return select(walked);
  };

  const listings = [
    [
      "itinerariesInfiniteQueryOptions",
      (client: Mountaya) => walk(itinerariesInfiniteQueryOptions(client)),
      "/v1/itineraries",
    ],
    [
      "collectionsInfiniteQueryOptions",
      (client: Mountaya) => walk(collectionsInfiniteQueryOptions(client)),
      "/v1/collections",
    ],
    [
      "zonesInfiniteQueryOptions",
      (client: Mountaya) => walk(zonesInfiniteQueryOptions(client)),
      "/v1/zones",
    ],
  ] as const;

  const options = [
    ["itinerariesInfiniteQueryOptions", itinerariesInfiniteQueryOptions],
    ["collectionsInfiniteQueryOptions", collectionsInfiniteQueryOptions],
    ["zonesInfiniteQueryOptions", zonesInfiniteQueryOptions],
  ] as const;

  it("covers every listing the module publishes", () => {
    const published = Object.keys(builders).filter((name) => name.endsWith("InfiniteQueryOptions"));

    expect(published.sort()).toEqual(listings.map(([name]) => name).sort());
  });

  it.each(listings)(
    "%s walks the listing from its first page to the page that names no cursor",
    async (_name, walkOf, path) => {
      const { client, requested } = pagedBy({
        c2: { next: null, rows: [{ id: "b" }] },
        first: { next: "c2", rows: [{ id: "a" }] },
      });

      await expect(walkOf(client)).resolves.toMatchObject([{ id: "a" }, { id: "b" }]);
      expect(requested().map((url) => url.pathname)).toEqual([path, path]);
      expect(requested()[0]?.searchParams.has("cursor")).toBe(false);
      expect(requested()[1]?.searchParams.get("cursor")).toBe("c2");
    },
  );

  it.each(options)(
    "%s is always live, is served for thirty seconds and leaves retrying to the client",
    (_name, build) => {
      const read = build(mountaya(PUBLISHABLE_KEY));

      expect(read.enabled).toBe(true);
      expect(read.staleTime).toBe(30 * 1000);
      expect(read.retry).toBe(false);
      expect(read.initialPageParam).toBeNull();
    },
  );

  it("sends the filters, the sort and the page size on every page", async () => {
    const { client, requested } = pagedBy({
      c2: { next: null, rows: [] },
      first: { next: "c2", rows: [{ id: "a" }] },
    });

    const { getNextPageParam, initialPageParam, queryFn, queryKey } =
      itinerariesInfiniteQueryOptions(client, { limit: 20, sort: "name", status: "draft" });
    await queryClient().fetchInfiniteQuery({
      getNextPageParam,
      initialPageParam,
      pages: 2,
      queryFn,
      queryKey,
    });

    for (const url of requested()) {
      expect(url.searchParams.get("limit")).toBe("20");
      expect(url.searchParams.get("sort")).toBe("name");
      expect(url.searchParams.get("status")).toBe("draft");
    }
  });

  it("keeps a walk and a read of one page of the same listing in two entries", () => {
    // A walk holds TanStack's pages and a read of one page holds the body: under one key the
    // two would overwrite each other's shape.
    const client = mountaya(PUBLISHABLE_KEY);
    const walk = itinerariesInfiniteQueryOptions(client, { sort: "name" }).queryKey;
    const page = mountayaQueryOptions(client, "rest", "getItineraries", {
      query: { sort: "name" },
    }).queryKey;

    expect(walk).not.toEqual(page);
    expect(walk.slice(0, page.length)).toEqual(page);
  });

  it("names a walk apart from the same listing under another filter", () => {
    const client = mountaya(PUBLISHABLE_KEY);

    expect(
      collectionsInfiniteQueryOptions(client, { itinerary_id: RESOURCE_ID }).queryKey,
    ).not.toEqual(collectionsInfiniteQueryOptions(client, { zone_id: RESOURCE_ID }).queryKey);
  });
});
