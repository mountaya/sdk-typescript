import {
  type QueryKey,
  type UseInfiniteQueryOptions,
  type UseMutationOptions,
  type UseMutationResult,
  type UseQueryOptions,
  type UseQueryResult,
  useMutation,
  useQuery,
} from "@tanstack/react-query";
import { useMemo } from "react";

import type { MountayaError, RequestOptions, Surface } from "@mountaya/client";

import { useMountaya, useMountayaOrNull } from "../providers/MountayaProvider.js";
import {
  mountayaKeys,
  type OperationAnswerOf,
  type OperationArgsOf,
  type OperationIdOf,
  type OperationSelectionOf,
} from "../rules/mountayaKeys.js";
import {
  mountayaQueryOptions,
  type OperationRequestOptions,
} from "../rules/operationQueryOptions.js";

/**
 * Query and mutation hooks over `@mountaya/client`.
 *
 * The one thing this module exists to get right is that **the client already retries**.
 * TanStack Query retries three times by default and `@mountaya/client` retries twice, so
 * composing them naively turns one failed call into twelve requests: against the Data
 * API's 60-per-minute quota, that converts a slow minute into a rate-limited one and then
 * retries into the rate limit as well.
 *
 * Retrying also belongs in the client rather than here, because only the client can see
 * `Retry-After` and knows which statuses are worth repeating. So these hooks default
 * `retry` to `false` and leave the policy where the information is.
 *
 * Every read here also holds while the provider's credential scope is still to be told who the
 * session acts as (`transport.credentialScopePending`). The first token of a session token
 * source names that person and refines the scope every key is built under, so a read held until
 * it lands is keyed and fetched once, and holding it costs no time: a request made before waits
 * for the same token. The caller's `enabled` joins that hold and never lifts it.
 */

/**
 * MountayaQueryOptions is UseQueryOptions with the error type pinned to the family a call
 * rejects with, {@link MountayaError}.
 *
 * The family rather than the API error, because a query fails in ways the API never
 * answered: a timeout and a dropped connection arrive as `MountayaConnectionError`, and a read
 * whose id is missing as `MountayaConfigurationError`, and neither carries `status` or `errors`.
 * Narrow with `isMountayaApiError` from `@mountaya/client` before reading those, and with a class
 * (`instanceof MountayaBillingError`) for a 402's screen.
 */
export type MountayaQueryOptions<TQueryFnData, TData = TQueryFnData> = Omit<
  UseQueryOptions<TQueryFnData, MountayaError, TData, QueryKey>,
  "queryKey" | "queryFn"
>;

/**
 * MountayaResourceQueryOptions is what a resource hook takes: {@link MountayaQueryOptions} for
 * its read, with `select` over the record the hook answers.
 *
 * The entry a resource hook reads holds the operation's body, whose `data` is the record, and
 * the hook projects the record before the caller's `select` sees it. `initialData` is left out,
 * because a record handed in would be cached where a body belongs: seed an entry with
 * `queryClient.setQueryData` under the builder's `queryKey`, which is typed by the body.
 */
export type MountayaResourceQueryOptions<TRecord, TData = TRecord> = Omit<
  MountayaQueryOptions<{ readonly data: TRecord }, TData>,
  "initialData" | "select"
> & {
  /** Projects the record into the value the hook answers. */
  readonly select?: ((record: TRecord) => TData) | undefined;
};

/**
 * MountayaListingQueryOptions is what a listing hook takes: TanStack's infinite-query options for
 * the walk, with the error typed as {@link MountayaError} and `select` over the rows of every
 * page read so far.
 *
 * The walk's own members (`queryKey`, `queryFn`, `initialPageParam`, `getNextPageParam`) are the
 * listing's and are left out, as is `initialData`: the entry holds TanStack's pages of bodies,
 * so seed one with `queryClient.setQueryData` under the builder's `queryKey`, which is typed by
 * them.
 */
export type MountayaListingQueryOptions<TRows, TData = TRows> = Omit<
  UseInfiniteQueryOptions<{ readonly data: TRows }, MountayaError, TData, QueryKey, string | null>,
  "getNextPageParam" | "initialData" | "initialPageParam" | "queryFn" | "queryKey" | "select"
> & {
  /** Projects the rows of every page read so far into the value the hook answers. */
  readonly select?: ((rows: TRows) => TData) | undefined;
};

/**
 * MountayaKeys is {@link mountayaKeys} with the credential scope already applied.
 *
 * Written out as an interface rather than inferred from the object {@link useMountayaKeys}
 * builds, because it is the hook's published return type: inferred, every reader's editor
 * shows them a `useMemo` result and a consumer holding one in a field has nothing to name it
 * with. `scope` loses its parameter here rather than gaining a default: the whole point of
 * the bound form is that the scope is not a decision left at the call site.
 */
