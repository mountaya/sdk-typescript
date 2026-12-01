import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type {
  ToolBusContext,
  ToolBusDispatch,
  ToolCapability,
  ToolResult,
  UiStore,
  UiStoreApi,
} from "@mountaya/studio";
import { createUiStore } from "@mountaya/studio";
import { fakeStudioToolContext, studioToolBus } from "@mountaya/studio/testing";

import { StudioProvider } from "../providers/studio.js";
import { type UseWaypointRowOptions, useWaypointRow } from "./useWaypointRow.js";

/**
 * The waypoint row's derivations: which backend each verb reaches, how the move and the rename
 * share one click, and what a held row says.
 */

afterEach(cleanup);

// A test that fakes the clock hands it back here as well as at its own end, so one that fails
// midway leaves the next test the real clock.
afterEach(() => {
  vi.useRealTimers();
});

const WAYPOINT_ID = "wp-1";
const context: ToolBusContext = { capabilities: new Set<ToolCapability>(["editor"]) };

type StoreItinerary = NonNullable<Parameters<UiStore["setActiveItinerary"]>[0]>;
type StoreWaypoint = StoreItinerary["waypoints"][number];

const saved = {
  color: "#1971c2",
  geojson: { coordinates: [6, 45], type: "Point" },
  icon: "water",
  id: WAYPOINT_ID,
  mode: "point",
  name: "The spring",
} as unknown as StoreWaypoint;

const mount = (
  options: Partial<UseWaypointRowOptions> = {},
  result: ToolResult = { ok: true, summary: "" },
) => {
  const dispatchUnsafe = vi.fn(async (..._args: unknown[]) => result);
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<ToolBusContext>;

  const store: UiStoreApi = createUiStore();

  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ bus: bus, context: context, store: store }}>{children}</StudioProvider>
  );

  const hook = renderHook(
    () => useWaypointRow({ itineraryId: "itin-1", waypointId: WAYPOINT_ID, ...options }),
    { wrapper },
  );

  return { dispatchUnsafe, hook, store };
};

test("a saved row's verbs write through, scoped by the itinerary", async () => {
  const { dispatchUnsafe, hook } = mount();

  await act(async () => {
    await hook.result.current.actions.rename("The source");
  });
  expect(dispatchUnsafe).toHaveBeenLastCalledWith(context, "studio.itinerary.waypoint.rename", {
    itineraryId: "itin-1",
    name: "The source",
    waypointId: WAYPOINT_ID,
  });

  await act(async () => {
    await hook.result.current.actions.setIcon("hut");
  });
  expect(dispatchUnsafe).toHaveBeenLastCalledWith(context, "studio.itinerary.waypoint.setIcon", {
    icon: "hut",
    itineraryId: "itin-1",
    waypointId: WAYPOINT_ID,
  });
});

test("a create session's verbs write at the session's own draft, with no itinerary to scope to", async () => {
  // The three destinations differ only in the tool NAME and the scope, which is exactly why
  // they belong in one place: four call sites choosing between them will eventually choose
  // differently in one of them.
  const { dispatchUnsafe, hook } = mount({ itineraryId: undefined, session: true });

  await act(async () => {
    await hook.result.current.actions.recolor("#e8590c");
  });

  expect(dispatchUnsafe).toHaveBeenLastCalledWith(
    context,
    "studio.itinerary.waypoint.editSetColor",
    { color: "#e8590c", waypointId: WAYPOINT_ID },
  );
});

test("a create session's delete ends the session, asking nothing and deleting nothing", async () => {
  // The row of a place being created has nothing saved to delete. The persisted delete asks a
  // reader to confirm the destruction of a waypoint that never existed, sends a request naming
  // no itinerary, and ends the session by a store write that skips everything the cancel owns:
  // the engine's teardown, the POI view and the lock the begin took.
  const bus = studioToolBus();
  const store = createUiStore();
  const confirm = vi.fn(async () => true);
  const studioContext = fakeStudioToolContext({ bus, confirm, ui: store });
  const begun = await bus.dispatch(studioContext, "studio.itinerary.waypoint.editBegin", {
    initialColor: "#1971c2",
    initialIcon: "camping",
    initialLngLat: [6, 45],
    initialName: "",
    intent: "create",
    mode: "point",
    waypointId: WAYPOINT_ID,
  });
  expect(begun).toEqual(expect.objectContaining({ ok: true }));
  expect(store.getState().waypointEditSession?.waypointId).toBe(WAYPOINT_ID);
  const dispatched = vi.spyOn(bus, "dispatchUnsafe");

  const hook = renderHook(() => useWaypointRow({ session: true, waypointId: WAYPOINT_ID }), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <StudioProvider data={{ bus, context: studioContext, store }}>{children}</StudioProvider>
    ),
  });

  await act(async () => {
    await hook.result.current.actions.remove();
  });
  await vi.waitFor(() => expect(store.getState().waypointEditSession).toBeNull());

  expect(dispatched.mock.calls.map(([, name]) => name)).toEqual([
    "studio.itinerary.waypoint.editCancel",
  ]);
  expect(confirm).not.toHaveBeenCalled();
});

