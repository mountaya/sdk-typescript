import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vite-plus/test";

import type {
  ItineraryViewSource,
  ToolBusContext,
  ToolBusDispatch,
  ToolCapability,
  ToolErrorCode,
  ToolResult,
  UiStore,
  UiStoreApi,
} from "@mountaya/studio";
import { createUiStore } from "@mountaya/studio";

import { StudioProvider } from "../providers/studio.js";
import { type SegmentListModel, useSegmentList } from "./useSegmentList.js";

/**
 * How the list's group verbs read the chain: through the chain model, the fold the rows and the
 * row menu are drawn from, so that what the menu says a verb does and what the verb does are one
 * answer. And which refusals of its chain verbs reach `onFailure`: the ones a row keeps as its
 * `lastFailure`, since a host maps both to one sentence.
 */

afterEach(cleanup);

/** Refuses anything but `false`, so a probe that stopped being false fails to compile. */
const refuted = <T extends false>(_probe: T): void => {};

const context: ToolBusContext = { capabilities: new Set<ToolCapability>(["editor"]) };

/**
 * The store's own itinerary shape, named off the setter that takes it rather than imported: the
 * wire aliases are `@mountaya/client`'s contract and this entry does not republish them.
 */
type StoreItinerary = NonNullable<Parameters<UiStore["setActiveItinerary"]>[0]>;

/** A segment of the chain, in the group `groupId` names, or in none. */
const segment = (id: string, groupId: string | null) => ({
  color: "#fa5252",
  geojson: {
    coordinates: [
      [6, 45],
      [7, 46],
    ],
    type: "LineString",
  },
  group_id: groupId,
  id,
  mode: "directions",
  name: id,
});

/** A group the itinerary lists. */
const group = (id: string) => ({ color: "#228be6", id, name: `Group ${id}` });

/** What the bus answers, and who hears the list's refusals. */
interface MountOptions {
  readonly answer?: ToolResult;
  /** Whether the host writes its `onFailure` inline: a new function at every render. */
  readonly inline?: boolean;
  readonly onFailure?: Parameters<typeof useSegmentList>[0]["onFailure"];
}

/**
 * mount opens an itinerary with this chain and these groups, and renders the list over it with a
 * bus that records what it was asked for and answers every dispatch with `answer`, a success unless
 * named.
 */
const mount = (
  segments: ReturnType<typeof segment>[],
  groups: ReturnType<typeof group>[],
  { answer = { ok: true, summary: "" }, inline = false, onFailure }: MountOptions = {},
) => {
  const dispatchUnsafe = vi.fn(async (..._args: unknown[]): Promise<ToolResult> => answer);
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<ToolBusContext>;
  const itinerary = {
    activity_id: "act-hike",
    groups,
    id: "itin-1",
    segments,
    waypoints: [],
  } as unknown as StoreItinerary;
  const store: UiStoreApi = createUiStore();
  store.getState().setActiveItinerary(itinerary);

  const wrapper = ({ children }: { children: ReactNode }) => (
    <StudioProvider data={{ bus, context, store }}>{children}</StudioProvider>
  );
  const hook = renderHook(
    () =>
      useSegmentList({
        itineraryId: "itin-1",
        // Created in the render callback where the case asks for it, as a host that writes the
        // prop inline creates it: `rerender` then hands the hook a function it has not seen.
        onFailure: inline ? (failure) => onFailure?.(failure) : onFailure,
        segments: itinerary.segments as ItineraryViewSource["segments"],
      }),
    { wrapper },
  );

  /** Every verb the list dispatched, by name and input. */
  const dispatched = () => dispatchUnsafe.mock.calls.map(([, name, input]) => ({ input, name }));

  return { dispatched, hook };
};

it("dissolves a group of two when one member leaves, since one member is no group", async () => {
  const { dispatched, hook } = mount(
    [segment("a", "g1"), segment("b", "g1"), segment("c", null)],
    [group("g1")],
  );

  await act(async () => {
    hook.result.current.actions.removeFromGroup("a");
  });

  expect(dispatched()).toEqual([
    { input: { groupId: "g1", itineraryId: "itin-1" }, name: "studio.itinerary.group.delete" },
  ]);
});

