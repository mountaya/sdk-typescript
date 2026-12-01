// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Feature, Geometry, Position } from "geojson";
import { type ComponentProps, type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import type { MarkerOptions, MountayaMap } from "@mountaya/elements";
import { frElementsStrings } from "@mountaya/elements/i18n/fr";
import {
  defaultUnits,
  formatAltitudeRange,
  type ItinerarySegmentInput,
  type ItinerarySegmentRow,
} from "@mountaya/elements/profile";

import { MountayaElementsProvider } from "../../headless/providers/MountayaElementsProvider.js";
import type { ItinerarySegmentTableColumn } from "../rules/itinerarySegmentTableColumns.js";
import {
  ITINERARY_SEGMENT_TABLE_MARKER_ID,
  ItinerarySegmentTable,
} from "./ItinerarySegmentTable.js";

/** The French a page imported, held at module scope as a host holds it. */
const french = { fr: frElementsStrings };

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

const STYLES = readFileSync(join(import.meta.dirname, "..", "..", "styles.css"), "utf8");

const line = (coordinates: Position[]): Geometry => ({ coordinates, type: "LineString" });

const COORDINATES: Position[] = [
  [6, 45.0, 1000],
  [6, 45.001, 1100],
  [6, 45.002, 1250],
  [6, 45.003, 1400],
  [6, 45.004, 1300],
  [6, 45.005, 1150],
  [6, 45.006, 1100],
];

/**
 * The same itinerary as three authored legs.
 *
 * Each leg repeats the previous leg's last position as its own first, which is how the API
 * stores a chain: the repeated vertex costs no distance, so the three spans tile the curve. A
 * fixture built any other way would let a boundary bug pass.
 */
const LEGS: readonly ItinerarySegmentInput[] = [
  { color: "#c92a2a", geojson: line(COORDINATES.slice(0, 3)), id: "climb", name: "Climb" },
  { geojson: line(COORDINATES.slice(2, 5)), id: "summit", name: "Summit" },
  { geojson: line(COORDINATES.slice(4)), id: "descent", name: "Descent" },
];

/**
 * A map stand-in exposing the parts of the façade the table drives, and the one it listens to.
 *
 * `hover` fires what the real façade emits when its own hit test finds one of our features, so
 * a test drives the map→row direction the way a pointer over the route would.
 */
const fakeMap = () => {
  const calls: string[] = [];
  const listeners = new Set<(payload: { features: readonly Feature[] }) => void>();

  const map = {
    addMarker: (marker: MarkerOptions) => calls.push(`add:${marker.id}`),
    clearEmphasis: () => calls.push("emphasis:clear"),
    editMarker: (id: string) => calls.push(`edit:${id}`),
    on: (event: string, handler: (payload: { features: readonly Feature[] }) => void) => {
      if (event !== "featurehover") {
        return () => undefined;
      }

      listeners.add(handler);

      return () => listeners.delete(handler);
    },
    removeMarker: (id: string) => calls.push(`remove:${id}`),
    setEmphasis: (feature: Feature | null) =>
      calls.push(`emphasis:${feature === null ? "none" : feature.geometry.type}`),
  };

  const hover = (features: readonly Feature[]) => {
    for (const listener of listeners) {
      listener({ features });
    }
  };

  return { calls, hover, map: map as unknown as MountayaMap };
};

/** A tile feature carrying the id a drawn itinerary's lines are keyed by. */
const segmentFeature = (id: string): Feature => ({
  geometry: { coordinates: [6, 45], type: "Point" },
  properties: { segment_id: id },
  type: "Feature",
});

const wrap = (children: ReactNode, map: MountayaMap | null = null) => (
  <MountayaElementsProvider map={map}>{children}</MountayaElementsProvider>
);

/**
 * The animation frames a case has asked for and not yet run.
 *
 * `useProfileMarker` coalesces its façade writes onto a frame, so a hover queues the write and
 * returns. The frame is a queue a case runs by hand and never the runtime's own: a real frame
 * arrives when the machine gets to it, and a suite that waits on one settles on real time.
 */
const queuedFrames = new Map<number, FrameRequestCallback>();
let nextFrame = 1;

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    const handle = nextFrame;
    nextFrame += 1;
    queuedFrames.set(handle, callback);

    return handle;
  });
  vi.stubGlobal("cancelAnimationFrame", (handle: number) => {
    queuedFrames.delete(handle);
  });
});

/**
 * Runs the frame the map pin is written on.
 *
 * Called even where the expectation is that NOTHING happened: an assertion made before the
 * frame would hold whether or not a write was sitting queued behind it.
 */
