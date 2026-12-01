// @vitest-environment happy-dom

import { cleanup, renderHook } from "@testing-library/react";
import { type ReactNode, useRef } from "react";
import { afterEach, beforeEach, expect, type Mock, test, vi } from "vite-plus/test";

import type { MapClient } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";
import {
  createUiStore,
  type StudioToolContext,
  type StudioToolInputs,
  type ToolBus,
  type Zone,
} from "@mountaya/studio";
import { fakeStudioToolContext, studioToolBus } from "@mountaya/studio/testing";

import { StudioEditorRootProvider } from "../../internal/providers/studioEditorRoot.js";
import { type EditEngineConfig, useStudioEditEngine } from "./useStudioEditEngine.js";

// The driver's keyboard builds its tool name from the family prefix, so it
// dispatches through bus.dispatchUnsafe only; a bare spy bus is enough. The ctx
// carries a real ui store so the keymap's agentDriving guard (inert while the
// co-pilot drives) has the run-state mirror to read: idle here, so keys dispatch.
const dispatchUnsafe = vi.fn(async () => ({ ok: true as const, summary: "" }));
const bus = { dispatchUnsafe } as unknown as ToolBus<StudioToolContext, StudioToolInputs>;
const ctx = { ui: createUiStore() } as StudioToolContext;

/**
 * order records each lifecycle step the config's hooks observe, so a test can
 * assert the teardown is the exact inverse of the setup: the property the shared
 * driver exists to guarantee for both families.
 */
let order: string[];

/**
 * Captured holds the draft-detach the subscription returned, so a test can
 * confirm the driver called it on teardown.
 */
interface Captured {
  detachDraft: Mock<() => void>;
}

const buildConfig = (
  captured: Captured,
  overrides: Partial<EditEngineConfig> = {},
): EditEngineConfig => ({
  buildCommitInput: () => ({}),
  bus,
  ctx,
  cursor: "crosshair",
  disarm: () => order.push("disarm"),
  family: "segment",
  subscribeDraft: () => {
    order.push("subscribe");

    return () => {
      captured.detachDraft();
    };
  },
  tooltipHint: () => null,
  tooltipHintRef: { current: null },
  tooltipPrimaryText: () => "primary",
  ...overrides,
});

const renderDriver = (config: EditEngineConfig, client: MapClient, enabled = true) =>
  renderHook(() => {
    // The driver reads tooltipHintRef through the config; a stable ref keeps the
    // hint seam intact across renders the way a real wrapper holds it.
    const hintRef = useRef<((text: string | null) => void) | null>(null);

    return useStudioEditEngine(client, enabled, { ...config, tooltipHintRef: hintRef }, [enabled]);
  });

beforeEach(() => {
  order = [];
  dispatchUnsafe.mockClear();

  // The studio root the tooltip controller mounts into.
  const root = document.createElement("div");
  root.setAttribute("data-studio-root", "");
  document.body.append(root);
});

