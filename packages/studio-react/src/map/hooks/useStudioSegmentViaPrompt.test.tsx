// @vitest-environment happy-dom

import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, test, vi } from "vite-plus/test";

import type { MapClient, SegmentViaPromptEvent } from "@mountaya/elements/editor";
import type { ToolBusContext, ToolBusDispatch } from "@mountaya/studio";
import { createUiStore } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { useStudioSegmentViaPrompt } from "./useStudioSegmentViaPrompt.js";

// The hook reads the bus + context off the PUBLISHED studio provider and dispatches through
// them; a recording bus captures the tool name and input each gesture fires, so the test
// asserts the bus is the only surface that opens the prompt.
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
 * fakeClient is a MapClient whose onSegmentViaPrompt records the subscribed
 * callback (so a test can fire a handle gesture) and counts unsubscribes. The
 * hook touches no other command, so the rest of the surface is cast through
 * unknown the way the map impl tests fake a map.
 */
const fakeClient = (recorder: {
  emit: (prompt: SegmentViaPromptEvent) => void;
  unsubscribes: number;
}): MapClient =>
  ({
    onSegmentViaPrompt: (cb: (prompt: SegmentViaPromptEvent) => void) => {
      recorder.emit = cb;

      return () => {
        recorder.unsubscribes += 1;
      };
    },
  }) as unknown as MapClient;

test("a handle gesture dispatches the prompt-open tool with the handle index and coordinate", () => {
  dispatch.mockClear();
  const recorder = { emit: (_prompt: SegmentViaPromptEvent) => {}, unsubscribes: 0 };

  renderHook(() => useStudioSegmentViaPrompt(fakeClient(recorder)), { wrapper });
  recorder.emit({ index: 2, lngLat: [6.88, 45.85] });

  // The hook forwards only what the engine observed; the tool projects the popup
  // pixel from the map itself, so a human gesture and an agent open share one path.
  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.segment.via.promptOpen", {
    index: 2,
    lngLat: [6.88, 45.85],
  });
});

test("the subscription is torn down when the client goes away", () => {
  const recorder = { emit: (_prompt: SegmentViaPromptEvent) => {}, unsubscribes: 0 };

  const { rerender } = renderHook(({ client }) => useStudioSegmentViaPrompt(client), {
    initialProps: { client: fakeClient(recorder) as MapClient | null },
    wrapper,
  });
  rerender({ client: null });

  expect(recorder.unsubscribes).toBe(1);
});
