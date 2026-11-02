import { type QueryKey, type UseQueryResult, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import type { MountayaError } from "@mountaya/client";

import { keepPreviousDataWithinScope } from "../rules/operationQueryOptions.js";
import type { StudioQueryOptions } from "../rules/studioQueryOptions.js";
import type { MountayaQueryOptions, MountayaResourceQueryOptions } from "./mountayaQueries.js";

/**
 * useMountayaResourceQuery runs one read of `rules/`, built over the provider's client by the
 * hook that calls it: a studio resource, or a catalog.
 *
 * Each resource hook is one call of it, and that is the point: a hook that spelled its own key
 * or its own gate would be a second definition of a read that already has one, and the two would
 * diverge on the day only one of them was updated.
 *
 * @param read The read, built over the provider's client by the hook that calls this.
 * @param options The caller's options: `enabled` joins the builder's gate, `select` follows
 *   the builder's projection, and the rest are spread after the read's defaults.
 * @param keepPrevious Whether the previous answer stays on screen while the next one loads,
 *   which it does only where it was read under the same credential scope.
 */
export const useMountayaResourceQuery = <TBody extends { readonly data: unknown }, TData>(
  read: StudioQueryOptions<TBody>,
  options: MountayaResourceQueryOptions<NoInfer<TBody>["data"], TData> | undefined,
  keepPrevious = false,
): UseQueryResult<TData, MountayaError> => {
  const { enabled: addressed, queryFn, queryKey, select: project, staleTime } = read;
  // A caller types the query its callbacks (`enabled`, `staleTime`, `refetchInterval`) are handed
  // by the record its body carries in `data`, the one member they read, and the entry holds that
  // body: read as options over the body, the callbacks read what is there. An assertion at the
  // seam between the hooks' published options and TanStack's.
  const caller = (options ?? {}) as Omit<MountayaQueryOptions<TBody, TData>, "select"> & {
    readonly select?: ((record: TBody["data"]) => TData) | undefined;
  };
  const { enabled: callerEnabled = true, select: callerSelect, ...overrides } = caller;
  // The caller's gate JOINS the read's own and never replaces it: with nothing to address the
  // read stays shut whatever the caller says, and with an id the caller decides.
  const enabled = addressed ? callerEnabled : false;
  // Composed once per caller function, so a `select` the caller holds stable is run once per
  // answer rather than on every render. With none, `TData` is the record by the hooks' own
  // default, which is what the projection answers, as the assertion states.
  const select = useMemo(
    () =>
      callerSelect === undefined
        ? (project as (body: TBody) => TData)
        : (body: TBody): TData => callerSelect(project(body)),
    [callerSelect, project],
  );
  // One function per credential scope, the key's first two segments, so TanStack reuses the
  // placeholder it already holds rather than asking again on every render.
  const [root, scope] = queryKey;
  const placeholderData = useMemo(() => keepPreviousDataWithinScope([root, scope]), [root, scope]);

  return useQuery<TBody, MountayaError, TData, QueryKey>({
    retry: false,
    staleTime,
    // TanStack hands a placeholder to any pending query, enabled or not, so a read that is
    // shut would answer the previous key's rows as settled for as long as it stays mounted.
    // The previous answer is therefore held only under a gate known to be open at render, the
    // boolean true. A caller's function is asked by TanStack with the query, which this hook
    // does not hold, so under one the read keeps nothing rather than risk the shut case.
    ...(keepPrevious && enabled === true ? { placeholderData } : {}),
    // Spread after the read's defaults, so a caller overrides the freshness and the placeholder.
    // They are defaults the reads carry with them, not a decision taken away from whoever mounts
    // them.
    ...overrides,
    enabled,
    queryFn,
    queryKey,
    select,
  });
};
