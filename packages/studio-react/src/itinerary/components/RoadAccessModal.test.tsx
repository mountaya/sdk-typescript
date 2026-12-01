// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { createUiStore, type StudioCapability, type UiStoreApi } from "@mountaya/studio";
import { fakeStudioToolContext, studioToolBus } from "@mountaya/studio/testing";

import { StudioProvider } from "../../headless/providers/studio.js";
import { makeItineraryFixture } from "../../testing/itinerary.js";
import { RoadAccessModal } from "./RoadAccessModal.js";

afterEach(cleanup);

// Mantine's Modal reads matchMedia; happy-dom omits it.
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

/**
 * show renders the dialog over a store whose open itinerary is the fixture, on a surface granting
 * `embedding` alone: the grant an embed's visitor holds, which is all the dialog asks.
 */
const show = (): UiStoreApi => {
  const store = createUiStore();
  store.getState().setActiveItinerary(makeItineraryFixture());
  const bus = studioToolBus();
  const ctx = fakeStudioToolContext({
    bus,
    capabilities: new Set<StudioCapability>(["embedding"]),
    ui: store,
  });

  render(
    <MantineProvider env="test">
      <StudioProvider data={{ bus, context: ctx, store }}>
        <RoadAccessModal />
      </StudioProvider>
    </MantineProvider>,
  );

  return store;
};

test("the dialog renders nothing while no stretch is open", () => {
  show();

  expect(screen.queryByRole("dialog")).toBeNull();
});

test("the dialog names the kind, says who the way is open to, and names the itinerary and its segment", () => {
  const store = show();
  const itinerary = makeItineraryFixture();
  const [segment] = itinerary.segments;
  if (segment === undefined) {
    throw new Error("the fixture holds a segment");
  }

  act(() => {
    store.getState().setRoadAccessDialog({
      itineraryId: segment.itinerary_id,
      kind: "private",
      segmentId: segment.id,
    });
  });

  const dialog = screen.getByRole("dialog", { name: "Private land" });
  expect(dialog.textContent).toContain(
    "This stretch of the route goes through private land, open only to its owner and their guests.",
  );
  expect(dialog.textContent).toContain("Follow the signs on the ground.");
  // The identity line under the title: the itinerary, narrowed to the segment the stretch is on.
  expect(dialog.textContent).toContain(itinerary.name);
  expect(dialog.textContent).toContain(segment.name);
});

test("a stretch of another itinerary than the one on screen leaves the identity line out", () => {
  const store = show();

  act(() => {
    store.getState().setRoadAccessDialog({
      itineraryId: "itin-elsewhere",
      kind: "forbidden",
      segmentId: "seg-elsewhere",
    });
  });

  // A viewer drawing a collection holds no single itinerary, and the warning still reads.
  const dialog = screen.getByRole("dialog", { name: "Closed way" });
  expect(dialog.textContent).toContain("closed to everyone");
  expect(dialog.textContent).not.toContain(makeItineraryFixture().name);
});

test("the dialog only reads: it offers no action, and its header's Close closes it through the bus", async () => {
  const store = show();

  act(() => {
    store.getState().setRoadAccessDialog({
      itineraryId: "itin-1",
      kind: "permit",
      segmentId: "seg-1",
    });
  });

  // The header's Close is the one button: no footer repeats it.
  const buttons = screen.getAllByRole("button");
  expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(["Close"]);

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
  });

  expect(store.getState().roadAccessDialog).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
});
