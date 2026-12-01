import { expect, test, vi } from "vite-plus/test";

import { holds } from "../../../test/typeProbes.js";
import { SEARCH_TAB_ID as STORE_SEARCH_TAB_ID } from "../../agent/stores/agentThreads.js";
import { registerStudioTools } from "../../bus/rules/studioRegistry.js";
import type { TabSurface } from "../../bus/rules/types.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { emptyStudioToolBus, type FakeStudioBus, fakeViewer } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { SEARCH_TAB_ID } from "../rules/tabs.js";
import { createUiStore } from "../stores/uiStore.js";
import { closeTab, createTab, openTab, switchTab } from "./tabs.js";

/**
 * registerTabsTools wires the tabs tools onto a fresh bus so each test dispatches
 * through the same path the application uses. Local to the suite so a missing
 * registration in the central register is caught here separately.
 */
const registerTabsTools = (bus: FakeStudioBus): void => {
  registerStudioTools(bus, {
    "studio.tabs.close": closeTab,
    "studio.tabs.create": createTab,
    "studio.tabs.open": openTab,
    "studio.tabs.switch": switchTab,
  });
};

/**
 * makeTabSurface returns a TabSurface whose actions are spies, so a test can
 * assert the bus dispatched through to the studio's tab strip without mounting the
 * real provider. addCopilotTab and openCopilot mint
 * deterministic ids so assertions can name the tab each acted on.
 */
const makeTabSurface = (openCount = 0): TabSurface => ({
  addCopilotTab: vi.fn(() => "thread-new"),
  closeCopilotTab: vi.fn(),
  countOpen: vi.fn(() => openCount),
  openCopilot: vi.fn(() => "thread-open"),
  reset: vi.fn(),
  setActiveTab: vi.fn(),
});

/**
 * makeCtx wires a tab-surface tool context. The viewer holds `copilot` by default so the
 * create/close paths run unentangled from the gate; the gate tests pass "withheld" to take
 * it away. One feature, one boolean.
 */
const makeCtx = (
  tabs: TabSurface | null = null,
  copilot: "held" | "withheld" = "held",
): StudioToolContext => {
  const viewer = fakeViewer();
  if (copilot === "held") {
    viewer.setEntitlements("copilot");
  }

  return {
    capabilities: new Set<StudioCapability>(["authenticated"]),
    map: null,
    saveFile: inertStudioSaveFile,
    tabs: tabs ?? undefined,
    ui: createUiStore(),
    viewer,
  };
};

test("studio.tabs.switch points the active tab at the given id", async () => {
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const tabs = makeTabSurface();
  const ctx = makeCtx(tabs);

  const result = await bus.dispatch(ctx, "studio.tabs.switch", { tabId: "thread-1" });

  expect(result.ok).toBe(true);
  expect(tabs.setActiveTab).toHaveBeenCalledWith("thread-1");
});

test("studio.tabs.switch can activate the search pseudo-tab", async () => {
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const tabs = makeTabSurface();
  const ctx = makeCtx(tabs);

  const result = await bus.dispatch(ctx, "studio.tabs.switch", { tabId: "search" });

  expect(result.ok).toBe(true);
  expect(tabs.setActiveTab).toHaveBeenCalledWith("search");
});

test("studio.tabs.switch rejects an empty id", async () => {
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const tabs = makeTabSurface();
  const ctx = makeCtx(tabs);

  const result = await bus.dispatch(ctx, "studio.tabs.switch", { tabId: "" });

  expect(result).toMatchObject({ ok: false });
  expect(tabs.setActiveTab).not.toHaveBeenCalled();
});

test("studio.tabs.switch fails when the tab surface is not mounted", async () => {
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const ctx = makeCtx(null);

  const result = await bus.dispatch(ctx, "studio.tabs.switch", { tabId: "thread-1" });

  expect(result).toMatchObject({ ok: false });
});

test("studio.tabs.create opens a new co-pilot tab", async () => {
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const tabs = makeTabSurface();
  const ctx = makeCtx(tabs);

  const result = await bus.dispatch(ctx, "studio.tabs.create", { kind: "copilot" });

  expect(result.ok).toBe(true);
  expect(tabs.addCopilotTab).toHaveBeenCalledTimes(1);
});

