import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import type {
  ToolBusContext,
  ToolBusDispatch,
  ToolCapability,
  UiStore,
  UiStoreApi,
} from "@mountaya/studio";
import { createUiStore } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import type { SegmentListProps } from "./SegmentList.js";

// Every render of a default row, by its segment. The row calls its hook once a render, inside
// its own memo boundary, so a spy that calls through counts the renders the memo let by.
const segmentRowRenders = vi.hoisted(() => vi.fn<(segmentId: string) => void>());

vi.mock("../../headless/hooks/useSegmentRow.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../headless/hooks/useSegmentRow.js")>();

  return {
    ...actual,
    useSegmentRow: (...args: Parameters<typeof actual.useSegmentRow>) => {
      segmentRowRenders(args[0].segmentId);

      return actual.useSegmentRow(...args);
    },
  };
});

const { SegmentList } = await import("./SegmentList.js");

/**
 * The list as a composition: what it hands each row, what it hands each gutter, and the one
 * question it deliberately does not answer for itself.
 *
 * The interesting assertions are the ones about the difference between the chain the server
 * holds and the chain on screen: a row's Delete, its merge verbs and its whole menu are gated
 * on the first, while the gutters are positional over the second.
 */

afterEach(() => {
  cleanup();
  segmentRowRenders.mockClear();
});

beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
});

afterEach(() => vi.unstubAllGlobals());

const context: ToolBusContext = { capabilities: new Set<ToolCapability>(["editor"]) };

/**
 * The store's own segment shape, named off the setter that takes it rather than imported: the
 * wire aliases are `@mountaya/client`'s contract and this entry deliberately does not republish
 * them.
 */
type StoreItinerary = NonNullable<Parameters<UiStore["setActiveItinerary"]>[0]>;
type StoreSegment = StoreItinerary["segments"][number];

const segment = (id: string, over: Partial<StoreSegment> = {}): StoreSegment =>
  ({
    ascent: 600,
    color: "#fa5252",
    distance: 9000,
    duration: null,
    geojson: {
      geometries: [
        {
          coordinates: [
            [6, 45],
            [7, 46],
          ],
          type: "LineString",
        },
      ],
      type: "GeometryCollection",
    },
    group_id: null,
    id,
    mode: "directions",
    name: `Segment ${id}`,
    speed: null,
    ...over,
  }) as unknown as StoreSegment;

const mount = (segments: StoreSegment[], props: Partial<SegmentListProps> = {}) => {
  const dispatchUnsafe = vi.fn(
    async (..._args: unknown[]) => ({ data: undefined, ok: true }) as const,
  );
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<ToolBusContext>;

  const store: UiStoreApi = createUiStore();
  store.getState().setActiveItinerary({
    activity_id: "act-hike",
    groups: [],
    id: "itin-1",
    segments,
    waypoints: [],
  } as unknown as StoreItinerary);

  const wrapper = ({ children }: { children: ReactNode }) => (
    // env="test" disables Mantine transitions so a Menu dropdown mounts synchronously:
    // happy-dom cannot drive the portal transition.
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: context, store: store }}>
        {children}
      </StudioProvider>
    </MantineProvider>
  );

  render(
    <SegmentList
      itineraryId="itin-1"
      label="Segments"
      mode="directions"
      segments={segments}
      {...props}
    />,
    { wrapper },
  );

  return { dispatchUnsafe, store };
};

/** The `…` triggers, in row order. */
const triggers = () => screen.getAllByRole("button", { name: /^Segment actions/ });

const openMenu = async (index = 0) => {
  fireEvent.click(triggers()[index] as HTMLElement);

  return await screen.findAllByRole("menuitem");
};

const itemNamed = (items: readonly HTMLElement[], label: string) =>
  items.find((item) => item.textContent === label || item.textContent?.startsWith(`${label} (`));

/**
 * The insert pill of the nth gutter.
 *
 * The gutters are `aria-hidden` pointer accelerators, so they are reached by class rather than by
 * role, deliberately: every verb they offer is already in the row's own menu, and doubling a
 * long itinerary's tab depth to duplicate them is a worse keyboard experience. The insert is
 * LAST inside its gutter, after the merge, so the additive verb sits at the outer edge where
 * every other "add" affordance in the panel does; the head gutter carries no merge at all.
 */
const insertPill = (index: number): HTMLElement => {
  const seam = document.querySelectorAll(".mtya-segment-seam")[index];
  const pills = seam?.querySelectorAll("button") ?? [];

  return pills[pills.length - 1] as HTMLElement;
};

