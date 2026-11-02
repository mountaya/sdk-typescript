// @vitest-environment happy-dom

import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ItineraryWithDetails } from "@mountaya/elements/data";
import {
  createUiStore,
  type ToolBusContext,
  type ToolBusDispatch,
  type ToolCapability,
  type ToolResult,
  type UiStoreApi,
} from "@mountaya/studio";

import { makeItineraryFixture, makeLineSegment } from "../../testing/itinerary.js";
import { StudioProvider } from "../providers/studio.js";
import { STREETVIEW_CORRIDOR_METERS, useStreetViewCorridor } from "./useStreetViewCorridor.js";

/**
 * The Street View pegman's corridor: the lines of the open itinerary it may be dropped along,
 * and the three verbs a drag and a drop dispatch.
 */

afterEach(cleanup);

const context: ToolBusContext = { capabilities: new Set<ToolCapability>(["editor"]) };

/** An itinerary of two segments, each a line of positions that carry an elevation. */
const itinerary = (): ItineraryWithDetails => ({
  ...makeItineraryFixture(),
  id: "itin-1",
  segments: [
    makeLineSegment({
      color: "#1c7ed6",
      coordinates: [
        [6, 45, 1_000],
        [6.01, 45, 1_010],
      ],
      id: "seg-a",
      name: "First",
    }),
    makeLineSegment({
      color: "#1c7ed6",
      coordinates: [
        [6.01, 45, 1_010],
        [6.02, 45.01, 1_020],
      ],
      id: "seg-b",
      name: "Second",
      position: 1,
    }),
  ],
  waypoints: [],
});

const mount = (bounded: boolean, store: UiStoreApi = createUiStore()) => {
  const dispatch = vi.fn(
    async (..._args: unknown[]): Promise<ToolResult> => ({
      ok: true,
      summary: "",
    }),
  );
  // A double of the two members the hook calls. The bus's own type carries every verb's input
  // and answer, which a double that answers one scripted result under every name cannot state.
  const bus = { dispatch, dispatchUnsafe: dispatch } as unknown as ToolBusDispatch<ToolBusContext>;
  const hook = renderHook((current: boolean) => useStreetViewCorridor(current), {
    initialProps: bounded,
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ bus, context, store }}>{children}</StudioProvider>
    ),
  });

  return {
    /** The verb and the input of each dispatch, in order. */
    dispatched: (): { input: unknown; name: unknown }[] =>
      dispatch.mock.calls.map(([, name, input]) => ({ input, name })),
    hook,
    store,
  };
};

const withItinerary = (): UiStoreApi => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary());

  return store;
};

describe("a bounded corridor", () => {
  it("is the open itinerary's lines, in segment order, at a hundred meters", () => {
    const { hook } = mount(true, withItinerary());

    expect(STREETVIEW_CORRIDOR_METERS).toBe(100);
    expect(hook.result.current.bounds?.radiusMeters).toBe(100);
    expect(hook.result.current.bounds?.lines.map((line) => line.coordinates)).toEqual([
      [
        [6, 45, 1_000],
        [6.01, 45, 1_010],
      ],
      [
        [6.01, 45, 1_010],
        [6.02, 45.01, 1_020],
      ],
    ]);
  });

  it("is a corridor of no line while no itinerary is open", () => {
    const { hook } = mount(true);

    expect(hook.result.current.bounds).toEqual({ lines: [], radiusMeters: 100 });
  });

  it("keeps its identity, and the answer's, while the segments stand", () => {
    const { hook, store } = mount(true, withItinerary());
    const first = hook.result.current;

    // A write the corridor does not follow.
    act(() => store.setState({ locating: true }));
    hook.rerender(true);

    expect(hook.result.current).toBe(first);
    expect(hook.result.current.bounds).toBe(first.bounds);
  });

  it("is built again when the itinerary's segments change", () => {
    const { hook, store } = mount(true, withItinerary());
    const first = hook.result.current.bounds;

    act(() => store.getState().setActiveItinerary({ ...itinerary(), segments: [] }));

    expect(hook.result.current.bounds).not.toBe(first);
    expect(hook.result.current.bounds?.lines).toEqual([]);
  });

  it("a drag start shows the coverage, then sets the corridor with each position cut to two ordinates", () => {
    const { dispatched, hook } = mount(true, withItinerary());

    act(() => hook.result.current.onDragStart());

    expect(dispatched()).toEqual([
      { input: { visible: true }, name: "studio.streetview.coverage.set" },
      {
        input: {
          lines: [
            [
              [6, 45],
              [6.01, 45],
            ],
            [
              [6.01, 45],
              [6.02, 45.01],
            ],
          ],
          radiusMeters: 100,
        },
        name: "studio.streetview.corridor.set",
      },
    ]);
  });

  it("a drag end hides the coverage, then clears the corridor", () => {
    const { dispatched, hook } = mount(true, withItinerary());

    act(() => hook.result.current.onDragEnd());

    expect(dispatched()).toEqual([
      { input: { visible: false }, name: "studio.streetview.coverage.set" },
      { input: { lines: null, radiusMeters: 100 }, name: "studio.streetview.corridor.set" },
    ]);
  });
});

describe("an unbounded corridor", () => {
  it("is undefined, whatever itinerary is open", () => {
    expect(mount(false, withItinerary()).hook.result.current.bounds).toBeUndefined();
  });

  it("renders nothing again when the itinerary changes: it reads none", () => {
    const store = withItinerary();
    let renders = 0;
    const bus = {
      dispatch: vi.fn(),
      dispatchUnsafe: vi.fn(),
      // The same double as `mount` builds, for a hook rendered with a counter.
    } as unknown as ToolBusDispatch<ToolBusContext>;
    renderHook(
      () => {
        renders += 1;

        return useStreetViewCorridor(false);
      },
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <StudioProvider data={{ bus, context, store }}>{children}</StudioProvider>
        ),
      },
    );
    const mounted = renders;

    act(() => store.getState().setActiveItinerary({ ...itinerary(), segments: [] }));

    expect(renders).toBe(mounted);
  });

  it("a drag shows and hides the coverage alone, and sets no corridor", () => {
    const { dispatched, hook } = mount(false, withItinerary());

    act(() => {
      hook.result.current.onDragStart();
      hook.result.current.onDragEnd();
    });

    expect(dispatched()).toEqual([
      { input: { visible: true }, name: "studio.streetview.coverage.set" },
      { input: { visible: false }, name: "studio.streetview.coverage.set" },
    ]);
  });
});

describe("a drop", () => {
  it.each([true, false])(
    "opens Street View at the position, latitude and longitude named (bounded: %s)",
    (bounded) => {
      const { dispatched, hook } = mount(bounded, withItinerary());

      // The map hands a position longitude first.
      act(() => hook.result.current.onOpen([6.8652, 45.8326]));

      expect(dispatched()).toEqual([
        { input: { lat: 45.8326, lng: 6.8652 }, name: "studio.streetview.open" },
      ]);
    },
  );
});
