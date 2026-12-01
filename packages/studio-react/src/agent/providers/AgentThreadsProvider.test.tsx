// @vitest-environment happy-dom

import { act, cleanup, render, waitFor } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type {
  AgentEngineConfig,
  AgentObserver,
  RecoveryLookup,
  ServerToolConfirmation,
} from "@mountaya/elements/agent";
import {
  type ConfirmationRequest,
  createStaticViewer,
  createUiStore,
  type StudioToolContext,
  type TabSurface,
  type ToolBus,
  type UiState,
  type UiStoreApi,
} from "@mountaya/studio";
import {
  AgentThreadsEngine,
  type AgentThreadsUrlSeam,
  type RecoveryAddendum,
  recoveryFor,
  SEARCH_TAB_ID,
  WITHHELD_TAB_ID,
} from "@mountaya/studio/agent";
import { inertStudioSaveFile, sequentialStudioIds } from "@mountaya/studio/seams";
import { fakeViewer } from "@mountaya/studio/testing";

import { studioCopy, studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import {
  type StudioHostRegistry,
  StudioHostRegistryProvider,
} from "../../host/providers/hostRegistry.js";
import { fakeStudioHostRegistry } from "../../testing/hostRegistry.js";

/**
 * The provider is a binding over `AgentThreadsEngine`, whose behaviour `@mountaya/studio`'s own
 * suite asserts in the node environment: the seeding, the confirmations, the tool calls, the
 * suggestions, the routing and the tabs. What is asserted here is the binding: that the studio's
 * seams and words reach the engine, that a mount resumes it and an unmount parks it, and that a
 * render, a remount and a server render each do what the engine's lifecycle promises.
 *
 * The transport this provider opens its runs through resolves the host's client, and this suite
 * never streams: every session is captured and driven directly. Stubbing the data family at its
 * own specifier is what keeps a failure here about the provider rather than about a transport,
 * and it is the same call `MountayaStudioHost.test.tsx` makes.
 */
/**
 * The client a case states, or none for a bare stand-in rebuilt at each read. A case about the
 * credential states one whose `mapCredential` says what it carries, which is the one member of
 * the client this provider reads.
 */
const clientDouble = vi.hoisted(() => ({ current: null as object | null }));

vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useMountaya: () => clientDouble.current ?? {},
  // The host PROBES for an inherited client through the nullable twin before it decides
  // whether to mount a provider, so a stub of one without the other is a tree with a
  // client for its reads and none for its host.
  useMountayaOrNull: () => clientDouble.current ?? {},
}));

/** clientRiding is a client double whose credential the map's projection reads as `credential`. */
const clientRiding = (credential: Record<string, unknown>): object => ({
  transport: { mapCredential: credential },
});

/** The spies one captured session answers with. */
interface SessionSpies {
  readonly dispose: ReturnType<typeof vi.fn>;
  readonly resume: ReturnType<typeof vi.fn>;
}

// Every session the engine built captures the gates the engine wired into it (the server tool's
// confirmation, the context a client tool's confirmation goes through), the observer it reports
// through and its own spies, so a case can drive a conversation directly: the mock session
// never streams.
const sessionCapture = vi.hoisted(() => ({
  clientConfirm: null as ((request: ConfirmationRequest) => Promise<boolean>) | null,
  confirmServerTool: null as ((confirmation: ServerToolConfirmation) => Promise<boolean>) | null,
  observer: null as AgentObserver | null,
  // The recovery the last session built reports a failed call with.
  recoveryFor: null as RecoveryLookup | null,
  // Whether the last session built names the server tools its runs route to.
  routesServerTools: undefined as boolean | undefined,
  // Every session built, in build order, with its spies.
  sessions: [] as SessionSpies[],
  // What the next run start is refused with, or null for a start that opens its run.
  startRefusal: null as unknown,
  // Every run start's arguments (message, organization, context), in order, so a case can tell
  // which organization a run was scoped to, or that none opened.
  starts: [] as unknown[][],
}));

