/**
 * SEARCH_LIMIT_MAX is the most results one branch answers with: the ceiling the Data API sets on
 * a search's `limit`.
 *
 * A whole number of results. `SearchEngine` of `@mountaya/elements/search` refuses a `limit`
 * past it at construction, and a contract that states a search's `limit` reads this constant,
 * so the two refuse the same values.
 *
 * It is declared here, beside the box a search is asked over, and published by this entry and
 * by `@mountaya/elements/search`. A module that needs the bound and no search reads it from
 * `@mountaya/elements/geo`, which holds no engine: the search entry brings the engine, its rows
 * and its focus with it.
 *
 * @example
 * ```ts
 * import { SEARCH_LIMIT_MAX } from "@mountaya/elements/geo";
 *
 * const withinTheCeiling = (limit: number): boolean =>
 *   Number.isInteger(limit) && limit >= 1 && limit <= SEARCH_LIMIT_MAX;
 * ```
 */
export const SEARCH_LIMIT_MAX = 50;
