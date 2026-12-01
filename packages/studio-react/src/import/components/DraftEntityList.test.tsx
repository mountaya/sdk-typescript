// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import {
  createUiStore,
  type ItineraryDraftSegment,
  registerStudioTools,
  type StudioToolContext,
  type UiStoreApi,
} from "@mountaya/studio";
import { createStudioHandlers } from "@mountaya/studio/handlers";
import { emptyStudioToolBus, fakeStudioToolContext } from "@mountaya/studio/testing";

import { studioTranslations } from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { makeLineSegment } from "../../testing/itinerary.js";
import { DraftEntityList } from "./DraftEntityList.js";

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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** renders the list over a real bus, in the language given, on the store a case seeds. */
const renderWith = (store: UiStoreApi, language: "en" | "fr" = "en") => {
  const bus = emptyStudioToolBus();
  registerStudioTools(bus, createStudioHandlers());
  const context: StudioToolContext = fakeStudioToolContext({
    bus,
    capabilities: new Set(["authenticated", "editor", "embedding"]),
    ui: store,
  });

  return render(
    <MantineProvider env="test">
      <MountayaElementsProvider>
        <StudioProvider data={{ bus, context, store }} i18n={{ language, studioTranslations }}>
          <DraftEntityList />
        </StudioProvider>
      </MountayaElementsProvider>
    </MantineProvider>,
  );
};

/**
 * draftSegment builds one proposed segment. A `recorded` one keeps the recording while carrying a
 * routed candidate, the choice the reader can still change; any other follows the trails.
 */
const draftSegment = (id: string, recorded: boolean): ItineraryDraftSegment => ({
  color: "#e8590c",
  directions: {
    analysis: null,
    ascent: null,
    descent: null,
    distance: 4200,
    duration: null,
    elevation: null,
    geojson: {
      coordinates: [
        [6, 45],
        [6.1, 45.1],
      ],
      type: "LineString",
    },
    mode: "directions",
  },
  id,
  linestring: {
    analysis: null,
    ascent: null,
    descent: null,
    distance: 4300,
    duration: null,
    elevation: null,
    geojson: {
      coordinates: [
        [6, 45],
        [6.1, 45.1],
      ],
      type: "LineString",
    },
    mode: "linestring",
  },
  mode: recorded ? "linestring" : "directions",
  name: `Segment ${id}`,
  recommendationReason: null,
  snapLocked: false,
  speed: null,
});

/** A store whose import surface shows a staged draft of these segments. */
const seedDraft = (segments: ItineraryDraftSegment[]): UiStoreApi => {
  const store = createUiStore();
  store.getState().openImport("gpx");
  store.getState().setOpenContent("import");
  store.getState().setImportDraft({ activityId: "activity-hike", segments, waypoints: [] });
  store.getState().setImportStatus({ kind: "ready" });

  return store;
};

test.each(["settling", "previewing"] as const)(
  "holds the rows behind a loader while a changed option is %s",
  async (kind) => {
    const store = seedDraft([]);
    store.getState().setImportStatus({ kind });

    const { container } = renderWith(store);

    // An edit made while the preview that replaces the rows is pending is lost when it lands.
    await waitFor(() =>
      expect(container.querySelector(".mantine-LoadingOverlay-root")).not.toBeNull(),
    );
  },
);

test("shows no loader once the draft is ready", () => {
  const { container } = renderWith(seedDraft([draftSegment("0", false)]));

  expect(container.querySelector(".mantine-LoadingOverlay-root")).toBeNull();
});

test("lists every proposed segment, each with its own choice of trails or recording", () => {
  renderWith(seedDraft([draftSegment("0", true), draftSegment("1", false)]));

  expect(screen.getByText("Segment 0")).toBeTruthy();
  expect(screen.getByText("Segment 1")).toBeTruthy();
  // The choice is made on each row, and the list raises no whole-import offer of its own.
  expect(screen.queryByRole("button", { name: "Snap all to trails" })).toBeNull();
});

test("never says a segment could not be routed when it only keeps the recording by choice", () => {
  renderWith(seedDraft([draftSegment("0", true)]));

  expect(screen.queryByText(/can't be routed/i)).toBeNull();
});

test("states the segments the routing found no route for, and offers them nothing", () => {
  const unroutable = { ...draftSegment("1", true), directions: null };

  renderWith(seedDraft([draftSegment("0", true), unroutable]));

  // Only the segment with no routed candidate is counted: the other is a choice.
  expect(screen.getByText("1 segment can't be routed")).toBeTruthy();
  expect(screen.getByText("No trail network covers it, so it keeps your recording.")).toBeTruthy();
  expect(screen.queryByText(/2 segments can't be routed/)).toBeNull();
});

test("says the count in French", () => {
  const unroutable = { ...draftSegment("0", true), directions: null };

  renderWith(seedDraft([unroutable, { ...unroutable, id: "1" }]), "fr");

  expect(screen.getByText("2 segments ne peuvent pas être routés")).toBeTruthy();
});

test("shows what the preview noticed about the file", () => {
  const store = seedDraft([draftSegment("0", false)]);
  store.getState().setImportPreview({
    activity_id: "activity-hike",
    name: "Imported track",
    segments: [],
    // The wire carries codes, and the words are the studio's own.
    warnings: ["track-empty"],
    waypoints: [],
  });

  renderWith(store);

  expect(screen.getByText("Heads up")).toBeTruthy();
  expect(screen.getByText(/held nothing usable/i)).toBeTruthy();
});

test("raises no heading when the preview noticed nothing", () => {
  const store = seedDraft([draftSegment("0", false)]);
  store.getState().setImportPreview({
    activity_id: "activity-hike",
    name: "Imported track",
    segments: [],
    warnings: [],
    waypoints: [],
  });

  renderWith(store);

  expect(screen.queryByText("Heads up")).toBeNull();
});

test("keys the two strokes above the rows they describe", () => {
  renderWith(seedDraft([draftSegment("0", true)]));

  const legend = screen.getByText("Solid: what will be created");
  expect(screen.getByText("Dashed: the option not chosen")).toBeTruthy();
  expect(
    legend.compareDocumentPosition(screen.getByText("Segment 0")) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});

test("draws no key when nothing paints a second stroke", () => {
  renderWith(seedDraft([{ ...draftSegment("0", true), directions: null }]));

  expect(screen.queryByText("Solid: what will be created")).toBeNull();
});

test("hands the segment being edited its live figures, and leaves the others theirs", () => {
  const store = seedDraft([draftSegment("0", false), draftSegment("1", false)]);
  store.getState().beginSegmentEdit({ mode: "directions", segmentId: "0" });
  store
    .getState()
    .setSegmentEditLiveSegment(
      makeLineSegment({ ascent: 444, distance: 7000, id: "0", name: "Segment 0" }),
    );

  renderWith(store);

  expect(screen.getByText(/7 km/)).toBeTruthy();
  expect(screen.getByText(/444 m/)).toBeTruthy();
  expect(screen.getByText("4.2 km")).toBeTruthy();
});
