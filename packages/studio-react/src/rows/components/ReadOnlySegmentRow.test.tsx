import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type { ToolBusContext, ToolBusDispatch, ToolCapability, UiStoreApi } from "@mountaya/studio";
import { createUiStore } from "@mountaya/studio";

import { StudioProvider } from "../../headless/providers/studio.js";
import { ReadOnlySegmentRow, type ReadOnlySegmentRowProps } from "./ReadOnlySegmentRow.js";

/**
 * The row a surface with no editor capability renders, held to one line: reading and navigating an
 * itinerary is not an editing act, so the hover still works and every mutating affordance is gone.
 */

afterEach(cleanup);

const SEGMENT_ID = "seg-1";
const context: ToolBusContext = { capabilities: new Set<ToolCapability>() };

const mount = (props: Partial<ReadOnlySegmentRowProps> = {}) => {
  const dispatchUnsafe = vi.fn(
    async (..._args: unknown[]) => ({ data: undefined, ok: true }) as const,
  );
  const bus = {
    dispatch: dispatchUnsafe,
    dispatchUnsafe,
  } as unknown as ToolBusDispatch<ToolBusContext>;
  const store: UiStoreApi = createUiStore();

  const wrapper = ({ children }: { children: ReactNode }) => (
    <MantineProvider env="test">
      <StudioProvider data={{ bus: bus, context: context, store: store }}>
        {children}
      </StudioProvider>
    </MantineProvider>
  );

  const view = render(
    <ReadOnlySegmentRow
      ascent="↗ 600 m"
      distance="9.0 km"
      itineraryId="itin-1"
      name="Day 1"
      segmentId={SEGMENT_ID}
      {...props}
    />,
    { wrapper },
  );

  return { dispatchUnsafe, store, unmount: view.unmount };
};

test("renders the name and the measurements it was handed", () => {
  mount();

  expect(screen.getByText("Day 1")).toBeTruthy();
  expect(screen.getByText(/9\.0 km/)).toBeTruthy();
  expect(screen.getByText(/↗ 600 m/)).toBeTruthy();
});

test("offers no rename, no geometry edit and no menu: a visitor holds none of those verbs", () => {
  // Withheld rather than disabled: the bus would deny each one, so offering it disabled would
  // advertise a capability this surface does not have.
  mount();

  expect(screen.queryByRole("button", { name: "Segment actions" })).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();

  // The name is plain content rather than a focusable button, so there is no click target at
  // all: the row's `data-readonly` drops the pointer cursor to match.
  expect(screen.getByText("Day 1").closest("button")).toBeNull();
  expect(screen.getByText("Day 1").closest("[data-readonly]")).not.toBeNull();
});

test("the color circle renders the segment's color, inert", () => {
  // aria-disabled rather than disabled: the swatch stays in the accessibility tree so a reader
  // still meets the segment's color, it simply opens nothing.
  mount({ color: "#fa5252" });

  const swatch = screen.getByRole("button", { name: "Change segment color" });

  expect(swatch.getAttribute("aria-disabled")).toBe("true");
  expect(swatch.querySelector("[style*='#fa5252']")).not.toBeNull();
});

test("hovering still emphasises the segment, and leaving restores the itinerary's", () => {
  // `emphasis.set` is a VIEW verb a read-only surface does grant, so a visitor reads and
  // navigates the itinerary exactly as an editor does.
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

test("a row standing for a collapsed group emphasises its MEMBERS, not its own synthetic id", () => {
  // The row's own id is then the group's, which matches no feature on the map: sending it
  // would dim the whole itinerary instead of lighting the run.
  const { dispatchUnsafe } = mount({
    emphasisSegmentIds: ["seg-a", "seg-b"],
    segmentId: "group:g1",
  });

  fireEvent.mouseOver(screen.getByText("Day 1").closest(".mantine-Group-root") as HTMLElement);

  expect(dispatchUnsafe).toHaveBeenLastCalledWith(context, "studio.itinerary.emphasis.set", {
    ids: ["seg-a", "seg-b"],
    mode: "segments",
  });
});

test("the map hovering this segment's line lights the row back", () => {
  const { store } = mount();

  act(() => {
    store.getState().setHoveredEntity({ id: SEGMENT_ID, kind: "segment" });
  });

  expect(screen.getByText("Day 1").closest("[data-map-hovered]")).not.toBeNull();
});

test("a row removed while hovered hands the map's emphasis back to the itinerary", () => {
  // React fires no mouseleave for a row it unmounts under the pointer, so the row restores on
  // its way out what its hover took.
  const { dispatchUnsafe, unmount } = mount();
  fireEvent.mouseOver(screen.getByText("Day 1").closest(".mantine-Group-root") as HTMLElement);
  dispatchUnsafe.mockClear();

  unmount();

  expect(dispatchUnsafe).toHaveBeenCalledExactlyOnceWith(context, "studio.itinerary.emphasis.set", {
    id: "itin-1",
    mode: "itinerary",
  });
});

test("a row removed while it holds no emphasis says nothing to the map", () => {
  const { dispatchUnsafe, unmount } = mount();
  const row = screen.getByText("Day 1").closest(".mantine-Group-root") as HTMLElement;
  fireEvent.mouseOver(row);
  fireEvent.mouseOut(row);
  dispatchUnsafe.mockClear();

  unmount();

  expect(dispatchUnsafe).not.toHaveBeenCalled();
});
