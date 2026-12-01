import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type {
  StudioCapability,
  StudioToolContext,
  ToolBusDispatch,
  ToolResult,
  UiStore,
} from "@mountaya/studio";
import { createUiStore, type ItineraryDraftSegment, type UiStoreApi } from "@mountaya/studio";
import { sequentialStudioIds } from "@mountaya/studio/seams";
import { fakeStudioToolContext, fakeViewer, studioToolBus } from "@mountaya/studio/testing";

import { StudioProvider } from "../../headless/providers/studio.js";

// happy-dom runs no floating-ui, so a real Tooltip never mounts its label; a spy stands in,
// recording each label and rendering its target inline, so the inert control's sentence is
// asserted on the recorded props rather than on a hover that never happens.
const tooltipSpy = vi.hoisted(() => vi.fn());

vi.mock("@mantine/core", async () => {
  const actual = await vi.importActual<typeof import("@mantine/core")>("@mantine/core");

  return {
    ...actual,
    Tooltip: ({ children, label }: { children: ReactNode; label: ReactNode }) => {
      tooltipSpy({ label });

      return children;
    },
  };
});

const { AddSegmentButton } = await import("./AddSegmentButton.js");
type AddSegmentButtonProps = Parameters<typeof AddSegmentButton>[0];

afterEach(() => {
  cleanup();
  tooltipSpy.mockClear();
});

/**
 * The append affordance, and the four states it has to tell apart.
 *
 * It is one button with four answers (append, pick an engine first, inert because a run holds
 * the workspace, inert because the segment ceiling is reached), and three of them look identical
 * from the outside. What each assertion pins is which one the reader gets, and what the payload
 * carries when they act.
 */

type OpenItinerary = NonNullable<Parameters<UiStore["setActiveItinerary"]>[0]>;

const now = new Date("2026-01-01T00:00:00.000Z");
const createdBy = { id: "00000000-0000-0000-0000-000000000001" };

const itinerary = (segmentCount: number): OpenItinerary => ({
  activity_id: "act-1",
  ascent: null,
  count: { groups: 0, segments: segmentCount, waypoints: 0 },
  created_at: now,
  created_by: createdBy,
  description: null,
  distance: null,
  groups: [],
  has_unpublished_changes: false,
  id: "itin-1",
  is_private: true,
  is_verified: false,
  name: "Traverse",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  etag: '"d1"',
  segments: Array.from({ length: segmentCount }, (_, index) => ({
    altitude_max: null,
    altitude_min: null,
    ascent: null,
    color: null,
    created_at: now,
    created_by: createdBy,
    descent: null,
    description: null,
    distance: null,
    duration: null,
    geojson: null,
    gradient_max: null,
    gradient_min: null,
    group_id: null,
    id: `seg-${index}`,
    itinerary_id: "itin-1",
    mode: "directions" as const,
    name: `Segment #${index + 1}`,
    position: index,
    revision: 1,
    road_access_info: null,
    slope_info: [],
    speed: null,
    start_at: null,
    steps: [],
    surface_info: [],
    trail_difficulty_info: [],
    speed_info: [],
    way_type_info: [],
  })),
  status: "draft",
  updated_at: now,
  waypoints: [],
});

const ctx: StudioToolContext = fakeStudioToolContext({
  capabilities: new Set<StudioCapability>(["editor"]),
});

const mount = (props: Partial<AddSegmentButtonProps> = {}, store: UiStoreApi = createUiStore()) => {
  const dispatchUnsafe = vi.fn(
    async (..._args: unknown[]) => ({ data: undefined, ok: true }) as const,
  );
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<StudioToolContext>;

  const wrapper = ({ children }: { children: ReactNode }) => (
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: ctx, store: store }}>{children}</StudioProvider>
    </MantineProvider>
  );

  const view = render(<AddSegmentButton mode="directions" {...props} />, { wrapper });

  return { container: view.container, dispatchUnsafe, store };
};

