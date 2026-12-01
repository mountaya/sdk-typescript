// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test, vi } from "vite-plus/test";

import type { MapClient, MapContextMenuEvent } from "@mountaya/elements/editor";
import type { ToolBusContext, ToolBusDispatch } from "@mountaya/studio";
import { createUiStore } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { useStudioContextMenu } from "./useStudioContextMenu.js";

// The hook reads the bus + context off the PUBLISHED studio provider and dispatches through
// them; a recording bus captures the tool name and input each right-click fires, so the test
// asserts the bus is the only surface that opens the menu.
const dispatch = vi.fn(async (..._args: unknown[]) => ({ ok: true }));
const ctx: ToolBusContext = { capabilities: new Set() };

// The provider types its bus generically over every registered tool name, so the spy is
// wrapped rather than passed raw: these two forward to it and answer ok, which is the whole of
// what this test reads off the bus.
const stubBus: ToolBusDispatch<ToolBusContext> = {
  dispatch: async (busCtx, name, input) => {
    await dispatch(busCtx, name, input);

    return { ok: true, summary: "" };
  },
  dispatchUnsafe: async (busCtx, name, input) => {
    await dispatch(busCtx, name, input);

    return { ok: true, summary: "" };
  },
};

const wrapper = ({ children }: { children: ReactNode }) => (
  <StudioProvider data={{ bus: stubBus, context: ctx, store: createUiStore() }}>
    {children}
  </StudioProvider>
);

/**
 * fakeClient is a MapClient whose onContextMenu records the subscribed callback
 * (so a test can fire a right-click) and counts unsubscribes. The hook touches
 * no other command, so the rest of the surface is cast through unknown the way
 * the map impl tests fake a map.
 */
const fakeClient = (recorder: {
  emit: (event: MapContextMenuEvent) => void;
  unsubscribes: number;
}): MapClient =>
  ({
    onContextMenu: (cb: (event: MapContextMenuEvent) => void) => {
      recorder.emit = cb;

      return () => {
        recorder.unsubscribes += 1;
      };
    },
  }) as unknown as MapClient;

test("a right-click dispatches studio.contextmenu.open with the coordinate under the cursor", () => {
  dispatch.mockClear();
  const recorder = { emit: (_event: MapContextMenuEvent) => {}, unsubscribes: 0 };

  renderHook(() => useStudioContextMenu(fakeClient(recorder)), { wrapper });
  recorder.emit({ lngLat: [6.88, 45.85], point: [320, 240] });

  // The hook forwards only the coordinate; the tool resolves the pixel + POIs
  // from the map itself, so a human right-click and an agent open share one path.
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.contextmenu.open", { lngLat: [6.88, 45.85] });
});

test("the subscription is torn down when the client goes away", () => {
  const recorder = { emit: (_event: MapContextMenuEvent) => {}, unsubscribes: 0 };

  const { rerender } = renderHook(({ client }) => useStudioContextMenu(client), {
    initialProps: { client: fakeClient(recorder) as MapClient | null },
    wrapper,
  });
  rerender({ client: null });

  expect(recorder.unsubscribes).toBe(1);
});

test("no client means no subscription and no dispatch", () => {
  dispatch.mockClear();

  renderHook(() => useStudioContextMenu(null), { wrapper });

  expect(dispatch).not.toHaveBeenCalled();
});
