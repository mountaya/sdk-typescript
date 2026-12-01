import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { memo } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type {
  ToolBusContext,
  ToolBusDispatch,
  ToolCapability,
  UiStore,
  UiStoreApi,
} from "@mountaya/studio";
import { createUiStore } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";

/**
 * The row's memo boundaries, measured.
 *
 * A segment chain runs to dozens of rows, and the two things that move most often about a row
 * move only its FRAME: the map lighting its geometry, and the pointer crossing it. Neither
 * changes what the name column reads or what the action cluster offers, so neither should
 * rebuild them, and the complement matters just as much, because a boundary that never lets a
 * change through is a row frozen in whatever posture it first rendered.
 */

// Two stand-ins turn "did this child render" into a call count: the row's two memoized
// children, replaced by spies. Stubbing them also keeps both subtrees out of the mount: this
// suite observes only whether the boundaries hold.
//
// They are mocked at the MODULES the row imports, which is the only place a mock reaches: the
// row takes each child by a relative path, so a spy hung on the package's own barrel would be
// bypassed and every count would read zero.
const { actionsSpy, bodySpy } = vi.hoisted(() => ({
  actionsSpy: vi.fn(() => null),
  bodySpy: vi.fn(() => null),
}));

vi.mock("./SegmentRowActions.js", () => ({ SegmentRowActions: memo(actionsSpy) }));

// Wrapped in `memo` because that IS the boundary under test: the real components are memoized,
// and a bare spy would re-render with its parent and report every frame the boundary absorbs.
vi.mock("./SegmentRowBody.js", () => ({ SegmentRowBody: memo(bodySpy) }));

const { SegmentRow } = await import("./SegmentRow.js");

afterEach(cleanup);

// Mantine's Popover/Tooltip read matchMedia; happy-dom omits it.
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

  actionsSpy.mockClear();
  bodySpy.mockClear();
});

afterEach(() => vi.unstubAllGlobals());

const dispatch = vi.fn(async () => ({ data: undefined, ok: true }) as const);
const bus = {
  dispatch,
  dispatchUnsafe: dispatch,
} as unknown as ToolBusDispatch<ToolBusContext>;
const context: ToolBusContext = { capabilities: new Set<ToolCapability>(["editor"]) };

const SEGMENT_ID = "seg-1";

/**
 * The store's own segment shape, named off the setter that takes it rather than imported: the
 * wire aliases are `@mountaya/client`'s contract and this entry deliberately does not
 * republish them.
 */
type StoreItinerary = NonNullable<Parameters<UiStore["setActiveItinerary"]>[0]>;

const itinerary = {
  activity_id: "act-hike",
  id: "itin-1",
  segments: [{ color: "#fa5252", id: SEGMENT_ID, mode: "directions", name: "Day 1" }],
  waypoints: [],
} as unknown as StoreItinerary;

const renderRow = (store: UiStoreApi) => {
  store.getState().setActiveItinerary(itinerary);

  return render(
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: context, store: store }}>
        <SegmentRow
          ascent="↗ 600 m"
          chain={undefined}
          distance="9.0 km"
          itineraryId="itin-1"
          mode="directions"
          name="Day 1"
          peerLockHint={null}
          segmentId={SEGMENT_ID}
          segmentName="Day 1"
        />
      </StudioProvider>
    </MantineProvider>,
  );
};

test("the map lighting this row's geometry re-renders the row's frame and nothing inside it", () => {
  const store = createUiStore();
  const { container } = renderRow(store);

  expect(bodySpy).toHaveBeenCalledTimes(1);
  expect(actionsSpy).toHaveBeenCalledTimes(1);

  act(() => {
    store.getState().setHoveredEntity({ id: SEGMENT_ID, kind: "segment" });
  });

  // The row DID re-render: its highlight attribute is the proof, and it is the only thing the
  // map hover changes about the row.
  expect(container.querySelector("[data-map-hovered]")).not.toBeNull();

  // Neither child's props moved, so neither reconciled. Without the memo boundaries a pointer
  // crossing an itinerary would rebuild a name column and a two-popover cluster per row it passes
  // over, on every row of a chain that can run to dozens.
  expect(bodySpy).toHaveBeenCalledTimes(1);
  expect(actionsSpy).toHaveBeenCalledTimes(1);
});

test("hovering the row itself leaves the name column alone", () => {
  const store = createUiStore();
  const { container } = renderRow(store);

  // The row's root is the outermost Group, so it is the first one in document order; React
  // synthesizes its onMouseEnter from a mouseover.
  fireEvent.mouseOver(container.querySelector('[class*="mantine-Group-root"]') as HTMLElement);

  // The hover landed: the row emphasises its own segment on the map, which is the dispatch
  // this gesture makes.
  expect(dispatch).toHaveBeenCalledWith(context, "studio.itinerary.emphasis.set", {
    id: SEGMENT_ID,
    mode: "segment",
  });

  // Revealing the `…` trigger is a prop of the ACTION cluster alone, so the name column's props
  // are untouched and it holds: on a chain of dozens, a pointer travelling down the list
  // rebuilds no name columns at all.
  expect(bodySpy).toHaveBeenCalledTimes(1);
});

test("a peer taking the lock re-renders both children, because the posture really moved", () => {
  const store = createUiStore();
  const { rerender } = renderRow(store);

  const actionRenders = actionsSpy.mock.calls.length;
  const bodyRenders = bodySpy.mock.calls.length;

  // The lock arrives as the resolved sentence it always does: who is holding the row is a
  // directory read the host owns, and the row is handed the answer.
  rerender(
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: context, store: store }}>
        <SegmentRow
          ascent="↗ 600 m"
          chain={undefined}
          distance="9.0 km"
          itineraryId="itin-1"
          mode="directions"
          name="Day 1"
          peerLockHint="Ben Carter is editing this segment"
          segmentId={SEGMENT_ID}
          segmentName="Day 1"
        />
      </StudioProvider>
    </MantineProvider>,
  );

  // The complement of the tests above: memoization must not cost correctness. A lock changes
  // what the row is ALLOWED to be, so both children are rebuilt: the name column inert, the
  // cluster swapped for its locked spelling.
  //
  // Counted rather than read off the DOM, because both children are stand-ins here. What a
  // locked cluster LOOKS like (a disabled trigger whose accessible name carries the sentence)
  // is `SegmentRowActions`' own contract, asserted in its own suite. This one owns a single
  // question: do the memo boundaries let a real change through.
  expect(actionsSpy.mock.calls.length).toBeGreaterThan(actionRenders);
  expect(bodySpy.mock.calls.length).toBeGreaterThan(bodyRenders);
});
