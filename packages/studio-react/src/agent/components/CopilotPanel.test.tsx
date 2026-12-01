// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { AgentEngineConfig } from "@mountaya/elements/agent";
import {
  createStaticViewer,
  createUiStore,
  type StudioToolContext,
  type ToolBus,
  type UiState,
} from "@mountaya/studio";
import { SEARCH_TAB_ID, WITHHELD_TAB_ID } from "@mountaya/studio/agent";
import { inertStudioSaveFile } from "@mountaya/studio/seams";

import { StudioCopilotProvider, type StudioCopilotSeam } from "../../headless/providers/copilot.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { StudioHostRegistryProvider } from "../../host/providers/hostRegistry.js";
import { fakeStudioHostRegistry } from "../../testing/hostRegistry.js";

/**
 * The panel reads its threads through the provider, which opens a transport over the host's
 * client. Nothing here streams, so the data family is stubbed at its own specifier, the same
 * call the provider's own suite makes.
 */
vi.mock("@mountaya/client-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@mountaya/client-react")>()),
  useMountaya: () => ({}),
  useMountayaOrNull: () => ({}),
}));

// The provider builds a session per thread at mount. A stand-in keeps every run closed, since
// what is under test is which body the panel shows before anything is sent.
vi.mock("@mountaya/elements/agent", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mountaya/elements/agent")>();

  return {
    ...actual,
    // The host builds its engine with `new`: the stand-in keeps the real construction and lays
    // the double over what a case reads.
    AgentEngine: class extends actual.AgentEngine {
      constructor(config: AgentEngineConfig) {
        super(config);
        Object.assign(this, {
          close: vi.fn(async () => undefined),
          dispose: vi.fn(),
          resume: vi.fn(async () => undefined),
          send: vi.fn(async () => undefined),
          start: vi.fn(async () => undefined),
        });
      }
    },
  };
});

const { AgentThreadsProvider, useAgentThreads } =
  await import("../providers/AgentThreadsProvider.js");
const { CopilotPanel } = await import("./CopilotPanel.js");
const { usePromptPanel } = await import("../providers/PromptPanelConversation.js");

afterEach(cleanup);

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

// The composer's autosize textarea subscribes to the document's font set on mount, which
// happy-dom omits: an event target covers the add and the remove.
Object.defineProperty(document, "fonts", { configurable: true, value: new EventTarget() });

const bus = { dispatch: vi.fn() } as unknown as ToolBus<StudioToolContext>;

const PERSONAL_HEADLINE = "Co-pilot needs an organization";
const NO_RESOURCE_HEADLINE = "Open a resource to begin";

const NO_ACCESS_HEADLINE = "Co-pilot needs edit access";
const SETUP_HEADLINE = "Set up the co-pilot";
const PANEL_TITLE = "AI co-pilot";
const COMPOSER = "Message the assistant";

/** What the host's co-pilot binding answers for the organization of the open resource. */
type CopilotAnswer = ReturnType<StudioCopilotSeam>;

/** A member of an organization with a provider configured: the conversation's own state. */
const available: CopilotAnswer = {
  availability: {
    canConfigure: false,
    configured: true,
    loading: false,
    notConfigured: false,
    writable: true,
  },
  modelLine: null,
  withheldNotice: null,
  setupAction: null,
};

/** What a case changes about the studio the panel is mounted in. */
interface PanelCase {
  /** The host's co-pilot answer. Absent, the studio has no co-pilot binding. */
  readonly copilot?: CopilotAnswer;
  /** Whether the viewer holds the co-pilot entitlement. Held unless a case withholds it. */
  readonly entitled?: boolean;
  /** Told each time the panel asks the host's seam, with the organization it asks for. */
  readonly onAsk?: (organizationId: string | undefined) => void;
}

/**
 * openOver mounts the panel over a studio holding `seed`, then reveals it the way the engine
 * does: on the seeded conversation for an entitled viewer, and on the withheld tab for a
 * withheld one, who is seeded none.
 *
 * @returns The threads the panel reads, and the studio's store.
 */
