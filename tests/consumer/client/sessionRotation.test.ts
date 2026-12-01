/**
 * The session-token engine and the transport, wired the way a consumer wires them.
 *
 * `SessionTokenEngine`'s own suite drives the machine (the generation counter, the chained
 * timer, the doubling backoff) and the conformance fixtures drive the arithmetic underneath it.
 * Neither can state the property a consumer depends on, because it spans two published things:
 * the token the engine mints has to be the token the next request carries, and it has to stop
 * being carried when the engine says the session is over.
 *
 * The published wiring is one line, and this file holds it to its promise: a client whose
 * credential holds `sessionToken: () => engine.getSnapshot().token`, built once and kept for the
 * page's life. `@mountaya/client-react`'s `getToken` is the same function behind a hook, and a
 * Node process, a worker or a second framework's binding writes this line itself. A defect here
 * is a rotation that happens in the snapshot and never on the wire: every request keeps
 * authenticating with the token minted at page load, and the first sign of it is a burst of 401s
 * some minutes in.
 *
 * Rotation is driven through `refresh` rather than by advancing a clock, and that is a
 * constraint rather than a shortcut: these requests go over a real socket, and a fake timer
 * stops the runtime's own timers too, so a suite that faked the schedule would hang on the first
 * fetch instead of proving anything. WHEN the next mint is due belongs to the engine's suite and
 * to the conformance fixtures; what this file owns is where the token it produced ends up.
 *
 * The last test is the pairing that makes the others safe. `credentialScope` marks whether a
 * session is present and leaves the token's value out, so a rotation must NOT partition a query
 * cache: if it did, every refresh would evict everything to distinguish a credential from itself.
 */

import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { Mountaya, MountayaConfigurationError, SessionTokenEngine } from "@mountaya/client";
import { MountayaAdmin } from "@mountaya/client/admin";

import { ok } from "./scripts.js";
import { always, type ScriptedServer, startScriptedServer } from "./server.js";

/** Five minutes, which is what the contract says a session lives. */
const LIFETIME_MS = 5 * 60_000;

/** A minted session, with a real lifetime so nothing here lands on the spent-token path. */
const session = (token: string) => ({
  expires_at: new Date(Date.now() + LIFETIME_MS),
  user_id: null,
  token,
});

/**
 * committed waits until the engine's snapshot carries `token` (`undefined` once it has cleared
 * one). The client reads the snapshot at each request, so by then the next request goes out
 * under it.
 */
const committed = (engine: SessionTokenEngine, token: string | undefined): Promise<void> =>
  vi.waitFor(() => {
    expect(engine.getSnapshot().token).toBe(token);
  });

/**
 * drained waits one turn of the event loop, for a check that something does NOT happen.
 *
 * An absence has no moment to wait for, so the check gives an asynchronous start one turn to
 * show itself instead. A turn is enough here because `counting`'s mint resolves at once: a mint
 * that started would have landed by the end of it.
 */
const drained = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/**
 * A consumer's own wiring: one client whose credential asks the engine for the token at each
 * request, and one subscription, which is what keeps the engine minting.
 */
const bind = (engine: SessionTokenEngine, baseUrl: string) => {
  const client = new Mountaya({
    baseUrls: { rest: baseUrl },
    credential: {
      publishableKey: "pk_test_rotate",
      sessionToken: () => engine.getSnapshot().token,
    },
  });
  const unsubscribe = engine.subscribe(() => undefined);

  return { client, unsubscribe };
};

/** An engine whose every mint hands back a token nobody has seen before. */
const counting = () => {
  let minted = 0;

  return {
    engine: new SessionTokenEngine({
      mint: () => {
        minted += 1;

        return Promise.resolve(session(`sess_${String(minted)}`));
      },
    }),
    mints: () => minted,
  };
};

let server: ScriptedServer;

beforeEach(async () => {
  server = await startScriptedServer(always(ok({ itineraries: [] })));
});

afterEach(async () => {
  await server.close();
});

/** The session token the platform saw on each request, in arrival order. */
const tokensSeen = (): ReadonlyArray<string | undefined> =>
  server.requests.map((request) => request.headers["x-session-token"]);

