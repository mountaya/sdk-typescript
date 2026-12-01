// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";

import {
  createStaticViewer,
  createUiStore,
  POIS_OVERLAY_SLUG,
  type StudioEntitlement,
  type StudioViewer,
  type ToolBusContext,
  type ToolBusDispatch,
  type UiStoreApi,
} from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { useStudioOverlayWithdrawal } from "./useStudioOverlayWithdrawal.js";

// globals:false in the vitest config: register cleanup explicitly.
afterEach(cleanup);

/** A viewer whose `map-overlays` a case grants and withdraws, telling its subscribers. */
const switchableViewer = (held: boolean) => {
  const listeners = new Set<() => void>();
  let overlays = held;
  const viewer: StudioViewer = createStaticViewer({
    hasEntitlement: (entitlement: StudioEntitlement) =>
      entitlement === "map-pois" || (entitlement === "map-overlays" && overlays),
    subscribe: (listener) => {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  });

  return {
    set: (next: boolean) => {
      overlays = next;
      for (const listener of listeners) {
        listener();
      }
    },
    viewer,
  };
};

/** mount runs the hook over `store` for `viewer`, recording what it dispatches. */
const mount = (store: UiStoreApi, viewer: StudioViewer) => {
  const dispatched: [string, unknown][] = [];
  const record = async (_ctx: unknown, name: string, input: unknown) => {
    dispatched.push([name, input]);

    return { ok: true as const, summary: "" };
  };
  const bus: ToolBusDispatch<ToolBusContext> = { dispatch: record, dispatchUnsafe: record };
  const context = { capabilities: new Set<string>(), map: null, ui: store, viewer };

  renderHook(() => useStudioOverlayWithdrawal(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ bus, context, store }}>{children}</StudioProvider>
    ),
  });

  return dispatched;
};

/** A store holding an overlay and two enrichments, the points of interest among them. */
const drawnStore = (): UiStoreApi => {
  const store = createUiStore();
  store.getState().setActiveOverlay("slopes");
  store.getState().setEnrichment("hillshade", true);
  store.getState().setEnrichment(POIS_OVERLAY_SLUG, true);

  return store;
};

test("a viewer who stops holding the overlays has them taken off, the points of interest kept", () => {
  // A reader moving from an organization's scope to their own space keeps nothing the new scope
  // does not draw, and keeps the points of interest that it does.
  const { set, viewer } = switchableViewer(true);
  const dispatched = mount(drawnStore(), viewer);
  expect(dispatched).toEqual([]);

  act(() => set(false));

  expect(dispatched).toEqual([
    ["studio.overlay.set", { overlay: null }],
    ["studio.overlay.enrichment.set", { enabled: false, overlay: "hillshade" }],
  ]);
});

test("nothing is withdrawn at mount, whatever the viewer holds", () => {
  // A studio opened before the session lands answers withheld for a moment: what a link named
  // is not this hook's to take away.
  const { viewer } = switchableViewer(false);

  expect(mount(drawnStore(), viewer)).toEqual([]);
});

test("a viewer who comes to hold the overlays has nothing withdrawn", () => {
  const { set, viewer } = switchableViewer(false);
  const dispatched = mount(drawnStore(), viewer);

  act(() => set(true));

  expect(dispatched).toEqual([]);
});

test("a withdrawal over a state that draws no overlay dispatches nothing", () => {
  const { set, viewer } = switchableViewer(true);
  const store = createUiStore();
  const dispatched = mount(store, viewer);

  act(() => set(false));

  // The store seeds the points of interest alone, which stay.
  expect(store.getState().activeEnrichments).toEqual([POIS_OVERLAY_SLUG]);
  expect(dispatched).toEqual([]);
});

test("a viewer withdrawn twice is answered once", () => {
  const { set, viewer } = switchableViewer(true);
  const dispatched = mount(drawnStore(), viewer);

  act(() => set(false));
  act(() => set(false));

  expect(dispatched.filter(([name]) => name === "studio.overlay.set")).toHaveLength(1);
});
