// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import {
  createUiStore,
  registerStudioTools,
  type StudioToolContext,
  type StudioToolOutputs,
  type ToolResultOf,
} from "@mountaya/studio";
import { createStudioHandlers, overrideStudioHandler } from "@mountaya/studio/handlers";
import { emptyStudioToolBus, fakeStudioToolContext } from "@mountaya/studio/testing";

import {
  StudioBillingGateProvider,
  type StudioBillingGateSeam,
} from "../../headless/providers/billingGate.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { SuggestFormActions } from "./SuggestFormActions.js";

/** What `studio.itinerary.suggest.startFrom` answers. */
type Started = ToolResultOf<StudioToolOutputs, "studio.itinerary.suggest.startFrom">;

/** What `studio.itinerary.suggest.generate` answers. */
type Generated = ToolResultOf<StudioToolOutputs, "studio.itinerary.suggest.generate">;

/**
 * What the next start answers. The real one routes the selected candidate through a client, so
 * the suite stands it in, and a case that wants the start left out swaps this for a promise it
 * settles.
 */
let startAnswer: () => Promise<Started> | Started = () => ({
  data: { staged: true },
  ok: true,
  summary: "Staged.",
});

// The checking bus with every studio tool registered, so each answer the footer's buttons are
// handed is held to its tool's stated output. The two verbs that reach a client are stood in.
const bus = emptyStudioToolBus();
registerStudioTools(
  bus,
  overrideStudioHandler(
    overrideStudioHandler(
      createStudioHandlers(),
      "studio.itinerary.suggest.startFrom",
      () => () => startAnswer(),
    ),
    "studio.itinerary.suggest.generate",
    () => (): Generated => ({
      data: { candidates: [], count: 0, next: "" },
      ok: true,
      summary: "Generated.",
    }),
  ),
);
const store = createUiStore();
const ctx: StudioToolContext = fakeStudioToolContext({
  bus,
  capabilities: new Set(["authenticated", "editor", "embedding"]),
  ui: store,
});
// The runner takes every spy off before each test, so the spy on the bus is set per test.
let dispatch = vi.spyOn(bus, "dispatch");

/** The verbs dispatched through the bus, in order. */
const dispatchedNames = (): string[] => dispatch.mock.calls.map(([, name]) => String(name));

/**
 * The node the host offers where the reader's agreement sets the limit.
 *
 * Written out here rather than asserted as a string this package ships, because it does not
 * belong to the studio: the agreement, its limits and what the host offers about them are the
 * host's. What this suite is about is WHERE and WHILE the studio places it.
 */
const LIMIT_PROMPT = "the host's limit prompt";

/**
 * The host's billing binding, as the studio reads it.
 *
 * `limitPrompt` carries NO gate of its own (that is the seam's contract), and it is why the
 * placement below is load-bearing rather than cosmetic: a host prompt rendered unconditionally
 * shows to readers it cannot apply to, wearing whatever number their (absent) ceiling resolves
 * to.
 */
const billingGate: StudioBillingGateSeam = () => ({
  handleRefusal: () => false,
  limitPrompt: <span>{LIMIT_PROMPT}</span>,
});

interface Overrides {
  atLimit?: boolean;
  canGenerate?: boolean;
  exhausted?: boolean;
  generating?: boolean;
  hasSelection?: boolean;
  limit?: number;
  suggestLabel?: string;
}

const renderActions = (overrides: Overrides = {}) =>
  render(
    <MantineProvider>
      <MountayaElementsProvider>
        <StudioProvider data={{ bus: bus, context: ctx, store: store }}>
          <StudioBillingGateProvider seam={billingGate}>
            <SuggestFormActions
              atLimit={overrides.atLimit ?? false}
              canGenerate={overrides.canGenerate ?? true}
              exhausted={overrides.exhausted ?? false}
              generating={overrides.generating ?? false}
              hasSelection={overrides.hasSelection ?? false}
              limit={overrides.limit ?? 3}
              suggestLabel={overrides.suggestLabel ?? "Suggest itineraries"}
            />
          </StudioBillingGateProvider>
        </StudioProvider>
      </MountayaElementsProvider>
    </MantineProvider>,
  );