export interface MountayaKeys {
  /** Every Mountaya query, under any credential. */
  readonly all: () => QueryKey;
  /**
   * One operation under this credential, optionally narrowed by its arguments and, on the Data
   * API, by its field selection.
   */
  readonly operation: <S extends Surface, Op extends OperationIdOf<S>>(
    surface: S,
    operationId: Op,
    args?: OperationArgsOf<S, Op>,
    select?: OperationSelectionOf<S, Op>,
  ) => QueryKey;
  /** This credential's reads, for a sign-out or a rotated share token. */
  readonly scope: () => QueryKey;
  /** One transport surface under this credential. */
  readonly surface: (surface: Surface) => QueryKey;
}

/**
 * useMountayaKeys returns {@link mountayaKeys} with the provider's credential already bound.
 *
 * The reason to prefer it over `mountayaKeys` is that the scope is the segment nobody
 * remembers to pass, and forgetting it is invisible: the application renders correctly under
 * one credential and silently serves another credential's cached answer under a second.
 * Bound here, the argument cannot be omitted or filled in wrong.
 *
 * @example
 * ```ts
 * import { useQueryClient } from "@tanstack/react-query";
 * import { useMountayaKeys } from "@mountaya/client-react";
 *
 * declare const itineraryId: string;
 *
 * const keys = useMountayaKeys();
 * const queryClient = useQueryClient();
 * void queryClient.invalidateQueries({
 *   queryKey: keys.operation("rest", "getItinerary", { itinerary_id: itineraryId }),
 * });
 * ```
 */
export const useMountayaKeys = (): MountayaKeys => {
  const scope = useMountaya().transport.credentialScope;

  return useMemo(
    () => ({
      all: mountayaKeys.all,
      operation: <S extends Surface, Op extends OperationIdOf<S>>(
        surface: S,
        operationId: Op,
        args?: OperationArgsOf<S, Op>,
        select?: OperationSelectionOf<S, Op>,
      ): QueryKey => mountayaKeys.operation(scope, surface, operationId, args, select),
      scope: (): QueryKey => mountayaKeys.scope(scope),
      surface: (surface: Surface): QueryKey => mountayaKeys.surface(scope, surface),
    }),
    [scope],
  );
};

/**
 * useMountayaQuery reads one operation of a surface, keyed by the operation and its arguments
 * under the provider's credential, and reports its failure as a {@link MountayaError} (see
 * {@link MountayaQueryOptions} for why the family rather than the API error).
 *
 * It is {@link mountayaQueryOptions} bound to the provider's client: the key is the one
 * `useMountayaKeys().operation` builds for the same arguments, and the entry holds the
 * operation's answer as the client returns it, the body of a REST or Tile operation. A resource
 * hook of the same operation (`useItinerary` for `getItinerary`) reads the same entry and
 * answers the record. On the Data API, `request` takes the call's field selection, which is
 * part of the key, and its timeout.
 *
 * @param surface The transport surface: `"rest"`, `"tiles"` or `"data"`.
 * @param operationId The operation, as the surface's generated module names it.
 * @param args The operation's arguments, or its input on the Data API. Omitted for an operation
 *   that takes none.
 * @param options TanStack's options for the read, and the Data API call's `request`. `retry`
 *   defaults to `false`, because the client already retries. `enabled` joins the hold the read
 *   keeps while the credential scope is pending.
 * @returns TanStack's result, with `error` typed as a `MountayaError`. An operation the surface
 *   does not name, or one that takes arguments and was handed none, fails the read with a
 *   `MountayaConfigurationError`.
 *
 * @example
 * ```tsx
 * import { useMountayaQuery } from "@mountaya/client-react";
 *
 * declare const itineraryId: string;
 *
 * const ItineraryTitle = () => {
 *   const { data } = useMountayaQuery("rest", "getItinerary", { itinerary_id: itineraryId });
 *
 *   return <h1>{data?.data.name}</h1>;
 * };
 * ```
 */
export const useMountayaQuery = <
  S extends Surface,
  Op extends OperationIdOf<S>,
  const Sel extends OperationSelectionOf<S, Op> | undefined = undefined,
  TData = OperationAnswerOf<S, Op, Sel>,
>(
  surface: S,
  operationId: Op,
  args?: OperationArgsOf<S, Op>,
  options?: MountayaQueryOptions<OperationAnswerOf<S, Op, Sel>, TData> & {
    /** A Data API call's field selection and timeout. */
    readonly request?: OperationRequestOptions<S, Sel> | undefined;
  },
): UseQueryResult<TData, MountayaError> => {
  const { enabled: callerEnabled = true, request, ...overrides } = options ?? {};
  const {
    enabled: settled,
    queryFn,
    queryKey,
  } = mountayaQueryOptions(useMountaya(), surface, operationId, args, request);

  return useQuery<OperationAnswerOf<S, Op, Sel>, MountayaError, TData, QueryKey>({
    // Overridable, but the default is off: see the module note.
    retry: false,
    ...overrides,
    // The caller's gate joins the scope's and never lifts it: see the module note.
    enabled: settled ? callerEnabled : false,
    queryFn,
    queryKey,
  });
};