const frame = () =>
  act(() => {
    const due = [...queuedFrames.values()];
    queuedFrames.clear();

    for (const callback of due) {
      callback(0);
    }
  });

const headings = (): (string | null)[] =>
  [...document.querySelectorAll(".mtya-table-heading")].map((node) => node.textContent);

afterEach(() => {
  cleanup();
  queuedFrames.clear();
  vi.unstubAllGlobals();
});

describe("the rows", () => {
  test("draws one per authored leg, in chain order", () => {
    render(wrap(<ItinerarySegmentTable segments={LEGS} />));

    const names = [...document.querySelectorAll('[data-column="segment"] .mtya-table-value')].map(
      (node) => node.textContent,
    );
    expect(names).toEqual(["Climb", "Summit", "Descent"]);
  });

  test("tiles the curve: each leg's stretch starts where the last one ended", () => {
    // A guarantee a table of projected places cannot make: two places can project onto the same
    // meter (on a loop, the start and the finish always do), and their rows then overlap.
    render(wrap(<ItinerarySegmentTable segments={LEGS} />));

    const clips = [...document.querySelectorAll("clipPath rect")].map((node) => ({
      width: Number(node.getAttribute("width")),
      x: Number(node.getAttribute("x")),
    }));

    expect(clips).toHaveLength(3);
    expect(clips[0]?.x).toBe(0);
    for (let index = 1; index < clips.length; index += 1) {
      expect(clips[index]?.x).toBeCloseTo(
        (clips[index - 1]?.x ?? 0) + (clips[index - 1]?.width ?? 0),
        6,
      );
    }
  });

  test("states the leg's own figure over the running total", () => {
    render(wrap(<ItinerarySegmentTable segments={LEGS} />));

    const rows = document.querySelectorAll(".mtya-table-body .mtya-table-row");

    /** The total's figure with the word naming it stripped off. */
    const total = (row: Element | undefined): string | undefined => {
      const cell = row?.querySelector('[data-column="distance"] .mtya-table-secondary');
      const label = cell?.querySelector(".mtya-table-total-label")?.textContent ?? "";

      return cell?.textContent?.slice(label.length);
    };

    const first = rows[0]?.querySelector('[data-column="distance"] .mtya-table-primary');
    const second = rows[1]?.querySelector('[data-column="distance"] .mtya-table-primary');

    // The first leg's own IS the total so far, and the second's is strictly less than it.
    expect(first?.textContent).toBe(total(rows[0]));
    expect(second?.textContent).not.toBe(total(rows[1]));
  });

  test("names the running total, so two figures that coincide do not read as one", () => {
    // Unlabelled, the first row would print `34.4 km` over `34.4 km` with nothing saying they
    // answer different questions, which reads as a rendering fault.
    render(wrap(<ItinerarySegmentTable segments={LEGS} />));

    const total = document.querySelector(
      '[data-column="distance"] .mtya-table-secondary .mtya-table-total-label',
    );

    expect(total?.textContent).toBe("Total");
  });

  test("prefers the server's figure to the one the geometry implies", () => {
    // The whole reason a segment beats a projected place: these are computed server-side over the
    // full-resolution track, where the element reads a downsampled copy.
    render(
      wrap(
        <ItinerarySegmentTable
          segments={[
            { ...(LEGS[0] as ItinerarySegmentInput), metrics: { sectionDistance: 34_400 } },
            ...LEGS.slice(1),
          ]}
        />,
      ),
    );

    const first = document.querySelector('[data-column="distance"] .mtya-table-primary');
    expect(first?.textContent).toBe("34.4 km");
  });

  test("marks a climb and a loss with arrows rather than with signs", () => {
    render(wrap(<ItinerarySegmentTable segments={LEGS} />));

    const first = document.querySelector('[data-column="elevation"] .mtya-table-primary');
    const climbs = [...(first?.querySelectorAll(".mtya-table-climb") ?? [])];

    // Two figures, each named by its arrow's accessible label, and neither carrying a sign: a
    // minus under a downward arrow states the same thing twice, and a `+` on a gain says
    // nothing a reader of a roadbook did not already assume.
    expect(climbs.map((node) => node.querySelector("svg")?.getAttribute("aria-label"))).toEqual([
      "Climbed",
      "Lost",
    ]);
    expect(first?.textContent).not.toContain("+");
    expect(first?.textContent).not.toMatch(/[-−]/);
  });

  test("renders an absent metric as an empty cell, never as a zero", () => {
    // A 2D itinerary has no altitude band. Printing `0 m` would be a claim rather than an absence.
    render(
      wrap(
        <ItinerarySegmentTable
          columns={["segment", "altitude"]}
          segments={[
            {
              geojson: line([
                [6, 45.0],
                [6, 45.002],
              ]),
              id: "flat",
              name: "Flat",
            },
          ]}
        />,
      ),
    );

    expect(document.querySelector('[data-column="altitude"] .mtya-table-value')?.textContent).toBe(
      "",
    );
  });

  test("keys each row by the leg's own id, which a chain has once", () => {
    render(wrap(<ItinerarySegmentTable segments={LEGS} />));

    const keys = [...document.querySelectorAll(".mtya-table-body .mtya-table-row")].map((node) =>
      node.getAttribute("data-key"),
    );
    expect(keys).toEqual(["climb", "summit", "descent"]);
  });

  test("says so when the itinerary has no legs", () => {
    render(wrap(<ItinerarySegmentTable segments={[]} />));

    expect(document.querySelector(".mtya-table-empty")).not.toBeNull();
    expect(document.querySelector("table")).toBeNull();
  });
});