const openOver = (seed: Partial<UiState>, options: PanelCase = {}) => {
  const uiStore = createUiStore(seed);
  const entitled = options.entitled ?? true;
  const ctx: StudioToolContext = {
    capabilities: new Set(["authenticated", "editor"]),
    map: null,
    saveFile: inertStudioSaveFile,
    ui: uiStore,
    viewer: createStaticViewer({ getUserId: () => "user-1", hasEntitlement: () => entitled }),
  };

  let threads: ReturnType<typeof useAgentThreads> | undefined;
  const Capture = () => {
    threads = useAgentThreads();

    return null;
  };

  const panel = (
    <AgentThreadsProvider>
      <Capture />
      <CopilotPanel />
    </AgentThreadsProvider>
  );
  const answer = options.copilot;
  const { onAsk } = options;
  const seam: StudioCopilotSeam | null =
    answer === undefined
      ? null
      : (organizationId) => {
          onAsk?.(organizationId);

          return answer;
        };

  render(
    <QueryClientProvider client={new QueryClient()}>
      <MountayaElementsProvider>
        <MantineProvider env="test">
          <StudioProvider data={{ bus, context: ctx, store: uiStore }}>
            <StudioHostRegistryProvider registry={fakeStudioHostRegistry({ bus })}>
              {seam === null ? (
                panel
              ) : (
                <StudioCopilotProvider seam={seam}>{panel}</StudioCopilotProvider>
              )}
            </StudioHostRegistryProvider>
          </StudioProvider>
        </MantineProvider>
      </MountayaElementsProvider>
    </QueryClientProvider>,
  );

  const store = (threads as ReturnType<typeof useAgentThreads>).store;
  act(() => {
    store.getState().setActiveTab(store.getState().order[0] ?? WITHHELD_TAB_ID);
  });

  return { store, uiStore };
};

/** An itinerary an organization owns, which is what the organization's own gates are read for. */
const organizationItinerary = {
  activeItinerary: { organization_id: "org-a" } as UiState["activeItinerary"],
};

test("over a personal itinerary, the panel says the co-pilot needs an organization", () => {
  openOver({ activeItinerary: { organization_id: null } as UiState["activeItinerary"] });

  expect(screen.getByText(PERSONAL_HEADLINE)).not.toBeNull();
  expect(
    screen.getByText(
      "The co-pilot works on itineraries and zones that belong to an organization, not on those in your personal space.",
    ),
  ).not.toBeNull();
  // The card that asks for a resource to be opened would name the one already open.
  expect(screen.queryByText(NO_RESOURCE_HEADLINE)).toBeNull();
});

test("over a personal zone, the panel says the same", () => {
  openOver({ activeZone: { organization_id: null } as UiState["activeZone"] });

  expect(screen.getByText(PERSONAL_HEADLINE)).not.toBeNull();
  expect(screen.queryByText(NO_RESOURCE_HEADLINE)).toBeNull();
});

test("over an organization's itinerary, the panel goes on to the organization's own gates", () => {
  // A studio with no co-pilot binding answers every organization as not writable, so the
  // access card stands in: what matters is that neither resource card does.
  openOver({ activeItinerary: { organization_id: "org-a" } as UiState["activeItinerary"] });

  expect(screen.getByText("Co-pilot needs edit access")).not.toBeNull();
  expect(screen.queryByText(PERSONAL_HEADLINE)).toBeNull();
  expect(screen.queryByText(NO_RESOURCE_HEADLINE)).toBeNull();
});

test("the host's notice stands ahead of every other gate", () => {
  // A withheld viewer is shown what the host shows in place of the conversation, whatever the
  // open resource would otherwise say: here a personal itinerary, whose own card stays away.
  openOver(
    { activeItinerary: { organization_id: null } as UiState["activeItinerary"] },
    {
      copilot: { ...available, withheldNotice: <p>The co-pilot is not part of this agreement.</p> },
      entitled: false,
    },
  );

  expect(screen.getByText("The co-pilot is not part of this agreement.")).not.toBeNull();
  expect(screen.queryByText(PERSONAL_HEADLINE)).toBeNull();
  expect(screen.queryByRole("textbox", { name: COMPOSER })).toBeNull();
});

test("a viewer withheld the co-pilot, under a host that shows no notice, is drawn no composer", () => {
  // The engine seeds a withheld viewer no conversation and drops what they send, so a composer
  // here would take a message and lose it. The host states nothing to show in its place, so
  // the panel has nothing to draw and stays closed.
  openOver(organizationItinerary, { copilot: available, entitled: false });

  expect(screen.queryByRole("textbox", { name: COMPOSER })).toBeNull();
  expect(screen.queryByText(PANEL_TITLE)).toBeNull();
});

test.each([
  ["false", false],
  ["an empty string", ""],
])(
  "a withheld viewer under a host that states its notice as %s is drawn no panel",
  (_spelling, notice) => {
    // The seam's member admits every node, and `showNotice && <Card />` answers `false`. React
    // draws nothing for it, so the panel stays closed as it does for a notice stated as null.
    openOver(organizationItinerary, {
      copilot: { ...available, withheldNotice: notice },
      entitled: false,
    });

    expect(screen.queryByText(PANEL_TITLE)).toBeNull();
    expect(screen.queryByRole("textbox", { name: COMPOSER })).toBeNull();
  },
);

test("a withheld viewer under a host that states its notice as zero is drawn no composer", () => {
  // `count && <Card />` answers `0`, which React draws as a number. The panel opens on it, and
  // the body branches on the gate's answer and never on its truthiness, so the zero stands in
  // the conversation's place.
  openOver(organizationItinerary, {
    copilot: { ...available, withheldNotice: 0 },
    entitled: false,
  });

  expect(screen.getByText(PANEL_TITLE)).not.toBeNull();
  expect(screen.queryByRole("textbox", { name: COMPOSER })).toBeNull();
});

