import { QueryClient, QueryClientProvider, type UseMutationOptions } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, expectTypeOf, it, vi } from "vite-plus/test";

import {
  data,
  isMountayaError,
  Mountaya,
  type MountayaApiError,
  MountayaConfigurationError,
  MountayaConnectionError,
  type MountayaError,
  MountayaNotFoundError,
  rest,
  type Surface,
  tiles,
} from "@mountaya/client";
import { rest as adminRest } from "@mountaya/client/admin";

import { MountayaProvider } from "../providers/MountayaProvider.js";
import type { OperationArgsOf, OperationIdOf } from "../rules/mountayaKeys.js";
import { mountayaQueryOptions } from "../rules/operationQueryOptions.js";
import {
  type MountayaQueryOptions,
  useMountayaCustomQuery,
  useMountayaKeys,
  useMountayaMutation,
  useMountayaQuery,
} from "./mountayaQueries.js";

// A member the record's type marks required and nullable, which this fixture leaves out, reads
// null as the answer is decoded, so a record is matched by the members it states.

/**
 * A query client with retry DELAYS out of the way, and nothing else changed.
 *
 * Deliberately not `retry: false` in the defaults. That is the very thing under test, and
 * setting it here would leave every assertion below passing for hooks that had stopped
 * setting it themselves.
 */
const queryClient = (): QueryClient =>
  new QueryClient({
    defaultOptions: { mutations: { retryDelay: 0 }, queries: { retryDelay: 0 } },
  });

const withQueryClient = (client: QueryClient) => {
  const Wrapper = ({ children }: { children: ReactNode }): ReactElement =>
    createElement(QueryClientProvider, { children, client });

  return Wrapper;
};

/**
 * The client provider alone, with no query client above it.
 *
 * `useMountayaKeys` builds keys and runs nothing, so a query client would be scenery, and
 * scenery in a wrapper is the kind of thing that turns a hook's dependency into a habit.
 */
const withMountaya = (mountaya: Mountaya) => {
  const Wrapper = ({ children }: { children: ReactNode }): ReactElement =>
    createElement(MountayaProvider, { children, client: mountaya });

  return Wrapper;
};

const mountaya = (publishableKey: string): Mountaya =>
  new Mountaya({ credential: { publishableKey } });

/** A rejection that looks like the platform's, so the retry counts are the only variable. */
const notFound = (message: string): MountayaApiError => new MountayaNotFoundError(message, 404, []);

afterEach(() => {
  cleanup();
});

/** The operations of a surface that take no arguments, by name. */
type NoArguments<S extends Surface> = {
  [Op in OperationIdOf<S>]: [OperationArgsOf<S, Op>] extends [never] ? Op : never;
}[OperationIdOf<S>];

