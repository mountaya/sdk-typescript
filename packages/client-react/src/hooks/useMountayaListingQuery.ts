import {
  type InfiniteData,
  type QueryKey,
  type UseInfiniteQueryOptions,
  type UseInfiniteQueryResult,
  useInfiniteQuery,
} from "@tanstack/react-query";
import { useMemo } from "react";

import type { MountayaError, PagedResponse } from "@mountaya/client";

import { keepPreviousDataWithinScope } from "../rules/operationQueryOptions.js";
import type { StudioInfiniteQueryOptions } from "../rules/studioQueryOptions.js";
import type { MountayaListingQueryOptions } from "./mountayaQueries.js";

/**
 * useMountayaListingQuery runs one listing of `rules/`, built over the provider's client by the
 * hook that calls it, as TanStack's infinite query: a page is read on mount, and the next one
 * each time the caller asks for it with `fetchNextPage`.
 *
 * Each listing hook is one call of it, as each resource hook is one call of
 * `useMountayaResourceQuery`, so the key, the walk and the freshness are the builder's alone.
 *
 * The previous answer stays on screen while the next listing loads, and says so through
 * `isPlaceholderData`: a listing's key changes on a list the reader is looking at, as a filter is
 * typed, and without it the list unmounts to a spinner. It is kept only where it was read under
 * the same credential scope, so the rows one person read are never shown while the next
 * person's load, and a session's rows never stand in for the key alone's. It is kept only under
 * a gate known to be open at render, the boolean true; under an `enabled` passed as a function,
 * which the hook cannot ask at render, pass a `placeholderData` of your own to keep one.
 *
 * @param read The listing, built over the provider's client by the hook that calls this.
 * @param options The caller's options: `enabled` joins the builder's gate, `select` follows the
 *   builder's joining of the rows, and the rest are spread after the read's defaults.
 */
export const useMountayaListingQuery = <TPage extends PagedResponse<unknown>, TData>(
  read: StudioInfiniteQueryOptions<TPage>,
  options: MountayaListingQueryOptions<NoInfer<TPage>["data"], TData> | undefined,
): UseInfiniteQueryResult<TData, MountayaError> => {
  const {
    enabled: settled,
    getNextPageParam,
    initialPageParam,
    queryFn,
    queryKey,
    select: rows,
    staleTime,
  } = read;
  // A caller types the query its callbacks are handed by the rows a page carries in `data`, the
  // one member they read, and the entry holds the pages of bodies: read as options over a page,
  // the callbacks read what is there. An assertion at the seam between the hooks' published
  // options and TanStack's.
  const caller = (options ?? {}) as Omit<
    UseInfiniteQueryOptions<TPage, MountayaError, TData, QueryKey, string | null>,
    "getNextPageParam" | "initialPageParam" | "queryFn" | "queryKey" | "select"
  > & {
    readonly select?: ((rows: TPage["data"]) => TData) | undefined;
  };
  const { enabled: callerEnabled = true, select: callerSelect, ...overrides } = caller;
  // The caller's gate joins the builder's, which holds the walk while the credential scope is
  // pending, and never lifts it.
  const enabled = settled ? callerEnabled : false;
  // Composed once per caller function, so a `select` the caller holds stable is run once per
  // answer rather than on every render. With none, `TData` is the rows by the hooks' own
  // default, which is what the joining answers, as the assertion states.
  const select = useMemo(
    () =>
      callerSelect === undefined
        ? (rows as (pages: InfiniteData<TPage, string | null>) => TData)
        : (pages: InfiniteData<TPage, string | null>): TData => callerSelect(rows(pages)),
    [callerSelect, rows],
  );
  // One function per credential scope, the key's first two segments, so TanStack reuses the
  // placeholder it already holds rather than asking again on every render.
  const [root, scope] = queryKey;
  const placeholderData = useMemo(() => keepPreviousDataWithinScope([root, scope]), [root, scope]);

  return useInfiniteQuery<TPage, MountayaError, TData, QueryKey, string | null>({
    retry: false,
    staleTime,
    ...(enabled === true ? { placeholderData } : {}),
    // Spread after the read's defaults, so a caller overrides the freshness and the placeholder.
    ...overrides,
    enabled,
    getNextPageParam,
    initialPageParam,
    queryFn,
    queryKey,
    select,
  });
};
