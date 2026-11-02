/**
 * The wait an event-stream engine takes before it reopens a stream that made no progress.
 *
 * The co-pilot's run engine and the collaboration session each reopen their stream after a drop,
 * and each keeps its own numbers, because one has a person waiting on it and the other does not
 * (`agent/engines/session.ts` states both sides). The draw between those numbers is one rule, and
 * it lives here so the two engines draw it the same way: a uniform draw from zero to a ceiling that
 * doubles per consecutive failure, the full jitter the contract's retry schedule takes. So does the
 * wait a refusal names in `Retry-After`, which replaces that draw ({@link retryAfterDelayMs}).
 */

import { MAX_TIMER_MS } from "../../rules/timers.js";

/**
 * RETRY_AFTER_DRAW_MS is the most a stream engine draws the wait a `Retry-After` names longer by,
 * in milliseconds: the one second SPEC §2 adds, so the readers one window refused do not all come
 * back in the same millisecond and spend the next window at once. The client's transport draws the
 * same second above the wait of a call it repeats, in its own module: this package takes nothing
 * from `@mountaya/client` at run time, so the number is stated here for the engines that reopen.
 */
const RETRY_AFTER_DRAW_MS = 1_000;

/**
 * ReconnectSchedule is one engine's numbers for {@link reconnectDelayMs}, in milliseconds: the
 * ceiling of the first wait, and the most any ceiling grows to.
 */
export interface ReconnectSchedule {
  /** The ceiling of the wait after the first consecutive open that made no progress. */
  readonly baseMs: number;
  /** The most the doubling ceiling grows to, so an unreachable endpoint is tried at a cadence. */
  readonly maxMs: number;
}

/**
 * reconnectDelayMs draws the wait before the next open, in milliseconds, after `failures`
 * consecutive opens that made no progress (at least one): a uniform draw from zero to a ceiling
 * that starts at `schedule.baseMs` and doubles per failure up to `schedule.maxMs`, rounded to a
 * whole millisecond.
 *
 * The draw is the full jitter rather than the ceiling itself. A restarted endpoint drops every
 * stream it holds in the same moment, and readers waiting out one fixed schedule reopen in the same
 * moments too, so they arrive together on every try and keep it down.
 *
 * `random` answers a number from 0 up to 1, as `Math.random` does, which is the default. A caller
 * that passes its own pins the draw, so a test or a port's fixture can state the wait exactly.
 *
 * @example
 * ```ts
 * // The third failure in a row, under a half-second base and an 8-second cap, with the draw at
 * // the top of its range: the ceiling itself, 2,000 ms.
 * reconnectDelayMs(3, { baseMs: 500, maxMs: 8_000 }, () => 1); // 2000
 * ```
 */
export const reconnectDelayMs = (
  failures: number,
  schedule: ReconnectSchedule,
  random: () => number = Math.random,
): number => Math.round(random() * Math.min(schedule.baseMs * 2 ** (failures - 1), schedule.maxMs));

/**
 * retryAfterDelayMs answers the wait before the next try once a refusal named one, in
 * milliseconds: the `namedMs` it named plus a uniform draw from zero to one second, rounded to a
 * whole millisecond, and never more than {@link MAX_TIMER_MS}.
 *
 * It replaces the schedule's draw rather than flooring it, as SPEC §2 has `Retry-After` replace
 * the schedule wherever it comes from: the server is the one party that knows when its window
 * resets, so a schedule that happens to draw longer waits for nothing, and one that draws shorter
 * is refused again. The draw above the named wait is what keeps every reader one window refused
 * from coming back in the same millisecond, since the bound answers each of them the seconds left
 * in that window. The ceiling is the timer's: a runtime handed a longer delay fires it at once, so
 * an absurd `Retry-After` from a proxy would otherwise be no wait at all, and the next try would
 * follow the refusal in a loop.
 *
 * `random` is as {@link reconnectDelayMs} takes it.
 *
 * @example
 * ```ts
 * // A 429 naming thirty seconds, with the draw at the middle of its range.
 * retryAfterDelayMs(30_000, () => 0.5); // 30500
 * ```
 */
export const retryAfterDelayMs = (namedMs: number, random: () => number = Math.random): number =>
  Math.min(namedMs + Math.round(random() * RETRY_AFTER_DRAW_MS), MAX_TIMER_MS);