describe("useMountayaKeys", () => {
  it("binds the provider's credential into every key it hands back", () => {
    // The scope is the segment nobody remembers to pass, and forgetting it is invisible:
    // the application renders correctly under one credential and serves another
    // credential's cached answer under a second. Bound here, it cannot be omitted.
    //
    // Compared against the credential the client reports rather than against a spelled-out
    // "key:pk_…", because the spelling belongs to the client and is asserted there. What is
    // this package's to get right is that the value is threaded through, and in which
    // segment.
    const client = mountaya("pk_test_0123456789abcdef");
    const scope = client.transport.credentialScope;

    const view = renderHook(() => useMountayaKeys(), {
      wrapper: withMountaya(client),
    });
    const keys = view.result.current;

    expect(keys.all()).toEqual(["mountaya"]);
    expect(keys.scope()).toEqual(["mountaya", scope]);
    expect(keys.surface("rest")).toEqual(["mountaya", scope, "rest"]);
    expect(keys.operation("rest", "getItinerary")).toEqual([
      "mountaya",
      scope,
      "rest",
      "getItinerary",
    ]);
    expect(keys.operation("rest", "getItinerary", { itinerary_id: "i1" })).toEqual([
      "mountaya",
      scope,
      "rest",
      "getItinerary",
      { itinerary_id: "i1" },
    ]);
  });

  it("hands back one object across re-renders, so it can sit in a dependency array", () => {
    // A caller writes `useMemo(…, [keys])` or `useEffect(…, [keys.operation])`. A fresh
    // object each render turns either into an effect that runs every render, and for an
    // effect that fetches, that is a request loop rather than a slow render.
    const view = renderHook(() => useMountayaKeys(), {
      wrapper: withMountaya(mountaya("pk_test_0123456789abcdef")),
    });
    const first = view.result.current;

    view.rerender();
    view.rerender();

    expect(view.result.current).toBe(first);
  });

  it("gives two credentials different keys for the same read", () => {
    // The separation this buys is the one `rules/mountayaKeys.test.ts` holds the builder to; what is
    // asserted here is that binding preserves it, rather than collapsing both providers
    // onto whichever scope was read first.
    const signedIn = renderHook(() => useMountayaKeys(), {
      wrapper: withMountaya(mountaya("pk_test_0123456789abcdef")),
    });
    const visitor = renderHook(() => useMountayaKeys(), {
      wrapper: withMountaya(mountaya("pk_test_fedcba9876543210")),
    });

    expect(
      signedIn.result.current.operation("rest", "getItinerary", { itinerary_id: "i1" }),
    ).not.toEqual(visitor.result.current.operation("rest", "getItinerary", { itinerary_id: "i1" }));
  });
});

describe("useMountayaCustomQuery", () => {
  it("lets a failed call fail once, because the client has already retried it", async () => {
    // The arithmetic is the module note's in `mountayaQueries.ts`: TanStack's default retries
    // over the client's own turn one failed call into twelve requests against the Data API's
    // per-minute quota, so the hook lets the call fail once.
    const queryFn = vi.fn(() => Promise.reject(notFound("gone")));

    const view = renderHook(() => useMountayaCustomQuery(["itinerary"], queryFn), {
      wrapper: withQueryClient(queryClient()),
    });

    await waitFor(() => {
      expect(view.result.current.isError).toBe(true);
    });

    expect(queryFn).toHaveBeenCalledTimes(1);
  });

  it("still lets a caller ask for retries, which is what makes the default a default", async () => {
    // `retry: false` sits BEFORE the spread, so an option overrides it. That ordering is
    // the difference between a default and a decision taken away from the caller: someone
    // who has read the module note and wants another layer gets one.
    const queryFn = vi.fn(() => Promise.reject(notFound("gone")));

    const view = renderHook(() => useMountayaCustomQuery(["itinerary"], queryFn, { retry: 2 }), {
      wrapper: withQueryClient(queryClient()),
    });

    await waitFor(() => {
      expect(view.result.current.isError).toBe(true);
    });

    expect(queryFn).toHaveBeenCalledTimes(3);
  });

  it("keeps the key and the function it was called with, whatever the options carry", async () => {
    // `queryKey` and `queryFn` sit AFTER the spread, so they win. `MountayaQueryOptions`
    // omits both, which stops a caller writing them by hand, but an application that
    // reuses one options object across its reads assembles that object somewhere the types
    // no longer see it, and a shadowed key is a read served from the wrong cache entry.
    //
    // Smuggled through a variable rather than a cast: the extra properties are only
    // invisible to the compiler because a variable is not a fresh literal.
    const shadowed = vi.fn(() => Promise.resolve("shadowed"));
    const smuggled = { queryFn: shadowed, queryKey: ["shadowed"], staleTime: 0 };
    const options: MountayaQueryOptions<string> = smuggled;

    const queryFn = vi.fn(() => Promise.resolve("real"));
    const client = queryClient();

    const view = renderHook(() => useMountayaCustomQuery(["itinerary"], queryFn, options), {
      wrapper: withQueryClient(client),
    });

    await waitFor(() => {
      expect(view.result.current.data).toBe("real");
    });

    expect(shadowed).not.toHaveBeenCalled();
    expect(client.getQueryData(["itinerary"])).toBe("real");
    expect(client.getQueryData(["shadowed"])).toBeUndefined();
  });
});

