// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Geometry } from "geojson";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";
import { ItineraryProfile } from "@mountaya/elements-react/elements";
import type { ItineraryWaypoint } from "@mountaya/elements/data";
import type { ElevationPoint } from "@mountaya/elements/profile";

import { elementTranslations } from "../../../test/studioLanguages.js";
import {
  PROFILE_DOT_EXPANDED_SIZE,
  PROFILE_DOT_SIZE,
  ProfileDot,
  type WaypointMark,
  WaypointMarkers,
} from "./WaypointMarkers.js";

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

/**
 * A climb due north: five vertices 0.001° apart, rising 100 m each step, so the route runs
 * about 445 m and every sample sits at a known height. The marks are placed against the
 * profile's own walk of this geometry rather than against a domain the test declares, which
 * is the point: a mark's position is the curve's, not a copy of it.
 */
const route: Geometry = {
  coordinates: [
    [6, 45.0, 1000],
    [6, 45.001, 1100],
    [6, 45.002, 1200],
    [6, 45.003, 1300],
    [6, 45.004, 1400],
  ],
  type: "LineString",
};

/**
 * The route as the one leg it is.
 *
 * The element draws the curve from the chain it is given, which is what the studio hands it:
 * a marks overlay asserted against a curve built any other way would be asserted against a
 * scale the studio never renders.
 */
const CHAIN = [{ geojson: route, id: "route" }];

/** Roughly the route's length in meters, so a mark can be placed at a known fraction. */
const ROUTE_METERS = 445;

/** waypoint builds a persisted waypoint with the given id, color, and name for the marks. */
const waypoint = (
  id: string,
  color: string | null,
  name: string | null = null,
  details: Partial<Pick<ItineraryWaypoint, "amenities" | "timing">> = {},
): ItineraryWaypoint => ({
  amenities: [],
  color,
  contact: null,
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  geojson: { coordinates: [6, 45], type: "Point" },
  icon: "map-pin",
  id,
  itinerary_id: "itin-1",
  media: null,
  mode: "point",
  name,
  position: 0,
  properties: null,
  revision: 1,
  timing: null,
  ...details,
});

/**
 * renderMarkers mounts the overlay as what it is: a child of the elevation element, placing
 * itself from the plot. Mounting it standalone against a fake plot would assert that the
 * component can do arithmetic; mounting it here asserts the thing that actually matters,
 * which is that a mark lands on the curve the element drew.
 */
const renderMarkers = (
  marks: WaypointMark[],
  waypoints: ItineraryWaypoint[],
  onWaypointSelect: (id: string) => void = vi.fn(),
  onHover: (point: ElevationPoint | null) => void = vi.fn(),
) =>
  render(
    <MountayaElementsProvider language="en" translations={elementTranslations}>
      <MantineProvider>
        <ItineraryProfile onHover={onHover} segments={CHAIN}>
          <WaypointMarkers
            marks={marks}
            onWaypointSelect={onWaypointSelect}
            waypoints={waypoints}
          />
        </ItineraryProfile>
      </MantineProvider>
    </MountayaElementsProvider>,
  );

/** Reads one percentage out of an inline style, so an assertion can carry a tolerance. */
const percent = (element: Element | null, property: string): number =>
  Number(new RegExp(`${property}:\\s*([\\d.]+)%`).exec(element?.getAttribute("style") ?? "")?.[1]);

/** dotEl returns the round dot (the only element with a 50% border radius). */
const dotEl = (container: HTMLElement): HTMLElement | null =>
  Array.from(container.querySelectorAll<HTMLElement>("div")).find(
    (el) => el.style.borderRadius === "50%",
  ) ?? null;

/**
 * dotWrappers returns each dot's positioned parent: the element that carries the placement,
 * where the dot itself carries only its size and colour. They are told apart by the centring
 * transform, which is what a wrapper is for.
 */
