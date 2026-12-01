// @vitest-environment happy-dom

import { MantineProvider, rem } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { UnitFormatOptions } from "@mountaya/elements/profile";
import {
  createUiStore,
  registerStudioTools,
  type StudioToolContext,
  type SuggestionCandidate,
} from "@mountaya/studio";
import { createStudioHandlers } from "@mountaya/studio/handlers";
import { studioStrings } from "@mountaya/studio/strings";
import { emptyStudioToolBus, fakeStudioToolContext } from "@mountaya/studio/testing";

import { StudioProvider } from "../../headless/providers/studio.js";
import { SWATCH_SIZE } from "../../rules/sizing.js";
import { SuggestionResultRow } from "./SuggestionResultRow.js";

// The checking bus with every studio tool registered: the row reads what the keep answers, so
// each answer is the handler's own and is held to its tool's stated output.
const bus = emptyStudioToolBus();
registerStudioTools(bus, createStudioHandlers());
const store = createUiStore();
const ctx: StudioToolContext = fakeStudioToolContext({
  bus,
  capabilities: new Set(["authenticated", "editor", "embedding"]),
  ui: store,
});
// The runner takes every spy off before each test, so the spy on the bus is set per test.
let dispatch = vi.spyOn(bus, "dispatch");

/** unitFormat renders the row metrics in metric/English so the assertions are stable. */
const unitFormat: UnitFormatOptions = {
  language: "en",
  length: "metric",
  pace: "per-time",
  slope: "degrees",
  temperature: "celsius",
};

/**
 * candidate builds one suggestion candidate with sensible metrics, overridable per
 * test (the seed, the kept flag, the ascent). The geometry is a minimal LineString:
 * the row never reads it, but the candidate shape requires one. The summary is a real
 * string so a test can prove the row never renders it as a name.
 */
const candidate = (overrides: Partial<SuggestionCandidate> = {}): SuggestionCandidate => ({
  analysis: {
    slopeInfo: [],
    speedInfo: [],
    surfaceInfo: [],
    trailDifficultyInfo: [],
    wayTypeInfo: [],
  },
  ascentMeters: 320,
  color: "#fa5252",
  descentMeters: 300,
  distanceMeters: 12400,
  durationSeconds: 9000,
  elevation: {
    altitudeMax: 0,
    altitudeMin: 0,
    ascent: 320,
    descent: 300,
    gradientMax: 0,
    gradientMin: 0,
  },
  geometry: {
    coordinates: [
      [6, 45],
      [6.1, 45.1],
    ],
    type: "LineString",
  },
  kept: false,
  seed: 7,
  summary: "A scenic loop",
  ...overrides,
});

const renderRow = (props: {
  candidate: SuggestionCandidate;
  keptCount?: number;
  selected?: boolean;
}) =>
  render(
    <MantineProvider>
      <MountayaElementsProvider>
        <StudioProvider data={{ bus: bus, context: ctx, store: store }}>
          <SuggestionResultRow
            candidate={props.candidate}
            keptCount={props.keptCount ?? 0}
            selected={props.selected ?? false}
            unitFormat={unitFormat}
          />
        </StudioProvider>
      </MountayaElementsProvider>
    </MantineProvider>,
  );

beforeEach(() => {
  dispatch = vi.spyOn(bus, "dispatch");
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
  store.getState().closeSuggest();
  store.getState().setMapAlert(null);
  vi.unstubAllGlobals();
});

test("the row shows the candidate's color in a swatch", () => {
  const { container } = renderRow({ candidate: candidate({ color: "#15aabf" }) });

  // The candidate's color paints a swatch (Mantine renders it as an inline
  // background-color), so the row reads as the same hue the map preview draws.
  const swatch = container.querySelector("[style*='background-color']") as HTMLElement | null;
  expect(swatch).toBeTruthy();
  expect(swatch?.style.backgroundColor).toBe("#15aabf");
});

test("the swatch is drawn at the editor rows' size, the size the conversation's card draws it at", () => {
  const { container } = renderRow({ candidate: candidate() });

  const swatch = container.querySelector(".mantine-ColorSwatch-root") as HTMLElement;
  expect(swatch.style.getPropertyValue("--cs-size")).toBe(rem(SWATCH_SIZE));
});