describe("useMountayaQuery", () => {
  /** A client whose every request is answered with `body`, each request kept to be read. */
  const answeredWith = (body: unknown, credential?: { readonly sessionToken: string }) => {
    const fetch = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify(body), {
          headers: { "Content-Type": "application/json" },
          status: 200,
        }),
    );
    const client = new Mountaya({
      credential: { publishableKey: `pk_${"0".repeat(32)}`, ...credential },
      fetch,
    });

    return { client, fetch };
  };

  /** The query client and the client provider together, for a read that runs. */
  const withBoth = (queries: QueryClient, client: Mountaya) => {
    const Wrapper = ({ children }: { children: ReactNode }): ReactElement =>
      createElement(QueryClientProvider, {
        children: createElement(MountayaProvider, { children, client }),
        client: queries,
      });

    return Wrapper;
  };

  it("reads one operation under the key its arguments name, holding the body", async () => {
    // The key is the one `useMountayaKeys().operation` builds for the same arguments, so an
    // invalidation names it, and the call is the operation the key names.
    const record = { id: "itin_1", name: "Tour du Mont Blanc" };
    const { client, fetch } = answeredWith({ data: record });
    const queries = queryClient();

    const view = renderHook(
      () => ({
        keys: useMountayaKeys(),
        read: useMountayaQuery("rest", "getItinerary", { itinerary_id: "itin_1" }),
      }),
      { wrapper: withBoth(queries, client) },
    );

    await waitFor(() => expect(view.result.current.read.isSuccess).toBe(true));
    expect(view.result.current.read.data).toMatchObject({ data: record });
    expect(
      queries.getQueryData(
        view.result.current.keys.operation("rest", "getItinerary", { itinerary_id: "itin_1" }),
      ),
    ).toMatchObject({ data: record });
    const [input] = fetch.mock.calls[0] ?? [];
    expect(String(input)).toBe("https://api.mountaya.com/v1/itineraries/itin_1");
  });

  it("reads an operation that takes no arguments", async () => {
    const { client, fetch } = answeredWith({ data: [] });

    const view = renderHook(() => useMountayaQuery("rest", "getActivities"), {
      wrapper: withBoth(queryClient(), client),
    });

    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    expect(String(fetch.mock.calls[0]?.[0])).toBe("https://api.mountaya.com/v1/activities");
  });

  it("lets a failed call fail once, because the client has already retried it", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ errors: [] }), { status: 500 }));
    const client = new Mountaya({
      credential: { publishableKey: `pk_${"0".repeat(32)}` },
      fetch,
      retry: { maxRetries: 0 },
    });

    const view = renderHook(() => useMountayaQuery("rest", "getActivities"), {
      wrapper: withBoth(queryClient(), client),
    });

    await waitFor(() => expect(view.result.current.isError).toBe(true));
    expect(fetch).toHaveBeenCalledTimes(1);
    expectTypeOf(view.result.current.error).toEqualTypeOf<MountayaError | null>();
  });

  it("projects the body through the caller's select", async () => {
    const { client } = answeredWith({ data: { id: "itin_1", name: "GR20" } });

    const view = renderHook(
      () =>
        useMountayaQuery(
          "rest",
          "getItinerary",
          { itinerary_id: "itin_1" },
          { select: (body) => body.data.name },
        ),
      { wrapper: withBoth(queryClient(), client) },
    );

    await waitFor(() => expect(view.result.current.data).toBe("GR20"));
    expectTypeOf(view.result.current.data).toEqualTypeOf<string | undefined>();
  });

  it("keeps two field selections of one Data API input in two entries", async () => {
    // A selection shapes the answer, so the key holds it: the second read is its own request,
    // and neither is served the other's fields.
    const { client, fetch } = answeredWith(
      { data: { geocode: { count: 0, places: [] } } },
      { sessionToken: `sess_${"1".repeat(32)}` },
    );
    const input = { query: "Chamonix" };

    const view = renderHook(
      () => ({
        counted: useMountayaQuery("data", "geocode", input, {
          request: { select: { count: true } },
        }),
        whole: useMountayaQuery("data", "geocode", input),
      }),
      { wrapper: withBoth(queryClient(), client) },
    );

    await waitFor(() => {
      expect(view.result.current.counted.isSuccess).toBe(true);
      expect(view.result.current.whole.isSuccess).toBe(true);
    });
    expect(fetch).toHaveBeenCalledTimes(2);
    expectTypeOf(view.result.current.counted.data).toEqualTypeOf<{ count: number } | undefined>();
  });
});

