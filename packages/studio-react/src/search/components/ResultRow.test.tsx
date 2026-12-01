// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { DataSchema } from "@mountaya/client";
import { MountayaElementsProvider } from "@mountaya/elements-react";
import { createIconProvider } from "@mountaya/elements/icons";
import type { SearchRow } from "@mountaya/elements/search";

import { ResultRow } from "./ResultRow.js";

/**
 * A marker set carrying artwork for every activity these fixtures name.
 *
 * A badge draws nothing for a slug the installed set has no artwork for (deliberately, since a
 * tinted chip with no mark reads as a broken image), so a partial set here would make the
 * "capped at four" case count the gaps rather than the cap.
 */
const markerIcons = createIconProvider({
  markup: Object.fromEntries(
    [
      "gravel-bike",
      "hiking-and-trail",
      "mountain-bike",
      "road-cycling",
      "running",
      "ski-touring",
    ].map((slug) => [`activity-${slug}`, '<path d="M2 16 L9 3 L16 16 Z" />']),
  ),
  name: "test-markers",
  paint: "fill",
});

/**
 * renderRow mounts one row inside the provider stack it reads from: Mantine for the layout,
 * and the elements provider for the copy the plural and the activity label resolve through,
 * the units the metric line formats in, and the marker table its glyphs are drawn from.
 */
