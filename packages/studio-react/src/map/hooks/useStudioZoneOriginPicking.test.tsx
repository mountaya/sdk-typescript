// @vitest-environment happy-dom

import { act, cleanup, fireEvent, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { EDIT_CROSS_CURSOR } from "@mountaya/elements";
import type { MapClient, MapPointerMove, PointPickChange } from "@mountaya/elements/editor";
import { createMapClientSpy } from "@mountaya/elements/testing";
import {
  createUiStore,
  type ToolBusContext,
  type ToolBusDispatch,
  type ToolResult,
  type UiStoreApi,
} from "@mountaya/studio";

import { studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { EDITOR_ROOT_ATTRIBUTE } from "../../internal/rules/editorRoot.js";
import { useStudioZoneOriginPicking } from "./useStudioZoneOriginPicking.js";

/**
 * The pick of a reachability zone's origin on the map: the store's flag arms it, a click is the
 * origin, Escape cancels, and clearing the flag takes the pick off the map.
 */

// Every dispatch the hook makes, as its verb and its input.
const dispatched: { input: unknown; name: string }[] = [];
const record = async (name: string, input: unknown): Promise<ToolResult> => {
  dispatched.push({ input, name });

  return { ok: true, summary: "" };
};
const bus: ToolBusDispatch<ToolBusContext> = {
  dispatch: (_ctx, name, input) => record(name, input),
  dispatchUnsafe: (_ctx, name, input) => record(name, input),
};

beforeEach(() => {
  // The tooltip paints on an animation frame, which is a timer of the faked clock.
  vi.useFakeTimers();
  // The studio root the edit tooltip mounts into.
  const root = document.createElement("div");
  root.setAttribute(EDITOR_ROOT_ATTRIBUTE, "");
  document.body.append(root);
  dispatched.length = 0;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

/** A store whose origin pick is armed, or is not. */
const storeWith = (picking: boolean): UiStoreApi => {
  const store = createUiStore();
  store.getState().setZoneOriginPicking(picking);

  return store;
};

/**
 * setup renders the hook over a map double whose pick and pointer subscriptions a case drives.
 * `withClient: false` renders it before the map exists.
 */
const setup = (
  store: UiStoreApi,
  { language, withClient = true }: { language?: "en" | "fr"; withClient?: boolean } = {},
) => {
  const clicks = new Set<(change: PointPickChange) => void>();
  const pointerMoves = new Set<(move: MapPointerMove) => void>();
  const client = createMapClientSpy(vi.fn, {
    onPointerMove: (callback: (move: MapPointerMove) => void) => {
      pointerMoves.add(callback);

      return () => {
        pointerMoves.delete(callback);
      };
    },
    onPointPickChange: (callback: (change: PointPickChange) => void) => {
      clicks.add(callback);

      return () => {
        clicks.delete(callback);
      };
    },
  });
  const context = { capabilities: new Set<string>(), map: client, ui: store };
  const hook = renderHook((current: MapClient | null) => useStudioZoneOriginPicking(current), {
    initialProps: withClient ? client : null,
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ bus, context, store }} i18n={{ language, studioTranslations }}>
        {children}
      </StudioProvider>
    ),
  });

  return {
    click: (lngLat: [number, number]): void => {
      for (const callback of clicks) {
        callback({ lngLat });
      }
    },
    clicks,
    client,
    hook,
    /** The tooltip's line once the pointer has moved and its frame has run. */
    tooltipLine: (): string | null | undefined => {
      for (const callback of pointerMoves) {
        callback({ lngLat: [6, 45], point: [120, 80] });
      }
      act(() => {
        vi.runOnlyPendingTimers();
      });

      return document.querySelector("[data-edit-tooltip]")?.firstElementChild?.textContent;
    },
  };
};

test("an armed flag begins the origin pick and locks the cross cursor", () => {
  const { client } = setup(storeWith(true));

  expect(client.beginPointPick).toHaveBeenCalledExactlyOnceWith({ target: "origin" });
  expect(client.lockCursor).toHaveBeenCalledWith(EDIT_CROSS_CURSOR);
});

test("an unarmed flag touches nothing on the map", () => {
  const { client, clicks } = setup(storeWith(false));

  expect(client.beginPointPick).not.toHaveBeenCalled();
  expect(client.lockCursor).not.toHaveBeenCalled();
  expect(clicks.size).toBe(0);
});

test("a click sets the origin to the coordinate it came with", () => {
  const { click } = setup(storeWith(true));

  click([6.8652, 45.8326]);

  expect(dispatched).toEqual([
    { input: { lngLat: [6.8652, 45.8326] }, name: "studio.zone.setOrigin" },
  ]);
});

test("Escape cancels the pick through the bus, and is inert while nothing is armed", () => {
  setup(storeWith(false));
  fireEvent.keyDown(window, { key: "Escape" });
  expect(dispatched).toEqual([]);
  cleanup();

  setup(storeWith(true));
  fireEvent.keyDown(window, { key: "Escape" });
  expect(dispatched).toEqual([{ input: {}, name: "studio.zone.cancelOriginPick" }]);
});

test("the flag arming after the mount begins the pick then", () => {
  const store = storeWith(false);
  const { client } = setup(store);

  act(() => store.getState().setZoneOriginPicking(true));

  expect(client.beginPointPick).toHaveBeenCalledExactlyOnceWith({ target: "origin" });
});

test("clearing the flag ends the point pick, unlocks the cursor and stops hearing clicks", () => {
  const store = storeWith(true);
  const { click, client } = setup(store);

  act(() => store.getState().setZoneOriginPicking(false));

  expect(client.endPointPick).toHaveBeenCalledTimes(1);
  expect(client.unlockCursor).toHaveBeenCalledTimes(1);

  click([6, 45]);
  expect(dispatched).toEqual([]);
});

test("an unmount while armed ends the point pick", () => {
  const { client, hook } = setup(storeWith(true));

  hook.unmount();

  expect(client.endPointPick).toHaveBeenCalledTimes(1);
});

test("waits for the map: armed with no client it begins nothing, and begins once one arrives", () => {
  const store = storeWith(true);
  const { client, hook } = setup(store, { withClient: false });
  fireEvent.keyDown(window, { key: "Escape" });

  expect(client.beginPointPick).not.toHaveBeenCalled();
  expect(dispatched).toEqual([]);

  hook.rerender(client);

  expect(client.beginPointPick).toHaveBeenCalledExactlyOnceWith({ target: "origin" });
});

test("the tooltip says what the click sets, in the studio's language", () => {
  expect(setup(storeWith(true)).tooltipLine()).toBe("Click on the map to set the origin");
  cleanup();
  document.querySelector("[data-edit-tooltip]")?.remove();

  expect(setup(storeWith(true), { language: "fr" }).tooltipLine()).toBe(
    "Cliquez sur la carte pour définir l'origine",
  );
});
