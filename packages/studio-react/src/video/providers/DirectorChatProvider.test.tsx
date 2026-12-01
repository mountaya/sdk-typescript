// @vitest-environment happy-dom

import { act, cleanup, render } from "@testing-library/react";
import { Activity, type ReactNode, useEffect } from "react";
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
  type UiStoreApi,
} from "@mountaya/studio";
import { DirectorChatEngine, type RecoveryAddendum, recoveryFor } from "@mountaya/studio/agent";
import { inertStudioSaveFile } from "@mountaya/studio/seams";

import { studioCopy, studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";

/**
 * The provider is a binding over `DirectorChatEngine`, whose behaviour `@mountaya/studio`'s own
 * suite asserts: the run's scope, the fault lines, the stop and the park. What is asserted here
 * is the binding: that the wizard's organization and the studio's words reach the engine on
 * every render, that a mount resumes it and an unmount parks it, and that a render, a remount
 * and a server render each do what the engine's lifecycle promises.
 *
 * The conversation's transport resolves the nearest client, stubbed at its own specifier, and
 * the session is a recording double, so nothing streams.
 */
vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useMountaya: () => ({}),
}));

/**
 * closes records what the gateway is posted for a run no session holds: the close a wizard that
 * goes away for good sends for the run its park kept.
 */
const closes = vi.hoisted(() => ({ sent: [] as [runId: string, input: unknown][] }));

vi.mock("../../agent/hooks/useAgentChatTransport.js", () => ({
  useAgentChatTransport: () => transport,
}));

const transport = vi.hoisted(() => ({
  sendInput: async (runId: string, input: unknown) => {
    closes.sent.push([runId, input]);
  },
}));

/** The organization the wizard's itinerary belongs to, as a case sets it. */
const wizard = vi.hoisted(() => ({ organizationId: null as string | null }));

vi.mock("../hooks/useVideoOrganizationId.js", () => ({
  useVideoOrganizationId: () => wizard.organizationId,
}));

/** One session the engine built: the gate and the observer it was handed, and its spies. */
interface CapturedSession {
  readonly confirmServerTool: (confirmation: ServerToolConfirmation) => Promise<boolean>;
  readonly dispose: ReturnType<typeof vi.fn>;
  readonly observer: AgentObserver;
  readonly recoveryFor: RecoveryLookup | undefined;
  readonly start: ReturnType<typeof vi.fn>;
}

const captured = vi.hoisted(() => ({ sessions: [] as CapturedSession[] }));

vi.mock("@mountaya/elements/agent", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mountaya/elements/agent")>();
  const double = (config: {
    confirmServerTool: (confirmation: ServerToolConfirmation) => Promise<boolean>;
    observer: AgentObserver;
    recoveryFor?: RecoveryLookup | undefined;
  }) => {
    const session: CapturedSession = {
      confirmServerTool: config.confirmServerTool,
      // A real session reports `ended` through its observer when it is disposed, so a case
      // reads the conversation a teardown actually leaves.
      dispose: vi.fn(() => config.observer.onStateChange?.("ended")),
      observer: config.observer,
      recoveryFor: config.recoveryFor,
      start: vi.fn(() => new Promise<void>(() => undefined)),
    };
    captured.sessions.push(session);

    return {
      close: vi.fn(async () => undefined),
      dispose: session.dispose,
      resume: vi.fn(() => new Promise<void>(() => undefined)),
      routeTools: vi.fn(async () => undefined),
      send: vi.fn(async () => undefined),
      start: session.start,
    };
  };

  return {
    ...actual,
    // The host builds its engine with `new`: the stand-in keeps the real construction and lays
    // the double over what a case reads.
    AgentEngine: class extends actual.AgentEngine {
      constructor(config: AgentEngineConfig) {
        super(config);
        Object.assign(this, double(config));
      }
    },
  };
});

const { DirectorChatProvider, useDirectorChat, useDirectorChatSurface } =
  await import("./DirectorChatProvider.js");

