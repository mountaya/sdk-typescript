import { describe, expect, it } from "vite-plus/test";

import {
  MAX_TIMER_MS,
  MIN_TIMER_MS,
  REFRESH_MARGIN_MS,
  refreshSchedule,
} from "./sessionSchedule.js";

/**
 * The schedule's own arithmetic, tested where it is rather than through a timer.
 *
 * `transport.session.refresh` runs the same function against the contract's golden file, so what
 * is here is the reasoning a fixture cannot carry: WHY a value is the value, and the boundary
 * cases either side of the floor. A case that also appears in the fixture is not duplicated for
 * the sake of it: it is here where the sentence beside it says something the fixture's `expect`
 * block cannot.
 */
describe("refreshSchedule", () => {
  it("takes the flat margin off a token with room to spare", () => {
    // An hour of life, so half of it is far more than the margin and the margin is what applies.
    expect(refreshSchedule({ lifetimeMs: 60 * 60_000 })).toEqual({
      armed: true,
      delayMs: 60 * 60_000 - REFRESH_MARGIN_MS,
    });
  });

  it("halves the margin once half a lifetime is the smaller of the two", () => {
    // Two minutes is the hinge: half of it IS the margin, so both readings agree here and
    // diverge either side. Below it the margin has to be proportional or it would schedule the
    // refresh before the mint that produced the token.
    expect(refreshSchedule({ lifetimeMs: 2 * REFRESH_MARGIN_MS })).toEqual({
      armed: true,
      delayMs: REFRESH_MARGIN_MS,
    });
    expect(refreshSchedule({ lifetimeMs: 30_000 })).toEqual({ armed: true, delayMs: 15_000 });
  });

  it("never schedules at or before zero, however short the token", () => {
    // The property the proportional margin exists for: a flat margin would put every one of
    // these at or below zero, which mints again immediately and then forever.
    for (const lifetimeMs of [1, 100, 1_000, 30_000, 59_999, REFRESH_MARGIN_MS]) {
      expect(refreshSchedule({ lifetimeMs }).delayMs, `lifetime ${lifetimeMs}`).toBeGreaterThan(0);
    }
  });

  it("arms exactly at the floor and not a millisecond under it", () => {
    // 10_000 halves to 5_000, which IS the floor; 9_999 halves to 4_999.5, which is not.
    expect(refreshSchedule({ lifetimeMs: 2 * MIN_TIMER_MS })).toEqual({
      armed: true,
      delayMs: MIN_TIMER_MS,
    });
    expect(refreshSchedule({ lifetimeMs: 2 * MIN_TIMER_MS - 1 })).toEqual({
      armed: false,
      delayMs: MIN_TIMER_MS - 0.5,
    });
  });

  it("reports a spent token as unarmed rather than as an unknown expiry", () => {
    // A distinction easy to get wrong, and the reason it is spelled out in two assertions: a
    // lifetime of zero is a token that really did arrive spent, so it falls to the backoff. An
    // ABSENT lifetime is a token whose `expires_at` did not parse (usable, with an unknown
    // deadline), so it takes the flat margin. Collapsing the two costs a caller a re-mint of a
    // perfectly good token on every page load.
    expect(refreshSchedule({ lifetimeMs: 0 })).toEqual({ armed: false, delayMs: 0 });
    expect(refreshSchedule({ lifetimeMs: -5_000 })).toEqual({ armed: false, delayMs: -2_500 });
    expect(refreshSchedule({})).toEqual({ armed: true, delayMs: REFRESH_MARGIN_MS });
  });

  it("doubles each consecutive spent token and stops at the margin", () => {
    const delays = [1, 2, 3, 4, 5, 6, 7].map(
      (consecutiveSpent) => refreshSchedule({ consecutiveSpent }).delayMs,
    );

    // Doubling from the floor, then flat: the ceiling is the margin rather than an unbounded
    // climb, so a skew that never clears costs one call a minute rather than one a day.
    expect(delays).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000]);
  });

  it("answers the spent count even when a lifetime is passed beside it", () => {
    // The caller that has counted a spent token has already established the lifetime told it
    // nothing, so the count wins. Stating the precedence here means a second language reading
    // this file cannot infer the opposite from the field order.
    expect(refreshSchedule({ consecutiveSpent: 2, lifetimeMs: 3_600_000 })).toEqual({
      armed: true,
      delayMs: 10_000,
    });
  });

  it("reports a whole wait, leaving the hops to the engine", () => {
    // MAX_TIMER_MS is a property of the driving, not of the decision. A day-long token reports a
    // day-long delay here; chopping it into hops that re-read the wall clock is what
    // SessionTokenEngine does with the number, and a rule that pre-chopped it would report a
    // schedule no caller could act on without knowing how many hops were left.
    const lifetimeMs = 24 * 60 * 60_000;

    expect(refreshSchedule({ lifetimeMs }).delayMs).toBe(lifetimeMs - REFRESH_MARGIN_MS);
    expect(refreshSchedule({ lifetimeMs }).delayMs).toBeGreaterThan(MAX_TIMER_MS);
  });
});
