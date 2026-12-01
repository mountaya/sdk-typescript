// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Geometry, Position } from "geojson";
import { type ComponentProps, useState } from "react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import type { IconProvider } from "@mountaya/elements/icons";
import type { ItineraryWaypointRow, Waypoint } from "@mountaya/elements/profile";
import {
  buildElevationSeries,
  defaultUnits,
  formatDistance,
  formatElevation,
  profileTotals,
} from "@mountaya/elements/profile";

import { MountayaElementsProvider } from "../../headless/providers/MountayaElementsProvider.js";
import { ITINERARY_SEGMENT_TABLE_MARKER_ID } from "./ItinerarySegmentTable.js";
import {
  ITINERARY_WAYPOINT_TABLE_MARKER_ID,
  ItineraryWaypointTable,
} from "./ItineraryWaypointTable.js";

/** Each render of a row's sparkline, which a row draws at every render of its own. */
const sparklines = vi.hoisted(() => ({ renders: 0 }));

vi.mock("./ItinerarySparkline.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ItinerarySparkline.js")>();
  const Counted = (props: ComponentProps<typeof actual.ItinerarySparkline>) => {
    sparklines.renders += 1;

    return <actual.ItinerarySparkline {...props} />;
  };

  return { ...actual, ItinerarySparkline: Counted };
});

const line = (coordinates: Position[]): Geometry => ({ coordinates, type: "LineString" });

const route = line([
  [6, 45.0, 1000],
  [6, 45.001, 1100],
  [6, 45.002, 1250],
  [6, 45.003, 1400],
  [6, 45.004, 1300],
  [6, 45.005, 1150],
  [6, 45.006, 1100],
]);

/**
 * A checkpoint that offers services and publishes timing, a hut that offers one service, and a
 * bare col that offers none. Three places is the smallest fixture that distinguishes a filter
 * that narrows from one that empties.
 */
const PLACES: readonly Waypoint[] = [
  {
    details: {
      amenities: ["water", "hot-meal"],
      properties: [{ key: "bib-check", label: "Bib check", value: "Mandatory" }],
      timing: { cutoffAt: "2026-08-28T21:30:00Z", stopDuration: 900 },
    },
    distance: 150,
    id: "checkpoint",
    name: "Refuge",
  },
  { details: { amenities: ["water"] }, distance: 400, id: "hut", name: "Hut" },
  { distance: 650, id: "col", name: "Col" },
];

const mount = (node: React.ReactNode) =>
  render(<MountayaElementsProvider>{node}</MountayaElementsProvider>);

afterEach(cleanup);