/**
 * useMountayaCustomQuery runs a read of your own as a query under a key you build, reporting its
 * failure as a {@link MountayaError}, as {@link useMountayaQuery} does.
 *
 * For a read no single operation answers: several calls combined, or a page walk. A read of one
 * operation is {@link useMountayaQuery}, which builds the key from the call and cannot name one
 * operation in the key and call another. Build the key with {@link useMountayaKeys}, and keep it
 * apart from an operation's own key: an operation's entry holds that operation's answer.
 *
 * Beneath a `MountayaProvider`, the read holds while the provider's credential scope is
 * pending, as every read here does, since a key built with {@link useMountayaKeys} names that
 * scope. With no provider above it, nothing holds it but the caller's `enabled`.
 *
 * @param queryKey The entry the read caches under.
 * @param queryFn The read, handed TanStack's `AbortSignal` to pass on to each call.
 * @param options TanStack's options for the read. `retry` defaults to `false`, because the
 *   client already retries. `enabled` joins the hold on a pending scope.
 * @returns TanStack's result, with `error` typed as a `MountayaError`.
 *
 * @example
 * ```ts
 * import { useMountaya, useMountayaCustomQuery, useMountayaKeys } from "@mountaya/client-react";
 *
 * declare const itineraryId: string;
 *
 * const mountaya = useMountaya();
 * const keys = useMountayaKeys();
 * const filed = useMountayaCustomQuery(
 *   [...keys.scope(), "itinerary with its collections", itineraryId],
 *   async ({ signal }) => {
 *     const args = { itinerary_id: itineraryId };
 *     const [itinerary, collections] = await Promise.all([
 *       mountaya.studio.itineraries.getItinerary(args, { signal }),
 *       mountaya.studio.collections.getCollections(
 *         { query: { itinerary_id: itineraryId } },
 *         { signal },
 *       ),
 *     ]);
 *
 *     return { collections: collections.data, itinerary: itinerary.data };
 *   },
 * );
 * ```
 */
export const useMountayaCustomQuery = <TQueryFnData, TData = TQueryFnData>(
  queryKey: QueryKey,
  queryFn: (options: RequestOptions) => Promise<TQueryFnData>,
  options?: MountayaQueryOptions<TQueryFnData, TData>,
): UseQueryResult<TData, MountayaError> => {
  const { enabled: callerEnabled = true, ...overrides } = options ?? {};
  const pending = useMountayaOrNull()?.transport.credentialScopePending === true;

  return useQuery<TQueryFnData, MountayaError, TData, QueryKey>({
    // Overridable, but the default is off: see the module note. A caller who genuinely
    // wants another layer of retries can pass one, having read this.
    retry: false,
    ...overrides,
    enabled: pending ? false : callerEnabled,
    // TanStack's own AbortSignal, handed to the operation. It aborts when the query is
    // cancelled (a component unmounted, a key changed, a refetch superseded), and every
    // generated operation takes a `RequestOptions` as its last parameter for exactly this.
    // Without it a superseded request runs to completion, holding a connection and a retry
    // budget for an answer nothing will read.
    //
    // A fetcher that ignores the parameter still type-checks: `() =>
    // client.studio.itineraries.getItinerary({ itinerary_id })` is assignable as it is.
    queryFn: ({ signal }) => queryFn({ signal }),
    queryKey,
  });
};

/**
 * useMountayaMutation runs a client call as a mutation, reporting its failure as a
 * {@link MountayaError}, as {@link useMountayaQuery} does.
 *
 * Retries default to off here for a second reason on top of the shared one: a mutation
 * that failed may still have landed, and the client only repeats a write when the
 * API has explicitly said it did nothing.
 *
 * @param mutationFn The write, called with the variables `mutate` is handed.
 * @param options TanStack's options for the mutation. `retry` defaults to `false`.
 * @returns TanStack's mutation result, with `error` typed as a `MountayaError`.
 *
 * @example
 * ```ts
 * import { useMountaya, useMountayaMutation } from "@mountaya/client-react";
 *
 * const mountaya = useMountaya();
 * const remove = useMountayaMutation((itineraryId: string) =>
 *   mountaya.studio.itineraries.deleteItinerary({ itinerary_id: itineraryId }),
 * );
 * ```
 */
export const useMountayaMutation = <TData, TVariables>(
  mutationFn: (variables: TVariables) => Promise<TData>,
  options?: Omit<UseMutationOptions<TData, MountayaError, TVariables>, "mutationFn">,
): UseMutationResult<TData, MountayaError, TVariables> =>
  useMutation<TData, MountayaError, TVariables>({
    retry: false,
    ...options,
    mutationFn,
  });