test("an empty rename writes nothing: a cleared field is an abandoned edit", async () => {
  const { dispatchUnsafe, hook } = mount();

  await act(async () => {
    await hook.result.current.actions.rename("   ");
  });

  expect(dispatchUnsafe).not.toHaveBeenCalled();
});

test("a row with no saved waypoint offers no move at all", () => {
  // Undefined rather than a no-op, so a caller wiring it to a body click and to a menu item
  // gets both ABSENT rather than inert.
  const { hook } = mount();

  expect(hook.result.current.moveOnMap).toBeUndefined();
});

test("the move seeds from the waypoint's CURRENT state", async () => {
  // A seed of defaults would recolour the marker the reader drags, and save it so.
  vi.useFakeTimers();
  const { dispatchUnsafe, hook } = mount({ waypoint: saved });

  act(() => {
    hook.result.current.moveOnMap?.();
  });

  await act(async () => {
    vi.advanceTimersByTime(1_000);
  });

  expect(dispatchUnsafe).toHaveBeenLastCalledWith(
    context,
    "studio.itinerary.waypoint.editBegin",
    expect.objectContaining({
      initialColor: "#1971c2",
      initialIcon: "water",
      initialLngLat: [6, 45],
      initialName: "The spring",
      intent: "update",
      waypointId: WAYPOINT_ID,
    }),
  );

  vi.useRealTimers();
});

test("a waypoint with no usable coordinate opens unplaced, which the next click fills", async () => {
  vi.useFakeTimers();
  const { dispatchUnsafe, hook } = mount({
    waypoint: { ...saved, geojson: { type: "Point" } } as unknown as StoreWaypoint,
  });

  act(() => {
    hook.result.current.moveOnMap?.();
  });

  await act(async () => {
    vi.advanceTimersByTime(1_000);
  });

  expect(dispatchUnsafe).toHaveBeenLastCalledWith(
    context,
    "studio.itinerary.waypoint.editBegin",
    expect.objectContaining({ initialLngLat: null }),
  );

  vi.useRealTimers();
});

/** Arms the row's move and lets the double-click window pass. */
const moved = async (waypoint: StoreWaypoint) => {
  vi.useFakeTimers();
  const mounted = mount({ waypoint });

  act(() => {
    mounted.hook.result.current.moveOnMap?.();
  });

  await act(async () => {
    await vi.advanceTimersByTimeAsync(1_000);
  });

  vi.useRealTimers();

  return mounted;
};

test("a waypoint as the API sends it, a collection of one point, opens at that point", async () => {
  // A saved waypoint's geometry arrives wrapped in a collection. Read as a bare point it holds
  // no coordinates, so every move of a saved place opens unplaced and the marker a reader
  // means to drag is not there to drag.
  const { dispatchUnsafe } = await moved({
    ...saved,
    geojson: {
      geometries: [{ coordinates: [6.88, 45.85], type: "Point" }],
      type: "GeometryCollection",
    },
  } as unknown as StoreWaypoint);

  expect(dispatchUnsafe).toHaveBeenLastCalledWith(
    context,
    "studio.itinerary.waypoint.editBegin",
    expect.objectContaining({ initialLngLat: [6.88, 45.85] }),
  );
});

test.each([
  [
    "a line",
    {
      coordinates: [
        [6, 45],
        [7, 46],
      ],
      type: "LineString",
    },
  ],
  ["a point whose ordinates are no numbers", { coordinates: ["6", "45"], type: "Point" }],
  ["a point at no finite place", { coordinates: [Number.NaN, 45], type: "Point" }],
  ["a point of one ordinate", { coordinates: [6], type: "Point" }],
])("a waypoint whose geometry is %s opens unplaced", async (_label, geojson) => {
  const { dispatchUnsafe } = await moved({ ...saved, geojson } as unknown as StoreWaypoint);

  expect(dispatchUnsafe).toHaveBeenLastCalledWith(
    context,
    "studio.itinerary.waypoint.editBegin",
    expect.objectContaining({ initialLngLat: null }),
  );
});

test("a row with no itinerary sends the map no emphasis", () => {
  // A create draft's row: its id is on no tile, so an emphasis on it dims every saved marker
  // and, with no itinerary to restore to, stands once the pointer leaves.
  const { dispatchUnsafe, hook } = mount({ itineraryId: undefined, session: true });

  act(() => {
    hook.result.current.onMouseEnter();
    hook.result.current.onMouseLeave();
  });

  expect(dispatchUnsafe).not.toHaveBeenCalled();
});

test("a row unmounted under the pointer restores the itinerary's emphasis", () => {
  const { dispatchUnsafe, hook } = mount();

  act(() => {
    hook.result.current.onMouseEnter();
  });
  hook.unmount();

  expect(dispatchUnsafe).toHaveBeenLastCalledWith(context, "studio.itinerary.emphasis.set", {
    id: "itin-1",
    mode: "itinerary",
  });
});