test("studio.tabs.create rejects any other kind", async () => {
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const tabs = makeTabSurface();
  const ctx = makeCtx(tabs);

  const result = await bus.dispatch(ctx, "studio.tabs.create", { kind: "search" });

  expect(result).toMatchObject({ ok: false });
  expect(tabs.addCopilotTab).not.toHaveBeenCalled();
});

test.each(["studio.tabs.create", "studio.tabs.open"] as const)(
  "%s refuses the co-pilot's retired kind name",
  async (verb) => {
    const bus = emptyStudioToolBus();
    registerTabsTools(bus);
    const tabs = makeTabSurface(1);
    const ctx = makeCtx(tabs);

    const result = await bus.dispatch(ctx, verb, { kind: "outdoorIntelligence" });

    expect(result).toMatchObject({ ok: false });
    expect(tabs.addCopilotTab).not.toHaveBeenCalled();
    expect(tabs.openCopilot).not.toHaveBeenCalled();
  },
);

test("studio.tabs.close removes the named co-pilot tab", async () => {
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const tabs = makeTabSurface();
  const ctx = makeCtx(tabs);

  const result = await bus.dispatch(ctx, "studio.tabs.close", { tabId: "thread-1" });

  expect(result.ok).toBe(true);
  expect(tabs.closeCopilotTab).toHaveBeenCalledWith("thread-1");
});

test("studio.tabs.close refuses to close the search pseudo-tab", async () => {
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const tabs = makeTabSurface();
  const ctx = makeCtx(tabs);

  const result = await bus.dispatch(ctx, "studio.tabs.close", { tabId: "search" });

  // The id is the one input the tool refuses, whatever surface is mounted, so the refusal is
  // classified as the input's: a surface resolves the code, where no code reads as a fault.
  expect(result).toMatchObject({ code: "invalid-input", ok: false });
  expect(tabs.closeCopilotTab).not.toHaveBeenCalled();
});

test("the search tab's reserved id is the one the agent threads store reserves", () => {
  // One id under two entry points: the handlers refuse to close it without loading the threads
  // store, and the store activates it.
  expect(SEARCH_TAB_ID).toBe(STORE_SEARCH_TAB_ID);
});

/** A strip that says which tabs it holds: the search pseudo-tab and one conversation. */
const makeStripThatKnowsItsTabs = (): TabSurface => ({
  ...makeTabSurface(1),
  hasTab: vi.fn((tabId: string) => tabId === "search" || tabId === "thread-1"),
});

test("studio.tabs.switch answers not-found for an id the strip does not hold, and switches nothing", async () => {
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const tabs = makeStripThatKnowsItsTabs();

  const result = await bus.dispatch(makeCtx(tabs), "studio.tabs.switch", { tabId: "gone" });

  expect(result).toEqual({ code: "not-found", error: "no tab is open under gone", ok: false });
  expect(tabs.setActiveTab).not.toHaveBeenCalled();
});

test("studio.tabs.close answers not-found for an id the strip does not hold, and closes nothing", async () => {
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const tabs = makeStripThatKnowsItsTabs();

  const result = await bus.dispatch(makeCtx(tabs), "studio.tabs.close", { tabId: "gone" });

  expect(result).toEqual({ code: "not-found", error: "no tab is open under gone", ok: false });
  expect(tabs.closeCopilotTab).not.toHaveBeenCalled();
});

test("studio.tabs.switch and close act on a tab the strip holds", async () => {
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const tabs = makeStripThatKnowsItsTabs();
  const ctx = makeCtx(tabs);

  const switched = await bus.dispatch(ctx, "studio.tabs.switch", { tabId: "thread-1" });
  const closed = await bus.dispatch(ctx, "studio.tabs.close", { tabId: "thread-1" });

  expect(switched.ok).toBe(true);
  expect(closed.ok).toBe(true);
  expect(tabs.setActiveTab).toHaveBeenCalledWith("thread-1");
  expect(tabs.closeCopilotTab).toHaveBeenCalledWith("thread-1");
});

