// @vitest-environment happy-dom

import { QueryClient } from "@tanstack/react-query";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { studioResourceKey } from "@mountaya/client-react";
import type { StudioCacheRef } from "@mountaya/studio";

import { makeItineraryFixture } from "../../testing/itinerary.js";

/**
 * The two bindings of the studio's cache seam to the provider's credential.
 *
 * Both read the scope off the provider rather than taking it, so what is pinned here is the
 * scope they read and the identity they keep. A key or an entry written under one credential is
 * never served under another, and a host that threads the cache into a tool context once gets
 * the same object back on every render that changes neither the client nor the credential.
 */

const credential = vi.hoisted(() => ({ scope: "session:first" }));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useMountaya: () => ({ transport: { credentialScope: credential.scope } }),
}));

const { useStudioCache, useStudioResourceKey } = await import("./useStudioCache.js");

const itinerary: StudioCacheRef<"itinerary"> = { id: "it-1", kind: "itinerary" };

/** The record the cases seed under {@link itinerary}. */
const galibier = { ...makeItineraryFixture(), name: "Col du Galibier" };

afterEach(() => {
  cleanup();
  credential.scope = "session:first";
});

test("a resource key is the one the hooks read under the provider's credential", () => {
  const first = renderHook(() => useStudioResourceKey()).result.current;
  credential.scope = "session:second";
  const second = renderHook(() => useStudioResourceKey()).result.current;

  expect(first(itinerary)).toEqual(studioResourceKey("session:first", itinerary));
  expect(second(itinerary)).toEqual(studioResourceKey("session:second", itinerary));
  expect(first(itinerary)).not.toEqual(second(itinerary));
});

test("the cache reads and writes the entry the provider's credential keys", () => {
  const queryClient = new QueryClient();
  const { result } = renderHook(() => useStudioCache(queryClient));

  result.current.set(itinerary, galibier);

  expect(queryClient.getQueryData(studioResourceKey("session:first", itinerary))).toEqual({
    data: galibier,
  });
  expect(result.current.get(itinerary)).toBe(galibier);
  expect(queryClient.getQueryData(studioResourceKey("session:second", itinerary))).toBeUndefined();

  queryClient.clear();
});

test("the cache removes the entry of a deleted resource under every credential", () => {
  const queryClient = new QueryClient();
  const { result } = renderHook(() => useStudioCache(queryClient));

  result.current.set(itinerary, galibier);
  queryClient.setQueryData(studioResourceKey("session:second", itinerary), {
    data: { ...galibier, name: "A copy" },
  });

  result.current.evict?.(itinerary);

  expect(result.current.get(itinerary)).toBeUndefined();
  expect(queryClient.getQueryData(studioResourceKey("session:second", itinerary))).toBeUndefined();

  queryClient.clear();
});

test("the cache is one object per client and credential", () => {
  const queryClient = new QueryClient();
  const view = renderHook(({ client }: { client: QueryClient }) => useStudioCache(client), {
    initialProps: { client: queryClient },
  });
  const first = view.result.current;

  view.rerender({ client: queryClient });
  expect(view.result.current).toBe(first);

  credential.scope = "session:second";
  view.rerender({ client: queryClient });
  const rescoped = view.result.current;
  expect(rescoped).not.toBe(first);

  view.rerender({ client: new QueryClient() });
  expect(view.result.current).not.toBe(rescoped);

  queryClient.clear();
});
