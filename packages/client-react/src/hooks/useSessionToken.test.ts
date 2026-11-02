import { act, cleanup, render, renderHook } from "@testing-library/react";
import {
  createElement,
  type ReactElement,
  Suspense,
  startTransition,
  use,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Mountaya, type Session } from "@mountaya/client";

import { type UseSessionTokenResult, useSessionToken } from "./useSessionToken.js";

/**
 * What the BINDING decides, and nothing the lifecycle decides.
 *
 * The schedule (the pre-expiry margin, the hopped timer, the doubling backoff, the generation
 * check that keeps a slow mint from writing over a fast one) is
 * `SessionTokenEngine` in `@mountaya/client`, and its own suite asserts every one of them
 * against a fake clock with no rendering library in the room. Restating them here would double
 * the cost of changing the machine and hide which package actually owns the rule.
 *
 * What is left is the handful of things React genuinely decides, and each of them is a bug this
 * hook has to avoid rather than a behaviour it invents: a `mint` prop that changes identity on
 * every render must not restart the cycle, the newest one must still be the one called, the
 * `enabled` prop has to reach the engine through an effect, the page coming back has to
 * reach it as a re-read of the clock, and unmounting has to leave no timer or listener behind.
 */

const start = new Date("2026-01-01T00:00:00.000Z");

const ITINERARY_ID = "11111111-1111-1111-1111-111111111111";

const MARGIN_MS = 60_000;

const sessionExpiringIn = (ms: number, token = "sess_1"): Session => ({
  expires_at: new Date(Date.now() + ms),
  token,
  user_id: null,
});

/**
 * The rerenderable prop, declared rather than inferred.
 *
 * `renderHook` infers its prop type from `initialProps`, so a `vi.fn()` there would narrow the
 * type to that mock and reject a plain arrow on the next `rerender`, which is exactly the swap
 * these tests are about.
 */
interface MintProps {
  readonly mint: () => Promise<Session>;
}

/** Lets a settled mint's continuation run and React commit the state it sets. */
const settle = async (): Promise<void> => {
  await act(async () => {
    await Promise.resolve();
  });
};

/** Moves the fake clock, running every refresh the move falls due. */
const advance = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

/**
 * The listeners one event type was handed with, in call order, out of the calls an
 * `addEventListener` or `removeEventListener` spy saw.
 */
