// @vitest-environment happy-dom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { memo, type ReactNode, StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { isMountayaApiError, Mountaya, type SessionTokenSource } from "@mountaya/client";
import { mountayaKeys } from "@mountaya/client-react";
import { Mountaya as BrowserMountaya } from "@mountaya/client/browser";
import { MountayaElementsError } from "@mountaya/elements/errors";
import { createMemoryViewer, type PlatformScopeAnswer, type StudioViewer } from "@mountaya/studio";

import { type MountayaClientAnswers, WithMountayaClient } from "../../testing/mountayaClient.js";
import { usePlatformViewer } from "./usePlatformViewer.js";
import { useStudioViewerEntitlement } from "./useStudioViewerEntitlement.js";
import { useStudioViewerItineraryLimit } from "./useStudioViewerItineraryLimit.js";

/**
 * The viewer a host builds from the memberships the client reads: the answer Mountaya gives for
 * each scope, read through the query cache, and nothing decided on the way.
 */

afterEach(cleanup);

const USER = "7a4e1c98-3b52-4f60-9d81-c05e2f7a83b1";
const OTHER_USER = "c2d9e4a1-5f07-4b3c-8e16-9a0b7d2c4f58";
const STUDIO_ORG = "d5a83e17-92c6-4b0f-a7d3-1e6482f9c05b";
const PLAIN_ORG = "3b1f9c02-6d4e-4a87-b5c1-70e2af3d8916";
const ORGANIZATIONS_PATH = "GET /v1/me/organizations" as const;

/** One membership as the API sends it, with the answer for its organization. */
const membership = (organizationId: string, studioEntitlements: readonly string[]) => ({
  joined_at: "2026-01-14T09:20:11Z",
  organization_capabilities: ["studio-online"],
  organization_id: organizationId,
  organization_name: "Compagnie des Guides",
  role: "contributor",
  studio_entitlements: studioEntitlements,
  user_id: USER,
});

/** The page the memberships arrive in: every one, as the read asks for. */
const page = (memberships: readonly unknown[]) => ({
  data: memberships,
  extensions: { metadata: { pagination: { limit: 100, next_cursor: null } } },
});

/** The answers of a person who belongs to an organization holding Map Studio and to one without. */
const answers: MountayaClientAnswers = {
  [ORGANIZATIONS_PATH]: page([
    membership(STUDIO_ORG, ["copilot", "embed", "map-overlays", "map-pois", "video-export"]),
    membership(PLAIN_ORG, ["map-pois"]),
  ]),
};

/** The personal space's answer, as a host's own read holds it. */
const personalAnswer: PlatformScopeAnswer = {
  itinerary_limit: 3,
  studio_entitlements: ["map-pois", "profile-insights"],
};

/** A person a case signs in and out, as a session does. */
const signedInAs = (initial: string | null) => {
  let userId = initial;
  const preferences = createMemoryViewer();

  const person = {
    getPreferences: () => preferences.getPreferences(),
    getUserId: () => userId,
    setPreferences: preferences.setPreferences,
    subscribe: preferences.subscribe,
  } satisfies Partial<StudioViewer>;

  return {
    person,
    signIn: (next: string | null) => {
      userId = next;
      // A preference write is the memory viewer's one way to tell its subscribers; the session
      // under test tells them the same way when the person changes.
      preferences.setPreferences({ length: userId === null ? "imperial" : "metric" });
    },
  };
};

/** The wrapper a hook is rendered in: the suite's client, its session minted for `userId`. */
const withClient =
  (table: MountayaClientAnswers | undefined, userId: string | null = USER) =>
  ({ children }: { children: ReactNode }) => (
    <WithMountayaClient answers={table} userId={userId}>
      {children}
    </WithMountayaClient>
  );

/**
 * A session a case mints anew, as a host's session does when its person changes: the token, and
 * the user it was minted for, `null` for none. Each mint tells the client, whose scope follows.
 */