afterEach(cleanup);

beforeEach(() => {
  captured.sessions = [];
  closes.sent = [];
  wizard.organizationId = "org-1";
});

/** makeCtx is the minimal tool context the director dispatches through. */
const makeCtx = (ui: UiStoreApi): StudioToolContext => ({
  capabilities: new Set(["authenticated", "editor"]),
  map: null,
  saveFile: inertStudioSaveFile,
  ui,
  viewer: createStaticViewer(),
});

/** The languages a case renders the studio in. */
type Language = "en" | "fr";

/**
 * BesideDirector draws its children once the provider states a surface, as the wizard draws the
 * director's own parts: the session starts in the commit the provider mounts in, and its
 * surface is there for the next.
 */
const BesideDirector = ({ children }: { readonly children: ReactNode }) =>
  useDirectorChatSurface() === null ? null : children;

/** tree mounts the provider under the studio seams it reads its words from. */
const tree = (
  ctx: StudioToolContext,
  children: ReactNode,
  language: Language = "en",
  recoveryAddendum?: RecoveryAddendum,
) => (
  <StudioProvider data={{ store: ctx.ui }} i18n={{ language, studioTranslations }}>
    <DirectorChatProvider ctx={ctx} recoveryAddendum={recoveryAddendum}>
      <BesideDirector>{children}</BesideDirector>
    </DirectorChatProvider>
  </StudioProvider>
);

/** mount renders the provider and returns the context value the wizard reads. */
const mount = (
  ctx: StudioToolContext,
  options: {
    readonly reactStrictMode?: boolean;
    readonly recoveryAddendum?: RecoveryAddendum;
  } = {},
) => {
  let value: ReturnType<typeof useDirectorChat> | undefined;
  const Capture = () => {
    value = useDirectorChat();

    return null;
  };
  const view = render(tree(ctx, <Capture />, "en", options.recoveryAddendum), {
    reactStrictMode: options.reactStrictMode,
  });

  return {
    rerender: (language?: Language, recoveryAddendum = options.recoveryAddendum) =>
      view.rerender(tree(ctx, <Capture />, language, recoveryAddendum)),
    unmount: view.unmount,
    value: () => value as ReturnType<typeof useDirectorChat>,
  };
};