it("shrinks a larger group to the members that stay", async () => {
  const { dispatched, hook } = mount(
    [segment("a", "g1"), segment("b", "g1"), segment("c", "g1")],
    [group("g1")],
  );

  await act(async () => {
    hook.result.current.actions.removeFromGroup("c");
  });

  expect(dispatched()).toEqual([
    {
      input: { groupId: "g1", itineraryId: "itin-1", segmentIds: ["a", "b"] },
      name: "studio.itinerary.group.setRange",
    },
  ]);
});

it("reads a member of a group the itinerary does not list as ungrouped, as the model does", async () => {
  // A group delete and the chain that referenced it land a frame apart. The chain model reads
  // such a segment as ungrouped, which is why its row offers no "remove from group" at all; a
  // verb reading the chain on its own would still dispatch against the group that is gone.
  const { dispatched, hook } = mount([segment("a", "g1"), segment("b", "g1")], []);

  await act(async () => {
    hook.result.current.actions.removeFromGroup("a");
  });

  expect(hook.result.current.groupRuns.get("a")?.group).toBeNull();
  expect(dispatched()).toEqual([]);
});

it("does nothing for a segment in no group", async () => {
  const { dispatched, hook } = mount(
    [segment("a", "g1"), segment("b", "g1"), segment("c", null)],
    [group("g1")],
  );

  await act(async () => {
    hook.result.current.actions.removeFromGroup("c");
  });

  expect(dispatched()).toEqual([]);
});

it.each<ToolErrorCode>(["confirmation-denied", "confirmation-timeout"])(
  "hands onFailure no %s from a gutter's merge or insert, as a row keeps none",
  async (code) => {
    // The verb never ran: the user declined the prompt or let it expire, or nobody was asked. A
    // gutter reporting it would put an error on screen that the same merge from a row's menu does
    // not, through the one callback a host maps both to.
    const onFailure = vi.fn();
    const { hook } = mount([segment("a", null), segment("b", null)], [], {
      answer: { code, error: "withheld", ok: false },
      onFailure,
    });

    await act(() => hook.result.current.actions.merge("a"));
    await act(() => hook.result.current.actions.insert(null, "directions"));

    expect(onFailure).not.toHaveBeenCalled();
  },
);

it("hands onFailure every other refusal of a gutter's verb, with the verb it came from", async () => {
  const onFailure = vi.fn();
  const refused: ToolResult = { code: "limit-reached", error: "full", ok: false };
  const { hook } = mount([segment("a", null), segment("b", null)], [], {
    answer: refused,
    onFailure,
  });

  await act(() => hook.result.current.actions.merge("a"));
  await act(() => hook.result.current.actions.insert(null, "directions"));

  expect(onFailure.mock.calls).toEqual([
    [{ result: refused, verb: "merge" }],
    [{ result: refused, verb: "insert" }],
  ]);
});

it("hands onFailure a refused group verb, with the verb it came from", async () => {
  // The group form's open, a group's dissolve and a group's range are refused as a chain verb
  // is: by a peer's lock on the group, over a staged draft. A row's menu closes on the click, so
  // the list's one callback is where the refusal is heard.
  const onFailure = vi.fn();
  const refused: ToolResult = { code: "collab-locked", error: "held", ok: false };
  const pair = mount([segment("a", "g1"), segment("b", "g1"), segment("c", null)], [group("g1")], {
    answer: refused,
    onFailure,
  });

  await act(async () => pair.hook.result.current.actions.editGroup("g1"));
  await act(async () => pair.hook.result.current.actions.groupSegment("c"));
  await act(async () => pair.hook.result.current.actions.removeFromGroup("a"));

  expect(onFailure.mock.calls).toEqual([
    [{ result: refused, verb: "groupOpen" }],
    [{ result: refused, verb: "groupOpen" }],
    [{ result: refused, verb: "groupDelete" }],
  ]);

  onFailure.mockClear();
  const run = mount([segment("a", "g1"), segment("b", "g1"), segment("c", "g1")], [group("g1")], {
    answer: refused,
    onFailure,
  });

  await act(async () => run.hook.result.current.actions.removeFromGroup("c"));

  expect(onFailure.mock.calls).toEqual([[{ result: refused, verb: "groupSetRange" }]]);
});

