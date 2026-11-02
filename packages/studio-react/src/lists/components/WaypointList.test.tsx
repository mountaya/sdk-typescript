import { MantineProvider, Menu } from "@mantine/core";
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
import type { WaypointListProps } from "./WaypointList.js";

// Every render of a row, by the waypoint it stands for. The row calls its hook once a render,
// inside its own memo boundary, so a spy that calls through counts the renders the memo let by.
const rowRenders = vi.hoisted(() => vi.fn<(waypointId: string) => void>());

vi.mock("../../headless/hooks/useWaypointRow.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../headless/hooks/useWaypointRow.js")>();

  return {
    ...actual,
    useWaypointRow: (...args: Parameters<typeof actual.useWaypointRow>) => {
      rowRenders(args[0].waypointId);

      return actual.useWaypointRow(...args);
    },
  };
});

const { WaypointList } = await import("./WaypointList.js");

/**
 * The waypoint list, held to the two things a row cannot answer for itself: what a nameless
 * waypoint is CALLED, and whether the row on screen is a saved waypoint at all.
 */

afterEach(() => {
  cleanup();
  rowRenders.mockClear();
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

type StoreItinerary = NonNullable<Parameters<UiStore["setActiveItinerary"]>[0]>;
type StoreWaypoint = StoreItinerary["waypoints"][number];

const waypoint = (id: string, over: Partial<StoreWaypoint> = {}): StoreWaypoint =>
  ({
    color: "#1971c2",
    geojson: { coordinates: [6, 45], type: "Point" },
    icon: "water",
    id,
    mode: "point",
    name: null,
    ...over,
  }) as unknown as StoreWaypoint;

const mount = (waypoints: StoreWaypoint[], props: Partial<WaypointListProps> = {}) => {
  const dispatchUnsafe = vi.fn(
    async (..._args: unknown[]) => ({ data: undefined, ok: true }) as const,
  );
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<ToolBusContext>;

  const store: UiStoreApi = createUiStore();
  store.getState().setActiveItinerary({
    groups: [],
    id: "itin-1",
    segments: [],
    waypoints,
  } as unknown as StoreItinerary);

  const wrapper = ({ children }: { children: ReactNode }) => (
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: context, store: store }}>
        {children}
      </StudioProvider>
    </MantineProvider>
  );

  render(
    <WaypointList
      iconLabel={(icon) => (icon === null ? "Marker" : String(icon))}
      itineraryId="itin-1"
      label="Waypoints"
      renderIconCircle={() => <div data-disk />}
      waypoints={waypoints}
      {...props}
    />,
    { wrapper },
  );

  return { dispatchUnsafe, store };
};

const triggers = () => screen.getAllByRole("button", { name: /^Waypoint actions/ });

const openMenu = async (index = 0) => {
  fireEvent.click(triggers()[index] as HTMLElement);

  return await screen.findAllByRole("menuitem");
};

const labels = (items: readonly HTMLElement[]) => items.map((item) => item.textContent);

test("renders one row per waypoint, each with the host's disk", () => {
  mount([waypoint("a", { name: "The spring" }), waypoint("b", { name: "The hut" })]);

  expect(screen.getByText("The spring")).toBeTruthy();
  expect(screen.getByText("The hut")).toBeTruthy();
  expect(document.querySelectorAll("[data-disk]")).toHaveLength(2);
});

test("a nameless waypoint reads its icon's word and its occurrence among same-icon siblings", () => {
  // The counting is the package's and the WORD is the host's, which is the split: getting the
  // count wrong makes two markers read the same, and only the host knows what "water" is called
  // in the reader's language.
  mount([waypoint("a"), waypoint("b"), waypoint("c", { icon: "hut" })]);

  expect(screen.getByText("water #1")).toBeTruthy();
  expect(screen.getByText("water #2")).toBeTruthy();
  expect(screen.getByText("hut #1")).toBeTruthy();
});

test("a user-set name wins over the fallback, and does not renumber its siblings", () => {
  // The occurrence counts every same-icon waypoint, named or not: numbering only the nameless
  // ones would make the second unnamed water marker read "#1" beside a named one.
  mount([waypoint("a", { name: "The spring" }), waypoint("b")]);

  expect(screen.getByText("The spring")).toBeTruthy();
  expect(screen.getByText("water #2")).toBeTruthy();
});

test("the row's source kind reads as words, not as the wire value", () => {
  mount([waypoint("a", { mode: "poi", name: "The refuge" })]);

  expect(screen.getByText("Point of interest")).toBeTruthy();
});

test("a saved row offers rename, move and delete", async () => {
  mount([waypoint("a", { name: "The spring" })]);

  expect(labels(await openMenu())).toEqual(["Rename waypoint", "Move on map", "Delete waypoint"]);
});

