// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import {
  createUiStore,
  registerStudioTools,
  type StudioToolContext,
  type SuggestionCandidate,
  type UiStoreApi,
} from "@mountaya/studio";
import { createStudioHandlers } from "@mountaya/studio/handlers";
import { emptyStudioToolBus, fakeStudioToolContext } from "@mountaya/studio/testing";

import { StudioProvider } from "../../headless/providers/studio.js";
import { SuggestionResultsList } from "./SuggestionResultsList.js";

// The checking bus with every studio tool registered. The context's store is the one a case
// seeds, set at render, and the runner takes every spy off before each test, so the spy on the
// bus is set per test.
const bus = emptyStudioToolBus();
registerStudioTools(bus, createStudioHandlers());
const ctx: StudioToolContext = fakeStudioToolContext({
  bus,
  capabilities: new Set(["authenticated", "editor", "embedding"]),
});
let dispatch = vi.spyOn(bus, "dispatch");

const makeCandidate = (seed: number): SuggestionCandidate => ({
  analysis: {
    slopeInfo: [],
    speedInfo: [],
    surfaceInfo: [],
    trailDifficultyInfo: [],
    wayTypeInfo: [],
  },
  ascentMeters: 100,
  color: "#fa5252",
  descentMeters: 100,
  distanceMeters: 10000,
  durationSeconds: 7200,
  elevation: {
    altitudeMax: 0,
    altitudeMin: 0,
    ascent: 100,
    descent: 100,
    gradientMax: 0,
    gradientMin: 0,
  },
  geometry: { coordinates: [], type: "MultiLineString" },
  kept: false,
  seed,
  summary: "",
});

/** seed opens a suggest session and lands the given candidates through the store. */
const seed = (candidates: SuggestionCandidate[]): UiStoreApi => {
  const ui = createUiStore();
  ui.getState().openSuggest();
  ui.getState().setSuggestionCandidates(
    candidates,
    candidates.map((candidate) => candidate.seed),
  );

  return ui;
};

/** seedEmpty opens a suggest session that resolved with no candidates. */
const seedEmpty = (): UiStoreApi => {
  const ui = createUiStore();
  ui.getState().openSuggest();
  ui.getState().setSuggestionStatus({ kind: "ready" });

  return ui;
};

const renderList = (ui: UiStoreApi, noResults = false) => {
  // One context for the suite, bound to the store the case seeded: a handler reads the
  // session the list is drawn from.
  ctx.ui = ui;

  return render(
    <StudioProvider data={{ bus: bus, context: ctx, store: ui }}>
      <MantineProvider>
        <MountayaElementsProvider>
          <SuggestionResultsList noResults={noResults} />
        </MountayaElementsProvider>
      </MantineProvider>
    </StudioProvider>,
  );
};

beforeEach(() => {
  dispatch = vi.spyOn(bus, "dispatch");
  // The header's info tooltip opens through Mantine's floating UI, which reads
  // matchMedia + ResizeObserver on mount.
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

test("frames the candidates in a labeled bordered box, one row each, with the count", () => {
  const { container } = renderList(seed([makeCandidate(1), makeCandidate(2), makeCandidate(3)]));

  // The dimmed field-style label heads the frame, the count rides the right of the
  // header, and each candidate is one direct child of the bordered box.
  expect(screen.getByText("Suggested itineraries")).toBeTruthy();
  expect(screen.getByText("3")).toBeTruthy();

  const box = container.querySelector(".mtya-suggestion-list-box") as HTMLElement;
  expect(box).toBeTruthy();
  expect(box.children).toHaveLength(3);
});

test("renders the empty state inside the bordered box under the same header", () => {
  const { container } = renderList(seedEmpty(), true);

  // The header still reads even with nothing found, and the empty-state explainer
  // lives INSIDE the bordered box (its single child) rather than as a bare block.
  expect(screen.getByText("Suggested itineraries")).toBeTruthy();
  expect(screen.getByText("No itineraries found")).toBeTruthy();

  const box = container.querySelector(".mtya-suggestion-list-box") as HTMLElement;
  expect(box).toBeTruthy();
  expect(box.children).toHaveLength(1);
  expect(box.querySelector(".mtya-suggestion-list-empty-row")).toBeTruthy();
  expect(box.textContent).toContain("No itineraries found");
});

test("hovering a row in the frame previews that candidate", () => {
  const { container } = renderList(seed([makeCandidate(1), makeCandidate(2)]));

  const box = container.querySelector(".mtya-suggestion-list-box") as HTMLElement;
  fireEvent.mouseEnter(box.children[1] as HTMLElement);

  // Each direct child of the frame is one row, and the whole row previews: the frame's
  // hover paint and the preview cover exactly the same area.
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.suggest.select", { seed: 2 });
});

test("keeps the pin hint in the info tooltip, not inline in the chrome", () => {
  renderList(seed([makeCandidate(1)]));

  // The hint rides the header's info tooltip (opened on hover), so it is not rendered
  // inline as a line of chrome.
  expect(screen.queryByText(/Pin up to three/)).toBeNull();
});

test("renders no Start-from button: the commit affordance lives in the form footer", () => {
  const ui = seed([makeCandidate(1), makeCandidate(2)]);
  // Even with a candidate previewed, the list never renders the commit button: the
  // Start-from CTA lives in the form's footer beside the regenerate action.
  ui.getState().selectSuggestionCandidate(2);

  renderList(ui);

  expect(screen.queryByRole("button", { name: "Start from this itinerary" })).toBeNull();
});

test("the pin hint's tooltip is written in the tooltip's own colour", async () => {
  // The tooltip inverts with the colour scheme: dark on light in the dark scheme. A label
  // that forces white is drawn white on that light background and cannot be read.
  renderList(seed([makeCandidate(1)]));

  fireEvent.mouseEnter(
    screen.getByRole("img", { name: "Pin up to three to carry them into the next set." }),
  );

  const label = await screen.findByText("Pin up to three to carry them into the next set.");
  expect(label.getAttribute("style") ?? "").not.toMatch(/white/);
});