describe("legs stated as GeoJSON features", () => {
  // A parsed GPX track is a Feature holding a line, and `ItinerarySegmentInput.geojson` takes
  // one. The table walks the geometry the profile walks, so the same legs give both one curve.

  const feature = (geometry: Geometry): Feature => ({ geometry, properties: {}, type: "Feature" });

  const figures = (): (string | null)[] =>
    [
      ...document.querySelectorAll(
        '.mtya-table-body [data-column="distance"] .mtya-table-primary, .mtya-table-body [data-column="elevation"] .mtya-table-climb',
      ),
    ].map((node) => node.textContent);

  test("states the figures the same legs state as bare geometries", () => {
    render(wrap(<ItinerarySegmentTable segments={LEGS} />));
    const bare = figures();
    cleanup();

    render(
      wrap(
        <ItinerarySegmentTable
          segments={[
            { geojson: feature(line(COORDINATES.slice(0, 3))), id: "climb", name: "Climb" },
            { geojson: feature(line(COORDINATES.slice(2, 5))), id: "summit", name: "Summit" },
            { geojson: feature(line(COORDINATES.slice(4))), id: "descent", name: "Descent" },
          ]}
        />,
      ),
    );

    expect(bare.length).toBeGreaterThan(3);
    expect(bare.every((figure) => figure !== "0 km" && figure !== "")).toBe(true);
    expect(figures()).toEqual(bare);
  });

  test("walks a feature collection leg, line by line", () => {
    render(
      wrap(
        <ItinerarySegmentTable
          segments={[
            {
              geojson: {
                features: [
                  feature(line(COORDINATES.slice(0, 4))),
                  feature(line(COORDINATES.slice(3))),
                ],
                type: "FeatureCollection",
              },
              id: "all",
              name: "All of it",
            },
          ]}
        />,
      ),
    );

    expect(figures()[0]).toBe("0.7 km");
  });
});