const payload = (spy: ReturnType<typeof vi.fn>) =>
  spy.mock.calls[0]?.[2] as Record<string, unknown>;

test("an append opens through the studio's insert begin, anchored on the tail", () => {
  // The verb derives the name, the colour, the pin, the seed and the id from the chain, so the
  // control sends where the segment lands and the engine it opens in, and no value of its own.
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary(2));

  const { dispatchUnsafe } = mount({ activitySlug: "hiking-and-trail" }, store);
  fireEvent.click(screen.getByRole("button", { name: /^Add segment/ }));

  expect(dispatchUnsafe).toHaveBeenCalledTimes(1);
  expect(dispatchUnsafe.mock.calls[0]?.[1]).toBe("studio.itinerary.segment.insertBegin");
  expect(payload(dispatchUnsafe)).toEqual({
    activitySlug: "hiking-and-trail",
    afterSegmentId: "seg-1",
    itineraryId: "itin-1",
    mode: "directions",
  });
});

test("over an empty chain the append opens through the studio's insert begin, on a null anchor", () => {
  // With no tail the anchor is null and the verb begins the itinerary's first segment: the
  // control names no label, no colour, no seed and no id of its own, and mints nothing.
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary(0));
  const uuid = vi.spyOn(crypto, "randomUUID");

  const { dispatchUnsafe } = mount({}, store);
  fireEvent.click(screen.getByRole("button", { name: /^Add segment/ }));

  expect(dispatchUnsafe).toHaveBeenCalledTimes(1);
  expect(dispatchUnsafe.mock.calls[0]?.[1]).toBe("studio.itinerary.segment.insertBegin");
  expect(payload(dispatchUnsafe)).toEqual({
    afterSegmentId: null,
    itineraryId: "itin-1",
    mode: "directions",
  });
  expect(uuid).not.toHaveBeenCalled();
});

test("an activity no engine serves gets no add control", () => {
  // Nothing can be drawn for it, so a control that opened a freehand draw would offer an edit
  // the catalog says the activity does not have.
  const { container } = mount({ mode: null });

  expect(screen.queryByRole("button", { name: /^Add segment/ })).toBeNull();
  expect(container.querySelector("button")).toBeNull();
});

test("hides itself once a session is in flight", () => {
  // The session's Save is a footer the surface mounts once, not a sibling here: an add button
  // beside it would offer a second edit the handler would refuse anyway.
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary(1));
  mount({}, store);

  expect(screen.getByRole("button", { name: /^Add segment/ })).toBeTruthy();

  const session = {
    draft: null,
    draftColor: null,
    draftName: null,
    liveSegment: null,
    mode: "directions" as const,
    seedVias: [],
    segmentId: "seg-0",
  };
  act(() => store.setState({ segmentEditSession: session } as never));

  expect(screen.queryByRole("button", { name: /^Add segment/ })).toBeNull();
});

test("a run holding the workspace makes it inert, and says so", () => {
  const store = createUiStore();
  store.setState({ agentDriving: true });
  mount({ agentLockHint: "The co-pilot is working on this." }, store);

  expect(screen.getByRole("button", { name: /^Add segment/ }).hasAttribute("disabled")).toBe(true);
  expect(tooltipSpy).toHaveBeenCalledWith({ label: "The co-pilot is working on this." });
});

test("the segment ceiling makes it inert, in the sentence the host supplied", () => {
  mount({ insertLimitHint: "Up to 5 segments per itinerary." });

  expect(screen.getByRole("button", { name: /^Add segment/ }).hasAttribute("disabled")).toBe(true);
  expect(tooltipSpy).toHaveBeenCalledWith({ label: "Up to 5 segments per itinerary." });
});

