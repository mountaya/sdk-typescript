import { MantineProvider, Menu } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { ToolBusContext, ToolBusDispatch, ToolCapability, UiStore } from "@mountaya/studio";
import { createUiStore } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";

/**
 * The waypoint row's memo boundary, measured.
 *
 * A sidenav re-renders for reasons that have nothing to do with any one row (a sibling
 * changing, an unrelated session field moving), and a row that reconciled on each of them
 * would rebuild its disk, its name column and its menu every time.
 *
 * The layout is mocked at the MODULE the row imports, which is the only place a mock reaches:
 * the row takes it by a relative path, so a spy hung on the package's own barrel would be
 * bypassed and every count would read zero.
 */
const { renderSpy } = vi.hoisted(() => ({ renderSpy: vi.fn(() => null) }));

vi.mock("./WaypointRowLayout.js", () => ({ WaypointRowLayout: renderSpy }));

const { WaypointRow } = await import("./WaypointRow.js");

afterEach(cleanup);

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    addEventListener: vi.fn(),
    addListener: vi.fn(),
    dispatchEvent: vi.fn(),
    matches: false,
    media: query,
    onchange: null,
    removeEventListener: vi.fn(),
    removeListener: vi.fn(),
  }));
  renderSpy.mockClear();
});

afterEach(() => vi.unstubAllGlobals());

// Held as module constants so a parent re-render hands the row the very same references it
// already had: the row's own memo is what is under test, not its caller's discipline.
const dispatch = vi.fn(async () => ({ data: undefined, ok: true }) as const);
const bus = {
  dispatch,
  dispatchUnsafe: dispatch,
} as unknown as ToolBusDispatch<ToolBusContext>;
const context: ToolBusContext = { capabilities: new Set<ToolCapability>(["editor"]) };

type StoreItinerary = NonNullable<Parameters<UiStore["setActiveItinerary"]>[0]>;
type StoreWaypoint = StoreItinerary["waypoints"][number];

const waypoint = {
  color: "#1971c2",
  geojson: { coordinates: [6, 45], type: "Point" },
  icon: "water",
  id: "wp-a",
  mode: "point",
  name: "The spring",
} as unknown as StoreWaypoint;

const disk = <div data-disk />;

/**
 * Parent holds an unrelated counter and, on a click, re-renders while passing the row exactly
 * the same prop references. A memoised row is skipped; an unmemoised one reconciles again and
 * invokes the layout stub a second time.
 */
const Parent = () => {
  const [count, setCount] = useState(0);

  return (
    <>
      <button onClick={() => setCount((value) => value + 1)} type="button">
        bump {count}
      </button>
      <WaypointRow
        iconCircle={disk}
        itineraryId="itin-1"
        mode="point"
        name="The spring"
        waypoint={waypoint}
        waypointId="wp-a"
      />
    </>
  );
};

test("a row is skipped when its parent re-renders with unchanged props", () => {
  render(
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: context, store: createUiStore() }}>
        <Parent />
      </StudioProvider>
    </MantineProvider>,
  );

  expect(renderSpy).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("button", { name: /bump/ }));

  // The parent committed new state, but the row's props are the same references, so the memo
  // boundary holds and the row does not render a second time.
  expect(renderSpy).toHaveBeenCalledTimes(1);
});

/**
 * RestatingParent words the elements with a formatter written inline, a new function at each of
 * its renders, and hands the row the same prop references each time.
 */
const RestatingParent = () => {
  const [count, setCount] = useState(0);

  return (
    <MountayaElementsProvider
      strings={{ waypointCard: { summary: { stop: (elapsed) => `${elapsed} halt` } } }}
    >
      <button onClick={() => setCount((value) => value + 1)} type="button">
        bump {count}
      </button>
      <WaypointRow
        iconCircle={disk}
        itineraryId="itin-1"
        mode="point"
        name="The spring"
        waypoint={waypoint}
        waypointId="wp-a"
      />
    </MountayaElementsProvider>
  );
};

test("a formatter restated on the elements' provider renders no row", () => {
  // The row's words hold no formatter, so it reads the settled bundle: a host that words another
  // element with an inline formatter hands the provider a new function at each of its renders,
  // and a row that followed the whole bundle would render at each of them.
  render(
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: context, store: createUiStore() }}>
        <RestatingParent />
      </StudioProvider>
    </MantineProvider>,
  );

  expect(renderSpy).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("button", { name: /bump/ }));

  expect(renderSpy).toHaveBeenCalledTimes(1);
});

test("a row under the settled bundle still says the provider's own words", () => {
  render(
    <MantineProvider env="test">
      <MountayaElementsProvider strings={{ waypoints: { menuRename: "Name this place" } }}>
        <StudioProvider data={{ bus: bus, context: context, store: createUiStore() }}>
          <WaypointRow
            iconCircle={disk}
            itineraryId="itin-1"
            mode="point"
            name="The spring"
            waypoint={waypoint}
            waypointId="wp-a"
          />
        </StudioProvider>
      </MountayaElementsProvider>
    </MantineProvider>,
  );

  // The layout is a stub here, so the items the row hands it are drawn in a menu of the test's.
  const [props] = renderSpy.mock.calls.at(-1) as unknown as [{ menuItems: ReactNode }];
  render(
    <MantineProvider env="test">
      <Menu opened withinPortal={false}>
        <Menu.Dropdown>{props.menuItems}</Menu.Dropdown>
      </Menu>
    </MantineProvider>,
  );

  expect(screen.getByRole("menuitem", { name: "Name this place" })).toBeTruthy();
});

test("a hold really does reach the row, so the boundary is not simply frozen", () => {
  // The complement: memoisation must not cost correctness. A lock changes what the row is
  // allowed to BE, and the sentence is a prop, so it reconciles.
  const { rerender } = render(
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: context, store: createUiStore() }}>
        <WaypointRow
          iconCircle={disk}
          itineraryId="itin-1"
          mode="point"
          name="The spring"
          peerLockHint={null}
          waypoint={waypoint}
          waypointId="wp-a"
        />
      </StudioProvider>
    </MantineProvider>,
  );

  const before = renderSpy.mock.calls.length;

  rerender(
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: context, store: createUiStore() }}>
        <WaypointRow
          iconCircle={disk}
          itineraryId="itin-1"
          mode="point"
          name="The spring"
          peerLockHint="Ben is editing this"
          waypoint={waypoint}
          waypointId="wp-a"
        />
      </StudioProvider>
    </MantineProvider>,
  );

  expect(renderSpy.mock.calls.length).toBeGreaterThan(before);
});
