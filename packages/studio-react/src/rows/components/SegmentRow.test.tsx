import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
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
import { SegmentRow, type SegmentRowProps } from "./SegmentRow.js";

/**
 * What a segment row IS, held to the three questions a consumer cannot answer from the props
 * alone: which posture wins, which verbs a row is allowed to carry, and what the row derives
 * for itself rather than being handed.
 *
 * The three hints are the seam this whole family crosses: each is a resolved sentence, and
 * passing null for one says that state cannot arise on this surface. So the postures are driven
 * by handing the row a sentence, which is exactly how an application drives them.
 */

afterEach(cleanup);

// Mantine's Menu/Popover read matchMedia; happy-dom omits it.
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

// A test that fakes the clock hands it back here as well as at its own end, so one that fails
// midway leaves the next test the real clock.
afterEach(() => {
  vi.useRealTimers();
});

const SEGMENT_ID = "seg-1";
const PREVIOUS_ID = "seg-0";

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
    { color: "#1971c2", id: PREVIOUS_ID, mode: "directions", name: "Approach" },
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

const context: ToolBusContext = { capabilities: new Set<ToolCapability>(["editor"]) };

const mount = (props: Partial<SegmentRowProps> = {}) => {
  const dispatchUnsafe = vi.fn(
    async (..._args: unknown[]) => ({ data: undefined, ok: true }) as const,
  );
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<ToolBusContext>;

  const store: UiStoreApi = createUiStore();
  store.getState().setActiveItinerary(itinerary);

  const wrapper = ({ children }: { children: ReactNode }) => (
    // env="test" disables Mantine transitions so the actions Menu dropdown mounts
    // synchronously: happy-dom cannot drive the portal transition.
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: context, store: store }}>
        {children}
      </StudioProvider>
    </MantineProvider>
  );

  render(
    <SegmentRow
      ascent="↗ 600 m"
      distance="9.0 km"
      itineraryId="itin-1"
      mode="directions"
      name="Day 1"
      segmentId={SEGMENT_ID}
      segmentName="Day 1"
      {...props}
    />,
    { wrapper },
  );

  return { dispatchUnsafe, store };
};

/** Opens the `…` menu and returns its items, matched by the verb each offers. */
const openMenu = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Segment actions" }));

  return await screen.findAllByRole("menuitem");
};

const labels = (items: readonly HTMLElement[]) => items.map((item) => item.textContent);

test("renders the name over the measurements it was handed, formatted by the host", () => {
  // Both arrive as strings, which is the seam: the unit system and the number's locale belong
  // to the application, and a second formatting path here would be a second answer.
  mount();

  expect(screen.getByText("Day 1")).toBeTruthy();
  expect(screen.getByText(/9\.0 km/)).toBeTruthy();
  expect(screen.getByText(/↗ 600 m/)).toBeTruthy();
});

test("a row with no chain carries none of the verbs that reshape the chain around it", async () => {
  // Omitting `chain` is how a surface says "this segment has no neighbours I can act on" (an
  // import draft, a proposal). The download goes with them: it fetches the segment back BY ID.
  mount();

  expect(labels(await openMenu())).toEqual([
    "Rename segment",
    "Edit segment",
    "Set segment speed",
    "Delete segment",
  ]);
});

test("a row given its chain offers the five chain verbs, and the download it is handed", async () => {
  // The exact list rather than a membership check: the ORDER is the row's own answer to what a
  // reader reaches for first, and the segment's own attributes stay flat above the chain's.
  mount({ chain: { previousSegmentId: PREVIOUS_ID }, onExport: () => {} });

  expect(labels(await openMenu())).toEqual([
    "Rename segment",
    "Edit segment",
    "Set segment speed",
    "Change engine",
    "Insert segment before",
    "Insert segment after",
    "Split & merge",
    "Download segment",
    "Delete segment",
  ]);
});

test("a row given its chain and no download offers none", async () => {
  // Downloading is a Map Publishing act, which the parent holding the viewer answers: a row
  // handed no `onExport` is a viewer without `publish`, and offers no download.
  mount({ chain: { previousSegmentId: PREVIOUS_ID } });

  expect(labels(await openMenu())).not.toContain("Download segment");
});

test("Download segment calls the download with the row's own segment id", async () => {
  const onExport = vi.fn((_segmentId: string) => {});
  mount({ chain: { previousSegmentId: PREVIOUS_ID }, onExport });

  await openMenu();
  fireEvent.click(screen.getByRole("menuitem", { name: "Download segment" }));

  expect(onExport).toHaveBeenCalledExactlyOnceWith(SEGMENT_ID);
});

