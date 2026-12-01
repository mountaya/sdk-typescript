// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { MantineProvider, Menu, useComputedColorScheme } from "@mantine/core";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { Component, type ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import {
  Mountaya,
  MountayaConfigurationError,
  type PublishableCredential,
  type SessionTokenSource,
} from "@mountaya/client";
import { MountayaProvider, useMountaya } from "@mountaya/client-react";
import { useMountayaStrings } from "@mountaya/elements-react";
import {
  createStaticViewer,
  defaultStudioConfig,
  memoryStudioPersistence,
  type ToolCapability,
  type ToolResult,
} from "@mountaya/studio";
import { createIntlFormatters } from "@mountaya/studio/seams";

import { StudioControls } from "../../controls/components/StudioControls.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioEntitlement } from "../../headless/hooks/useStudioEntitlement.js";
import { useCopilotAvailability } from "../../headless/providers/copilot.js";
import { useStudioNotify } from "../../headless/providers/notify.js";
import { useStudioOrganizations } from "../../headless/providers/organizations.js";
import {
  useCapability,
  useStudioFormatters,
  useStudioLanguages,
} from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import type { StudioHostDataConfig } from "../../rules/studioConfig.js";
import { STUDIO_PORTAL_CLASS } from "../../theme/rules/mountayaStudioTheme.js";

/**
 * The two providers `MountayaStudioHost` MOUNTS, and the rule they both follow: state it and the
 * host mounts it, omit it and the host inherits one.
 *
 * The rest of this package's suites stub `@mountaya/client-react` wholesale, which is right for
 * them: they are about what the host does with a client, not about where it came from. This one
 * is about where it came from, so the provider, the two reader hooks and the nullable probe are
 * all REAL here, and only the two queries the host fires are stubbed, because a real query would
 * put a transport between the assertion and its subject.
 */
vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useActivities: () => ({ data: undefined }),
  useItinerary: () => ({ data: undefined }),
}));

vi.mock("../../cache/hooks/useStudioCache.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../cache/hooks/useStudioCache.js")>()),
  useStudioCache: () => ({ get: () => undefined, invalidate: () => {}, set: () => {} }),
}));

const { MountayaStudioHost } = await import("./MountayaStudioHost.js");

/** The studio's own sheet, read from source: the rules a provided studio paints its root with. */
const STUDIO_SHEET = join(import.meta.dirname, "..", "..", "styles.css");

// The vitest config leaves `globals` off, so cleanup is registered explicitly.
afterEach(cleanup);

/**
 * tokenFor lays a session token out as the API mints one: `sess_`, the payload as unpadded
 * base64url JSON, a `.` and a signature, which nothing on this side reads.
 */
const tokenFor = (payload: Readonly<Record<string, unknown>>): string =>
  `sess_${Buffer.from(JSON.stringify(payload)).toString("base64url")}.test-signature`;

/** A token minted for the studio's own surface, as every studio host runs on. */
const STUDIO_TOKEN = tokenFor({ surface: "studio-embedded" });

/**
 * A fresh client, compared by IDENTITY below: the class exposes nothing a probe could name. It
 * carries a session token minted for `studio-embedded` beside its key, as the client of a studio
 * that writes does.
 */
const aClient = (): Mountaya =>
  new Mountaya({
    credential: { publishableKey: "pk_test_0123456789abcdef", sessionToken: STUDIO_TOKEN },
  });

/** A client given a publishable key and no session token: one that reaches no write. */
const aKeyAlone = (): Mountaya =>
  new Mountaya({ credential: { publishableKey: "pk_test_0123456789abcdef" } });

/** A client given a share token, as Mountaya's share page is: one that reaches no write. */
const aShareToken = (): Mountaya =>
  new Mountaya({ credential: { shareToken: "share_test_0123456789abcdef" } });

/** A co-pilot seam that offers the co-pilot everywhere, for the cases that state one. */
const offeredCopilot = () => ({
  availability: {
    canConfigure: false,
    configured: true,
    loading: false,
    notConfigured: false,
    writable: true,
  },
  modelLine: null,
  setupAction: null,
  withheldNotice: null,
});

/** What the tree beneath the host actually resolved, captured rather than rendered. */
const seen: { cache: QueryClient | null; client: Mountaya | null } = { cache: null, client: null };

/** ClientProbe reports which client and which query cache the tree beneath the host resolves. */
const ClientProbe = () => {
  seen.client = useMountaya();
  seen.cache = useQueryClient();

  return null;
};

afterEach(() => {
  seen.cache = null;
  seen.client = null;
});

const SECTIONS = ["actions"] as const;

/** StringsProbe reads one word from each of the two bundles the host mounts a provider for. */
const StringsProbe = () => {
  const studio = useStudioScopedStrings(SECTIONS);
  const elements = useMountayaStrings();

  return (
    <>
      <span data-testid="studio-word">{studio.actions.cancel}</span>
      <span data-testid="element-word">{elements.controls.zoomIn}</span>
    </>
  );
};

/** SeamProbe reads the seams whose absence is a behaviour rather than a throw. */
const SeamProbe = () => {
  const notify = useStudioNotify();
  const availability = useCopilotAvailability("org-1");
  const organizations = useStudioOrganizations();
  const languages = useStudioLanguages();

  return (
    <>
      <span data-testid="notify">{typeof notify.success}</span>
      <span data-testid="copilot">{String(availability.configured)}</span>
      <span data-testid="orgs">{String(organizations.writable.options.length)}</span>
      <span data-testid="languages">{languages.map(({ value }) => value).join(",")}</span>
    </>
  );
};

