/**
 * What a consumer compiling with `exactOptionalPropertyTypes` writes against
 * `@mountaya/client-react`.
 *
 * Nothing here runs. `scripts/check/source/optional-members.test.mjs` compiles this module with the
 * flag on, against source, and it must report nothing. Each `undefined` below stands for a value a
 * caller forwards without knowing whether it holds one.
 *
 * `oxc.config.mjs` excuses it from the undeclared-dependency rule, as a consumer's module with no
 * manifest of its own. The workspace links every `@mountaya/*` package at the root, as it does
 * for the suites beside this directory, which the rule's override for tests covers by name.
 */

import type {
  ItineraryReadOptions,
  MountayaListingQueryOptions,
  OperationRequestOptions,
  UseSessionTokenOptions,
} from "@mountaya/client-react";

/** A listing hook's projection, forwarded from a caller that may state none. */
export const listingOptions = (
  select: ((rows: readonly string[]) => number) | undefined,
): MountayaListingQueryOptions<readonly string[], number> => ({ select });

/** The session hook's options, with the switch forwarded from a flag that may be unset. */
export const sessionOptions = (mint: UseSessionTokenOptions["mint"]): UseSessionTokenOptions => ({
  enabled: undefined,
  mint,
});

/** An itinerary read's surface, forwarded from a route parameter that may be absent. */
export const surfaceOf = (surface: ItineraryReadOptions["surface"]): ItineraryReadOptions => ({
  surface,
});

/** A Data API read's call options, with the timeout forwarded from a setting that may be unset. */
export const dataRequest = (
  timeoutMs: number | undefined,
): OperationRequestOptions<"data", undefined> => ({
  select: undefined,
  timeoutMs,
});
