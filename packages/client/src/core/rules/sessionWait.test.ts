import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { Mountaya } from "../../index.js";
import { getActivities, getMyOrganizations } from "../../rest/operations.gen.js";
import type { Session } from "../../rest/schema.gen.js";
import { SessionTokenEngine } from "../engines/sessionToken.js";
import type { SessionTokenSource } from "./auth.js";
import { MountayaConfigurationError, MountayaConnectionError } from "./errors.js";
import { MountayaTransport } from "./transport.js";

/** A mint whose answer the test settles, and how many times it was called. */
const deferredMint = () => {
  const calls: Array<{
    readonly resolve: (session: Session) => void;
    readonly reject: (cause: unknown) => void;
  }> = [];
  const mint = vi.fn(
    () =>
      new Promise<Session>((resolve, reject) => {
        calls.push({ reject, resolve });
      }),
  );

  return { calls, mint };
};

/** A session that expires an hour after the fake clock's start, minted for `user`. */
const session = (token: string, user: string | null = "usr_1"): Session => ({
  expires_at: new Date(Date.now() + 3_600_000),
  token,
  user_id: user,
});

/** A fetch double answering an empty envelope, recording every call. */
const answering = () =>
  vi.fn<typeof fetch>(
    async () =>
      new Response(JSON.stringify({ data: [] }), {
        headers: { "content-type": "application/json" },
      }),
  );

/** The session token the request at `index` carried, or null where it carried none. */
const tokenSent = (sent: ReturnType<typeof answering>, index: number): string | null =>
  new Headers(sent.mock.calls[index]?.[1]?.headers).get("X-Session-Token");

/** Settles as `call` has, or with `"pending"` where it has not settled yet. */
const soFar = <T>(call: Promise<T>): Promise<T | "pending"> =>
  Promise.race([call, Promise.resolve("pending" as const)]);

