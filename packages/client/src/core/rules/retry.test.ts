import { getEventListeners } from "node:events";

import { fc, test } from "@fast-check/vitest";
import { describe, expect, it, vi } from "vite-plus/test";

import { CEILING_CODE, KEY_IN_USE_CODE, MountayaConfigurationError } from "./errors.js";
import {
  backoffDelay,
  defaultRetry,
  isKeyInUse,
  MAX_TIMER_DELAY_MS,
  type RetryOptions,
  resolveRetry,
  shouldRetry,
  sleep,
} from "./retry.js";

describe("shouldRetry", () => {
  const base = { maxRetries: 2, retries: 0 };

  it("retries a 429 even when the request is not idempotent", () => {
    // A 429 is the API stating it did nothing, so repeating a write is safe. This
    // is the one case where a non-idempotent request may be sent again.
    expect(shouldRetry({ ...base, idempotent: false, status: 429 })).toBe(true);
  });

  it("never retries a 429 coded LIMIT_REACHED, a ceiling, whatever the operation declares", () => {
    // A ceiling lifts when something is freed or the agreement changes, never by waiting, so a
    // repeat is refused the same way. Idempotent, keyed or neither, the answer settles at once.
    for (const [idempotent, keyed] of [
      [true, false],
      [false, true],
      [false, false],
      [true, true],
    ] as const) {
      expect(
        shouldRetry({ ...base, code: CEILING_CODE, idempotent, keyed, status: 429 }),
        `idempotent: ${idempotent}, keyed: ${keyed}`,
      ).toBe(false);
    }
  });

  it("reads LIMIT_REACHED on a 429 alone: any other 429 is a limit, and the code elsewhere decides nothing", () => {
    // A rate limit's 429 carries another code, or none, and is repeated as every 429 is.
    expect(
      shouldRetry({ ...base, code: "TOO_MANY_REQUESTS", idempotent: false, status: 429 }),
    ).toBe(true);
    expect(shouldRetry({ ...base, code: undefined, idempotent: false, status: 429 })).toBe(true);
    // A 503 is repeated by its own rule, whatever code it carries.
    expect(shouldRetry({ ...base, code: CEILING_CODE, idempotent: true, status: 503 })).toBe(true);
  });

  it("retries transient 5xx only when idempotent or keyed", () => {
    for (const status of [502, 503, 504]) {
      expect(shouldRetry({ ...base, idempotent: true, status })).toBe(true);
      expect(shouldRetry({ ...base, idempotent: false, status })).toBe(false);
      // A key is what makes the repeat safe: the API replays the answer it stored.
      expect(shouldRetry({ ...base, idempotent: false, keyed: true, status })).toBe(true);
    }
  });

  it("never retries a 4xx that is a statement about the request", () => {
    // Repeating these produces the identical answer while spending a limit to do so. A 412 least
    // of all: the tag the write named is stale, which only its caller can settle.
    for (const status of [400, 401, 402, 403, 404, 409, 412, 413]) {
      expect(shouldRetry({ ...base, idempotent: true, status }), `status ${status}`).toBe(false);
      expect(
        shouldRetry({ ...base, idempotent: false, keyed: true, status }),
        `keyed status ${status}`,
      ).toBe(false);
    }
  });

  it("retries a 409 whose key is still in use, and only with the key sent", () => {
    expect(
      shouldRetry({ ...base, code: KEY_IN_USE_CODE, idempotent: false, keyed: true, status: 409 }),
    ).toBe(true);
    expect(
      shouldRetry({ ...base, code: KEY_IN_USE_CODE, idempotent: true, keyed: false, status: 409 }),
    ).toBe(false);
    expect(
      shouldRetry({ ...base, code: "CONFLICT", idempotent: false, keyed: true, status: 409 }),
    ).toBe(false);
  });

  it("never retries a 409 whose key's answer cannot be given again", () => {
    // The write was made, and every repeat of the key is refused the same way, so a repeat
    // spends an attempt and a limit to learn nothing. Keyed or not, idempotent or not.
    for (const idempotent of [false, true]) {
      expect(
        shouldRetry({
          ...base,
          code: "IDEMPOTENCY_ANSWER_UNAVAILABLE",
          idempotent,
          keyed: true,
          status: 409,
        }),
        `idempotent: ${idempotent}`,
      ).toBe(false);
    }
  });

  it("does not retry a 500", () => {
    // 500 is a bug, not a blip. 502/503/504 are the transient trio.
    expect(shouldRetry({ ...base, idempotent: true, status: 500 })).toBe(false);
  });

  it("retries a network failure only when idempotent or keyed", () => {
    // A dropped socket does not say whether the write landed; a key makes asking again safe.
    expect(shouldRetry({ ...base, idempotent: true })).toBe(true);
    expect(shouldRetry({ ...base, idempotent: false })).toBe(false);
    expect(shouldRetry({ ...base, idempotent: false, keyed: true })).toBe(true);
  });

  it("stops at the attempt ceiling", () => {
    expect(shouldRetry({ idempotent: true, maxRetries: 2, retries: 2, status: 429 })).toBe(false);
    expect(shouldRetry({ idempotent: true, maxRetries: 0, retries: 0, status: 429 })).toBe(false);
    expect(shouldRetry({ idempotent: false, keyed: true, maxRetries: 2, retries: 2 })).toBe(false);
  });

  it("repeats a key in use past the attempt ceiling, which counts none of those repeats", () => {
    // The repeat asks whether the first request with the key has finished: the wait budget alone
    // bounds it, so a caller is never left to send the write again under a new key.
    for (const [retries, maxRetries] of [
      [2, 2],
      [0, 0],
      [40, 2],
    ] as const) {
      expect(
        shouldRetry({
          code: KEY_IN_USE_CODE,
          idempotent: false,
          keyed: true,
          maxRetries,
          retries,
          status: 409,
        }),
        `${retries} of ${maxRetries}`,
      ).toBe(true);
    }
  });
});