// The engine builds an AgentEngine per thread. Stub the SESSION so no run opens, capturing the
// gates it was built with. PARTIAL, and that is not a stylistic choice: the conversation host
// and the fault rules come from the same entry, and a whole-module stub would leave them
// undefined, so the failure would name a callee rather than the mock.
vi.mock("@mountaya/elements/agent", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mountaya/elements/agent")>();
  const double = (config: {
    confirmServerTool: (confirmation: ServerToolConfirmation) => Promise<boolean>;
    ctx: StudioToolContext;
    observer: AgentObserver;
    recoveryFor?: RecoveryLookup | undefined;
    routesServerTools?: boolean | undefined;
  }) => {
    sessionCapture.clientConfirm = config.ctx.confirm ?? null;
    sessionCapture.confirmServerTool = config.confirmServerTool;
    sessionCapture.observer = config.observer;
    sessionCapture.recoveryFor = config.recoveryFor ?? null;
    sessionCapture.routesServerTools = config.routesServerTools;
    const spies: SessionSpies = {
      // A real session reports `ended` through its observer when it is disposed, so a case
      // reads the conversation a teardown actually leaves.
      dispose: vi.fn(() => config.observer.onStateChange?.("ended")),
      resume: vi.fn(() => new Promise<void>(() => undefined)),
    };
    sessionCapture.sessions.push(spies);

    return {
      ...spies,
      close: vi.fn(async () => undefined),
      routeTools: vi.fn(async () => undefined),
      send: vi.fn(async () => undefined),
      start: vi.fn(async (...args: unknown[]) => {
        sessionCapture.starts.push(args);
        const refusal = sessionCapture.startRefusal;
        if (refusal !== null) {
          sessionCapture.startRefusal = null;

          throw refusal;
        }
      }),
    };
  };

  return {
    ...actual,
    // The host builds its engine with `new`: the stand-in keeps the real construction and lays
    // the double over what a case reads.
    AgentEngine: class extends actual.AgentEngine {
      constructor(config: AgentEngineConfig<StudioToolContext>) {
        super(config);
        Object.assign(this, double(config));
      }
    },
  };
});

const { AgentThreadsProvider, useAgentThreads } = await import("./AgentThreadsProvider.js");

afterEach(cleanup);

beforeEach(() => {
  sessionCapture.clientConfirm = null;
  sessionCapture.confirmServerTool = null;
  sessionCapture.observer = null;
  sessionCapture.recoveryFor = null;
  sessionCapture.sessions = [];
  sessionCapture.startRefusal = null;
  sessionCapture.starts = [];
  clientDouble.current = null;
});

const bus = { dispatch: vi.fn() } as unknown as ToolBus<StudioToolContext>;

/**
 * makeCtx builds the minimal tool context the provider threads: the viewer (read at mount for
 * the entitlement seed) and the ui store the mirror writes through.
 *
 * The viewer holds an entitlement, because the engine only seeds a conversation for a viewer
 * entitled to the co-pilot: an unentitled one would leave the thread set empty and the mirror
 * with nothing to drive.
 */
