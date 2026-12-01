// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import type { ItineraryWithDetails } from "@mountaya/elements/data";
import { elementsStrings } from "@mountaya/elements/i18n";
import {
  DEFAULT_SEGMENT_TABLE_COLUMNS,
  DEFAULT_WAYPOINT_TABLE_COLUMNS,
} from "@mountaya/elements/profile";
import {
  defaultEmbedTableOptions,
  type EmbedConfig,
  type EmbedTableElement,
  type EmbedTableOptions,
} from "@mountaya/studio";

import {
  elementTranslations,
  studioCopy,
  studioTranslations,
} from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { makeItineraryFixture, makePoiWaypoint } from "../../testing/itinerary.js";

/**
 * EmbedTablePreview draws the table a snippet renders. These tests pin that it is the published
 * ELEMENT and not a picture of one, drawn from the published version of the itinerary, with the
 * columns, the units, the language and the filter the publisher set, in the language the table
 * is embedded in whatever the studio speaks.
 */

// The vitest config leaves `globals` off, so cleanup is registered explicitly.
afterEach(cleanup);

/** What the published read answers, and what each read was asked. */
const read = vi.hoisted(() => ({
  asked: [] as [string | undefined, string | undefined][],
  data: undefined as unknown,
  isError: false,
}));

vi.mock("../../itinerary/hooks/useStudioItinerary.js", () => ({
  useStudioItinerary: (itineraryId: string | undefined, surface?: string) => {
    read.asked.push([itineraryId, surface]);

    return { data: read.data, isError: read.isError };
  },
}));

const { EmbedTablePreview } = await import("./EmbedTablePreview.js");

/** The published itinerary: three legs, and two places, one of which offers services. */
const published = (): ItineraryWithDetails => ({
  ...makeItineraryFixture(),
  published_at: new Date("2026-02-01T00:00:00.000Z"),
  status: "published",
  waypoints: [
    makePoiWaypoint({
      amenities: ["food", "drinks"],
      coordinate: [6.88, 45.85],
      icon: "camping",
      id: "wp-a",
      name: "Mountain Refuge",
    }),
    makePoiWaypoint({
      coordinate: [6.92, 45.87],
      id: "wp-b",
      name: "Col du Midi",
      position: 1,
    }),
  ],
});

