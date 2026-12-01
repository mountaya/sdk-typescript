// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { Itinerary } from "@mountaya/studio";

/**
 * What the hook reads, stood in so a case states it: the listing's answer and whether it is
 * still out. The read records what it was asked, so a case proves a wizard opened on an
 * itinerary asks nothing.
 */
const reads = vi.hoisted(() => ({
  asked: [] as {
    readonly args: unknown;
    readonly enabled: boolean;
    readonly operation: string;
    readonly surface: string;
  }[],
  body: undefined as { readonly data: readonly unknown[] } | undefined,
  isLoading: false,
}));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useMountayaQuery: (
    surface: string,
    operation: string,
    args: unknown,
    options: {
      readonly enabled: boolean;
      readonly select: (body: { readonly data: readonly unknown[] }) => unknown;
    },
  ) => {
    reads.asked.push({ args, enabled: options.enabled, operation, surface });

    return {
      // The hook narrows the answer through its own `select`, as the query does.
      data: options.enabled && reads.body !== undefined ? options.select(reads.body) : undefined,
      isLoading: options.enabled && reads.isLoading,
    };
  },
}));

const { useEmbedCollectionItineraries } = await import("./useEmbedCollectionItineraries.js");

afterEach(cleanup);

beforeEach(() => {
  reads.asked = [];
  reads.body = undefined;
  reads.isLoading = false;
});

/** An itinerary of the listing, as far as the wizard reads one: its id and its name. */
const itinerary = (id: string, name: string): Itinerary => ({ id, name }) as Itinerary;

test("it lists the collection's itineraries, in the collection's own order", () => {
  const listed = [itinerary("itin-2", "Day two"), itinerary("itin-1", "Day one")];
  reads.body = { data: listed };

  const { result } = renderHook(() => useEmbedCollectionItineraries("col-1"));

  // The order the collection files them in, which is the order its menu shows: the hook
  // sorts nothing.
  expect(result.current.itineraries).toEqual(listed);
  expect(result.current.pending).toBe(false);
});

test("it asks the collection's own listing, for as many as one page holds", () => {
  renderHook(() => useEmbedCollectionItineraries("col-1"));

  expect(reads.asked.at(-1)).toEqual({
    args: { collection_id: "col-1", query: { limit: 100 } },
    enabled: true,
    operation: "getCollectionItineraries",
    surface: "rest",
  });
});

test("a wizard opened on an itinerary asks nothing", () => {
  reads.body = { data: [itinerary("itin-1", "Day one")] };

  const { result } = renderHook(() => useEmbedCollectionItineraries(undefined));

  expect(reads.asked.every(({ enabled }) => !enabled)).toBe(true);
  expect(result.current).toEqual({ itineraries: [], pending: false });
});

test("the listing reads as empty and pending while it is on its way", () => {
  reads.isLoading = true;

  const { result } = renderHook(() => useEmbedCollectionItineraries("col-1"));

  expect(result.current).toEqual({ itineraries: [], pending: true });
});

test("a collection that holds no itinerary is an empty listing, and is not pending", () => {
  reads.body = { data: [] };

  const { result } = renderHook(() => useEmbedCollectionItineraries("col-1"));

  expect(result.current).toEqual({ itineraries: [], pending: false });
});

test("the empty listing keeps one identity, so nothing that reads it is drawn again for it", () => {
  const { rerender, result } = renderHook(() => useEmbedCollectionItineraries("col-1"));
  const first = result.current.itineraries;

  rerender();

  expect(result.current.itineraries).toBe(first);
});

test("another collection is another listing", () => {
  const { rerender } = renderHook(
    ({ id }: { id: string | undefined }) => useEmbedCollectionItineraries(id),
    { initialProps: { id: "col-1" as string | undefined } },
  );

  rerender({ id: "col-2" });

  expect(reads.asked.at(-1)?.args).toEqual({ collection_id: "col-2", query: { limit: 100 } });
});