test("with a zone being drawn for no organization yet, the panel asks for a resource", () => {
  openOver(
    { zoneEditSession: { intent: "create" } as UiState["zoneEditSession"] },
    { copilot: available },
  );

  expect(screen.getByText(NO_RESOURCE_HEADLINE)).not.toBeNull();
  expect(screen.queryByRole("textbox", { name: COMPOSER })).toBeNull();
});

test("while the organization's answer loads, a loader stands in for the access cards", () => {
  // Every flag reads false until the membership and the configuration resolve, so the card for
  // no access would flash for a reader who has it.
  const loading = {
    ...available,
    availability: { ...available.availability, configured: false, loading: true, writable: false },
  };
  openOver(organizationItinerary, { copilot: loading });

  expect(document.querySelector(".mantine-Loader-root")).not.toBeNull();
  expect(screen.queryByText(NO_ACCESS_HEADLINE)).toBeNull();
  expect(screen.queryByText(SETUP_HEADLINE)).toBeNull();
});

test("a reader with no write role in the organization is told so, ahead of the setup card", () => {
  const readOnly = {
    ...available,
    availability: {
      ...available.availability,
      configured: false,
      notConfigured: true,
      writable: false,
    },
  };
  openOver(organizationItinerary, { copilot: readOnly });

  expect(screen.getByText(NO_ACCESS_HEADLINE)).not.toBeNull();
  expect(screen.queryByText(SETUP_HEADLINE)).toBeNull();
});

test("an organization with no provider configured shows the setup card, with the host's control", () => {
  const unconfigured = {
    ...available,
    availability: { ...available.availability, configured: false, notConfigured: true },
    setupAction: <button type="button">Open the console</button>,
  };
  openOver(organizationItinerary, { copilot: unconfigured });

  expect(screen.getByText(SETUP_HEADLINE)).not.toBeNull();
  expect(screen.getByRole("button", { name: "Open the console" })).not.toBeNull();
  expect(screen.queryByRole("textbox", { name: COMPOSER })).toBeNull();
});

test("a member of a configured organization reaches the conversation", () => {
  openOver(organizationItinerary, { copilot: available });

  expect(screen.getByRole("textbox", { name: COMPOSER })).not.toBeNull();
  expect(screen.queryByText(NO_ACCESS_HEADLINE)).toBeNull();
});

test("one render of the panel asks the host's seam once", () => {
  // The seam is the host's function, and it may call hooks and build elements: the panel reads
  // every member it needs off one answer. A move to another organization's itinerary renders
  // the panel once, so it asks once.
  const asked: string[] = [];
  const { uiStore } = openOver(organizationItinerary, {
    copilot: available,
    onAsk: (organizationId) => {
      asked.push(organizationId ?? "none");
    },
  });
  asked.length = 0;

  act(() => {
    uiStore.setState({
      activeItinerary: { organization_id: "org-b" } as UiState["activeItinerary"],
    });
  });

  expect(asked).toEqual(["org-b"]);
});

test("the close control returns to Search, and is held while a chat runs", () => {
  const { store, uiStore } = openOver(organizationItinerary, { copilot: available });
  const threadId = store.getState().order[0] as string;

  // Closing slides the panel, and the Stop control inside it, out of reach: the control is
  // dead for as long as any chat runs, and its name says why.
  act(() => {
    store.getState().setSessionState(threadId, "running");
  });
  expect(uiStore.getState().agentDriving).toBe(true);
  const held = screen.getByRole("button", {
    name: "Close the co-pilot (The co-pilot is working. Closing would hide the Stop control.)",
  });
  expect((held as HTMLButtonElement).disabled).toBe(true);

  act(() => {
    store.getState().setSessionState(threadId, "awaiting_input");
  });
  vi.mocked(bus.dispatch).mockClear();
  fireEvent.click(screen.getByRole("button", { name: "Close the co-pilot" }));

  expect(bus.dispatch).toHaveBeenCalledWith(expect.anything(), "studio.tabs.switch", {
    tabId: SEARCH_TAB_ID,
  });
});

test("a node the host places in the panel reads the panel's state", () => {
  // The host's notice and its setup control are drawn inside the panel's own provider, so a
  // component of the host's there reads what the panel's parts read.
  const Notice = (): ReactNode => <p>{`Would ask: ${usePromptPanel().placeholder}`}</p>;
  openOver(organizationItinerary, {
    copilot: { ...available, withheldNotice: <Notice /> },
    entitled: false,
  });

  expect(screen.getByText("Would ask: Add 300 m of ascent and show the hillshade")).not.toBeNull();
});
