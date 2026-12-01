// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { elementsStrings } from "@mountaya/elements/i18n";
import {
  DEFAULT_SEGMENT_TABLE_COLUMNS,
  DEFAULT_WAYPOINT_TABLE_COLUMNS,
} from "@mountaya/elements/profile";
import {
  defaultEmbedTableOptions,
  EMBED_SEGMENT_TABLE_COLUMNS,
  EMBED_WAYPOINT_TABLE_COLUMNS,
  type EmbedTableElement,
  type EmbedTableOptions,
} from "@mountaya/studio";

import {
  asWritten,
  elementTranslations,
  studioCopy,
  studioTranslations,
} from "../../../test/studioLanguages.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { EmbedColumnsSection } from "./EmbedColumnsSection.js";

/**
 * EmbedColumnsSection is where a publisher chooses what a table states. These tests pin the
 * list: one switch per column the element draws, named as the table heads it, in the table's
 * own order, with the column that names each row always shown. They pin what a switch reports,
 * that one table's choices leave the other's alone, and the reset.
 */

// The vitest config leaves `globals` off, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine reads matchMedia; happy-dom omits it.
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

interface SectionOptions {
  readonly element?: EmbedTableElement;
  readonly language?: "en" | "fr";
  readonly onChange?: (options: EmbedTableOptions) => void;
  readonly options?: EmbedTableOptions;
}

const renderSection = ({
  element = "segment-table",
  language = "en",
  onChange = vi.fn(),
  options = defaultEmbedTableOptions,
}: SectionOptions = {}) =>
  render(
    // The columns are named from the elements' own words, so the elements' language is the
    // studio's here, as a host that draws both in French hands both their translations.
    <MountayaElementsProvider language={language} translations={elementTranslations}>
      <StudioProvider i18n={{ language, studioTranslations }}>
        <MantineProvider>
          <EmbedColumnsSection element={element} onChange={onChange} options={options} />
        </MantineProvider>
      </StudioProvider>
    </MountayaElementsProvider>,
  );

/** The label of each switch the section draws, in order. */
const switchLabels = (container: HTMLElement): string[] =>
  [...container.querySelectorAll(".mantine-Switch-label")].map((label) => label.textContent ?? "");

/** The switch of a column, by the heading the table draws over it. */
const columnSwitch = (heading: string): HTMLInputElement =>
  screen.getByRole("switch", { name: new RegExp(`^${heading}`) });

const words = studioCopy.en.embed;
const table = elementsStrings.en.table;

test("the section opens on its name and what a column is", () => {
  renderSection();

  expect(screen.getByRole("heading", { level: 3, name: words.sections.columns })).toBeTruthy();
  expect(screen.getByText(words.sectionHelp.columns)).toBeTruthy();
});

test("the segment table lists every column it draws, named as the table heads them", () => {
  const { container } = renderSection({ element: "segment-table" });

  // The heading the table itself draws over each column, in the table's own order, so the
  // list and the preview beside it say the same thing.
  expect(switchLabels(container)).toEqual(
    EMBED_SEGMENT_TABLE_COLUMNS.map((column) => table[column]),
  );
});

test("the waypoint table lists its own columns, then its service filter", () => {
  const { container } = renderSection({ element: "waypoint-table" });

  expect(switchLabels(container)).toEqual([
    ...EMBED_WAYPOINT_TABLE_COLUMNS.map((column) => table[column]),
    words.columns.filter.label,
  ]);
  expect(screen.getByText(words.columns.filter.heading)).toBeTruthy();
});

test("the segment table offers no service filter: its rows are legs, which offer none", () => {
  renderSection({ element: "segment-table" });

  expect(screen.queryByText(words.columns.filter.label)).toBeNull();
  expect(screen.queryByText(words.columns.filter.heading)).toBeNull();
});

test("each column says what it states, under its name", () => {
  renderSection({ element: "segment-table" });

  for (const column of EMBED_SEGMENT_TABLE_COLUMNS) {
    if (column !== "segment") {
      expect(screen.getByText(words.columns.segment[column])).toBeTruthy();
    }
  }

  cleanup();
  renderSection({ element: "waypoint-table" });

  for (const column of EMBED_WAYPOINT_TABLE_COLUMNS) {
    if (column !== "waypoint") {
      expect(screen.getByText(words.columns.waypoint[column])).toBeTruthy();
    }
  }
});

test.each([
  ["segment-table", table.segment],
  ["waypoint-table", table.waypoint],
] as const)("the %s's first column names each row, and is always shown", (element, heading) => {
  const onChange = vi.fn();
  renderSection({ element, onChange });

  const first = columnSwitch(heading);

  // Shown, held, and saying why: a table without it states figures about nothing.
  expect(first.checked).toBe(true);
  expect(first.disabled).toBe(true);
  expect(screen.getByText(words.columns.locked)).toBeTruthy();

  fireEvent.click(first);

  expect(onChange).not.toHaveBeenCalled();
});

test("the switches stand as the table's columns do", () => {
  renderSection({
    element: "segment-table",
    options: { ...defaultEmbedTableOptions, segmentColumns: ["segment", "distance", "difficulty"] },
  });

  expect(
    EMBED_SEGMENT_TABLE_COLUMNS.filter((column) => columnSwitch(table[column]).checked),
  ).toEqual(["segment", "distance", "difficulty"]);
});

