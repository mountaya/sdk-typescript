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

import { StudioProvider } from "../providers/studio.js";
import { type UseSegmentRowOptions, useSegmentRow } from "./useSegmentRow.js";

/**
 * The row's derivations, without the markup: which posture wins, how the two gestures on the
 * name share one click, and where a refusal goes.
 *
 * The posture ORDER is the load-bearing part and the reason it is a closed union rather than
 * a set of booleans: a renderer that asked them in a different order would show a lock on a
 * row the server has never seen.
 */

afterEach(cleanup);

// A test that fakes the clock hands it back here as well as at its own end, so one that fails
// midway leaves the next test the real clock.
afterEach(() => {
  vi.useRealTimers();
});

const SEGMENT_ID = "seg-1";
const context: ToolBusContext = { capabilities: new Set<ToolCapability>(["editor"]) };

/**
 * The store's own segment shape, named off the setter that takes it rather than imported: the
 * wire aliases are `@mountaya/client`'s contract and this entry deliberately does not
 * republish them.
 */
type StoreItinerary = NonNullable<Parameters<UiStore["setActiveItinerary"]>[0]>;

const itinerary = {
  activity_id: "act-hike",
  id: "itin-1",
  segments: [
    {
      color: "#fa5252",
      geojson: {
        geometries: [
          {
            coordinates: [
              [6, 45],
              [7, 46],
            ],
            type: "MultiPoint",
          },
        ],
        type: "GeometryCollection",
      },
      id: SEGMENT_ID,
      mode: "directions",
      name: "Day 1",
    },
  ],
  waypoints: [],
} as unknown as StoreItinerary;

/**
 * A factory is accepted as well as an object so a test can hand the hook a FRESH prop object
 * on every render, which is what an inline arrow at a call site is. A fixed object cannot
 * express that, and the difference is exactly what one test below is about.
 */
const mount = (
  options: Partial<UseSegmentRowOptions> | (() => Partial<UseSegmentRowOptions>) = {},
  result: ToolResult = { ok: true, summary: "" },
) => {
  const dispatchUnsafe = vi.fn(async (..._args: unknown[]) => result);
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<ToolBusContext>;

  const store: UiStoreApi = createUiStore();
  store.getState().setActiveItinerary(itinerary);

  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ bus: bus, context: context, store: store }}>{children}</StudioProvider>
  );

  const hook = renderHook(
    () =>
      useSegmentRow({
        itineraryId: "itin-1",
        segmentId: SEGMENT_ID,
        segmentName: "Day 1",
        ...(typeof options === "function" ? options() : options),
      }),
    { wrapper },
  );

  return { dispatchUnsafe, hook, store };
};

test("a row with nothing holding it is interactive", () => {
  const { hook } = mount();

  expect(hook.result.current.posture).toEqual({ kind: "interactive" });
});

test("unsaved wins outright, ahead even of an open rename", () => {
  // Nothing about a row the server has never seen can be renamed, locked or driven, so the
  // other questions do not arise, which is why it is asked first rather than last.
  const { hook } = mount({
    agentLockHint: "driving",
    peerLockHint: "held",
    unsavedHint: "unsaved",
  });

  act(() => {
    hook.result.current.startRename();
  });

  expect(hook.result.current.posture).toEqual({ kind: "unsaved", reason: "unsaved" });
});

test("renaming wins over a lock that lands mid-rename, because the rename is already discarded", () => {
  const { hook, store } = mount({ agentLockHint: "driving" });

  act(() => {
    hook.result.current.startRename();
  });

  expect(hook.result.current.posture).toEqual({ kind: "renaming" });

  act(() => {
    store.setState({ agentDriving: true } as never);
  });

  // The lock closed the field, so the posture falls through to the lock rather than reporting
  // a rename that is no longer open.
  expect(hook.result.current.posture).toEqual({ kind: "agentDriving", reason: "driving" });
});