describe("isKeyInUse", () => {
  it("reads a 409 coded IDEMPOTENCY_KEY_IN_USE on a keyed request, and nothing else", () => {
    expect(isKeyInUse({ code: KEY_IN_USE_CODE, keyed: true, status: 409 })).toBe(true);
    expect(isKeyInUse({ code: KEY_IN_USE_CODE, keyed: false, status: 409 })).toBe(false);
    expect(isKeyInUse({ code: KEY_IN_USE_CODE, keyed: true, status: 429 })).toBe(false);
    expect(isKeyInUse({ code: "CONFLICT", keyed: true, status: 409 })).toBe(false);
    expect(isKeyInUse({ keyed: true, status: 409 })).toBe(false);
  });
});

describe("backoffDelay", () => {
  it("honours Retry-After outright, plus up to a second of jitter", () => {
    // The API is the only party that knows when the window resets. Backing off for
    // less than it says just generates another 429, and the jitter keeps the clients one second
    // refused from all coming back in the same millisecond.
    const args = { attempt: 0, baseDelayMs: 500, maxDelayMs: 30_000, retryAfterSeconds: 42 };

    expect(backoffDelay({ ...args, random: () => 0 })).toBe(42_000);
    expect(backoffDelay({ ...args, random: () => 0.5 })).toBe(42_500);
    expect(backoffDelay({ ...args, random: () => 1 })).toBe(43_000);
  });

  it("grows exponentially with the attempt", () => {
    const at = (attempt: number) =>
      backoffDelay({ attempt, baseDelayMs: 500, maxDelayMs: 30_000, random: () => 1 });

    expect(at(0)).toBe(500);
    expect(at(1)).toBe(1000);
    expect(at(2)).toBe(2000);
  });

  it("applies FULL jitter, so the delay spans [0, exponential]", () => {
    // Full jitter rather than the bare exponential: fixed backoff synchronises every
    // client that failed at the same moment into retrying at the same moment.
    const args = { attempt: 3, baseDelayMs: 500, maxDelayMs: 30_000 };

    expect(backoffDelay({ ...args, random: () => 0 })).toBe(0);
    expect(backoffDelay({ ...args, random: () => 1 })).toBe(4000);
    expect(backoffDelay({ ...args, random: () => 0.5 })).toBe(2000);
  });

  it("caps the exponential before jitter", () => {
    expect(
      backoffDelay({ attempt: 20, baseDelayMs: 500, maxDelayMs: 30_000, random: () => 1 }),
    ).toBe(30_000);
  });

  it("answers a Retry-After of any length, which the loop holds to its budget", () => {
    // Whether a wait is taken is the loop's question: an hour is a wait the default budget
    // never fits, and the caller reads it off the error.
    const args = { attempt: 0, baseDelayMs: 500, maxDelayMs: 30_000, random: () => 0 };

    expect(backoffDelay({ ...args, retryAfterSeconds: 0 })).toBe(0);
    expect(backoffDelay({ ...args, retryAfterSeconds: 60 })).toBe(60_000);
    expect(backoffDelay({ ...args, retryAfterSeconds: 3_600 })).toBe(3_600_000);
  });

  it("keeps a zero base at zero however many attempts came before", () => {
    // Zero times an exponential that has overflowed to Infinity is NaN, which a timer reads as
    // "at once" and a caller reads as a broken schedule.
    expect(backoffDelay({ attempt: 2_000, baseDelayMs: 0, maxDelayMs: 30_000 })).toBe(0);
  });

  it("keeps a draw's fraction of a millisecond, with a Retry-After and without one", () => {
    // A wait is the draw as computed: rounded, two clients drawing apart within a millisecond
    // would come back together, and every SDK would wait a different time for one draw.
    expect(
      backoffDelay({ attempt: 0, baseDelayMs: 500, maxDelayMs: 30_000, random: () => 0.3125 }),
    ).toBe(156.25);
    expect(
      backoffDelay({
        attempt: 0,
        baseDelayMs: 500,
        maxDelayMs: 30_000,
        random: () => 0.0625,
        retryAfterSeconds: 1,
      }),
    ).toBe(1_062.5);
  });

  test.prop([
    fc.nat({ max: 2_000 }),
    fc.double({ max: MAX_TIMER_DELAY_MS, min: 0, noNaN: true }),
    fc.double({ max: MAX_TIMER_DELAY_MS, min: 0, noNaN: true }),
    fc.double({ max: 1, min: 0, noNaN: true }),
  ])(
    "draws the delay from zero to the capped exponential, as the draw computes it",
    (attempt, baseDelayMs, maxDelayMs, draw) => {
      const delay = backoffDelay({ attempt, baseDelayMs, maxDelayMs, random: () => draw });
      const ceiling = baseDelayMs === 0 ? 0 : Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);

      expect(delay).toBe(draw * ceiling);
      expect(delay).toBeGreaterThanOrEqual(0);
      expect(delay).toBeLessThanOrEqual(ceiling);
    },
  );

  test.prop([fc.nat({ max: 10_000 }), fc.double({ max: 1, min: 0, noNaN: true })])(
    "waits a Retry-After plus the draw's share of a second, as the draw computes it",
    (retryAfterSeconds, draw) => {
      const delay = backoffDelay({
        attempt: 0,
        baseDelayMs: 500,
        maxDelayMs: 30_000,
        random: () => draw,
        retryAfterSeconds,
      });

      expect(delay).toBe(retryAfterSeconds * 1_000 + draw * 1_000);
      expect(delay - retryAfterSeconds * 1_000).toBeGreaterThanOrEqual(0);
      expect(delay - retryAfterSeconds * 1_000).toBeLessThanOrEqual(1_000);
    },
  );
});

