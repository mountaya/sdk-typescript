import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { memo, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { Mountaya, MountayaConfigurationError } from "@mountaya/client";

import { useMountayaKeys } from "../hooks/mountayaQueries.js";
import { mountayaKeys } from "../rules/mountayaKeys.js";
import { MountayaProvider, useMountaya, useMountayaOrNull } from "./MountayaProvider.js";

/**
 * The client context, and the provider that hands one client down.
 *
 * The context's failure mode is the reason the empty value is `null` rather than `undefined`:
 * a component rendered outside the provider has to say so, not read a property off nothing
 * three frames deeper.
 */

const client = (): Mountaya =>
  new Mountaya({ credential: { publishableKey: "pk_test_0123456789abcdef" } });

const wrapper = (value: Mountaya) => {
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <MountayaProvider client={value}>{children}</MountayaProvider>
  );

  return Wrapper;
};

afterEach(() => {
  cleanup();
});

describe("MountayaProvider", () => {
  it("hands down the client it was given rather than one of its own", async () => {
    // The provider constructs nothing. A client holds a credential and a retry policy, and
    // one built inside a component would be rebuilt on every render that touched a prop,
    // turning an application-lifetime concern into a render-time one. Identity, not
    // equality, is what proves it.
    const value = client();

    const view = renderHook(() => useMountaya(), { wrapper: wrapper(value) });

    expect(view.result.current).toBe(value);
  });

  it("keeps the same client across re-renders of the provider", () => {
    // Consumers of a context re-render whenever its value changes by identity. A provider
    // that re-rendered for its own reasons and passed a fresh value each time would
    // re-render every hook in the tree with it.
    const value = client();
    const seen: Mountaya[] = [];
    const view = renderHook(
      () => {
        seen.push(useMountaya());

        return null;
      },
      { wrapper: wrapper(value) },
    );

    view.rerender();
    view.rerender();

    expect(seen.length).toBeGreaterThan(1);
    expect(new Set(seen).size).toBe(1);
  });

  it("gives a nested provider's client to the components inside it", () => {
    // An application that scopes a second credential to part of its tree (a different
    // organization, a share token) depends on the nearest provider winning.
    const outer = client();
    const inner = client();

    const view = renderHook(() => useMountaya(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <MountayaProvider client={outer}>
          <MountayaProvider client={inner}>{children}</MountayaProvider>
        </MountayaProvider>
      ),
    });

    expect(view.result.current).toBe(inner);
    expect(view.result.current).not.toBe(outer);
  });

  it("renders its children", () => {
    render(
      <MountayaProvider client={client()}>
        <span>child</span>
      </MountayaProvider>,
    );

    expect(screen.getByText("child")).toBeTruthy();
  });
});

