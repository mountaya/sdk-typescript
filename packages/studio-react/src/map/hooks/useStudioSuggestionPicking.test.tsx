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
import { useStudioSuggestionPicking } from "./useStudioSuggestionPicking.js";

/**
 * The pick of a suggestion's start and end on the map: the session's target arms it, a click
 * sets whichever end is armed at that moment, Escape cancels, and a session with no target
 * takes the pick off the map.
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

/** A store whose suggest surface is open, armed on `picking` or on nothing. */
const storeWith = (picking: "end" | "start" | null): UiStoreApi => {
  const store = createUiStore();
  store.getState().openSuggest({ picking });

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
  const hook = renderHook((current: MapClient | null) => useStudioSuggestionPicking(current), {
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

test("an armed target begins the point pick with that target and locks the cross cursor", () => {
  const { client } = setup(storeWith("start"));

  expect(client.beginPointPick).toHaveBeenCalledExactlyOnceWith({ target: "start" });
  expect(client.lockCursor).toHaveBeenCalledWith(EDIT_CROSS_CURSOR);
});

test("a session armed on nothing, and no session at all, touch nothing on the map", () => {
  const unarmed = setup(storeWith(null));
  expect(unarmed.client.beginPointPick).not.toHaveBeenCalled();
  expect(unarmed.clicks.size).toBe(0);
  cleanup();

  const closed = setup(createUiStore());
  expect(closed.client.beginPointPick).not.toHaveBeenCalled();
  expect(closed.client.lockCursor).not.toHaveBeenCalled();
});

test("a click sets the end that is armed: the start, then the end once the target flips", () => {
  const store = storeWith("start");
  const { click, client } = setup(store);

  click([6.1, 45.1]);
  act(() => store.getState().setSuggestPicking("end"));
  click([6.2, 45.2]);

  expect(dispatched).toEqual([
    { input: { lngLat: [6.1, 45.1] }, name: "studio.itinerary.suggest.setStart" },
    { input: { lngLat: [6.2, 45.2] }, name: "studio.itinerary.suggest.setEnd" },
  ]);
  // The flip is one more begin with the new target, which the map's engine reconciles.
  expect(vi.mocked(client.beginPointPick).mock.calls).toEqual([
    [{ target: "start" }],
    [{ target: "end" }],
  ]);
});

test("Escape cancels the pick through the bus, and is inert while nothing is armed", () => {
  setup(storeWith(null));
  fireEvent.keyDown(window, { key: "Escape" });
  expect(dispatched).toEqual([]);
  cleanup();

  setup(storeWith("end"));
  fireEvent.keyDown(window, { key: "Escape" });
  expect(dispatched).toEqual([{ input: {}, name: "studio.itinerary.suggest.cancelPick" }]);
});

test("a target cleared ends the point pick, unlocks the cursor, removes the tooltip and hears no click", () => {
  const store = storeWith("start");
  const { click, client, tooltipLine } = setup(store);
  expect(tooltipLine()).toBe("Click on the map to set the starting point");

  act(() => store.getState().setSuggestPicking(null));

  expect(client.endPointPick).toHaveBeenCalled();
  expect(client.unlockCursor).toHaveBeenCalled();
  expect(document.querySelector("[data-edit-tooltip]")).toBeNull();

  click([6, 45]);
  expect(dispatched).toEqual([]);
});

test("an unmount while armed ends the point pick", () => {
  const { client, hook } = setup(storeWith("end"));

  hook.unmount();

  expect(client.endPointPick).toHaveBeenCalled();
});

test("waits for the map: armed with no client it begins nothing, and begins once one arrives", () => {
  const { client, hook } = setup(storeWith("end"), { withClient: false });
  fireEvent.keyDown(window, { key: "Escape" });

  expect(client.beginPointPick).not.toHaveBeenCalled();
  expect(dispatched).toEqual([]);

  hook.rerender(client);

  expect(client.beginPointPick).toHaveBeenCalledExactlyOnceWith({ target: "end" });
});

test("the tooltip says which end the click sets, and follows the target", () => {
  const store = storeWith("start");
  const { tooltipLine } = setup(store);

  expect(tooltipLine()).toBe("Click on the map to set the starting point");

  act(() => store.getState().setSuggestPicking("end"));

  expect(tooltipLine()).toBe("Click on the map to set the ending point");
});

test("the tooltip is written in the studio's language", () => {
  expect(setup(storeWith("end"), { language: "fr" }).tooltipLine()).toBe(
    "Cliquez sur la carte pour définir le point d'arrivée",
  );
});