describe("sleep", () => {
  it("hands the timer no more than the longest delay it honours", () => {
    // Past 2^31 - 1 milliseconds a timer fires at once, so an unclamped long wait is no wait.
    const timer = vi.spyOn(globalThis, "setTimeout");
    const controller = new AbortController();

    const settled = sleep(2 ** 31 + 5_000, controller.signal).catch(() => undefined);
    controller.abort();

    expect(timer).toHaveBeenCalledWith(expect.any(Function), MAX_TIMER_DELAY_MS);

    return settled;
  });

  it("rejects with an AbortError where the signal carries no reason, aborted before or during", async () => {
    // Some runtimes' signals abort with no reason (the polyfill React Native shipped before 0.87
    // among them), and a wait that rejected with `signal.reason` there would settle an aborted
    // call with `undefined`.
    const reasonless = (): AbortController => {
      const controller = new AbortController();
      Object.defineProperty(controller.signal, "reason", { value: undefined });

      return controller;
    };

    const before = reasonless();
    before.abort();
    await expect(sleep(10_000, before.signal)).rejects.toMatchObject({ name: "AbortError" });

    const during = reasonless();
    const waiting = sleep(10_000, during.signal);
    during.abort();
    await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
  });

  it("rejects with the signal's own reason where it carries one", async () => {
    const controller = new AbortController();
    const reason = new Error("the caller cancelled");
    const waiting = sleep(10_000, controller.signal);
    controller.abort(reason);

    await expect(waiting).rejects.toBe(reason);
  });

  it("lets go of its abort listener once its timer fires, so a long-lived signal holds none per wait", async () => {
    // One signal can outlive many backoffs (a page's, a session's), and a listener left behind
    // by each wait would grow with every retry the page ever made.
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      for (let wait = 0; wait < 3; wait += 1) {
        const waiting = sleep(100, controller.signal);
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(100);
        await waiting;
      }

      expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("defaultRetry", () => {
  it("waits at most a minute between the attempts of one call", () => {
    // A per-minute window names at most 60 seconds, which the default waits out once.
    expect(defaultRetry.maxWaitMs).toBe(60_000);
  });
});

describe("resolveRetry", () => {
  const policy = { baseDelayMs: 500, maxDelayMs: 30_000, maxRetries: 2, maxWaitMs: 60_000 };

  it("lays an override over a policy member by member", () => {
    // A call naming only `maxRetries` keeps its client's delays.
    expect(resolveRetry(policy, { maxRetries: 0 })).toEqual({ ...policy, maxRetries: 0 });
    expect(resolveRetry(policy, undefined)).toEqual(policy);
  });

  it("reads a member written as undefined as the policy's own", () => {
    // A spread would copy the undefined over the policy, and a `maxRetries` of undefined
    // compares false against every attempt number: a 429 repeated without end.
    expect(resolveRetry(policy, { baseDelayMs: undefined, maxRetries: undefined })).toEqual(policy);
  });

  it("refuses a member that cannot work, naming it and its value", () => {
    // NaN and Infinity never reach the attempt ceiling, so a 429 is repeated without end; a
    // fractional ceiling is a count nobody meant; a bad delay reaches the timer, and the backoff
    // disappears.
    const refusals: ReadonlyArray<readonly [RetryOptions, string]> = [
      [{ maxRetries: Number.NaN }, "retry.maxRetries is NaN"],
      [{ maxRetries: -1 }, "retry.maxRetries is -1"],
      [{ maxRetries: Number.POSITIVE_INFINITY }, "retry.maxRetries is Infinity"],
      [{ maxRetries: 1.5 }, "retry.maxRetries is 1.5"],
      [{ baseDelayMs: Number.NaN }, "retry.baseDelayMs is NaN"],
      [{ baseDelayMs: -1 }, "retry.baseDelayMs is -1"],
      [{ maxDelayMs: Number.POSITIVE_INFINITY }, "retry.maxDelayMs is Infinity"],
      [{ maxDelayMs: 2 ** 31 }, "retry.maxDelayMs is 2147483648"],
      [{ maxWaitMs: -1 }, "retry.maxWaitMs is -1"],
      [{ maxWaitMs: Number.NaN }, "retry.maxWaitMs is NaN"],
    ];

    for (const [override, message] of refusals) {
      expect(() => resolveRetry(policy, override), message).toThrow(MountayaConfigurationError);
      expect(() => resolveRetry(policy, override)).toThrow(message);
    }
  });

  it("keeps every value inside the range, fractions of a millisecond included", () => {
    expect(
      resolveRetry(policy, {
        baseDelayMs: 0.5,
        maxDelayMs: 2 ** 31 - 1,
        maxRetries: 2 ** 31,
        maxWaitMs: 0,
      }),
    ).toEqual({ baseDelayMs: 0.5, maxDelayMs: 2 ** 31 - 1, maxRetries: 2 ** 31, maxWaitMs: 0 });
  });

  it("names the call a per-call policy was passed to", () => {
    expect(() => resolveRetry(policy, { baseDelayMs: -1 }, "getActivities")).toThrow(
      "getActivities: retry.baseDelayMs is -1",
    );
  });
});