const sessionOf = (initial: string | null) => {
  let userId = initial;
  const listeners = new Set<() => void>();
  const source: SessionTokenSource = {
    getSnapshot: () => ({
      error: undefined,
      isLoading: false,
      token: `sess_${userId ?? "nobody"}`,
      userId,
    }),
    subscribe: (listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    },
  };

  return {
    mint: (next: string | null) => {
      userId = next;
      for (const listener of [...listeners]) listener();
    },
    source,
  };
};

/** A client that answers every request from `respond`, built with no provider around it. */
const clientAnswering = (
  respond: (request: Request) => Response | Promise<Response>,
  session: SessionTokenSource = sessionOf(USER).source,
) => {
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    respond(new Request(input, init)),
  );
  const client = new Mountaya({
    // The membership read acts as the member the session names, so the key carries a session
    // token minted for that member, as the operation requires.
    credential: { publishableKey: "pk_test_platform_viewer", sessionToken: session },
    fetch,
    retry: { maxRetries: 0 },
  });

  return { client, fetch };
};

/** A cache that waits for nothing between the hook's own retries, so a case runs at once. */
const promptCache = () => new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" }, status });

/** The envelope the API refuses a request with. */
const refusal = (status: number, message: string): Response =>
  json({ errors: [{ message }], message }, status);

/** The path of the memberships read, the session's user's own. */
const ORGANIZATIONS = "/v1/me/organizations";

/** The read's entry, under the operation's own key for the page it asks for. */
const membershipsKey = (client: Mountaya) => [
  ...mountayaKeys.operation(client.transport.credentialScope, "rest", "getMyOrganizations", {
    query: { limit: 100 },
  }),
  "every page",
];

