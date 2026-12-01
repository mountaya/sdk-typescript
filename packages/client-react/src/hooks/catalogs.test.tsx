import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { Mountaya, type RestSchema } from "@mountaya/client";

import { MountayaProvider } from "../providers/MountayaProvider.js";
import { activitiesQueryKey, layersQueryKey } from "../rules/catalogKeys.js";
import { activitiesQueryOptions, layersQueryOptions } from "../rules/catalogQueryOptions.js";
import type { StudioQueryOptions } from "../rules/studioQueryOptions.js";
import { useMountayaQuery } from "./mountayaQueries.js";
import { useActivities } from "./useActivities.js";
import { useLayers } from "./useLayers.js";

/**
 * The catalogs a studio cannot draw without, and the one place they deliberately differ.
 *
 * The activity taxonomy is the same list for every credential; the layer manifest is narrowed
 * by the API to what the caller may draw. So one is cached under a constant scope and the
 * other under the credential's, and getting that backwards is invisible until a page holds two
 * credentials at once, which the embed preview inside the studio does.
 */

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
 * The two fixtures are typed off the published schemas rather than sketched, because vitest
 * does NOT type-check: a shape that drifts from the contract runs green here and is caught
 * only by `tsc -p tsconfig.test.json`. Every assertion below compares by identity, so the
 * contents are the minimum the types require and nothing more.
 */
const emptyLocales: RestSchema.Locales = {
  de: null,
  en: null,
  es: null,
  fr: null,
  it: null,
  ja: null,
  zh: null,
};

const overlay = (slug: string): RestSchema.Overlay => ({
  capabilities: { client: { timestamp: false }, server: { timestamp: false } },
  content_type: "application/x-protobuf",
  id: "00000000-0000-0000-0000-000000000000",
  locales: emptyLocales,
  slug,
  sources: [],
});

const manifest = (): RestSchema.Layers => ({
  elevation: {
    id: "55763749-32b4-42d5-9f62-b6c51ef54d99",
    tile_size: 512,
    url: "https://tiles.test/terrain-rgb.json",
  },
  itineraries: overlay("itineraries"),
  overlays: [],
  terrains: [],
  zones: overlay("zones"),
});

const catalog = (): RestSchema.CategoryActivities[] => [
  {
    children: [],
    id: "00000000-0000-0000-0000-000000000001",
    locales: emptyLocales,
    slug: "land",
  },
];

afterEach(() => {
  cleanup();
});

describe("useLayers", () => {
  it("reads the manifest through the provider's client", async () => {
    const client = mountaya("pk_test_0123456789abcdef");
    const layers = manifest();
    const getLayers = vi.spyOn(client.tiles, "getTileLayers").mockResolvedValue({ data: layers });

    const view = renderHook(() => useLayers(), {
      wrapper: wrapper(client, queryClient()),
    });

    await waitFor(() => expect(view.result.current.data).toBe(layers));
    expect(getLayers).toHaveBeenCalledTimes(1);
  });

  it("writes under the key a cache reader would look it up by", async () => {
    // `getQueryData` answers undefined to a near-miss rather than failing, so a reader holding
    // a key spelled at its own call site goes quietly empty the day the hook's key changes.
    const client = mountaya("pk_test_0123456789abcdef");
    const layers = manifest();
    vi.spyOn(client.tiles, "getTileLayers").mockResolvedValue({ data: layers });
    const queries = queryClient();

    const view = renderHook(() => useLayers(), { wrapper: wrapper(client, queries) });

    await waitFor(() => expect(view.result.current.data).toBe(layers));
    // The entry holds the operation's answer as the client returns it, and the hook projects
    // the manifest out of it.
    expect(queries.getQueryData(layersQueryKey(client.transport.credentialScope))).toEqual({
      data: layers,
    });
  });

  it("shares one entry with a generic read of getTileLayers, each answering its own shape", async () => {
    const layers = manifest();
    const fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ data: layers }), {
          headers: { "Content-Type": "application/json" },
          status: 200,
        }),
    );
    const client = new Mountaya({
      credential: { publishableKey: "pk_test_0123456789abcdef" },
      fetch,
    });

    const view = renderHook(
      () => ({ generic: useMountayaQuery("tiles", "getTileLayers"), hook: useLayers() }),
      { wrapper: wrapper(client, queryClient()) },
    );

    await waitFor(() => {
      expect(view.result.current.generic.isSuccess).toBe(true);
      expect(view.result.current.hook.isSuccess).toBe(true);
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(view.result.current.generic.data).toEqual({ data: layers });
    expect(view.result.current.hook.data).toEqual(layers);
  });

  it("reads the manifest of the studio scope it names, under that scope's own entry", async () => {
    // The API draws an organization's overlays only for the scope that names it, so two scopes
    // never share one manifest, and a scope switch is a read of the other entry.
    const client = mountaya("pk_test_0123456789abcdef");
    const personal = manifest();
    const scoped = manifest();
    const getLayers = vi.spyOn(client.tiles, "getTileLayers").mockImplementation(async (args) => ({
      data: args?.query?.organization_id === "org-1" ? scoped : personal,
    }));
    const queries = queryClient();

    const view = renderHook(() => useLayers("org-1"), { wrapper: wrapper(client, queries) });

    await waitFor(() => expect(view.result.current.data).toBe(scoped));
    expect(getLayers).toHaveBeenCalledExactlyOnceWith(
      { query: { organization_id: "org-1" } },
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(queries.getQueryData(layersQueryKey(client.transport.credentialScope, "org-1"))).toEqual(
      { data: scoped },
    );
    expect(queries.getQueryData(layersQueryKey(client.transport.credentialScope))).toBeUndefined();
  });

  it("sends no organization for the read that names none", async () => {
    const client = mountaya("pk_test_0123456789abcdef");
    const getLayers = vi
      .spyOn(client.tiles, "getTileLayers")
      .mockResolvedValue({ data: manifest() });

    const view = renderHook(() => useLayers(""), { wrapper: wrapper(client, queryClient()) });

    await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
    expect(getLayers.mock.calls[0]?.[0]).toEqual({ query: { organization_id: undefined } });
  });

  it("serves a second mount from cache rather than refetching a manifest that rarely changes", async () => {
    // A studio mounts on every navigation into the editor. Without the long staleTime this is
    // one network round trip per navigation to learn nothing changed.
    const client = mountaya("pk_test_0123456789abcdef");
    const getLayers = vi
      .spyOn(client.tiles, "getTileLayers")
      .mockResolvedValue({ data: manifest() });
    const queries = queryClient();

    const first = renderHook(() => useLayers(), { wrapper: wrapper(client, queries) });
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));

    const second = renderHook(() => useLayers(), { wrapper: wrapper(client, queries) });
    await waitFor(() => expect(second.result.current.isSuccess).toBe(true));

    expect(getLayers).toHaveBeenCalledTimes(1);
  });
});