describe("mountayaQueryOptions", () => {
  it("refuses an operation that takes arguments called with none, before anything is sent", async () => {
    const fetch = vi.fn(async () => new Response("{}", { status: 200 }));
    const client = new Mountaya({ credential: { publishableKey: `pk_${"0".repeat(32)}` }, fetch });

    await expect(
      queryClient().fetchQuery(mountayaQueryOptions(client, "rest", "getItinerary")),
    ).rejects.toThrow(/^mountayaQueryOptions: rest getItinerary takes arguments/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reads an operation whose arguments are all optional with none", async () => {
    const fetch = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ data: [], extensions: {} }), {
          headers: { "Content-Type": "application/json" },
          status: 200,
        }),
    );
    const client = new Mountaya({ credential: { publishableKey: `pk_${"0".repeat(32)}` }, fetch });

    await queryClient().fetchQuery(mountayaQueryOptions(client, "rest", "getItineraries"));

    expect(String(fetch.mock.calls[0]?.[0])).toBe("https://api.mountaya.com/v1/itineraries");
  });

  it.each([
    ["takes no arguments", "getActivities"],
    ["takes only optional arguments", "getItineraries"],
  ] as const)(
    "aborts the request of an operation that %s when TanStack aborts the run",
    async (_label, operationId) => {
      // The transport links the caller's signal into a signal of its own for each attempt, so a
      // request carries a signal whether or not the caller's reached it: what is held is that
      // aborting the run's signal aborts the request.
      const fetch = vi.fn(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(init.signal?.reason);
            });
          }),
      );
      const client = new Mountaya({
        credential: { publishableKey: `pk_${"0".repeat(32)}` },
        fetch,
        retry: { maxRetries: 0 },
      });
      const run = new AbortController();

      const read = mountayaQueryOptions(client, "rest", operationId).queryFn({
        signal: run.signal,
      });
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
      run.abort();

      expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      await expect(read).rejects.toBeDefined();
    },
  );

  it("rejects, rather than throwing, for an operation the surface does not have", async () => {
    // A caller running the fetcher by hand reads a refusal as TanStack does: a rejection.
    const client = new Mountaya({ credential: { publishableKey: `pk_${"0".repeat(32)}` } });
    const options = mountayaQueryOptions(
      client,
      "rest",
      // A name from outside the types, as a JavaScript caller passes one.
      "getNothing" as OperationIdOf<"rest">,
    );

    let read: Promise<unknown> | undefined;
    expect(() => {
      read = options.queryFn({});
    }).not.toThrow();
    await expect(read).rejects.toThrow(
      /^mountayaQueryOptions: rest has no operation named "getNothing"/,
    );
  });

  it("tells an operation that takes no arguments by the parameters it declares", () => {
    // The fetcher calls an operation that declares the transport and the options alone without
    // arguments, and every other with them. Listed by type, so an operation added to the
    // contract with no arguments fails to compile here until it is named. The REST surface's are
    // both units', the core's and the admin unit's.
    const none = {
      getActivities: true,
      getAiProviders: true,
      getBillingProducts: true,
      getMyPreferences: true,
      getWebhookEventTypes: true,
    } as const satisfies Record<NoArguments<"rest">, true>;
    const tilesNone = {
      getItinerariesSpecification: true,
      getZonesSpecification: true,
    } as const satisfies Record<NoArguments<"tiles">, true>;
    const declaredBare = (module: object): string[] =>
      Object.entries(module)
        .filter(([name, value]) => name !== "bind" && typeof value === "function")
        .filter(([, value]) => value.length === 2)
        .map(([name]) => name)
        .sort();

    expect(declaredBare({ ...rest, ...adminRest })).toEqual(Object.keys(none).sort());
    expect(declaredBare(tiles)).toEqual(Object.keys(tilesNone).sort());
    expect(declaredBare(data)).toEqual([]);
  });
});