describe("ItineraryWaypointTable", () => {
  test("draws one row per place, named by the place", () => {
    mount(<ItineraryWaypointTable geojson={route} waypoints={PLACES} />);

    expect(screen.getByRole("rowheader", { name: /Refuge/ })).toBeTruthy();
    expect(screen.getAllByRole("row")).toHaveLength(PLACES.length + 1);
  });

  test("the last row's ascent to the finish equals the itinerary's own", () => {
    // The property, asserted through the RENDERED element rather than only through the
    // row builder: the table reads one cumulative scan, so the figure a reader sees on a row
    // standing at the finish is the figure the profile states for the whole itinerary.
    const series = buildElevationSeries(route);
    mount(
      <ItineraryWaypointTable
        columns={["waypoint", "distance", "elevation"]}
        geojson={route}
        waypoints={[{ distance: series.totalDistance, id: "end", name: "End" }]}
      />,
    );

    const totals = profileTotals(series);
    const row = screen.getByRole("row", { name: /End/ });
    const figures = [...row.querySelectorAll('[data-column="elevation"] .mtya-table-climb')].map(
      (node) => node.textContent,
    );

    expect(totals.ascent).toBeGreaterThan(0);
    expect(figures).toEqual([
      formatElevation(totals.ascent, defaultUnits),
      formatElevation(totals.descent, defaultUnits),
    ]);
    // The distance cell states the whole itinerary, because the only place IS the finish.
    expect(row.querySelector('[data-column="distance"]')?.textContent).toContain(
      formatDistance(series.totalDistance, defaultUnits),
    );
  });

  test("marks the climb and the loss to a place with the arrows the segment table draws", () => {
    // Two bare figures side by side say nothing of which is which, to a sighted reader or to a
    // screen reader, and a cell holding one of the two says less.
    mount(
      <ItineraryWaypointTable
        columns={["waypoint", "elevation"]}
        geojson={route}
        waypoints={PLACES}
      />,
    );

    const cell = screen
      .getByRole("row", { name: /Col/ })
      .querySelector('[data-column="elevation"]');
    const climbs = [...(cell?.querySelectorAll(".mtya-table-climb") ?? [])];

    expect(climbs.map((node) => node.querySelector("svg")?.getAttribute("aria-label"))).toEqual([
      "Climbed",
      "Lost",
    ]);
    expect(climbs.every((node) => (node.textContent ?? "") !== "")).toBe(true);
  });

  test("draws no arrow for a figure the place does not have", () => {
    // A place on a line with no third coordinate has no climb to state: an arrow over nothing
    // would be a direction with no figure.
    mount(
      <ItineraryWaypointTable
        columns={["waypoint", "elevation"]}
        geojson={line([
          [6, 45.0],
          [6, 45.006],
        ])}
        waypoints={[{ distance: 300, id: "flat", name: "Flat" }]}
      />,
    );

    const cell = screen
      .getByRole("row", { name: /Flat/ })
      .querySelector('[data-column="elevation"]');

    expect(cell?.querySelectorAll("svg")).toHaveLength(0);
  });

  test("names every service on the amenity cell rather than once per glyph", () => {
    mount(<ItineraryWaypointTable geojson={route} waypoints={PLACES} />);

    expect(screen.getByRole("img", { name: "Water, Hot meal" })).toBeTruthy();
  });

  test("leaves the amenity cell empty for a place that offers nothing", () => {
    mount(<ItineraryWaypointTable geojson={route} waypoints={PLACES} />);

    // The col's row exists and simply has no badges: an absent cell, not a missing row.
    expect(screen.getByRole("rowheader", { name: /Col/ })).toBeTruthy();
    expect(document.querySelectorAll(".mtya-table-amenities")).toHaveLength(2);
  });

  test("filters by AND, not by OR", () => {
    // A reader picking `water` and `hot-meal` is asking where they can do BOTH. An OR would
    // answer "at least one of these", which on a real course is almost every row.
    mount(<ItineraryWaypointTable filter={["water"]} geojson={route} waypoints={PLACES} />);
    expect(screen.getAllByRole("rowheader")).toHaveLength(2);

    cleanup();

    mount(
      <ItineraryWaypointTable filter={["water", "hot-meal"]} geojson={route} waypoints={PLACES} />,
    );
    expect(screen.getAllByRole("rowheader")).toHaveLength(1);
  });

  test("offers a chip only for a service the itinerary actually has", () => {
    // A chip that can only ever empty the table is a control that lies about what it does. A greyed
    // legend of every amenity is a different design, and the caller's.
    mount(
      <ItineraryWaypointTable
        geojson={route}
        onFilterChange={() => undefined}
        waypoints={PLACES}
      />,
    );

    const chips = screen.getByRole("list", { name: "Filter by service" });

    expect(chips.querySelectorAll("button")).toHaveLength(2);
    expect(chips.textContent).toContain("Water");
    expect(chips.textContent).toContain("Hot meal");
    expect(chips.textContent).not.toContain("Toilets");
  });

  test("reports the next filter whole, and shows no chips without a handler", () => {
    const seen: (readonly string[])[] = [];
    mount(
      <ItineraryWaypointTable
        geojson={route}
        onFilterChange={(next) => seen.push(next)}
        waypoints={PLACES}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Hot meal/ }));

    expect(seen).toEqual([["hot-meal"]]);

    cleanup();

    mount(<ItineraryWaypointTable geojson={route} waypoints={PLACES} />);
    expect(screen.queryByRole("list", { name: "Filter by service" })).toBeNull();
  });

  test("prints a cut-off only when the caller can spell the instant", () => {
    // An instant needs a time zone this element does not have, so the column is empty until a
    // caller passes a formatter. Printing the raw RFC 3339 string instead would be a cell no
    // reader can act on.
    mount(
      <ItineraryWaypointTable
        columns={["waypoint", "cutoff"]}
        geojson={route}
        waypoints={PLACES}
      />,
    );

    expect(screen.getByRole("row", { name: /Refuge/ }).textContent).not.toContain("2026");

    cleanup();

    mount(
      <ItineraryWaypointTable
        columns={["waypoint", "cutoff"]}
        formatCutoffAt={(instant) => instant.toISOString().slice(11, 16)}
        geojson={route}
        waypoints={PLACES}
      />,
    );

    expect(screen.getByRole("row", { name: /Refuge/ }).textContent).toContain("21:30");
  });

  test("renders a custom field through the format its author declared", () => {
    mount(
      <ItineraryWaypointTable
        columns={["waypoint", "properties"]}
        geojson={route}
        waypoints={[
          {
            details: {
              properties: [
                { format: "duration", key: "stop", label: "Stop", value: "3600" },
                { key: "note", label: "Note", value: "Bring cash" },
              ],
            },
            distance: 150,
            id: "a",
            name: "A",
          },
        ]}
      />,
    );

    const row = screen.getByRole("row", { name: /A/ }).textContent ?? "";

    // `3600` is a duration because the author said so. A renderer guessing from the digits
    // would be right two times in three.
    expect(row).toContain("1h");
    expect(row).toContain("Bring cash");
  });

  test("pins its cursor under an id no other element uses", () => {
    // FUNCTIONAL, not cosmetic: all three elements can sit over one map, and two sharing a
    // marker id would each move and remove the other's pin.
    expect(ITINERARY_WAYPOINT_TABLE_MARKER_ID).not.toBe(ITINERARY_SEGMENT_TABLE_MARKER_ID);
    expect(ITINERARY_WAYPOINT_TABLE_MARKER_ID).toBe("mtya-waypoint-table-cursor");
  });

  test("gives a loop's two passes two rows", () => {
    // A loop's start and finish at one meter, kept apart by construction rather than by tuning a
    // radius.
    const loop = line([
      [6, 45.0, 1000],
      [6, 45.002, 1200],
      [6, 45.004, 1000],
      [6, 45.002, 1200],
      [6, 45.0, 1000],
    ]);

    mount(
      <ItineraryWaypointTable
        geojson={loop}
        waypoints={[{ id: "cha", lngLat: [6, 45.0], name: "Chamonix" }]}
      />,
    );

    expect(screen.getAllByRole("rowheader", { name: /Chamonix/ }).length).toBeGreaterThanOrEqual(2);
  });

  test("renders nothing when every column is dropped", () => {
    const { container } = mount(
      <ItineraryWaypointTable columns={[]} geojson={route} waypoints={PLACES} />,
    );

    expect(container.firstChild).toBeNull();
  });

  test("states its empty case rather than an empty grid", () => {
    mount(<ItineraryWaypointTable geojson={route} waypoints={[]} />);

    expect(screen.queryByRole("table")).toBeNull();
    expect(document.querySelector(".mtya-table-empty")).toBeTruthy();
  });

  test("says the itinerary has no waypoints where it has none, in the table's own words", () => {
    mount(<ItineraryWaypointTable geojson={route} waypoints={[]} />);

    expect(document.querySelector(".mtya-table-empty")?.textContent).toBe(
      "This itinerary has no waypoints to state.",
    );
  });

  test("says no waypoint offers every service picked where the filter empties a table that has waypoints", () => {
    // Two services no single waypoint offers. The itinerary has waypoints, so the line is about
    // the filter and never about the itinerary.
    mount(
      <ItineraryWaypointTable
        filter={["water", "hot-meal"]}
        geojson={route}
        waypoints={[
          { details: { amenities: ["water"] }, distance: 150, id: "spring", name: "Spring" },
          { details: { amenities: ["hot-meal"] }, distance: 400, id: "hut", name: "Hut" },
        ]}
      />,
    );

    expect(screen.queryByRole("table")).toBeNull();
    expect(document.querySelector(".mtya-table-empty")?.textContent).toBe(
      "No waypoint offers every service you picked.",
    );
  });
});

