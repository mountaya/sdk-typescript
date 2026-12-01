// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { SearchSnapshot } from "@mountaya/elements/search";
import { createUiStore } from "@mountaya/studio";

import type { StudioContextValue } from "../../headless/providers/studio.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { WithStudioHostRegistry } from "../../testing/hostRegistry.js";
import { SearchTab } from "./SearchTab.js";

// SearchTab reads the bus + ctx + client from useStudio; the note under test
// needs none of them, so a minimal stub keeps the map + provider stack out of
// this focused render.
const dispatch = vi.hoisted(() => vi.fn(async () => ({ ok: true })));

// The tab reaches its dispatcher and its map through the published seams, so the harness
// supplies them the way a host does: the spy bus on the provider, and a registry with
// no map, which is the state this suite is about, since the fallback note is what shows when
// the area-scoped round could not run.
const bus = { dispatch, dispatchUnsafe: dispatch } as unknown as StudioContextValue["bus"];

// The snapshot is the one input that decides whether the fallback note shows, so
// the search is stubbed to hand SearchTab a fixed snapshot rather than running a
// real fan-out (which needs a live map for the area-scoped round that flips
// fallbackActive). Naming only what SearchTab reaches for keeps the MapLibre
// impl behind this entry point out of a render that never mounts a map.
const snapshotHolder = vi.hoisted<{ snapshot: SearchSnapshot | null }>(() => ({ snapshot: null }));
const retry = vi.hoisted(() => vi.fn());

// Mocked where the component imports them, which is the published package. A mock
// intercepts by SPECIFIER: aimed at a module the component does not read, it stops
// intercepting and the test renders the real hooks against no transport, which fails as
// "the note is missing", not as "the mock missed".
vi.mock("@mountaya/elements-react", async () => ({
  ...(await vi.importActual<typeof import("@mountaya/elements-react")>("@mountaya/elements-react")),
  useSearch: () => ({ retry, snapshot: snapshotHolder.snapshot }),
  useSearchKeyboard: () => ({ onKeyDown: () => {}, rowCount: 0 }),
}));

vi.mock("../../headless/hooks/useStudioDispatch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useStudioDispatch.js")>()),
  // The studio's own dispatch, which is what every surface here reaches for: the published
  // hook over the provider's bus, so the spy records `(name, input)` (the verb and its
  // payload) rather than a context nothing asserts on.
  useStudioDispatch: () => ({ dispatch, pending: false }),
}));
/**
 * fallbackSnapshot is a settled snapshot with nearby matches: every category is
 * settled and the places section carries one row, so the global empty state is
 * suppressed and `fallbackActive` surfaces the "nearest results" note.
 */
const fallbackSnapshot = (): SearchSnapshot => ({
  fallbackActive: true,
  isSearching: false,
  query: "Chamonix",
  roundsSettled: 2,
  sections: [
    { id: "itineraries", results: [], state: { kind: "settled" } },
    { id: "ways", results: [], state: { kind: "settled" } },
    {
      id: "places",
      results: [
        {
          id: "place-1",
          payload: { kind: "place", point: [6.88, 45.85] },
          title: "Chamonix",
        },
      ],
      state: { kind: "settled" },
    },
    { id: "pois", results: [], state: { kind: "settled" } },
    { id: "zones", results: [], state: { kind: "settled" } },
    { id: "collections", results: [], state: { kind: "settled" } },
  ],
});

/**
 * renderTab mounts the tab inside the stack it reads through (Mantine, the UI store on the
 * studio provider, the elements provider for its copy, and a host registry holding NO map,
 * which is the state this suite is about), seeding the store's query so the dropdown opens
 * once the bar takes focus (the panel gates on focus AND a non-empty query). It returns the
 * input so a test can focus it.
 */
const renderTab = () => {
  const uiStore = createUiStore();
  uiStore.getState().setSearchQuery("Chamonix");

  render(
    <MantineProvider env="test">
      <MountayaElementsProvider>
        <StudioProvider data={{ bus: bus, context: {} as never, store: uiStore }}>
          <WithStudioHostRegistry>
            <SearchTab />
          </WithStudioHostRegistry>
        </StudioProvider>
      </MountayaElementsProvider>
    </MantineProvider>,
  );

  return { input: screen.getByPlaceholderText(/Search trails/) };
};

beforeEach(() => {
  snapshotHolder.snapshot = fallbackSnapshot();
  // The results list resolves activity names off the studio's catalog seam, which answers an
  // empty catalog with no provider above it, so the render needs no backend. The fetch stub
  // below is for the search itself.
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify({ data: [] }), {
          headers: { "content-type": "application/json" },
          status: 200,
        }),
      ),
    ),
  );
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

test("the broadened search shows a calm nearest-results note, not a warning with a revert button", () => {
  const { input } = renderTab();
  fireEvent.focus(input);

  // The dimmed note tells the user the search broadened to nearby matches; it reads as
  // informational helper text with no action.
  expect(screen.getByText("No matches in view, showing the nearest results.")).toBeTruthy();

  // The note carries no "Limit to view" control: reverting to viewport-only would empty
  // the panel, which is exactly what the note avoids.
  expect(screen.queryByText("Limit to view")).toBeNull();
});
