import { inspect } from "node:util";

import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { Session } from "../../rest/schema.gen.js";
import { MountayaConfigurationError, MountayaConnectionError } from "../rules/errors.js";
import { waitForSessionToken } from "../rules/sessionWait.js";
import { SessionTokenEngine, type SessionTokenSnapshot } from "./sessionToken.js";

/**
 * The session-token lifecycle under a fake clock.
 *
 * Everything here is asserted in elapsed milliseconds on that clock, because the whole point of
 * the engine is *when* it mints. A test that only counted calls would pass for one that
 * refreshed on a 401.
 *
 * None of these cases is about React: every assertion is a call count, a wall-clock instant or
 * a field on the snapshot. Running them against the engine directly is what makes the machine
 * readable to a port, with no `act` wrapper around every clock move and no rendering library
 * installed to find out what the backoff does.
 */

/** Mirrors REFRESH_MARGIN_MS, which the module keeps private. */
const MARGIN_MS = 60_000;

/** Mirrors MAX_TIMER_MS, which the module keeps private. */
const CAP_MS = 10 * 60_000;

/** Mirrors MIN_TIMER_MS, which the module keeps private. */
const FLOOR_MS = 5_000;

const start = new Date("2026-01-01T00:00:00.000Z");

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly reject: (reason: unknown) => void;
  readonly resolve: (value: T) => void;
}

const deferred = <T>(): Deferred<T> => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, reject, resolve };
};

const sessionExpiringIn = (ms: number, token = "sess_1"): Session => ({
  expires_at: new Date(Date.now() + ms),
  token,
  user_id: "user-1",
});

/**
 * The `expires_at` an application's own endpoint actually returns.
 *
 * `Session` types it as a Date because that is what the REST surface produces, but a token
 * relayed through the application's server has been through JSON and arrives as a string, or as
 * the number an endpoint writes its instants as. The cast is the fixture: it reproduces the shape
 * the engine is documented to accept, which the declared type cannot express.
 */
const wireExpiry = (value: string | number): Date => value as unknown as Date;

/**
 * The answer of an endpoint that forwards `{ token, expires_at }` and drops `user_id`, which the
 * engine is documented to read as a user it was not told. The cast is the fixture, as above.
 */
const withoutUser = (session: Omit<Session, "user_id">): Session => session as Session;

/**
 * watch starts an engine the way a binding does, by subscribing, and hands back the pieces a
 * test drives it with.
 *
 * Subscribing is deliberately the only way these tests start one, because it is the only way a
 * consumer does: the listeners ARE the lifecycle, so an engine nobody is watching mints
 * nothing, and a test that reached past that would be exercising a state the product never
 * enters.
 */
const watch = (
  controller: SessionTokenEngine,
): { readonly snapshot: () => SessionTokenSnapshot; readonly stop: () => void } => {
  const stop = controller.subscribe(() => {});

  return { snapshot: () => controller.getSnapshot(), stop };
};

/** Lets a settled mint's continuation run. */
const settle = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
};