describe("usePlatformViewer", () => {
  it("holds nothing until the memberships land, then exactly what the scope in view lists", async () => {
    const { person } = signedInAs(USER);
    const { result } = renderHook(
      () => usePlatformViewer({ organizationId: STUDIO_ORG, viewer: person }),
      { wrapper: withClient(answers) },
    );

    // Unsettled: refused, the safe direction for a gate.
    expect(result.current.status).toBe("pending");
    expect(result.current.error).toBeNull();
    expect(result.current.viewer.hasEntitlement("map-overlays")).toBe(false);
    expect(result.current.viewer.getItineraryLimit(STUDIO_ORG)).toBeNull();

    await waitFor(() => expect(result.current.status).toBe("success"));
    expect(result.current.error).toBeNull();
    expect(result.current.viewer.hasEntitlement("map-overlays")).toBe(true);
    expect(result.current.viewer.hasEntitlement("copilot")).toBe(true);
    // Not in the answer, so not held: the viewer adds nothing of its own.
    expect(result.current.viewer.hasEntitlement("white-label")).toBe(false);
    expect(result.current.viewer.hasEntitlement("profile-insights")).toBe(false);
  });

  it("re-renders a surface reading an entitlement when the answer lands", async () => {
    const { person } = signedInAs(USER);
    const { result } = renderHook(
      () =>
        useStudioViewerEntitlement(
          usePlatformViewer({ organizationId: STUDIO_ORG, viewer: person }).viewer,
          "map-overlays",
        ),
      { wrapper: withClient(answers) },
    );

    expect(result.current).toBe(false);
    await waitFor(() => expect(result.current).toBe(true));
  });

  it("follows a switch of scope with the same viewer, and tells its subscribers", async () => {
    const { person } = signedInAs(USER);
    const { rerender, result } = renderHook(
      ({ organizationId }: { organizationId: string | null }) =>
        usePlatformViewer({ organizationId, viewer: person }),
      { initialProps: { organizationId: STUDIO_ORG }, wrapper: withClient(answers) },
    );
    await waitFor(() => expect(result.current.viewer.hasEntitlement("map-overlays")).toBe(true));

    const { viewer } = result.current;
    const onChange = vi.fn();
    viewer.subscribe(onChange);

    rerender({ organizationId: PLAIN_ORG });

    expect(result.current.viewer).toBe(viewer);
    expect(onChange).toHaveBeenCalled();
    expect(viewer.hasEntitlement("map-overlays")).toBe(false);
    expect(viewer.hasEntitlement("map-pois")).toBe(true);

    onChange.mockClear();
    rerender({ organizationId: PLAIN_ORG });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("states no ceiling for an organization: a membership names none", async () => {
    // An organization's ceiling is the platform's own refusal to meet; the personal space's
    // answer is the one that states a number.
    const { person } = signedInAs(USER);
    const { result } = renderHook(
      () => usePlatformViewer({ organizationId: STUDIO_ORG, viewer: person }),
      { wrapper: withClient(answers) },
    );

    await waitFor(() => expect(result.current.status).toBe("success"));
    expect(result.current.viewer.getItineraryLimit(PLAIN_ORG)).toBeNull();
    expect(result.current.viewer.getItineraryLimit(STUDIO_ORG)).toBeNull();
    // An organization the person is no member of has no answer, and so no ceiling.
    expect(
      result.current.viewer.getItineraryLimit("11111111-2222-3333-4444-555555555555"),
    ).toBeNull();
  });

  it("holds an entitlement the wire lists beside one the studio does not name", async () => {
    // A feature the contract adds after this release reaches an older studio as a word it does
    // not know. The read still lands, and the features it does know are held as listed.
    const { person } = signedInAs(USER);
    const { client } = clientAnswering(() =>
      json(page([membership(STUDIO_ORG, ["copilot", "teleportation", "map-pois"])])),
    );
    const { result } = renderHook(() =>
      usePlatformViewer({
        client,
        organizationId: STUDIO_ORG,
        queryClient: new QueryClient(),
        viewer: person,
      }),
    );

    await waitFor(() => expect(result.current.status).toBe("success"));
    expect(result.current.viewer.hasEntitlement("copilot")).toBe(true);
    expect(result.current.viewer.hasEntitlement("map-pois")).toBe(true);
    expect(result.current.viewer.hasEntitlement("map-overlays")).toBe(false);
  });

  describe("the personal space", () => {
    it("reads the answer a host hands", () => {
      const { person } = signedInAs(USER);
      const { result } = renderHook(
        () =>
          usePlatformViewer({
            organizationId: null,
            personalSpace: personalAnswer,
            viewer: person,
          }),
        { wrapper: withClient(answers) },
      );

      expect(result.current.viewer.hasEntitlement("map-pois")).toBe(true);
      expect(result.current.viewer.hasEntitlement("map-overlays")).toBe(false);
      expect(result.current.viewer.getItineraryLimit(null)).toBe(3);
      expect(result.current.viewer.getItineraryLimit()).toBe(3);
    });

    it("holds nothing when the host hands no answer for it", async () => {
      const { person } = signedInAs(USER);
      const { result } = renderHook(
        () => usePlatformViewer({ organizationId: null, viewer: person }),
        { wrapper: withClient(answers) },
      );

      // The memberships land, and none of them answers for the personal space.
      await waitFor(() => expect(result.current.status).toBe("success"));
      expect(result.current.viewer.hasEntitlement("map-pois")).toBe(false);
      expect(result.current.viewer.getItineraryLimit(null)).toBeNull();
    });

    it("reads it through the host's predicate for its spelling", async () => {
      const { person } = signedInAs(USER);
      const { result } = renderHook(
        () =>
          usePlatformViewer({
            isPersonalScope: (id) => id === null || id === undefined || id === PLAIN_ORG,
            organizationId: PLAIN_ORG,
            personalSpace: personalAnswer,
            viewer: person,
          }),
        { wrapper: withClient(answers) },
      );

      await waitFor(() => expect(result.current.status).toBe("success"));
      expect(result.current.viewer.getItineraryLimit(STUDIO_ORG)).toBeNull();
      expect(result.current.viewer.getItineraryLimit(PLAIN_ORG)).toBe(3);
    });

    it("keeps one viewer and tells nobody while an answer written inline states the same", () => {
      // A host's read rebuilds the answer at each render, a new object stating one thing: the
      // studio's context is built once, and its surfaces have nothing to look at again.
      const { person } = signedInAs(USER);
      const { rerender, result } = renderHook(
        () =>
          usePlatformViewer({
            organizationId: null,
            personalSpace: { itinerary_limit: 3, studio_entitlements: ["map-pois"] },
            viewer: person,
          }),
        { wrapper: withClient(answers) },
      );
      const { viewer } = result.current;
      const onChange = vi.fn();
      viewer.subscribe(onChange);

      rerender();
      rerender();

      expect(result.current.viewer).toBe(viewer);
      expect(onChange).not.toHaveBeenCalled();
      expect(viewer.getItineraryLimit(null)).toBe(3);
    });

    it("tells a surface the answer that lands after it mounted, with the viewer it already has", () => {
      // The personal answer is a read of the host's own and lands after the studio mounts. The
      // probe below is memoized on the viewer, so only the viewer's subscription renders it again.
      const { person } = signedInAs(USER);
      const LimitProbe = memo(({ viewer }: { viewer: StudioViewer }) => {
        const limit = useStudioViewerItineraryLimit(viewer, null);

        return <output>{limit === null ? "none" : String(limit)}</output>;
      });
      const viewers = new Set<StudioViewer>();
      const Host = ({ personalSpace }: { personalSpace: PlatformScopeAnswer | undefined }) => {
        const { viewer } = usePlatformViewer({
          organizationId: null,
          personalSpace,
          viewer: person,
        });
        viewers.add(viewer);

        return <LimitProbe viewer={viewer} />;
      };
      const Wrapper = withClient(answers);
      const { rerender } = render(
        <Wrapper>
          <Host personalSpace={undefined} />
        </Wrapper>,
      );

      expect(screen.getByRole("status").textContent).toBe("none");

      rerender(
        <Wrapper>
          <Host personalSpace={personalAnswer} />
        </Wrapper>,
      );

      expect(screen.getByRole("status").textContent).toBe("3");
      expect(viewers.size).toBe(1);
    });
  });

  describe("where the read stands", () => {
    it("reports a 500 at once, repeating nothing the client does not", async () => {
      // A 500 is no failure a repeat changes, and the client repeats what is worth repeating
      // itself: a second policy on top would only multiply the attempts.
      const { person } = signedInAs(USER);
      const { client, fetch } = clientAnswering(() => refusal(500, "Internal error."));
      const { result } = renderHook(() =>
        usePlatformViewer({
          client,
          organizationId: STUDIO_ORG,
          queryClient: promptCache(),
          viewer: person,
        }),
      );

      await waitFor(() => expect(result.current.status).toBe("error"));
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(isMountayaApiError(result.current.error)).toBe(true);
      expect(isMountayaApiError(result.current.error) && result.current.error.status).toBe(500);
      expect(result.current.viewer.hasEntitlement("map-pois")).toBe(false);
    });

    it.each([
      [402, "The organization does not hold Embedded Studio."],
      [403, "The key does not carry the studio-embedded scope."],
    ])("reports a %i refusal at once, the viewer holding nothing", async (status, message) => {
      // A key that does not reach the studio is a configuration to fix: asking again gets the
      // same answer, and a host that reads the viewer alone would take it for an agreement that
      // covers nothing.
      const { person } = signedInAs(USER);
      const { client, fetch } = clientAnswering(() => refusal(status, message));
      const { result } = renderHook(() =>
        usePlatformViewer({
          client,
          organizationId: STUDIO_ORG,
          queryClient: promptCache(),
          viewer: person,
        }),
      );

      await waitFor(() => expect(result.current.status).toBe("error"));
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(isMountayaApiError(result.current.error) && result.current.error.status).toBe(status);
      expect(result.current.viewer.hasEntitlement("map-pois")).toBe(false);
      expect(result.current.viewer.getItineraryLimit(STUDIO_ORG)).toBeNull();
    });

    it("leaves a 503 to the client's own retry rather than repeating it again", async () => {
      // The client sends a 502, a 503 and a 504 again itself; a second policy on top would
      // multiply its attempts. This client repeats nothing, so one request is all there is.
      const { person } = signedInAs(USER);
      const { client, fetch } = clientAnswering(() => refusal(503, "Unavailable."));
      const { result } = renderHook(() =>
        usePlatformViewer({
          client,
          organizationId: STUDIO_ORG,
          queryClient: promptCache(),
          viewer: person,
        }),
      );

      await waitFor(() => expect(result.current.status).toBe("error"));
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it("reads it from the cache above, under the operation's own entry", async () => {
      const { person } = signedInAs(USER);
      const { client } = clientAnswering(() => refusal(403, "Not this person."));
      const queryClient = new QueryClient();
      const { result } = renderHook(
        () => usePlatformViewer({ client, organizationId: STUDIO_ORG, viewer: person }),
        {
          wrapper: ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
          ),
        },
      );
      // The operation's own entry, which a host invalidates when what the person holds changes.
      const queryKey = membershipsKey(client);

      await waitFor(() => expect(queryClient.getQueryState(queryKey)?.status).toBe("error"));
      expect(result.current.status).toBe("error");
      expect(result.current.viewer.hasEntitlement("map-pois")).toBe(false);
    });
  });

  it("reads every page of the memberships, past an empty one that names the next", async () => {
    // A person holding more memberships than a page carries holds them all, and the API may cut
    // a page before it leaves out what the reader may not see, so an empty page can come first.
    const { person } = signedInAs(USER);
    const pages = new Map<string | null, unknown>([
      [
        null,
        {
          data: [membership(PLAIN_ORG, ["map-pois"])],
          extensions: { metadata: { pagination: { limit: 100, next_cursor: "c1" } } },
        },
      ],
      [
        "c1",
        { data: [], extensions: { metadata: { pagination: { limit: 100, next_cursor: "c2" } } } },
      ],
      ["c2", page([membership(STUDIO_ORG, ["map-overlays"])])],
    ]);
    const { client, fetch } = clientAnswering((request) =>
      json(pages.get(new URL(request.url).searchParams.get("cursor"))),
    );
    const { result } = renderHook(() =>
      usePlatformViewer({
        client,
        organizationId: STUDIO_ORG,
        queryClient: promptCache(),
        viewer: person,
      }),
    );

    await waitFor(() => expect(result.current.status).toBe("success"));
    expect(result.current.viewer.hasEntitlement("map-overlays")).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(
      fetch.mock.calls.map(([input]) => new URL(String(input)).searchParams.get("limit")),
    ).toEqual(["100", "100", "100"]);
  });

  it("reads with the client and the cache it is handed, with no provider above", async () => {
    const { person } = signedInAs(USER);
    const { client, fetch } = clientAnswering((request) =>
      new URL(request.url).pathname === ORGANIZATIONS
        ? json(page([membership(STUDIO_ORG, ["map-overlays"])]))
        : json({ message: "Not found." }, 404),
    );
    const queryClient = new QueryClient();
    const { result } = renderHook(() =>
      usePlatformViewer({ client, organizationId: STUDIO_ORG, queryClient, viewer: person }),
    );

    await waitFor(() => expect(result.current.viewer.hasEntitlement("map-overlays")).toBe(true));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the default entry", Mountaya],
    ["the browser entry", BrowserMountaya],
  ])(
    "resolves its entitlements through the admin unit, for a client of %s",
    async (_entry, Client) => {
      // The client is two units, and the membership read is the admin unit's
      // (`users.getMyOrganizations`): a client holds no organization half of its own, so a read made
      // through one resolves nothing, and every surface an entitlement gates stays hidden.
      const { person } = signedInAs(USER);
      const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
        new URL(new Request(input, init).url).pathname === ORGANIZATIONS
          ? json(page([membership(STUDIO_ORG, ["embed", "video-export"])]))
          : json({ message: "Not found." }, 404),
      );
      const client = new Client({
        credential: {
          publishableKey: "pk_test_platform_viewer",
          sessionToken: sessionOf(USER).source,
        },
        fetch,
        retry: { maxRetries: 0 },
      });
      const { result } = renderHook(() =>
        usePlatformViewer({
          client,
          organizationId: STUDIO_ORG,
          queryClient: promptCache(),
          viewer: person,
        }),
      );

      expect(client).not.toHaveProperty("admin");
      await waitFor(() => expect(result.current.status).toBe("success"));
      expect(result.current.error).toBeNull();
      expect(result.current.viewer.hasEntitlement("embed")).toBe(true);
      expect(result.current.viewer.hasEntitlement("video-export")).toBe(true);
      expect(
        fetch.mock.calls.map(([input, init]) => {
          const read = new Request(input, init);

          return `${read.method} ${new URL(read.url).pathname}`;
        }),
      ).toEqual(["GET /v1/me/organizations"]);
    },
  );

  it("reads the memberships of the user the session token names, and names no user itself", async () => {
    // The membership read acts as a member: the API reads who off the session token, so the read
    // carries the token and no header naming a user, at the session's own path.
    const { person } = signedInAs(USER);
    const { client, fetch } = clientAnswering(() =>
      json(page([membership(STUDIO_ORG, ["embed"])])),
    );
    const { result } = renderHook(() =>
      usePlatformViewer({
        client,
        organizationId: STUDIO_ORG,
        queryClient: promptCache(),
        viewer: person,
      }),
    );

    await waitFor(() => expect(result.current.viewer.hasEntitlement("embed")).toBe(true));
    const [input, init] = fetch.mock.calls[0] ?? [];
    const read = new Request(input ?? "", init);
    expect(new URL(read.url).pathname).toBe(ORGANIZATIONS);
    expect(new URL(read.url).searchParams.get("limit")).toBe("100");
    expect(read.headers.get("X-Session-Token")).toBe(`sess_${USER}`);
    expect(read.headers.has("X-User-Id")).toBe(false);
  });

  it("reads nothing under a session minted without user_id, and reads once one is minted for a user", async () => {
    // A token minted without `user_id` is refused the read before it is sent, so it is not asked:
    // the viewer holds nothing, pending, and no error is raised for a configuration the host is in
    // the middle of.
    const { person } = signedInAs(USER);
    const session = sessionOf(null);
    const { client, fetch } = clientAnswering(
      () => json(page([membership(STUDIO_ORG, ["embed"])])),
      session.source,
    );
    const { result } = renderHook(() =>
      usePlatformViewer({
        client,
        organizationId: STUDIO_ORG,
        queryClient: promptCache(),
        viewer: person,
      }),
    );

    expect(result.current.status).toBe("pending");
    expect(result.current.error).toBeNull();
    expect(result.current.viewer.hasEntitlement("embed")).toBe(false);
    expect(fetch).not.toHaveBeenCalled();

    act(() => session.mint(USER));

    await waitFor(() => expect(result.current.viewer.hasEntitlement("embed")).toBe(true));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("reads nothing while the session's first token is on its way, and reads once it lands", async () => {
    // Until the first token lands the client is not told whom the session acts as, and the
    // read's key names that person: a read sent then would be read again under the person the
    // token names, so it is not sent, and the read goes out once, with the token.
    const { person } = signedInAs(USER);
    let snapshot: { isLoading: boolean; token: string | undefined; userId?: string | undefined } = {
      isLoading: true,
      token: undefined,
    };
    const listeners = new Set<() => void>();
    const source: SessionTokenSource = {
      getSnapshot: () => ({ error: undefined, ...snapshot }),
      subscribe: (listener) => {
        listeners.add(listener);

        return () => listeners.delete(listener);
      },
    };
    const { client, fetch } = clientAnswering(
      () => json(page([membership(STUDIO_ORG, ["embed"])])),
      source,
    );
    const { result } = renderHook(() =>
      usePlatformViewer({
        client,
        organizationId: STUDIO_ORG,
        queryClient: promptCache(),
        viewer: person,
      }),
    );

    expect(client.transport.credentialScopePending).toBe(true);
    expect(result.current.status).toBe("pending");
    expect(fetch).not.toHaveBeenCalled();

    act(() => {
      snapshot = { isLoading: false, token: `sess_${USER}`, userId: USER };
      for (const listener of [...listeners]) listener();
    });

    await waitFor(() => expect(result.current.viewer.hasEntitlement("embed")).toBe(true));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("reads nothing while nobody is signed in, and reads the person who signs in", async () => {
    const session = signedInAs(null);
    const { client, fetch } = clientAnswering(() =>
      json(page([membership(STUDIO_ORG, ["embed"])])),
    );
    const queryClient = new QueryClient();
    const { result } = renderHook(() =>
      usePlatformViewer({
        client,
        organizationId: STUDIO_ORG,
        queryClient,
        viewer: session.person,
      }),
    );

    expect(result.current.status).toBe("pending");
    expect(result.current.viewer.getUserId()).toBeNull();
    expect(result.current.viewer.hasEntitlement("embed")).toBe(false);
    expect(fetch).not.toHaveBeenCalled();

    act(() => session.signIn(USER));

    await waitFor(() => expect(result.current.viewer.hasEntitlement("embed")).toBe(true));
    expect(result.current.viewer.getUserId()).toBe(USER);
  });

  it("holds nothing of one person while the next person's read is in flight", async () => {
    // A session that changes hands keeps one viewer, and the first person's answer must not
    // stand for the second's in the time their own read takes. A change of person is a session
    // minted for the next one, which moves the scope the read is keyed under.
    const person = signedInAs(USER);
    const session = sessionOf(USER);
    let answerOther: ((response: Response) => void) | undefined;
    const { client } = clientAnswering(
      (request) =>
        request.headers.get("X-Session-Token") === `sess_${USER}`
          ? json(page([membership(STUDIO_ORG, ["copilot", "map-overlays"])]))
          : new Promise<Response>((resolve) => {
              answerOther = resolve;
            }),
      session.source,
    );
    const { result } = renderHook(() =>
      usePlatformViewer({
        client,
        organizationId: STUDIO_ORG,
        queryClient: new QueryClient(),
        viewer: person.person,
      }),
    );
    await waitFor(() => expect(result.current.viewer.hasEntitlement("copilot")).toBe(true));
    const { viewer } = result.current;

    act(() => {
      session.mint(OTHER_USER);
      person.signIn(OTHER_USER);
    });

    await waitFor(() => expect(answerOther).toBeDefined());
    expect(result.current.viewer).toBe(viewer);
    expect(result.current.status).toBe("pending");
    expect(viewer.getUserId()).toBe(OTHER_USER);
    expect(viewer.hasEntitlement("copilot")).toBe(false);
    expect(viewer.hasEntitlement("map-overlays")).toBe(false);

    act(() => answerOther?.(json(page([membership(STUDIO_ORG, ["map-pois"])]))));

    await waitFor(() => expect(viewer.hasEntitlement("map-pois")).toBe(true));
    expect(viewer.hasEntitlement("copilot")).toBe(false);
  });

  it("releases every listener it holds once it unmounts", async () => {
    const { person } = signedInAs(USER);
    let listening = 0;
    const counted = {
      ...person,
      subscribe: (onChange: () => void) => {
        listening += 1;
        const release = person.subscribe(onChange);

        return () => {
          listening -= 1;
          release();
        };
      },
    };
    const { client } = clientAnswering(() => json(page([membership(STUDIO_ORG, ["embed"])])));
    const queryClient = new QueryClient();
    const { result, unmount } = renderHook(() =>
      useStudioViewerEntitlement(
        usePlatformViewer({ client, organizationId: STUDIO_ORG, queryClient, viewer: counted })
          .viewer,
        "embed",
      ),
    );
    await waitFor(() => expect(result.current).toBe(true));
    const queryKey = membershipsKey(client);

    expect(listening).toBeGreaterThan(0);
    expect(queryClient.getQueryCache().find({ queryKey })?.getObserversCount()).toBe(1);

    unmount();

    expect(listening).toBe(0);
    expect(queryClient.getQueryCache().find({ queryKey })?.getObserversCount()).toBe(0);
  });

  it("settles under StrictMode as it does without it, with one viewer", async () => {
    // StrictMode builds each piece of state twice and runs each effect twice in development: the
    // committed answers and the viewer over them hold their identity through both.
    const { person } = signedInAs(USER);
    const { client } = clientAnswering(() =>
      json(page([membership(STUDIO_ORG, ["map-overlays"])])),
    );
    const queryClient = new QueryClient();
    const viewers = new Set<StudioViewer>();
    const { rerender, result } = renderHook(
      () => {
        const { viewer } = usePlatformViewer({
          client,
          organizationId: STUDIO_ORG,
          personalSpace: personalAnswer,
          viewer: person,
        });
        viewers.add(viewer);

        return useStudioViewerEntitlement(viewer, "map-overlays");
      },
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <StrictMode>
            <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
          </StrictMode>
        ),
      },
    );

    expect(result.current).toBe(false);
    await waitFor(() => expect(result.current).toBe(true));

    rerender();

    expect(result.current).toBe(true);
    expect(viewers.size).toBe(1);
  });

  it("throws naming both remedies with no client handed and no provider above", () => {
    // A viewer that never settled would withhold every gated surface and say nothing of why.
    const { person } = signedInAs(USER);

    expect(() =>
      renderHook(() =>
        usePlatformViewer({
          organizationId: STUDIO_ORG,
          queryClient: new QueryClient(),
          viewer: person,
        }),
      ),
    ).toThrow(
      new MountayaElementsError(
        "usePlatformViewer has no client to read the memberships with. Pass `client`, or mount a " +
          "<MountayaProvider client={yourClient}> above it.",
      ),
    );
  });

  it("throws naming both remedies with no query cache handed and no provider above", () => {
    const { person } = signedInAs(USER);
    const { client, fetch } = clientAnswering(() => json(page([])));

    expect(() =>
      renderHook(() => usePlatformViewer({ client, organizationId: STUDIO_ORG, viewer: person })),
    ).toThrow(
      new MountayaElementsError(
        "usePlatformViewer has no query cache to read the memberships on. Pass `queryClient`, the " +
          "one you hand MountayaStudioHost as `data.queryClient`, or mount a <QueryClientProvider> " +
          "above it.",
      ),
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps one viewer and one state across renders that restate the same members inline", async () => {
    const { person } = signedInAs(USER);
    const { rerender, result } = renderHook(
      () =>
        usePlatformViewer({
          isPersonalScope: (id) => id === null || id === undefined,
          organizationId: STUDIO_ORG,
          personalSpace: { itinerary_limit: 3, studio_entitlements: [] },
          viewer: { ...person },
        }),
      { wrapper: withClient(answers) },
    );
    await waitFor(() => expect(result.current.viewer.hasEntitlement("map-overlays")).toBe(true));
    const first = result.current;

    rerender();

    expect(result.current).toBe(first);
  });
});