test("a table left as it ships shows its default columns on, and the others off", () => {
  renderSection({ element: "waypoint-table" });

  expect(
    EMBED_WAYPOINT_TABLE_COLUMNS.filter((column) => columnSwitch(table[column]).checked),
  ).toEqual(DEFAULT_WAYPOINT_TABLE_COLUMNS);
  expect(columnSwitch(words.columns.filter.label).checked).toBe(false);
});

test("switching a column on puts it in the table's own order, and leaves the other table alone", () => {
  const onChange = vi.fn();
  renderSection({ element: "segment-table", onChange });

  fireEvent.click(columnSwitch(table.altitude));

  // Altitude stands after elevation in the table's order, wherever it was switched from.
  expect(onChange).toHaveBeenCalledExactlyOnceWith({
    ...defaultEmbedTableOptions,
    segmentColumns: ["segment", "profile", "distance", "elevation", "altitude"],
  });
});

test("switching a column off removes it alone", () => {
  const onChange = vi.fn();
  renderSection({ element: "waypoint-table", onChange });

  fireEvent.click(columnSwitch(table.profile));

  expect(onChange).toHaveBeenCalledExactlyOnceWith({
    ...defaultEmbedTableOptions,
    waypointColumns: ["waypoint", "distance", "elevation", "amenities"],
  });
});

test("a waypoint column's switch never touches the segment table's columns", () => {
  const onChange = vi.fn();
  const options: EmbedTableOptions = {
    ...defaultEmbedTableOptions,
    segmentColumns: ["segment", "duration"],
  };
  renderSection({ element: "waypoint-table", onChange, options });

  fireEvent.click(columnSwitch(table.cutoff));

  // Both lists are held at once, so a reader moving between the tables finds each as they
  // left it.
  expect(onChange.mock.calls[0]?.[0]).toMatchObject({ segmentColumns: ["segment", "duration"] });
});

test("the service filter is switched on its own, and moves no column", () => {
  const onChange = vi.fn();
  renderSection({ element: "waypoint-table", onChange });

  fireEvent.click(columnSwitch(words.columns.filter.label));

  expect(onChange).toHaveBeenCalledExactlyOnceWith({
    ...defaultEmbedTableOptions,
    serviceFilter: true,
  });
});

test("the reset has nothing to return to while the table stands as it ships", () => {
  for (const element of ["segment-table", "waypoint-table"] as const) {
    renderSection({ element });

    expect(screen.getByRole("button", { name: words.reset.columns.title }), element).toHaveProperty(
      "disabled",
      true,
    );
    cleanup();
  }
});

test("the segment table's reset returns its columns, and leaves the waypoint table's choices", () => {
  const onChange = vi.fn();
  const options: EmbedTableOptions = {
    segmentColumns: ["segment", "difficulty"],
    serviceFilter: true,
    waypointColumns: ["waypoint", "cutoff"],
  };
  renderSection({ element: "segment-table", onChange, options });

  fireEvent.click(screen.getByRole("button", { name: words.reset.columns.title }));

  expect(onChange).toHaveBeenCalledExactlyOnceWith({
    segmentColumns: DEFAULT_SEGMENT_TABLE_COLUMNS,
    serviceFilter: true,
    waypointColumns: ["waypoint", "cutoff"],
  });
});

test("the waypoint table's reset returns its columns and its filter, and leaves the segment table's", () => {
  const onChange = vi.fn();
  const options: EmbedTableOptions = {
    segmentColumns: ["segment", "difficulty"],
    serviceFilter: true,
    waypointColumns: ["waypoint", "cutoff"],
  };
  renderSection({ element: "waypoint-table", onChange, options });

  fireEvent.click(screen.getByRole("button", { name: words.reset.columns.title }));

  expect(onChange).toHaveBeenCalledExactlyOnceWith({
    segmentColumns: ["segment", "difficulty"],
    serviceFilter: false,
    waypointColumns: DEFAULT_WAYPOINT_TABLE_COLUMNS,
  });
});

test("a filter switched on is a change the waypoint table's reset returns from", () => {
  renderSection({
    element: "waypoint-table",
    options: { ...defaultEmbedTableOptions, serviceFilter: true },
  });

  expect(screen.getByRole("button", { name: words.reset.columns.title })).toHaveProperty(
    "disabled",
    false,
  );
});

test("a filter the waypoint table offers is no change of the segment table's", () => {
  renderSection({
    element: "segment-table",
    options: { ...defaultEmbedTableOptions, serviceFilter: true },
  });

  expect(screen.getByRole("button", { name: words.reset.columns.title })).toHaveProperty(
    "disabled",
    true,
  );
});

test("in French, the columns read as the French table heads them and the section speaks French", () => {
  const { container } = renderSection({ element: "waypoint-table", language: "fr" });
  const french = studioCopy.fr.embed;
  const frenchTable = elementTranslations.fr.table;

  expect(switchLabels(container)).toEqual([
    ...EMBED_WAYPOINT_TABLE_COLUMNS.map((column) => frenchTable[column]),
    french.columns.filter.label,
  ]);
  expect(screen.getByRole("heading", { level: 3, name: french.sections.columns })).toBeTruthy();
  expect(screen.getByText(french.columns.locked, asWritten)).toBeTruthy();
  expect(screen.getByText(french.columns.waypoint.cutoff)).toBeTruthy();
});