const dotWrappers = (container: HTMLElement): HTMLElement[] =>
  Array.from(container.querySelectorAll<HTMLElement>("div")).filter((el) =>
    el.getAttribute("style")?.includes("translate(-50%, -50%)"),
  );

/** dropLineEl returns the 2px-wide drop line. */
const dropLineEl = (container: HTMLElement): HTMLElement | null =>
  Array.from(container.querySelectorAll<HTMLElement>("div")).find(
    (el) => el.style.width === "2px",
  ) ?? null;

/** The mark's own hit column, told apart from the element's built-in pins by its label. */
const column = (name: string): HTMLElement => screen.getByRole("button", { name });

const withMarkers = (children: ReactNode) => (
  <MountayaElementsProvider language="en" translations={elementTranslations}>
    <MantineProvider>{children}</MantineProvider>
  </MountayaElementsProvider>
);

test("places the dot on the curve the element drew, not on a second scale", () => {
  // The trap this avoids: a dot's height taken as a pixel conversion against a y-ceiling the
  // chart is separately told about slides every mark off the line on any disagreement between
  // the two. Halfway along a route climbing 1000 m to 1400 m puts the mark near the middle
  // horizontally and above the midline vertically, asserted as ordering and bounds rather than
  // exact percentages, because the exact scale is the element's business.
  const { container } = renderMarkers(
    [{ distance: ROUTE_METERS / 2, waypointId: "wp-a" }],
    [waypoint("wp-a", "#e64980", "Summit")],
  );

  expect(percent(column("Summit"), "inset-inline-start")).toBeCloseTo(50, 0);

  const [wrapper] = dotWrappers(container);
  expect(percent(wrapper ?? null, "inset-block-start")).toBeGreaterThan(0);
  expect(percent(wrapper ?? null, "inset-block-start")).toBeLessThan(100);

  // And it carries the waypoint's color at the resting diameter.
  const dot = dotEl(container);
  expect(dot?.style.backgroundColor).toBe("#e64980");
  expect(dot?.style.width).toBe(`${PROFILE_DOT_SIZE}px`);
});

test("a mark at the start and one at the end sit at opposite ends of the plot", () => {
  renderMarkers(
    [
      { distance: 0, waypointId: "wp-a" },
      { distance: ROUTE_METERS, waypointId: "wp-b" },
    ],
    [waypoint("wp-a", "#e64980", "Start"), waypoint("wp-b", "#e64980", "Finish")],
  );

  expect(percent(column("Start"), "inset-inline-start")).toBe(0);
  expect(percent(column("Finish"), "inset-inline-start")).toBe(100);
});

test("a higher mark sits above a lower one", () => {
  // The direction of the vertical scale, stated once. y is a CSS offset from the top, so it
  // runs opposite to elevation: getting that backwards draws a route upside down and is
  // invisible on a symmetrical profile.
  const { container } = renderMarkers(
    [
      { distance: 0, waypointId: "wp-low" },
      { distance: ROUTE_METERS, waypointId: "wp-high" },
    ],
    [waypoint("wp-low", "#e64980", "Base"), waypoint("wp-high", "#e64980", "Summit")],
  );

  const wrappers = dotWrappers(container);
  const [low, high] = wrappers.map((wrapper) => percent(wrapper, "inset-block-start"));

  expect(wrappers).toHaveLength(2);
  expect(high).toBeLessThan(low as number);
});

test("drops a line from the dot down to the plot's baseline", () => {
  const { container } = renderMarkers(
    [{ distance: ROUTE_METERS / 2, waypointId: "wp-a" }],
    [waypoint("wp-a", "#e64980", "Summit")],
  );

  const dropLine = dropLineEl(container);
  const [wrapper] = dotWrappers(container);

  // It starts at the dot's own height and runs to the bottom of the plot, both expressed
  // against the same box the curve is drawn in, so no constant has to be kept in step.
  expect(percent(dropLine, "inset-block-start")).toBe(
    percent(wrapper ?? null, "inset-block-start"),
  );
  expect(dropLine?.style.insetBlockEnd).toBe("0");
});