const inMantine = (children: ReactNode) => <MantineProvider env="test">{children}</MantineProvider>;

test("a host given only a client mounts both providers and works alone", () => {
  // The one-component promise, at its narrowest: no `QueryClientProvider`, no
  // `MountayaProvider`, no elements provider around it. A studio that needed three wrappers
  // before it drew anything would make "one component" a thing the README says rather than a
  // thing the package does.
  const client = aClient();
  render(
    inMantine(
      <MountayaStudioHost client={client}>
        <ClientProbe />
      </MountayaStudioHost>,
    ),
  );

  expect(seen.client).toBe(client);
  // A cache exists and is nobody else's, so it is the host's own.
  expect(seen.cache).not.toBeNull();
});

test("a host given nothing inherits the client and the cache above it", () => {
  // The other half of the rule, and the one that makes the host safe to drop into an
  // application that already has both: nothing is mounted twice, so a consumer's own query
  // defaults still apply and their acting user still rides every write.
  const client = aClient();
  const cache = new QueryClient();
  render(
    inMantine(
      <QueryClientProvider client={cache}>
        <MountayaProvider client={client}>
          <MountayaStudioHost>
            <ClientProbe />
          </MountayaStudioHost>
        </MountayaProvider>
      </QueryClientProvider>,
    ),
  );

  expect(seen.client).toBe(client);
  expect(seen.cache).toBe(cache);
});

test("a stated client wins over an inherited one, and the cache is still inherited", () => {
  // State a field and you own it. The two decisions are independent (a consumer embedding a
  // studio that reads a different credential keeps their own cache), which is why they are two
  // props rather than one seam.
  const stated = aClient();
  const cache = new QueryClient();
  render(
    inMantine(
      <QueryClientProvider client={cache}>
        <MountayaProvider client={aClient()}>
          <MountayaStudioHost client={stated}>
            <ClientProbe />
          </MountayaStudioHost>
        </MountayaProvider>
      </QueryClientProvider>,
    ),
  );

  expect(seen.client).toBe(stated);
  expect(seen.cache).toBe(cache);
});

test("a host with no client and none above it refuses at mount, naming both fixes", () => {
  // A cache can be invented and a credential cannot, so this is the one input with no defined
  // absence. Refusing at mount is what keeps it from failing one request at a time, each with a
  // message about a transport rather than about the prop that was never passed.
  expect(() =>
    render(
      inMantine(
        <MountayaStudioHost>
          <ClientProbe />
        </MountayaStudioHost>,
      ),
    ),
  ).toThrow(
    "MountayaStudioHost was mounted with no client. Pass `client`, or mount a " +
      "<MountayaProvider client={yourClient}> above it.",
  );
});

test("a studio that writes under a share token refuses at mount, naming the ways out", () => {
  // Every write acts as a member and pairs a key with a session token minted for that member,
  // so a studio granted the editor over a share token could send none of them: refused once, at
  // mount, rather than at each write a reader makes. A share token's studio is read-only, which
  // the refusal offers, and the share page's host is not held to the studio's own session.
  for (const mountWith of [
    () => <MountayaStudioHost client={aShareToken()}>{null}</MountayaStudioHost>,
    () => (
      <MountayaProvider client={aShareToken()}>
        <MountayaStudioHost data={{ capabilities: ["editor"] }}>{null}</MountayaStudioHost>
      </MountayaProvider>
    ),
  ]) {
    expect(() => render(inMantine(mountWith()))).toThrow(
      /^MountayaStudioHost grants `editor` and writes through the Mountaya API, and its client carries no session token: .*\{ publishableKey, sessionToken \}, the token minted by postSession with surface set to "studio-embedded" and user_id naming the member .*data\.capabilities set to \["embedding", "share"\], or state data\.persistence/,
    );
    cleanup();
  }
});

test.each<[string, () => Mountaya, StudioHostDataConfig]>([
  ["a share token", aShareToken, { capabilities: ["embedding", "share"] }],
  ["a key alone beside the hosted embed", aKeyAlone, { surface: "embedding" }],
])("a co-pilot under %s refuses at mount", (_, client, data) => {
  // A run acts as a member as surely as a write does, so a read-only studio offering one is
  // refused for the same reason.
  expect(() =>
    render(
      inMantine(
        <MountayaStudioHost behavior={{ copilot: offeredCopilot }} client={client()} data={data}>
          {null}
        </MountayaStudioHost>,
      ),
    ),
  ).toThrow(/^MountayaStudioHost states behavior\.copilot, .* or leave behavior\.copilot out\.$/);
});