test("the in-flight create draft is appended, and offers no move", async () => {
  // A draft has no saved geometry to reposition, so the verb is ABSENT rather than disabled,
  // and it is counted in the naming, so the row does not renumber itself the moment it commits.
  const { store } = mount([waypoint("a", { name: "The spring" })]);

  act(() => {
    store.setState({
      waypointEditSession: {
        draft: { color: "#1971c2", icon: "water", lngLat: null, name: "" },
        intent: "create",
        mode: "point",
        waypointId: "draft-1",
      },
    } as never);
  });

  expect(triggers()).toHaveLength(2);
  // The saved sibling is named, and it still COUNTS: numbering only the nameless ones would
  // make this draft read "#1" beside a water marker that already exists.
  expect(screen.getByText("water #2")).toBeTruthy();
  expect(labels(await openMenu(1))).toEqual(["Rename waypoint", "Delete waypoint"]);
});

test("an UPDATE session synthesises nothing, since it already has a row", () => {
  // Synthesising for one would render the same waypoint twice, once saved and once in flight.
  const { store } = mount([waypoint("a", { name: "The spring" })]);

  act(() => {
    store.setState({
      waypointEditSession: {
        draft: { color: "#1971c2", icon: "water", lngLat: [6, 45], name: "The spring" },
        intent: "update",
        mode: "point",
        waypointId: "a",
      },
    } as never);
  });

  expect(triggers()).toHaveLength(1);
});

test("a draft's rename itineraries at the session, and a saved row's at the server", async () => {
  const { dispatchUnsafe, store } = mount([waypoint("a", { name: "The spring" })]);

  act(() => {
    store.setState({
      waypointEditSession: {
        draft: { color: "#1971c2", icon: "water", lngLat: null, name: "" },
        intent: "create",
        mode: "point",
        waypointId: "draft-1",
      },
    } as never);
  });

  // The saved row writes through, scoped by the itinerary.
  fireEvent.doubleClick(screen.getByText("The spring"));
  const saved = screen.getByRole("textbox", { name: "Waypoint name" });
  fireEvent.change(saved, { target: { value: "The source" } });
  fireEvent.keyDown(saved, { key: "Enter" });

  expect(dispatchUnsafe).toHaveBeenLastCalledWith(context, "studio.itinerary.waypoint.rename", {
    itineraryId: "itin-1",
    name: "The source",
    waypointId: "a",
  });

  // The draft writes at the session's own draft, with no itinerary to scope to yet.
  fireEvent.doubleClick(screen.getByText("water #2"));
  const draft = screen.getByRole("textbox", { name: "Waypoint name" });
  fireEvent.change(draft, { target: { value: "The tap" } });
  fireEvent.keyDown(draft, { key: "Enter" });

  expect(dispatchUnsafe).toHaveBeenLastCalledWith(
    context,
    "studio.itinerary.waypoint.editSetName",
    { name: "The tap", waypointId: "draft-1" },
  );
});

test("a read-only list offers no menu and no rename at all", () => {
  // Withheld rather than disabled: a visitor holds none of these verbs, and the bus would deny
  // each one.
  mount([waypoint("a", { name: "The spring" })], { readOnly: true });

  expect(screen.queryByRole("button", { name: /^Waypoint actions/ })).toBeNull();
  expect(screen.getByText("The spring").closest("button")).toBeNull();
  expect(screen.getByText("The spring").closest("[data-readonly]")).not.toBeNull();
});

test("a held row speaks with the sentence the host resolved for its holder", () => {
  const peerLockHint = vi.fn(() => "Ben is editing this");
  const { store } = mount([waypoint("a", { name: "The spring" })], { peerLockHint });

  act(() => {
    store.getState().collabSetLock({ id: "itin-1", kind: "itineraries" }, "waypoint", "a", "u2");
  });

  expect(peerLockHint).toHaveBeenCalledWith("u2");
  expect(
    screen
      .getByRole("button", { name: "Waypoint actions (Ben is editing this)" })
      .hasAttribute("disabled"),
  ).toBe(true);
});

test("a run holding the workspace makes every row inert, saying so", () => {
  const { store } = mount([waypoint("a", { name: "The spring" })], {
    agentLockHint: "The co-pilot is at work",
  });

  act(() => {
    store.setState({ agentDriving: true } as never);
  });

  expect(
    screen.getByRole("button", { name: "Waypoint actions (The co-pilot is at work)" }),
  ).toBeTruthy();
});