test("falls back to the default color when a waypoint carries none", () => {
  const { container } = renderMarkers(
    [{ distance: 0, waypointId: "wp-a" }],
    [waypoint("wp-a", null)],
  );

  // DEFAULT_WAYPOINT_COLOR, as the literal hex: it is the tile builder's coalesce default
  // too, so the profile mark and the map marker for an uncoloured waypoint are one colour.
  // A comment naming the same constant against a DIFFERENT hex (#9c36b5) is how the two
  // drift unnoticed.
  expect(dotEl(container)?.style.backgroundColor).toBe("#3b82f6");
});

test("hovering a mark expands its dot and seats the waypoint glyph", () => {
  const { container } = renderMarkers(
    [{ distance: ROUTE_METERS / 2, waypointId: "wp-a" }],
    [waypoint("wp-a", "#e64980", "Summit")],
  );

  // At rest the dot is small and carries no glyph. Scoped INSIDE the dot, because the
  // element's own chart is an <svg> and a bare query would find that instead and pass here
  // while asserting nothing.
  expect(dotEl(container)?.style.width).toBe(`${PROFILE_DOT_SIZE}px`);
  expect(dotEl(container)?.querySelector("svg")).toBeNull();

  // Hovering the hit column expands the dot and renders the waypoint's icon.
  fireEvent.mouseEnter(column("Summit"));

  expect(dotEl(container)?.style.width).toBe(`${PROFILE_DOT_EXPANDED_SIZE}px`);
  expect(dotEl(container)?.querySelector("svg")).not.toBeNull();
});

test("hovering a named mark opens its name tooltip", async () => {
  renderMarkers(
    [{ distance: ROUTE_METERS / 2, waypointId: "wp-a" }],
    [waypoint("wp-a", "#e64980", "Summit")],
  );

  fireEvent.mouseEnter(column("Summit"));

  // The controlled tooltip opens on hover, surfacing the waypoint name (the portal copy is
  // in addition to the button's aria-label, so more than one node carries the text).
  const labels = await screen.findAllByText("Summit");
  expect(labels.length).toBeGreaterThan(0);
});

test("an unnamed waypoint's marker reads the icon-derived positional name", () => {
  // A one-tap-created point carries no user-set name; the marker resolves the same fallback
  // the sidenav shows ("Point #1") rather than rendering blank, so its hit column (and the
  // hover tooltip) name it.
  renderMarkers(
    [{ distance: ROUTE_METERS / 2, waypointId: "wp-a" }],
    [waypoint("wp-a", "#e64980")],
  );

  expect(column("Point #1")).toBeTruthy();
});

test("hovering a mark scrubs the profile's own cursor rather than opening a second one", () => {
  // The half that is easy to get wrong. A mark that tracked its own hover would leave the
  // element's cursor, the readout and the map's follow-marker all pointing somewhere else.
  const onHover = vi.fn();
  renderMarkers(
    [{ distance: ROUTE_METERS / 2, waypointId: "wp-a" }],
    [waypoint("wp-a", "#e64980", "Summit")],
    vi.fn(),
    onHover,
  );

  fireEvent.mouseEnter(column("Summit"));

  // Reported as the nearest sample on the curve, because the cursor is a point ON the curve:
  // a mark between two samples reads as the nearer of them, exactly as a scrub there would.
  expect(onHover).toHaveBeenCalledTimes(1);
  expect(onHover.mock.calls[0]?.[0]?.elevation).toBe(1200);
});