test("a row handed a download offers none while its chain is not carried", async () => {
  // The download fetches the segment back BY ID, so a row with no chain has none to offer.
  mount({ onExport: () => {} });

  expect(labels(await openMenu())).not.toContain("Download segment");
});

test("a chain whose insert engine is null offers no insert", async () => {
  // An activity no engine serves: nothing can be drawn in either gap beside the row.
  mount({ chain: { insertMode: null, previousSegmentId: PREVIOUS_ID }, onExport: () => {} });

  expect(labels(await openMenu())).toEqual([
    "Rename segment",
    "Edit segment",
    "Set segment speed",
    "Change engine",
    "Split & merge",
    "Download segment",
    "Delete segment",
  ]);
});

test("an unsaved row is inert even when handed a chain, because its id names nothing", async () => {
  // The row suppresses the chain itself rather than trusting the caller to withhold it: every
  // one of those verbs closes over an id no endpoint has seen, so building them is building
  // doomed requests.
  mount({ chain: { previousSegmentId: PREVIOUS_ID }, unsavedHint: "Not saved yet" });

  // The trigger is present-but-disabled rather than absent (an affordance that vanishes is one
  // the reader has to guess was ever there), and the body is inert alongside it.
  expect(
    screen
      .getByRole("button", { name: "Segment actions (Not saved yet)" })
      .hasAttribute("disabled"),
  ).toBe(true);
  expect(screen.getByText("Day 1").closest("[aria-disabled]")).not.toBeNull();
});

test("the three inert postures are ordered, and each speaks with the sentence it was handed", () => {
  // Read off the disabled trigger's accessible NAME rather than out of a tooltip: the sentence
  // reaches a hovering pointer through the tooltip and a tabbing reader through this, and only
  // the second is in the DOM without a floating-ui layout pass.
  //
  // Unsaved wins outright: nothing about a row the server has never seen can be locked or
  // driven, so the other two questions do not arise.
  mount({
    agentLockHint: "The co-pilot is working",
    peerLockHint: "Ben is editing this",
    unsavedHint: "Not saved yet",
  });

  expect(screen.getByRole("button", { name: "Segment actions (Not saved yet)" })).toBeTruthy();

  // A peer's hold outranks a run's, because it can name a person.
  cleanup();
  const peer = mount({ agentLockHint: "The co-pilot is working", peerLockHint: "Ben is editing" });
  act(() => {
    peer.store.setState({ agentDriving: true } as never);
  });

  expect(screen.getByRole("button", { name: "Segment actions (Ben is editing)" })).toBeTruthy();

  cleanup();
  const driven = mount({ agentLockHint: "The co-pilot is working" });
  act(() => {
    driven.store.setState({ agentDriving: true } as never);
  });

  expect(
    screen.getByRole("button", { name: "Segment actions (The co-pilot is working)" }),
  ).toBeTruthy();
});

test("a lock hint of null says the state cannot arise here, so a driving run does not lock the row", () => {
  // The pairing is deliberate: the run lock is studio STATE and the sentence is COPY. A surface
  // that has nothing to say about a run is a surface that does not gate on one.
  const { store } = mount();

  act(() => {
    store.setState({ agentDriving: true } as never);
  });

  expect(screen.getByRole("button", { name: "Segment actions" }).hasAttribute("disabled")).toBe(
    false,
  );
});

test("hovering the row emphasises its segment, and leaving restores the itinerary's", () => {
  // The pair is why this lives in the row rather than at a call site: a row that emphasised on
  // enter and forgot to restore on leave leaves the map dimmed around one segment forever, and
  // nothing about the row looks wrong.
  const { dispatchUnsafe } = mount();
  const row = screen.getByText("Day 1").closest(".mantine-Group-root") as HTMLElement;

  fireEvent.mouseOver(row);
  expect(dispatchUnsafe).toHaveBeenLastCalledWith(context, "studio.itinerary.emphasis.set", {
    id: SEGMENT_ID,
    mode: "segment",
  });

  fireEvent.mouseOut(row);
  expect(dispatchUnsafe).toHaveBeenLastCalledWith(context, "studio.itinerary.emphasis.set", {
    id: "itin-1",
    mode: "itinerary",
  });
});

test("a double-click renames in place and cancels the geometry edit the first click scheduled", async () => {
  vi.useFakeTimers();
  const { dispatchUnsafe } = mount();

  const name = screen.getByText("Day 1");
  fireEvent.click(name);
  fireEvent.doubleClick(name);

  await act(async () => {
    vi.advanceTimersByTime(1_000);
  });

  // The begin never fired, and the field is open in its place.
  expect(dispatchUnsafe.mock.calls.some((call) => call[1] === "studio.itinerary.editBegin")).toBe(
    false,
  );
  expect(screen.getByRole("textbox", { name: "Segment name" })).toBeTruthy();

  vi.useRealTimers();
});