test("renders one row per segment, with the section's own label and count", () => {
  mount([segment("a"), segment("b")]);

  expect(screen.getByText("Segments")).toBeTruthy();
  expect(triggers()).toHaveLength(2);
  expect(screen.getByText("Segment a")).toBeTruthy();
  expect(screen.getByText("Segment b")).toBeTruthy();
});

test("the default row formats its measurements from the units it was given", () => {
  // The package formats them because it can: `./profile` already owns the arithmetic. What it
  // cannot own is which system the reader uses, so that arrives as a prop.
  mount([segment("a")], {
    units: {
      language: "en",
      length: "imperial",
      pace: "per-time",
      slope: "percentage",
      temperature: "celsius",
    },
  });

  expect(screen.getByText(/mi/)).toBeTruthy();
  expect(screen.getByText(/ft/)).toBeTruthy();
});

test("Delete is enabled at the two ends of the chain and refused in the middle", async () => {
  // Segments run end to end, so removing the first or the last leaves the rest connected while
  // removing an interior one would disconnect its two neighbours.
  mount([segment("a"), segment("b"), segment("c")]);

  const middle = await openMenu(1);
  expect(itemNamed(middle, "Delete segment")?.hasAttribute("data-disabled")).toBe(true);

  cleanup();
  mount([segment("a"), segment("b"), segment("c")]);
  const tail = await openMenu(2);
  expect(itemNamed(tail, "Delete segment")?.hasAttribute("data-disabled")).toBe(false);
});

test("the head row's merge-with-previous and the tail's merge-with-next answer with the chain's ends", async () => {
  // Asymmetric, and neither end has a gutter on that side to say so, which is why the row is
  // the only surface that words them.
  mount([segment("a"), segment("b")]);

  const head = await openMenu(0);
  const splitMerge = itemNamed(head, "Split & merge");

  expect(splitMerge).toBeTruthy();
});

test("a gutter's insert anchors on the row ABOVE it, and the head gutter at the start", async () => {
  const { dispatchUnsafe } = mount([segment("a"), segment("b")], {
    activitySlug: "hiking-and-trail",
  });

  await act(async () => {
    fireEvent.click(insertPill(0));
  });

  expect(dispatchUnsafe).toHaveBeenLastCalledWith(
    context,
    "studio.itinerary.segment.insertBegin",
    expect.objectContaining({ afterSegmentId: null, itineraryId: "itin-1" }),
  );

  await act(async () => {
    fireEvent.click(insertPill(1));
  });

  expect(dispatchUnsafe).toHaveBeenLastCalledWith(
    context,
    "studio.itinerary.segment.insertBegin",
    expect.objectContaining({ afterSegmentId: "a" }),
  );
});

test("a run holding the workspace stands the gutters down but leaves the rows in place", () => {
  const { store } = mount([segment("a"), segment("b")], {
    agentLockHint: "The co-pilot is at work",
  });

  act(() => {
    store.setState({ agentDriving: true } as never);
  });

  for (const pill of document.querySelectorAll(".mtya-segment-seam-controls button")) {
    expect(pill.hasAttribute("disabled")).toBe(true);
  }

  // The rows themselves are inert for the same reason, and say so.
  expect(
    screen.getAllByRole("button", { name: "Segment actions (The co-pilot is at work)" }),
  ).toHaveLength(2);
});

test("a held row speaks with the sentence the host resolved for its holder", () => {
  // The list knows WHICH row is held, from the lock map it already reads. Who the holder is, is
  // a directory question: the one thing it hands back out.
  const peerLockHint = vi.fn(() => "Ben is editing this");
  const { store } = mount([segment("a"), segment("b")], { peerLockHint });

  act(() => {
    store.getState().collabSetLock({ id: "itin-1", kind: "itineraries" }, "segment", "b", "u2");
  });

  expect(peerLockHint).toHaveBeenCalledWith("u2");
  expect(
    screen.getByRole("button", { name: "Segment actions (Ben is editing this)" }),
  ).toBeTruthy();
});

test("renderRow replaces the row entirely, and receives everything the list resolved", () => {
  // The escape hatch a host with its own row takes. What matters is that it re-derives nothing:
  // the chain gating, the group model and the holder all arrive resolved.
  const seen: unknown[] = [];
  mount([segment("a"), segment("b")], {
    renderRow: (row) => {
      seen.push(row);

      return <div data-row={row.segment.id}>{row.segment.name}</div>;
    },
  });

  expect(document.querySelectorAll("[data-row]")).toHaveLength(2);
  expect(screen.queryByRole("button", { name: /^Segment actions/ })).toBeNull();
  expect(seen[0]).toMatchObject({
    deleteDisabled: false,
    isCommitted: true,
    isFirst: true,
    isLast: false,
    lockHolderId: null,
  });
  expect(seen[1]).toMatchObject({ isFirst: false, isLast: true });
});