test("the ceiling's sentence reaches a reader who never hovers, in the button's name", () => {
  // A disabled button leaves the tab order and a tooltip opens on hover alone, so the reason
  // rides the control's accessible name.
  mount({ insertLimitHint: "Up to 5 segments per itinerary." });

  expect(
    screen.getByRole("button", { name: "Add segment (Up to 5 segments per itinerary.)" }),
  ).toBeTruthy();
});

test("the run's sentence wins over the ceiling's", () => {
  // Both can be true at once, and only one can be shown. The run is the reason the user cannot
  // act AT ALL; the cap is a reason they would meet later.
  const store = createUiStore();
  store.setState({ agentDriving: true });
  mount(
    {
      agentLockHint: "The co-pilot is working.",
      insertLimitHint: "Up to 5 segments per itinerary.",
    },
    store,
  );

  expect(tooltipSpy).toHaveBeenCalledExactlyOnceWith({ label: "The co-pilot is working." });
});

test("a host that supplies no sentence still gets an inert control, not an empty tooltip", () => {
  const store = createUiStore();
  store.setState({ agentDriving: true });
  mount({}, store);

  expect(screen.getByRole("button", { name: /^Add segment/ }).hasAttribute("disabled")).toBe(true);
});

test("a waypoint session locks it: one edit at a time across families", () => {
  const store = createUiStore();
  store.setState({
    waypointEditSession: {
      draft: { icon: null, lngLat: null, name: "" },
      intent: "create",
      mode: "point",
      waypointId: "wp-1",
    },
  } as never);
  mount({}, store);

  expect(screen.getByRole("button", { name: /^Add segment/ }).hasAttribute("disabled")).toBe(true);
});

test("a single-engine activity appends straight away, with no picker", () => {
  const { dispatchUnsafe } = mount({ mode: "linestring" });
  fireEvent.click(screen.getByRole("button", { name: /^Add segment/ }));

  expect(payload(dispatchUnsafe).mode).toBe("linestring");
});

test("a both-engine activity asks which engine first", () => {
  const { dispatchUnsafe } = mount({ engineChoice: true });

  // The picker stays closed until the reader opens it: pressing the trigger must not commit to
  // an engine the menu exists to ask about.
  expect(screen.queryByText("Smart routing")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: /^Add segment/ }));
  expect(dispatchUnsafe).not.toHaveBeenCalled();

  expect(screen.getByText("Smart routing")).toBeTruthy();
  expect(screen.getByText("Freehand")).toBeTruthy();

  fireEvent.click(screen.getByText("Freehand"));
  expect(payload(dispatchUnsafe).mode).toBe("linestring");
});

test("the guide item appears only when the host offers one", () => {
  const explain = vi.fn();
  const { store } = mount({ engineChoice: true, onExplainEngines: explain });

  fireEvent.click(screen.getByRole("button", { name: /^Add segment/ }));
  fireEvent.click(screen.getByText("How do these differ?"));
  expect(explain).toHaveBeenCalledTimes(1);

  cleanup();

  // An affordance that opens nothing is worse than one that is not there.
  mount({ engineChoice: true }, store);
  fireEvent.click(screen.getByRole("button", { name: /^Add segment/ }));
  expect(screen.queryByText("How do these differ?")).toBeNull();
});

test("a refused dispatch reaches the host rather than being raised here", async () => {
  // Where a refusal belongs on screen is a rendering decision, and this package does not have
  // the copy to phrase one. Handing the result back is the whole of its responsibility.
  const refusal = { code: "conflict" as const, error: "edit in progress", ok: false as const };
  const dispatchUnsafe = vi.fn(async (..._args: unknown[]) => refusal);
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<StudioToolContext>;
  const onRefused = vi.fn();

  render(
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: ctx, store: createUiStore() }}>
        <AddSegmentButton mode="directions" onRefused={onRefused} />
      </StudioProvider>
    </MantineProvider>,
  );

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /^Add segment/ }));
  });

  expect(onRefused).toHaveBeenCalledWith(refusal);
});