/** A transport over `source`, sending through `sent`. */
const over = (
  sessionToken: SessionTokenSource,
  sent: typeof fetch,
  extra: { readonly timeoutMs?: number } = {},
) =>
  new MountayaTransport({
    baseUrls: { rest: "https://api.test", tiles: "https://tiles.test" },
    credential: { publishableKey: "pk_1", sessionToken },
    fetch: sent,
    retry: { maxRetries: 0 },
    timeoutMs: extra.timeoutMs,
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-14T10:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("MountayaTransport over a session token source", () => {
  it("waits for the mint a source has out, then sends once with the token it lands", async () => {
    // The window a page opens in: a read made while the first token is being minted is sent with
    // that token rather than under the key alone, which would answer the anonymous projection.
    const { calls, mint } = deferredMint();
    const engine = new SessionTokenEngine({ mint });
    const release = engine.subscribe(() => {});
    const sent = answering();

    const call = getActivities(over(engine, sent));
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).not.toHaveBeenCalled();

    calls[0]?.resolve(session("sess_first"));
    await call;

    expect(sent).toHaveBeenCalledTimes(1);
    expect(tokenSent(sent, 0)).toBe("sess_first");
    release();
  });

  it("starts the mint of an engine nobody holds yet, and lets go of it once the token lands", async () => {
    // A read can start before the component that holds the engine subscribes to it, since a
    // child's effects run before its parent's. The read holds the engine for its wait.
    const { calls, mint } = deferredMint();
    const engine = new SessionTokenEngine({ mint });
    const sent = answering();

    const call = getActivities(over(engine, sent));
    await vi.advanceTimersByTimeAsync(0);
    expect(mint).toHaveBeenCalledTimes(1);
    expect(sent).not.toHaveBeenCalled();

    calls[0]?.resolve(session("sess_first"));
    await call;

    expect(tokenSent(sent, 0)).toBe("sess_first");
    // Released: a later subscriber starts a cycle of its own, which mints again.
    engine.subscribe(() => {})();
    expect(mint).toHaveBeenCalledTimes(2);
  });

  it("joins one mint for a burst of reads made in the window", async () => {
    const { calls, mint } = deferredMint();
    const engine = new SessionTokenEngine({ mint });
    const sent = answering();
    const transport = over(engine, sent);

    const reads = [getActivities(transport), getActivities(transport), getActivities(transport)];
    await vi.advanceTimersByTimeAsync(0);
    calls[0]?.resolve(session("sess_first"));
    await Promise.all(reads);

    expect(mint).toHaveBeenCalledTimes(1);
    expect([0, 1, 2].map((index) => tokenSent(sent, index))).toEqual([
      "sess_first",
      "sess_first",
      "sess_first",
    ]);
  });

  it("reads the token a source holds without waiting or subscribing", async () => {
    const source: SessionTokenSource = {
      getSnapshot: () => ({ error: undefined, isLoading: false, token: "sess_held" }),
      subscribe: vi.fn(() => () => {}),
    };
    const sent = answering();

    await getActivities(over(source, sent));

    expect(tokenSent(sent, 0)).toBe("sess_held");
    expect(source.subscribe).not.toHaveBeenCalled();
  });

  it("sends the key alone at once where the source holds no token and starts no mint", async () => {
    // A signed-out page: the engine is disabled, so nothing is minted and nothing is waited for.
    const { mint } = deferredMint();
    const engine = new SessionTokenEngine({ enabled: false, mint });
    const sent = answering();

    const call = getActivities(over(engine, sent));
    await vi.advanceTimersByTimeAsync(0);

    expect(await soFar(call)).not.toBe("pending");
    expect(tokenSent(sent, 0)).toBeNull();
    expect(mint).not.toHaveBeenCalled();
  });

  it("refuses an operation that requires a session once the mint it waited for fails, naming the mint's error as the cause", async () => {
    const { calls, mint } = deferredMint();
    const engine = new SessionTokenEngine({ mint });
    const sent = answering();
    const client = new Mountaya({
      baseUrls: { data: "https://data.test" },
      credential: { publishableKey: "pk_1", sessionToken: engine },
      fetch: sent,
    });

    // The Data API hashes its document before the request, on the runtime's own crypto, which
    // the fake clock does not drive.
    vi.useRealTimers();
    const call = client.data.geocode({ query: "Chamonix" }).catch((error: unknown) => error);
    await vi.waitFor(() => {
      expect(mint).toHaveBeenCalled();
    });
    const failure = new Error("the session endpoint answered 500");
    calls[0]?.reject(failure);

    const error = await call;
    expect(error).toBeInstanceOf(MountayaConfigurationError);
    expect(String(error)).toMatch(/requires a session token/);
    expect((error as MountayaConfigurationError).cause).toBe(failure);
    expect(sent).not.toHaveBeenCalled();
  });

  it("sends a read that takes the key alone under the key alone once the mint it waited for fails", async () => {
    const { calls, mint } = deferredMint();
    const engine = new SessionTokenEngine({ mint });
    const sent = answering();

    const call = getActivities(over(engine, sent));
    await vi.advanceTimersByTimeAsync(0);
    calls[0]?.reject(new Error("down"));
    await call;

    expect(tokenSent(sent, 0)).toBeNull();
  });

  it("ends the wait at the call's own signal, with the signal's reason, and lets go of the source", async () => {
    const { mint } = deferredMint();
    const engine = new SessionTokenEngine({ mint });
    const released = vi.fn();
    const subscribe = engine.subscribe.bind(engine);
    vi.spyOn(engine, "subscribe").mockImplementation((listener) => {
      const release = subscribe(listener);

      return () => {
        released();
        release();
      };
    });
    const sent = answering();
    const controller = new AbortController();

    const call = getActivities(over(engine, sent), { signal: controller.signal }).catch(
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(0);
    const reason = new Error("left the page");
    controller.abort(reason);

    expect(await call).toBe(reason);
    expect(sent).not.toHaveBeenCalled();
    // The read's own listener is gone, so nothing holds the engine past the read.
    expect(engine.subscribe).toHaveBeenCalledTimes(1);
    expect(released).toHaveBeenCalledTimes(1);
  });

  it("does not subscribe a source that holds no token and reports none on its way", async () => {
    // What the scope reads and what the request waits for are one rule: a source that says no
    // token is coming is keyed under the key alone, so a read made then is sent under it at once.
    const source: SessionTokenSource = {
      getSnapshot: () => ({ error: undefined, isLoading: false, token: undefined }),
      subscribe: vi.fn(() => () => {}),
    };
    const sent = answering();

    await getActivities(over(source, sent));

    expect(source.subscribe).not.toHaveBeenCalled();
    expect(tokenSent(sent, 0)).toBeNull();
  });

  it("refuses a call its own configuration cannot make before it waits for the mint", async () => {
    // A mint that never answers would otherwise hide the refusal behind the wait's timeout.
    const { mint } = deferredMint();
    const engine = new SessionTokenEngine({ mint });
    const sent = answering();
    const transport = over(engine, sent);

    const refusals = [
      transport.requestRaw({
        idempotent: true,
        method: "GET",
        operationId: "getActivities",
        path: "/v1/../activities",
        surface: "rest",
      }),
      transport.requestRaw({
        idempotent: true,
        method: "GET",
        operationId: "getActivities",
        path: "/v1/activities",
        retry: { maxRetries: -1 },
        surface: "rest",
      }),
      transport.requestRaw({
        idempotent: false,
        ifMatch: "",
        method: "PATCH",
        operationId: "patchItinerary",
        path: "/v1/itineraries/itin_1",
        surface: "rest",
      }),
    ].map((call) => call.catch((error: unknown) => error));
    await vi.advanceTimersByTimeAsync(0);

    for (const refusal of refusals) {
      expect(await soFar(refusal)).toBeInstanceOf(MountayaConfigurationError);
    }
    expect(mint).not.toHaveBeenCalled();
    expect(sent).not.toHaveBeenCalled();
  });

  it("sends no token an engine held before it was disposed", async () => {
    const { calls, mint } = deferredMint();
    const engine = new SessionTokenEngine({ mint });
    const release = engine.subscribe(() => {});
    calls[0]?.resolve(session("sess_first"));
    await vi.advanceTimersByTimeAsync(0);
    release();
    const sent = answering();

    engine.dispose();
    await getActivities(over(engine, sent));

    expect(tokenSent(sent, 0)).toBeNull();
  });

  it("ends the wait at timeoutMs with a connection error naming the wait", async () => {
    const { mint } = deferredMint();
    const engine = new SessionTokenEngine({ mint });
    const sent = answering();

    const call = getActivities(over(engine, sent, { timeoutMs: 50 })).catch(
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(50);

    const error = await call;
    expect(error).toBeInstanceOf(MountayaConnectionError);
    expect(String(error)).toMatch(/getActivities: no session token within 50 ms/);
    expect(sent).not.toHaveBeenCalled();
  });

  it("sends a call acting as a member once the wait ends, under a token naming a user", async () => {
    const { calls, mint } = deferredMint();
    const engine = new SessionTokenEngine({ mint });
    const sent = answering();

    const call = getMyOrganizations(over(engine, sent));
    await vi.advanceTimersByTimeAsync(0);
    calls[0]?.resolve(session("sess_first", "usr_1"));
    await call;

    const headers = new Headers(sent.mock.calls[0]?.[1]?.headers);
    expect(headers.get("X-Session-Token")).toBe("sess_first");
    // The token names the user; no header does.
    expect(headers.get("X-User-Id")).toBeNull();
  });

  it("refuses a call acting as a member once the wait ends with a token minted without user_id", async () => {
    // The user arrives with the token, so the refusal waits for the mint rather than guessing.
    const { calls, mint } = deferredMint();
    const engine = new SessionTokenEngine({ mint });
    const sent = answering();

    const call = getMyOrganizations(over(engine, sent)).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    expect(await soFar(call)).toBe("pending");
    calls[0]?.resolve(session("sess_first", null));

    const error = await call;
    expect(error).toBeInstanceOf(MountayaConfigurationError);
    expect(String(error)).toMatch(
      /getMyOrganizations acts as the user its session token was minted for/,
    );
    expect(sent).not.toHaveBeenCalled();
  });

  it("projects the token the source holds to a map", async () => {
    const { calls, mint } = deferredMint();
    const engine = new SessionTokenEngine({ mint });
    const release = engine.subscribe(() => {});
    const transport = over(engine, answering());

    expect(transport.mapCredential).toEqual({ publishableKey: "pk_1" });
    calls[0]?.resolve(session("sess_first"));
    await vi.advanceTimersByTimeAsync(0);
    expect(transport.mapCredential).toEqual({ publishableKey: "pk_1", sessionToken: "sess_first" });
    release();
  });
});

describe("MountayaTransport.credentialScope over a session", () => {
  const scopeOf = (sessionToken: ConstructorParameters<typeof Mountaya>[0]["credential"]) =>
    new MountayaTransport({ credential: sessionToken }).credentialScope;

  it("keys a token held as a string by the token, since the client is not told whom it names", () => {
    // An answer read under the key alone (a server prefetch, a failed mint, a sign-out) is the
    // anonymous projection, and it is never served to a reader holding a session.
    const keyAlone = scopeOf({ publishableKey: "pk_1" });
    const withSession = scopeOf({ publishableKey: "pk_1", sessionToken: "sess_1" });

    expect(withSession).not.toBe(keyAlone);
    expect(scopeOf({ publishableKey: "pk_1", sessionToken: "sess_2" })).not.toBe(withSession);
  });

  it("keys a token held as a function by its presence, since its value rotates", () => {
    const token: { current: string | undefined } = { current: undefined };
    const transport = new MountayaTransport({
      credential: { publishableKey: "pk_1", sessionToken: () => token.current },
    });
    const before = transport.credentialScope;
    token.current = "sess_1";
    const during = transport.credentialScope;
    token.current = "sess_2";

    expect(before).toBe(scopeOf({ publishableKey: "pk_1" }));
    expect(during).not.toBe(before);
    expect(transport.credentialScope).toBe(during);
    expect(during).not.toContain("sess_");
  });

  it("keys a source by the user its token names, and apart from every person where it names none", async () => {
    const minted = (user: string | null | undefined): SessionTokenSource => ({
      getSnapshot: () => ({ error: undefined, isLoading: false, token: "sess_1", userId: user }),
      subscribe: () => () => {},
    });
    const one = scopeOf({ publishableKey: "pk_1", sessionToken: minted("usr_1") });
    const other = scopeOf({ publishableKey: "pk_1", sessionToken: minted("usr_2") });
    const nobody = scopeOf({ publishableKey: "pk_1", sessionToken: minted(null) });
    const untold = scopeOf({ publishableKey: "pk_1", sessionToken: minted(undefined) });

    expect(new Set([one, other, nobody, untold]).size).toBe(4);
    expect(one).toContain("usr_1");
    expect(nobody).not.toBe(scopeOf({ publishableKey: "pk_1" }));
  });

  it("tells a subscriber each time the scope moves, and only then", async () => {
    const { calls, mint } = deferredMint();
    const engine = new SessionTokenEngine({ mint });
    const transport = new MountayaTransport({
      credential: { publishableKey: "pk_1", sessionToken: engine },
    });
    const moved = vi.fn();

    const release = transport.subscribeCredentialScope(moved);
    const pending = transport.credentialScope;
    calls[0]?.resolve(session("sess_first", "usr_1"));
    await vi.advanceTimersByTimeAsync(0);

    expect(moved).toHaveBeenCalledTimes(1);
    expect(transport.credentialScope).not.toBe(pending);
    expect(transport.actsAsMember).toBe(true);

    // A refresh for the same person moves nothing.
    engine.refresh();
    calls[1]?.resolve(session("sess_second", "usr_1"));
    await vi.advanceTimersByTimeAsync(0);
    expect(moved).toHaveBeenCalledTimes(1);

    // A mint for nobody does.
    engine.refresh();
    calls[2]?.resolve(session("sess_third", null));
    await vi.advanceTimersByTimeAsync(0);
    expect(moved).toHaveBeenCalledTimes(2);
    expect(transport.actsAsMember).toBe(false);

    release();
    engine.dispose();
  });

  it("subscribes to nothing where the credential holds no source", () => {
    const transport = new MountayaTransport({
      credential: { publishableKey: "pk_1", sessionToken: "sess_1" },
    });
    const moved = vi.fn();

    transport.subscribeCredentialScope(moved)();
    expect(moved).not.toHaveBeenCalled();
  });

  it("marks a source with a mint out as a session, since a read made then waits for its token", async () => {
    const { calls, mint } = deferredMint();
    const engine = new SessionTokenEngine({ mint });
    const release = engine.subscribe(() => {});
    const transport = new MountayaTransport({
      credential: { publishableKey: "pk_1", sessionToken: engine },
    });
    const withSession = scopeOf({ publishableKey: "pk_1", sessionToken: () => "sess_1" });

    expect(transport.credentialScope).toBe(withSession);
    calls[0]?.resolve(session("sess_first"));
    await vi.advanceTimersByTimeAsync(0);
    expect(transport.credentialScope).toBe(`${withSession} user:usr_1`);
    release();
  });

  it("marks an engine nobody holds yet as a session, and the read keyed under it carries one", async () => {
    // A child's read is keyed in a render before its parent's subscribe, and runs in an effect
    // before it too: the read starts the mint and waits for it, so the answer it lands is the
    // session's and the scope it is keyed under says so before and after.
    const { calls, mint } = deferredMint();
    const engine = new SessionTokenEngine({ mint });
    const sent = answering();
    const transport = over(engine, sent);
    const withSession = scopeOf({ publishableKey: "pk_1", sessionToken: () => "sess_1" });

    const before = transport.credentialScope;
    const call = getActivities(transport);
    await vi.advanceTimersByTimeAsync(0);
    calls[0]?.resolve(session("sess_first"));
    await call;

    expect(tokenSent(sent, 0)).toBe("sess_first");
    // A session before the mint answers, and that session's user once it has.
    expect(before).toBe(withSession);
    expect(transport.credentialScope).toBe(`${withSession} user:usr_1`);
  });

  it("drops the mark while a held engine waits to retry a mint that failed, as a read made then sends the key alone", async () => {
    const { calls, mint } = deferredMint();
    const engine = new SessionTokenEngine({ mint });
    const release = engine.subscribe(() => {});
    calls[0]?.reject(new Error("down"));
    await vi.advanceTimersByTimeAsync(0);
    const sent = answering();
    const transport = over(engine, sent);

    expect(transport.credentialScope).toBe(scopeOf({ publishableKey: "pk_1" }));
    const call = getActivities(transport);
    await vi.advanceTimersByTimeAsync(0);
    expect(await soFar(call)).not.toBe("pending");
    expect(tokenSent(sent, 0)).toBeNull();
    release();
  });

  it("drops the mark once a source is disabled", () => {
    const engine = new SessionTokenEngine({ enabled: false, mint: deferredMint().mint });

    expect(
      new MountayaTransport({ credential: { publishableKey: "pk_1", sessionToken: engine } })
        .credentialScope,
    ).toBe(scopeOf({ publishableKey: "pk_1" }));
  });
});

describe("MountayaTransport.credentialScopePending", () => {
  /** A source whose snapshot the test sets, telling its subscribers at each set. */
  const settable = (initial: ReturnType<SessionTokenSource["getSnapshot"]>) => {
    let snapshot = initial;
    const listeners = new Set<() => void>();
    const source: SessionTokenSource = {
      getSnapshot: () => snapshot,
      subscribe: (listener) => {
        listeners.add(listener);

        return () => listeners.delete(listener);
      },
    };

    return {
      set: (next: ReturnType<SessionTokenSource["getSnapshot"]>) => {
        snapshot = next;
        for (const listener of listeners) {
          listener();
        }
      },
      source,
    };
  };

  it("holds from a source's construction until its first token lands, which settles the scope", async () => {
    // The window a page opens in: who the session acts as is told by the token on its way, so
    // the scope is still to be refined, and a read keyed then would be keyed again once it lands.
    const { calls, mint } = deferredMint();
    const engine = new SessionTokenEngine({ mint });
    const release = engine.subscribe(() => {});
    const transport = over(engine, answering());
    const before = transport.credentialScope;

    expect(transport.credentialScopePending).toBe(true);
    calls[0]?.resolve(session("sess_first", "usr_1"));
    await vi.advanceTimersByTimeAsync(0);

    expect(transport.credentialScopePending).toBe(false);
    expect(transport.credentialScope).not.toBe(before);
    release();
    engine.dispose();
  });

  it("stays settled across a refresh for the same person, the token held while the mint is out", async () => {
    const { calls, mint } = deferredMint();
    const engine = new SessionTokenEngine({ mint });
    const release = engine.subscribe(() => {});
    const transport = over(engine, answering());
    calls[0]?.resolve(session("sess_first", "usr_1"));
    await vi.advanceTimersByTimeAsync(0);

    engine.refresh();
    expect(transport.credentialScopePending).toBe(false);
    calls[1]?.resolve(session("sess_second", "usr_1"));
    await vi.advanceTimersByTimeAsync(0);
    expect(transport.credentialScopePending).toBe(false);
    release();
    engine.dispose();
  });

  it("is never pending where nothing is on its way", async () => {
    // A failed mint, a disabled source, and every credential that holds no source: a request
    // made now waits for nothing, so the scope is already what the request is sent under.
    const { calls, mint } = deferredMint();
    const failed = new SessionTokenEngine({ mint });
    const release = failed.subscribe(() => {});
    calls[0]?.reject(new Error("down"));
    await vi.advanceTimersByTimeAsync(0);
    const disabled = new SessionTokenEngine({ enabled: false, mint: deferredMint().mint });
    const pendingOf = (credential: ConstructorParameters<typeof Mountaya>[0]["credential"]) =>
      new MountayaTransport({ credential }).credentialScopePending;

    expect(pendingOf({ publishableKey: "pk_1", sessionToken: failed })).toBe(false);
    expect(pendingOf({ publishableKey: "pk_1", sessionToken: disabled })).toBe(false);
    expect(pendingOf({ publishableKey: "pk_1", sessionToken: "sess_1" })).toBe(false);
    expect(pendingOf({ publishableKey: "pk_1", sessionToken: () => undefined })).toBe(false);
    expect(pendingOf({ publishableKey: "pk_1" })).toBe(false);
    expect(pendingOf({ shareToken: "share_1" })).toBe(false);
    expect(pendingOf({ cookie: true })).toBe(false);
    release();
    failed.dispose();
  });

  it("tells a subscriber when it settles under a source that does not tell the client whom its token names, though the scope stays", () => {
    // A source of the caller's own may report a token and no user: the scope names the session's
    // presence before and after, and a cache holding its reads is still told it may read now.
    const { set, source } = settable({ error: undefined, isLoading: true, token: undefined });
    const transport = new MountayaTransport({
      credential: { publishableKey: "pk_1", sessionToken: source },
    });
    const moved = vi.fn();
    const release = transport.subscribeCredentialScope(moved);
    const before = transport.credentialScope;

    set({ error: undefined, isLoading: false, token: "sess_1" });

    expect(transport.credentialScope).toBe(before);
    expect(transport.credentialScopePending).toBe(false);
    expect(moved).toHaveBeenCalledTimes(1);

    // The same answer again moves neither, and tells nobody.
    set({ error: undefined, isLoading: false, token: "sess_2" });
    expect(moved).toHaveBeenCalledTimes(1);
    release();
  });

  it("holds again while the next person's first token is out after a sign-out", () => {
    const { set, source } = settable({
      error: undefined,
      isLoading: false,
      token: "sess_a",
      userId: "usr_a",
    });
    const transport = new MountayaTransport({
      credential: { publishableKey: "pk_1", sessionToken: source },
    });
    const moved = vi.fn();
    const release = transport.subscribeCredentialScope(moved);
    const first = transport.credentialScope;

    // The sign-out: no token, nothing on its way, the key alone.
    set({ error: undefined, isLoading: false, token: undefined, userId: undefined });
    const signedOut = transport.credentialScope;
    expect(transport.credentialScopePending).toBe(false);

    // The next person's mint is out.
    set({ error: undefined, isLoading: true, token: undefined, userId: undefined });
    expect(transport.credentialScopePending).toBe(true);

    set({ error: undefined, isLoading: false, token: "sess_b", userId: "usr_b" });
    expect(transport.credentialScopePending).toBe(false);
    expect(new Set([first, signedOut, transport.credentialScope]).size).toBe(3);
    expect(moved).toHaveBeenCalledTimes(3);
    release();
  });
});

describe("credential.sessionToken as a source, at construction", () => {
  it("accepts a SessionTokenEngine", () => {
    const engine = new SessionTokenEngine({ mint: deferredMint().mint });

    expect(
      () => new Mountaya({ credential: { publishableKey: "pk_1", sessionToken: engine } }),
    ).not.toThrow();
  });

  it.each([
    ["an object that states neither member", {}, "credential.sessionToken is an object"],
    [
      "a getSnapshot that is no function",
      { getSnapshot: 1, subscribe: () => () => {} },
      "credential.sessionToken.getSnapshot is a number",
    ],
    [
      "a source missing its subscribe",
      { getSnapshot: () => ({ error: undefined, isLoading: false, token: undefined }) },
      "credential.sessionToken.subscribe is undefined",
    ],
  ])("refuses %s, naming the member and what a session token takes", (_, value, named) => {
    // Typed as a source to reach the runtime check a JavaScript caller meets.
    const notASource: unknown = value;
    const construct = () =>
      new Mountaya({
        credential: { publishableKey: "pk_1", sessionToken: notASource as SessionTokenSource },
      });

    expect(construct).toThrow(MountayaConfigurationError);
    expect(construct).toThrow(`${named}; `);
    expect(construct).toThrow(/SessionTokenEngine/);
  });

  it("refuses a token a source answers without the sess_ prefix, at the read, before anything is sent", async () => {
    const source: SessionTokenSource = {
      getSnapshot: () => ({ error: undefined, isLoading: false, token: "pk_pasted" }),
      subscribe: () => () => {},
    };
    const sent = answering();

    await expect(getActivities(over(source, sent))).rejects.toThrow(/must start with "sess_"/);
    expect(sent).not.toHaveBeenCalled();
  });
});