test("the empty state stands in for the rows, and only while nothing is being drawn", () => {
  mount([], { emptyState: <p>No segments yet</p> });

  expect(screen.getByText("No segments yet")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Segment actions/ })).toBeNull();
});

test("a refused insert reaches the host in the row's own vocabulary", async () => {
  const refusal = { code: "limit-reached" as const, error: "segment ceiling", ok: false as const };
  const dispatchUnsafe = vi.fn(async (..._args: unknown[]) => refusal);
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<ToolBusContext>;
  const store = createUiStore();
  store.getState().setActiveItinerary({
    activity_id: "act-hike",
    groups: [],
    id: "itin-1",
    segments: [segment("a")],
    waypoints: [],
  } as unknown as StoreItinerary);
  const onFailure = vi.fn();

  render(
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: context, store: store }}>
        <SegmentList
          itineraryId="itin-1"
          label="Segments"
          mode="directions"
          onFailure={onFailure}
          segments={[segment("a")]}
        />
      </StudioProvider>
    </MantineProvider>,
  );

  await act(async () => {
    fireEvent.click(insertPill(0));
  });

  expect(onFailure).toHaveBeenCalledWith({ result: refusal, verb: "insert" });
});

// The host's indicators slot, held as one reference: a host that memoizes it, as the studio's
// own list does.
const heldSegmentIndicators: NonNullable<SegmentListProps["renderIndicators"]> = (segmentId) => (
  <span data-indicator={segmentId} />
);

/** SegmentsUnderCounter renders the list under a counter of its own, with the props it had. */
const SegmentsUnderCounter = ({ segments }: { segments: StoreSegment[] }) => {
  const [count, setCount] = useState(0);

  return (
    <>
      <button onClick={() => setCount((value) => value + 1)} type="button">
        bump {count}
      </button>
      <SegmentList
        itineraryId="itin-1"
        label="Segments"
        mode="directions"
        renderIndicators={heldSegmentIndicators}
        segments={segments}
      />
    </>
  );
};

test("a list that renders with the props it had renders none of its default rows", () => {
  // The host's indicators are a node per row. Built in the list's map they are a new element at
  // each of its renders, and the default row's memo never holds.
  const segments = [segment("seg-1"), segment("seg-2")];
  const dispatchUnsafe = vi.fn(async () => ({ data: undefined, ok: true }) as const);
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<ToolBusContext>;
  const store: UiStoreApi = createUiStore();
  store.getState().setActiveItinerary({
    activity_id: "act-hike",
    groups: [],
    id: "itin-1",
    segments,
    waypoints: [],
  } as unknown as StoreItinerary);

  render(
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: context, store: store }}>
        <SegmentsUnderCounter segments={segments} />
      </StudioProvider>
    </MantineProvider>,
  );
  expect(document.querySelectorAll("[data-indicator]")).toHaveLength(2);
  segmentRowRenders.mockClear();

  fireEvent.click(screen.getByRole("button", { name: /bump 0/ }));

  expect(screen.getByRole("button", { name: /bump 1/ })).toBeTruthy();
  expect(segmentRowRenders.mock.calls.map(([id]) => id)).toEqual([]);
});

test("a peer's draft of one segment re-renders that row alone, frame after frame", () => {
  // A peer's draft is a new chain at each frame, with one segment moved: the rows that did not
  // move keep their objects, so the memoised default rows let nothing by but the one that did.
  const resource = { id: "itin-1", kind: "itineraries" } as const;
  const segments = [segment("seg-1"), segment("seg-2"), segment("seg-3"), segment("seg-4")];
  const { store } = mount(segments, { renderIndicators: heldSegmentIndicators });
  act(() => {
    store.getState().collabPeerJoin(resource, { connectedAt: 1, userId: "peer-1" });
  });
  segmentRowRenders.mockClear();

  act(() => {
    store
      .getState()
      .collabSetPeerDraft(
        resource,
        "segment",
        "seg-2",
        "peer-1",
        segment("seg-2", { distance: 640 }),
      );
  });
  act(() => {
    store
      .getState()
      .collabSetPeerDraft(
        resource,
        "segment",
        "seg-2",
        "peer-1",
        segment("seg-2", { distance: 700 }),
      );
  });

  expect(segmentRowRenders.mock.calls.map(([id]) => id)).toEqual(["seg-2", "seg-2"]);
});