/**
 * A two-point line, so the chain's tail has an end the studio pins the next segment's start to.
 */
const lineOf = (from: [number, number], to: [number, number]) => ({
  geometries: [{ coordinates: [from, to], type: "LineString" as const }],
  type: "GeometryCollection" as const,
});

/**
 * mountOnStudioBus mounts the control over the checking bus with every studio tool registered,
 * so what a press answers is the handler's own.
 */
const mountOnStudioBus = (
  store: UiStoreApi,
): { readonly onRefused: ReturnType<typeof vi.fn<(result: ToolResult) => void>> } => {
  const bus = studioToolBus();
  const viewer = fakeViewer();
  const context = fakeStudioToolContext({
    bus,
    capabilities: new Set<StudioCapability>(["authenticated", "editor"]),
    ids: sequentialStudioIds("minted"),
    ui: store,
    viewer,
  });
  const onRefused = vi.fn<(result: ToolResult) => void>();

  render(
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: context, store: store }}>
        <AddSegmentButton mode="linestring" onRefused={onRefused} />
      </StudioProvider>
    </MantineProvider>,
  );

  return { onRefused };
};

/** chainOfTwo is an open itinerary whose two segments each hold a line. */
const chainOfTwo = (): OpenItinerary => {
  const open = itinerary(2);
  const [first, second] = open.segments;
  if (first === undefined || second === undefined) {
    throw new Error("the fixture holds two segments");
  }

  first.color = "#e8590c";
  first.geojson = lineOf([6.1, 45.9], [6.2, 46]);
  second.color = "#2f9e44";
  second.geojson = lineOf([6.2, 46], [6.3000000001234, 46.1000000009876]);

  return open;
};

test("on the studio's bus an append arms a draw the chain names, pins and colours", async () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(chainOfTwo());
  const { onRefused } = mountOnStudioBus(store);

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /^Add segment/ }));
  });

  expect(onRefused).not.toHaveBeenCalled();
  const session = store.getState().segmentEditSession;
  // The start is the tail's end at the seed precision, as both the pin and the sole seed, and
  // the anchor is the tail, which the commit reads as an append.
  expect(session).toMatchObject({
    draftName: "Segment #3",
    insertAnchor: { afterSegmentId: "seg-1" },
    mode: "linestring",
    pinnedStart: [6.3, 46.100000001],
    seedVias: [[6.3, 46.100000001]],
    segmentId: "minted-1",
  });
  expect(session?.draftColor).not.toBe("#2f9e44");
});

test("on the studio's bus an empty chain arms its first segment, unpinned and unseeded", async () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary(0));
  const { onRefused } = mountOnStudioBus(store);

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /^Add segment/ }));
  });

  expect(onRefused).not.toHaveBeenCalled();
  const session = store.getState().segmentEditSession;
  expect(session).toMatchObject({
    draftName: "Segment #1",
    insertAnchor: { afterSegmentId: null },
    mode: "linestring",
    seedVias: [],
    segmentId: "minted-1",
  });
  expect(session?.pinnedStart ?? null).toBeNull();
  expect(session?.pinnedEnd ?? null).toBeNull();
});

/** stagedSegment is a draft segment that holds one recorded line, under the id and colour given. */
const stagedSegment = (
  id: string,
  color: string,
  from: [number, number],
  to: [number, number],
): ItineraryDraftSegment => ({
  color,
  directions: null,
  id,
  linestring: {
    analysis: null,
    ascent: null,
    descent: null,
    distance: null,
    duration: null,
    elevation: null,
    geojson: lineOf(from, to),
    mode: "linestring",
  },
  mode: "linestring",
  name: id,
  recommendationReason: null,
  snapLocked: false,
  speed: null,
});

