/**
 * What a consumer compiling with `exactOptionalPropertyTypes` writes against `@mountaya/client`.
 *
 * Nothing here runs. `scripts/check/source/optional-members.test.mjs` compiles this module with the
 * flag on, against source, and it must report nothing. Each `undefined` below stands for a value a
 * caller forwards without knowing whether it holds one, which the flag refuses for a member typed
 * without `| undefined`.
 *
 * `oxc.config.mjs` excuses it from the undeclared-dependency rule, as a consumer's module with no
 * manifest of its own. The workspace links every `@mountaya/*` package at the root, as it does
 * for the suites beside this directory, which the rule's override for tests covers by name.
 */

import {
  type BaseUrlOverrides,
  type ClientOptions,
  Mountaya,
  type RequestOptions,
  type RetryOptions,
} from "@mountaya/client";

/** A retry policy read from settings that state none of it. */
export const retry: RetryOptions = {
  baseDelayMs: undefined,
  maxDelayMs: undefined,
  maxRetries: undefined,
  maxWaitMs: undefined,
};

/** The client's options, forwarded member by member from a host's configuration. */
export const options: ClientOptions = {
  baseUrls: undefined,
  credential: { publishableKey: "pk_probe", sessionToken: undefined },
  fetch: undefined,
  language: undefined,
  onResponse: undefined,
  retry,
  timeoutMs: undefined,
};

/**
 * The same options at the call a consumer makes, with the member one credential excludes
 * stated as absent: a credential assembled from a settings object carries every key.
 */
export const buildClient = (): Mountaya =>
  new Mountaya({
    credential: { cookie: undefined, secretKey: "sk_probe" },
    retry: undefined,
    timeoutMs: undefined,
  });

/** Base URLs read from an environment that sets none of them, each forwarded as it was read. */
export const baseUrls: BaseUrlOverrides = { data: undefined, rest: undefined, tiles: undefined };

/** A client over those entries: each one written as `undefined` keeps its default. */
export const buildClientOverBaseUrls = (): Mountaya =>
  new Mountaya({
    baseUrls: { data: undefined, rest: undefined, tiles: undefined },
    credential: { publishableKey: "pk_probe" },
  });

/** The options a caller passes last, per call. */
export const perCall: RequestOptions = { retry: undefined, signal: undefined };