test("a keyboard focus on a mark discloses what a hover does", async () => {
  // A mark is a button the keyboard reaches. The name, the glyph and the profile's cursor at
  // the mark are disclosed to that reader by a focus the browser shows, as to the pointer.
  const onHover = vi.fn();
  const { container } = renderMarkers(
    [{ distance: ROUTE_METERS / 2, waypointId: "wp-a" }],
    [waypoint("wp-a", "#e64980", "Summit")],
    vi.fn(),
    onHover,
  );

  act(() => column("Summit").focus());

  expect(dotEl(container)?.style.width).toBe(`${PROFILE_DOT_EXPANDED_SIZE}px`);
  expect(onHover).toHaveBeenCalledTimes(1);
  expect((await screen.findByRole("tooltip")).textContent).toBe("Summit");

  act(() => column("Summit").blur());

  expect(dotEl(container)?.style.width).toBe(`${PROFILE_DOT_SIZE}px`);
  // A keyboard has no exit from the curve to clear the cursor, so the blur clears it.
  expect(onHover).toHaveBeenLastCalledWith(null);
});

test("a focus a pointer press leaves on a mark discloses nothing", () => {
  const onHover = vi.fn();
  const { container } = renderMarkers(
    [{ distance: ROUTE_METERS / 2, waypointId: "wp-a" }],
    [waypoint("wp-a", "#e64980", "Summit")],
    vi.fn(),
    onHover,
  );
  const mark = column("Summit");
  // The browser shows no focus for a press, which happy-dom answers yes for.
  const matches = mark.matches.bind(mark);
  vi.spyOn(mark, "matches").mockImplementation((selector) =>
    selector === ":focus-visible" ? false : matches(selector),
  );

  act(() => mark.focus());

  expect(dotEl(container)?.style.width).toBe(`${PROFILE_DOT_SIZE}px`);

  // Its blur leaves the cursor to the pointer, which may still stand over the curve.
  act(() => mark.blur());

  expect(onHover).not.toHaveBeenCalled();
});

test("clicking a mark frames its waypoint through the owner's callback", () => {
  const onWaypointSelect = vi.fn();
  renderMarkers(
    [{ distance: ROUTE_METERS / 2, waypointId: "wp-a" }],
    [waypoint("wp-a", "#e64980", "Summit")],
    onWaypointSelect,
  );

  fireEvent.click(column("Summit"));

  expect(onWaypointSelect).toHaveBeenCalledWith("wp-a");
});

test("marks one waypoint per close pass on a doubling-back route", () => {
  // The projection yields one mark per pass, and each has to be placed independently: a key
  // that folded only the waypoint id would collapse them into one.
  renderMarkers(
    [
      { distance: 0, waypointId: "wp-a" },
      { distance: ROUTE_METERS, waypointId: "wp-a" },
    ],
    [waypoint("wp-a", "#e64980", "Hut")],
  );

  expect(screen.getAllByRole("button", { name: "Hut" })).toHaveLength(2);
});

test("renders no markers when there are no marks", () => {
  render(
    withMarkers(
      <ItineraryProfile onHover={vi.fn()} segments={CHAIN}>
        <WaypointMarkers marks={[]} onWaypointSelect={vi.fn()} waypoints={[]} />
      </ItineraryProfile>,
    ),
  );

  // The component returns null, so no hit column is painted.
  expect(screen.queryByRole("button")).toBeNull();
});

test("draws no service glyphs on the curve, however many a place declares", () => {
  // This chart is a compact strip and several places can sit within a few percent of each
  // other on it, so badge rows would turn the top of the plot into a band of icons over the
  // curve they belong to. The services are read on the waypoint's own details card, which
  // this mark opens, not rationed to a few glyphs and a `+n` over the line.
  const { container } = renderMarkers(
    [{ distance: ROUTE_METERS / 2, waypointId: "wp-a" }],
    [
      waypoint("wp-a", "#e64980", "Refuge", {
        amenities: ["water", "hot-meal", "toilets", "accommodation", "wifi", "showers"],
      }),
    ],
  );

  expect(container.querySelector(".mtya-profile-amenity-stack")).toBeNull();
  expect(container.querySelectorAll(".mtya-profile-amenity")).toHaveLength(0);
  expect(container.querySelector(".mtya-profile-amenity-more")).toBeNull();

  // The mark itself is untouched: the dot, its drop line and its hit column all still stand.
  expect(column("Refuge")).toBeTruthy();
});