test("a peer's hold outranks a run's, because it can name a person", () => {
  const { hook, store } = mount({ agentLockHint: "driving", peerLockHint: "Ben is editing" });

  act(() => {
    store.setState({ agentDriving: true } as never);
  });

  expect(hook.result.current.posture).toEqual({ kind: "peerLocked", reason: "Ben is editing" });
});

test("a run holds the row only when the surface has a sentence for it", () => {
  // The pairing is deliberate: the lock is studio STATE and the sentence is COPY. A surface
  // that says nothing about a run is a surface that does not gate on one.
  const { hook, store } = mount();

  act(() => {
    store.setState({ agentDriving: true } as never);
  });

  expect(hook.result.current.posture).toEqual({ kind: "interactive" });
});

test("hovering emphasises the segment, and leaving restores the itinerary's", () => {
  // The pair is the whole reason this is a hook: a row that emphasised on enter and forgot to
  // restore on leave leaves the map dimmed around one segment forever.
  const { dispatchUnsafe, hook } = mount();

  act(() => {
    hook.result.current.rowProps.onMouseEnter();
  });

  expect(hook.result.current.active).toBe(true);
  expect(dispatchUnsafe).toHaveBeenLastCalledWith(context, "studio.itinerary.emphasis.set", {
    id: SEGMENT_ID,
    mode: "segment",
  });

  act(() => {
    hook.result.current.rowProps.onMouseLeave();
  });

  expect(hook.result.current.active).toBe(false);
  expect(dispatchUnsafe).toHaveBeenLastCalledWith(context, "studio.itinerary.emphasis.set", {
    id: "itin-1",
    mode: "itinerary",
  });
});

test("a row with no itinerary sends the map no emphasis, and still reveals its menu", () => {
  // A draft row's chain lives outside the open itinerary and its id is on no tile. An emphasis
  // on that id lights nothing and dims every line on the map, and with no itinerary to restore
  // to it stands as the map's last word once the pointer leaves.
  const { dispatchUnsafe, hook } = mount({ itineraryId: undefined });

  act(() => {
    hook.result.current.rowProps.onMouseEnter();
  });
  expect(hook.result.current.active).toBe(true);

  act(() => {
    hook.result.current.rowProps.onMouseLeave();
  });

  expect(hook.result.current.active).toBe(false);
  expect(dispatchUnsafe).not.toHaveBeenCalled();
});

test("a row unmounted under the pointer restores the itinerary's emphasis", () => {
  // The leave never arrives for a row that is removed while hovered, and the row's own
  // emphasis would otherwise stand until the selection moved.
  const { dispatchUnsafe, hook } = mount();

  act(() => {
    hook.result.current.rowProps.onMouseEnter();
  });
  hook.unmount();

  expect(dispatchUnsafe).toHaveBeenLastCalledWith(context, "studio.itinerary.emphasis.set", {
    id: "itin-1",
    mode: "itinerary",
  });
});

test("a row unmounted with the pointer elsewhere sends the map nothing", () => {
  const { dispatchUnsafe, hook } = mount();

  act(() => {
    hook.result.current.rowProps.onMouseEnter();
    hook.result.current.rowProps.onMouseLeave();
  });
  dispatchUnsafe.mockClear();
  hook.unmount();

  expect(dispatchUnsafe).not.toHaveBeenCalled();
});

test("a begin that throws while its payload is assembled reaches the host as a refused begin", async () => {
  // The begin is deferred and nobody awaits it, so a throw on the way to the dispatch is a
  // rejection nothing handles and a click that does nothing. A stored segment whose geometry
  // the seed rule cannot read is the case: here, a via list that is no list.
  vi.useFakeTimers();
  const onFailure = vi.fn();
  const { hook, store } = mount({ activitySlug: "hiking-and-trail", onFailure });
  act(() => {
    store.getState().setActiveItinerary({
      ...itinerary,
      segments: [
        {
          ...itinerary.segments[0],
          geojson: {
            geometries: [{ coordinates: null, type: "MultiPoint" }],
            type: "GeometryCollection",
          },
        },
      ],
    } as unknown as StoreItinerary);
  });

  act(() => {
    hook.result.current.editGeometry();
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1_000);
  });

  expect(onFailure).toHaveBeenCalledExactlyOnceWith({
    result: expect.objectContaining({ code: "internal", ok: false }),
    verb: "editBegin",
  });

  vi.useRealTimers();
});