const renderRow = (props: { row: SearchRow; selected?: boolean }) => {
  const onSelect = vi.fn();
  const view = render(
    <MantineProvider>
      <MountayaElementsProvider markerIcons={markerIcons}>
        <ResultRow
          activityNames={new Map()}
          id="row-0"
          onSelect={onSelect}
          row={props.row}
          selected={props.selected ?? false}
        />
      </MountayaElementsProvider>
    </MantineProvider>,
  );

  return { onSelect, ...view };
};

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
  // The overflow hook constructs a ResizeObserver happy-dom does not ship; a
  // no-op stub lets the row render, leaving the initial layout-effect measure as
  // the only read.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
  // happy-dom reports every element's scrollWidth/clientWidth as 0, so the
  // marquee hook measures no overflow by default. Pin both to equal values on the
  // prototype so the default case reads "fits"; an overflow test overrides
  // scrollWidth below.
  Object.defineProperty(HTMLElement.prototype, "scrollWidth", { configurable: true, value: 100 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, value: 100 });
  // A synchronous requestAnimationFrame keeps any rAF-scheduled work flushing in
  // the test tick, the known happy-dom recipe for reveal/marquee interactions.
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback): number => {
    cb(0);

    return 0;
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * placeRowFixture is a minimal text-secondary row (a place), overridable per test.
 */
const placeRowFixture = (overrides: Partial<SearchRow> = {}): SearchRow => ({
  id: "place:NODE:1",
  payload: { kind: "place", point: [6, 45] },
  secondary: { kind: "text", text: "Populated place" },
  title: "Annecy",
  ...overrides,
});

test("a metric secondary renders the distance and the ascent", () => {
  const row: SearchRow = {
    id: "itinerary:it-1",
    payload: { itineraryId: "it-1", kind: "itinerary" },
    secondary: { ascent: 1450, distance: 24500, kind: "metric" },
    title: "Haute Route",
  };
  renderRow({ row });

  // The metric line reuses the itinerary list's RowMetadata treatment, rendered
  // in metric units (the default identity store carries no imperial preference);
  // the elevation formatter groups thousands in the en locale.
  expect(screen.getByText("24.5 km")).toBeTruthy();
  expect(screen.getByText("1,450 m")).toBeTruthy();
});

test("a metric secondary with a null ascent drops the ascent caption", () => {
  const row: SearchRow = {
    id: "itinerary:it-2",
    payload: { itineraryId: "it-2", kind: "itinerary" },
    secondary: { ascent: null, distance: 8000, kind: "metric" },
    title: "Flat loop",
  };
  renderRow({ row });

  const distance = screen.getByText("8 km");
  expect(distance).toBeTruthy();
  // With no ascent the trend glyph and its value drop out of the metric line, which is
  // left with the distance alone: no caption glyph anywhere on that line.
  expect(distance.closest(".mantine-Group-root")?.querySelector("svg")).toBeNull();
});

test("a count secondary renders the pluralized itinerary count", () => {
  const row: SearchRow = {
    id: "collection:col-1",
    payload: {
      collectionId: "col-1",
      description: "",
      isPrivate: false,
      kind: "collection",
      name: "Alpine Classics",
    },
    secondary: { itineraries: 7, kind: "count" },
    title: "Alpine Classics",
  };
  renderRow({ row });

  expect(screen.getByText("7 itineraries")).toBeTruthy();
});

test("a count secondary of one reads in the singular", () => {
  const row: SearchRow = {
    id: "collection:col-2",
    payload: {
      collectionId: "col-2",
      description: "",
      isPrivate: false,
      kind: "collection",
      name: "Solo",
    },
    secondary: { itineraries: 1, kind: "count" },
    title: "Solo",
  };
  renderRow({ row });

  expect(screen.getByText("1 itinerary")).toBeTruthy();
});

test("a count secondary of zero reads as no itinerary", () => {
  const row: SearchRow = {
    id: "collection:col-3",
    payload: {
      collectionId: "col-3",
      description: "",
      isPrivate: false,
      kind: "collection",
      name: "Empty",
    },
    secondary: { itineraries: 0, kind: "count" },
    title: "Empty",
  };
  renderRow({ row });

  // The _zero plural form gives the empty collection a clean "No itinerary"
  // rather than "0 itineraries".
  expect(screen.getByText("No itinerary")).toBeTruthy();
});

test("activities render as glyphs capped at four with a +N overflow", () => {
  const row = placeRowFixture({
    activities: [
      "HIKING_AND_TRAIL",
      "RUNNING",
      "GRAVEL_BIKE",
      "MOUNTAIN_BIKE",
      "ROAD_CYCLING",
      "SKI_TOURING",
    ],
  });
  renderRow({ row });

  // The glyphs up to the row's cap paint and the rest collapse into "+2", so the activity
  // cluster stays bounded and the title column keeps its width.
  const group = screen.getByLabelText("Compatible activities");
  // Counted by the badge's own class rather than by `aria-hidden`: the published glyph marks
  // its own svg hidden too, so an attribute count sees two nodes per activity.
  expect(group.querySelectorAll(".mtya-activity-badge").length).toBe(4);
  expect(screen.getByText("+2")).toBeTruthy();
});

test("four or fewer activities render every glyph with no overflow text", () => {
  const row = placeRowFixture({ activities: ["HIKING_AND_TRAIL", "RUNNING"] });
  const { container } = renderRow({ row });

  const group = screen.getByLabelText("Compatible activities");
  expect(group.querySelectorAll(".mtya-activity-badge").length).toBe(2);
  expect(container.textContent).not.toContain("+");
});

// A member a newer contract adds to the activity enum, which this client's union does not hold
// yet: the wire carries it all the same, so it is cast where the fixture states it.
const NEWER_ACTIVITY = "PARAGLIDING_OVER_THE_MOON" as string as DataSchema.ActivitySlug;

test("an activity the catalogue does not know is neither drawn nor counted", () => {
  const row = placeRowFixture({
    activities: [
      NEWER_ACTIVITY,
      "HIKING_AND_TRAIL",
      "RUNNING",
      "GRAVEL_BIKE",
      "MOUNTAIN_BIKE",
      "ROAD_CYCLING",
    ],
  });
  renderRow({ row });

  const group = screen.getByLabelText("Compatible activities");
  expect(group.querySelectorAll(".mtya-activity-badge").length).toBe(4);
  expect(screen.getByText("+1")).toBeTruthy();
});

test("a row whose every activity is unknown renders no activity cluster", () => {
  renderRow({ row: placeRowFixture({ activities: [NEWER_ACTIVITY] }) });

  expect(screen.queryByLabelText("Compatible activities")).toBeNull();
});

test("a row with no activities renders no activity cluster", () => {
  renderRow({ row: placeRowFixture() });

  expect(screen.queryByLabelText("Compatible activities")).toBeNull();
});

test("the title clips through MarqueeText and reports overflow when it exceeds the clip", () => {
  // The content span overflows its clip (scrollWidth 400 > clientWidth 100), so
  // the marquee hook flags it for the hover reveal.
  Object.defineProperty(HTMLElement.prototype, "scrollWidth", { configurable: true, value: 400 });

  const { container } = renderRow({
    row: placeRowFixture({ title: "A very long itinerary name that overflows its clip box" }),
  });

  const overflowing = container.querySelector("[data-overflowing='true']");
  expect(overflowing).toBeTruthy();
});

test("a title that fits does not mark overflow", () => {
  const { container } = renderRow({ row: placeRowFixture({ title: "Short" }) });

  // scrollWidth equals clientWidth (both 100), so the hook measures no overflow.
  expect(container.querySelector("[data-overflowing='true']")).toBeNull();
});

test("the keyboard-selected row carries data-selected for its held tint", () => {
  const { container } = renderRow({ row: placeRowFixture(), selected: true });

  expect(container.querySelector("[data-selected]")).toBeTruthy();
});

test("the row is the marquee host so one hover drives its MarqueeText reveal", () => {
  const { container } = renderRow({ row: placeRowFixture() });

  // The host marker is what the MarqueeText CSS keys its hover/focus reveal off,
  // so the title and description slide from a single row hover.
  expect(container.querySelector("[data-marquee-host]")).toBeTruthy();
});

test("clicking the row activates it with the row payload", () => {
  const row = placeRowFixture();
  const { onSelect } = renderRow({ row });

  fireEvent.click(screen.getByRole("option"));
  expect(onSelect).toHaveBeenCalledWith(row);
});

test("the title's match highlight survives inside the marquee content", () => {
  renderRow({ row: placeRowFixture({ matched: [[0, 3]] }) });

  // "Ann" of "Annecy" is wrapped in a <mark> for the match highlight, carried
  // through MarqueeText's children rather than flattened to plain text.
  const mark = screen.getByText("Ann");
  expect(mark.tagName).toBe("MARK");
});