describe("the columns", () => {
  test("carry the four defaults in order, and not the three that ship off", () => {
    // Altitude, duration and difficulty are empty on an itinerary that does not carry them, and
    // three blank columns read as a broken table where three absent ones read as a table about
    // distance and climb.
    render(wrap(<ItinerarySegmentTable segments={LEGS} />));

    expect(headings()).toEqual(["Segment", "Itinerary profile", "Distance", "Elevation"]);
  });

  test("carry the opt-in three when a caller lists them", () => {
    render(
      wrap(
        <ItinerarySegmentTable
          columns={["segment", "altitude", "duration", "difficulty"]}
          segments={LEGS}
        />,
      ),
    );

    expect(headings()).toEqual(["Segment", "Altitude", "Duration", "Difficulty"]);
  });

  test("states a duration and a difficulty the caller gave, and nothing where they did not", () => {
    render(
      wrap(
        <ItinerarySegmentTable
          columns={["duration", "difficulty"]}
          segments={[
            {
              ...(LEGS[0] as ItinerarySegmentInput),
              metrics: { difficulty: "T3", duration: 5400 },
            },
            LEGS[1] as ItinerarySegmentInput,
          ]}
        />,
      ),
    );

    const cells = (column: string) =>
      [...document.querySelectorAll(`[data-column="${column}"] .mtya-table-value`)].map(
        (node) => node.textContent,
      );

    expect(cells("duration")[0]).toContain("1");
    expect(cells("duration")[1]).toBe("");
    expect(cells("difficulty")).toEqual(["T3", ""]);
  });

  test("states an altitude band, not one elevation", () => {
    render(wrap(<ItinerarySegmentTable columns={["altitude"]} segments={LEGS} />));

    const band = document.querySelector('[data-column="altitude"] .mtya-table-value')?.textContent;
    expect(band).toMatch(/–/);
  });

  test("states the band as the locale writes a range, with the unit once", () => {
    // The first leg climbs from 1,000 m to 1,250 m.
    render(wrap(<ItinerarySegmentTable columns={["altitude"]} segments={LEGS} />));

    expect(document.querySelector('[data-column="altitude"] .mtya-table-value')?.textContent).toBe(
      formatAltitudeRange(1000, 1250, defaultUnits),
    );
  });

  test("a table given no units writes its figures in the provider's locale", () => {
    render(
      <MountayaElementsProvider language="fr" translations={french}>
        <ItinerarySegmentTable columns={["altitude"]} segments={LEGS} />
      </MountayaElementsProvider>,
    );

    expect(document.querySelector('[data-column="altitude"] .mtya-table-value')?.textContent).toBe(
      formatAltitudeRange(1000, 1250, { ...defaultUnits, language: "fr" }),
    );
  });

  test("render exactly what a caller lists, in that order", () => {
    render(wrap(<ItinerarySegmentTable columns={["distance", "segment"]} segments={LEGS} />));

    expect(headings()).toEqual(["Distance", "Segment"]);
  });

  test("drop the table entirely for an empty list", () => {
    render(wrap(<ItinerarySegmentTable columns={[]} segments={LEGS} />));

    expect(document.querySelector(".mtya-table")).toBeNull();
  });

  test("interleave a caller's column between two of ours", () => {
    // The point of one ordered list rather than ours-then-theirs.
    render(
      wrap(
        <ItinerarySegmentTable
          columns={[
            "segment",
            { cell: (row) => `cut ${row.id}`, header: "Cut-off time", id: "cutoff" },
            "distance",
          ]}
          segments={LEGS}
        />,
      ),
    );

    expect(headings()).toEqual(["Segment", "Cut-off time", "Distance"]);
    expect(document.querySelector('[data-column="cutoff"] .mtya-table-value')?.textContent).toBe(
      "cut climb",
    );
  });

  test("hand a custom cell the units the built-in cells are drawing in", () => {
    // A column stating a pace in km/h beside a distance in miles is one table contradicting
    // itself, so the units reach the callback rather than being the caller's to guess.
    // Typed through the column's own `cell` signature, so the mock records BOTH arguments. A
    // bare `vi.fn(() => "x")` records a zero-length tuple, and the assertion below then reads a
    // slot the type says cannot exist.
    const cell = vi.fn<ItinerarySegmentTableColumn["cell"]>(() => "x");
    render(
      wrap(
        <ItinerarySegmentTable
          columns={[{ cell, header: "Custom", id: "c" }]}
          segments={LEGS}
          units={{
            language: "en",
            length: "imperial",
            pace: "per-time",
            slope: "degrees",
            temperature: "celsius",
          }}
        />,
      ),
    );

    expect(cell.mock.calls[0]?.[1]).toMatchObject({ length: "imperial" });
  });

  test("keeps the row header wherever the caller puts the name column", () => {
    render(wrap(<ItinerarySegmentTable columns={["distance", "segment"]} segments={LEGS} />));

    const cell = document.querySelector('.mtya-table-body [data-column="segment"]');
    expect(cell?.tagName).toBe("TH");
    expect(cell?.getAttribute("scope")).toBe("row");
  });
});