/** stageImportDraft shows the import surface over `store`, with a draft of `segments`. */
const stageImportDraft = (store: UiStoreApi, segments: ItineraryDraftSegment[]): void => {
  store.getState().openImport("gpx");
  store.getState().setOpenContent("import");
  store.getState().setImportDraft({ activityId: "act-1", segments, waypoints: [] });
};

test("over a staged draft that shows, an append lands after the draft's last segment", async () => {
  // The import surface shows its draft over the open chain, so the chain the append lands on is
  // the draft's: the anchor is the draft's last segment, never the tail of the itinerary behind.
  const store = createUiStore();
  store.getState().setActiveItinerary(chainOfTwo());
  stageImportDraft(store, [
    stagedSegment("draft-a", "#e8590c", [7.1, 44.9], [7.2, 45]),
    stagedSegment("draft-b", "#2f9e44", [7.2, 45], [7.3, 45.1]),
  ]);
  const { onRefused } = mountOnStudioBus(store);

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /^Add segment/ }));
  });

  expect(onRefused).not.toHaveBeenCalled();
  const session = store.getState().segmentEditSession;
  expect(session).toMatchObject({
    draftName: "Segment #3",
    insertAnchor: { afterSegmentId: "draft-b" },
    mode: "linestring",
    pinnedStart: [7.3, 45.1],
    seedVias: [[7.3, 45.1]],
    segmentId: "minted-1",
  });
  expect(session?.draftColor).not.toBe("#2f9e44");
});

test("over a staged draft that holds no segment, the append opens the draft's first", async () => {
  const store = createUiStore();
  store.getState().setActiveItinerary(chainOfTwo());
  stageImportDraft(store, []);
  const { onRefused } = mountOnStudioBus(store);

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /^Add segment/ }));
  });

  expect(onRefused).not.toHaveBeenCalled();
  expect(store.getState().segmentEditSession).toMatchObject({
    draftName: "Segment #1",
    insertAnchor: { afterSegmentId: null },
    seedVias: [],
  });
});

test("a draft with no itinerary behind it is asked on itself, under a null itinerary", () => {
  // A draft has no id a caller could name, and the verb reads none while one shows.
  const store = createUiStore();
  stageImportDraft(store, [stagedSegment("draft-a", "#e8590c", [7.1, 44.9], [7.2, 45])]);

  const { dispatchUnsafe } = mount({ mode: "linestring" }, store);
  fireEvent.click(screen.getByRole("button", { name: /^Add segment/ }));

  expect(dispatchUnsafe).toHaveBeenCalledTimes(1);
  expect(dispatchUnsafe.mock.calls[0]?.[1]).toBe("studio.itinerary.segment.insertBegin");
  expect(payload(dispatchUnsafe)).toEqual({
    afterSegmentId: "draft-a",
    itineraryId: null,
    mode: "linestring",
  });
});

test("a draft whose surface is closed leaves the append to the itinerary behind it", () => {
  // A session outlives its surface. The chain the editor shows is then the open itinerary's, and
  // the append is asked on it.
  const store = createUiStore();
  store.getState().setActiveItinerary(itinerary(2));
  stageImportDraft(store, [stagedSegment("draft-a", "#e8590c", [7.1, 44.9], [7.2, 45])]);
  store.getState().setOpenContent(null);

  const { dispatchUnsafe } = mount({}, store);
  fireEvent.click(screen.getByRole("button", { name: /^Add segment/ }));

  expect(payload(dispatchUnsafe)).toEqual({
    afterSegmentId: "seg-1",
    itineraryId: "itin-1",
    mode: "directions",
  });
});

test("with no itinerary open and no draft showing, the studio refuses and nothing is armed", async () => {
  // The control assembles no begin of its own, so a press with nothing to append to is the
  // verb's refusal, handed to the host.
  const store = createUiStore();
  const { onRefused } = mountOnStudioBus(store);

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /^Add segment/ }));
  });

  expect(onRefused).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ code: "not-found", ok: false }),
  );
  expect(store.getState().segmentEditSession).toBeNull();
});