test("the begin-edit is deferred, so the second click of a double-click can cancel it", async () => {
  vi.useFakeTimers();
  const onEditGeometry = vi.fn();
  const { hook } = mount({ onEditGeometry });

  act(() => {
    hook.result.current.editGeometry();
  });

  expect(onEditGeometry).not.toHaveBeenCalled();

  act(() => {
    hook.result.current.startRename();
  });

  await act(async () => {
    vi.advanceTimersByTime(1_000);
  });

  // A double-click renames, and its first click must not also open the geometry editor.
  expect(onEditGeometry).not.toHaveBeenCalled();
  expect(hook.result.current.posture).toEqual({ kind: "renaming" });

  vi.useRealTimers();
});

test("a single click reaches the override once the double-click window passes", async () => {
  vi.useFakeTimers();
  const onEditGeometry = vi.fn();
  const { hook } = mount({ onEditGeometry });

  act(() => {
    hook.result.current.editGeometry();
  });

  await act(async () => {
    vi.advanceTimersByTime(1_000);
  });

  expect(onEditGeometry).toHaveBeenCalledTimes(1);
});

test("with no override the row opens the persisted chain's edit for its own id", async () => {
  // The default is what makes a published row work in a studio without wiring: it arms the
  // engine with the same payload a click on the segment's line does.
  vi.useFakeTimers();
  const { dispatchUnsafe, hook } = mount({ activitySlug: "hiking-and-trail" });

  act(() => {
    hook.result.current.editGeometry();
  });

  await act(async () => {
    vi.advanceTimersByTime(1_000);
  });

  expect(dispatchUnsafe).toHaveBeenCalledWith(
    context,
    "studio.itinerary.segment.editBegin",
    expect.objectContaining({ segmentId: SEGMENT_ID }),
  );

  vi.useRealTimers();
});

test("a refused begin reaches the host, named with the verb it came from", async () => {
  // A click that silently does nothing reads as the studio having missed it, so the
  // one-edit-at-a-time gate's refusal is handed on like the row's other refusals.
  vi.useFakeTimers();
  const refusal = { code: "edit-in-progress" as const, error: "another edit", ok: false as const };
  const onFailure = vi.fn();
  const { hook } = mount({ activitySlug: "hiking-and-trail", onFailure }, refusal);

  act(() => {
    hook.result.current.editGeometry();
  });

  await act(async () => {
    vi.advanceTimersByTime(1_000);
  });

  expect(onFailure).toHaveBeenCalledWith({ result: refusal, verb: "editBegin" });

  vi.useRealTimers();
});

test("a refusal from one of the row's own verbs is reported once, from the state it sets", async () => {
  // An effect rather than a call inside the verb, because `lastFailure` is state: reporting it
  // during render would fire again on every re-render the row does for anything else.
  const refusal = { code: "conflict" as const, error: "not an edge", ok: false as const };
  const onFailure = vi.fn();
  const { hook } = mount({ onFailure }, refusal);

  await act(async () => {
    await hook.result.current.actions.remove();
  });

  expect(onFailure).toHaveBeenCalledExactlyOnceWith({ result: refusal, verb: "remove" });

  act(() => {
    hook.result.current.rowProps.onFocus();
  });

  expect(onFailure).toHaveBeenCalledTimes(1);
});

