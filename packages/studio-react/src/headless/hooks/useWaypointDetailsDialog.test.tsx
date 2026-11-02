// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

import {
  createUiStore,
  type ToolBusContext,
  type ToolBusDispatch,
  type ToolCapability,
  type ToolResult,
} from "@mountaya/studio";

import { StudioProvider } from "../providers/studio.js";
import { useWaypointDetailsDialog } from "./useWaypointDetailsDialog.js";

/**
 * The waypoint details dialog, as a headless consumer drives it: which waypoint it shows, read
 * off the store's slot, and the two verbs that open and close it.
 */

afterEach(cleanup);

const context: ToolBusContext = { capabilities: new Set<ToolCapability>(["editor"]) };

const mount = () => {
  const dispatch = vi.fn(
    async (..._args: unknown[]): Promise<ToolResult> => ({
      ok: true,
      summary: "",
    }),
  );
  // A double of the two members the hook calls. The bus's own type carries every verb's input
  // and answer, which a double that answers one scripted result under every name cannot state.
  const bus = { dispatch, dispatchUnsafe: dispatch } as unknown as ToolBusDispatch<ToolBusContext>;
  const store = createUiStore();
  const hook = renderHook(() => useWaypointDetailsDialog(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ bus, context, store }}>{children}</StudioProvider>
    ),
  });

  return { dispatch, hook, store };
};

test("shows no waypoint while the store's slot is closed", () => {
  expect(mount().hook.result.current.waypointId).toBeNull();
});

test("follows the store's slot: the waypoint it names, then none once it closes", () => {
  const { hook, store } = mount();

  act(() => store.getState().setWaypointDetailsDialog({ waypointId: "wp-7" }));
  expect(hook.result.current.waypointId).toBe("wp-7");

  act(() => store.getState().setWaypointDetailsDialog(null));
  expect(hook.result.current.waypointId).toBeNull();
});

test("open dispatches detailsOpen for the waypoint it is handed", () => {
  const { dispatch, hook } = mount();

  act(() => hook.result.current.open("wp-3"));

  expect(dispatch).toHaveBeenCalledExactlyOnceWith(
    context,
    "studio.itinerary.waypoint.detailsOpen",
    { waypointId: "wp-3" },
  );
});

test("close dispatches detailsClose, with no input", () => {
  const { dispatch, hook } = mount();

  act(() => hook.result.current.close());

  expect(dispatch).toHaveBeenCalledExactlyOnceWith(
    context,
    "studio.itinerary.waypoint.detailsClose",
    {},
  );
});

test("answers the same object until the waypoint changes", () => {
  // A consumer hands the answer to a memoized dialog, so a store write that leaves the slot
  // alone renders nothing.
  const { hook, store } = mount();
  const first = hook.result.current;

  act(() => store.setState({ locating: true }));
  hook.rerender();
  expect(hook.result.current).toBe(first);

  act(() => store.getState().setWaypointDetailsDialog({ waypointId: "wp-7" }));
  expect(hook.result.current).not.toBe(first);
  expect(hook.result.current.open).toBe(first.open);
  expect(hook.result.current.close).toBe(first.close);
});