test("studio.tabs.switch shows the search tab whatever the strip says of it", async () => {
  // The search pseudo-tab is always there: it is never created and never closed, so a strip
  // whose `hasTab` knows its conversations alone still shows it.
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const tabs: TabSurface = { ...makeTabSurface(), hasTab: vi.fn(() => false) };

  const result = await bus.dispatch(makeCtx(tabs), "studio.tabs.switch", { tabId: "search" });

  expect(result.ok).toBe(true);
  expect(tabs.setActiveTab).toHaveBeenCalledWith("search");
});

test("a strip that states no hasTab is not asked, and both verbs answer for any id", async () => {
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const tabs = makeTabSurface();
  const ctx = makeCtx(tabs);

  const switched = await bus.dispatch(ctx, "studio.tabs.switch", { tabId: "gone" });
  const closed = await bus.dispatch(ctx, "studio.tabs.close", { tabId: "gone" });

  expect(switched.ok).toBe(true);
  expect(closed.ok).toBe(true);
  expect(tabs.hasTab).toBeUndefined();
});

test("hasTab is a property a strip may leave out or state as undefined", () => {
  type HasTab = TabSurface["hasTab"];
  const stated: TabSurface = { ...makeTabSurface(), hasTab: undefined };

  expect(holds<undefined extends HasTab ? true : false>(true)).toBe(true);
  expect(holds<((tabId: string) => boolean) extends HasTab ? true : false>(true)).toBe(true);
  expect(stated.hasTab).toBeUndefined();
});

test("studio.tabs.close rejects an empty id", async () => {
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const tabs = makeTabSurface();
  const ctx = makeCtx(tabs);

  const result = await bus.dispatch(ctx, "studio.tabs.close", { tabId: "" });

  expect(result).toMatchObject({ ok: false });
  expect(tabs.closeCopilotTab).not.toHaveBeenCalled();
});

test("studio.tabs.create refuses a viewer whose agreement does not cover the co-pilot, and says so", async () => {
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const tabs = makeTabSurface(0);
  const ctx = makeCtx(tabs, "withheld");

  const result = await bus.dispatch(ctx, "studio.tabs.create", { kind: "copilot" });

  expect(result).toEqual({
    code: "upgrade-required",
    error: "the viewer does not hold the copilot entitlement in the scope in view",
    ok: false,
  });
  expect(tabs.addCopilotTab).not.toHaveBeenCalled();
});

test("studio.tabs.create opens the co-pilot's conversation while under the single-tab limit", async () => {
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const tabs = makeTabSurface(0);
  const ctx = makeCtx(tabs);

  const result = await bus.dispatch(ctx, "studio.tabs.create", { kind: "copilot" });

  expect(result.ok).toBe(true);
  expect(tabs.addCopilotTab).toHaveBeenCalledTimes(1);
});

test("studio.tabs.create refuses an entitled viewer once the single conversation is open", async () => {
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const tabs = makeTabSurface(1);
  const ctx = makeCtx(tabs);

  const result = await bus.dispatch(ctx, "studio.tabs.create", { kind: "copilot" });

  expect(result).toEqual({ code: "limit-reached", error: "chat limit reached", ok: false });
  expect(tabs.addCopilotTab).not.toHaveBeenCalled();
});

test("studio.tabs.open reveals the co-pilot through the tab surface", async () => {
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const tabs = makeTabSurface(1);
  const ctx = makeCtx(tabs);

  const result = await bus.dispatch(ctx, "studio.tabs.open", { kind: "copilot" });

  expect(result.ok).toBe(true);
  expect(tabs.openCopilot).toHaveBeenCalledTimes(1);
});

test("studio.tabs.open reveals the co-pilot for a viewer without the entitlement, whose surface states it, rather than refusing", async () => {
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const tabs = makeTabSurface(0);
  const ctx = makeCtx(tabs, "withheld");

  const result = await bus.dispatch(ctx, "studio.tabs.open", { kind: "copilot" });

  expect(result.ok).toBe(true);
  expect(tabs.openCopilot).toHaveBeenCalledTimes(1);
});

test("studio.tabs.open fails when the tab surface is not mounted", async () => {
  const bus = emptyStudioToolBus();
  registerTabsTools(bus);
  const ctx = makeCtx(null);

  const result = await bus.dispatch(ctx, "studio.tabs.open", { kind: "copilot" });

  expect(result).toMatchObject({ ok: false });
});
