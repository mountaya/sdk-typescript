import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, type ReactNode, useState } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider, type StreetViewControlProps } from "@mountaya/elements-react";
import { STREETVIEW_MIN_ZOOM } from "@mountaya/elements/layers";
import type {
  StudioConfig,
  ToolBusContext,
  ToolBusDispatch,
  ToolCapability,
  UiStoreApi,
} from "@mountaya/studio";
import { createUiStore } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";

// The stack reads the run lock once at each of its renders, so a spy that calls through counts
// them.
const stackRenders = vi.hoisted(() => vi.fn());

vi.mock("../../headless/hooks/useAgentDriving.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../headless/hooks/useAgentDriving.js")>();

  return {
    ...actual,
    useAgentDriving: () => {
      stackRenders();

      return actual.useAgentDriving();
    },
  };
});

// What the stack hands the published Street View control, read where the control renders it.
const streetViewProps = vi.hoisted((): StreetViewControlProps[] => []);

vi.mock("@mountaya/elements-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mountaya/elements-react")>();

  return {
    ...actual,
    StreetViewControl: (props: StreetViewControlProps) => {
      streetViewProps.push(props);

      return createElement(actual.StreetViewControl, props);
    },
  };
});

const { StudioControls } = await import("./StudioControls.js");

/**
 * The studio's control stack.
 *
 * Two things are worth asserting and the rest is composition. First, the CONFIG decides what
 * exists: a control the organization or the agreement withheld must be absent, not disabled, or
 * an embed offers a button whose tool the bus would refuse anyway. Second, every press reaches
 * the BUS: a control that wrote to the map directly would animate a camera the agent's own tool
 * call does not, and the two paths drift with nothing failing.
 */

const dispatch = vi.fn(async () => ({ data: undefined, ok: true }) as const);
const bus = {
  dispatch,
  dispatchUnsafe: dispatch,
} as unknown as ToolBusDispatch<ToolBusContext>;
const context: ToolBusContext = { capabilities: new Set<ToolCapability>(["editor"]) };

const full: StudioConfig = {
  terrain: "topo",
  terrainVariant: "light",
  withDirectionsControl: true,
  withDownloadControl: true,
  withLayersControl: true,
  withNavigationControl: true,
  withOverlays: [],
  withOverlaysControl: true,
  withPreferencesControl: true,
  withStreetviewControl: false,
  withTerrains: [],
};

afterEach(() => {
  cleanup();
  dispatch.mockClear();
  stackRenders.mockClear();
});

const mount = (node: ReactNode, store: UiStoreApi = createUiStore()) =>
  render(
    <StudioProvider data={{ bus: bus, context: context, store: store }}>{node}</StudioProvider>,
  );

test("a control the config withholds is absent rather than disabled", () => {
  // Absent, because the bus would refuse the tool behind it anyway: a disabled button
  // advertises a capability the surface does not have.
  mount(
    <StudioControls
      config={{ ...full, withNavigationControl: false, withPreferencesControl: false }}
    />,
  );

  expect(screen.queryByRole("button", { name: /zoom in/i })).toBeNull();
  expect(screen.queryByRole("button", { name: /preferences/i })).toBeNull();
  expect(screen.getByRole("button", { name: /layers/i })).toBeTruthy();
});

test("the layers button follows its own gate, never the time slider's", () => {
  // `withOverlaysControl` is the overlay time slider: an embed whose overlays draw only at the
  // present instant still offers the overlays its cap admits, so switching the slider off keeps
  // the button, and the button's own gate off removes it whatever the slider says.
  mount(<StudioControls config={{ ...full, withOverlaysControl: false }} />);
  expect(screen.getByRole("button", { name: /layers/i })).toBeTruthy();
  cleanup();

  mount(
    <StudioControls config={{ ...full, withLayersControl: false, withOverlaysControl: true }} />,
  );
  expect(screen.queryByRole("button", { name: /layers/i })).toBeNull();
  // The preferences button keeps its chip without the layers button beside it.
  expect(screen.getByRole("button", { name: /preferences/i })).toBeTruthy();
});