describe("useMountayaMutation", () => {
  it("lets a failed write fail once", async () => {
    // The shared reason, plus one of its own: a mutation that failed may still have landed,
    // and the client only repeats a write when the platform has said it did nothing.
    const mutationFn = vi.fn((variables: string) => Promise.reject(notFound(variables)));

    const view = renderHook(() => useMountayaMutation(mutationFn), {
      wrapper: withQueryClient(queryClient()),
    });

    act(() => {
      view.result.current.mutate("i1");
    });

    await waitFor(() => {
      expect(view.result.current.isError).toBe(true);
    });

    expect(mutationFn).toHaveBeenCalledTimes(1);

    // Read back off the error rather than off the spy's arguments: the variables are the
    // first of several the mutation is called with, and the error type is pinned to the
    // family's, whose every member carries a message, so this reaches `.message` without
    // narrowing anything.
    expect(view.result.current.error?.message).toBe("i1");
  });

  it("still lets a caller ask for retries", async () => {
    // Same spread order, same reason. A caller who knows a particular write is idempotent
    // is in a position this package is not.
    const mutationFn = vi.fn((variables: string) => Promise.reject(notFound(variables)));

    const view = renderHook(() => useMountayaMutation(mutationFn, { retry: 2 }), {
      wrapper: withQueryClient(queryClient()),
    });

    act(() => {
      view.result.current.mutate("i1");
    });

    await waitFor(() => {
      expect(view.result.current.isError).toBe(true);
    });

    expect(mutationFn).toHaveBeenCalledTimes(3);
  });

  it("keeps the function it was called with, whatever the options carry", async () => {
    const shadowed = vi.fn((variables: string) => Promise.resolve(`shadowed:${variables}`));
    const smuggled = { mutationFn: shadowed, retry: false };
    const options: Omit<UseMutationOptions<string, MountayaError, string>, "mutationFn"> = smuggled;

    const mutationFn = vi.fn((variables: string) => Promise.resolve(`real:${variables}`));

    const view = renderHook(() => useMountayaMutation(mutationFn, options), {
      wrapper: withQueryClient(queryClient()),
    });

    act(() => {
      view.result.current.mutate("i1");
    });

    await waitFor(() => {
      expect(view.result.current.isSuccess).toBe(true);
    });

    expect(view.result.current.data).toBe("real:i1");
    expect(shadowed).not.toHaveBeenCalled();
  });
});

