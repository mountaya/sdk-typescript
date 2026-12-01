import { describe, expect, test } from "vite-plus/test";

import { MAX_TIMER_MS } from "../../rules/timers.js";
import { reconnectDelayMs, retryAfterDelayMs } from "./reconnectSchedule.js";

/** The run engine's numbers: half a second, doubling to at most 8 seconds. */
const run = { baseMs: 500, maxMs: 8_000 };

/** The collaboration session's numbers: half a second, doubling to at most 15 seconds. */
const feed = { baseMs: 500, maxMs: 15_000 };

describe("the wait before a stream reopens", () => {
  test("the ceiling starts at the base and doubles per consecutive failure", () => {
    // The draw at the top of its range is the ceiling itself, so the sequence reads the ceilings.
    const ceilings = [1, 2, 3, 4, 5].map((failures) => reconnectDelayMs(failures, run, () => 1));

    expect(ceilings).toEqual([500, 1_000, 2_000, 4_000, 8_000]);
  });

  test("the ceiling stops growing at the schedule's cap", () => {
    expect(reconnectDelayMs(6, run, () => 1)).toBe(8_000);
    expect(reconnectDelayMs(40, run, () => 1)).toBe(8_000);
    expect(reconnectDelayMs(6, feed, () => 1)).toBe(15_000);
    expect(reconnectDelayMs(40, feed, () => 1)).toBe(15_000);
  });

  test("the wait is drawn from zero to the ceiling, never the ceiling for everyone", () => {
    // Full jitter: readers a restarted endpoint dropped together reopen spread across the whole
    // range rather than in step, so the second try does not meet the first one's crowd.
    expect(reconnectDelayMs(3, run, () => 0)).toBe(0);
    expect(reconnectDelayMs(3, run, () => 0.25)).toBe(500);
    expect(reconnectDelayMs(3, run, () => 0.5)).toBe(1_000);
  });

  test("the wait is a whole number of milliseconds", () => {
    expect(reconnectDelayMs(1, run, () => 0.3333)).toBe(167);
  });

  test("without a random source of its own, every draw stays inside the ceiling", () => {
    for (let draw = 0; draw < 200; draw += 1) {
      const wait = reconnectDelayMs(4, run);

      expect(Number.isInteger(wait)).toBe(true);
      expect(wait).toBeGreaterThanOrEqual(0);
      expect(wait).toBeLessThanOrEqual(4_000);
    }
  });
});

describe("the wait before a try a refusal named a wait for", () => {
  test("is the named wait plus a draw below one second", () => {
    // SPEC §2: the readers one window refused are each answered the seconds left in it, so the
    // draw is what keeps them from all coming back in the same millisecond.
    expect(retryAfterDelayMs(30_000, () => 0)).toBe(30_000);
    expect(retryAfterDelayMs(30_000, () => 0.5)).toBe(30_500);
    expect(retryAfterDelayMs(30_000, () => 0.9999)).toBe(31_000);
  });

  test("is a whole number of milliseconds", () => {
    expect(retryAfterDelayMs(10_000, () => 0.3333)).toBe(10_333);
  });

  test("never passes the longest delay a timer honours", () => {
    // A runtime fires a longer timer at once, so an absurd Retry-After would be no wait at all.
    expect(retryAfterDelayMs(MAX_TIMER_MS, () => 0.5)).toBe(MAX_TIMER_MS);
    expect(retryAfterDelayMs(Number.MAX_SAFE_INTEGER * 1_000, () => 0)).toBe(MAX_TIMER_MS);
    expect(retryAfterDelayMs(MAX_TIMER_MS - 200, () => 0.5)).toBe(MAX_TIMER_MS);
  });

  test("without a random source of its own, every draw stays inside the second above the wait", () => {
    for (let draw = 0; draw < 200; draw += 1) {
      const wait = retryAfterDelayMs(2_000);

      expect(Number.isInteger(wait)).toBe(true);
      expect(wait).toBeGreaterThanOrEqual(2_000);
      expect(wait).toBeLessThanOrEqual(3_000);
    }
  });
});