/** Moves the fake clock, running every refresh the move falls due. */
const advance = async (ms: number): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(start);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("SessionTokenEngine", () => {
  it("mints nothing until somebody subscribes", async () => {
    // The lifecycle, stated as a test. An engine constructed and left alone is a credential
    // nobody asked for, and minting one would cost the application's own endpoint a call on
    // every construction, including the one a binding throws away under StrictMode.
    const mint = vi.fn(async () => sessionExpiringIn(300_000));
    const controller = new SessionTokenEngine({ mint });

    await advance(3_600_000);
    expect(mint).not.toHaveBeenCalled();

    watch(controller);
    await settle();

    expect(mint).toHaveBeenCalledTimes(1);
  });

  it("exposes the token and expiry from the first mint", async () => {
    const expiresAt = new Date(start.getTime() + 3_600_000);
    const mint = vi.fn(async () => ({ expires_at: expiresAt, token: "sess_1", user_id: "user-1" }));

    const { snapshot } = watch(new SessionTokenEngine({ mint }));

    expect(snapshot().isLoading).toBe(true);
    expect(snapshot().token).toBeUndefined();
    expect(snapshot().userId).toBeUndefined();

    await settle();

    expect(snapshot().token).toBe("sess_1");
    expect(snapshot().expiresAt).toEqual(expiresAt);
    expect(snapshot().userId).toBe("user-1");
    expect(snapshot().error).toBeUndefined();
    expect(snapshot().isLoading).toBe(false);
  });

  it("reports the user each token names, none where the mint names none, and drops it on disable", async () => {
    // The user is what a client's refusal of a call acting as a member reads: null is a token
    // minted without `user_id`, and an answer that does not say leaves it unknown, so such a call
    // goes out for the API.
    const expires_at = new Date(start.getTime() + 3_600_000);
    const answers: Session[] = [
      { expires_at, token: "sess_1", user_id: null },
      { expires_at, token: "sess_2", user_id: "user-2" },
      withoutUser({ expires_at, token: "sess_3" }),
    ];
    const mint = vi.fn(async () => answers.shift() ?? withoutUser({ expires_at, token: "sess_4" }));
    const engine = new SessionTokenEngine({ mint });
    const { snapshot } = watch(engine);

    await settle();
    expect(snapshot().userId).toBeNull();

    engine.refresh();
    await settle();
    expect(snapshot().userId).toBe("user-2");

    engine.refresh();
    await settle();
    expect(snapshot().token).toBe("sess_3");
    expect(snapshot().userId).toBeUndefined();

    engine.setEnabled(false);
    expect(snapshot().userId).toBeUndefined();
  });

  it("replaces the snapshot rather than mutating it", async () => {
    // What `useSyncExternalStore` and every other by-reference subscriber depend on. A mutated
    // snapshot compares equal to itself, so a binding holding the previous one would render the
    // first mint and nothing after it.
    const mint = vi.fn(async () => sessionExpiringIn(300_000));
    const controller = new SessionTokenEngine({ mint });
    const seen: SessionTokenSnapshot[] = [];
    controller.subscribe(() => seen.push(controller.getSnapshot()));

    const before = controller.getSnapshot();
    await settle();

    expect(controller.getSnapshot()).not.toBe(before);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("mints again a minute before expiry and not a millisecond sooner", async () => {
    // The margin is the reason this engine exists. Refreshing when a call comes back 401
    // fails on the request that was already in flight when the token lapsed, so one call out of
    // a page-load burst fails while its neighbours succeed. Minting a minute early means no
    // request ever carries a token that expires mid-flight.
    const mintedAt: number[] = [];
    const mint = vi.fn(async () => {
      mintedAt.push(Date.now());

      return sessionExpiringIn(300_000);
    });

    watch(new SessionTokenEngine({ mint }));
    await settle();

    await advance(300_000 - MARGIN_MS - 1);
    expect(mint).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(mint).toHaveBeenCalledTimes(2);
    expect(mintedAt[1]).toBe(start.getTime() + 300_000 - MARGIN_MS);
  });

  it("re-arms every ten minutes for a token that outlives the timer cap, without minting", async () => {
    // A day-long token would otherwise schedule a day-long timer, which a backgrounded tab
    // throttles or drops entirely: the tab wakes holding a token that lapsed hours ago. So the
    // wait is chained through ten-minute hops.
    //
    // A hop is not a mint, and that is the whole point of the distinction: minting at each cap
    // would cost an open tab 144 calls a day to the application's own endpoint for a token that
    // is good the entire time.
    const mint = vi.fn(async () => sessionExpiringIn(86_400_000));

    watch(new SessionTokenEngine({ mint }));
    await settle();

    await advance(CAP_MS * 6);
    expect(mint).toHaveBeenCalledTimes(1);

    await advance(86_400_000 - MARGIN_MS - CAP_MS * 6 - 1);
    expect(mint).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(mint).toHaveBeenCalledTimes(2);
  });

  it("mints at the first hop after a suspended tab sleeps through the deadline", async () => {
    // A suspended laptop does not run timers, so the process wakes with the wall clock far ahead
    // of the schedule. What has to survive that is the DEADLINE, not the timer: each hop re-reads
    // the clock, and one that finds the deadline already passed mints there rather than waiting
    // out the remainder of a schedule that means nothing any more.
    const mint = vi.fn(async () => sessionExpiringIn(86_400_000));

    watch(new SessionTokenEngine({ mint }));
    await settle();

    vi.setSystemTime(new Date(start.getTime() + 86_400_000));
    await advance(CAP_MS);

    expect(mint).toHaveBeenCalledTimes(2);
  });

  it("refreshes at half the lifetime of a token shorter than the margin", async () => {
    // A flat minute of headroom does not fit inside a thirty-second token: it puts the refresh
    // before the mint that produced it, which fires at zero and mints again on the same tick,
    // forever. Half a lifetime is headroom the token can afford, so a server issuing short
    // tokens costs four mints a minute rather than a hot loop.
    const mint = vi
      .fn(async () => sessionExpiringIn(3_600_000, "sess_2"))
      .mockImplementationOnce(async () => sessionExpiringIn(30_000, "sess_1"));

    const { snapshot } = watch(new SessionTokenEngine({ mint }));
    await settle();

    await advance(15_000 - 1);
    expect(mint).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(mint).toHaveBeenCalledTimes(2);

    await settle();
    expect(snapshot().token).toBe("sess_2");
  });

  it("backs off from the floor while tokens arrive already expired, and caps at the margin", async () => {
    // There is no lifetime left to take a proportional margin out of, so nothing about the token
    // can pace the next mint. Holding the floor every time paces it at twelve calls a minute to
    // the application's own endpoint for as long as the skew lasts, which is a slower loop rather
    // than an end to one. So each token in the run waits twice as long as the one before it.
    const mint = vi.fn(async () => sessionExpiringIn(-5_000));

    watch(new SessionTokenEngine({ mint }));
    await settle();

    await advance(FLOOR_MS - 1);
    expect(mint).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(mint).toHaveBeenCalledTimes(2);

    // Two floors, not the floor again.
    await advance(2 * FLOOR_MS - 1);
    expect(mint).toHaveBeenCalledTimes(2);

    await advance(1);
    expect(mint).toHaveBeenCalledTimes(3);

    await advance(4 * FLOOR_MS);
    expect(mint).toHaveBeenCalledTimes(4);

    await advance(8 * FLOOR_MS);
    expect(mint).toHaveBeenCalledTimes(5);

    // Sixteen floors is past the margin, so the doubling stops there. Unbounded, a process left
    // running through a long skew would climb to waits of hours and stop refreshing at all: the
    // opposite failure, and the harder one to notice.
    await advance(MARGIN_MS);
    expect(mint).toHaveBeenCalledTimes(6);

    await advance(MARGIN_MS);
    expect(mint).toHaveBeenCalledTimes(7);
  });

  it("returns to the proportional schedule once a healthy token lands, and a later expired stretch starts back at the floor", async () => {
    // The backoff describes the CURRENT run of unusable tokens, not the process's history. A
    // clock that resyncs, or an endpoint that stops handing out spent tokens, has to cost one
    // short wait rather than a schedule the session stays stretched on afterwards.
    const mint = vi
      .fn(async () => sessionExpiringIn(-5_000, "sess_expired"))
      .mockImplementationOnce(async () => sessionExpiringIn(-5_000, "sess_expired"))
      .mockImplementationOnce(async () => sessionExpiringIn(-5_000, "sess_expired"))
      .mockImplementationOnce(async () => sessionExpiringIn(300_000, "sess_healthy"));

    const { snapshot } = watch(new SessionTokenEngine({ mint }));
    await settle();

    await advance(FLOOR_MS - 1);
    expect(mint).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(mint).toHaveBeenCalledTimes(2);

    await advance(2 * FLOOR_MS);
    expect(mint).toHaveBeenCalledTimes(3);
    expect(snapshot().token).toBe("sess_healthy");

    // The healthy token's own schedule, a margin before its expiry, rather than four floors.
    await advance(300_000 - MARGIN_MS - 1);
    expect(mint).toHaveBeenCalledTimes(3);

    await advance(1);
    expect(mint).toHaveBeenCalledTimes(4);
    expect(snapshot().token).toBe("sess_expired");

    // And the run that starts there starts at the floor, not where the earlier one left off.
    await advance(FLOOR_MS - 1);
    expect(mint).toHaveBeenCalledTimes(4);

    await advance(1);
    expect(mint).toHaveBeenCalledTimes(5);
  });

  it("mints at once on a refresh called mid-backoff, without resetting the doubling", async () => {
    // A retry button is exactly what a user presses while the endpoint is handing out spent
    // tokens. Minting on the press is the point of the button, but resetting the count would hand
    // the user a way to hold the interval at five seconds by pressing it: the backoff protects the
    // application's own endpoint, so a caller cannot be the one to lift it.
    const mint = vi.fn(async () => sessionExpiringIn(-5_000));
    const controller = new SessionTokenEngine({ mint });
    watch(controller);
    await settle();

    await advance(FLOOR_MS);
    expect(mint).toHaveBeenCalledTimes(2);

    await advance(2 * FLOOR_MS);
    expect(mint).toHaveBeenCalledTimes(3);

    // Called a quarter of the way into the four-floor wait that followed.
    await advance(FLOOR_MS);
    controller.refresh();
    await settle();
    expect(mint).toHaveBeenCalledTimes(4);

    // The wait that mint armed is eight floors, i.e. the next step of the run, and the one the
    // call replaced does not fire on top of it.
    await advance(8 * FLOOR_MS - 1);
    expect(mint).toHaveBeenCalledTimes(4);

    await advance(1);
    expect(mint).toHaveBeenCalledTimes(5);
  });

  it("starts the backoff over when a consumer signs out and back in", async () => {
    // Disabling clears the token, the expiry and the error, and the count belongs with them: it
    // describes a run of unusable tokens, and the session that begins on the next sign-in is not
    // a continuation of that one. Otherwise the new session inherits a wait it did nothing to
    // earn, which grows with every sign-out of a process that keeps running.
    const mint = vi.fn(async () => sessionExpiringIn(-5_000));
    const controller = new SessionTokenEngine({ mint });
    watch(controller);
    await settle();

    await advance(FLOOR_MS);
    expect(mint).toHaveBeenCalledTimes(2);

    controller.setEnabled(false);
    controller.setEnabled(true);
    await settle();
    expect(mint).toHaveBeenCalledTimes(3);

    // The floor, not the four the run had reached before the sign-out.
    await advance(FLOOR_MS - 1);
    expect(mint).toHaveBeenCalledTimes(3);

    await advance(1);
    expect(mint).toHaveBeenCalledTimes(4);
  });

  it("keeps the current token when a refresh fails and retries a floor later", async () => {
    // A mint failing means the application's endpoint blinked, not that the token in hand went
    // bad. Dropping it would sign the user out of a working session; retrying with no delay would
    // hammer an endpoint that is already struggling.
    const failure = new Error("mint endpoint 503");
    const mint = vi
      .fn(async () => sessionExpiringIn(300_000, "sess_1"))
      .mockImplementationOnce(async () => sessionExpiringIn(300_000, "sess_1"))
      .mockImplementationOnce(async () => {
        throw failure;
      });

    const { snapshot } = watch(new SessionTokenEngine({ mint }));
    await settle();

    await advance(300_000 - MARGIN_MS);
    expect(mint).toHaveBeenCalledTimes(2);
    expect(snapshot().token).toBe("sess_1");
    expect(snapshot().error).toBe(failure);
    expect(snapshot().isLoading).toBe(false);

    await advance(FLOOR_MS - 1);
    expect(mint).toHaveBeenCalledTimes(2);

    await advance(1);
    expect(mint).toHaveBeenCalledTimes(3);
    expect(snapshot().error).toBeUndefined();
  });

  it("retries a floor later when the very first mint fails", async () => {
    const failure = new Error("mint endpoint 503");
    const mint = vi
      .fn(async () => sessionExpiringIn(300_000))
      .mockImplementationOnce(async () => {
        throw failure;
      });

    const { snapshot } = watch(new SessionTokenEngine({ mint }));
    await settle();

    expect(snapshot().token).toBeUndefined();
    expect(snapshot().error).toBe(failure);
    expect(snapshot().isLoading).toBe(false);

    await advance(FLOOR_MS - 1);
    expect(mint).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(mint).toHaveBeenCalledTimes(2);
    expect(snapshot().token).toBe("sess_1");
  });

  it("parses an expires_at that came back through JSON as a string", async () => {
    // An application relaying `{ token, expires_at }` from its own endpoint hands over a string.
    // Reading `.getTime()` off that would throw; not re-parsing it would schedule the refresh off
    // NaN.
    const expiresAt = new Date(start.getTime() + 300_000);
    const mint = vi.fn(async () => ({
      expires_at: wireExpiry(expiresAt.toISOString()),
      token: "sess_1",
      user_id: null,
    }));

    const { snapshot } = watch(new SessionTokenEngine({ mint }));
    await settle();

    expect(snapshot().expiresAt).toEqual(expiresAt);

    await advance(300_000 - MARGIN_MS - 1);
    expect(mint).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(mint).toHaveBeenCalledTimes(2);
  });

  it("schedules from an expires_at written as milliseconds since the epoch", async () => {
    // What an endpoint answers that writes `Date.now()` plus a lifetime. It names an instant as
    // surely as its text does, so the token is kept and re-minted a margin before it.
    const expiresAt = new Date(start.getTime() + 300_000);
    const mint = vi.fn(async () => ({
      expires_at: wireExpiry(expiresAt.getTime()),
      token: "sess_1",
      user_id: null,
    }));

    const { snapshot } = watch(new SessionTokenEngine({ mint }));
    await settle();

    expect(snapshot().token).toBe("sess_1");
    expect(snapshot().error).toBeUndefined();
    expect(snapshot().expiresAt).toEqual(expiresAt);

    await advance(300_000 - MARGIN_MS - 1);
    expect(mint).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(mint).toHaveBeenCalledTimes(2);
  });

  it("does not schedule a zero-delay refresh when expires_at does not parse", async () => {
    // `getTime()` on an Invalid Date is NaN, NaN survives both Math.max and Math.min unchanged,
    // and setTimeout reads a NaN delay as zero, so an unparseable expiry would turn one page
    // load into an unbounded loop against the application's OWN mint endpoint. Re-parsing
    // `expires_at` only avoids that when the string PARSES.
    const mint = vi.fn(async () => ({
      expires_at: wireExpiry("soon"),
      token: "sess_1",
      user_id: null,
    }));

    watch(new SessionTokenEngine({ mint }));
    await settle();

    await vi.advanceTimersToNextTimerAsync();

    // Running the next scheduled refresh moves the clock, because the refresh was scheduled a
    // real interval out rather than at the instant it was created.
    expect(Date.now()).toBeGreaterThan(start.getTime());
    expect(mint).toHaveBeenCalledTimes(2);
  });

  it("keeps a token whose expiry does not parse, rather than discarding it", async () => {
    // The token is usable; only its lifetime is unknown. Dropping it would sign the user out over
    // a date-formatting mistake on their own server.
    const mint = vi.fn(async () => ({
      expires_at: wireExpiry("soon"),
      token: "sess_1",
      user_id: null,
    }));

    const { snapshot } = watch(new SessionTokenEngine({ mint }));
    await settle();

    expect(snapshot().token).toBe("sess_1");
    expect(snapshot().expiresAt).toBeUndefined();
  });

  it.each<[string, unknown]>([
    ["an empty object", {}],
    ["the error body of a failed endpoint", { error: "internal" }],
    ["null", null],
    ["a string", "sess_1"],
    ["a token that is no string", { expires_at: "2026-01-01T00:05:00.000Z", token: 42 }],
    ["an empty token", { expires_at: "2026-01-01T00:05:00.000Z", token: "" }],
    ["a token with no expiry beside it", { token: "sess_1" }],
    ["an expiry that is neither a string nor a date", { expires_at: {}, token: "sess_1" }],
  ])(
    "takes a mint that answers %s for a failed mint, and tries again a floor later",
    async (_shape, answer) => {
      // The READMEs' one-line mint reads a 500's JSON body as a session. Committed as a success it
      // leaves `token` and `error` both undefined, and a host waiting for either waits for ever.
      const mint = vi
        .fn(async () => sessionExpiringIn(300_000, "sess_1"))
        .mockImplementationOnce(async () => answer as Session);

      const { snapshot } = watch(new SessionTokenEngine({ mint }));
      await settle();

      expect(snapshot().token).toBeUndefined();
      expect(snapshot().expiresAt).toBeUndefined();
      expect(snapshot().isLoading).toBe(false);
      expect(snapshot().error).toBeInstanceOf(MountayaConnectionError);
      expect(String(Reflect.get(Object(snapshot().error), "message"))).toMatch(
        /^mint: the answer .+ \{ token, expires_at, user_id \}/,
      );

      await advance(FLOOR_MS - 1);
      expect(mint).toHaveBeenCalledTimes(1);

      await advance(1);
      expect(mint).toHaveBeenCalledTimes(2);
      expect(snapshot().token).toBe("sess_1");
      expect(snapshot().error).toBeUndefined();
    },
  );

  it("never quotes a mint's answer in the failure, which may hold a key", async () => {
    const mint = vi.fn(async () => ({ token: 42, secret: "sk_live_leak" }) as unknown as Session);

    const { snapshot } = watch(new SessionTokenEngine({ mint }));
    await settle();

    const message = String(Reflect.get(Object(snapshot().error), "message"));
    expect(message).toContain("token is a number");
    expect(message).not.toContain("sk_live_leak");
  });

  it("keeps the current token when a later mint answers no token", async () => {
    const mint = vi
      .fn(async () => sessionExpiringIn(300_000, "sess_2"))
      .mockImplementationOnce(async () => sessionExpiringIn(300_000, "sess_1"))
      .mockImplementationOnce(async () => ({}) as Session);

    const { snapshot } = watch(new SessionTokenEngine({ mint }));
    await settle();
    await advance(300_000 - MARGIN_MS);

    expect(mint).toHaveBeenCalledTimes(2);
    expect(snapshot().token).toBe("sess_1");
    expect(snapshot().error).toBeInstanceOf(MountayaConnectionError);
  });

  it("mints at once when checkNow follows a mint that failed, as a page coming back online does", async () => {
    // A machine that wakes offline mints and fails, and the retry is armed a margin out. The
    // `online` event that follows is the moment the mint can succeed, so it is not waited out.
    const mint = vi
      .fn(async () => sessionExpiringIn(300_000, "sess_1"))
      .mockImplementationOnce(async () => {
        throw new TypeError("Failed to fetch");
      });

    const controller = new SessionTokenEngine({ mint });
    const { snapshot } = watch(controller);
    await settle();
    expect(snapshot().error).toBeInstanceOf(TypeError);

    await advance(1_000);
    controller.checkNow();
    await settle();

    expect(mint).toHaveBeenCalledTimes(2);
    expect(snapshot().token).toBe("sess_1");
    expect(snapshot().error).toBeUndefined();

    // The schedule is the new token's: nothing is left of the retry the failure armed.
    expect(vi.getTimerCount()).toBe(1);
    await advance(300_000 - MARGIN_MS - 1);
    expect(mint).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(mint).toHaveBeenCalledTimes(3);
  });

  it("mints at once when checkNow follows a mint that was abandoned", async () => {
    const pending = deferred<Session>();
    const mint = vi
      .fn(async () => sessionExpiringIn(300_000, "sess_1"))
      .mockImplementationOnce(() => pending.promise);

    const controller = new SessionTokenEngine({ mint });
    const { snapshot } = watch(controller);
    await advance(MARGIN_MS);
    expect(snapshot().error).toBeInstanceOf(MountayaConnectionError);

    controller.checkNow();
    await settle();

    expect(mint).toHaveBeenCalledTimes(2);
    expect(snapshot().token).toBe("sess_1");
  });

  it("tells every listener and keeps the mint's outcome when one listener throws", async () => {
    // A listener's fault is the calling program's. Taken for the mint's it would put the
    // listener's exception in `error` and move the next mint to the failure margin.
    const fault = new Error("a listener's own fault");
    const surfaced: Array<() => void> = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      surfaced.push(task);
    });

    const mint = vi.fn(async () => sessionExpiringIn(300_000, "sess_1"));
    const controller = new SessionTokenEngine({ mint });
    const told = vi.fn();
    // The throwing listener subscribes first, so it is told first and starts the mint alone.
    controller.subscribe(() => {
      throw fault;
    });
    controller.subscribe(told);
    await settle();

    expect(controller.getSnapshot().token).toBe("sess_1");
    expect(controller.getSnapshot().error).toBeUndefined();
    expect(controller.getSnapshot().isLoading).toBe(false);
    // Told of the token, after the listener that threw.
    expect(told).toHaveBeenCalledTimes(1);

    // The fault reaches the program as its own uncaught error, once per notification: the mint
    // going out, and its token.
    expect(surfaced).toHaveLength(2);
    for (const task of surfaced) {
      expect(task).toThrow(fault);
    }

    await advance(300_000 - MARGIN_MS - 1);
    expect(mint).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(mint).toHaveBeenCalledTimes(2);
  });

  it("joins a mint already in flight rather than starting a second one", async () => {
    // A refresh pressed while a mint is out asks for exactly what is already coming. Starting a
    // second mint would cost the application's own endpoint a call per press and drop the
    // first answer on arrival, so every refresh during one mint joins it.
    const pending = deferred<Session>();
    const mint = vi.fn(() => pending.promise);

    const controller = new SessionTokenEngine({ mint });
    const { snapshot } = watch(controller);

    controller.refresh();
    controller.refresh();
    await settle();

    expect(mint).toHaveBeenCalledTimes(1);
    expect(snapshot().isLoading).toBe(true);

    pending.resolve(sessionExpiringIn(3_600_000, "sess_1"));
    await settle();

    expect(snapshot().token).toBe("sess_1");
    expect(snapshot().isLoading).toBe(false);
    // One refresh armed, and no second mint's answer left to arm another.
    expect(vi.getTimerCount()).toBe(1);
  });

  it("keeps the newer token when a mint a sign-out retired resolves last", async () => {
    // Two mints overlap when minting is disabled and enabled again while the first is out: a
    // sign-out and a sign-in, perhaps as another person, so the first mint is never joined.
    // Without the generation counter the retired mint wins by arriving last and the token goes
    // backwards, to one that may already have expired or that belongs to the earlier session.
    const first = deferred<Session>();
    const second = deferred<Session>();
    const mint = vi
      .fn(() => second.promise)
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);

    const controller = new SessionTokenEngine({ mint });
    const { snapshot } = watch(controller);
    controller.setEnabled(false);
    controller.setEnabled(true);
    expect(mint).toHaveBeenCalledTimes(2);

    second.resolve(sessionExpiringIn(3_600_000, "sess_new"));
    await settle();
    expect(snapshot().token).toBe("sess_new");
    expect(vi.getTimerCount()).toBe(1);

    first.resolve(sessionExpiringIn(30_000, "sess_old"));
    await settle();

    expect(snapshot().token).toBe("sess_new");
    // The retired mint scheduled nothing either: two competing refresh timers would mint twice a
    // cycle from then on.
    expect(vi.getTimerCount()).toBe(1);
  });

  it("joins a mint still out when a park is followed by a resume, as StrictMode's doubled effect does", async () => {
    // React tears an effect down and sets it up again on every development mount. The mint the
    // first setup started is the one the second setup wants, so the resume awaits it: one call
    // to the application's endpoint per mount, where a fresh mint per setup would make two.
    const pending = deferred<Session>();
    const mint = vi.fn(() => pending.promise);

    const controller = new SessionTokenEngine({ mint });
    controller.subscribe(() => {})();
    const { snapshot } = watch(controller);
    await settle();

    expect(mint).toHaveBeenCalledTimes(1);
    expect(snapshot().isLoading).toBe(true);

    pending.resolve(sessionExpiringIn(300_000, "sess_1"));
    await settle();

    expect(mint).toHaveBeenCalledTimes(1);
    expect(snapshot().token).toBe("sess_1");
    expect(snapshot().isLoading).toBe(false);
    // One refresh armed: the run the park retired arms nothing when its mint answers.
    expect(vi.getTimerCount()).toBe(1);

    await advance(300_000 - MARGIN_MS);
    expect(mint).toHaveBeenCalledTimes(2);
  });

  it("abandons a joined mint a margin after it started, not a margin after the resume", async () => {
    const pending = deferred<Session>();
    const mint = vi.fn(() => pending.promise);

    const controller = new SessionTokenEngine({ mint });
    const stop = controller.subscribe(() => {});
    await advance(MARGIN_MS - 1_000);
    stop();

    const { snapshot } = watch(controller);
    expect(mint).toHaveBeenCalledTimes(1);

    await advance(1_000);
    expect(snapshot().error).toBeInstanceOf(MountayaConnectionError);
    expect(snapshot().isLoading).toBe(false);
  });

  it("mints afresh on a resume that finds the earlier mint out for longer than the margin", async () => {
    const pending = deferred<Session>();
    const mint = vi.fn(() => pending.promise);

    const controller = new SessionTokenEngine({ mint });
    controller.subscribe(() => {})();
    await advance(MARGIN_MS);

    watch(controller);

    expect(mint).toHaveBeenCalledTimes(2);
  });

  it("does not join the earlier mint across a sign-out", async () => {
    // The mint in flight belongs to the session that ended. A sign-in may be another person's,
    // so it starts a mint of its own.
    const first = deferred<Session>();
    const mint = vi.fn(() => first.promise);

    const controller = new SessionTokenEngine({ mint });
    const stop = controller.subscribe(() => {});
    stop();
    controller.setEnabled(false);
    controller.setEnabled(true);
    watch(controller);

    expect(mint).toHaveBeenCalledTimes(2);
  });

  it("keeps the live run's own backoff step when a mint it abandoned answers mid-backoff", async () => {
    // The generation check guards the SCHEDULE as well as the token. A mint abandoned for taking
    // too long, answering after the run that replaced it has gone into backoff, is holding a
    // healthy token, so on the success branch it would clear the count, and the live run would
    // drop back to the floor: a hung endpoint would be the way to pin the mint interval at five
    // seconds, which the backoff exists to deny. Counting it instead is the mirror failure, a wait
    // the live run never earned.
    const slow = deferred<Session>();
    const mint = vi
      .fn(async () => sessionExpiringIn(-5_000, "sess_expired"))
      .mockImplementationOnce(() => slow.promise);

    const { snapshot } = watch(new SessionTokenEngine({ mint }));

    // The first mint never settles: a margin later it is abandoned, the first of a run, and a
    // floor after that the run that replaces it mints.
    await advance(MARGIN_MS);
    expect(mint).toHaveBeenCalledTimes(1);

    await advance(FLOOR_MS);
    expect(mint).toHaveBeenCalledTimes(2);

    // Spent tokens in a row on the live run, counted on from the abandonment: two floors.
    await advance(2 * FLOOR_MS);
    expect(mint).toHaveBeenCalledTimes(3);

    // The abandoned mint answers here, three steps into a run it is not part of.
    slow.resolve(sessionExpiringIn(3_600_000, "sess_slow"));
    await settle();
    expect(snapshot().token).toBe("sess_expired");
    expect(vi.getTimerCount()).toBe(1);

    // The four floors the live run armed are still the four floors it armed.
    await advance(4 * FLOOR_MS);
    expect(mint).toHaveBeenCalledTimes(4);

    // And the step after that is the live run's own, eight floors. One floor here would mean the
    // abandoned mint cleared the count; the margin, that it added to it.
    await advance(8 * FLOOR_MS - 1);
    expect(mint).toHaveBeenCalledTimes(4);

    await advance(1);
    expect(mint).toHaveBeenCalledTimes(5);
  });

  it("stays loading until the newest mint settles, not the first one to answer", async () => {
    const first = deferred<Session>();
    const second = deferred<Session>();
    const mint = vi
      .fn(() => second.promise)
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);

    // A sign-out and a sign-in while the first mint is out: the one path that overlaps two.
    const controller = new SessionTokenEngine({ mint });
    const { snapshot } = watch(controller);
    controller.setEnabled(false);
    controller.setEnabled(true);

    first.resolve(sessionExpiringIn(3_600_000, "sess_old"));
    await settle();
    expect(snapshot().isLoading).toBe(true);

    second.resolve(sessionExpiringIn(3_600_000, "sess_new"));
    await settle();
    expect(snapshot().isLoading).toBe(false);
  });

  it("abandons a mint still unsettled after a minute, and tries again a floor later", async () => {
    // A mint that never settles would otherwise hold the engine loading forever with nothing
    // scheduled, and a token that expires in the meantime would never be replaced. A minute is
    // the margin a token is refreshed by, so a mint that outlives it has already cost the token
    // its headroom.
    const hung = deferred<Session>();
    const mint = vi
      .fn(async () => sessionExpiringIn(300_000, "sess_2"))
      .mockImplementationOnce(() => hung.promise);

    const { snapshot } = watch(new SessionTokenEngine({ mint }));

    await advance(MARGIN_MS - 1);
    expect(snapshot().isLoading).toBe(true);
    expect(snapshot().error).toBeUndefined();

    await advance(1);
    expect(snapshot().isLoading).toBe(false);
    expect(snapshot().error).toBeInstanceOf(MountayaConnectionError);
    expect((snapshot().error as Error).message).toMatch(/^mint: no answer within 60000 ms/);
    expect(mint).toHaveBeenCalledTimes(1);

    // Retried as a mint that failed outright is: the first of a run waits the floor.
    await advance(FLOOR_MS - 1);
    expect(mint).toHaveBeenCalledTimes(1);

    await advance(1);
    await settle();
    expect(mint).toHaveBeenCalledTimes(2);
    expect(snapshot().token).toBe("sess_2");
    expect(snapshot().error).toBeUndefined();

    // The abandoned mint answering late writes nothing.
    hung.resolve(sessionExpiringIn(300_000, "sess_late"));
    await settle();
    expect(snapshot().token).toBe("sess_2");
  });

  it("mints at once when checkNow finds the deadline passed, as a machine waking from sleep does", async () => {
    // A suspended machine runs no timer, so it wakes with the wall clock past the deadline and the
    // next hop still minutes away. `checkNow` re-reads the clock when the page says it is back,
    // which is what replaces a token that expired during the sleep before a request carries it.
    const mint = vi.fn(async () => sessionExpiringIn(86_400_000));
    const controller = new SessionTokenEngine({ mint });
    watch(controller);
    await settle();

    vi.setSystemTime(new Date(start.getTime() + 86_400_000));
    controller.checkNow();
    await settle();

    expect(mint).toHaveBeenCalledTimes(2);
  });

  it("re-arms without minting when checkNow finds the deadline ahead", async () => {
    const mint = vi.fn(async () => sessionExpiringIn(86_400_000));
    const controller = new SessionTokenEngine({ mint });
    watch(controller);
    await settle();

    vi.setSystemTime(new Date(start.getTime() + 3_600_000));
    controller.checkNow();
    await settle();

    expect(mint).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);

    // The deadline is the one the token set, a margin before its expiry, whatever woke it.
    await advance(86_400_000 - MARGIN_MS - 3_600_000 - 1);
    expect(mint).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(mint).toHaveBeenCalledTimes(2);
  });

  it("joins a mint in flight when checkNow runs, rather than starting another", async () => {
    const pending = deferred<Session>();
    const mint = vi.fn(() => pending.promise);
    const controller = new SessionTokenEngine({ mint });
    watch(controller);

    vi.setSystemTime(new Date(start.getTime() + 30_000));
    controller.checkNow();
    await settle();

    expect(mint).toHaveBeenCalledTimes(1);
  });

  it("does nothing on checkNow while disabled, parked or disposed", async () => {
    const mint = vi.fn(async () => sessionExpiringIn(300_000));

    const disabled = new SessionTokenEngine({ enabled: false, mint });
    watch(disabled);
    disabled.checkNow();

    const parked = new SessionTokenEngine({ mint });
    parked.checkNow();

    const disposed = new SessionTokenEngine({ mint });
    watch(disposed);
    await settle();
    disposed.dispose();
    vi.setSystemTime(new Date(start.getTime() + 3_600_000));
    disposed.checkNow();
    await settle();

    // The one mint is the disposed engine's own first, before its latch closed.
    expect(mint).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("discards the pending refresh when refresh is called", async () => {
    // Two timers left running would mint twice on every cycle for the life of the process, and
    // each pair would race to write the token.
    const mint = vi.fn(async () => sessionExpiringIn(300_000));
    const controller = new SessionTokenEngine({ mint });
    watch(controller);
    await settle();

    await advance(100_000);

    controller.refresh();
    await settle();
    expect(mint).toHaveBeenCalledTimes(2);

    // The refresh the first mint scheduled would have come due here.
    await advance(300_000 - MARGIN_MS - 100_000);
    expect(mint).toHaveBeenCalledTimes(2);

    // The one the second mint scheduled still does.
    await advance(100_000);
    expect(mint).toHaveBeenCalledTimes(3);
  });

  it("mints nothing while disabled", async () => {
    const mint = vi.fn(async () => sessionExpiringIn(300_000));

    const { snapshot } = watch(new SessionTokenEngine({ enabled: false, mint }));
    await settle();
    await advance(3_600_000);

    expect(mint).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(snapshot().token).toBeUndefined();
  });

  it("ignores refresh while disabled", async () => {
    // A mint schedules the next refresh, so a cycle started while disabled would have nothing
    // left to stop it. A "retry" button that stays mounted after sign-out is how that gets
    // pressed.
    const mint = vi.fn(async () => sessionExpiringIn(300_000));
    const controller = new SessionTokenEngine({ enabled: false, mint });
    watch(controller);
    await settle();

    controller.refresh();
    await settle();

    expect(mint).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);

    await advance(3_600_000);
    expect(mint).not.toHaveBeenCalled();
  });

  it("mints when enabled flips true after a refresh called while disabled", async () => {
    // The guard declines a run; it does not latch, so the ordinary path still starts.
    const mint = vi.fn(async () => sessionExpiringIn(300_000));
    const controller = new SessionTokenEngine({ enabled: false, mint });
    const { snapshot } = watch(controller);

    controller.refresh();
    await settle();
    expect(mint).not.toHaveBeenCalled();

    controller.setEnabled(true);
    await settle();

    expect(mint).toHaveBeenCalledTimes(1);
    expect(snapshot().token).toBe("sess_1");
  });

  it("reports the pre-mint shape while disabled", async () => {
    const mint = vi.fn(async () => sessionExpiringIn(300_000));

    const { snapshot } = watch(new SessionTokenEngine({ enabled: false, mint }));
    await settle();

    expect(snapshot().isLoading).toBe(false);
    expect(snapshot().token).toBeUndefined();
    expect(snapshot().expiresAt).toBeUndefined();
    expect(snapshot().error).toBeUndefined();
  });

  it("stops the refresh cycle when enabled flips false", async () => {
    const mint = vi.fn(async () => sessionExpiringIn(300_000));
    const controller = new SessionTokenEngine({ mint });
    const { snapshot } = watch(controller);
    await settle();

    controller.setEnabled(false);

    expect(vi.getTimerCount()).toBe(0);

    await advance(3_600_000);
    expect(mint).toHaveBeenCalledTimes(1);

    // Disabling revokes rather than merely gating: a signed-out consumer that kept reading
    // `token` would otherwise be handed the previous user's credential indefinitely.
    expect(snapshot().token).toBeUndefined();
    expect(snapshot().expiresAt).toBeUndefined();
    expect(snapshot().isLoading).toBe(false);
  });

  it("clears the last error when enabled flips false", async () => {
    // `error` carries a promise that a retry is scheduled. While disabled none is, so holding on
    // to it would describe a cycle that is not running.
    const mint = vi.fn(async () => {
      throw new Error("the mint endpoint is down");
    });
    const controller = new SessionTokenEngine({ mint });
    const { snapshot } = watch(controller);
    await settle();
    expect(snapshot().error).toBeInstanceOf(Error);

    controller.setEnabled(false);

    expect(snapshot().error).toBeUndefined();
  });

  it("reports itself idle after disabling retires a mint that was in flight", async () => {
    // `run`'s own settle lowers isLoading only for the current generation (right while a NEWER
    // run is taking over, since that one raised the flag for itself), but a disable bumps the
    // generation and starts nothing, so it has to lower the flag itself. Disabling mid-mint is
    // what signing a user out does, and without this the engine would sit at isLoading true
    // forever with no token, no mint running and none scheduled.
    const pending = deferred<Session>();
    const mint = vi.fn(() => pending.promise);
    const controller = new SessionTokenEngine({ mint });
    const { snapshot } = watch(controller);
    expect(snapshot().isLoading).toBe(true);

    controller.setEnabled(false);

    pending.resolve(sessionExpiringIn(300_000));
    await settle();

    expect(snapshot().isLoading).toBe(false);
  });

  it("clears the scheduled refresh when the last listener leaves", async () => {
    const mint = vi.fn(async () => sessionExpiringIn(300_000));
    const { stop } = watch(new SessionTokenEngine({ mint }));
    await settle();
    expect(vi.getTimerCount()).toBe(1);

    stop();

    expect(vi.getTimerCount()).toBe(0);
  });

  it("stops calling mint once a mint still in flight at the last unsubscribe resolves", async () => {
    // The leak this closes is not a warning, it is traffic: without the generation bump, the late
    // response schedules the next refresh and the engine keeps calling the application's
    // endpoint on behalf of a surface that is gone.
    const pending = deferred<Session>();
    const mint = vi.fn(() => pending.promise);

    const { stop } = watch(new SessionTokenEngine({ mint }));
    stop();

    pending.resolve(sessionExpiringIn(300_000));
    await settle();

    expect(vi.getTimerCount()).toBe(0);

    await advance(3_600_000);
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it("resumes on the next subscribe, which is what makes StrictMode's double invoke harmless", async () => {
    // React tears an effect down and sets it up again with the same object, so a latch on
    // unsubscribe would leave a live surface bound to a dead engine. Parking and resuming is the
    // only teardown a binding can express correctly, and resuming re-mints, as an effect that
    // re-runs expects.
    const mint = vi.fn(async () => sessionExpiringIn(300_000));
    const controller = new SessionTokenEngine({ mint });

    const first = controller.subscribe(() => {});
    await settle();
    expect(mint).toHaveBeenCalledTimes(1);

    first();
    controller.subscribe(() => {});
    await settle();

    expect(mint).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("does nothing after dispose, which subscribing again cannot undo", async () => {
    // The latch, for an owner that is not a component. A React binding must never call it.
    const mint = vi.fn(async () => sessionExpiringIn(300_000));
    const controller = new SessionTokenEngine({ mint });
    watch(controller);
    await settle();
    expect(mint).toHaveBeenCalledTimes(1);

    controller.dispose();
    expect(vi.getTimerCount()).toBe(0);

    controller.subscribe(() => {});
    controller.refresh();
    await settle();
    await advance(3_600_000);

    expect(mint).toHaveBeenCalledTimes(1);
  });
});

describe("SessionTokenEngine reporting a token on its way while nobody holds it", () => {
  // `isLoading` answers whether a request made now waits for a token, which is what a client's
  // credentialScope and its wait both read: an engine nobody holds mints on its next subscriber,
  // so while it is enabled and holds no token, a token is on its way.
  it("reports a token on its way from construction until a mint answers", async () => {
    const pending = deferred<Session>();
    const controller = new SessionTokenEngine({ mint: () => pending.promise });

    expect(controller.getSnapshot().isLoading).toBe(true);
    const stop = controller.subscribe(() => {});
    expect(controller.getSnapshot().isLoading).toBe(true);
    pending.resolve(sessionExpiringIn(300_000));
    await settle();
    expect(controller.getSnapshot().isLoading).toBe(false);
    stop();
  });

  it("reports none on its way once parked holding a token", async () => {
    const controller = new SessionTokenEngine({ mint: async () => sessionExpiringIn(300_000) });
    const stop = controller.subscribe(() => {});
    await settle();

    stop();

    expect(controller.getSnapshot().token).toBe("sess_1");
    expect(controller.getSnapshot().isLoading).toBe(false);
  });

  it("reports one on its way once parked after a mint that failed, since the next subscriber mints at once", async () => {
    const controller = new SessionTokenEngine({
      mint: async () => {
        throw new Error("down");
      },
    });
    const stop = controller.subscribe(() => {});
    await settle();
    expect(controller.getSnapshot().isLoading).toBe(false);

    stop();

    expect(controller.getSnapshot().isLoading).toBe(true);
  });

  it("reports none on its way while disabled, and one again once enabled with nobody holding it", () => {
    const controller = new SessionTokenEngine({
      enabled: false,
      mint: () => deferred<Session>().promise,
    });

    expect(controller.getSnapshot().isLoading).toBe(false);
    controller.setEnabled(true);
    expect(controller.getSnapshot().isLoading).toBe(true);
    controller.setEnabled(false);
    expect(controller.getSnapshot().isLoading).toBe(false);
  });

  it("clears the token and reports none on its way once disposed", async () => {
    const controller = new SessionTokenEngine({ mint: async () => sessionExpiringIn(300_000) });
    const told = vi.fn();
    controller.subscribe(told);
    await settle();
    told.mockClear();

    controller.dispose();

    expect(controller.getSnapshot()).toEqual({
      error: undefined,
      expiresAt: undefined,
      isLoading: false,
      token: undefined,
    });
    expect(told).toHaveBeenCalled();
  });
});

describe("SessionTokenEngine refusing options that cannot work", () => {
  /** Builds an engine from options a caller outside the compiler handed over. */
  const build = (options: unknown) => () =>
    Reflect.construct(SessionTokenEngine, [options]) as SessionTokenEngine;

  it.each([
    ["undefined", undefined, "SessionTokenEngine: options is undefined"],
    ["null", null, "SessionTokenEngine: options is null"],
    [
      "a function",
      async () => sessionExpiringIn(60_000),
      "SessionTokenEngine: options is a function",
    ],
  ])("refuses options that are %s, naming the fix", (_label, options, message) => {
    expect(build(options)).toThrow(MountayaConfigurationError);
    expect(build(options)).toThrow(message);
    expect(build(options)).toThrow("pass { mint }");
  });

  it.each([
    [42, "42"],
    [null, "null"],
    ["not a function", '"not a function"'],
  ])("refuses a mint of %j at construction, naming mint and the value", (mint, label) => {
    // Kept as given, it would be called at the first mint and reported through a snapshot's
    // error, never at the line that wrote it.
    expect(build({ mint })).toThrow(MountayaConfigurationError);
    expect(build({ mint })).toThrow(`SessionTokenEngine: mint is ${label}`);
  });

  it.each([
    ["yes", '"yes"'],
    [1, "1"],
    [null, "null"],
  ])("refuses an enabled of %j at construction", (enabled, label) => {
    expect(build({ enabled, mint: async () => sessionExpiringIn(60_000) })).toThrow(
      `SessionTokenEngine: enabled is ${label}`,
    );
  });

  it("refuses the same values through setMint and setEnabled", () => {
    const engine = new SessionTokenEngine({ mint: async () => sessionExpiringIn(60_000) });

    expect(() => Reflect.apply(engine.setMint, engine, [42])).toThrow(
      "SessionTokenEngine: mint is 42",
    );
    expect(() => Reflect.apply(engine.setEnabled, engine, ["no"])).toThrow(
      'SessionTokenEngine: enabled is "no"',
    );
  });
});

/**
 * abortableCall is a mint call the application holds the `AbortController` of, as it holds the one
 * of the `fetch` its mint makes: the call rejects with the signal's reason once the application
 * aborts it, which is what `fetch` rejects with.
 */
const abortableCall = (): {
  readonly abort: (reason?: unknown) => void;
  readonly answer: Promise<Session>;
} => {
  const controller = new AbortController();
  const answer = new Promise<Session>((_resolve, reject) => {
    controller.signal.addEventListener("abort", () => reject(controller.signal.reason), {
      once: true,
    });
  });

  return { abort: (reason) => controller.abort(reason), answer };
};

/** What `fetch` rejects with once the signal the application gave it aborts with no reason. */
const cancellation = (): DOMException =>
  new DOMException("This operation was aborted", "AbortError");

describe("SessionTokenEngine after a mint that ends with no token", () => {
  it("ends the run of minting where the application cancels the mint, and mints again on a refresh", async () => {
    // The application stopped the call itself. Minted again on the margin, the cancellation would
    // be undone a minute later by the engine it was meant to stop.
    const call = abortableCall();
    const mint = vi
      .fn<() => Promise<Session>>()
      .mockImplementationOnce(() => call.answer)
      .mockImplementation(async () => sessionExpiringIn(300_000, "sess_2"));
    const engine = new SessionTokenEngine({ mint });
    const { snapshot } = watch(engine);
    await settle();

    call.abort();
    await settle();

    expect(snapshot().error).toMatchObject({ name: "AbortError" });
    expect(snapshot().isLoading).toBe(false);
    expect(snapshot().token).toBeUndefined();
    // Nothing is armed: neither the retry a failure gets nor the bound on the mint.
    expect(vi.getTimerCount()).toBe(0);

    await advance(10 * MARGIN_MS);
    expect(mint).toHaveBeenCalledTimes(1);

    engine.refresh();
    await settle();

    expect(mint).toHaveBeenCalledTimes(2);
    expect(snapshot().token).toBe("sess_2");
    expect(snapshot().error).toBeUndefined();
  });

  it("keeps the token in hand and arms nothing where the application cancels a refresh", async () => {
    const mint = vi
      .fn<() => Promise<Session>>()
      .mockImplementationOnce(async () => sessionExpiringIn(300_000, "sess_1"))
      .mockImplementationOnce(() => Promise.reject(cancellation()))
      .mockImplementation(async () => sessionExpiringIn(300_000, "sess_3"));
    const { snapshot } = watch(new SessionTokenEngine({ mint }));
    await settle();

    await advance(300_000 - MARGIN_MS);

    expect(mint).toHaveBeenCalledTimes(2);
    expect(snapshot().token).toBe("sess_1");
    expect(snapshot().error).toMatchObject({ name: "AbortError" });
    expect(vi.getTimerCount()).toBe(0);

    await advance(3_600_000);
    expect(mint).toHaveBeenCalledTimes(2);
  });

  it("mints again on a new subscriber once the application cancelled a mint", async () => {
    const mint = vi
      .fn<() => Promise<Session>>()
      .mockImplementationOnce(() => Promise.reject(cancellation()))
      .mockImplementation(async () => sessionExpiringIn(300_000, "sess_2"));
    const engine = new SessionTokenEngine({ mint });
    const { snapshot } = watch(engine);
    await settle();
    expect(snapshot().error).toMatchObject({ name: "AbortError" });

    engine.subscribe(() => {});
    await settle();

    expect(mint).toHaveBeenCalledTimes(2);
    expect(snapshot().token).toBe("sess_2");
  });

  it("does not mint on checkNow once the application cancelled a mint", async () => {
    // A page coming back online re-reads a deadline, and a cancelled run left none to re-read.
    const mint = vi
      .fn<() => Promise<Session>>()
      .mockImplementationOnce(() => Promise.reject(cancellation()))
      .mockImplementation(async () => sessionExpiringIn(300_000));
    const engine = new SessionTokenEngine({ mint });
    watch(engine);
    await settle();

    engine.checkNow();
    await settle();

    expect(mint).toHaveBeenCalledTimes(1);
  });

  it("mints again a floor later where a timeout the application set ends the mint", async () => {
    // A deadline on the application's own call is a failure like any other: the endpoint did not
    // answer in time, and the next call may. The timer aborts as `AbortSignal.timeout` does.
    const mint = vi
      .fn<() => Promise<Session>>()
      .mockImplementationOnce(() => {
        const call = abortableCall();
        setTimeout(
          () => call.abort(new DOMException("The operation timed out.", "TimeoutError")),
          5_000,
        );

        return call.answer;
      })
      .mockImplementation(async () => sessionExpiringIn(300_000));
    const { snapshot } = watch(new SessionTokenEngine({ mint }));
    await settle();

    await advance(5_000);

    expect(snapshot().error).toMatchObject({ name: "TimeoutError" });
    expect(snapshot().isLoading).toBe(false);

    await advance(FLOOR_MS - 1);
    expect(mint).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(mint).toHaveBeenCalledTimes(2);
    expect(snapshot().token).toBe("sess_1");
  });

  it("lets a request waiting for its first token go on at once where the application cancels the mint", async () => {
    // Nothing is minting once a run ends, so a wait for the token the run would have brought
    // has nothing left to wait for.
    const call = abortableCall();
    const engine = new SessionTokenEngine({ mint: () => call.answer });
    const waiting = waitForSessionToken(engine, { operationId: "getItinerary", timeoutMs: 30_000 });
    let went = false;
    void waiting?.then(() => {
      went = true;
    });
    await settle();
    expect(went).toBe(false);

    call.abort();
    await settle();
    await settle();

    expect(went).toBe(true);
  });
});

describe("SessionTokenEngine reading an abort of the controller a mint is handed", () => {
  it("ends the run where the application aborts it, whatever reason it gives", async () => {
    // The application aborts the call with a reason of its own, which `fetch` then rejects with
    // as it is: no name marks it, and only the controller it was aborted through tells it from a
    // failure. A failure first, so the run it ends is one a failed mint would have gone on with.
    const reason = new Error("the reader signed out");
    const mint = vi
      .fn<(call: AbortController) => Promise<Session>>()
      .mockImplementationOnce(async () => {
        throw new Error("mint endpoint 503");
      })
      .mockImplementationOnce((call) => {
        queueMicrotask(() => call.abort(reason));

        return new Promise<Session>((_resolve, reject) => {
          call.signal.addEventListener("abort", () => reject(call.signal.reason), { once: true });
        });
      })
      .mockImplementation(async () => sessionExpiringIn(300_000));
    const { snapshot } = watch(new SessionTokenEngine({ mint }));
    await settle();

    await advance(FLOOR_MS);
    expect(mint).toHaveBeenCalledTimes(2);
    expect(snapshot().error).toBe(reason);
    expect(snapshot().isLoading).toBe(false);
    expect(vi.getTimerCount()).toBe(0);

    await advance(10 * MARGIN_MS);
    expect(mint).toHaveBeenCalledTimes(2);
  });

  it("reads a timeout the application sets through it as a failed mint, minted again", async () => {
    const mint = vi
      .fn<(call: AbortController) => Promise<Session>>()
      .mockImplementationOnce((call) => {
        setTimeout(
          () => call.abort(new DOMException("The operation timed out.", "TimeoutError")),
          5_000,
        );

        return new Promise<Session>((_resolve, reject) => {
          call.signal.addEventListener("abort", () => reject(call.signal.reason), { once: true });
        });
      })
      .mockImplementation(async () => sessionExpiringIn(300_000));
    const { snapshot } = watch(new SessionTokenEngine({ mint }));
    await settle();

    await advance(5_000);
    expect(snapshot().error).toMatchObject({ name: "TimeoutError" });

    await advance(FLOOR_MS);
    expect(mint).toHaveBeenCalledTimes(2);
    expect(snapshot().token).toBe("sess_1");
  });
});

describe("SessionTokenEngine backing off from mints that bring no usable token", () => {
  /** How a scripted mint ends: it fails, times out, or answers a spent or an hour-long token. */
  type Ending = "failure" | "healthy" | "spent" | "timeout";

  /**
   * Plays `endings` through one engine, a mint per ending in order, and answers for each mint but
   * the last the wait from its end to the next mint's call, as `transport.session.refresh`'s
   * `waitsMs` reads it. A timeout ends its mint at the application's own deadline, five seconds
   * after the call; every other ending is the answer itself.
   */
  const waitsAfter = async (endings: readonly Ending[]): Promise<readonly number[]> => {
    const calledAt: number[] = [];
    const endedAt: number[] = [];
    const answers: Record<Ending, () => Promise<Session>> = {
      failure: async () => {
        throw new Error("mint endpoint 503");
      },
      healthy: async () => sessionExpiringIn(3_600_000),
      spent: async () => sessionExpiringIn(0),
      timeout: () => {
        const call = abortableCall();
        setTimeout(
          () => call.abort(new DOMException("The operation timed out.", "TimeoutError")),
          5_000,
        );

        return call.answer;
      },
    };
    const mint = vi.fn(() => {
      calledAt.push(Date.now());
      const answer = answers[endings[calledAt.length - 1] ?? "healthy"]();
      const ended = (): void => {
        endedAt.push(Date.now());
      };
      answer.then(ended, ended);

      return answer;
    });
    const engine = new SessionTokenEngine({ mint });
    watch(engine);
    await settle();

    for (let step = 0; calledAt.length < endings.length; step += 1) {
      expect(step, "the engine minted again").toBeLessThan(100);
      await vi.advanceTimersToNextTimerAsync();
    }

    engine.dispose();

    return calledAt.slice(1).map((at, index) => at - (endedAt[index] ?? Number.NaN));
  };

  it("waits the floor after a failed mint, each one in a row twice as long, up to the margin", async () => {
    // A failed mint usually means the application's endpoint blinked, and a margin of silence
    // after the first one leaves a page with no token for a minute it did not need to lose.
    expect(
      await waitsAfter([
        "failure",
        "failure",
        "failure",
        "failure",
        "failure",
        "failure",
        "healthy",
      ]),
    ).toEqual([FLOOR_MS, 2 * FLOOR_MS, 4 * FLOOR_MS, 8 * FLOOR_MS, MARGIN_MS, MARGIN_MS]);
  });

  it("counts a timeout the application set in the run as a failure", async () => {
    expect(await waitsAfter(["failure", "timeout", "failure", "healthy"])).toEqual([
      FLOOR_MS,
      2 * FLOOR_MS,
      4 * FLOOR_MS,
    ]);
  });

  it("counts failed mints and spent tokens in one run, whichever comes first", async () => {
    expect(await waitsAfter(["spent", "failure", "healthy"])).toEqual([FLOOR_MS, 2 * FLOOR_MS]);
    expect(await waitsAfter(["failure", "spent", "healthy"])).toEqual([FLOOR_MS, 2 * FLOOR_MS]);
  });

  it("ends the run on a token with headroom, so the next failure waits the floor again", async () => {
    expect(await waitsAfter(["failure", "failure", "healthy", "failure", "healthy"])).toEqual([
      FLOOR_MS,
      2 * FLOOR_MS,
      3_600_000 - MARGIN_MS,
      FLOOR_MS,
    ]);
  });

  it("counts a mint abandoned for want of an answer in the run, and says how long it waits", async () => {
    // The abandoned mint is the first of the run, so it waits the floor, and the mint that fails
    // after it waits twice that.
    const hung = deferred<Session>();
    const mint = vi
      .fn<() => Promise<Session>>()
      .mockImplementationOnce(() => hung.promise)
      .mockImplementation(async () => {
        throw new Error("mint endpoint 503");
      });
    const { snapshot } = watch(new SessionTokenEngine({ mint }));

    await advance(MARGIN_MS);
    expect(String(Reflect.get(Object(snapshot().error), "message"))).toBe(
      `mint: no answer within ${MARGIN_MS} ms, so the mint is abandoned and tried again in ${FLOOR_MS} ms. Check that the endpoint it calls answers.`,
    );

    await advance(FLOOR_MS - 1);
    expect(mint).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(mint).toHaveBeenCalledTimes(2);

    await advance(2 * FLOOR_MS - 1);
    expect(mint).toHaveBeenCalledTimes(2);

    await advance(1);
    expect(mint).toHaveBeenCalledTimes(3);
  });
});

describe("SessionTokenEngine printing its snapshot", () => {
  it("prints the token by its prefix alone wherever the snapshot is printed, and reads it whole", async () => {
    // A plain function rather than a spy: a spy keeps each answer it gave, token included, and
    // prints it with the engine that holds it.
    const engine = new SessionTokenEngine({
      mint: async () => sessionExpiringIn(300_000, "sess_8f14e45fceea167a"),
    });
    const { snapshot } = watch(engine);
    await settle();
    const held = snapshot();

    expect(held.token).toBe("sess_8f14e45fceea167a");
    for (const printed of [
      inspect(held),
      inspect(engine, { depth: Number.POSITIVE_INFINITY }),
      JSON.stringify(held),
      JSON.stringify({ session: held }),
      String(held),
      `${held}`,
    ]) {
      expect(printed).toContain("sess_…");
      expect(printed).not.toContain("8f14e45fceea167a");
    }
    expect(JSON.parse(JSON.stringify(held))).toEqual({
      expiresAt: held.expiresAt?.toISOString(),
      isLoading: false,
      token: "sess_…",
      userId: "user-1",
    });
  });

  it("reads as the members it holds to a spread, an enumeration and an equality", async () => {
    const engine = new SessionTokenEngine({ mint: async () => sessionExpiringIn(300_000) });
    const { snapshot } = watch(engine);
    await settle();
    const held = snapshot();

    expect(Object.keys(held)).toEqual(["error", "expiresAt", "isLoading", "token", "userId"]);
    expect({ ...held }.token).toBe("sess_1");
    expect(held).toStrictEqual({
      error: undefined,
      expiresAt: held.expiresAt,
      isLoading: false,
      token: "sess_1",
      userId: "user-1",
    });
  });
});