test("an inline onFailure is reported once per refusal, not once per render", async () => {
  // The shape a consumer writes (`onFailure={(f) => notify(t(f.verb))}`) and the reason the
  // effect reads the handler through a ref instead of depending on it. An inline arrow has a
  // new identity every render, so a dependency on it re-runs the effect for every render the
  // row does for anything else while a failure stands: one refusal, one toast per keystroke
  // elsewhere on the page, with the consumer's own code looking like the cause.
  //
  // The test above cannot see this. It passes ONE `vi.fn()`, whose identity never changes, so
  // it holds the "reported once" promise for the only caller that was never at risk.
  const refusal = { code: "conflict" as const, error: "not an edge", ok: false as const };
  const onFailure = vi.fn();
  const { hook } = mount(() => ({ onFailure: (failure) => onFailure(failure) }), refusal);

  await act(async () => {
    await hook.result.current.actions.remove();
  });

  expect(onFailure).toHaveBeenCalledExactlyOnceWith({ result: refusal, verb: "remove" });

  // Three renders that have nothing to do with the failure, two of them driven by the row's
  // own state so a re-render is guaranteed rather than assumed.
  act(() => {
    hook.result.current.rowProps.onFocus();
  });
  act(() => {
    hook.result.current.rowProps.onMouseEnter();
  });
  hook.rerender();

  expect(onFailure).toHaveBeenCalledTimes(1);
});

test("focus leaving the whole row hides the trigger; focus moving inside it does not", () => {
  // A keyboard user has to be able to tab from the row into its menu, so only a related target
  // OUTSIDE the row's subtree puts the trigger away again.
  const { hook } = mount();

  act(() => {
    hook.result.current.rowProps.onFocus();
  });

  expect(hook.result.current.active).toBe(true);

  const inside = document.createElement("button");
  const row = document.createElement("div");
  row.append(inside);

  act(() => {
    hook.result.current.rowProps.onBlur({
      currentTarget: row,
      relatedTarget: inside,
    } as never);
  });

  expect(hook.result.current.active).toBe(true);

  act(() => {
    hook.result.current.rowProps.onBlur({
      currentTarget: row,
      relatedTarget: document.createElement("button"),
    } as never);
  });

  expect(hook.result.current.active).toBe(false);
});

test("the map hovering this segment's line is reported back to the row", () => {
  const { hook, store } = mount();

  act(() => {
    store.getState().setHoveredEntity({ id: SEGMENT_ID, kind: "segment" });
  });

  expect(hook.result.current.mapHovered).toBe(true);
});

test("Enter on a name the field marks invalid holds the rename open and renames nothing", () => {
  // One character is under the display name's floor, and the field says so in red. A commit of
  // it would close the field and hand the name to a rename the bus refuses, so the reader would
  // watch the name they typed leave and the old one return with nothing said. The waypoint
  // row's field is held open by the same rule.
  const { dispatchUnsafe, hook } = mount();

  act(() => {
    hook.result.current.startRename();
  });
  act(() => {
    hook.result.current.rename.setValue("D");
  });
  act(() => {
    hook.result.current.rename.commit();
  });

  expect(hook.result.current.rename.editing).toBe(true);
  expect(hook.result.current.rename.value).toBe("D");
  expect(hook.result.current.posture).toEqual({ kind: "renaming" });
  expect(dispatchUnsafe.mock.calls.map(([, name]) => name)).not.toContain(
    "studio.itinerary.segment.rename",
  );
});

test("Enter on a name the rule takes closes the rename and dispatches it", () => {
  // The control for the case above: the rule holds a refused name and no other.
  const { dispatchUnsafe, hook } = mount();

  act(() => {
    hook.result.current.startRename();
  });
  act(() => {
    hook.result.current.rename.setValue("Day one");
  });
  act(() => {
    hook.result.current.rename.commit();
  });

  expect(hook.result.current.rename.editing).toBe(false);
  expect(dispatchUnsafe.mock.calls.map(([, name, input]) => ({ input, name }))).toContainEqual({
    input: { itineraryId: "itin-1", name: "Day one", segmentId: SEGMENT_ID },
    name: "studio.itinerary.segment.rename",
  });
});