describe("accessibility", () => {
  test("writes every role out, so the card layout keeps its accessible tree", () => {
    // The load-bearing decision. `display: block` on a table's elements DROPS their implicit roles
    // in every engine, so the narrow layout (which is `display: block` and nothing else) would
    // otherwise ship an accessibility tree of anonymous boxes.
    render(wrap(<ItinerarySegmentTable segments={LEGS} />));

    expect(document.querySelector('table[role="table"]')).not.toBeNull();
    expect(document.querySelectorAll('[role="rowgroup"]').length).toBe(2);
    // One heading row plus three legs; four default columns, of which the name is the header.
    expect(document.querySelectorAll('[role="row"]').length).toBe(4);
    expect(document.querySelectorAll('[role="columnheader"]').length).toBe(4);
    expect(document.querySelectorAll('[role="rowheader"]').length).toBe(3);
    expect(document.querySelectorAll('[role="cell"]').length).toBe(9);
  });

  test("puts a hidden label beside every value, as a real element", () => {
    // Not `::before { content: attr() }`: generated content is inconsistently exposed, and where
    // it IS exposed the column-header association announces the heading twice.
    render(wrap(<ItinerarySegmentTable segments={LEGS} />));

    const labels = [...document.querySelectorAll(".mtya-table-label")];
    expect(labels.length).toBe(12);
    for (const label of labels) {
      expect(label.getAttribute("aria-hidden")).toBe("true");
    }
  });

  test("names the table once, and wraps it in no second landmark", () => {
    // Diverging from the profile's `<section aria-label>` deliberately: a table is already
    // navigable, and a named region around a named table is a second door onto one room.
    render(wrap(<ItinerarySegmentTable segments={LEGS} />));

    expect(screen.getByRole("table").getAttribute("aria-label")).toBe("Itinerary table");
    expect(document.querySelector("section")).toBeNull();
    expect(document.querySelector("caption")).toBeNull();
  });

  test("leaves the names as text until there is something to press", () => {
    // Inverting the profile's "always a button, disabled when inert", and the inversion is the
    // point: a pin's only accessible name is its `aria-label`, a cell's is its visible text.
    const { rerender } = render(wrap(<ItinerarySegmentTable segments={LEGS} />));
    expect(document.querySelectorAll("button")).toHaveLength(0);

    rerender(wrap(<ItinerarySegmentTable onSegmentClick={vi.fn()} segments={LEGS} />));
    expect(document.querySelectorAll("button")).toHaveLength(3);
  });

  test("reports the leg's own id, which for a collapsed group is the group's", () => {
    // A row stands for the run, so pressing it means the run, never one member of it.
    const onSegmentClick = vi.fn();
    render(
      wrap(
        <ItinerarySegmentTable
          onSegmentClick={onSegmentClick}
          segments={[{ ...(LEGS[0] as ItinerarySegmentInput), id: "group:col", name: "The col" }]}
        />,
      ),
    );

    fireEvent.click(document.querySelectorAll("button")[0] as Element);
    expect(onSegmentClick).toHaveBeenCalledWith("group:col");
  });
});