describe("ItineraryWaypointTable reads a service by the name the itinerary gives it", () => {
  test("prints a service named after an inherited property as its own name", () => {
    // The services are an open list of wire strings. A bare index into the names would read
    // `constructor` off the prototype and hand the cell a function for a word.
    const seen: (readonly string[])[] = [];
    mount(
      <ItineraryWaypointTable
        geojson={route}
        onFilterChange={(next) => seen.push(next)}
        waypoints={[
          { details: { amenities: ["constructor", "water"] }, distance: 150, id: "a", name: "A" },
        ]}
      />,
    );

    expect(screen.getByRole("img", { name: "constructor, Water" })).toBeTruthy();

    const chips = screen.getByRole("list", { name: "Filter by service" });
    expect([...chips.querySelectorAll("button")].map((chip) => chip.textContent)).toEqual([
      "constructor",
      "Water",
    ]);
  });
});

describe("ItineraryWaypointTable orders its filter chips in the provider's locale", () => {
  /** The chips a provider in `locale` draws for two services it names `Zebra` and `Ärta`. */
  const chips = (locale: string): (string | null)[] => {
    render(
      <MountayaElementsProvider
        locale={locale}
        strings={{ amenities: { toilets: "Zebra", water: "Ärta" } }}
      >
        <ItineraryWaypointTable
          geojson={route}
          onFilterChange={() => undefined}
          waypoints={[
            { details: { amenities: ["water", "toilets"] }, distance: 150, id: "a", name: "A" },
          ]}
        />
      </MountayaElementsProvider>,
    );
    const names = [
      ...screen.getByRole("list", { name: "Filter by service" }).querySelectorAll("button"),
    ].map((chip) => chip.textContent);
    cleanup();

    return names;
  };

  test("sorts by the collation of the locale stated, not by the runtime's own", () => {
    // Swedish sorts `Ä` after `Z`, and most other locales sort it with `A`. The provider states
    // which reader the page is written for, and a server render has to agree with the browser.
    expect(chips("sv")).toEqual(["Zebra", "Ärta"]);
    expect(chips("de")).toEqual(["Ärta", "Zebra"]);
  });

  test.each([
    ["the POSIX spelling of a tag", "fr_CA"],
    ["a string that is no tag", "not a locale"],
  ])("draws its chips under %s, read as every formatter reads it", (_name, locale) => {
    // `Intl` refuses both with a `RangeError`, which a collation handed the provider's string
    // as it stands throws out of the table's render.
    expect(chips(locale)).toEqual(["Ärta", "Zebra"]);
  });
});