afterEach(() => {
  // Unmount any rendered driver so its teardown removes the window keydown
  // listener; without this a listener leaks across tests and a later key
  // dispatches through a stale handler.
  cleanup();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

test("on open the driver locks the cursor, subscribes, and binds the keyboard, never touching the engine", () => {
  const captured: Captured = { detachDraft: vi.fn<() => void>() };
  const client = createMapClientSpy(vi.fn);

  renderDriver(buildConfig(captured), client);

  // The cursor is locked to the family's cursor and the draft subscription ran.
  // The driver never arms an engine: the family's own effect owns that.
  expect(client.lockCursor).toHaveBeenCalledWith("crosshair");
  expect(order).toContain("subscribe");
  expect(client.beginSegmentEdit).not.toHaveBeenCalled();
  expect(client.beginWaypointEdit).not.toHaveBeenCalled();

  // The keyboard reaches a tool: an Escape dispatches the family editCancel.
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  expect(dispatchUnsafe).toHaveBeenCalledWith(ctx, "studio.itinerary.segment.editCancel", {});
});

test("teardown is the exact inverse of setup: keyboard off, draft detached, cursor unlocked, then disarm, and no engine dispose", () => {
  const captured: Captured = { detachDraft: vi.fn<() => void>() };
  const client = createMapClientSpy(vi.fn);

  const { unmount } = renderDriver(buildConfig(captured), client);
  dispatchUnsafe.mockClear();

  unmount();

  // The draft subscription detached and the cursor unlocked.
  expect(captured.detachDraft).toHaveBeenCalledTimes(1);
  expect(client.unlockCursor).toHaveBeenCalledTimes(1);
  // disarm ran last (the family-specific NON-ENGINE teardown), after the shared
  // steps; the driver never disposes the engine (the tool path owns that).
  expect(order.at(-1)).toBe("disarm");
  expect(client.endSegmentEdit).not.toHaveBeenCalled();
  expect(client.endWaypointEdit).not.toHaveBeenCalled();

  // The keyboard came off: a later key dispatches nothing.
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  expect(dispatchUnsafe).not.toHaveBeenCalled();
});

test("a disabled driver runs nothing: no cursor lock, no subscription, no keyboard", () => {
  const captured: Captured = { detachDraft: vi.fn<() => void>() };
  const client = createMapClientSpy(vi.fn);

  renderDriver(buildConfig(captured), client, false);

  expect(client.lockCursor).not.toHaveBeenCalled();
  expect(order).toEqual([]);

  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  expect(dispatchUnsafe).not.toHaveBeenCalled();
});

test("the waypoint family flows through the same lifecycle, dispatching its own tool surface", () => {
  // The driver is family-agnostic: the same cursor/subscribe/keyboard/teardown
  // path runs for the waypoint family, only the dispatched tool names differ.
  const captured: Captured = { detachDraft: vi.fn<() => void>() };
  const client = createMapClientSpy(vi.fn);

  renderDriver(buildConfig(captured, { cursor: "none", family: "waypoint" }), client);

  expect(client.lockCursor).toHaveBeenCalledWith("none");
  expect(order).toContain("subscribe");

  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  expect(dispatchUnsafe).toHaveBeenCalledWith(ctx, "studio.itinerary.waypoint.editCancel", {});
});

/** The saved zone a panel is bound to: a hand-drawn polygon. */
const boundZone = (): Zone => ({
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  end_at: null,
  etag: '"d1"',
  geojson: {
    geometry: {
      coordinates: [
        [
          [6, 45],
          [6.1, 45],
          [6.1, 45.1],
          [6, 45],
        ],
      ],
      type: "Polygon",
    },
    properties: {},
    type: "Feature",
  },
  has_unpublished_changes: false,
  id: "zone-1",
  is_private: false,
  level: "danger",
  mode: "polygon",
  name: "Test zone",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  source: null,
  start_at: null,
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
});

test("Escape cancels an edit armed beside a zone surface and leaves the zone bound", async () => {
  // A segment edit over the checking bus, with the store the keymap reads, and no surface that
  // binds Escape for the zone: the studio this package assembles by itself. The zone bound
  // after the keymap was built is read when the key lands.
  const store = createUiStore();
  store.getState().beginSegmentEdit({ mode: "linestring", segmentId: "seg-1" });
  const client = createMapClientSpy(vi.fn);
  const context = fakeStudioToolContext({ map: client, ui: store });
  const captured: Captured = { detachDraft: vi.fn<() => void>() };

  renderDriver(buildConfig(captured, { bus: studioToolBus(), ctx: context }), client);

  store.getState().setActiveZone(boundZone());
  store.getState().setOpenContent("zone");
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

  await vi.waitFor(() => expect(store.getState().segmentEditSession).toBeNull());
  expect(store.getState().activeZone?.id).toBe("zone-1");
  expect(store.getState().openContent).toBe("zone");
});

test("a zone reshape armed on its bound zone keeps its draft on Escape, which is the surface's", async () => {
  // The zone family's own rule: `studio.sidenav.back` asks about a reshape before it ends it,
  // so the keymap takes no cancel of a bound zone's reshape and leaves the key unprevented.
  const store = createUiStore();
  store.getState().setActiveZone(boundZone());
  store.getState().setOpenContent("zone");
  store.getState().beginZoneEdit({
    intent: "edit",
    level: "danger",
    mode: "polygon",
    zoneId: "zone-1",
  });
  const client = createMapClientSpy(vi.fn);
  const context = fakeStudioToolContext({ map: client, ui: store });
  const captured: Captured = { detachDraft: vi.fn<() => void>() };

  renderDriver(
    buildConfig(captured, { bus: studioToolBus(), ctx: context, family: "zone" }),
    client,
  );

  const event = new KeyboardEvent("keydown", { cancelable: true, key: "Escape" });
  window.dispatchEvent(event);
  await Promise.resolve();

  expect(event.defaultPrevented).toBe(false);
  expect(store.getState().zoneEditSession?.zoneId).toBe("zone-1");
});

test("a config with no family binds no editing keyboard, but still locks the cursor and subscribes", () => {
  // The point-pick surface omits family/buildCommitInput: it has no draft to
  // commit, undo, or redo, so the driver must NOT bind the editing keyboard for
  // it (the surface binds its own Esc-to-cancel), while still running the shared
  // cursor + subscription layer. The two authoring tests above prove the keyboard
  // still binds when a family IS present, so this asserts only the absence path.
  const captured: Captured = { detachDraft: vi.fn<() => void>() };
  const client = createMapClientSpy(vi.fn);

  renderDriver(buildConfig(captured, { buildCommitInput: undefined, family: undefined }), client);

  // The cursor + subscription still run: the keyboard is the only thing dropped.
  expect(client.lockCursor).toHaveBeenCalledWith("crosshair");
  expect(order).toContain("subscribe");

  // No editing keyboard: an Escape dispatches nothing (the driver bound no
  // window listener, since there is no family editCancel to route to).
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  expect(dispatchUnsafe).not.toHaveBeenCalled();
});

test("a family-less config still tears the cursor down and runs disarm on teardown", () => {
  // The keyboard-less path must keep the rest of the inverse teardown intact: the
  // draft detaches, the cursor unlocks, and disarm runs last (for the point pick,
  // disarm is where the engine is disposed).
  const captured: Captured = { detachDraft: vi.fn<() => void>() };
  const client = createMapClientSpy(vi.fn);

  const { unmount } = renderDriver(
    buildConfig(captured, { buildCommitInput: undefined, family: undefined }),
    client,
  );

  unmount();

  expect(captured.detachDraft).toHaveBeenCalledTimes(1);
  expect(client.unlockCursor).toHaveBeenCalledTimes(1);
  expect(order.at(-1)).toBe("disarm");
});

test("the tooltip mounts in the root the studio above states, whichever marked element the document holds first", () => {
  // Two studios on one page: the document's first marked element, from `beforeEach`, is the
  // other one's root. The studio this driver runs under marks its own and states it.
  const first = document.querySelector<HTMLElement>("[data-studio-root]");
  const own = document.createElement("div");
  own.setAttribute("data-studio-root", "");
  document.body.append(own);

  const captured: Captured = { detachDraft: vi.fn<() => void>() };
  const client = createMapClientSpy(vi.fn);
  const { unmount } = renderHook(
    () => {
      const hintRef = useRef<((text: string | null) => void) | null>(null);

      return useStudioEditEngine(
        client,
        true,
        { ...buildConfig(captured), tooltipHintRef: hintRef },
        [],
      );
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <StudioEditorRootProvider rootRef={{ current: own }}>{children}</StudioEditorRootProvider>
      ),
    },
  );

  expect(own.childElementCount).toBe(1);
  expect(first?.childElementCount).toBe(0);

  unmount();
  expect(own.childElementCount).toBe(0);
});

test("with no studio above, the tooltip mounts in the document's marked element", () => {
  const marked = document.querySelector<HTMLElement>("[data-studio-root]");
  const captured: Captured = { detachDraft: vi.fn<() => void>() };

  renderDriver(buildConfig(captured), createMapClientSpy(vi.fn));

  expect(marked?.childElementCount).toBe(1);
});

test("a studio above whose root is not attached leaves the tooltip to the document's marked element", () => {
  const marked = document.querySelector<HTMLElement>("[data-studio-root]");
  const captured: Captured = { detachDraft: vi.fn<() => void>() };
  const client = createMapClientSpy(vi.fn);

  renderHook(
    () => {
      const hintRef = useRef<((text: string | null) => void) | null>(null);

      return useStudioEditEngine(
        client,
        true,
        { ...buildConfig(captured), tooltipHintRef: hintRef },
        [],
      );
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <StudioEditorRootProvider rootRef={{ current: null }}>{children}</StudioEditorRootProvider>
      ),
    },
  );

  expect(marked?.childElementCount).toBe(1);
});