test("the swatch sits on the left and the pin checkbox on the right", () => {
  const { container } = renderRow({ candidate: candidate() });

  const swatch = container.querySelector("[style*='background-color']") as HTMLElement;
  const checkbox = screen.getByRole("checkbox");

  // The color swatch is the row's left spine and the keep/pin checkbox closes it on
  // the right: the swatch precedes the checkbox in document order (mirroring the
  // segment editor row: color left, control right).
  expect(swatch.compareDocumentPosition(checkbox) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("the row body reads distance, ascent, and duration", () => {
  renderRow({ candidate: candidate() });

  // All three metrics ride on the row's single metric line so the candidates can be
  // compared at a glance without opening each.
  expect(screen.getByText("12.4 km")).toBeTruthy();
  expect(screen.getByText("320 m")).toBeTruthy();
  expect(screen.getByText("2h 30m")).toBeTruthy();
});

test("the row does not render the route name", () => {
  const { container } = renderRow({ candidate: candidate({ summary: "A scenic loop" }) });

  // The server summary is not read as a name: the metrics carry the row, so the summary
  // text never appears.
  expect(screen.queryByText("A scenic loop")).toBeNull();
  // Nor is there an empty-summary positional fallback.
  expect(container.textContent).not.toContain("Option");
});

test("a flat route drops the ascent, leaving distance and duration", () => {
  renderRow({ candidate: candidate({ ascentMeters: 0 }) });

  // With no ascent the trend glyph and its value drop; the line reads distance ·
  // duration, with no caption glyph left on it.
  const distance = screen.getByText("12.4 km");
  expect(distance).toBeTruthy();
  expect(screen.getByText("2h 30m")).toBeTruthy();
  expect(screen.queryByText("320 m")).toBeNull();
  expect(distance.closest(".mantine-Group-root")?.querySelector("svg")).toBeNull();
});

test("the row carries no action menu", () => {
  renderRow({ candidate: candidate() });

  // The row's only interactive controls are the pin checkbox and the preview body:
  // there is no `…` menu trigger and no Start-from menu item (the CTA lives below the
  // results box in the list, not per row).
  expect(screen.queryByRole("button", { name: "Suggestion actions" })).toBeNull();
  expect(screen.queryByText("Start from this itinerary")).toBeNull();
});

test("clicking the row body previews the candidate by seed", () => {
  renderRow({ candidate: candidate({ seed: 42 }) });

  // The metric line is the preview target; clicking it draws this route on the map.
  fireEvent.click(screen.getByText("12.4 km"));
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.suggest.select", { seed: 42 });
});

test("hovering anywhere on the row previews the candidate", () => {
  const { container } = renderRow({ candidate: candidate({ seed: 42 }) });

  // The whole row is the preview target, not just the metric button: the same action
  // hovering the co-pilot's in-chat suggestion card takes. The row is the outermost
  // Group, which is the first one in document order (the metric line nests inside it).
  const row = container.querySelector(".mantine-Group-root") as HTMLElement;

  fireEvent.mouseEnter(row);
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.suggest.select", { seed: 42 });
});

test("focusing the row previews the candidate, so a keyboard reaches the same route", () => {
  renderRow({ candidate: candidate({ seed: 42 }) });

  // Tabbing onto the row's metric button previews exactly what sweeping the pointer
  // over the row previews, mirroring the chat card's focus handler.
  fireEvent.focusIn(screen.getByRole("button"));
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.suggest.select", { seed: 42 });
});

test("focusing the pin checkbox does NOT preview the candidate", () => {
  renderRow({ candidate: candidate({ seed: 42 }) });

  // Focus bubbles, so without the checkbox's own guard a Tab onto the pin would repaint
  // the map with a route the user never asked to look at. Pinning is not previewing.
  fireEvent.focusIn(screen.getByRole("checkbox"));
  expect(dispatch).not.toHaveBeenCalled();
});

test("the previewed row marks itself selected and reads its metrics bolder", () => {
  const { container } = renderRow({ candidate: candidate(), selected: true });

  // data-selected is the hook the frame paints the primary edge from; the distance
  // renders at the bolder weight, the same emphasis the chat card's previewed row uses.
  expect(container.querySelector("[data-selected]")).toBeTruthy();
  expect((screen.getByText("12.4 km") as HTMLElement).style.fontWeight).toBe("600");
});

test("the pin checkbox dispatches toggleKeep for the candidate", () => {
  renderRow({ candidate: candidate({ seed: 9 }) });

  fireEvent.click(screen.getByRole("checkbox"));
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.suggest.toggleKeep", { seed: 9 });
});

test("the pin checkbox is self-describing through its aria-label, with no Keep wording", () => {
  renderRow({ candidate: candidate() });

  // The checkbox carries no visible "Keep" label: the section label + its tooltip
  // explain pinning, so the row chrome stays clean.
  expect(screen.getByRole("checkbox", { name: "Pin this itinerary" })).toBeTruthy();
  expect(screen.queryByText("Keep")).toBeNull();
});

test("the pin checkbox is disabled once the pin cap is reached for an unpinned row", () => {
  renderRow({ candidate: candidate({ kept: false }), keptCount: 3 });

  expect((screen.getByRole("checkbox") as HTMLInputElement).disabled).toBe(true);
});

test("a pinned row past the cap keeps its checkbox enabled so it can be unpinned", () => {
  renderRow({ candidate: candidate({ kept: true }), keptCount: 3 });

  expect((screen.getByRole("checkbox") as HTMLInputElement).disabled).toBe(false);
});

test("a keep the cap refuses tells the reader how many pins a set carries", async () => {
  // The row was rendered under the cap and a third pin landed since (a run's, or another
  // row's): the keep answers `capped`, and the row says why nothing was pinned.
  store.getState().openSuggest();
  store
    .getState()
    .setSuggestionCandidates(
      [
        candidate({ kept: true, seed: 1 }),
        candidate({ kept: true, seed: 2 }),
        candidate({ kept: true, seed: 3 }),
        candidate({ kept: false, seed: 4 }),
      ],
      [1, 2, 3, 4],
    );
  renderRow({ candidate: candidate({ kept: false, seed: 4 }), keptCount: 2 });

  await act(async () => {
    fireEvent.click(screen.getByRole("checkbox"));
  });

  expect(store.getState().suggestSession?.candidates.find((entry) => entry.seed === 4)?.kept).toBe(
    false,
  );
  expect(store.getState().mapAlert).toMatchObject({
    level: "info",
    message: studioStrings.en.suggest.resultsHint,
  });
});

test("a keep that lands raises no notice", async () => {
  store.getState().openSuggest();
  store.getState().setSuggestionCandidates([candidate({ kept: false, seed: 4 })], [4]);
  renderRow({ candidate: candidate({ kept: false, seed: 4 }) });

  await act(async () => {
    fireEvent.click(screen.getByRole("checkbox"));
  });

  expect(store.getState().suggestSession?.candidates[0]?.kept).toBe(true);
  expect(store.getState().mapAlert).toBeNull();
});