test("the empty state stands in for the rows, and the add control sits below", () => {
  mount([], {
    addControl: <button type="button">Add waypoint</button>,
    emptyState: <p>None yet</p>,
  });

  expect(screen.getByText("None yet")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Add waypoint" })).toBeTruthy();
});

test("host menu items sit above Move on map, and Delete stays last", async () => {
  // The host's items are about what the place SAYS and Move is about where it sits, so the
  // wording verbs come first: "Edit details" is the item an author reaches for on every waypoint
  // and Move the one they reach for on a few, so the other order puts the rarer verb first.
  // Delete stays the last item and the only one under the rule, which is what makes it read as
  // the item that ends the row rather than as another way to change it.
  mount([waypoint("a", { name: "The spring" })], {
    renderMenuItems: () => <Menu.Item>Edit details</Menu.Item>,
  });

  expect(labels(await openMenu())).toEqual([
    "Rename waypoint",
    "Edit details",
    "Move on map",
    "Delete waypoint",
  ]);
});

test("a host item is offered the row, so it can act on the right place", () => {
  const seen: string[] = [];
  mount([waypoint("a", { name: "The spring" }), waypoint("b", { name: "The hut" })], {
    renderMenuItems: (row) => {
      seen.push(`${row.waypoint.id}:${row.name}:${row.isDraft}`);

      return <Menu.Item>Edit details</Menu.Item>;
    },
  });

  expect(seen).toEqual(["a:The spring:false", "b:The hut:false"]);
});

test("a read-only row offers no host items either, since it offers no menu", () => {
  // The trigger itself is absent, so a host item would have nowhere to be: asserted rather
  // than assumed, because a slot rendered outside the menu would leak an editor verb onto a
  // surface that grants none.
  mount([waypoint("a", { name: "The spring" })], {
    readOnly: true,
    renderMenuItems: () => <Menu.Item>Edit details</Menu.Item>,
  });

  expect(screen.queryByText("Edit details")).toBeNull();
  expect(screen.queryAllByRole("button", { name: /^Waypoint actions/ })).toHaveLength(0);
});

// What a host hands the list, held as one reference each: a host that memoizes its slots, as the
// studio's own list does.
const heldIconLabel: WaypointListProps["iconLabel"] = (icon) =>
  icon === null ? "Marker" : String(icon);
const heldIconCircle: WaypointListProps["renderIconCircle"] = () => <div data-disk />;
const heldIndicators: NonNullable<WaypointListProps["renderIndicators"]> = (waypointId) => (
  <span data-indicator={waypointId} />
);
const heldMenuItems: NonNullable<WaypointListProps["renderMenuItems"]> = () => (
  <Menu.Item>Edit details</Menu.Item>
);
const heldOpen = vi.fn<NonNullable<WaypointListProps["onOpen"]>>();

/**
 * ListUnderCounter renders the list under a counter of its own and a setter of the waypoints, so
 * a case re-renders the list with the props it had, or with one waypoint changed.
 */
const ListUnderCounter = ({ initial }: { initial: StoreWaypoint[] }) => {
  const [count, setCount] = useState(0);
  const [waypoints, setWaypoints] = useState(initial);

  return (
    <>
      <button onClick={() => setCount((value) => value + 1)} type="button">
        bump {count}
      </button>
      <button
        onClick={() =>
          setWaypoints((current) =>
            current.map((entry, index) => (index === 0 ? { ...entry, name: "Renamed" } : entry)),
          )
        }
        type="button"
      >
        rename the first
      </button>
      <WaypointList
        iconLabel={heldIconLabel}
        itineraryId="itin-1"
        label="Waypoints"
        onOpen={heldOpen}
        renderIconCircle={heldIconCircle}
        renderIndicators={heldIndicators}
        renderMenuItems={heldMenuItems}
        waypoints={waypoints}
      />
    </>
  );
};

/** mountUnderCounter mounts {@link ListUnderCounter} over a studio that holds no session. */
const mountUnderCounter = (initial: StoreWaypoint[]): void => {
  const dispatchUnsafe = vi.fn(async () => ({ data: undefined, ok: true }) as const);
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<ToolBusContext>;

  render(
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: context, store: createUiStore() }}>
        <ListUnderCounter initial={initial} />
      </StudioProvider>
    </MantineProvider>,
  );
};

test("a list that renders with the props it had renders none of its rows", () => {
  // The row is memoized, and a memo holds only over props that compare equal: the disk, the
  // indicators, the menu items and the body's click are each built once per row and held.
  mountUnderCounter([waypoint("a", { name: "The spring" }), waypoint("b", { name: "The hut" })]);
  expect(rowRenders.mock.calls.map(([id]) => id).sort()).toEqual(["a", "b"]);
  rowRenders.mockClear();

  fireEvent.click(screen.getByRole("button", { name: /bump 0/ }));

  expect(screen.getByRole("button", { name: /bump 1/ })).toBeTruthy();
  expect(rowRenders.mock.calls.map(([id]) => id)).toEqual([]);
});

test("a waypoint that changes renders its own row and no other", () => {
  mountUnderCounter([waypoint("a", { name: "The spring" }), waypoint("b", { name: "The hut" })]);
  rowRenders.mockClear();

  fireEvent.click(screen.getByRole("button", { name: "rename the first" }));

  expect(screen.getByText("Renamed")).toBeTruthy();
  expect([...new Set(rowRenders.mock.calls.map(([id]) => id))]).toEqual(["a"]);
});

test("a row's body still opens the row it was pressed on, through the held slot", () => {
  vi.useFakeTimers();
  try {
    heldOpen.mockClear();
    mountUnderCounter([waypoint("a", { name: "The spring" }), waypoint("b", { name: "The hut" })]);

    fireEvent.click(screen.getByText("The hut"));
    act(() => {
      vi.advanceTimersByTime(400);
    });

    expect(heldOpen).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ isDraft: false, name: "The hut" }),
    );
  } finally {
    vi.useRealTimers();
  }
});