describe("useActivities", () => {
  it("reads the catalog through the provider's client", async () => {
    const client = mountaya("pk_test_0123456789abcdef");
    const activities = catalog();
    const getActivities = vi
      .spyOn(client.studio.activities, "getActivities")
      .mockResolvedValue({ data: activities });

    const view = renderHook(() => useActivities(), {
      wrapper: wrapper(client, queryClient()),
    });

    await waitFor(() => expect(view.result.current.data).toBe(activities));
    expect(getActivities).toHaveBeenCalledTimes(1);
  });

  it("caches under one constant scope, so an organization switch does not refetch it", async () => {
    // The complement of the manifest's rule, and the reason the two are asserted together: the
    // taxonomy is identical under every credential, so keying it per credential would refetch
    // the same document on every organization switch and every share-token rotation.
    const client = mountaya("pk_test_0123456789abcdef");
    const activities = catalog();
    vi.spyOn(client.studio.activities, "getActivities").mockResolvedValue({ data: activities });
    const queries = queryClient();

    const view = renderHook(() => useActivities(), { wrapper: wrapper(client, queries) });

    await waitFor(() => expect(view.result.current.data).toBe(activities));
    expect(queries.getQueryData(activitiesQueryKey())).toEqual({ data: activities });
  });
});

/**
 * The cases every catalog builder answers handed to TanStack's own `useQuery`, declared once and
 * run for each builder with its own types.
 */
const describeBuilder = <TBody extends { readonly data: unknown }>(
  name: string,
  build: (client: Mountaya) => StudioQueryOptions<TBody>,
  record: () => TBody["data"],
): void => {
  describe(`${name} handed to TanStack's own useQuery`, () => {
    it("fails once where the client has stopped retrying, whatever TanStack's own default", async () => {
      // TanStack retries three times by default over the client's own retries, so the builder
      // states `retry: false` itself rather than leaning on the hook that binds it.
      const fetch = vi.fn(
        async () => new Response(JSON.stringify({ errors: [] }), { status: 500 }),
      );
      const client = new Mountaya({
        credential: { publishableKey: "pk_test_0123456789abcdef" },
        fetch,
        retry: { maxRetries: 0 },
      });
      const queries = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });

      const view = renderHook(() => useQuery(build(client)), { wrapper: wrapper(client, queries) });

      await waitFor(() => expect(view.result.current.isError).toBe(true));
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it("answers the catalog through the builder's own select", async () => {
      const answer = record();
      const fetch = vi.fn(
        async () =>
          new Response(JSON.stringify({ data: answer }), {
            headers: { "Content-Type": "application/json" },
            status: 200,
          }),
      );
      const client = new Mountaya({
        credential: { publishableKey: "pk_test_0123456789abcdef" },
        fetch,
      });

      const view = renderHook(() => useQuery(build(client)), {
        wrapper: wrapper(client, queryClient()),
      });

      await waitFor(() => expect(view.result.current.isSuccess).toBe(true));
      expect(view.result.current.data).toEqual(answer);
    });
  });
};

describeBuilder("activitiesQueryOptions", activitiesQueryOptions, catalog);
describeBuilder("layersQueryOptions", layersQueryOptions, manifest);