test("a move whose begin throws reaches the host as a refusal of the move", async () => {
  // Nobody awaits the deferred begin, so a throw on its way to the dispatch is a rejection
  // nothing handles. A geometry whose members cannot be read is the case.
  vi.useFakeTimers();
  const onFailure = vi.fn();
  const unreadable = {
    ...saved,
    get geojson(): never {
      throw new Error("the record is detached");
    },
  } as unknown as StoreWaypoint;
  const { hook } = mount({ onFailure, waypoint: unreadable });

  act(() => {
    hook.result.current.moveOnMap?.();
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1_000);
  });

  expect(onFailure).toHaveBeenCalledExactlyOnceWith({
    result: expect.objectContaining({ code: "internal", ok: false }),
    verb: "move",
  });

  vi.useRealTimers();
});

test("the move is deferred, so a rename arriving second cancels it", async () => {
  // The layout owns the double-click, so the row learns the rename opened through its report,
  // and the pending move the first click scheduled is what a rename has to cancel.
  vi.useFakeTimers();
  const { dispatchUnsafe, hook } = mount({ waypoint: saved });

  act(() => {
    hook.result.current.moveOnMap?.();
    hook.result.current.cancelMove();
  });

  await act(async () => {
    vi.advanceTimersByTime(1_000);
  });

  expect(dispatchUnsafe).not.toHaveBeenCalled();

  vi.useRealTimers();
});

test("hovering emphasises the marker, and leaving restores the itinerary's", () => {
  // The pair is the whole reason it lives here: a row that emphasised on enter and forgot to
  // restore on leave leaves the map dimmed around one marker forever.
  const { dispatchUnsafe, hook } = mount();

  act(() => {
    hook.result.current.onMouseEnter();
  });
  expect(dispatchUnsafe).toHaveBeenLastCalledWith(context, "studio.itinerary.emphasis.set", {
    id: WAYPOINT_ID,
    mode: "waypoint",
  });

  act(() => {
    hook.result.current.onMouseLeave();
  });
  expect(dispatchUnsafe).toHaveBeenLastCalledWith(context, "studio.itinerary.emphasis.set", {
    id: "itin-1",
    mode: "itinerary",
  });
});

test("a peer's hold outranks a run's, because it can name a person", () => {
  const { hook, store } = mount({
    agentLockHint: "The co-pilot is at work",
    peerLockHint: "Ben is editing this",
  });

  act(() => {
    store.setState({ agentDriving: true } as never);
  });

  expect(hook.result.current.lockHint).toBe("Ben is editing this");
});

test("a run holds the row only when the surface has a sentence for it", () => {
  // The pairing is deliberate: the lock is studio STATE and the sentence is COPY. A surface that
  // says nothing about a run is a surface that does not gate on one.
  const { hook, store } = mount();

  act(() => {
    store.setState({ agentDriving: true } as never);
  });

  expect(hook.result.current.lockHint).toBeNull();
});

test("the map hovering this waypoint's marker is reported back to the row", () => {
  const { hook, store } = mount();

  act(() => {
    store.getState().setHoveredEntity({ id: WAYPOINT_ID, kind: "waypoint" });
  });

  expect(hook.result.current.mapHovered).toBe(true);
});

test("a refused delete reaches the row's onFailure, with its verb", async () => {
  // A delete the write-through refuses brings the marker back on the refetch, so the row says
  // why rather than nothing.
  const onFailure = vi.fn();
  const { hook } = mount({ onFailure }, { code: "conflict", error: "held", ok: false });

  await act(async () => {
    await hook.result.current.actions.remove();
  });

  expect(onFailure).toHaveBeenCalledExactlyOnceWith({
    result: { code: "conflict", error: "held", ok: false },
    verb: "remove",
  });
});

test("a withheld confirmation reaches nobody", async () => {
  // A prompt the reader declined is their answer, and the verb never ran.
  const onFailure = vi.fn();
  const { hook } = mount(
    { onFailure },
    { code: "confirmation-denied", error: "withheld", ok: false },
  );

  await act(async () => {
    await hook.result.current.actions.remove();
  });

  expect(onFailure).not.toHaveBeenCalled();
});

test("moveOnMap keeps its identity across renders that restate onFailure inline", () => {
  // `onFailure={(failure) => notify(failure)}` is a new function at every render of the list,
  // and a memoized row handed `moveOnMap` renders again for each new identity.
  const store = createUiStore();
  const bus = studioToolBus();
  const hook = renderHook(
    ({ tick }: { readonly tick: number }) =>
      useWaypointRow({
        itineraryId: "itin-1",
        onFailure: () => tick,
        waypoint: saved,
        waypointId: WAYPOINT_ID,
      }),
    {
      initialProps: { tick: 0 },
      wrapper: ({ children }: { children: ReactNode }) => (
        <StudioProvider data={{ bus, context, store }}>{children}</StudioProvider>
      ),
    },
  );
  const first = hook.result.current.moveOnMap;

  hook.rerender({ tick: 1 });

  expect(hook.result.current.moveOnMap).toBe(first);
});
