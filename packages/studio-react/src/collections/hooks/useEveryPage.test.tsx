// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { type PagedListing, useEveryPage } from "./useEveryPage.js";

/**
 * The walk a picker reads a listing with: the next page once the last has landed, to the page
 * that names no next one, and no further after a failure.
 */

afterEach(cleanup);

/** A listing's read in the state a case names, with its next-page request recorded. */
const listing = (state: Partial<Omit<PagedListing, "fetchNextPage">> = {}): PagedListing => ({
  fetchNextPage: vi.fn(async () => undefined),
  hasNextPage: false,
  isError: false,
  isFetchingNextPage: false,
  ...state,
});

test("asks for the next page while the listing names one", () => {
  const read = listing({ hasNextPage: true });

  renderHook(() => useEveryPage(read));

  expect(read.fetchNextPage).toHaveBeenCalledTimes(1);
});

test("asks for nothing once the last page has landed", () => {
  const read = listing();

  renderHook(() => useEveryPage(read));

  expect(read.fetchNextPage).not.toHaveBeenCalled();
});

test("waits for the page on its way rather than asking for it twice", () => {
  const read = listing({ hasNextPage: true, isFetchingNextPage: true });

  renderHook(() => useEveryPage(read));

  expect(read.fetchNextPage).not.toHaveBeenCalled();
});

test("stops at a failed read, which the listing reports itself", () => {
  const read = listing({ hasNextPage: true, isError: true });

  renderHook(() => useEveryPage(read));

  expect(read.fetchNextPage).not.toHaveBeenCalled();
});

test("asks for the page after each one that lands, to the end", () => {
  const fetchNextPage = vi.fn(async () => undefined);
  const { rerender } = renderHook((state: PagedListing) => useEveryPage(state), {
    initialProps: { fetchNextPage, hasNextPage: true, isError: false, isFetchingNextPage: false },
  });

  rerender({ fetchNextPage, hasNextPage: true, isError: false, isFetchingNextPage: true });
  rerender({ fetchNextPage, hasNextPage: true, isError: false, isFetchingNextPage: false });
  rerender({ fetchNextPage, hasNextPage: false, isError: false, isFetchingNextPage: false });

  expect(fetchNextPage).toHaveBeenCalledTimes(2);
});