beforeEach(() => {
  dispatch = vi.spyOn(bus, "dispatch");
  startAnswer = () => ({ data: { staged: true }, ok: true, summary: "Staged." });
  // The at-limit Suggest button wears a Mantine Tooltip; stub the browser observers it
  // reaches for so the tooltip renders under happy-dom.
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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("renders only the Suggest button, filled, when no candidate is selected", () => {
  renderActions({ hasSelection: false });

  // With nothing previewed the footer is the single Suggest verb; no Start-from
  // button. The Suggest button keeps the theme's filled variant (no demoted default).
  const buttons = screen.getAllByRole("button");
  expect(buttons).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Start from this itinerary" })).toBeNull();

  const suggest = screen.getByRole("button", { name: "Suggest itineraries" });
  expect(suggest.getAttribute("data-variant")).not.toBe("default");
});

test("renders Start-from first (filled) then Suggest (demoted) when a candidate is selected", () => {
  renderActions({ hasSelection: true });

  const startButton = screen.getByRole("button", { name: "Start from this itinerary" });
  const suggest = screen.getByRole("button", { name: "Suggest itineraries" });

  // Start-from precedes Suggest in document order so it reads as the primary on top.
  expect(
    startButton.compareDocumentPosition(suggest) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  // Start-from is the single filled primary; Suggest demotes to the Mantine default.
  expect(startButton.getAttribute("data-variant")).not.toBe("default");
  expect(suggest.getAttribute("data-variant")).toBe("default");
});

test("the Start-from button carries no icon", () => {
  renderActions({ hasSelection: true });

  // The explicit verb carries the meaning, so the button takes no leading icon (no
  // svg lives inside it).
  const startButton = screen.getByRole("button", { name: "Start from this itinerary" });
  expect(startButton.querySelector("svg")).toBeNull();
});

test("clicking Start-from dispatches the start with a generated name", async () => {
  renderActions({ hasSelection: true });

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Start from this itinerary" }));
  });

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.suggest.startFrom", {
    itineraryName: expect.any(String),
    segmentName: "Segment #1",
  });
});

test("the Start-from button is held while its own start is out", async () => {
  // The start routes the candidate before it stages anything: a second press would stage a
  // second draft under a second generated name.
  let answer: (started: Started) => void = () => {};
  const out = new Promise<Started>((resolve) => {
    answer = resolve;
  });
  startAnswer = () => out;
  renderActions({ hasSelection: true });

  const startButton = () => screen.getByRole("button", { name: "Start from this itinerary" });

  await act(async () => {
    fireEvent.click(startButton());
  });

  expect(startButton().hasAttribute("data-loading")).toBe(true);

  await act(async () => {
    fireEvent.click(startButton());
  });

  expect(dispatchedNames()).toEqual(["studio.itinerary.suggest.startFrom"]);

  await act(async () => {
    answer({ data: { staged: true }, ok: true, summary: "Staged." });
    await out;
  });

  expect(startButton().hasAttribute("data-loading")).toBe(false);
});

test("the Start-from button is disabled while a generation is out", () => {
  // The batch that lands replaces the candidates, so a start pressed meanwhile would stage a
  // route the list no longer shows.
  renderActions({ generating: true, hasSelection: true });

  expect(
    (screen.getByRole("button", { name: "Start from this itinerary" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
});

test("clicking Suggest dispatches the generate tool", () => {
  renderActions();

  fireEvent.click(screen.getByRole("button", { name: "Suggest itineraries" }));
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.suggest.generate", {});
});

test("the Suggest button is disabled while the pool is exhausted", () => {
  // A regenerate under spent constraints is futile, so exhausted gates the button
  // even when the inputs otherwise allow a generation.
  renderActions({ canGenerate: true, exhausted: true });

  expect(
    (screen.getByRole("button", { name: "Suggest itineraries" }) as HTMLButtonElement).disabled,
  ).toBe(true);
});

test("the Suggest button is disabled when generation is not yet allowed", () => {
  renderActions({ canGenerate: false });

  expect(
    (screen.getByRole("button", { name: "Suggest itineraries" }) as HTMLButtonElement).disabled,
  ).toBe(true);
});

test("the Suggest button is disabled at the itinerary limit", () => {
  // At the itinerary limit the Suggest button is held even when the inputs otherwise allow
  // a generation, so a reader cannot start a batch whose itinerary the limit refuses.
  renderActions({ atLimit: true, canGenerate: true });

  expect(
    (screen.getByRole("button", { name: "Suggest itineraries" }) as HTMLButtonElement).disabled,
  ).toBe(true);
});

test("the Suggest button stays enabled below the itinerary limit", () => {
  renderActions({ atLimit: false, canGenerate: true });

  expect(
    (screen.getByRole("button", { name: "Suggest itineraries" }) as HTMLButtonElement).disabled,
  ).toBe(false);
});

test("the host's limit prompt is placed at the limit", () => {
  renderActions({ atLimit: true, canGenerate: true });

  expect(screen.getByText(LIMIT_PROMPT)).not.toBeNull();
});

test("the host's limit prompt is withheld below the limit", () => {
  // The prompt hides itself for nobody: the seam hands over a NODE, and the studio decides
  // where and while it applies. Rendered unconditionally, it would tell every reader,
  // including those with no itinerary limit, that they had reached one.
  renderActions({ atLimit: false, canGenerate: true });

  expect(screen.queryByText(LIMIT_PROMPT)).toBeNull();
});