it.each<ToolErrorCode>(["confirmation-denied", "confirmation-timeout"])(
  "hands onFailure no %s from a group verb, as a gutter's verb hands none",
  async (code) => {
    const onFailure = vi.fn();
    const { hook } = mount([segment("a", "g1"), segment("b", "g1")], [group("g1")], {
      answer: { code, error: "withheld", ok: false },
      onFailure,
    });

    await act(async () => hook.result.current.actions.editGroup("g1"));
    await act(async () => hook.result.current.actions.removeFromGroup("a"));

    expect(onFailure).not.toHaveBeenCalled();
  },
);

it("keeps the group verbs' identity under an onFailure written inline", async () => {
  // A list bundles the group verbs into objects every memoised row compares by reference, so a
  // host's inline callback must move none of them.
  const onFailure = vi.fn();
  const refused: ToolResult = { code: "collab-locked", error: "held", ok: false };
  const { hook } = mount([segment("a", "g1"), segment("b", "g1")], [group("g1")], {
    answer: refused,
    inline: true,
    onFailure,
  });
  const before = hook.result.current.actions;

  hook.rerender();

  expect(hook.result.current.actions.editGroup).toBe(before.editGroup);
  expect(hook.result.current.actions.groupSegment).toBe(before.groupSegment);
  expect(hook.result.current.actions.removeFromGroup).toBe(before.removeFromGroup);

  // A verb held from the first render still reaches the callback the last render stated.
  await act(async () => before.editGroup("g1"));

  expect(onFailure.mock.calls).toEqual([[{ result: refused, verb: "groupOpen" }]]);
});

it("keeps the list's actions under an onFailure written inline", async () => {
  // Every memoized row is handed `actions`, so an inline callback that moved `insert` or `merge`
  // would render every row of the list at each render of the host.
  const onFailure = vi.fn();
  const refused: ToolResult = { code: "collab-locked", error: "held", ok: false };
  const { hook } = mount([segment("a", null), segment("b", null)], [], {
    answer: refused,
    inline: true,
    onFailure,
  });
  const before = hook.result.current.actions;

  hook.rerender();

  expect(hook.result.current.actions).toBe(before);

  await act(async () => before.merge("a"));

  expect(onFailure.mock.calls).toEqual([[{ result: refused, verb: "merge" }]]);
});

it("opens no group form for a segment the stored chain does not hold", () => {
  // The list draws rows the stored chain does not hold: a from-scratch draft at its tail, a
  // proposal. Asked to group one, the lookup answers no position, and a form opened on that
  // answer is seeded with the id beside the HEAD of the chain, a pair that are no neighbours.
  const { dispatched, hook } = mount([segment("a", null), segment("b", null)], []);

  act(() => {
    hook.result.current.actions.groupSegment("a-live-draft");
  });

  expect(dispatched()).toEqual([]);
});

it("seeds a group form with the segment and the free neighbour after it", () => {
  // The control for the case above: an id the chain holds opens the form on its own run.
  const { dispatched, hook } = mount([segment("a", null), segment("b", null)], []);

  act(() => {
    hook.result.current.actions.groupSegment("a");
  });

  expect(dispatched()).toEqual([
    {
      input: { groupId: null, itineraryId: "itin-1", seedSegmentIds: ["a", "b"] },
      name: "studio.itinerary.group.modal.open",
    },
  ]);
});

it("answers no end of the chain's tail, which an append asks the bus for", () => {
  // An appended segment pins its start through `studio.itinerary.segment.insertBegin`, which
  // reads the chain where it stands, so the model states no coordinate for a caller to carry.
  const { hook } = mount([segment("a", null), segment("b", null)], []);

  expect(hook.result.current).not.toHaveProperty("previousEnd");
  refuted<"previousEnd" extends keyof SegmentListModel ? true : false>(false);
});