test.each<[string, StudioHostDataConfig]>([
  ["the whole editor", {}],
  ["a read-only studio", { capabilities: ["embedding", "share"] }],
  [
    "a studio whose writes a persistence of its own keeps",
    { persistence: memoryStudioPersistence() },
  ],
])("%s under a publishable key alone refuses at mount, before anything is sent", (_, data) => {
  // A studio host rendering the Embedded Studio runs on a session token minted for
  // `studio-embedded`, whatever it grants and wherever its writes go: what it would ask under a
  // key alone, its map's tiles among them, is counted as the organization's own clients' requests
  // are. Refused before the gate a write is asked at, so the refusal names the session to mint.
  const fetch = vi.fn<typeof globalThis.fetch>();
  let refusal: unknown;
  try {
    render(
      inMantine(
        <MountayaStudioHost
          client={new Mountaya({ credential: { publishableKey: "pk_test_host" }, fetch })}
          data={data}
        >
          <ClientProbe />
        </MountayaStudioHost>,
      ),
    );
  } catch (error) {
    refusal = error;
  }

  expect(refusal).toBeInstanceOf(MountayaConfigurationError);
  expect(String(refusal)).toContain(
    "MountayaStudioHost runs on a session token minted for `studio-embedded`, and its client carries a publishable key given no session token.",
  );
  expect(String(refusal)).toContain('postSession\'s surface set to "studio-embedded"');
  expect(seen.client).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

test("a publishable key alone stated by the provider above is refused as the host's own client is", () => {
  expect(() =>
    render(
      inMantine(
        <MountayaProvider client={aKeyAlone()}>
          <MountayaStudioHost data={{ capabilities: ["embedding", "share"] }}>
            <ClientProbe />
          </MountayaStudioHost>
        </MountayaProvider>,
      ),
    ),
  ).toThrow("and its client carries a publishable key given no session token.");
});

test.each<[string, () => ReactNode]>([
  [
    "a read-only studio under a share token",
    () => (
      <MountayaStudioHost client={aShareToken()} data={{ capabilities: ["embedding", "share"] }}>
        <ClientProbe />
      </MountayaStudioHost>
    ),
  ],
  [
    "a read-only hosted-embed host under a key alone",
    () => (
      <MountayaStudioHost client={aKeyAlone()} data={{ surface: "embedding" }}>
        <ClientProbe />
      </MountayaStudioHost>
    ),
  ],
  [
    "a studio whose writes a persistence of its own keeps off the API",
    () => (
      <MountayaStudioHost client={aClient()} data={{ persistence: memoryStudioPersistence() }}>
        <ClientProbe />
      </MountayaStudioHost>
    ),
  ],
  [
    "a studio under the browser's own session",
    () => (
      <MountayaStudioHost client={new Mountaya({ credential: { cookie: true } })}>
        <ClientProbe />
      </MountayaStudioHost>
    ),
  ],
  [
    "a studio that writes under a session a function answers, before it answers one",
    () => (
      <MountayaStudioHost
        client={
          new Mountaya({
            credential: {
              publishableKey: "pk_test_0123456789abcdef",
              sessionToken: () => undefined,
            },
          })
        }
      >
        <ClientProbe />
      </MountayaStudioHost>
    ),
  ],
])("mounts %s", (_what, tree) => {
  // What can work is not refused: a share token reaches every read its link shares, a key alone
  // every read the hosted embed makes, a stated persistence keeps the writes off the API, and a
  // session on its way is waited for by each request rather than judged at mount.
  render(inMantine(tree()));

  expect(seen.client).not.toBeNull();
});

/**
 * A session a case mints anew: the token and the user it was minted for, `null` for none. Each
 * mint tells the client, whose scope follows.
 */
const sessionOf = (initial: string | null) => {
  let userId = initial;
  const listeners = new Set<() => void>();
  const source: SessionTokenSource = {
    getSnapshot: () => ({
      error: undefined,
      isLoading: false,
      token: tokenFor({ surface: "studio-embedded", user_id: userId }),
      userId,
    }),
    subscribe: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };

  return {
    client: new Mountaya({
      credential: { publishableKey: "pk_test_0123456789abcdef", sessionToken: source },
    }),
    mint: (next: string | null) => {
      userId = next;
      for (const listener of [...listeners]) listener();
    },
  };
};

/** GrantProbe renders the two member grants the tree beneath the host holds. */
const GrantProbe = () => (
  <>
    <span data-testid="editor">{String(useCapability("editor"))}</span>
    <span data-testid="authenticated">{String(useCapability("authenticated"))}</span>
    <span data-testid="embedding">{String(useCapability("embedding"))}</span>
  </>
);

/** The grants the probe last rendered, by name. */
const grantsShown = () => ({
  authenticated: screen.getByTestId("authenticated").textContent,
  editor: screen.getByTestId("editor").textContent,
  embedding: screen.getByTestId("embedding").textContent,
});

test("a session minted without user_id holds the studio read-only, whatever it grants", () => {
  // Every write and every member read acts as the user the token names, and the client refuses
  // each of them under a token minted without `user_id`: the studio offers what it can still do,
  // the reads.
  const { client } = sessionOf(null);
  render(
    inMantine(
      <MountayaStudioHost client={client}>
        <GrantProbe />
      </MountayaStudioHost>,
    ),
  );

  expect(grantsShown()).toEqual({ authenticated: "false", editor: "false", embedding: "true" });
});

test("a session minted for a user keeps every grant the host states", () => {
  const { client } = sessionOf("user-1");
  render(
    inMantine(
      <MountayaStudioHost client={client}>
        <GrantProbe />
      </MountayaStudioHost>,
    ),
  );

  expect(grantsShown()).toEqual({ authenticated: "true", editor: "true", embedding: "true" });
});

test("a mint for a user hands the grants back in the render that follows it", () => {
  const session = sessionOf(null);
  render(
    inMantine(
      <MountayaStudioHost client={session.client}>
        <GrantProbe />
      </MountayaStudioHost>,
    ),
  );
  expect(grantsShown().editor).toBe("false");

  act(() => session.mint("user-1"));

  expect(grantsShown()).toEqual({ authenticated: "true", editor: "true", embedding: "true" });

  act(() => session.mint(null));

  expect(grantsShown().editor).toBe("false");
});

test("a studio whose writes a persistence of its own keeps off the API holds its grants under a session minted without user_id", () => {
  // Its writes need no member: they land where the persistence keeps them.
  const { client } = sessionOf(null);
  render(
    inMantine(
      <MountayaStudioHost client={client} data={{ persistence: memoryStudioPersistence() }}>
        <GrantProbe />
      </MountayaStudioHost>,
    ),
  );

  expect(grantsShown()).toEqual({ authenticated: "true", editor: "true", embedding: "true" });
});

test("a token held as a string keeps every grant: the client is not told whom it names", () => {
  render(
    inMantine(
      <MountayaStudioHost client={aClient()}>
        <GrantProbe />
      </MountayaStudioHost>,
    ),
  );

  expect(grantsShown().editor).toBe("true");
});

/** Mounted renders once the host lets the surfaces beneath it mount. */
const Mounted = () => <span data-testid="mounted">mounted</span>;

/** A client carrying a publishable key and `sessionToken` beside it, answered by `fetch`. */
const clientWith = (
  sessionToken: NonNullable<PublishableCredential["sessionToken"]>,
  fetch: typeof globalThis.fetch = vi.fn<typeof globalThis.fetch>(),
): Mountaya =>
  new Mountaya({
    credential: { publishableKey: "pk_test_0123456789abcdef", sessionToken },
    fetch,
  });

/** The catalog a case hands the host, so the host reads none of its own. */
const noActivities = { activities: [] } as const;

test("a host runs on a token minted for studio-embedded, naming a member or nobody", () => {
  for (const payload of [
    { surface: "studio-embedded", user_id: "user-1" },
    { surface: "studio-embedded" },
  ]) {
    render(
      inMantine(
        <MountayaStudioHost client={clientWith(tokenFor(payload))} data={noActivities}>
          <Mounted />
        </MountayaStudioHost>,
      ),
    );

    expect(screen.getByTestId("mounted").textContent).toBe("mounted");
    cleanup();
  }
});

test("a host refuses a token minted for another surface before the studio sends anything", () => {
  // The API would answer every `studio-embedded` operation under it with a 401 that names no
  // rule, and count the studio's map and Data API requests toward the organization's limits.
  const fetch = vi.fn<typeof globalThis.fetch>();
  for (const [payload, named] of [
    [{ surface: "api", user_id: "user-1" }, "a session token minted for `api`"],
    // A payload naming no surface was minted for `api`, as the API reads it.
    [{ user_id: "user-1" }, "a session token minted for `api`"],
    [{ surface: "mcp" }, "a session token minted for `mcp`"],
  ] as const) {
    let refusal: unknown;
    try {
      render(
        inMantine(
          <MountayaStudioHost client={clientWith(tokenFor(payload), fetch)} data={noActivities}>
            <Mounted />
          </MountayaStudioHost>,
        ),
      );
    } catch (error) {
      refusal = error;
    }

    expect(refusal, named).toBeInstanceOf(MountayaConfigurationError);
    expect(String(refusal)).toContain(
      `MountayaStudioHost runs on a session token minted for \`studio-embedded\`, and its client carries ${named}.`,
    );
    expect(String(refusal)).toContain('postSession\'s surface set to "studio-embedded"');
    cleanup();
  }

  expect(fetch).not.toHaveBeenCalled();
});

test("a host refuses a token whose surface cannot be read off it", () => {
  expect(() =>
    render(
      inMantine(
        <MountayaStudioHost client={clientWith("sess_test_host")} data={noActivities}>
          <Mounted />
        </MountayaStudioHost>,
      ),
    ),
  ).toThrow("a session token whose surface cannot be read off it");
});

test.each<[string, () => Mountaya]>([
  ["a share token", () => new Mountaya({ credential: { shareToken: "share_test_host" } })],
  ["the browser's own session", () => new Mountaya({ credential: { cookie: true } })],
])("a host under %s carries no session token and no key, and is not asked for one", (_, client) => {
  // Mountaya's share page runs on the first, and its web application on the second: neither is
  // the Embedded Studio, and what each asks is recorded under the link or the application.
  render(
    inMantine(
      <MountayaStudioHost client={client()} data={{ ...noActivities, capabilities: ["share"] }}>
        <Mounted />
      </MountayaStudioHost>,
    ),
  );

  expect(screen.getByTestId("mounted").textContent).toBe("mounted");
});

/**
 * firstMint is a session whose first token is on its way until a case lands it, as a
 * `SessionTokenEngine` mounting with the page is.
 */
const firstMint = () => {
  let held: string | undefined;
  const listeners = new Set<() => void>();
  const source: SessionTokenSource = {
    getSnapshot: () => ({
      error: undefined,
      isLoading: held === undefined,
      token: held,
      userId: held === undefined ? undefined : "user-1",
    }),
    subscribe: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };

  return {
    land: (token: string) => {
      held = token;
      for (const listener of [...listeners]) listener();
    },
    source,
  };
};

test("a host mounts nothing beneath while its session's first token is on its way", () => {
  // A read in that window would wait for the token anyway, and the map, which waits for nothing,
  // would draw its first tiles under the key alone.
  const fetch = vi.fn<typeof globalThis.fetch>();
  const session = firstMint();
  render(
    inMantine(
      <MountayaStudioHost client={clientWith(session.source, fetch)} data={noActivities}>
        <Mounted />
      </MountayaStudioHost>,
    ),
  );

  expect(screen.queryByTestId("mounted")).toBeNull();

  act(() => session.land(STUDIO_TOKEN));

  expect(screen.getByTestId("mounted").textContent).toBe("mounted");
  expect(fetch).not.toHaveBeenCalled();
});

/** Caught holds what the host beneath it threw, so a case can read a refusal made on a re-render. */
class Caught extends Component<{ readonly children: ReactNode }, { readonly error: unknown }> {
  override state = { error: undefined };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  override render() {
    return this.state.error === undefined ? this.props.children : String(this.state.error);
  }
}

test("a first token minted for another surface is refused as it lands", () => {
  const reported = vi.spyOn(console, "error").mockImplementation(() => {});
  const session = firstMint();
  const { container } = render(
    inMantine(
      <Caught>
        <MountayaStudioHost client={clientWith(session.source)} data={noActivities}>
          <Mounted />
        </MountayaStudioHost>
      </Caught>,
    ),
  );

  act(() => session.land(tokenFor({ surface: "api", user_id: "user-1" })));

  expect(screen.queryByTestId("mounted")).toBeNull();
  expect(container.textContent).toContain("a session token minted for `api`");
  expect(reported).toHaveBeenCalled();
});

/** What a host serving the hosted embed states, with the catalog handed so it reads none. */
const hostedEmbed = { ...noActivities, surface: "embedding" } as const;

/** A token minted for the application's own clients, naming a member. */
const API_TOKEN = tokenFor({ surface: "api", user_id: "user-1" });

test.each<[string, () => Mountaya]>([
  ["a session minted for `api`", () => clientWith(API_TOKEN)],
  ["a session minted for `mcp`", () => clientWith(tokenFor({ surface: "mcp" }))],
  ["a session whose surface cannot be read off it", () => clientWith("sess_test_host")],
  ["a session minted for `studio-embedded`", () => clientWith(STUDIO_TOKEN)],
  ["a publishable key alone", aKeyAlone],
])("a host rendering the hosted embed runs on %s, reading no session token", (_, client) => {
  // The hosted embed is read-only and the API records it by the origin it is served from, so the
  // host takes whichever session its client carries, or none.
  render(
    inMantine(
      <MountayaStudioHost client={client()} data={hostedEmbed}>
        <Mounted />
      </MountayaStudioHost>,
    ),
  );

  expect(screen.getByTestId("mounted").textContent).toBe("mounted");
});

/** embedOpen holds the dispatch {@link EmbedProbe} reads beneath the host, for a case to call. */
const embedOpen: { dispatch: ReturnType<typeof useStudioDispatch>["dispatch"] | null } = {
  dispatch: null,
};

/** EmbedProbe renders whether the tree beneath the host holds `embed`, and hands out its dispatch. */
const EmbedProbe = () => {
  embedOpen.dispatch = useStudioDispatch().dispatch;

  return <span data-testid="embed">{String(useStudioEntitlement("embed"))}</span>;
};

/** A viewer whose answer grants every entitlement, so what the host withholds is the host's. */
const grantingViewer = () => createStaticViewer({ hasEntitlement: () => true });

test.each<[string, () => Mountaya, boolean]>([
  ["a key with a studio-embedded session, an Embedded Studio, withholds", aClient, false],
  [
    "the browser's own session, as Mountaya's web application carries, keeps",
    () => new Mountaya({ credential: { cookie: true } }),
    true,
  ],
])("%s the embed wizard whatever the viewer answers", async (_, client, offered) => {
  // The wizard's live preview and its camera capture read over Mountaya's web application's own
  // session, which an integrator's page does not hold: beneath a key it would never load.
  render(
    inMantine(
      <MountayaStudioHost client={client()} data={{ ...noActivities, viewer: grantingViewer() }}>
        <EmbedProbe />
      </MountayaStudioHost>,
    ),
  );

  expect(screen.getByTestId("embed").textContent).toBe(String(offered));

  // The verb follows the one answer, so the co-pilot's dispatch is refused as the menu is.
  let opened: ToolResult | undefined;
  await act(async () => {
    opened = await embedOpen.dispatch?.("studio.embed.open", { id: "itin-1", kind: "itinerary" });
  });

  expect(opened?.ok).toBe(offered);
  if (!offered) {
    expect(opened).toMatchObject({ code: "upgrade-required", ok: false });
  }
});

test("an Embedded Studio withholds only the embed wizard, and every other answer is the viewer's", () => {
  const Probe = () => (
    <span data-testid="held">
      {[useStudioEntitlement("embed"), useStudioEntitlement("publish")].join(",")}
    </span>
  );

  render(
    inMantine(
      <MountayaStudioHost client={aClient()} data={{ ...noActivities, viewer: grantingViewer() }}>
        <Probe />
      </MountayaStudioHost>,
    ),
  );

  expect(screen.getByTestId("held").textContent).toBe("false,true");
});

test("the README names the embed wizard only where a host offers it", () => {
  // The test above proves the host withholds the embed wizard from an Embedded Studio, so the
  // paragraph on the host's frame names the full-screen surfaces a frame does open, and the
  // wizard is said to be offered in Mountaya's web application alone.
  const readme = readFileSync(join(import.meta.dirname, "..", "..", "..", "README.md"), "utf8");
  const frame = readme.split("**The host's root is the studio's frame.**")[1]?.split("\n\n")[0];

  expect(frame).toBeDefined();
  expect(frame).toContain("(the waypoint details, the\nvideo wizard)");
  expect(frame).not.toMatch(/embed\s+wizard/);
  expect(readme).toContain("The embed wizard is offered in Mountaya's\nweb application only");
});

/** ShareProbe renders whether the tree beneath the host holds `share`. */
const ShareProbe = () => <span data-testid="share">{String(useCapability("share"))}</span>;

test("a host rendering the hosted embed grants the read-only pair where it states none", () => {
  // A token held as a string keeps every grant a host states (the client is not told whom it
  // names), so what is withheld here is withheld by the product, not by the session.
  render(
    inMantine(
      <MountayaStudioHost client={clientWith(API_TOKEN)} data={hostedEmbed}>
        <GrantProbe />
        <ShareProbe />
      </MountayaStudioHost>,
    ),
  );

  expect(grantsShown()).toEqual({ authenticated: "false", editor: "false", embedding: "true" });
  expect(screen.getByTestId("share").textContent).toBe("true");
});

test.each<[string, readonly ToolCapability[], string]>([
  ["`editor`", ["editor"], "grants `editor`."],
  ["`authenticated`", ["authenticated", "embedding"], "grants `authenticated`."],
  [
    "both",
    ["authenticated", "editor", "embedding", "share"],
    "grants `authenticated` and `editor`.",
  ],
])("a host rendering the hosted embed refuses %s beside it at mount", (_, capabilities, named) => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  let refusal: unknown;
  try {
    render(
      inMantine(
        <MountayaStudioHost
          client={clientWith(API_TOKEN, fetch)}
          data={{ ...hostedEmbed, capabilities }}
        >
          <Mounted />
        </MountayaStudioHost>,
      ),
    );
  } catch (error) {
    refusal = error;
  }

  expect(refusal).toBeInstanceOf(MountayaConfigurationError);
  expect(String(refusal)).toContain(
    `MountayaStudioHost renders the hosted embed (data.surface is "embedding"), which is read-only, and ${named}`,
  );
  expect(String(refusal)).toContain('data.capabilities set to ["embedding", "share"]');
  expect(screen.queryByTestId("mounted")).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

test("a host rendering the hosted embed takes a capability of its own beside the read-only pair", () => {
  // The host's own string gates the host's own surfaces, which are not the studio's to judge.
  render(
    inMantine(
      <MountayaStudioHost
        client={clientWith(API_TOKEN)}
        data={{ ...hostedEmbed, capabilities: ["embedding", "share", "acme-reviews"] }}
      >
        <Mounted />
      </MountayaStudioHost>,
    ),
  );

  expect(screen.getByTestId("mounted").textContent).toBe("mounted");
});

test("a host stating the Embedded Studio refuses a session minted for `api`, as one stating nothing does", () => {
  expect(() =>
    render(
      inMantine(
        <MountayaStudioHost
          client={clientWith(API_TOKEN)}
          data={{ ...noActivities, surface: "studio-embedded" }}
        >
          <Mounted />
        </MountayaStudioHost>,
      ),
    ),
  ).toThrow(MountayaConfigurationError);
});

test("a host nested in one rendering the hosted embed and stating nothing is an Embedded Studio", () => {
  // Each host states its own product: a nested one does not inherit the hosted embed the
  // enclosing host renders, so it refuses the session the enclosing one takes.
  let refusal: unknown;
  try {
    render(
      inMantine(
        <MountayaStudioHost client={clientWith(API_TOKEN)} data={hostedEmbed}>
          <MountayaStudioHost client={clientWith(API_TOKEN)} data={noActivities}>
            <Mounted />
          </MountayaStudioHost>
        </MountayaStudioHost>,
      ),
    );
  } catch (error) {
    refusal = error;
  }

  expect(refusal).toBeInstanceOf(MountayaConfigurationError);
  expect(String(refusal)).toContain(
    "MountayaStudioHost runs on a session token minted for `studio-embedded`, and its client carries a session token minted for `api`.",
  );
});

test("both string bundles reach the hooks that read them", () => {
  // Two bundles, two props, one language. `strings` is the studio's on every component in this
  // package, so the ELEMENTS' bundle is the one that takes the qualified name: the reverse
  // would make `strings` mean one thing on the host and another on everything under it.
  render(
    inMantine(
      <MountayaStudioHost
        client={aClient()}
        i18n={{
          strings: { controls: { zoomIn: "Plus près" } },
          studioStrings: { actions: { cancel: "Laisser tomber" } },
        }}
      >
        <StringsProbe />
      </MountayaStudioHost>,
    ),
  );

  expect(screen.getByTestId("studio-word").textContent).toBe("Laisser tomber");
  expect(screen.getByTestId("element-word").textContent).toBe("Plus près");
});

test("every seam the host was given none of reads as its defined absence", () => {
  // Not a throw and not a gap: silence, no co-pilot, no organization, and the studio's own
  // shipped languages. Each of those is a state a surface already renders, which is what makes
  // a host that passes nothing a working studio rather than a broken one.
  render(
    inMantine(
      <MountayaStudioHost client={aClient()}>
        <SeamProbe />
      </MountayaStudioHost>,
    ),
  );

  expect(screen.getByTestId("notify").textContent).toBe("function");
  expect(screen.getByTestId("copilot").textContent).toBe("false");
  expect(screen.getByTestId("orgs").textContent).toBe("0");
  expect(screen.getByTestId("languages").textContent).toBe("en");
});

test("each seam the host is given reaches the hook that reads it", () => {
  // The host mounts a provider per seam, and only for the ones it was handed, so a nested host
  // inherits what it did not restate. What this asserts is the first half: a seam passed here
  // is readable from a leaf with nothing threaded down to it.
  const notified: string[] = [];

  render(
    inMantine(
      <MountayaStudioHost
        behavior={{
          copilot: () => ({
            availability: {
              canConfigure: true,
              configured: true,
              loading: false,
              notConfigured: false,
              writable: true,
            },
            modelLine: "acme/model",
            withheldNotice: null,
            setupAction: null,
          }),
          notify: {
            error: () => {},
            success: (message: string) => notified.push(message),
            warning: () => {},
          },
        }}
        client={aClient()}
        data={{
          organizations: {
            isPersonalScope: () => true,
            readable: { isPending: false, options: [] },
            writable: {
              defaultOrganizationId: null,
              options: [{ id: "org-1", label: "Acme", role: "owner" }],
              writableOrgIds: new Set(["org-1"]),
            },
          },
        }}
        i18n={{ languages: ["fr"] }}
      >
        <SeamProbe />
      </MountayaStudioHost>,
    ),
  );

  expect(screen.getByTestId("copilot").textContent).toBe("true");
  expect(screen.getByTestId("orgs").textContent).toBe("1");
  expect(screen.getByTestId("languages").textContent).toBe("fr");
});

test("the studio root carries the tokens, the scheme and the portal node", () => {
  // Three jobs on one element, and each is invisible when it goes missing: the tokens shadow
  // nothing, the scheme silently disagrees with the page, and a portalled menu paints unstyled.
  const { container } = render(
    inMantine(
      <MountayaStudioHost
        appearance={{ colorScheme: "dark", tokens: { "--mtya-accent": "#e9501e" } }}
        client={aClient()}
      >
        <span />
      </MountayaStudioHost>,
    ),
  );

  const root = container.querySelector(".mtya-studio");

  expect(root).not.toBeNull();
  expect(root?.getAttribute("data-mtya-color-scheme")).toBe("dark");
  expect(root?.getAttribute("style")).toContain("--mtya-accent: #e9501e");
  expect(root?.querySelector(`.${STUDIO_PORTAL_CLASS}`)).not.toBeNull();
});

test("an action shows the pointer inside a studio, under a design system it inherits or provides", () => {
  // Mantine draws a button, a menu item or a switch with `var(--mantine-cursor-type)`. An
  // inherited design system writes that variable on the page's `:root` from the HOST's theme, the
  // arrow by default, so the studio's own `cursorType` reaches its surfaces only through its root.
  const inherited = render(
    <MantineProvider env="test">
      <MountayaStudioHost appearance={{ mantine: "inherit" }} client={aClient()}>
        <span />
      </MountayaStudioHost>
    </MantineProvider>,
  );
  expect(
    inherited.container
      .querySelector<HTMLElement>(".mtya-studio")
      ?.style.getPropertyValue("--mantine-cursor-type"),
  ).toBe("pointer");
  inherited.unmount();

  const provided = render(
    <MountayaStudioHost client={aClient()}>
      <span />
    </MountayaStudioHost>,
  );
  expect(
    provided.container
      .querySelector<HTMLElement>(".mtya-studio")
      ?.style.getPropertyValue("--mantine-cursor-type"),
  ).toBe("pointer");
});

test("a host's own theme decides the cursor over the studio's", () => {
  const { container } = render(
    inMantine(
      <MountayaStudioHost
        appearance={{ mantine: "inherit", theme: { cursorType: "default" } }}
        client={aClient()}
      >
        <span />
      </MountayaStudioHost>,
    ),
  );

  expect(
    container
      .querySelector<HTMLElement>(".mtya-studio")
      ?.style.getPropertyValue("--mantine-cursor-type"),
  ).toBe("default");
});

test("with two hosts in one document, each host's surfaces portal into its own root", () => {
  // The page a consumer with an editor and an embed preview draws. The published theme names the
  // portal node by class, which is resolved against the whole document, so without a scope of
  // its own the second host's menus would be drawn under the first one's scheme and tokens.
  // Mantine's test environment draws a portalled surface in place, so neither host is under it.
  render(
    <>
      <MountayaStudioHost appearance={{ colorScheme: "light" }} client={aClient()}>
        <span />
      </MountayaStudioHost>
      <MountayaStudioHost appearance={{ colorScheme: "dark" }} client={aClient()}>
        <Menu opened transitionProps={{ duration: 0 }}>
          <Menu.Target>
            <button type="button">Second menu</button>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item>Second rename</Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </MountayaStudioHost>
    </>,
  );

  const roots = Array.from(document.querySelectorAll(".mtya-studio"));
  expect(roots).toHaveLength(2);

  const root = screen.getByText("Second rename").closest(".mtya-studio");
  expect(root).toBe(roots[1]);
  expect(root?.getAttribute("data-mtya-color-scheme")).toBe("dark");
});

test("two hosts in one document each write their colour scheme and variables on their own root", () => {
  // The design system a host provides is the studio's, not the page's: a provider that wrote its
  // scheme on `<html>` and its variables on `:root` would let the last host to mount repaint the
  // other's dialogs, and the page's own components with them.
  document.documentElement.removeAttribute("data-mantine-color-scheme");

  render(
    <>
      <MountayaStudioHost appearance={{ colorScheme: "light" }} client={aClient()}>
        <span />
      </MountayaStudioHost>
      <MountayaStudioHost appearance={{ colorScheme: "dark" }} client={aClient()}>
        <span />
      </MountayaStudioHost>
    </>,
  );

  const roots = Array.from(document.querySelectorAll(".mtya-studio"));

  expect(document.documentElement.hasAttribute("data-mantine-color-scheme")).toBe(false);
  expect(roots.map((root) => root.getAttribute("data-mantine-color-scheme"))).toEqual([
    "light",
    "dark",
  ]);

  const variables = Array.from(document.querySelectorAll("style[data-mantine-styles]")).map(
    (style) => style.textContent ?? "",
  );
  expect(variables.filter((css) => css.includes(":root"))).toEqual([]);
});

test("a provided dark studio paints its own text colour on a page whose body states another", () => {
  // Mantine's sheet paints the base text colour on `body`, from variables the provided design
  // system writes on the studio's root rather than on `:root`. A studio root that restated none
  // of it would let an unstyled node inside a dark studio inherit the page's colour, over a dark
  // surface.
  const sheet = document.createElement("style");
  sheet.textContent = `body { color: rgb(1, 2, 3); }\n${readFileSync(STUDIO_SHEET, "utf8")}`;
  document.head.append(sheet);

  try {
    render(
      <MountayaStudioHost appearance={{ colorScheme: "dark" }} client={aClient()}>
        <span>Unstyled</span>
      </MountayaStudioHost>,
    );

    const root = screen.getByText("Unstyled").closest(".mtya-studio");
    expect(root).not.toBeNull();
    expect(getComputedStyle(root as Element).getPropertyValue("color-scheme")).toBe("dark");

    // Mantine's dark text, `--mantine-color-dark-0`, where the page's body states another.
    const node = getComputedStyle(screen.getByText("Unstyled"));
    expect(node.color.toLowerCase()).toBe("#c9c9c9");
    expect(node.fontFamily).toMatch(/^-apple-system, /);
  } finally {
    sheet.remove();
  }
});

test("the tokens reach a mounted element, whose own block would otherwise shadow them", () => {
  // An element root ASSIGNS its token block rather than inheriting one, so a value on the studio
  // root above it does nothing at all. The studio pushes the same object down as an inline
  // style, which is the one place that outranks the block.
  const { container } = render(
    inMantine(
      <MountayaStudioHost
        appearance={{ tokens: { "--mtya-control-size": "44px" } }}
        client={aClient()}
      >
        <StudioControls config={defaultStudioConfig} googleMapsApiKey={undefined} />
      </MountayaStudioHost>,
    ),
  );

  expect(container.querySelector(".mtya-controls")?.getAttribute("style")).toContain(
    "--mtya-control-size: 44px",
  );
});

test("provide mode owns the colour scheme; inherit mode leaves it to the consumer", () => {
  // The observable difference between the two modes, and the one that matters. In `provide` the
  // host mounts the provider, so its `colorScheme` reaches Mantine's own components; in
  // `inherit` there is no provider to mount and the consumer's stays in charge, which is the
  // whole point of asking for it. Two `MantineProvider`s nested is not broken, only wasteful:
  // each mounts its own CSS-variables block and its own colour-scheme manager.
  //
  // The studio's OWN attribute is pinned to the prop either way, because that is what every
  // sheet in the family reads and a studio asked to paint dark must paint dark.
  const Scheme = () => <span data-testid="scheme">{useComputedColorScheme("light")}</span>;

  const provided = render(
    <MantineProvider env="test" forceColorScheme="light">
      <MountayaStudioHost appearance={{ colorScheme: "dark" }} client={aClient()}>
        <Scheme />
      </MountayaStudioHost>
    </MantineProvider>,
  );

  expect(screen.getByTestId("scheme").textContent).toBe("dark");
  expect(
    provided.container.querySelector(".mtya-studio")?.getAttribute("data-mtya-color-scheme"),
  ).toBe("dark");
  provided.unmount();

  const inherited = render(
    <MantineProvider env="test" forceColorScheme="light">
      <MountayaStudioHost
        appearance={{ colorScheme: "dark", mantine: "inherit" }}
        client={aClient()}
      >
        <Scheme />
      </MountayaStudioHost>
    </MantineProvider>,
  );

  expect(screen.getByTestId("scheme").textContent).toBe("light");
  expect(
    inherited.container.querySelector(".mtya-studio")?.getAttribute("data-mtya-color-scheme"),
  ).toBe("dark");
});

/** FormatProbe reads one value through each member of the formatting seam. */
const FormatProbe = () => {
  const { dateTimePattern, formatClock, formatNumber, formatPercent } = useStudioFormatters();

  return (
    <>
      <span data-testid="number">{formatNumber(1234.5)}</span>
      <span data-testid="percent">{formatPercent(0.45)}</span>
      <span data-testid="clock">{formatClock(65_000)}</span>
      <span data-testid="pattern">{dateTimePattern()}</span>
    </>
  );
};

test("the host's locale reaches every formatter, not only the words", () => {
  // `locale` is a decision apart from `language` (a Swiss product reads French words with
  // `de-CH` grouping), and a readout honours it only by asking the seam rather than calling the
  // elements' `Intl` cache with the raw LANGUAGE. This is the whole surface, read through the one
  // hook every readout goes through.
  render(
    inMantine(
      <MountayaStudioHost client={aClient()} i18n={{ locale: "fr-FR" }}>
        <FormatProbe />
      </MountayaStudioHost>,
    ),
  );

  // The separators are written as escapes rather than pasted, because a narrow no-break space
  // and an ordinary one are indistinguishable in a diff and only one of them is French. That
  // difference is the whole reason these go through `Intl` rather than a template literal.
  expect(screen.getByTestId("number").textContent).toBe("1\u202f234,5");
  expect(screen.getByTestId("percent").textContent).toBe("45\u00a0%");
  expect(screen.getByTestId("pattern").textContent).toBe("DD/MM/YYYY HH:mm");
});

test("a host that brings its own formatters replaces them wholesale", () => {
  // The seam's own promise: `seams.formatters` is read by the production code that formats. A
  // host overriding one member keeps the rest, because the seams fold per key rather than
  // replacing, which is what makes replacing ONE formatter a thing a consumer can do without
  // restating the others.
  render(
    inMantine(
      <MountayaStudioHost
        behavior={{
          seams: {
            formatters: { ...createIntlFormatters("fr-FR"), formatPercent: () => "beaucoup" },
          },
        }}
        client={aClient()}
        i18n={{ locale: "fr-FR" }}
      >
        <FormatProbe />
      </MountayaStudioHost>,
    ),
  );

  expect(screen.getByTestId("percent").textContent).toBe("beaucoup");
  // Untouched by the override, and still the locale's rather than the default's.
  expect(screen.getByTestId("number").textContent).toBe("1\u202f234,5");
});