const listenersFor = (calls: ReadonlyArray<readonly unknown[]>, type: string): unknown[] =>
  calls.filter(([heard]) => heard === type).map(([, listener]) => listener);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(start);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("useSessionToken", () => {
  it("reports the engine's snapshot on its own result shape", async () => {
    // The one end-to-end case: the snapshot's four fields reach the result, and a change to any
    // of them re-renders. Everything about WHEN they change is the engine's suite.
    const expiresAt = new Date(start.getTime() + 3_600_000);
    const mint = vi.fn(
      async (): Promise<Session> => ({
        expires_at: expiresAt,
        token: "sess_1",
        user_id: null,
      }),
    );

    const view = renderHook(() => useSessionToken({ mint }));

    expect(view.result.current.isLoading).toBe(true);
    expect(view.result.current.token).toBeUndefined();

    await settle();

    expect(view.result.current.token).toBe("sess_1");
    expect(view.result.current.expiresAt).toEqual(expiresAt);
    expect(view.result.current.error).toBeUndefined();
    expect(view.result.current.isLoading).toBe(false);
  });

  it("does not restart the cycle when the mint prop changes identity", async () => {
    // `mint` is an inline arrow at every call site, so it is a new function on every render. In a
    // dependency list that would retire the pending refresh and mint again on each render: a
    // loop that looks like the application's endpoint misbehaving.
    const first = vi.fn(async () => sessionExpiringIn(300_000, "sess_1"));
    const second = vi.fn(async () => sessionExpiringIn(300_000, "sess_2"));
    const third = vi.fn(async () => sessionExpiringIn(300_000, "sess_3"));

    const view = renderHook<UseSessionTokenResult, MintProps>(
      ({ mint }) => useSessionToken({ mint }),
      { initialProps: { mint: first } },
    );
    await settle();

    view.rerender({ mint: second });
    view.rerender({ mint: third });
    await settle();

    expect(second).not.toHaveBeenCalled();
    expect(third).not.toHaveBeenCalled();
    expect(first).toHaveBeenCalledTimes(1);
    expect(view.result.current.token).toBe("sess_1");
    // One refresh pending, not one per render.
    expect(vi.getTimerCount()).toBe(1);
  });

  it("calls the newest mint prop when the scheduled refresh comes due", async () => {
    // Handing the callback over on every commit is not a way to ignore the prop, only a way to
    // stop it driving the schedule. A caller who swaps in a mint pointing at a different endpoint
    // must be obeyed by the next refresh.
    const first = vi.fn(async () => sessionExpiringIn(300_000, "sess_1"));
    const second = vi.fn(async () => sessionExpiringIn(300_000, "sess_2"));

    const view = renderHook<UseSessionTokenResult, MintProps>(
      ({ mint }) => useSessionToken({ mint }),
      { initialProps: { mint: first } },
    );
    await settle();

    view.rerender({ mint: second });
    await advance(300_000 - MARGIN_MS);

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(view.result.current.token).toBe("sess_2");
  });

  it("keeps refresh stable across renders", async () => {
    // A retry button memoized on its handler would re-render on every parent render otherwise,
    // and a `refresh` in a dependency list would re-run whatever effect held it.
    const mint = vi.fn(async () => sessionExpiringIn(300_000));

    const view = renderHook<UseSessionTokenResult, MintProps>(
      ({ mint: current }) => useSessionToken({ mint: current }),
      { initialProps: { mint } },
    );
    await settle();

    const before = view.result.current.refresh;
    view.rerender({ mint: async () => sessionExpiringIn(300_000) });

    expect(view.result.current.refresh).toBe(before);
  });

  it("mints again through refresh, and joins a mint still in flight", async () => {
    // `refresh` is the engine's own: a retry pressed twice while the first mint is out costs
    // the endpoint one call, and pressed once that mint has settled it asks for a fresh token.
    let answer: (session: Session) => void = () => {};
    const mint = vi.fn(
      () =>
        new Promise<Session>((resolve) => {
          answer = resolve;
        }),
    );

    const view = renderHook(() => useSessionToken({ mint }));
    act(() => {
      view.result.current.refresh();
      view.result.current.refresh();
    });

    expect(mint).toHaveBeenCalledTimes(1);

    await act(async () => {
      answer(sessionExpiringIn(300_000));
      await Promise.resolve();
    });
    act(() => {
      view.result.current.refresh();
    });

    expect(mint).toHaveBeenCalledTimes(2);
  });

  it("carries the enabled prop through to the engine in both directions", async () => {
    // The effect wiring, and the only thing about `enabled` this file asserts: what disabling
    // DOES (revoking the token, clearing the error, resetting the backoff) is the engine's.
    const mint = vi.fn(async () => sessionExpiringIn(300_000));

    const view = renderHook(
      ({ enabled }: { enabled: boolean }) => useSessionToken({ enabled, mint }),
      { initialProps: { enabled: false } },
    );
    await settle();
    expect(mint).not.toHaveBeenCalled();

    view.rerender({ enabled: true });
    await settle();
    expect(mint).toHaveBeenCalledTimes(1);
    expect(view.result.current.token).toBe("sess_1");

    view.rerender({ enabled: false });
    expect(view.result.current.token).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("returns no credential from the render that disables it, never the signed-in one", async () => {
    // Disabling is how a consumer signs out, and a token read off the render that signs out is
    // the signed-in user's, handed to whatever that render builds a client with. The engine
    // hears of the prop in an effect, a commit after the render that carries it, so the binding
    // answers that render itself.
    const mint = vi.fn(async () => sessionExpiringIn(300_000, "sess_1"));
    const seen: UseSessionTokenResult[] = [];
    const view = renderHook(
      ({ enabled }: { enabled: boolean }) => {
        const result = useSessionToken({ enabled, mint });
        seen.push(result);

        return result;
      },
      { initialProps: { enabled: true } },
    );
    await settle();
    expect(view.result.current.token).toBe("sess_1");

    const before = seen.length;
    view.rerender({ enabled: false });

    const after = seen.slice(before);
    expect(after.length).toBeGreaterThan(0);
    for (const frame of after) {
      expect(frame.token).toBeUndefined();
      expect(frame.expiresAt).toBeUndefined();
      expect(frame.isLoading).toBe(false);
    }
  });

  it("reads as loading from the render that enables it, rather than as disabled", async () => {
    // The other direction of the same rule: a consumer that just signed in is waiting for a mint,
    // and the render that carries the change says so rather than reporting the signed-out state.
    const mint = vi.fn(async () => sessionExpiringIn(300_000, "sess_1"));
    const seen: UseSessionTokenResult[] = [];
    const view = renderHook(
      ({ enabled }: { enabled: boolean }) => {
        const result = useSessionToken({ enabled, mint });
        seen.push(result);

        return result;
      },
      { initialProps: { enabled: false } },
    );
    await settle();

    const before = seen.length;
    view.rerender({ enabled: true });

    expect(seen.length).toBeGreaterThan(before);
    expect(seen[before]?.isLoading).toBe(true);
    expect(seen[before]?.token).toBeUndefined();

    await settle();
    expect(view.result.current.token).toBe("sess_1");
  });

  it.each([
    ["the page becomes visible again", () => document.dispatchEvent(new Event("visibilitychange"))],
    ["the network comes back", () => window.dispatchEvent(new Event("online"))],
    [
      "the page is restored from the back-forward cache",
      () => window.dispatchEvent(new Event("pageshow")),
    ],
  ])(
    "re-reads the clock when %s, replacing a token that lapsed meanwhile",
    async (_label, wake) => {
      // A suspended machine runs no timer, so it wakes past the deadline with the next hop still
      // minutes away. The page saying it is back is when the engine re-reads the clock, which is
      // what `SessionTokenEngine.checkNow` is for.
      const mint = vi.fn(async () => sessionExpiringIn(86_400_000));

      renderHook(() => useSessionToken({ mint }));
      await settle();
      expect(mint).toHaveBeenCalledTimes(1);

      vi.setSystemTime(new Date(start.getTime() + 86_400_000));
      await act(async () => {
        wake();
        await Promise.resolve();
      });

      expect(mint).toHaveBeenCalledTimes(2);
    },
  );

  it("leaves the clock alone when the page is hidden", async () => {
    // Hidden is the page going away rather than coming back.
    const mint = vi.fn(async () => sessionExpiringIn(86_400_000));
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");

    renderHook(() => useSessionToken({ mint }));
    await settle();

    vi.setSystemTime(new Date(start.getTime() + 86_400_000));
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });

    expect(hidden).toHaveBeenCalled();
    expect(mint).toHaveBeenCalledTimes(1);
  });

  it("removes each listener it added when it unmounts", async () => {
    // After unmount there is no surface to keep a token fresh for, and a listener left behind
    // holds the engine for the page's lifetime. Asserted on the removals themselves: an unmount
    // parks the engine, and a parked engine ignores `checkNow`, so a wake dispatched afterwards
    // reads the same whether or not a listener is still attached.
    const documentAdds = vi.spyOn(document, "addEventListener");
    const windowAdds = vi.spyOn(window, "addEventListener");
    const view = renderHook(() =>
      useSessionToken({ mint: vi.fn(async () => sessionExpiringIn(300_000)) }),
    );
    await settle();

    const documentRemoves = vi.spyOn(document, "removeEventListener");
    const windowRemoves = vi.spyOn(window, "removeEventListener");
    view.unmount();

    const wakes = [
      ["visibilitychange", documentAdds.mock.calls, documentRemoves.mock.calls],
      ["online", windowAdds.mock.calls, windowRemoves.mock.calls],
      ["pageshow", windowAdds.mock.calls, windowRemoves.mock.calls],
    ] as const;
    for (const [type, adds, removes] of wakes) {
      const added = listenersFor(adds, type);

      // One each, so the comparison below is between two listeners rather than two empty lists.
      expect(added, `listeners added for ${type}`).toHaveLength(1);
      expect(listenersFor(removes, type), `listeners removed for ${type}`).toEqual(added);
    }
  });

  it("hands back one getToken for its life, which reads the token current when it is called", async () => {
    // The reader for a caller that wants the string itself: a header of its own, or a client built
    // over `sessionToken: getToken`. Stable, so whatever is built over it is built once, and read
    // at the call, so a refresh reaches the next request without a render in between.
    const mint = vi.fn(async () => sessionExpiringIn(300_000, "sess_1"));
    const view = renderHook(() => useSessionToken({ mint }));
    const { getToken } = view.result.current;

    expect(getToken()).toBeUndefined();

    await settle();
    expect(getToken()).toBe("sess_1");

    mint.mockImplementationOnce(async () => sessionExpiringIn(300_000, "sess_2"));
    act(() => {
      view.result.current.refresh();
    });
    await settle();

    expect(getToken()).toBe("sess_2");
    expect(view.result.current.getToken).toBe(getToken);
  });

  it("answers no token to a child's effect in the commit that signs out, before the engine hears of it", async () => {
    // The engine hears of `enabled` in this hook's effect, which runs after its children's.
    // A child fetching from its own effect in the same commit reads the credential through
    // `getToken`, and a sign-out must not hand that fetch the signed-in user's token.
    const mint = vi.fn(async () => sessionExpiringIn(300_000, "sess_1"));
    const seen: string[] = [];

    /**
     * Records what `getToken` answers from its layout effect and from its passive effect, on
     * every commit that changes a prop.
     */
    const Child = ({
      enabled,
      getToken,
      tick,
    }: {
      readonly enabled: boolean;
      readonly getToken: () => string | undefined;
      readonly tick: number;
    }): null => {
      useLayoutEffect(() => {
        seen.push(`layout ${String(tick)} ${String(enabled)} ${String(getToken())}`);
      }, [enabled, getToken, tick]);
      useEffect(() => {
        seen.push(`passive ${String(tick)} ${String(enabled)} ${String(getToken())}`);
      }, [enabled, getToken, tick]);

      return null;
    };
    const Parent = ({
      enabled,
      tick,
    }: {
      readonly enabled: boolean;
      readonly tick: number;
    }): ReactElement => {
      const { getToken } = useSessionToken({ enabled, mint });

      return createElement(Child, { enabled, getToken, tick });
    };

    const view = render(createElement(Parent, { enabled: true, tick: 0 }));
    await settle();

    view.rerender(createElement(Parent, { enabled: true, tick: 1 }));
    view.rerender(createElement(Parent, { enabled: false, tick: 2 }));

    // Signed in, the child reads the minted token; in the commit that signs out, none, from
    // either effect.
    expect(seen.slice(2)).toEqual([
      "layout 1 true sess_1",
      "passive 1 true sess_1",
      "layout 2 false undefined",
      "passive 2 false undefined",
    ]);
  });

  it("holds a child's request in the commit that signs in until the first token, which it carries", async () => {
    // The engine hears of `enabled` in this hook's effect, after its children's. A child reading
    // through a client built over `session` in the commit that signs in waits for the mint that
    // effect starts, rather than going out under the key alone a moment before the session lands.
    const mint = vi.fn(async () => sessionExpiringIn(300_000, "sess_1"));
    const sent: Array<string | null> = [];
    const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent.push(new Headers(init?.headers).get("X-Session-Token"));

      return new Response(JSON.stringify({ data: { id: ITINERARY_ID, name: "As drafted" } }), {
        headers: { "Content-Type": "application/json" },
        status: 200,
      });
    });

    /** Reads the itinerary from its own effect, in the commit that carries `enabled: true`. */
    const Child = ({
      client,
      enabled,
    }: {
      readonly client: Mountaya;
      readonly enabled: boolean;
    }): null => {
      useEffect(() => {
        if (enabled) {
          void client.studio.itineraries.getItinerary({ itinerary_id: ITINERARY_ID });
        }
      }, [client, enabled]);

      return null;
    };
    const Parent = ({ enabled }: { readonly enabled: boolean }): ReactElement => {
      const { session } = useSessionToken({ enabled, mint });
      const [client] = useState(
        () =>
          new Mountaya({
            credential: { publishableKey: "pk_test_0123456789abcdef", sessionToken: session },
            fetch,
          }),
      );

      return createElement(Child, { client, enabled });
    };

    const view = render(createElement(Parent, { enabled: false }));
    await settle();
    expect(mint).not.toHaveBeenCalled();

    view.rerender(createElement(Parent, { enabled: true }));
    await settle();
    await settle();

    expect(mint).toHaveBeenCalledTimes(1);
    expect(sent).toEqual(["sess_1"]);
  });

  it("answers for the last commit when called in the body of the render that signs out", async () => {
    // What moving with the commit costs, held so it stays a decision: the render that carries
    // `enabled: false` reads `token` as undefined while `getToken`, called in its body, still
    // answers for the signed-in commit. Once that render commits, `getToken` answers nothing.
    const mint = vi.fn(async () => sessionExpiringIn(300_000, "sess_1"));
    const frames: string[] = [];
    const view = renderHook(
      ({ enabled }: { enabled: boolean }) => {
        const result = useSessionToken({ enabled, mint });
        frames.push(`${String(enabled)} ${String(result.token)} ${String(result.getToken())}`);

        return result;
      },
      { initialProps: { enabled: true } },
    );
    await settle();

    const before = frames.length;
    view.rerender({ enabled: false });

    expect(frames.slice(before)[0]).toBe("false undefined sess_1");
    expect(view.result.current.token).toBeUndefined();
    expect(view.result.current.getToken()).toBeUndefined();
  });

  describe("a render React discards", () => {
    /** What the committed tree hands out, and the switch that starts a render nothing commits. */
    interface Discarded {
      getToken: () => string | undefined;
      /** Renders `next` inside a transition that suspends, so React never commits it. */
      attempt: (next: {
        readonly enabled: boolean;
        readonly mint: () => Promise<Session>;
      }) => Promise<void>;
    }

    /**
     * Mounts the hook beside a sibling that suspends for ever once `attempt` is called. A
     * transition whose render suspends is abandoned with the tree on screen left as it was, so
     * the hook's body has run for props that no commit carries.
     */
    const mountDiscardable = (mint: () => Promise<Session>): Discarded => {
      const never = new Promise<never>(() => {});
      const Suspends = ({ suspended }: { readonly suspended: boolean }): null => {
        if (suspended) {
          use(never);
        }

        return null;
      };
      const handle: Partial<Discarded> = {};
      const Host = (): ReactElement => {
        const [props, setProps] = useState({ enabled: true, mint, suspended: false });
        const { getToken } = useSessionToken({ enabled: props.enabled, mint: props.mint });

        handle.getToken = getToken;
        handle.attempt = (next) =>
          act(async () => {
            startTransition(() => {
              setProps({ ...next, suspended: true });
            });
          });

        return createElement(
          Suspense,
          { fallback: null },
          createElement(Suspends, { suspended: props.suspended }),
        );
      };

      render(createElement(Host));
      const { attempt, getToken } = handle;
      if (attempt === undefined || getToken === undefined) {
        throw new Error("the host did not render");
      }

      return { attempt, getToken };
    };

    it("leaves getToken answering for the render on screen", async () => {
      // A sign-out started in a transition renders `enabled: false`, and a sibling that suspends
      // leaves that render uncommitted: the tree on screen is still signed in, and its next
      // request reads the credential through `getToken`.
      const mint = vi.fn(async () => sessionExpiringIn(300_000, "sess_1"));
      const host = mountDiscardable(mint);
      await settle();
      expect(host.getToken()).toBe("sess_1");

      await host.attempt({ enabled: false, mint });

      expect(host.getToken()).toBe("sess_1");
    });

    it("leaves the next refresh calling the mint of the render on screen", async () => {
      const committed = vi.fn(async () => sessionExpiringIn(300_000, "sess_1"));
      const discarded = vi.fn(async () => sessionExpiringIn(300_000, "sess_never"));
      const host = mountDiscardable(committed);
      await settle();
      expect(committed).toHaveBeenCalledTimes(1);

      await host.attempt({ enabled: true, mint: discarded });
      await advance(300_000 - MARGIN_MS);

      expect(discarded).not.toHaveBeenCalled();
      expect(committed).toHaveBeenCalledTimes(2);
    });
  });

  it("subscribes to no page event in a runtime with no document, and still mints", async () => {
    // React Native renders this hook with no `document` to come back to. The stand-in here is a
    // layout effect that takes the global away before the hook's own effects run, and a passive
    // effect declared after the hook that puts it back, which React runs after the hook's.
    const mint = vi.fn(async () => sessionExpiringIn(300_000, "sess_1"));
    const adds = vi.spyOn(window, "addEventListener");
    const seen: Array<string | undefined> = [];
    const Native = (): null => {
      useLayoutEffect(() => {
        vi.stubGlobal("document", undefined);
      }, []);
      const { token } = useSessionToken({ mint });
      useEffect(() => {
        vi.unstubAllGlobals();
      }, []);
      seen.push(token);

      return null;
    };

    const view = render(createElement(Native));
    await settle();

    expect(listenersFor(adds.mock.calls, "online")).toEqual([]);
    expect(listenersFor(adds.mock.calls, "pageshow")).toEqual([]);
    expect(mint).toHaveBeenCalledTimes(1);
    expect(seen.at(-1)).toBe("sess_1");

    // Nothing was added, so unmounting has nothing to remove and throws nothing.
    const removes = vi.spyOn(window, "removeEventListener");
    view.unmount();
    expect(listenersFor(removes.mock.calls, "online")).toEqual([]);
  });

  it("leaves no timer behind on unmount", async () => {
    // Unsubscribing IS the teardown: the hook never disposes, because React tears an effect down
    // and sets it up again with the same object under StrictMode. What has to hold from this side
    // is that the unsubscribe actually reaches the engine.
    const mint = vi.fn(async () => sessionExpiringIn(300_000));

    const view = renderHook(() => useSessionToken({ mint }));
    await settle();
    expect(vi.getTimerCount()).toBe(1);

    view.unmount();

    expect(vi.getTimerCount()).toBe(0);
  });
});