test("an insert from the row menu opens in THIS segment's engine, aimed at the gap beside it", async () => {
  // Deliberately unlike the gutter, which asks: a row-menu insert names a specific neighbour,
  // and that neighbour's engine is almost always the one wanted.
  const { dispatchUnsafe } = mount({
    activitySlug: "hiking-and-trail",
    chain: { previousSegmentId: PREVIOUS_ID },
  });

  const items = await openMenu();
  const insertAfter = items.find((item) => item.textContent?.includes("after"));

  await act(async () => {
    fireEvent.click(insertAfter as HTMLElement);
  });

  expect(dispatchUnsafe).toHaveBeenCalledWith(
    context,
    "studio.itinerary.segment.insertBegin",
    expect.objectContaining({
      activitySlug: "hiking-and-trail",
      afterSegmentId: SEGMENT_ID,
      itineraryId: "itin-1",
      mode: "directions",
    }),
  );
});

test("an insert opens in the engine the chain names, where the activity offers that one alone", async () => {
  // The row's segment is routed and the activity draws by hand alone: both inserts open in the
  // engine the activity has.
  const { dispatchUnsafe } = mount({
    chain: { insertMode: "linestring", previousSegmentId: PREVIOUS_ID },
  });

  const items = await openMenu();
  const insertBefore = items.find((item) => item.textContent?.includes("before"));

  await act(async () => {
    fireEvent.click(insertBefore as HTMLElement);
  });

  expect(dispatchUnsafe).toHaveBeenCalledWith(
    context,
    "studio.itinerary.segment.insertBegin",
    expect.objectContaining({ afterSegmentId: PREVIOUS_ID, mode: "linestring" }),
  );
});

test("inserting BEFORE the row is inserting after the row above, resolved through one id", async () => {
  const { dispatchUnsafe } = mount({ chain: { previousSegmentId: PREVIOUS_ID } });

  const items = await openMenu();
  const insertBefore = items.find((item) => item.textContent?.includes("before"));

  await act(async () => {
    fireEvent.click(insertBefore as HTMLElement);
  });

  expect(dispatchUnsafe).toHaveBeenCalledWith(
    context,
    "studio.itinerary.segment.insertBegin",
    expect.objectContaining({ afterSegmentId: PREVIOUS_ID }),
  );
});

test("a refused insert reaches the host, named with the verb it came from", async () => {
  const refusal = { code: "limit-reached" as const, error: "segment ceiling", ok: false as const };
  const onFailure = vi.fn();

  const dispatchUnsafe = vi.fn(async (..._args: unknown[]) => refusal);
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<ToolBusContext>;
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary);

  render(
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: context, store: store }}>
        <SegmentRow
          ascent="↗ 600 m"
          chain={{ previousSegmentId: PREVIOUS_ID }}
          distance="9.0 km"
          itineraryId="itin-1"
          mode="directions"
          name="Day 1"
          onFailure={onFailure}
          segmentId={SEGMENT_ID}
          segmentName="Day 1"
        />
      </StudioProvider>
    </MantineProvider>,
  );

  const items = await openMenu();
  await act(async () => {
    fireEvent.click(items.find((item) => item.textContent?.includes("after")) as HTMLElement);
  });

  expect(onFailure).toHaveBeenCalledWith({ result: refusal, verb: "insert" });
});

test("the grouped row keeps its rail and points at the group's chip, rather than nesting", () => {
  // Every member stays a full, individually editable row (that is the whole promise of
  // grouping), so membership adds a rail and a description and nothing else.
  mount({ groupRail: { chipId: "group-1", color: "#e8590c", isFirst: true, isLast: false } });

  const row = screen.getByText("Day 1").closest(".mantine-Group-root") as HTMLElement;

  expect(row.getAttribute("data-grouped")).toBe("true");
  expect(row.getAttribute("data-group-first")).toBe("true");
  expect(row.getAttribute("data-group-last")).toBeNull();
  expect(row.getAttribute("aria-describedby")).toBe("group-1");
  expect(row.style.getPropertyValue("--group-color")).toBe("#e8590c");
});

test("the map hovering this segment's line lights the row back", () => {
  const { store } = mount();

  act(() => {
    store.getState().setHoveredEntity({ id: SEGMENT_ID, kind: "segment" });
  });

  expect(screen.getByText("Day 1").closest("[data-map-hovered]")).not.toBeNull();
});