test("a token the engine mints reaches the wire, and a refresh replaces it there, on one client", async () => {
  const { engine } = counting();
  const { client, unsubscribe } = bind(engine, server.baseUrl);

  try {
    await client.studio.itineraries.getItineraries();

    await committed(engine, "sess_1");
    await client.studio.itineraries.getItineraries();

    engine.refresh();
    await committed(engine, "sess_2");
    await client.studio.itineraries.getItineraries();

    // Three requests from one client: one before the first mint landed, one under it, one under
    // its replacement. A credential that copied the token would send `sess_1` for the life of
    // the page and start collecting 401s the moment the platform stopped accepting it, and the
    // snapshot beside it would look perfect the whole time.
    expect(tokensSeen()).toEqual([undefined, "sess_1", "sess_2"]);
  } finally {
    unsubscribe();
    engine.dispose();
  }
});

test("an operation that requires a session is refused before the first mint, and sent once it lands", async () => {
  const { engine } = counting();
  const { client, unsubscribe } = bind(engine, server.baseUrl);

  try {
    // The function answers undefined until the mint lands, and the client refuses locally what
    // the platform would answer with a 401, as a client built with no token does.
    const early = await new MountayaAdmin(client).organizations
      .getOrganizationAiProviderConfig({ organization_id: "org_1" })
      .catch((error: unknown) => error);

    expect(early).toBeInstanceOf(MountayaConfigurationError);
    expect(server.requests).toHaveLength(0);

    await committed(engine, "sess_1");
    await new MountayaAdmin(client).organizations.getOrganizationAiProviderConfig({
      organization_id: "org_1",
    });

    expect(tokensSeen()).toEqual(["sess_1"]);
  } finally {
    unsubscribe();
    engine.dispose();
  }
});

test("disabling the engine takes the token off the wire, so a signed-out consumer stops authenticating as the signed-in one", async () => {
  const { engine } = counting();
  const { client, unsubscribe } = bind(engine, server.baseUrl);

  try {
    await committed(engine, "sess_1");
    await client.studio.itineraries.getItineraries();

    engine.setEnabled(false);
    await committed(engine, undefined);
    await client.studio.itineraries.getItineraries();

    // The key alone on the second request. The snapshot returning to its pre-mint shape is
    // only half the rule: what matters is that the credential reading it stops carrying the
    // token, because the snapshot is not what the platform reads.
    expect(tokensSeen()).toEqual(["sess_1", undefined]);
    expect(engine.getSnapshot()).toEqual({
      error: undefined,
      expiresAt: undefined,
      isLoading: false,
      token: undefined,
    });
  } finally {
    unsubscribe();
    engine.dispose();
  }
});

test("a disposed engine mints nothing more, and the client holding it sends the key alone", async () => {
  const { engine, mints } = counting();
  const { client, unsubscribe } = bind(engine, server.baseUrl);

  await committed(engine, "sess_1");
  engine.dispose();

  // `dispose` is the latch for an owner that is not a component: a refresh asked for after it
  // starts nothing, and neither does a subscriber arriving afterwards. That is the difference
  // from dropping the last listener, which is a pause the next subscriber resumes.
  engine.refresh();
  const late = engine.subscribe(() => undefined);
  await drained();

  // And the client the consumer already holds sends no token the engine handed out before: a
  // disposed engine clears its snapshot, so a session it no longer refreshes never outlives it.
  await client.studio.itineraries.getItineraries();

  expect(mints()).toBe(1);
  expect(tokensSeen()).toEqual([undefined]);

  late();
  unsubscribe();
});

test("a rotation leaves the client and its credential scope untouched, so a refresh evicts nothing from a cache keyed on either", async () => {
  const { engine } = counting();
  const { client, unsubscribe } = bind(engine, server.baseUrl);

  try {
    await committed(engine, "sess_1");
    const beforeRefresh = client.transport.credentialScope;
    const firstToken = client.transport.mapCredential.sessionToken;

    engine.refresh();
    await committed(engine, "sess_2");
    const afterRefresh = client.transport.credentialScope;
    const secondToken = client.transport.mapCredential.sessionToken;

    // The token moved and the scope did not, and both halves matter. `mapCredential` projects
    // the session token because a map has to authenticate with the current one; the cache key
    // marks only that a session is present, because folding the value in would evict every entry
    // on every refresh, a whole application's worth of reads thrown away to distinguish a
    // credential from itself. The client is the one the consumer built, so nothing keyed on its
    // identity moves either.
    expect(firstToken).toBe("sess_1");
    expect(secondToken).toBe("sess_2");
    expect(afterRefresh).toBe(beforeRefresh);
    expect(afterRefresh).toBe("key:pk_test_rotate session");
  } finally {
    unsubscribe();
    engine.dispose();
  }
});