describe("useMountaya", () => {
  it("throws a message naming the provider when there is none above it", () => {
    // `null` as the empty value is what makes this reachable. With `undefined` the hook
    // would return it, and the first `mountaya.studio.itineraries` in the consumer would
    // throw a property access on undefined instead: a stack with no mention of the
    // provider the caller forgot.
    expect(() => renderHook(() => useMountaya())).toThrowError(/<MountayaProvider>/);
  });

  it("teaches building the client once, outside render", () => {
    // A client built inline in JSX is a new client on every render, which every memo, query key
    // and effect beneath the provider is keyed on.
    expect(() => renderHook(() => useMountaya())).toThrowError(/outside render/);
    expect(() => renderHook(() => useMountaya())).not.toThrowError(/client=\{new Mountaya/);
  });

  it("throws the client's own configuration error rather than a bare one", () => {
    // The same class the client throws for a credential that cannot work, and for the same
    // reason: nothing reached the network, so there is no status to report and no retry
    // that would help. An application catching `MountayaError` around its tree (the one
    // catch that separates an API failure from a bug in the calling program) would
    // otherwise have to catch this single case separately, by matching on its message.
    expect(() => renderHook(() => useMountaya())).toThrowError(MountayaConfigurationError);
  });
});

describe("the session's user", () => {
  const PUBLISHABLE_KEY = "pk_test_0123456789abcdef";

  /** A session token source holding one token at a time, minted for the user it names. */
  const sessionFor = () => {
    let snapshot: { token: string | undefined; userId: string | null | undefined } = {
      token: undefined,
      userId: undefined,
    };
    const listeners = new Set<() => void>();

    return {
      mint: (token: string, userId: string | null) => {
        snapshot = { token, userId };
        for (const listener of listeners) listener();
      },
      source: {
        getSnapshot: () => ({ error: undefined, isLoading: false, ...snapshot }),
        subscribe: (listener: () => void) => {
          listeners.add(listener);

          return () => listeners.delete(listener);
        },
      },
    };
  };

  it("hands down the client it was given whoever the session names", () => {
    // The session decides who a call acts as, so the provider has nothing to bind: the client
    // it hands down is the one it was handed, a session for one user or another alike.
    const session = sessionFor();
    session.mint("sess_member_a", "user_a");
    const value = new Mountaya({
      credential: { publishableKey: PUBLISHABLE_KEY, sessionToken: session.source },
    });

    const view = renderHook(() => useMountaya(), { wrapper: wrapper(value) });

    expect(view.result.current).toBe(value);
  });

  it("sends no acting user beside the session token a write carries", async () => {
    // The token is the whole statement of who acts: the API reads the user off the session it
    // was minted for, and no header beside it names one.
    const session = sessionFor();
    session.mint("sess_member_a", "user_a");
    const value = new Mountaya({
      credential: { publishableKey: PUBLISHABLE_KEY, sessionToken: session.source },
    });
    const view = renderHook(() => useMountaya(), { wrapper: wrapper(value) });
    // Typed as `fetch` so the call record carries its two arguments.
    const fetchSpy = vi.fn<typeof fetch>(async () =>
      Response.json({ data: { id: "itin_1", name: "Trail" } }, { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchSpy);

    await view.result.current.studio.itineraries.patchItinerary({
      body: { name: "Trail" },
      itinerary_id: "itin_1",
    });

    const headers = new Headers(fetchSpy.mock.calls[0]?.[1]?.headers);
    expect(headers.get("X-Session-Token")).toBe("sess_member_a");
    expect(headers.has("X-User-Id")).toBe(false);
  });

  it("refuses a write locally while the session is minted without user_id", async () => {
    // A token minted without `user_id` reaches the reads that act as nobody, and the API refuses
    // every write that acts as a member under it, so the client refuses it before it is sent.
    const session = sessionFor();
    session.mint("sess_nobody", null);
    const value = new Mountaya({
      credential: { publishableKey: PUBLISHABLE_KEY, sessionToken: session.source },
    });
    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchSpy);

    const view = renderHook(() => useMountaya(), { wrapper: wrapper(value) });

    await expect(
      view.result.current.studio.itineraries.patchItinerary({
        body: { name: "Trail" },
        itinerary_id: "itin_1",
      }),
    ).rejects.toThrow(MountayaConfigurationError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("drops the reads made for one user when the session names the next", () => {
    // A change of person moves the scope, since the scope names the session's user, and the
    // entries read for the last person are dropped rather than served to the next.
    const session = sessionFor();
    session.mint("sess_member_a", "user_a");
    const value = new Mountaya({
      credential: { publishableKey: PUBLISHABLE_KEY, sessionToken: session.source },
    });
    const queries = new QueryClient();
    const Host = (_props: { readonly render: number }) => (
      <QueryClientProvider client={queries}>
        <MountayaProvider client={value}>{null}</MountayaProvider>
      </QueryClientProvider>
    );
    const view = render(<Host render={0} />);
    const first = value.transport.credentialScope;
    const left = mountayaKeys.operation(first, "rest", "getLayers");
    queries.setQueryData(left, { data: "read for user_a" });

    session.mint("sess_member_b", "user_b");
    view.rerender(<Host render={1} />);

    expect(value.transport.credentialScope).not.toBe(first);
    expect(queries.getQueryData(left)).toBeUndefined();
  });
});

describe("useMountayaOrNull", () => {
  it("answers null outside a provider and the client inside one", () => {
    // The branch `useMountaya` cannot serve. A component that mounts a provider when there is
    // none has to be able to ASK whether there is one, and a throw is not a question.
    const bare = renderHook(() => useMountayaOrNull());

    expect(bare.result.current).toBeNull();

    const value = client();
    const wrapped = renderHook(() => useMountayaOrNull(), { wrapper: wrapper(value) });

    expect(wrapped.result.current).toBe(value);
  });
});

describe("the credential scope beneath the provider", () => {
  const PUBLISHABLE_KEY = "pk_test_0123456789abcdef";
  const TOKEN = `sess_${"3".repeat(32)}`;

  it("hands a component beneath the scope of the render that holds it, a session's arrival included", () => {
    // A component that does not re-render with its host, a memoized one or one passed down as
    // children, still has to key its reads under the session the client now carries.
    let token: string | undefined;
    const value = new Mountaya({
      credential: { publishableKey: PUBLISHABLE_KEY, sessionToken: () => token },
    });
    const scopes: unknown[] = [];
    const Reader = memo(() => {
      scopes.push(useMountayaKeys().scope()[1]);

      return null;
    });
    const Host = (_props: { readonly render: number }) => (
      <MountayaProvider client={value}>
        <Reader />
      </MountayaProvider>
    );

    const view = render(<Host render={0} />);
    const keyAlone = value.transport.credentialScope;
    token = TOKEN;
    view.rerender(<Host render={1} />);

    expect(scopes).toEqual([keyAlone, value.transport.credentialScope]);
    expect(keyAlone).not.toBe(value.transport.credentialScope);
  });

  it("follows a session token source without a render from above, and hands its settling down", () => {
    // The tree moves with the session whether or not the component holding the provider renders
    // again. A first token that does not tell the client whom it names settles the scope without
    // moving it, and the components beneath still render again, since their reads were held for it.
    let snapshot: { isLoading: boolean; token: string | undefined; userId?: string | undefined } = {
      isLoading: true,
      token: undefined,
    };
    const listeners = new Set<() => void>();
    const set = (next: typeof snapshot) => {
      snapshot = next;
      for (const listener of listeners) {
        listener();
      }
    };
    const value = new Mountaya({
      credential: {
        publishableKey: PUBLISHABLE_KEY,
        sessionToken: {
          getSnapshot: () => ({ error: undefined, ...snapshot }),
          subscribe: (listener) => {
            listeners.add(listener);

            return () => {
              listeners.delete(listener);
            };
          },
        },
      },
    });
    const scopes: unknown[] = [];
    const Reader = memo(() => {
      scopes.push(useMountayaKeys().scope()[1]);

      return null;
    });

    render(
      <MountayaProvider client={value}>
        <Reader />
      </MountayaProvider>,
    );
    const pending = value.transport.credentialScope;

    act(() => {
      set({ isLoading: false, token: TOKEN });
    });
    expect(scopes).toEqual([pending, pending]);

    act(() => {
      set({ isLoading: false, token: TOKEN, userId: "user_a" });
    });
    expect(scopes).toEqual([pending, pending, value.transport.credentialScope]);
    expect(value.transport.credentialScope).not.toBe(pending);
  });

  it("drops the entries read under the scope its client left", () => {
    // A read keyed under one presence and answered under the other is the one way a key-alone
    // answer lands under a session's scope. Leaving a scope drops what was read under it, so
    // whatever is read next under that scope again is read anew.
    let token: string | undefined = TOKEN;
    const value = new Mountaya({
      credential: { publishableKey: PUBLISHABLE_KEY, sessionToken: () => token },
    });
    const queries = new QueryClient();
    const Host = (_props: { readonly render: number }) => (
      <QueryClientProvider client={queries}>
        <MountayaProvider client={value}>{null}</MountayaProvider>
      </QueryClientProvider>
    );
    const view = render(<Host render={0} />);
    const session = value.transport.credentialScope;
    const left = mountayaKeys.operation(session, "rest", "getLayers");
    const kept = mountayaKeys.operation("another scope", "rest", "getLayers");
    queries.setQueryData(left, { data: "read under the session" });
    queries.setQueryData(kept, { data: "read under another client" });

    token = undefined;
    view.rerender(<Host render={1} />);

    expect(queries.getQueryData(left)).toBeUndefined();
    expect(queries.getQueryData(kept)).toEqual({ data: "read under another client" });
  });
});