describe("the waypoint table's toolbar slot", () => {
  test.each([
    ["false", false],
    ["null", null],
  ] as const)("draws no strip for a slot handed %s and no filter", (_name, toolbar) => {
    mount(<ItineraryWaypointTable geojson={route} toolbar={toolbar} waypoints={PLACES} />);

    expect(document.querySelector(".mtya-table-toolbar")).toBeNull();
  });

  test("draws the strip for its chips, whatever the slot was handed", () => {
    mount(
      <ItineraryWaypointTable
        geojson={route}
        onFilterChange={() => undefined}
        toolbar={false}
        waypoints={PLACES}
      />,
    );

    expect(document.querySelector(".mtya-table-toolbar .mtya-table-chips")).not.toBeNull();
  });
});

describe("a host that keeps the hovered row", () => {
  /** Twenty places along the route, so a hover that rendered every row is told from one that did not. */
  const MANY_PLACES: readonly Waypoint[] = Array.from({ length: 20 }, (_, index) => ({
    distance: 20 + index * 30,
    id: `place-${index}`,
    name: `Place ${index}`,
  }));

  test("a hover re-renders the two rows whose answer changed, under a handler and columns written inline", () => {
    const Host = () => {
      const [hovered, setHovered] = useState<string | null>(null);

      return (
        <>
          <output data-testid="host-row">{hovered ?? ""}</output>
          <ItineraryWaypointTable
            columns={["waypoint", "profile", "distance"]}
            geojson={route}
            onHover={(row) => setHovered(row?.id ?? null)}
            waypoints={MANY_PLACES}
          />
        </>
      );
    };
    mount(<Host />);
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.length).toBeGreaterThanOrEqual(MANY_PLACES.length);

    sparklines.renders = 0;
    for (const row of rows) {
      fireEvent.pointerEnter(row);
    }

    // The control: the host heard the last row, so it rendered and handed new props each time.
    expect(screen.getByTestId("host-row").textContent).not.toBe("");
    expect(sparklines.renders).toBe(2 * rows.length - 1);
  });
});