test("names the mark with the waypoint's name and nothing else", () => {
  // A label reciting the services and the cut-off is what a curve drawing both as `aria-hidden`
  // chrome forces: this is then the only channel that can announce them. Neither is
  // drawn, so the accessible name says exactly what the tooltip beside it says. What a
  // place declares is read on its details card, which this same button opens.
  renderMarkers(
    [{ distance: 0, waypointId: "wp-a" }],
    [
      waypoint("wp-a", "#e64980", "Refuge", {
        amenities: ["water", "hot-meal"],
        timing: { cutoff_at: new Date("2026-08-28T21:30:00Z") },
      }),
    ],
  );

  expect(column("Refuge")).toBeTruthy();
});

test("draws no cut-off on the curve", () => {
  // An ELEVATION profile states the line, where the places are on it, and which one you are
  // pointing at. A chip per place at the foot of the column would turn the baseline into a band
  // of times under the curve it annotates: on a strip this size, with places a few percent
  // apart, that is chrome rather than information.
  const withCutoff = renderMarkers(
    [{ distance: 0, waypointId: "wp-a" }],
    [
      waypoint("wp-a", "#e64980", "Gate", {
        timing: { cutoff_at: new Date("2026-08-28T21:30:00Z") },
      }),
    ],
  );

  expect(withCutoff.container.querySelector(".mtya-profile-cutoff-label")).toBeNull();
  expect(withCutoff.container.querySelector(".mtya-profile-cutoff-line")).toBeNull();
  // The mark itself still stands: this removes an annotation, not the waypoint.
  expect(column("Gate")).toBeTruthy();
});

test("a place whose only timing is a stop draws nothing extra either", () => {
  const { container } = renderMarkers(
    [{ distance: 0, waypointId: "wp-a" }],
    [waypoint("wp-a", "#e64980", "Hut", { timing: { stop_duration: 900 } })],
  );

  expect(container.querySelector(".mtya-profile-cutoff")).toBeNull();
  expect(column("Hut")).toBeTruthy();
});

/**
 * A glyph of no artwork, for the dot's own cases. The dot renders the component it is handed at
 * 60% of its diameter, and a named artwork would tie that geometry to a glyph table.
 */
const BareGlyph = ({ size }: { size?: number | string }) => <svg height={size} width={size} />;

test("the dot is a colored disk at the size it is given", () => {
  const { container } = render(
    <MantineProvider>
      <ProfileDot color="#e64980" size={PROFILE_DOT_EXPANDED_SIZE} />
    </MantineProvider>,
  );

  const dot = dotEl(container);
  expect(dot?.style.width).toBe(`${PROFILE_DOT_EXPANDED_SIZE}px`);
  expect(dot?.style.height).toBe(`${PROFILE_DOT_EXPANDED_SIZE}px`);
  expect(dot?.style.backgroundColor).toBe("#e64980");
});

test("the dot takes the resting size where none is given", () => {
  const { container } = render(
    <MantineProvider>
      <ProfileDot color="#e64980" />
    </MantineProvider>,
  );

  expect(dotEl(container)?.style.width).toBe(`${PROFILE_DOT_SIZE}px`);
});

test("the dot seats the glyph it is handed at 60% of its diameter", () => {
  const { container } = render(
    <MantineProvider>
      <ProfileDot color="#e64980" icon={BareGlyph} size={PROFILE_DOT_EXPANDED_SIZE} />
    </MantineProvider>,
  );

  const svg = container.querySelector("svg");
  expect(svg).not.toBeNull();
  expect(svg?.getAttribute("width")).toBe(String(Math.round(PROFILE_DOT_EXPANDED_SIZE * 0.6)));
});

test("the dot handed no icon draws no glyph", () => {
  const { container } = render(
    <MantineProvider>
      <ProfileDot color="#e64980" />
    </MantineProvider>,
  );

  expect(container.querySelector("svg")).toBeNull();
});
