// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { Mountaya, MountayaConflictError } from "@mountaya/client";
import { MountayaProvider } from "@mountaya/client-react";
import type { AgentEngineConfig, AgentEngineState, AgentObserver } from "@mountaya/elements/agent";
import { cameraPlanGenerators, type RouteGeometry } from "@mountaya/elements/camera";
import {
  createUiStore,
  type StudioToolContext,
  type UiStoreApi,
  type VideoExport,
} from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { itineraryFixture } from "../../testing/itinerary.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's ScrollArea (transcript) reads matchMedia + ResizeObserver; happy-dom
// ships neither.
beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
});

afterEach(() => vi.unstubAllGlobals());

// The provider scopes the run to the WIZARD's itinerary organization, read off its cached detail
// (useVideoOrganizationId → the published itinerary read): resolve a loaded detail owned by
// the fixture organization so submit resolves the organization without a network.
vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useItinerary: () => ({ data: { ...itineraryFixture, segments: [], waypoints: [] } }),
}));

// useVideoOrganizationId reads the studio ctx (for the REST config) through
// useStudio; hand back the same ctx the provider is rendered with, held in a
// mutable slot the render helper fills.
const studioCtx = { current: {} as StudioToolContext };

/**
 * CapturedSession is the per-test handle on the faked director session, which `captured` holds:
 * the config the engine was built with (so a test can read the scoped bus the director
 * advertises), the observer the provider wired (so a test can drive the run lifecycle), and the
 * start/dispose spies (so a test can assert a submit opened a run and a Stop tore it down).
 */
interface CapturedSession {
  config: AgentEngineConfig;
  dispose: ReturnType<typeof vi.fn>;
  observer: AgentObserver;
  start: ReturnType<typeof vi.fn>;
}

let captured: CapturedSession | null = null;

// Fake the agent client: the engine captures its config (incl. the
// camera-scoped bus and the observer) and returns a session whose start/send
// resolve and whose dispose is a spy. The transport is a no-op: the director's
// run lifecycle is driven directly through the captured observer, so no SSE
// stream or fetch is needed.
vi.mock("@mountaya/elements/agent", async () => {
  const actual = await vi.importActual<typeof import("@mountaya/elements/agent")>(
    "@mountaya/elements/agent",
  );

  return {
    ...actual,
    // The host builds its engine with `new`: the stand-in keeps the real construction and lays
    // the double over what a case reads.
    AgentEngine: class extends actual.AgentEngine {
      constructor(config: AgentEngineConfig) {
        super(config);
        const start = vi.fn(async () => undefined);
        const dispose = vi.fn();
        captured = { config, dispose, observer: config.observer, start };
        Object.assign(this, {
          close: vi.fn(async () => undefined),
          dispose,
          resume: vi.fn(async () => undefined),
          send: vi.fn(async () => undefined),
          start,
        });
      }
    },
  };
});

const { DirectorChat } = await import("./DirectorChat.js");
const { DirectorChatProvider, useDirectorChatSurface } =
  await import("../providers/DirectorChatProvider.js");
const { WizardDirectingIndicator } = await import("./WizardDirectingIndicator.js");

// The director composer's autosize Textarea subscribes to FontFaceSet
// "loadingdone" on mount; happy-dom omits document.fonts, so provide an
// EventTarget covering add/remove.
Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });

const route: RouteGeometry = {
  line: [
    [6.86, 45.83],
    [6.9, 45.87],
  ],
};

/** seededVideo builds the open-wizard slice the store starts from. */
const seededVideo = (): VideoExport => ({
  itineraryId: "itin-1",
  plan: cameraPlanGenerators.smart(route, { targetDurationMs: 20_000 }),
  route,
  segmentId: null,
  status: { kind: "idle" },
  step: "camera",
});

/**
 * makeCtx builds the minimal tool context the director provider dispatches through: the UI
 * store seeded with an open wizard, so buildVideoSnapshot succeeds, and a client for the reads
 * the snapshot is assembled from. The director builds its OWN scoped bus internally, so the
 * context carries none: its handlers read `ctx.ui`.
 */
const makeCtx = (ui: UiStoreApi): StudioToolContext =>
  ({
    api: {
      client: new Mountaya({
        baseUrls: { rest: "https://api.test" },
        credential: { cookie: true },
      }),
    },
    capabilities: new Set(["authenticated", "editor"] as const),
    map: null,
    ui,
  }) as unknown as StudioToolContext;

/**
 * BesideDirectorSession draws its children once the provider states a surface, as the wizard
 * draws the director's own parts.
 */
const BesideDirectorSession = ({ children }: { readonly children: ReactNode }) =>
  useDirectorChatSurface() === null ? null : children;