describe("the map seam", () => {
  test("drives the map on a hover when no handler takes over", async () => {
    const { calls, map } = fakeMap();
    render(wrap(<ItinerarySegmentTable segments={LEGS} />, map));

    fireEvent.pointerOver(
      document.querySelectorAll(".mtya-table-body .mtya-table-row")[0] as Element,
    );
    await frame();

    expect(calls.some((call) => call.startsWith(`add:${ITINERARY_SEGMENT_TABLE_MARKER_ID}`))).toBe(
      true,
    );
  });

  test("suppresses that entirely the moment onHover is set", async () => {
    // The same one line the profile uses: set, the element is presentational and lives with no
    // map at all.
    const { calls, map } = fakeMap();
    const onHover = vi.fn();
    render(wrap(<ItinerarySegmentTable onHover={onHover} segments={LEGS} />, map));

    fireEvent.pointerOver(
      document.querySelectorAll(".mtya-table-body .mtya-table-row")[0] as Element,
    );
    await frame();

    expect(onHover).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([]);
  });

  test("lights the row a host's map says its cursor entered", () => {
    render(wrap(<ItinerarySegmentTable highlighted="summit" segments={LEGS} />));

    const rows = [...document.querySelectorAll(".mtya-table-body .mtya-table-row")];
    expect(rows[0]?.hasAttribute("data-hovered")).toBe(false);
    expect(rows[1]?.hasAttribute("data-hovered")).toBe(true);
  });

  test("lights the leg on the map, not only its end", async () => {
    // The pin says WHERE the leg ends; the lit stretch says which leg it is. On an itinerary
    // whose legs are twenty kilometers each, the pin alone answers a question nobody asked.
    const { calls, map } = fakeMap();
    render(wrap(<ItinerarySegmentTable segments={LEGS} />, map));

    fireEvent.pointerOver(
      document.querySelectorAll(".mtya-table-body .mtya-table-row")[0] as Element,
    );
    await frame();

    expect(calls).toContain("emphasis:LineString");
  });

  test("follows the map's own cursor with no prop at all", () => {
    // The inbound half: a reader tracing the route with their pointer gets an answer from the table
    // beside it.
    const { hover, map } = fakeMap();
    render(wrap(<ItinerarySegmentTable segments={LEGS} />, map));

    act(() => hover([segmentFeature("descent")]));

    const rows = [...document.querySelectorAll(".mtya-table-body .mtya-table-row")];
    expect(rows[2]?.hasAttribute("data-hovered")).toBe(true);

    // And lets go when the pointer leaves the route, rather than stranding a lit row.
    act(() => hover([]));
    expect(
      [...document.querySelectorAll(".mtya-table-body .mtya-table-row")].some((row) =>
        row.hasAttribute("data-hovered"),
      ),
    ).toBe(false);
  });

  test("stops listening the moment a caller states highlighted", () => {
    // Controlled, not additive: a host driving the highlight itself has answered the question,
    // and a map hover arriving underneath would overrule them.
    const { hover, map } = fakeMap();
    render(wrap(<ItinerarySegmentTable highlighted="climb" segments={LEGS} />, map));

    act(() => hover([segmentFeature("descent")]));

    const rows = [...document.querySelectorAll(".mtya-table-body .mtya-table-row")];
    expect(rows[0]?.hasAttribute("data-hovered")).toBe(true);
    expect(rows[2]?.hasAttribute("data-hovered")).toBe(false);
  });

  test("lights a collapsed group when the map names one of its members", () => {
    // A group is ONE row under a synthetic id, and the tiles carry its members' own ids, so a row
    // matched on `id` alone never lights on exactly the itineraries that most need it.
    const { hover, map } = fakeMap();
    render(
      wrap(
        <ItinerarySegmentTable
          segments={[
            { ...(LEGS[0] as ItinerarySegmentInput), id: "group:1", memberIds: ["a", "b"] },
            ...LEGS.slice(1),
          ]}
        />,
        map,
      ),
    );

    act(() => hover([segmentFeature("b")]));

    expect(
      document
        .querySelectorAll(".mtya-table-body .mtya-table-row")[0]
        ?.hasAttribute("data-hovered"),
    ).toBe(true);
  });

  test("does nothing at all when disabled", async () => {
    const { calls, map } = fakeMap();
    const onHover = vi.fn();
    render(wrap(<ItinerarySegmentTable disabled onHover={onHover} segments={LEGS} />, map));

    fireEvent.pointerOver(
      document.querySelectorAll(".mtya-table-body .mtya-table-row")[0] as Element,
    );
    await frame();

    expect(onHover).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
});

describe("a row lit from the map is scrolled into view", () => {
  // A row lit from the map may be out of sight in a table that scrolls. What scrolls is the
  // nearest scrolling ancestor and nothing above it: `Element.scrollIntoView` scrolls every
  // ancestor, the page included, so a pointer tracing the route on a map above the fold would
  // have the page scrolled away from under it.

  /** A box at a vertical position, as the browser would measure it. */
  const boxAt = (top: number, height: number): DOMRect => new DOMRect(0, top, 0, height);

  /**
   * States a panel's box and the height of what it holds.
   *
   * happy-dom lays nothing out and reports zero for `clientHeight` and `scrollHeight` alike,
   * and a panel that holds no more than its own height is one the row passes over.
   */
  const holding = (panel: HTMLElement, box: DOMRect, contentHeight: number): void => {
    panel.getBoundingClientRect = () => box;
    Object.defineProperties(panel, {
      clientHeight: { value: box.height },
      scrollHeight: { value: contentHeight },
    });
  };

  const rowOf = (id: string): HTMLElement =>
    document.querySelector(`.mtya-table-body .mtya-table-row[data-key="${id}"]`) as HTMLElement;

  test("calls no scrollIntoView, so the page stays where the reader put it", () => {
    const scrolled = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrolled;
    try {
      const { hover, map } = fakeMap();
      render(wrap(<ItinerarySegmentTable segments={LEGS} />, map));

      act(() => hover([segmentFeature("summit")]));

      expect(rowOf("summit").hasAttribute("data-hovered")).toBe(true);
      expect(scrolled).not.toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  test("scrolls the panel the table sits in, by what brings the row into it", () => {
    const { hover, map } = fakeMap();
    render(
      wrap(
        <div data-testid="panel" style={{ overflowY: "auto" }}>
          <ItinerarySegmentTable segments={LEGS} />
        </div>,
        map,
      ),
    );
    const panel = screen.getByTestId("panel");
    const scrolledBy = vi.fn();
    panel.scrollBy = scrolledBy;
    holding(panel, boxAt(100, 200), 600);
    rowOf("descent").getBoundingClientRect = () => boxAt(340, 40);
    rowOf("climb").getBoundingClientRect = () => boxAt(60, 40);
    rowOf("summit").getBoundingClientRect = () => boxAt(150, 40);

    // Below the panel's box: scrolled down by what is missing.
    act(() => hover([segmentFeature("descent")]));
    expect(scrolledBy).toHaveBeenLastCalledWith({ behavior: "smooth", top: 80 });

    // Above it: scrolled up to the row's top.
    act(() => hover([segmentFeature("climb")]));
    expect(scrolledBy).toHaveBeenLastCalledWith({ behavior: "smooth", top: -40 });

    // Already in view: left where it is.
    act(() => hover([segmentFeature("summit")]));
    expect(scrolledBy).toHaveBeenCalledTimes(2);
  });

  test("jumps where the reader asked for less motion", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce") }));
    const { hover, map } = fakeMap();
    render(
      wrap(
        <div data-testid="panel" style={{ overflowY: "scroll" }}>
          <ItinerarySegmentTable segments={LEGS} />
        </div>,
        map,
      ),
    );
    const panel = screen.getByTestId("panel");
    const scrolledBy = vi.fn();
    panel.scrollBy = scrolledBy;
    holding(panel, boxAt(0, 100), 300);
    rowOf("descent").getBoundingClientRect = () => boxAt(120, 40);

    act(() => hover([segmentFeature("descent")]));

    expect(scrolledBy).toHaveBeenCalledWith({ behavior: "auto", top: 60 });
  });
});

describe("a keyboard reader", () => {
  test("lights the row whose name takes focus, and nothing once focus leaves the rows", () => {
    const onHover = vi.fn<(row: ItinerarySegmentRow | null) => void>();
    render(
      wrap(
        <>
          <ItinerarySegmentTable onHover={onHover} onSegmentClick={vi.fn()} segments={LEGS} />
          <button type="button">After the table</button>
        </>,
      ),
    );

    fireEvent.focus(screen.getByRole("button", { name: "Summit" }));
    expect(onHover).toHaveBeenLastCalledWith(expect.objectContaining({ id: "summit" }));
    expect(screen.getByRole("row", { name: /Summit/ }).hasAttribute("data-hovered")).toBe(true);

    fireEvent.blur(screen.getByRole("button", { name: "Summit" }), {
      relatedTarget: screen.getByRole("button", { name: "After the table" }),
    });
    expect(onHover).toHaveBeenLastCalledWith(null);
  });

  test("keeps the light while focus moves from one row to the next", () => {
    const onHover = vi.fn<(row: ItinerarySegmentRow | null) => void>();
    render(
      wrap(<ItinerarySegmentTable onHover={onHover} onSegmentClick={vi.fn()} segments={LEGS} />),
    );

    const summit = screen.getByRole("button", { name: "Summit" });
    const descent = screen.getByRole("button", { name: "Descent" });
    fireEvent.focus(summit);
    fireEvent.blur(summit, { relatedTarget: descent });
    fireEvent.focus(descent);

    expect(onHover.mock.calls.map(([row]) => row?.id ?? null)).toEqual(["summit", "descent"]);
  });
});

describe("a host that keeps the hovered row", () => {
  /** Twenty legs of one route, so a hover that re-rendered every row is told from one that did not. */
  const MANY_LEGS: readonly ItinerarySegmentInput[] = Array.from({ length: 20 }, (_, index) => ({
    geojson: line([
      [6, 45 + index * 0.001, 1000 + index * 10],
      [6, 45 + (index + 1) * 0.001, 1010 + index * 10],
    ]),
    id: `leg-${index}`,
    name: `Leg ${index}`,
  }));

  test("a hover re-renders the two rows whose answer changed, under handlers written inline", () => {
    const Host = () => {
      const [hovered, setHovered] = useState<string | null>(null);
      const [pressed, setPressed] = useState<string | null>(null);

      return (
        <>
          <output data-testid="host-row">{`${hovered ?? ""}|${pressed ?? ""}`}</output>
          <ItinerarySegmentTable
            onHover={(row) => setHovered(row?.id ?? null)}
            onSegmentClick={(id) => setPressed(id)}
            segments={MANY_LEGS}
          />
        </>
      );
    };
    render(wrap(<Host />));
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(MANY_LEGS.length);

    sparklines.renders = 0;
    for (const row of rows) {
      fireEvent.pointerEnter(row);
    }

    // The control: the host heard every row, so it rendered and handed new handlers each time.
    expect(screen.getByTestId("host-row").textContent).toBe("leg-19|");
    // The first hover lights one row, every later one lights one and darkens one.
    expect(sparklines.renders).toBe(2 * MANY_LEGS.length - 1);

    // The latest handler is the one a press reaches.
    fireEvent.click(screen.getByRole("button", { name: "Leg 3" }));
    expect(screen.getByTestId("host-row").textContent).toBe("leg-19|leg-3");
  });
});

describe("the toolbar slot", () => {
  test.each([
    ["false", false],
    ["null", null],
    ["undefined", undefined],
  ] as const)("draws no strip for a slot handed %s", (_name, toolbar) => {
    // A slot filled by a condition hands `false` when the condition fails. React draws nothing
    // for it, and a strip mounted around that nothing is an empty band above the table.
    render(wrap(<ItinerarySegmentTable segments={LEGS} toolbar={toolbar} />));

    expect(document.querySelector(".mtya-table-toolbar")).toBeNull();
  });

  test("draws the strip for a slot that holds something", () => {
    render(
      wrap(
        <ItinerarySegmentTable segments={LEGS} toolbar={<button type="button">Export</button>} />,
      ),
    );

    expect(document.querySelector(".mtya-table-toolbar button")).not.toBeNull();
  });
});

describe("a table disabled while a row is lit", () => {
  const litRows = (): number =>
    document.querySelectorAll(".mtya-table-body .mtya-table-row[data-hovered]").length;

  test("lights no row, hovered or stated, and lights the hovered one no more once enabled", () => {
    const { rerender } = render(wrap(<ItinerarySegmentTable segments={LEGS} />));
    fireEvent.pointerOver(
      document.querySelectorAll(".mtya-table-body .mtya-table-row")[0] as Element,
    );
    expect(litRows()).toBe(1);

    rerender(wrap(<ItinerarySegmentTable disabled highlighted="summit" segments={LEGS} />));

    expect(litRows()).toBe(0);

    rerender(wrap(<ItinerarySegmentTable segments={LEGS} />));

    expect(litRows()).toBe(0);
  });

  test("tells the caller's onHover that no row is pointed at", () => {
    // A caller that took the hover over holds the last row it was told. The handlers that
    // would report the leave are gone with the disable, so the disable reports it.
    const seen: (string | null)[] = [];
    const onHover = (row: ItinerarySegmentRow | null) => {
      seen.push(row?.key ?? null);
    };
    const { rerender } = render(wrap(<ItinerarySegmentTable onHover={onHover} segments={LEGS} />));
    fireEvent.pointerOver(
      document.querySelectorAll(".mtya-table-body .mtya-table-row")[0] as Element,
    );

    rerender(wrap(<ItinerarySegmentTable disabled onHover={onHover} segments={LEGS} />));

    expect(seen).toEqual([expect.any(String), null]);
  });

  test("says nothing to onHover for a disable that finds no row pointed at", () => {
    const onHover = vi.fn();
    const { rerender } = render(wrap(<ItinerarySegmentTable onHover={onHover} segments={LEGS} />));

    rerender(wrap(<ItinerarySegmentTable disabled onHover={onHover} segments={LEGS} />));

    expect(onHover).not.toHaveBeenCalled();
  });
});

describe("the section sparkline", () => {
  test("draws the SAME curve in every row, and moves only the clip", () => {
    // The column's entire value: twenty curves each scaled to themselves say nothing a reader
    // can compare, where one shape with a moving highlight reads as a position at a glance.
    render(wrap(<ItinerarySegmentTable segments={LEGS} />));

    const lines = [...document.querySelectorAll(".mtya-table-spark-line")].map((node) =>
      node.getAttribute("points"),
    );
    expect(lines).toHaveLength(3);
    expect(new Set(lines).size).toBe(1);
    expect(lines[0]).not.toBe("");

    const clips = [...document.querySelectorAll("clipPath rect")].map((node) => ({
      width: Number(node.getAttribute("width")),
      x: Number(node.getAttribute("x")),
    }));
    expect(clips[0]?.x).toBe(0);
    expect(clips[1]?.x).toBeGreaterThan(0);
    expect(clips[0]?.width).toBeGreaterThan(0);
  });

  test("gives two tables on one page different clip ids", () => {
    // A cross-`<svg>` `url(#id)` resolves only within one document and breaks under a
    // `<base href>`, which an embedded element cannot rule out.
    render(
      wrap(
        <>
          <ItinerarySegmentTable segments={LEGS} />
          <ItinerarySegmentTable segments={LEGS} />
        </>,
      ),
    );

    const ids = [...document.querySelectorAll("clipPath")].map((node) => node.getAttribute("id"));
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("the narrow layout", () => {
  test("switches on the element's OWN width, through a container query", () => {
    // An embeddable element does not know the viewport it lands in: a table in a 360px sidebar
    // on a 27-inch monitor is exactly the case a viewport query gets wrong, while passing.
    expect(STYLES).toContain("container-type: inline-size");
    expect(STYLES).toContain("@container mtya-table (max-width: 44rem)");
  });

  test("never queries the container it declares, which cannot match", () => {
    const block = STYLES.slice(STYLES.indexOf("@container mtya-table"));
    const body = block.slice(0, block.indexOf("\n}"));

    expect(body).not.toMatch(/^\s*\.mtya-table\s*[,{]/m);
  });
});