describe("the error a query reports", () => {
  it("is a connection error for a call that timed out, and a member of the family", async () => {
    // A timeout never reached the platform, so it carries no status and no `errors`: typing a
    // query's error as the API error would promise a caller fields this one does not have.
    // The family's predicate answers for it, which is what a caller narrows with first.
    const client = new Mountaya({
      credential: { publishableKey: "pk_test_timeout" },
      // Answers nothing, and rejects with the signal's reason once the attempt's timeout ends it.
      fetch: (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
      retry: { maxRetries: 0 },
    });

    // The call's own timeout, since an operation's server budget outlasts the client's.
    const view = renderHook(
      () =>
        useMountayaCustomQuery(["activities"], (options) =>
          client.studio.activities.getActivities({ ...options, timeoutMs: 5 }),
        ),
      { wrapper: withQueryClient(queryClient()) },
    );

    await waitFor(() => {
      expect(view.result.current.isError).toBe(true);
    });

    const { error } = view.result.current;

    expectTypeOf(error).toEqualTypeOf<MountayaError | null>();
    expect(error).toBeInstanceOf(MountayaConnectionError);
    expect(isMountayaError(error)).toBe(true);
    expect(error?.message).toMatch(/^getActivities: no response within 5 ms/);
  });
});

describe("a custom query in the window before a function credential's first token", () => {
  /** A `fetch` that answers every read of the Data API below with no route. */
  const answering = () =>
    vi.fn(
      async () =>
        new Response(JSON.stringify({ data: { directions: { routes: [] } } }), {
          headers: { "Content-Type": "application/json" },
          status: 200,
        }),
    );

  /** The one read every case below makes: an operation of the Data API, which requires a session. */
  const directionsOf = (client: Mountaya) =>
    client.data.directions({
      activity: "HIKING_AND_TRAIL",
      waypoints: [
        [6.8652, 45.9237],
        [6.9106, 45.901],
      ],
    });

  beforeAll(async () => {
    // The first read of a document waits on its SHA-256, which `crypto.subtle` answers on a
    // later turn of the event loop, and the client keeps that promise for the process. One read
    // awaited to its answer here leaves every read below to reach `fetch` on microtasks alone,
    // so its request is there to be seen, or to be missed, once `settle` resolves.
    await directionsOf(
      new Mountaya({
        credential: {
          publishableKey: `pk_${"0".repeat(32)}`,
          sessionToken: `sess_${"1".repeat(32)}`,
        },
        fetch: answering(),
      }),
    );
  });

  /**
   * A client whose session token answers `undefined` until `mint` hands one over, with its read
   * of the Data API as a mock, so a case sees the operation called as well as the request sent.
   */
  const beforeTheFirstToken = () => {
    let token: string | undefined;
    const fetch = answering();
    const client = new Mountaya({
      credential: { publishableKey: `pk_${"0".repeat(32)}`, sessionToken: () => token },
      fetch,
    });

    return {
      fetch,
      mint: (): void => {
        token = `sess_${"1".repeat(32)}`;
      },
      read: vi.fn(() => directionsOf(client)),
    };
  };

  /**
   * What a mount or a rerender leaves to run, under `act`, on no timer of this suite's. A read
   * that starts has called its operation before the render returns, and reaches `fetch` on the
   * microtasks `act` drains, the document's digest being held since `beforeAll`. The first case
   * below holds both, so an absence asserted after it is an absence.
   */
  const settle = (): Promise<void> =>
    act(async () => {
      await Promise.resolve();
    });

  it("sees, once a mount has settled, the operation and the request of a read that starts", async () => {
    // The control of every absence asserted after `settle`: were it too short for a read to
    // call its operation or to reach `fetch`, each of those cases would pass over a read that
    // had started.
    const { fetch, mint, read } = beforeTheFirstToken();
    mint();
    const view = renderHook(() => useMountayaCustomQuery(["directions"], read), {
      wrapper: withQueryClient(queryClient()),
    });

    await settle();

    expect(read).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);

    // The answer is taken before the case ends, so nothing of it lands after the unmount.
    await waitFor(() => {
      expect(view.result.current.isSuccess).toBe(true);
    });
  });

  it("is refused unsent where its operation requires a session, and the token's arrival repeats nothing", async () => {
    // A key built by hand holds no credential scope, and the hook does not retry, so nothing
    // runs the refused read again when the token lands. A session handed to the client as
    // `useSessionToken`'s `session` waits for the token instead.
    const { fetch, mint, read } = beforeTheFirstToken();
    const view = renderHook(() => useMountayaCustomQuery(["directions"], read), {
      wrapper: withQueryClient(queryClient()),
    });

    await waitFor(() => {
      expect(view.result.current.isError).toBe(true);
    });
    expect(view.result.current.error).toBeInstanceOf(MountayaConfigurationError);
    expect(view.result.current.error?.message).toMatch(/no token has been minted yet/);
    expect(read).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();

    mint();
    view.rerender();
    await settle();

    expect(view.result.current.isError).toBe(true);
    expect(read).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("waits for the token where the host holds it with enabled, then reads once", async () => {
    const { fetch, mint, read } = beforeTheFirstToken();
    let minted = false;
    const view = renderHook(
      () => useMountayaCustomQuery(["directions"], read, { enabled: minted }),
      {
        wrapper: withQueryClient(queryClient()),
      },
    );

    await settle();
    expect(view.result.current.fetchStatus).toBe("idle");
    expect(view.result.current.isError).toBe(false);
    expect(read).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();

    mint();
    minted = true;
    view.rerender();

    await waitFor(() => {
      expect(view.result.current.isSuccess).toBe(true);
    });
    expect(read).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("a read beneath a provider whose session has not named its person yet", () => {
  /** A client over a session token source the case settles by hand, answering every request. */
  const beforeTheFirstMint = () => {
    let snapshot: { isLoading: boolean; token: string | undefined; userId?: string | undefined } = {
      isLoading: true,
      token: undefined,
    };
    const listeners = new Set<() => void>();
    const tokens: Array<string | null> = [];
    const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      tokens.push(new Headers(init?.headers).get("X-Session-Token"));

      return new Response(JSON.stringify({ data: [] }), {
        headers: { "Content-Type": "application/json" },
        status: 200,
      });
    });
    const client = new Mountaya({
      credential: {
        publishableKey: `pk_${"0".repeat(32)}`,
        sessionToken: {
          getSnapshot: () => ({ error: undefined, ...snapshot }),
          subscribe: (listener) => {
            listeners.add(listener);

            return () => {
              listeners.delete(listener);
            };
          },
        },
      },
      fetch,
    });
    const wrapper = ({ children }: { children: ReactNode }): ReactElement =>
      createElement(
        QueryClientProvider,
        { client: queryClient() },
        createElement(MountayaProvider, { children, client }),
      );

    return {
      client,
      fetch,
      mint: (userId: string): void => {
        act(() => {
          snapshot = { isLoading: false, token: "sess_minted", userId };
          for (const listener of listeners) {
            listener();
          }
        });
      },
      tokens,
      wrapper,
    };
  };

  it("holds useMountayaQuery until the token lands, whatever its caller's enabled, then reads once", async () => {
    const { fetch, mint, tokens, wrapper } = beforeTheFirstMint();
    const view = renderHook(
      () => useMountayaQuery("rest", "getActivities", undefined, { enabled: true }),
      { wrapper },
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(view.result.current.fetchStatus).toBe("idle");
    expect(fetch).not.toHaveBeenCalled();

    mint("usr_1");
    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    expect(tokens).toEqual(["sess_minted"]);
  });

  it("holds useMountayaCustomQuery until the token lands, then reads once", async () => {
    const { client, fetch, mint, tokens, wrapper } = beforeTheFirstMint();
    const read = vi.fn((options: { readonly signal?: AbortSignal | undefined }) =>
      client.studio.activities.getActivities(options),
    );
    const view = renderHook(
      () => useMountayaCustomQuery([...useMountayaKeys().scope(), "activities"], read),
      { wrapper },
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(read).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();

    mint("usr_1");
    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    expect(read).toHaveBeenCalledTimes(1);
    expect(tokens).toEqual(["sess_minted"]);
  });
});