const renderDirector = (): UiStoreApi => {
  const ui = createUiStore();
  ui.getState().setVideoExport(seededVideo());
  const ctx = makeCtx(ui);
  studioCtx.current = ctx;

  // The run's organization comes from the WIZARD's own itinerary detail (the
  // mocked useItinerary above), deliberately NOT from an active itinerary, which
  // stays unset here to pin that decoupling.
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {/* The conversation opens its run on the credential the nearest client provider
          carries, so the harness supplies one rather than stubbing the read: what the
          transport is built FROM is the thing under test here. */}
      <MountayaProvider
        client={
          new Mountaya({ baseUrls: { rest: "https://api.test" }, credential: { cookie: true } })
        }
      >
        <StudioProvider data={{ store: ui }}>
          <MantineProvider>
            <DirectorChatProvider ctx={ctx}>
              <BesideDirectorSession>
                <DirectorChat />
                <WizardDirectingIndicator />
              </BesideDirectorSession>
            </DirectorChatProvider>
          </MantineProvider>
        </StudioProvider>
      </MountayaProvider>
    </QueryClientProvider>,
  );

  return ui;
};

/**
 * submitInstruction types an instruction and sends it, which builds the director
 * session (the engine is built lazily on the first submit, so this is what
 * populates `captured`). Returns once the session is built.
 */