test("the export pair is embed-only, and geolocation is not", () => {
  // The in-app studio offers download and directions from its itinerary menu, and never asks an
  // embed visitor for their location. Getting this backwards puts a duplicate affordance on one
  // surface and a permission prompt on the other.
  mount(<StudioControls config={full} />);

  expect(screen.queryByRole("button", { name: /download/i })).toBeNull();
  expect(screen.getByRole("button", { name: /locate|location/i })).toBeTruthy();

  cleanup();
  mount(<StudioControls config={full} embedded />);

  expect(screen.getByRole("button", { name: /download/i })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /locate|location/i })).toBeNull();
});

test("a zoom press dispatches the tool rather than touching a map", () => {
  mount(<StudioControls config={full} />);

  fireEvent.click(screen.getByRole("button", { name: /zoom in/i }));

  expect(dispatch).toHaveBeenCalledWith(context, "studio.map.zoomIn", {});
});

test("the export controls act on the ACTIVE itinerary, falling back to the configured one", () => {
  // A content switch must move the export target with it. The fallback covers a detail read
  // that failed or has not resolved, where the dialogs behind the buttons can still answer.
  const store = createUiStore();
  mount(<StudioControls config={full} embedded fallbackItineraryId="itin-config" />, store);

  fireEvent.click(screen.getByRole("button", { name: /download/i }));

  expect(dispatch).toHaveBeenCalledWith(context, "studio.itinerary.export.open", {
    itineraryId: "itin-config",
    segmentId: null,
  });
});

test("the whole stack goes inert together while a run drives", () => {
  // Reading the lock once and threading it is what keeps a control added to this stack from
  // shipping live beside inert siblings.
  const store = createUiStore();
  store.getState().setAgentDriving(true);

  mount(<StudioControls config={full} embedded />, store);

  const buttons = screen.getAllByRole("button");

  expect(buttons.length).toBeGreaterThan(3);
  for (const button of buttons) {
    expect((button as HTMLButtonElement).disabled, button.textContent ?? "").toBe(true);
  }
});

test("the Street View handle renders the host's own artwork", () => {
  // A slot rather than a prop: the pegman is licensed art, so the control ships the interaction
  // and the host supplies the thing in hand.
  mount(
    <StudioControls
      config={{ ...full, withStreetviewControl: true }}
      googleMapsApiKey="test-key"
      streetViewHandle={<img alt="" data-pegman src="/pegman.webp" />}
    />,
  );

  expect(document.querySelector("[data-pegman]")).toBeTruthy();
});

test("the pegman comes alive at the zoom the map's right-click names a place from", () => {
  // One threshold for the two: the menu offers Street View, and names the place under the
  // cursor, from the very zoom the handle can be aimed from.
  mount(
    <StudioControls config={{ ...full, withStreetviewControl: true }} googleMapsApiKey="key" />,
  );

  expect(streetViewProps.at(-1)?.minZoom).toBe(STREETVIEW_MIN_ZOOM);
});

/**
 * heldControls is one element across every render of its parent, so the stack renders again only
 * for a context or a store it reads.
 */
const heldControls = <StudioControls config={full} />;

/**
 * ControlsUnderRestatedFormatter words the elements with a formatter written inline, a new
 * function at each of its renders, around {@link heldControls}.
 */
const ControlsUnderRestatedFormatter = () => {
  const [count, setCount] = useState(0);

  return (
    <MountayaElementsProvider
      strings={{
        controls: { preferences: "Units and language" },
        waypointCard: { summary: { stop: (elapsed) => `${elapsed} halt` } },
      }}
    >
      <button onClick={() => setCount((value) => value + 1)} type="button">
        bump {count}
      </button>
      {heldControls}
    </MountayaElementsProvider>
  );
};

test("a formatter restated on the elements' provider renders no control stack", () => {
  // The words the stack reads hold no formatter, so it reads the settled bundle: a host that
  // words another element with an inline formatter renders the provider, and the stack with it
  // only where the stack followed the whole bundle.
  mount(<ControlsUnderRestatedFormatter />);
  const mounted = stackRenders.mock.calls.length;
  expect(mounted).toBeGreaterThan(0);

  fireEvent.click(screen.getByRole("button", { name: /bump 0/ }));

  expect(screen.getByRole("button", { name: /bump 1/ })).toBeTruthy();
  expect(stackRenders).toHaveBeenCalledTimes(mounted);
  // The provider's own words still reach it.
  expect(screen.getByRole("button", { name: "Units and language" })).toBeTruthy();
});