describe("a keyboard reader in the waypoint table", () => {
  test("lights the row focus arrives in, and nothing once focus leaves the rows", () => {
    const onHover = vi.fn<(row: ItineraryWaypointRow | null) => void>();
    mount(
      <>
        <ItineraryWaypointTable geojson={route} onHover={onHover} waypoints={PLACES} />
        <button type="button">After the table</button>
      </>,
    );
    const hut = screen.getByRole("rowheader", { name: /Hut/ });

    fireEvent.focus(hut);
    expect(onHover).toHaveBeenLastCalledWith(expect.objectContaining({ id: "hut" }));
    expect(screen.getByRole("row", { name: /Hut/ }).hasAttribute("data-hovered")).toBe(true);

    fireEvent.blur(hut, { relatedTarget: screen.getByRole("button", { name: "After the table" }) });
    expect(onHover).toHaveBeenLastCalledWith(null);
  });

  test("keeps the light while focus moves from one row to the next", () => {
    const onHover = vi.fn<(row: ItineraryWaypointRow | null) => void>();
    mount(<ItineraryWaypointTable geojson={route} onHover={onHover} waypoints={PLACES} />);
    const hut = screen.getByRole("rowheader", { name: /Hut/ });
    const col = screen.getByRole("rowheader", { name: /Col/ });

    fireEvent.focus(hut);
    fireEvent.blur(hut, { relatedTarget: col });
    fireEvent.focus(col);

    expect(onHover.mock.calls.map(([row]) => row?.id ?? null)).toEqual(["hut", "col"]);
  });
});

describe("a waypoint table disabled while a row is lit", () => {
  test("lights no row, and lights the hovered one no more once enabled", () => {
    const lit = (): number =>
      document.querySelectorAll(".mtya-table-body .mtya-table-row[data-hovered]").length;
    const { rerender } = mount(<ItineraryWaypointTable geojson={route} waypoints={PLACES} />);
    fireEvent.pointerOver(
      document.querySelectorAll(".mtya-table-body .mtya-table-row")[0] as Element,
    );
    expect(lit()).toBe(1);

    rerender(
      <MountayaElementsProvider>
        <ItineraryWaypointTable disabled geojson={route} waypoints={PLACES} />
      </MountayaElementsProvider>,
    );

    expect(lit()).toBe(0);

    rerender(
      <MountayaElementsProvider>
        <ItineraryWaypointTable geojson={route} waypoints={PLACES} />
      </MountayaElementsProvider>,
    );

    expect(lit()).toBe(0);
  });

  test("tells the caller's onHover that no row is pointed at", () => {
    // A caller that took the hover over holds the last row it was told. The handlers that
    // would report the leave are gone with the disable, so the disable reports it.
    const seen: (string | null)[] = [];
    const onHover = (row: ItineraryWaypointRow | null) => {
      seen.push(row?.key ?? null);
    };
    const table = (disabled: boolean) => (
      <MountayaElementsProvider>
        <ItineraryWaypointTable
          disabled={disabled}
          geojson={route}
          onHover={onHover}
          waypoints={PLACES}
        />
      </MountayaElementsProvider>
    );
    const { rerender } = render(table(false));
    fireEvent.pointerOver(
      document.querySelectorAll(".mtya-table-body .mtya-table-row")[0] as Element,
    );

    rerender(table(true));

    expect(seen).toEqual([expect.any(String), null]);
  });

  test("says nothing to onHover for a disable that finds no row pointed at", () => {
    const onHover = vi.fn();
    const { rerender } = mount(
      <ItineraryWaypointTable geojson={route} onHover={onHover} waypoints={PLACES} />,
    );

    rerender(
      <MountayaElementsProvider>
        <ItineraryWaypointTable disabled geojson={route} onHover={onHover} waypoints={PLACES} />
      </MountayaElementsProvider>,
    );

    expect(onHover).not.toHaveBeenCalled();
  });
});