const makeCtx = (
  uiStore: UiStoreApi,
  extra: Partial<StudioToolContext> = {},
): StudioToolContext => ({
  capabilities: new Set(["authenticated", "editor"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui: uiStore,
  viewer: createStaticViewer({ getUserId: () => "user-1", hasEntitlement: () => true }),
  ...extra,
});

/** What a case changes about the tree the provider is mounted in. */
interface Harness {
  readonly enabled?: boolean;
  readonly invalidateMemberships?: () => void;
  readonly language?: "en" | "fr";
  readonly onSignInRefused?: () => void;
  readonly recoveryAddendum?: RecoveryAddendum;
  readonly registry?: StudioHostRegistry;
  readonly routesServerTools?: boolean;
  readonly seams?: { readonly ids: ReturnType<typeof sequentialStudioIds> };
  readonly threadsUrl?: AgentThreadsUrlSeam;
}

/**
 * withStudio mounts the provider under the two seams it reads: the studio's own (its bus,
 * context, store, words and host seams) and the host registry (the tab strip it publishes back).
 * It reads both through context rather than props, so a harness supplies them the way the
 * application does.
 */
const withStudio = (ctx: StudioToolContext, children: ReactNode, harness: Harness = {}) => (
  <StudioProvider
    behavior={harness.seams === undefined ? undefined : { seams: harness.seams }}
    data={{ bus, context: ctx, store: ctx.ui }}
    i18n={{ language: harness.language ?? "en", studioTranslations }}
  >
    <StudioHostRegistryProvider registry={harness.registry ?? fakeStudioHostRegistry({ bus })}>
      <AgentThreadsProvider
        enabled={harness.enabled}
        invalidateMemberships={harness.invalidateMemberships}
        onSignInRefused={harness.onSignInRefused}
        recoveryAddendum={harness.recoveryAddendum}
        routesServerTools={harness.routesServerTools}
        threadsUrl={harness.threadsUrl}
      >
        {children}
      </AgentThreadsProvider>
    </StudioHostRegistryProvider>
  </StudioProvider>
);

/** mountProvider renders the provider and returns the context value a chat surface reads. */
const mountProvider = (ctx: StudioToolContext, harness: Harness = {}) => {
  let captured: ReturnType<typeof useAgentThreads> | undefined;
  const Capture = () => {
    captured = useAgentThreads();

    return null;
  };
  const view = render(withStudio(ctx, <Capture />, harness));

  return {
    rerender: (next: StudioToolContext, nextHarness: Harness = harness) =>
      view.rerender(withStudio(next, <Capture />, nextHarness)),
    unmount: view.unmount,
    value: () => captured as ReturnType<typeof useAgentThreads>,
  };
};

/** threadOf is the id of the conversation a mounted provider seeded. */
const threadOf = (value: ReturnType<typeof useAgentThreads>): string =>
  value.store.getState().order[0] as string;

test("AgentThreadsProvider mirrors the run-state lock into the ui store and resets it on unmount", () => {
  const uiStore = createUiStore();
  const { unmount, value } = mountProvider(makeCtx(uiStore));
  const threadId = threadOf(value());

  // A viewer entitled to the co-pilot lands with one seeded conversation, idle, so the lock
  // starts false.
  expect(uiStore.getState().agentDriving).toBe(false);

  // Driving the seeded thread to `running` flips the mirror on, and yielding flips it off.
  act(() => {
    value().store.getState().setSessionState(threadId, "running");
  });
  expect(uiStore.getState().agentDriving).toBe(true);
  act(() => {
    value().store.getState().setSessionState(threadId, "awaiting_input");
  });
  expect(uiStore.getState().agentDriving).toBe(false);

  // Unmount resets the lock so leaving the studio never strands it on.
  act(() => {
    value().store.getState().setSessionState(threadId, "running");
  });
  expect(uiStore.getState().agentDriving).toBe(true);
  unmount();
  expect(uiStore.getState().agentDriving).toBe(false);
});

test("a fresh conversation's id comes from the studio's ids seam", () => {
  const { value } = mountProvider(makeCtx(createUiStore(), { ids: sequentialStudioIds("thread") }));

  // The id is a function of the seam, so a host that needs the conversation ids to be
  // reproducible (a replay, a server render) gets them.
  expect(value().store.getState().order).toEqual(["thread-1"]);
});

test("a fresh conversation's id comes from the host's ids seam when the context names none", () => {
  const { value } = mountProvider(makeCtx(createUiStore()), {
    seams: { ids: sequentialStudioIds("host") },
  });

  expect(value().store.getState().order).toEqual(["host-1"]);
});

test("an in-chat confirmation resolves true on approve and clears the pending card", async () => {
  const { value } = mountProvider(makeCtx(createUiStore()));
  const threadId = threadOf(value());
  const confirmServerTool = sessionCapture.confirmServerTool;
  expect(confirmServerTool).not.toBeNull();

  // The card's sentence is the studio's own copy, reached through the words this provider
  // resolves and hands the engine.
  let decision: boolean | undefined;
  act(() => {
    void confirmServerTool?.({ name: "studio.itinerary.delete" }).then((approved) => {
      decision = approved;
    });
  });
  expect(value().store.getState().threads[threadId]?.pendingConfirmation).toEqual({
    name: "studio.itinerary.delete",
    summary: "Run the “studio.itinerary.delete” action?",
  });

  await act(async () => {
    value().resolveConfirmation(true);
  });
  await waitFor(() => expect(decision).toBe(true));
  expect(value().store.getState().threads[threadId]?.pendingConfirmation).toBeNull();
});

test("an agent-initiated client confirmation names the entities the tool is about to act on", () => {
  const { value } = mountProvider(makeCtx(createUiStore()));
  const threadId = threadOf(value());
  const clientConfirm = sessionCapture.clientConfirm;
  expect(clientConfirm).not.toBeNull();

  // The card's summary is the tool's localized body resolved WITH the request's values, which
  // reads sections of the words beyond the confirmation's own: the scope this provider resolves
  // has to carry them.
  act(() => {
    void clientConfirm?.({
      description: "Merge a segment with the one that follows it.",
      descriptionLabel: "confirm.mergeSegments.body",
      input: { itineraryId: "itin-1", segmentId: "seg-a" },
      name: "studio.itinerary.segment.merge",
      tone: "destructive",
      values: { first: "Approach", second: "Summit ridge" },
    });
  });

  const pending = value().store.getState().threads[threadId]?.pendingConfirmation;
  expect(pending?.name).toBe("studio.itinerary.segment.merge");
  expect(pending?.summary).toContain("“Approach”");
  expect(pending?.summary).toContain("“Summit ridge”");
  expect(pending?.summary).not.toContain("{{");
});

test("the host's recovery addendum reaches a failed call's recovery, and a new one the open conversations", () => {
  const ctx = makeCtx(createUiStore());
  const { rerender } = mountProvider(ctx, {
    recoveryAddendum: (tool, code) => (code === "upgrade-required" ? `Offer ${tool}.` : undefined),
  });
  const lookup = sessionCapture.recoveryFor;
  expect(lookup).not.toBeNull();

  expect(lookup?.("acme.tool", "upgrade-required")).toBe("Offer acme.tool.");
  expect(lookup?.("acme.tool", "conflict")).toBe(recoveryFor("acme.tool", "conflict"));

  // A new addendum reaches the session already built, through the engine's configuration.
  rerender(ctx, { recoveryAddendum: () => "Ask an administrator." });

  expect(sessionCapture.recoveryFor).toBe(lookup);
  expect(lookup?.("acme.tool", "upgrade-required")).toBe("Ask an administrator.");
});

test("with no recovery addendum a failed call reads the playbook's recovery alone", () => {
  mountProvider(makeCtx(createUiStore()));

  expect(sessionCapture.recoveryFor?.("acme.tool", "upgrade-required")).toBe(
    recoveryFor("acme.tool", "upgrade-required"),
  );
});

test("a session routes no server tool unless the host says its credential may", () => {
  // Under a publishable key a run calls no server tool and a list naming any is refused, so the
  // default names none; a host on the browser's own session turns routing on.
  mountProvider(makeCtx(createUiStore()));
  expect(sessionCapture.routesServerTools).toBeUndefined();

  cleanup();
  mountProvider(makeCtx(createUiStore()), { routesServerTools: true });
  expect(sessionCapture.routesServerTools).toBe(true);
});

test("a locale change reaches the next card through the engine's configuration", () => {
  const uiStore = createUiStore();
  const ctx = makeCtx(uiStore);
  const { rerender, value } = mountProvider(ctx);
  const threadId = threadOf(value());

  rerender(ctx, { language: "fr" });
  act(() => {
    void sessionCapture.confirmServerTool?.({ name: "studio.itinerary.delete" });
  });

  expect(value().store.getState().threads[threadId]?.pendingConfirmation?.summary).toBe(
    studioCopy.fr.confirm.serverToolFallback("studio.itinerary.delete"),
  );
});

test("a locale change reaches an open conversation's next error line through the engine's configuration", () => {
  const ctx = makeCtx(createUiStore());
  const { rerender, value } = mountProvider(ctx);
  const threadId = threadOf(value());
  const observer = sessionCapture.observer;
  expect(observer).not.toBeNull();

  // The session was built by the mount, in English; the error it reports after the change is
  // phrased with the copy the engine holds when the error arrives.
  rerender(ctx, { language: "fr" });
  act(() => {
    observer?.onError?.("busy", "rate-limited");
  });

  expect(value().store.getState().threads[threadId]?.transcript.at(-1)).toMatchObject({
    content: studioCopy.fr.prompt.errorRateLimited,
    role: "error",
  });
});

test("the host's membership refresh is asked when a run ends access-revoked, a new one included", () => {
  const ctx = makeCtx(createUiStore());
  const first = vi.fn();
  const { rerender, value } = mountProvider(ctx, { invalidateMemberships: first });
  const threadId = threadOf(value());
  const observer = sessionCapture.observer;
  expect(observer).not.toBeNull();

  act(() => {
    observer?.onError?.("", "access-revoked");
  });
  expect(first).toHaveBeenCalledOnce();
  expect(value().store.getState().threads[threadId]?.transcript.at(-1)).toMatchObject({
    content: studioCopy.en.prompt.errorAccessRevoked,
    role: "error",
  });

  // A refresh handed over later reaches the conversation already open.
  const next = vi.fn();
  rerender(ctx, { invalidateMemberships: next });
  act(() => {
    observer?.onError?.("", "access-revoked");
  });
  expect(next).toHaveBeenCalledOnce();
  expect(first).toHaveBeenCalledOnce();
});

/** withOrganization is a tool context whose open itinerary scopes a run, so a submit starts one. */
const withOrganization = (): StudioToolContext =>
  makeCtx(
    createUiStore({
      activeItinerary: { organization_id: "org-trips" } as UiState["activeItinerary"],
    }),
  );

/** unauthorized is the 401 the API answers a credential it no longer accepts. */
const unauthorized = () => Object.assign(new Error("unauthorized"), { status: 401 });

test("the host's sign-in seam is asked when a run's start is refused 401 under the browser's own session", async () => {
  clientDouble.current = clientRiding({ cookie: true });
  const ctx = withOrganization();
  const first = vi.fn();
  const { rerender, value } = mountProvider(ctx, { onSignInRefused: first });
  const threadId = threadOf(value());

  sessionCapture.startRefusal = unauthorized();
  await act(async () => {
    value().submit("Plan a loop from here");
  });

  await waitFor(() => expect(first).toHaveBeenCalledOnce());
  expect(value().store.getState().threads[threadId]?.transcript.at(-1)).toMatchObject({
    content: studioCopy.en.prompt.errorGeneric,
    role: "error",
  });

  // A seam handed over later reaches the conversation already open.
  const next = vi.fn();
  rerender(ctx, { onSignInRefused: next });
  sessionCapture.startRefusal = unauthorized();
  await act(async () => {
    value().submit("Plan a loop from here");
  });

  await waitFor(() => expect(next).toHaveBeenCalledOnce());
  expect(first).toHaveBeenCalledOnce();
});

test.each([
  [
    "a publishable key and its session token",
    { publishableKey: "pk_test", sessionToken: "sess_1" },
  ],
  ["a share token, signed in or not", { cookie: true, shareToken: "share_1" }],
  ["a secret key, which a browser never holds", {}],
])("the host's sign-in seam is never asked under %s", async (_credential, credential) => {
  // A 401 there refuses the key or the token the client carries, which no sign-in answers.
  clientDouble.current = clientRiding(credential);
  const onSignInRefused = vi.fn();
  const { value } = mountProvider(withOrganization(), { onSignInRefused });
  const threadId = threadOf(value());

  sessionCapture.startRefusal = unauthorized();
  await act(async () => {
    value().submit("Plan a loop from here");
  });

  // The refusal still surfaces its line.
  await waitFor(() =>
    expect(value().store.getState().threads[threadId]?.transcript.at(-1)).toMatchObject({
      content: studioCopy.en.prompt.errorGeneric,
      role: "error",
    }),
  );
  expect(onSignInRefused).not.toHaveBeenCalled();
});

test("the host's sign-in seam is not asked for a refusal that is not a 401", async () => {
  clientDouble.current = clientRiding({ cookie: true });
  const onSignInRefused = vi.fn();
  const invalidateMemberships = vi.fn();
  const { value } = mountProvider(withOrganization(), { invalidateMemberships, onSignInRefused });

  sessionCapture.startRefusal = Object.assign(new Error("forbidden"), { status: 403 });
  await act(async () => {
    value().submit("Plan a loop from here");
  });

  await waitFor(() => expect(invalidateMemberships).toHaveBeenCalledOnce());
  expect(onSignInRefused).not.toHaveBeenCalled();
});

test("a run is scoped to the open itinerary's organization, ahead of a zone's", async () => {
  const { value } = mountProvider(
    makeCtx(
      createUiStore({
        activeItinerary: { organization_id: "org-trips" } as UiState["activeItinerary"],
        activeZone: { organization_id: "org-zones" } as UiState["activeZone"],
      }),
    ),
  );

  await act(async () => {
    value().submit("Plan a loop from here");
  });

  await waitFor(() => expect(sessionCapture.starts.map((args) => args[1])).toEqual(["org-trips"]));
});

test("publishes the tab strip on the host registry while mounted, and withdraws it on unmount", () => {
  let strip: TabSurface | undefined;
  const registerTabs = vi.fn((surface: TabSurface) => {
    strip = surface;
  });
  const unregisterTabs = vi.fn();
  const { unmount, value } = mountProvider(makeCtx(createUiStore()), {
    registry: fakeStudioHostRegistry({ bus, registerTabs, unregisterTabs }),
  });

  // A tab verb dispatched from outside the co-pilot reaches its conversations through it.
  let opened = "";
  act(() => {
    opened = strip?.addCopilotTab() ?? "";
  });
  expect(value().store.getState().order).toEqual([threadOf(value()), opened]);
  expect(registerTabs).toHaveBeenCalledTimes(1);

  unmount();
  expect(unregisterTabs).toHaveBeenCalledTimes(1);
});

test("a provider that is not enabled builds no engine and registers no tab strip", () => {
  const configure = vi.spyOn(AgentThreadsEngine.prototype, "configure");
  const registerTabs = vi.fn();
  const uiStore = createUiStore();
  const { rerender, value } = mountProvider(makeCtx(uiStore), {
    enabled: false,
    registry: fakeStudioHostRegistry({ bus, registerTabs, unregisterTabs: vi.fn() }),
  });
  rerender(makeCtx(uiStore));

  // An entitled viewer is seeded no conversation, the panel's tab stays on Search, and every
  // command is answered by nothing.
  expect(configure).not.toHaveBeenCalled();
  expect(registerTabs).not.toHaveBeenCalled();
  expect(sessionCapture.sessions).toEqual([]);
  expect(value().store.getState().order).toEqual([]);
  expect(value().store.getState().activeTabId).toBe(SEARCH_TAB_ID);
  act(() => {
    value().newAiTab();
    value().submit("Add a loop");
  });
  expect(value().store.getState().order).toEqual([]);
  expect(uiStore.getState().agentDriving).toBe(false);
  configure.mockRestore();
});

test("flipping enabled keeps the tree beneath it mounted", () => {
  // A host whose co-pilot configuration arrives or leaves after mount turns the provider on or
  // off under a mounted studio, and every surface beneath it keeps its own state across that.
  const mounts = vi.fn();
  let captured: ReturnType<typeof useAgentThreads> | undefined;
  const Child = () => {
    useState(() => mounts());
    captured = useAgentThreads();

    return null;
  };
  const uiStore = createUiStore();
  const ctx = makeCtx(uiStore);
  const view = render(withStudio(ctx, <Child />, { enabled: false }));
  const read = () => captured as ReturnType<typeof useAgentThreads>;
  expect(read().store.getState().order).toEqual([]);

  view.rerender(withStudio(ctx, <Child />, { enabled: true }));
  const live = read().store;
  const threadId = live.getState().order[0] as string;
  expect(live.getState().order).toHaveLength(1);
  act(() => {
    live.getState().setSessionState(threadId, "running");
  });
  expect(uiStore.getState().agentDriving).toBe(true);

  // Turned off, the engine parks: the lock it mirrored is lowered and the readers see nothing.
  view.rerender(withStudio(ctx, <Child />, { enabled: false }));
  expect(uiStore.getState().agentDriving).toBe(false);
  expect(read().store.getState().order).toEqual([]);
  expect(read().store.getState().activeTabId).toBe(SEARCH_TAB_ID);

  // Turned on again, the same engine resumes with the conversation it held.
  view.rerender(withStudio(ctx, <Child />, { enabled: true }));
  expect(read().store).toBe(live);
  expect(read().store.getState().order).toEqual([threadId]);
  expect(mounts).toHaveBeenCalledTimes(1);
});

test("a viewer whose co-pilot entitlement arrives after mount lands on a conversation", () => {
  // A membership resolves and the co-pilot entitlement arrives without the studio remounting.
  // The engine the provider built for the withheld viewer follows the new answer itself.
  const viewer = fakeViewer();
  let strip: TabSurface | undefined;
  const registerTabs = vi.fn((surface: TabSurface) => {
    strip = surface;
  });
  const unregisterTabs = vi.fn();
  const { value } = mountProvider(makeCtx(createUiStore(), { viewer }), {
    registry: fakeStudioHostRegistry({ bus, registerTabs, unregisterTabs }),
  });

  // Withheld at mount: no conversation is seeded, and opening the co-pilot shows the withheld tab.
  expect(value().store.getState().order).toEqual([]);
  let revealed = "";
  act(() => {
    revealed = strip?.openCopilot() ?? "";
  });
  expect(revealed).toBe(WITHHELD_TAB_ID);

  act(() => {
    viewer.setEntitlements("copilot");
  });

  act(() => {
    revealed = strip?.openCopilot() ?? "";
  });
  expect(revealed).not.toBe(WITHHELD_TAB_ID);
  expect(value().store.getState().order).toEqual([revealed]);
  expect(value().store.getState().activeTabId).toBe(revealed);

  // One engine for the mount: the strip it registered is never let go.
  expect(registerTabs).toHaveBeenCalledTimes(1);
  expect(unregisterTabs).not.toHaveBeenCalled();
});

test("a viewer entitled after mount is restored the conversation the URL names", () => {
  // A membership resolves after a host has mounted, so a reload of a URL that names a
  // conversation meets a viewer withheld at first. The engine keeps what the URL named and
  // restores it, resuming the run it names, once the viewer is entitled.
  const viewer = fakeViewer();
  const write = vi.fn();
  const threadsUrl: AgentThreadsUrlSeam = {
    readOnce: () => ({ activeThreadId: "thread-a", threads: [{ id: "thread-a", runId: "run-a" }] }),
    write,
  };
  const { value } = mountProvider(makeCtx(createUiStore(), { viewer }), { threadsUrl });

  expect(value().store.getState().order).toEqual([]);

  act(() => {
    viewer.setEntitlements("copilot");
  });

  expect(value().store.getState().order).toEqual(["thread-a"]);
  expect(value().store.getState().activeTabId).toBe("thread-a");
  expect(sessionCapture.sessions.map((session) => session.resume.mock.calls)).toEqual([
    [["run-a"]],
  ]);
  // The URL is written with what the restore holds, so a reload after it reopens the same.
  expect(write.mock.calls.at(-1)?.[0]).toEqual({
    activeThreadId: "thread-a",
    threads: [{ id: "thread-a", runId: "run-a" }],
  });
});

test("a co-pilot revealed in the step its entitlement arrives keeps the conversation it opened", () => {
  // The engine hears the entitlement from the viewer and reads it where it acts, so a reveal
  // dispatched as the entitlement arrives lands on the conversation the engine seeded for it,
  // ahead of any render.
  const viewer = fakeViewer();
  let strip: TabSurface | undefined;
  const registerTabs = vi.fn((surface: TabSurface) => {
    strip = surface;
  });
  const { value } = mountProvider(
    makeCtx(createUiStore(), { ids: sequentialStudioIds("thread"), viewer }),
    { registry: fakeStudioHostRegistry({ bus, registerTabs }) },
  );
  const store = value().store;

  let revealed = "";
  act(() => {
    viewer.setEntitlements("copilot");
    revealed = strip?.openCopilot() ?? "";
  });

  expect(revealed).toBe("thread-1");
  expect(value().store).toBe(store);
  expect(value().store.getState().order).toEqual(["thread-1"]);
  expect(value().store.getState().activeTabId).toBe("thread-1");
  expect(registerTabs).toHaveBeenCalledTimes(1);
});

test("a co-pilot revealed in the step its entitlement arrives lands on the conversation the URL names", () => {
  const viewer = fakeViewer();
  const write = vi.fn();
  const threadsUrl: AgentThreadsUrlSeam = {
    readOnce: () => ({ activeThreadId: "thread-a", threads: [{ id: "thread-a", runId: "run-a" }] }),
    write,
  };
  let strip: TabSurface | undefined;
  const registerTabs = vi.fn((surface: TabSurface) => {
    strip = surface;
  });
  const { value } = mountProvider(
    makeCtx(createUiStore(), { ids: sequentialStudioIds("thread"), viewer }),
    { registry: fakeStudioHostRegistry({ bus, registerTabs }), threadsUrl },
  );

  let revealed = "";
  act(() => {
    viewer.setEntitlements("copilot");
    revealed = strip?.openCopilot() ?? "";
  });

  // The URL's conversation is restored before the reveal reads the strip, so the reveal focuses
  // it rather than opening a second one. The restore and the reveal each write the URL, and
  // both name it.
  expect(revealed).toBe("thread-a");
  expect(value().store.getState().order).toEqual(["thread-a"]);
  const named = { activeThreadId: "thread-a", threads: [{ id: "thread-a", runId: "run-a" }] };
  expect(write.mock.calls.map(([next]) => next)).toEqual([named, named]);
});

test("a viewer who loses the entitlement keeps the conversations already open", () => {
  // The engine is built once for the mount, so nothing drops them: the bus refuses that viewer
  // a new conversation, and the engine shows them the withheld tab by its own read.
  const viewer = fakeViewer();
  viewer.setEntitlements("copilot");
  const registerTabs = vi.fn();
  const { value } = mountProvider(makeCtx(createUiStore(), { viewer }), {
    registry: fakeStudioHostRegistry({ bus, registerTabs }),
  });
  const store = value().store;
  const open = [...store.getState().order];
  expect(open).toHaveLength(1);

  act(() => {
    viewer.setEntitlements();
  });

  expect(value().store).toBe(store);
  expect(store.getState().order).toEqual(open);
  expect(registerTabs).toHaveBeenCalledTimes(1);
});

test("unmounting denies a parked confirmation and clears its card", async () => {
  const { unmount, value } = mountProvider(makeCtx(createUiStore()));
  const store = value().store;
  const threadId = threadOf(value());

  let decision: boolean | undefined;
  act(() => {
    void sessionCapture
      .confirmServerTool?.({ name: "studio.itinerary.delete" })
      .then((approved) => {
        decision = approved;
      });
  });
  expect(store.getState().threads[threadId]?.pendingConfirmation).not.toBeNull();

  unmount();

  // A card whose resolver is gone is a button that does nothing: the decision is refused and
  // the card goes with it, so a remount over the same store shows no dead approval.
  await waitFor(() => expect(decision).toBe(false));
  expect(store.getState().threads[threadId]?.pendingConfirmation).toBeNull();
});

test("a command that arrives after unmount opens no run", async () => {
  const { unmount, value } = mountProvider(
    makeCtx(
      createUiStore({
        activeItinerary: { organization_id: "org-1" } as UiState["activeItinerary"],
      }),
    ),
  );
  const stale = value();
  const built = sessionCapture.sessions.length;

  unmount();
  await act(async () => {
    stale.submit("Plan a loop from here");
  });

  // Nothing watches the studio any more, so a run opened now could be neither seen nor
  // stopped, and its stream would outlive the page that asked for it.
  expect(sessionCapture.sessions).toHaveLength(built);
  expect(sessionCapture.starts).toEqual([]);
});

test("a new tool context neither republishes the tab strip nor clears the run's locks", () => {
  const uiStore = createUiStore();
  const registerTabs = vi.fn();
  const registry = fakeStudioHostRegistry({ bus, registerTabs });
  const { rerender, value } = mountProvider(makeCtx(uiStore), { registry });
  const threadId = threadOf(value());

  act(() => {
    value().store.getState().setSessionState(threadId, "running");
    uiStore.getState().agentLockEntity("segment", "seg-1");
  });

  // The host rebuilds its context whenever one of its inputs changes; the co-pilot's run is
  // the same run across all of them.
  for (let pass = 0; pass < 5; pass += 1) {
    rerender(makeCtx(uiStore), { registry });
  }

  expect(registerTabs).toHaveBeenCalledTimes(1);
  expect(uiStore.getState().agentDriving).toBe(true);
  expect(uiStore.getState().agentEditLocks).toEqual({ "segment/seg-1": true });
});

test("five re-renders subscribe once and configure on every render", () => {
  const subscribe = vi.spyOn(AgentThreadsEngine.prototype, "subscribe");
  const configure = vi.spyOn(AgentThreadsEngine.prototype, "configure");
  const ctx = makeCtx(createUiStore());
  const { rerender } = mountProvider(ctx);

  for (let pass = 0; pass < 5; pass += 1) {
    rerender(ctx);
  }

  expect(subscribe).toHaveBeenCalledTimes(1);
  expect(configure).toHaveBeenCalledTimes(6);
  expect(sessionCapture.sessions).toHaveLength(1);
});

test("StrictMode's remount leaves one live session per thread, its run resumed once", () => {
  const registerTabs = vi.fn();
  const unregisterTabs = vi.fn();
  const threadsUrl: AgentThreadsUrlSeam = {
    readOnce: () => ({ threads: [{ id: "thread-a", runId: "run-a" }] }),
    write: vi.fn(),
  };

  // `reactStrictMode` mounts the tree under a root-level StrictMode, the form under which React
  // replays every effect, so the park and the resume both run.
  render(
    withStudio(makeCtx(createUiStore()), null, {
      registry: fakeStudioHostRegistry({ bus, registerTabs, unregisterTabs }),
      threadsUrl,
    }),
    { reactStrictMode: true },
  );

  const [parked, live] = sessionCapture.sessions;
  expect(sessionCapture.sessions).toHaveLength(2);
  expect(parked?.dispose).toHaveBeenCalledTimes(1);
  expect(live?.dispose).not.toHaveBeenCalled();
  expect(live?.resume.mock.calls).toEqual([["run-a"]]);
  expect(registerTabs).toHaveBeenCalledTimes(2);
  expect(unregisterTabs).toHaveBeenCalledTimes(1);
});

test("renders on a server, where no effect runs and nothing opens", () => {
  const Active = () => <>{useAgentThreads().store.getState().activeTabId}</>;

  const html = renderToString(
    withStudio(makeCtx(createUiStore()), <Active />, {
      threadsUrl: {
        readOnce: () => ({
          activeThreadId: "thread-a",
          threads: [{ id: "thread-a", runId: null }],
        }),
        write: vi.fn(),
      },
    }),
  );

  expect(html).toContain("thread-a");
  expect(sessionCapture.sessions).toEqual([]);
});