const submitInstruction = async (text: string) => {
  const textarea = await screen.findByPlaceholderText(/Describe the camera moves/);
  fireEvent.change(textarea, { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(captured).not.toBeNull());
};

/**
 * drive flushes a session-lifecycle transition through the captured observer.
 * The observer writes the per-mount store outside React's event system, so the
 * write is wrapped in act so the dependent components re-render before assertions.
 */
const drive = (state: AgentEngineState) => {
  act(() => captured?.observer.onStateChange?.(state));
};

beforeEach(() => {
  captured = null;
});

test("renders the composer and submitting routes through the session", async () => {
  renderDirector();

  const textarea = await screen.findByPlaceholderText(/Describe the camera moves/);
  fireEvent.change(textarea, { target: { value: "orbit the summit" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));

  // The submit opened the director run through the session: the message, the run's
  // organization id (the active itinerary's owner), and the captured video snapshot (the
  // open wizard's plan) are passed to start.
  await waitFor(() => expect(captured?.start).toHaveBeenCalled());
  const [message, organizationId, context] = captured?.start.mock.calls[0] ?? [];
  expect(message).toBe("orbit the summit");
  // The run is scoped to the organization that owns the active itinerary.
  expect(organizationId).toBe(itineraryFixture.organization_id);
  // The run context carries the current Camera Plan so the director starts
  // knowing the shots it is about to edit.
  expect(context).toMatchObject({ plan: { mode: "smart" } });
  // It names the wizard's own itinerary, always. Nothing here describes that itinerary (no
  // cache, and the editor holds none), so the run is told its id alone, and never null.
  expect(context).toMatchObject({ itinerary: { id: "itin-1" } });
  expect(Object.keys((context as { itinerary: object }).itinerary)).toEqual(["id"]);

  // The user's instruction lands in the transcript as its own turn.
  expect(screen.getByText("orbit the summit")).toBeTruthy();
});

test("the composer swaps Send for Stop while the director drives the camera", async () => {
  renderDirector();
  const textarea = (await screen.findByPlaceholderText(
    /Describe the camera moves/,
  )) as HTMLTextAreaElement;
  expect(textarea.disabled).toBe(false);

  await submitInstruction("fly the ridge");

  // A streaming turn keeps the textarea live for drafting the next instruction
  // (the co-pilot idiom the shared composer carries) while the send control
  // morphs into the run's Stop, so no second instruction can be submitted.
  drive("running");
  await waitFor(() => expect(screen.queryByRole("button", { name: "Send" })).toBeNull());
  expect(screen.getAllByRole("button", { name: "Stop" }).length).toBeGreaterThan(0);
  expect(textarea.disabled).toBe(false);

  // Settling restores the send control for the next instruction.
  drive("awaiting_input");
  await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeTruthy());
});

test("the directing indicator shows while running and Stop tears the run down", async () => {
  renderDirector();

  // Idle: no directing scrim.
  expect(screen.queryByText("Directing the camera…")).toBeNull();

  // The director reads `running` from the moment its instruction is sent.
  await submitInstruction("circle the peak");
  await waitFor(() =>
    expect(screen.getAllByText("Directing the camera…").length).toBeGreaterThan(0),
  );

  // Capture the live session's dispose before Stop: stop() disposes it and swaps
  // in a fresh session (which reassigns `captured`), so the assertion must hold the
  // disposed session's spy, not its replacement's.
  const dispose = captured?.dispose;

  // Stop disposes the live session (aborting its stream). Two Stops are live
  // while directing (the stage indicator's and the composer's morphed send),
  // and both run the same teardown; the indicator's is the first in the tree.
  const [stop] = screen.getAllByRole("button", { name: "Stop" });
  fireEvent.click(stop as HTMLButtonElement);
  expect(dispose).toHaveBeenCalled();
});

test("the director session is scoped to the studio.video.* camera verbs only", async () => {
  renderDirector();
  await submitInstruction("orbit the summit");

  // The session is built over the camera-scoped bus, so the manifest it advertises
  // to the model carries only the studio.video.* camera-direction vocabulary: the
  // director cannot reach an itinerary or map edit.
  const manifest = captured?.config.bus.manifest(new Set(["authenticated", "editor"]));
  const names = (manifest ?? []).map((entry) => entry.name).sort();
  expect(names).toEqual([
    "studio.video.mode.set",
    "studio.video.orbit",
    "studio.video.plan.get",
    "studio.video.shot.add",
    "studio.video.shot.addHold",
    "studio.video.shot.remove",
    "studio.video.shot.set",
  ]);
});

test("a streamed tool summary labels the activity line while directing", async () => {
  renderDirector();
  await submitInstruction("pan across the valley");

  drive("running");
  act(() => captured?.observer.onToolActivity?.("Added an orbit of 1 turn at 0.5."));

  // The activity line tracks the latest camera verb the director ran. Both the
  // chat's activity line and the directing indicator's secondary line surface the
  // summary, so it appears more than once.
  await waitFor(() =>
    expect(screen.getAllByText("Added an orbit of 1 turn at 0.5.").length).toBeGreaterThan(0),
  );
});

test("a run error lands as an error turn in the shared transcript", async () => {
  renderDirector();
  await submitInstruction("orbit the summit");

  // The observer's error routes through the shared resolver onto an error TURN
  // (the same copy and the same lane the co-pilot renders), not a transient
  // composer line.
  act(() => captured?.observer.onError?.("busy", "rate-limited"));

  expect(
    await screen.findByText("The assistant is busy right now. Please try again in a moment."),
  ).toBeTruthy();
});

test("a camera verb lands as a permanent activity row that settles in place", async () => {
  renderDirector();
  await submitInstruction("add a shot at the halfway point");

  act(() => {
    captured?.observer.onToolCall?.("studio.video.shot.add", { at: 0.5 }, "call-1");
  });

  // The running row names the verb at its chronological position.
  expect(await screen.findByText("studio.video.shot.add")).toBeTruthy();

  act(() => {
    captured?.observer.onToolResult?.("call-1", {
      status: "ok",
      summary: "Added a camera shot at 0.5.",
    });
  });

  // Settled in place: the row keeps its slot and swaps to the outcome summary:
  // nothing the run did flashes and vanishes.
  expect(await screen.findByText("Added a camera shot at 0.5.")).toBeTruthy();
});

test("a 409 not-configured start shows the setup copy in the transcript", async () => {
  renderDirector();

  // Fire the submit: the session builds synchronously (populating `captured`)
  // while start runs on a microtask after the context snapshot resolves, so the
  // rejection is installed before start is invoked. The rejecting start mirrors
  // the gateway when the organization lost its AI credential between opening the wizard
  // and starting the run.
  const textarea = await screen.findByPlaceholderText(/Describe the camera moves/);
  fireEvent.change(textarea, { target: { value: "orbit the summit" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(captured).not.toBeNull();
  captured?.start.mockRejectedValueOnce(
    new MountayaConflictError("not configured", 409, [
      { extensions: { code: "AI_PROVIDER_NOT_CONFIGURED" }, message: "not configured" },
    ]),
  );

  // The failure maps onto the same not-configured copy the co-pilot's setup path
  // uses, as an error turn; the composer re-enables for after the credential fix.
  expect(
    await screen.findByText("This organization has no AI provider configured yet."),
  ).toBeTruthy();
  expect((textarea as HTMLTextAreaElement).disabled).toBe(false);
});

test("a run started over the itinerary the editor holds is told its name and its counts", async () => {
  // The wizard was opened for the itinerary the editor has open, so the summary reads that
  // record: the director learns the route's name and rough shape with the id.
  const ui = renderDirector();
  act(() => {
    ui.getState().setActiveItinerary({ ...itineraryFixture, id: "itin-1", name: "Tour du Mont" });
  });

  await submitInstruction("orbit the summit");
  await waitFor(() => expect(captured?.start).toHaveBeenCalled());

  const [, , context] = captured?.start.mock.calls[0] ?? [];
  expect(context).toMatchObject({
    itinerary: {
      id: "itin-1",
      name: "Tour du Mont",
      segmentCount: itineraryFixture.segments.length,
      waypointCount: itineraryFixture.waypoints.length,
    },
  });
});
