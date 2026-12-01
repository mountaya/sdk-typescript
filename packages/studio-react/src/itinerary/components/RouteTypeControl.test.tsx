// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { createUiStore, registerStudioTools, type StudioToolContext } from "@mountaya/studio";
import { createStudioHandlers } from "@mountaya/studio/handlers";
import { emptyStudioToolBus, fakeStudioToolContext } from "@mountaya/studio/testing";

import { elementTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { RouteTypeControl } from "./RouteTypeControl.js";

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's SegmentedControl FloatingIndicator reads matchMedia + ResizeObserver
// at mount; happy-dom provides neither, so stub both so the control renders.
beforeEach(() => {
  dispatch = vi.spyOn(bus, "dispatch");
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
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
});

afterEach(() => vi.unstubAllGlobals());

// The control reaches the bus through the studio's own dispatcher, so the harness mounts the
// provider that carries one: the checking bus with every studio tool registered, over a fresh
// store. The runner takes every spy off before each test, so the spy on the bus is set per test.
const bus = emptyStudioToolBus();
registerStudioTools(bus, createStudioHandlers());
const store = createUiStore();
const ctx: StudioToolContext = fakeStudioToolContext({
  bus,
  capabilities: new Set(["authenticated", "editor"]),
  ui: store,
});
let dispatch = vi.spyOn(bus, "dispatch");

const renderControl = (routeType: "loop" | "point_to_point") =>
  render(
    <MountayaElementsProvider language="en" translations={elementTranslations}>
      <MantineProvider>
        <StudioProvider data={{ bus: bus, context: ctx, store: store }}>
          <RouteTypeControl routeType={routeType} />
        </StudioProvider>
      </MantineProvider>
    </MountayaElementsProvider>,
  );

test("renders both route-shape segments with their labels", () => {
  renderControl("loop");

  expect(screen.getByText("Loop")).toBeTruthy();
  expect(screen.getByText("Point to point")).toBeTruthy();
});

test("each segment carries an icon beside its label", () => {
  const { container } = renderControl("loop");

  // The two segments each render a glyph (an svg) inside their label group,
  // so the control carries at least two icon svgs.
  expect(container.querySelectorAll("svg").length).toBeGreaterThanOrEqual(2);
});

test("switching to point-to-point dispatches the parsed route type through the bus", () => {
  renderControl("loop");

  fireEvent.click(screen.getByText("Point to point"));

  expect(dispatch).toHaveBeenCalledWith(ctx, "studio.itinerary.suggest.setRouteType", {
    routeType: "point_to_point",
  });
});