describe("ItineraryWaypointTable services without a glyph table", () => {
  /**
   * A provider that can draw nothing at all.
   *
   * Reaching the fallback by mounting the DEFAULT provider would rest on the premise that it
   * registers no `amenity-*` family: a fact about the bundled set rather than about this component,
   * and one that goes false the moment the default learns to draw amenities. At that point the test
   * passes only if the feature failed to ship. A test whose subject is
   * "what happens with no glyph table" has to BRING one, or it is testing whichever way the default
   * happens to be configured.
   */
  const drawsNothing: IconProvider = {
    has: () => false,
    markup: () => undefined,
    name: "empty",
    names: () => [],
    paint: "stroke",
    strokeWidth: 2,
    viewBox: 24,
  };

  const mountWithoutGlyphs = (node: React.ReactNode) =>
    render(<MountayaElementsProvider markerIcons={drawsNothing}>{node}</MountayaElementsProvider>);

  test("names each service rather than drawing an empty cell", () => {
    // `Glyph` draws nothing it cannot resolve. A cell reading "Water, Hot meal" is a complete
    // answer; an empty one over an itinerary that genuinely carries those services is a
    // rendering fault the host has no way to notice.
    mountWithoutGlyphs(
      <ItineraryWaypointTable
        columns={["waypoint", "amenities"]}
        geojson={route}
        waypoints={PLACES}
      />,
    );

    const row = screen.getByRole("row", { name: /Refuge/ });
    expect(row.textContent).toContain("Water");
    expect(row.textContent).toContain("Hot meal");
  });

  test("a place offering nothing still draws no services cell content", () => {
    // The fallback names what IS there; it does not invent a row of words for a place that
    // declared none.
    mountWithoutGlyphs(
      <ItineraryWaypointTable
        columns={["waypoint", "amenities"]}
        geojson={route}
        waypoints={PLACES}
      />,
    );

    const row = screen.getByRole("row", { name: /Col/ });
    expect(row.textContent).not.toContain("Water");
  });

  test("the bundled set draws the services, and the cell is still named for a reader", () => {
    // The other side of the same seam: with a provider that CAN draw them the words give way to
    // glyphs, and the accessible name moves nowhere. It is on the wrapper, not on the words, so a
    // screen reader hears "Water, Hot meal" either way. Without this case, deleting the aria-label
    // would redden nothing.
    mount(
      <ItineraryWaypointTable
        columns={["waypoint", "amenities"]}
        geojson={route}
        waypoints={PLACES}
      />,
    );

    const row = screen.getByRole("row", { name: /Refuge/ });
    const services = row.querySelector(".mtya-table-amenities");

    expect(services?.getAttribute("aria-label")).toContain("Water");
    expect(services?.querySelectorAll("svg").length).toBeGreaterThan(0);
    expect(row.querySelector(".mtya-table-amenity-word")).toBeNull();
  });
});
