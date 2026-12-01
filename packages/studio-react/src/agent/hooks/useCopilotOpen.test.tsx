// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

// A hoisted holder drives the editor resource each test reads: an active itinerary, an
// active zone, an armed zone create session, or none (the user is on the itinerary list).
interface MockUiState {
  activeItinerary: { id: string } | null;
  activeZone: { id: string } | null;
  /** The surface the sidenav shows, which the zone setup step is read from. */
  openContent?: string;
  zoneEditSession: { intent: "create" | "edit" } | null;
}
const ui = vi.hoisted(() => ({
  value: { activeItinerary: null, activeZone: null, zoneEditSession: null } as MockUiState,
}));
vi.mock("../../headless/hooks/useUiStore.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../headless/hooks/useUiStore.js")>()),
  useUiStore: <T,>(selector: (state: MockUiState) => T): T => selector(ui.value),
}));

// A hoisted holder drives the active tab: SEARCH_TAB_ID is the co-pilot closed, any other
// id is an open AI thread.
const threads = vi.hoisted(() => ({ value: { activeTabId: "search" } }));
vi.mock("../providers/AgentThreadsProvider.js", () => ({
  useAgentThreadsStore: <T,>(selector: (state: { activeTabId: string }) => T): T =>
    selector(threads.value),
}));

// What the viewer and the host's co-pilot binding answer: an entitled viewer and no notice,
// unless a case says otherwise.
const copilot = vi.hoisted(() => ({ entitled: true, notice: null as ReactNode }));
vi.mock("../../headless/hooks/useStudioEntitlement.js", () => ({
  useStudioEntitlement: () => copilot.entitled,
}));
vi.mock("../../headless/providers/copilot.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../headless/providers/copilot.js")>();

  return {
    ...original,
    // The host's answer as no binding states it, with the notice a case plants.
    useCopilotAnswer: (organizationId: string | undefined) => ({
      ...original.useCopilotAnswer(organizationId),
      withheldNotice: copilot.notice,
    }),
  };
});

const { useCopilotOpen } = await import("./useCopilotOpen.js");

afterEach(() => {
  ui.value = { activeItinerary: null, activeZone: null, zoneEditSession: null };
  threads.value = { activeTabId: "search" };
  copilot.entitled = true;
  copilot.notice = null;
});

test("open when an AI tab is active and an itinerary is being edited", () => {
  threads.value = { activeTabId: "thread-1" };
  ui.value = { activeItinerary: { id: "it-1" }, activeZone: null, zoneEditSession: null };

  expect(renderHook(() => useCopilotOpen()).result.current).toBe(true);
});

test("open when an AI tab is active and a zone is being edited", () => {
  threads.value = { activeTabId: "thread-1" };
  ui.value = { activeItinerary: null, activeZone: { id: "z-1" }, zoneEditSession: null };

  expect(renderHook(() => useCopilotOpen()).result.current).toBe(true);
});

test("open when an AI tab is active and a zone create is armed", () => {
  // A zone create arms a session before anything persists (no activeZone yet); its org
  // rides the session, so the co-pilot is offered from the moment the create is armed,
  // and the button must open the panel here just as it does in edit mode.
  threads.value = { activeTabId: "thread-1" };
  ui.value = { activeItinerary: null, activeZone: null, zoneEditSession: { intent: "create" } };

  expect(renderHook(() => useCopilotOpen()).result.current).toBe(true);
});

test("closed once the editor is left, even with an AI tab still active", () => {
  // An AI tab is still active in the store, but no itinerary or zone is open: the user has
  // stepped back to the list, so the panel derives closed without a tab-state change.
  threads.value = { activeTabId: "thread-1" };

  expect(renderHook(() => useCopilotOpen()).result.current).toBe(false);
});

test("closed on the Search tab while editing", () => {
  ui.value = { activeItinerary: { id: "it-1" }, activeZone: null, zoneEditSession: null };
  // activeTabId stays SEARCH: the co-pilot has not been revealed.

  expect(renderHook(() => useCopilotOpen()).result.current).toBe(false);
});

test("closed while a zone is being set up, and open again once its draw is armed", () => {
  // The setup step is spent clicking the map the panel covers, so the panel stands aside with
  // its thread untouched.
  threads.value = { activeTabId: "thread-1" };
  ui.value = {
    activeItinerary: { id: "it-1" },
    activeZone: null,
    openContent: "zone",
    zoneEditSession: null,
  };

  const { rerender, result } = renderHook(() => useCopilotOpen());
  expect(result.current).toBe(false);

  ui.value = { ...ui.value, zoneEditSession: { intent: "create" } };
  rerender();
  expect(result.current).toBe(true);
});

test("closed for a viewer the co-pilot is withheld from, where the host shows nothing in its place", () => {
  // That viewer has no conversation to reach and the host states no notice, so the panel has
  // nothing to draw.
  threads.value = { activeTabId: "withheld" };
  ui.value = { activeItinerary: { id: "it-1" }, activeZone: null, zoneEditSession: null };
  copilot.entitled = false;

  expect(renderHook(() => useCopilotOpen()).result.current).toBe(false);
});

test.each([
  ["false", false],
  ["true", true],
  ["an empty string", ""],
  ["undefined", undefined],
])("closed for a withheld viewer whose host states its notice as %s", (_spelling, notice) => {
  // `withheldNotice: showNotice && <Card />` answers `false` where the host shows nothing, and
  // React draws nothing for it, as for the other three: an open panel would hold a title and
  // no body.
  threads.value = { activeTabId: "withheld" };
  ui.value = { activeItinerary: { id: "it-1" }, activeZone: null, zoneEditSession: null };
  copilot.entitled = false;
  copilot.notice = notice;

  expect(renderHook(() => useCopilotOpen()).result.current).toBe(false);
});

test("open on the host's notice for a viewer the co-pilot is withheld from", () => {
  threads.value = { activeTabId: "withheld" };
  ui.value = { activeItinerary: { id: "it-1" }, activeZone: null, zoneEditSession: null };
  copilot.entitled = false;
  copilot.notice = "The co-pilot is not part of this agreement.";

  expect(renderHook(() => useCopilotOpen()).result.current).toBe(true);
});