/** settle lets the promise chain a submit starts run to its end. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test("a submit opens the run on the wizard itinerary's organization, read on the latest render", async () => {
  wizard.organizationId = null;
  const { rerender, value } = mount(makeCtx(createUiStore()));

  // The itinerary's detail lands after the mount: the render that carries it is the one the
  // next instruction is scoped by.
  wizard.organizationId = "org-2";
  rerender();
  await act(async () => {
    value().submit("Orbit the summit");
    await settle();
  });

  expect(captured.sessions[0]?.start.mock.calls[0]?.slice(0, 2)).toEqual([
    "Orbit the summit",
    "org-2",
  ]);
});

test("a language change reaches an open conversation's next confirmation and error line", () => {
  const confirm = vi.fn(async (_request: ConfirmationRequest) => true);
  const { rerender, value } = mount({ ...makeCtx(createUiStore()), confirm });
  act(() => {
    value().submit("Orbit the summit");
  });
  const [session] = captured.sessions;

  // The session was built in the language of the first instruction's render, and the words it
  // raises after the change are read through the engine's configuration when it raises them.
  rerender("fr");
  act(() => {
    void session?.confirmServerTool({ name: "studio.itinerary.delete" });
    session?.observer.onError?.("busy", "rate-limited");
  });

  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({
      description: studioCopy.fr.confirm.serverToolFallback("studio.itinerary.delete"),
    }),
  );
  expect(value().store.getState().transcript.at(-1)).toMatchObject({
    content: studioCopy.fr.prompt.errorRateLimited,
    role: "error",
  });
});

test("the host's recovery addendum reaches a failed camera verb's recovery, read on the latest render", () => {
  const { rerender, value } = mount(makeCtx(createUiStore()), {
    recoveryAddendum: (tool, code) => (code === "upgrade-required" ? `Offer ${tool}.` : undefined),
  });
  act(() => {
    value().submit("Orbit the summit");
  });
  const [session] = captured.sessions;

  expect(session?.recoveryFor?.("studio.video.mode.set", "upgrade-required")).toBe(
    "Offer studio.video.mode.set.",
  );
  expect(session?.recoveryFor?.("studio.video.mode.set", "conflict")).toBe(
    recoveryFor("studio.video.mode.set", "conflict"),
  );

  // A new addendum reaches the session already built, through the engine's configuration.
  rerender("en", () => "Ask an administrator.");

  expect(session?.recoveryFor?.("studio.video.mode.set", "upgrade-required")).toBe(
    "Ask an administrator.",
  );
});

test("directing follows the run, and a stop parks the conversation on a fresh session", () => {
  const { value } = mount(makeCtx(createUiStore()));

  act(() => {
    value().submit("Orbit the summit");
  });
  const [first] = captured.sessions;
  act(() => {
    first?.observer.onStateChange?.("running");
  });
  expect(value().directing).toBe(true);

  act(() => {
    value().stop();
  });

  expect(value().directing).toBe(false);
  expect(first?.dispose).toHaveBeenCalledTimes(1);
  expect(captured.sessions).toHaveLength(2);
});

test("unmounting aborts the run, and a command that arrives after it opens nothing", async () => {
  const { unmount, value } = mount(makeCtx(createUiStore()));
  act(() => {
    value().submit("Orbit the summit");
  });
  const stale = value();
  const [first] = captured.sessions;
  act(() => {
    first?.observer.onRunId?.("run-1");
    first?.observer.onStateChange?.("running");
  });

  unmount();
  stale.submit("Pull back");

  expect(first?.dispose).toHaveBeenCalledTimes(1);
  expect(captured.sessions).toHaveLength(1);

  await settle();
  stale.submit("Pull back again");

  expect(captured.sessions).toHaveLength(1);
});

test("a wizard that goes away for good asks the gateway to close its run", async () => {
  // The unmount parks the engine, which keeps the run for a subscriber to come. None comes: the
  // wizard is gone, so the run is closed then, and not at the gateway's own timeout.
  const { unmount, value } = mount(makeCtx(createUiStore()));
  act(() => {
    value().submit("Orbit the summit");
  });
  const stale = value();
  const [first] = captured.sessions;
  act(() => {
    first?.observer.onRunId?.("run-1");
    first?.observer.onStateChange?.("running");
  });

  unmount();
  await settle();

  expect(closes.sent).toEqual([["run-1", { type: "close" }]]);
  // The run is closed and nothing can resume it, so the conversation holds no run id.
  expect(stale.store.getState()).toMatchObject({ runId: null, state: "awaiting_input" });
});

test("StrictMode's remount closes no run: the wizard is still there", async () => {
  const { value } = mount(makeCtx(createUiStore()), { reactStrictMode: true });
  act(() => {
    value().submit("Orbit the summit");
  });
  const [first] = captured.sessions;
  act(() => {
    first?.observer.onRunId?.("run-1");
    first?.observer.onStateChange?.("running");
  });

  await settle();

  expect(closes.sent).toEqual([]);
  expect(value().store.getState()).toMatchObject({ runId: "run-1", state: "running" });
});

test("five re-renders subscribe once and configure on every render", () => {
  const subscribe = vi.spyOn(DirectorChatEngine.prototype, "subscribe");
  const configure = vi.spyOn(DirectorChatEngine.prototype, "configure");
  const { rerender } = mount(makeCtx(createUiStore()));

  for (let pass = 0; pass < 5; pass += 1) {
    rerender();
  }

  // The mount is two renders of the session: its own, and the one the surface it states brings.
  expect(subscribe).toHaveBeenCalledTimes(1);
  expect(configure).toHaveBeenCalledTimes(7);
});

test("StrictMode's remount leaves the engine live for the next instruction", () => {
  const subscribe = vi.spyOn(DirectorChatEngine.prototype, "subscribe");
  // `reactStrictMode` mounts the tree under a root-level StrictMode, the form under which React
  // replays every effect.
  const { value } = mount(makeCtx(createUiStore()), { reactStrictMode: true });

  act(() => {
    value().submit("Orbit the summit");
  });

  expect(subscribe).toHaveBeenCalledTimes(2);
  expect(captured.sessions).toHaveLength(1);
  expect(value().store.getState().transcript.at(-1)).toMatchObject({ role: "user" });
});

test("renders on a server, where no effect runs, no surface is stated and nothing opens", () => {
  const Surface = () => <>{useDirectorChatSurface() === null ? "no director" : "a director"}</>;
  const ctx = makeCtx(createUiStore());

  const html = renderToString(
    <StudioProvider data={{ store: ctx.ui }}>
      <DirectorChatProvider ctx={ctx}>
        <Surface />
      </DirectorChatProvider>
    </StudioProvider>,
  );

  // A session states its surface in an effect, so a server draws the wizard with no director.
  expect(html).toContain("no director");
  expect(captured.sessions).toEqual([]);
});

test("a provider that is not enabled builds no engine, and its children keep their place as it is enabled", () => {
  const built = vi.spyOn(DirectorChatEngine.prototype, "subscribe");
  const ctx = makeCtx(createUiStore());
  const mounts = { count: 0 };
  const Kept = () => {
    useEffect(() => {
      mounts.count += 1;
    }, []);

    return <>{useDirectorChatSurface() === null ? "no director" : "a director"}</>;
  };
  const gated = (enabled: boolean) => (
    <StudioProvider data={{ store: ctx.ui }}>
      <DirectorChatProvider ctx={ctx} enabled={enabled}>
        <Kept />
      </DirectorChatProvider>
    </StudioProvider>
  );

  const view = render(gated(false));
  expect(view.container.textContent).toBe("no director");
  expect(built).not.toHaveBeenCalled();

  view.rerender(gated(true));
  expect(view.container.textContent).toBe("a director");
  expect(built).toHaveBeenCalledTimes(1);

  view.rerender(gated(false));
  expect(view.container.textContent).toBe("no director");
  // One mount across the two changes: the session comes and goes beside the children.
  expect(mounts.count).toBe(1);
});

test("a surface React hides and shows again takes a fresh director, which runs", async () => {
  // Hiding tears the subscription down as an unmount does, so the run is closed. The surface
  // comes back with its state, and the engine that state holds is ended: the binding replaces
  // it, where keeping it would leave a chat whose every instruction does nothing.
  const ctx = makeCtx(createUiStore());
  let value: ReturnType<typeof useDirectorChat> | undefined;
  const Capture = () => {
    value = useDirectorChat();

    return null;
  };
  const shown = (mode: "hidden" | "visible") => (
    <Activity mode={mode}>{tree(ctx, <Capture />)}</Activity>
  );
  const view = render(shown("visible"));
  act(() => {
    value?.submit("Orbit the summit");
  });
  const first = value?.store;
  act(() => {
    captured.sessions[0]?.observer.onRunId?.("run-1");
    captured.sessions[0]?.observer.onStateChange?.("running");
  });

  view.rerender(shown("hidden"));
  await act(settle);
  expect(closes.sent).toEqual([["run-1", { type: "close" }]]);

  view.rerender(shown("visible"));
  await act(settle);
  const sessionsBefore = captured.sessions.length;
  await act(async () => {
    value?.submit("Pull back");
    await settle();
  });

  expect(value?.store).not.toBe(first);
  expect(captured.sessions.length).toBe(sessionsBefore + 1);
  expect(captured.sessions.at(-1)?.start.mock.calls[0]?.[0]).toBe("Pull back");
});