// Mantine reads matchMedia; happy-dom omits it.
beforeEach(() => {
  read.asked = [];
  read.data = published();
  read.isError = false;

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
  // The tables measure their own width to choose between a grid and stacked cards.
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

interface PreviewOptions {
  readonly element?: EmbedTableElement;
  readonly itineraryId?: string;
  readonly language?: EmbedConfig["preferredLanguage"];
  readonly length?: EmbedConfig["preferredUnitLength"];
  readonly options?: EmbedTableOptions;
  /** The language the STUDIO speaks around the preview, which is not the table's. */
  readonly studioLanguage?: "en" | "fr";
}

const renderPreview = ({
  element = "segment-table",
  itineraryId = "itin-1",
  language = "en",
  length = "metric",
  options = defaultEmbedTableOptions,
  studioLanguage = "en",
}: PreviewOptions = {}) =>
  render(
    <MountayaElementsProvider language={studioLanguage} translations={elementTranslations}>
      <StudioProvider i18n={{ language: studioLanguage, studioTranslations }}>
        <MantineProvider>
          <EmbedTablePreview
            element={element}
            itineraryId={itineraryId}
            language={language}
            length={length}
            options={options}
          />
        </MantineProvider>
      </StudioProvider>
    </MountayaElementsProvider>,
  );

/** The columns the drawn table heads, in order, by the element's own column keys. */
const columns = (): (string | null)[] =>
  screen.getAllByRole("columnheader").map((heading) => heading.getAttribute("data-column"));

const table = elementsStrings.en.table;

test("it reads the itinerary's PUBLISHED version, which is what a visitor is served", () => {
  renderPreview({ itineraryId: "itin-7" });

  expect(read.asked.every(([id, surface]) => id === "itin-7" && surface === "published")).toBe(
    true,
  );
  expect(read.asked.length).toBeGreaterThan(0);
});

test("the segment table is the published element, over the itinerary's own legs", () => {
  renderPreview({ element: "segment-table" });

  const grid = screen.getByRole("table");

  // The element's own grid, one row per leg, in the itinerary's order.
  expect(grid.classList.contains("mtya-table-grid")).toBe(true);
  expect(within(grid).getByText("The Climb")).toBeTruthy();
  expect(within(grid).getByText("The Descent")).toBeTruthy();
  expect(within(grid).getByText("The Traverse")).toBeTruthy();
  expect(columns()).toEqual(DEFAULT_SEGMENT_TABLE_COLUMNS);
});

test("the waypoint table is the published element, over the itinerary's own places", () => {
  renderPreview({ element: "waypoint-table" });

  const grid = screen.getByRole("table");

  expect(within(grid).getByText("Mountain Refuge")).toBeTruthy();
  expect(within(grid).getByText("Col du Midi")).toBeTruthy();
  expect(columns()).toEqual(DEFAULT_WAYPOINT_TABLE_COLUMNS);
});

test("each table draws the columns the publisher set for it, and not the other's", () => {
  const options: EmbedTableOptions = {
    segmentColumns: ["segment", "distance", "duration"],
    serviceFilter: false,
    waypointColumns: ["waypoint", "altitude"],
  };

  renderPreview({ element: "segment-table", options });
  expect(columns()).toEqual(["segment", "distance", "duration"]);
  cleanup();

  renderPreview({ element: "waypoint-table", options });
  expect(columns()).toEqual(["waypoint", "altitude"]);
});

test("distances are stated in the system the publisher chose", () => {
  renderPreview({ element: "segment-table", length: "metric" });
  expect(screen.getByRole("table").textContent).toMatch(/\d\s?km/);
  cleanup();

  renderPreview({ element: "segment-table", length: "imperial" });
  expect(screen.getByRole("table").textContent).toMatch(/\d\s?mi/);
  expect(screen.getByRole("table").textContent).not.toMatch(/\d\s?km/);
});

test("the table is written in the language it is embedded in, whatever the studio speaks", () => {
  // A publisher working in French who embeds an English table reads an English table: the
  // preview is what a visitor is served.
  renderPreview({ element: "segment-table", language: "en", studioLanguage: "fr" });
  expect(screen.getByRole("columnheader", { name: table.distance })).toBeTruthy();
  expect(screen.getByRole("columnheader", { name: table.elevation })).toBeTruthy();
  cleanup();

  // And an English-speaking publisher who embeds a French one reads French.
  renderPreview({ element: "segment-table", language: "fr", studioLanguage: "en" });
  expect(
    screen.getByRole("columnheader", { name: elementTranslations.fr.table.elevation }),
  ).toBeTruthy();
  expect(screen.queryByRole("columnheader", { name: table.elevation })).toBeNull();
});

test("the waypoint table offers its service filter only where the publisher switched it on", () => {
  renderPreview({ element: "waypoint-table" });
  expect(screen.queryByRole("button", { name: /Food/ })).toBeNull();
  cleanup();

  renderPreview({
    element: "waypoint-table",
    options: { ...defaultEmbedTableOptions, serviceFilter: true },
  });
  expect(screen.getByRole("button", { name: /Food/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /Drinks/ })).toBeTruthy();
});

test("a visitor's filter is the preview's own to hold: a chip narrows the rows", () => {
  renderPreview({
    element: "waypoint-table",
    options: { ...defaultEmbedTableOptions, serviceFilter: true },
  });

  expect(within(screen.getByRole("table")).getByText("Col du Midi")).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: /Food/ }));

  // The refuge offers food; the col offers nothing.
  expect(within(screen.getByRole("table")).getByText("Mountain Refuge")).toBeTruthy();
  expect(within(screen.getByRole("table")).queryByText("Col du Midi")).toBeNull();
});

test("the preview is drawn as the elements ship it, and lights nothing on the studio's map", () => {
  const { container } = renderPreview({ element: "segment-table" });
  const root = container.querySelector<HTMLElement>(".mtya-table");

  // No token of the studio's theme reaches the table: a developer's page has none of them, so
  // the element is drawn from its own defaults, which is what the snippet gives.
  expect(root).not.toBeNull();
  expect(root?.getAttribute("style") ?? "").not.toContain("--mantine-");
});

test("while the published version is on its way, the preview waits and draws no table", () => {
  read.data = undefined;
  const { container } = renderPreview();

  expect(container.querySelector(".mantine-Loader-root")).not.toBeNull();
  expect(screen.queryByRole("table")).toBeNull();
});

test.each(["en", "fr"] as const)(
  "a published version that could not be read says so, in %s, and draws no empty table",
  (studioLanguage) => {
    read.data = undefined;
    read.isError = true;
    const { container } = renderPreview({ studioLanguage });

    expect(screen.getByText(studioCopy[studioLanguage].embed.preview.loadFailed)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    expect(container.querySelector(".mantine-Loader-root")).toBeNull();
  },
);

test("a read that failed over a version already held keeps the table it has", () => {
  // A background refetch that fails is no reason to take away what the publisher is reading.
  read.isError = true;
  renderPreview();

  expect(screen.getByRole("table")).toBeTruthy();
  expect(screen.queryByText(studioCopy.en.embed.preview.loadFailed)).toBeNull();
});

test("an itinerary with no leg to state says so in the table's own words", () => {
  read.data = { ...published(), segments: [] };
  renderPreview({ element: "segment-table" });

  expect(screen.getByText(table.empty)).toBeTruthy();
  expect(screen.queryByRole("table")).toBeNull();
});

test("an itinerary with no place to state says so in the table's own words", () => {
  read.data = { ...published(), waypoints: [] };
  renderPreview({ element: "waypoint-table" });

  expect(screen.getByText(table.waypointEmpty)).toBeTruthy();
});
