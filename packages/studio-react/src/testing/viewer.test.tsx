// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createUiStore, type StudioEntitlement } from "@mountaya/studio";
import { studioToolBus } from "@mountaya/studio/testing";

import { useStudioDispatch } from "../headless/hooks/useStudioDispatch.js";
import { useStudioViewer } from "../headless/hooks/useStudioViewer.js";
import { useUiStoreApi } from "../headless/hooks/useUiStore.js";
import { useCapability } from "../headless/providers/studio.js";
import { unsettledViewer, viewerWith, WithViewer } from "./viewer.js";

/**
 * The viewer fixtures a consumer's suite gates a surface with: who is reading, what they hold
 * and what they are capped at, each stated by the suite and nothing implied.
 */

afterEach(cleanup);

/** The entitlement vocabulary, for a case that asks about every member. */
const ENTITLEMENTS: readonly StudioEntitlement[] = [
  "context-menu-insights",
  "copilot",
  "embed",
  "map-overlays",
  "profile-insights",
  "video-export",
  "video-organization-modes",
  "white-label",
];

describe("viewerWith", () => {
  it("holds exactly the entitlements it is named, and no other", () => {
    const viewer = viewerWith({ entitlements: ["copilot", "embed"] });

    expect(ENTITLEMENTS.filter((entitlement) => viewer.hasEntitlement(entitlement))).toEqual([
      "copilot",
      "embed",
    ]);
  });

  it("holds none with no argument, and none with an empty list", () => {
    for (const viewer of [viewerWith(), viewerWith({ entitlements: [] })]) {
      expect(ENTITLEMENTS.filter((entitlement) => viewer.hasEntitlement(entitlement))).toEqual([]);
    }
  });

  it("defaults the ceiling to none, so a cap bites only where a suite states one", () => {
    const viewer = viewerWith();

    expect(viewer.getItineraryLimit()).toBe(-1);
    expect(viewer.getItineraryLimit("org-1")).toBe(-1);
  });

  it("states the ceiling it is given, in every scope a gate asks about", () => {
    expect(viewerWith({ limits: { itineraries: 3 } }).getItineraryLimit()).toBe(3);
    expect(viewerWith({ limits: { itineraries: 3 } }).getItineraryLimit("org-1")).toBe(3);
    expect(viewerWith({ limits: { itineraries: 0 } }).getItineraryLimit(null)).toBe(0);
  });

  it("is a settled viewer: somebody is reading", () => {
    expect(viewerWith().getUserId()).toBe("00000000-0000-0000-0000-000000000001");
  });
});

describe("unsettledViewer", () => {
  it("answers nobody, no entitlement and no ceiling yet", () => {
    const viewer = unsettledViewer();

    expect(viewer.getUserId()).toBeNull();
    expect(viewer.getItineraryLimit()).toBeNull();
    expect(ENTITLEMENTS.filter((entitlement) => viewer.hasEntitlement(entitlement))).toEqual([]);
  });
});

describe("WithViewer", () => {
  it("lets useStudioViewer answer the viewer it was handed", () => {
    const viewer = viewerWith({ entitlements: ["video-export"] });

    const hook = renderHook(() => useStudioViewer(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <WithViewer viewer={viewer}>{children}</WithViewer>
      ),
    });

    expect(hook.result.current).toBe(viewer);
    expect(hook.result.current.hasEntitlement("video-export")).toBe(true);
  });

  it("mounts the store a suite is already driving, where it passes one", () => {
    const store = createUiStore();

    const hook = renderHook(() => useUiStoreApi(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <WithViewer store={store} viewer={viewerWith()}>
          {children}
        </WithViewer>
      ),
    });

    expect(hook.result.current).toBe(store);
  });

  it("mounts a store of its own where a suite passes none", () => {
    const hook = renderHook(() => useUiStoreApi(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <WithViewer viewer={viewerWith()}>{children}</WithViewer>
      ),
    });

    expect(hook.result.current.getState().activeItinerary).toBeNull();
  });

  it("grants every capability the editor studio holds, so a gated surface renders allowed", () => {
    const hook = renderHook(
      () => [
        useCapability("authenticated"),
        useCapability("editor"),
        useCapability("embedding"),
        useCapability("share"),
      ],
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <WithViewer viewer={viewerWith()}>{children}</WithViewer>
        ),
      },
    );

    expect(hook.result.current).toEqual([true, true, true, true]);
  });

  it("keeps the store of its own across its renders, with what a surface wrote to it", () => {
    const hook = renderHook(() => useUiStoreApi(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <WithViewer viewer={viewerWith()}>{children}</WithViewer>
      ),
    });
    const first = hook.result.current;
    first.setState({ locating: true });

    hook.rerender();

    expect(hook.result.current).toBe(first);
    expect(hook.result.current.getState().locating).toBe(true);
  });
});

describe("WithViewer's bus", () => {
  it("answers a dispatch for a verb nobody registered with the bus's refusal, never a TypeError", async () => {
    // A consumer wraps their own surface, which may dispatch; an empty bus answers it as a bus.
    const { result } = renderHook(() => useStudioDispatch().dispatch, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <WithViewer viewer={viewerWith()}>{children}</WithViewer>
      ),
    });

    const answered = await act(() =>
      result.current("studio.alert.show", { level: "info", message: "Saved" }),
    );

    expect(answered).toMatchObject({ code: "unknown-tool", ok: false });
  });

  it("dispatches through the bus a suite hands it", async () => {
    const bus = studioToolBus();
    const heard = vi.spyOn(bus, "dispatch");
    const store = createUiStore();
    const { result } = renderHook(() => useStudioDispatch().dispatch, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <WithViewer bus={bus} store={store} viewer={viewerWith()}>
          {children}
        </WithViewer>
      ),
    });

    await act(() => result.current("studio.alert.dismiss", {}));

    expect(heard.mock.calls.map(([, name]) => name)).toEqual(["studio.alert.dismiss"]);
  });

  it("runs a verb of the handed bus over the store and the viewer it holds", async () => {
    const store = createUiStore();
    const viewer = viewerWith();
    const bus = studioToolBus();
    const { result } = renderHook(() => useStudioDispatch().dispatch, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <WithViewer bus={bus} store={store} viewer={viewer}>
          {children}
        </WithViewer>
      ),
    });

    const answered = await act(() =>
      result.current("studio.alert.show", { level: "info", message: "Saved" }),
    );

    expect(answered).toMatchObject({ ok: true });
    expect(store.getState().mapAlert).toEqual({ level: "info", message: "Saved" });

    // Dismissed by the bus as well, which clears the timer the alert armed.
    await act(() => result.current("studio.alert.dismiss", {}));

    expect(store.getState().mapAlert).toBeNull();
  });
});
