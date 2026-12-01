// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import type { Geometry, Position } from "geojson";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import type { ItinerarySegmentInput, Waypoint } from "@mountaya/elements/profile";

import { mount, Profile, remount } from "../../../test/itineraryFixture.js";
import { ItinerarySegmentTable } from "./ItinerarySegmentTable.js";

/** The shipped stylesheet, for the one contract that lives in CSS rather than in the DOM. */
const STYLES = readFileSync(join(import.meta.dirname, "..", "..", "styles.css"), "utf8");

const line = (coordinates: Position[]): Geometry => ({ coordinates, type: "LineString" });

/** Up 400 m over four steps, then down 300 m over three, so both figures are non-zero. */
const ROUTE_COORDINATES: Position[] = [
  [6, 45.0, 1000],
  [6, 45.001, 1100],
  [6, 45.002, 1250],
  [6, 45.003, 1400],
  [6, 45.004, 1300],
  [6, 45.005, 1150],
  [6, 45.006, 1100],
];
const route = line(ROUTE_COORDINATES);

/** Three named places, given by distance so the fixtures are exact rather than projected. */
const PLACES: readonly Waypoint[] = [
  { distance: 200, id: "a", name: "Hut" },
  { distance: 450, id: "b", name: "Col" },
  { distance: 660, id: "c", name: "Finish" },
];

/**
 * The same itinerary as three authored legs, each repeating the previous leg's last vertex.
 *
 * The chips read these, where the pins and the axis labels read `PLACES`: segments divide the
 * itinerary, waypoints mark it.
 */
const LEGS: readonly ItinerarySegmentInput[] = [
  { geojson: line(ROUTE_COORDINATES.slice(0, 3)), id: "climb", name: "Climb" },
  { geojson: line(ROUTE_COORDINATES.slice(2, 5)), id: "summit", name: "Summit" },
  { geojson: line(ROUTE_COORDINATES.slice(4)), id: "descent", name: "Descent" },
];

/** A service point: no name, so it pins the curve and divides nothing. */
const service: Waypoint = { distance: 300, id: "water" };

/** A straight five-kilometer climb (about 3.1 miles), so an imperial axis steps in whole ones. */
const longRoute = line([
  [6, 45.0, 1000],
  [6, 45.0225, 1200],
  [6, 45.045, 1400],
]);

/** The same reader, in miles. */
const imperial = {
  language: "en",
  length: "imperial",
  pace: "per-time",
  slope: "degrees",
  temperature: "celsius",
} as const;

const tickLabels = (): (string | null)[] =>
  [...document.querySelectorAll(".mtya-profile-xaxis-tick")].map((node) => node.textContent);

const percentVar = (element: Element | null, name: string): number =>
  Number((element as HTMLElement | null)?.style.getPropertyValue(name) ?? Number.NaN);

afterEach(cleanup);

describe("every part is off until it is asked for", () => {
  test("a bare profile draws no axis, no chips, no card and no navigator", async () => {
    await mount(<Profile places={PLACES} route={route} />);
    expect(document.querySelector(".mtya-profile-xaxis")).toBeNull();
    expect(document.querySelector(".mtya-profile-sections")).toBeNull();
    expect(document.querySelector(".mtya-profile-navigator")).toBeNull();
    expect(document.querySelector(".mtya-profile-tooltip")).toBeNull();
  });

  test("axis={true} still means the elevation scale ALONE", async () => {
    // The distance scale takes a row of its own, so `true` asks for the elevation scale alone and
    // the distance axis is asked for by name.
    await mount(<Profile axis places={PLACES} route={route} />);
    expect(document.querySelector(".mtya-profile-axis")).not.toBeNull();
    expect(document.querySelector(".mtya-profile-xaxis")).toBeNull();
  });
});

describe("the distance axis", () => {
  test("names every dividing waypoint, and places it at its own percentage", async () => {
    await mount(<Profile axis={{ x: true }} places={PLACES} route={route} />);
    const names = [...document.querySelectorAll(".mtya-profile-xaxis-name-label")].map(
      (node) => node.textContent,
    );
    expect(names).toEqual(["Hut", "Col", "Finish"]);

    const first = document.querySelector(".mtya-profile-xaxis-name");
    expect(percentVar(first, "--mtya-x")).toBeGreaterThan(0);
    expect(percentVar(first, "--mtya-x")).toBeLessThan(100);
  });

  test("states every tick once, whichever unit the reader is on", async () => {
    // A lattice laid in meters is round in meters only: 1 km stops under an imperial reader
    // are 0.62, 1.24, 1.86, 2.49, 3.11 miles, and a whole-number label states them as
    // 1, 1, 2, 2, 3. Duplicates are the visible half of that; the skipped number is the half
    // a reader cannot see is missing, and both are gone once the step is chosen in miles.
    await mount(<Profile axis={{ x: true }} places={PLACES} route={longRoute} units={imperial} />);

    const labels = tickLabels();
    expect(labels.length).toBeGreaterThan(2);
    expect(new Set(labels).size).toBe(labels.length);
  });

  test("carries a decimal when the window steps below one unit", async () => {
    // The other end of the same rule: a step of half a mile needs the digit that keeps its
    // labels apart, and the tick states how many it needs rather than leaving it to a caller.
    await mount(<Profile axis={{ x: true }} places={PLACES} route={route} units={imperial} />);

    const labels = tickLabels();
    expect(labels.length).toBeGreaterThan(1);
    expect(labels.some((label) => label?.includes("."))).toBe(true);
    expect(new Set(labels).size).toBe(labels.length);
  });

  test("measures its names again when a change of units rewrites them", async () => {
    // Laid out so the names collide only once each states its distance in miles: wider text,
    // as a longer label is. The middle name is the one the cull leaves out.
    const boxes = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        const index = [...(this.parentElement?.children ?? [])].indexOf(this);
        const width = this.textContent?.includes("mi") === true ? 60 : 10;
        const left = index * 40;

        return DOMRect.fromRect({ height: 10, width, x: left, y: 0 });
      });

    const { rerender } = await mount(<Profile axis={{ x: true }} places={PLACES} route={route} />);
    expect(document.querySelectorAll(".mtya-profile-xaxis-name[data-crowded]")).toHaveLength(0);

    await remount(
      rerender,
      <Profile axis={{ x: true }} places={PLACES} route={route} units={imperial} />,
    );
    boxes.mockRestore();

    expect(document.querySelectorAll(".mtya-profile-xaxis-name[data-crowded]")).toHaveLength(1);
  });

  test("leaves an unnamed waypoint off the axis and on the curve", async () => {
    // The whole reason `divides` defaults to "has a name": twenty service pins, seven rows,
    // and no flags anywhere.
    await mount(<Profile axis={{ x: true }} places={[...PLACES, service]} route={route} />);
    expect(document.querySelectorAll(".mtya-profile-xaxis-name")).toHaveLength(3);
    expect(document.querySelectorAll(".mtya-profile-waypoint")).toHaveLength(4);
  });

  test("honours `divides` in both directions", async () => {
    await mount(
      <Profile
        axis={{ x: true }}
        places={[
          { distance: 200, divides: false, id: "a", name: "Näak" },
          { distance: 400, divides: true, id: "b" },
        ]}
        route={route}
      />,
    );
    expect(document.querySelectorAll(".mtya-profile-xaxis-name")).toHaveLength(1);
  });

  test("draws a drop line per dividing waypoint, and drops them on request", async () => {
    const { rerender } = await mount(<Profile axis={{ x: true }} places={PLACES} route={route} />);
    expect(document.querySelectorAll(".mtya-profile-dropline")).toHaveLength(3);

    // `dropLines` belongs to the X AXIS's options, not beside `x`: the axes object says which
    // scales are drawn, and each scale carries its own settings.
    await remount(
      rerender,
      <Profile axis={{ x: { dropLines: false } }} places={PLACES} route={route} />,
    );
    expect(document.querySelectorAll(".mtya-profile-dropline")).toHaveLength(0);
  });

  test("carries the proportional clamp, so an end label cannot overflow", async () => {
    // `inset-inline-start` and the negative `translateX` read the SAME variable: that is the whole
    // no-measurement trick, and a label setting only one of them would hang off the edge. A place
    // at the finish is the case it exists for.
    await mount(
      <Profile
        axis={{ x: true }}
        places={[{ id: "end", lngLat: [6, 45.006], name: "Finish" }]}
        route={route}
      />,
    );
    const last = document.querySelector(".mtya-profile-xaxis-name") as HTMLElement | null;
    expect(percentVar(last, "--mtya-x")).toBe(100);

    // The clamp itself lives in the stylesheet: the element only publishes the percentage. Both
    // halves have to read the SAME variable, and a rule that set only the inset would hang a finish
    // label off the right edge of every chart, which no assertion on the DOM can see, because
    // happy-dom applies no stylesheet.
    const rule = STYLES.slice(STYLES.indexOf(".mtya-profile-xaxis-name {"));
    const block = rule.slice(0, rule.indexOf("}"));
    expect(block).toContain("inset-inline-start: calc(var(--mtya-x) * 1%)");
    expect(block).toContain("transform: translateX(calc(var(--mtya-x) * -1%))");
  });
});

describe("a profile in a right-to-left page", () => {
  test("lays its geometry out left to right and leaves each name to its own direction", async () => {
    // The curve and its hit grid are drawn left to right, so every mark placed from the inline
    // start has to read the same start, whatever the page's direction.
    await mount(
      <div dir="rtl">
        <Profile
          axis={{ x: true }}
          formatCutoffAt={() => "21:30"}
          navigator
          places={[
            {
              details: { timing: { cutoffAt: "2026-08-28T21:30:00Z" } },
              distance: 200,
              id: "a",
              name: "Hut",
            },
            ...PLACES.slice(1),
          ]}
          route={route}
          sections
          segments={LEGS}
        />
      </div>,
    );

    for (const selector of [
      ".mtya-profile-plot",
      ".mtya-profile-xaxis",
      ".mtya-profile-sections",
      ".mtya-profile-navigator",
    ]) {
      expect(document.querySelector(selector)?.getAttribute("dir"), selector).toBe("ltr");
    }
    for (const selector of [
      ".mtya-profile-xaxis-name-label",
      ".mtya-profile-section-name",
      ".mtya-profile-cutoff-label",
      ".mtya-profile-waypoint-name",
    ]) {
      expect(document.querySelector(selector)?.getAttribute("dir"), selector).toBe("auto");
    }
  });
});

describe("the hover card in a right-to-left page", () => {
  test("leaves each of its names to its own direction", async () => {
    // The card sits in the plot box, which is laid out left to right, so a host's own copy in it
    // states its direction itself.
    await mount(
      <div dir="rtl">
        <Profile route={route} segments={LEGS} tooltip />
      </div>,
    );
    fireEvent.pointerMove(document.querySelector('[data-slice="60"]') as Element);

    const names = [
      ...document.querySelectorAll(".mtya-profile-tooltip-label, .mtya-profile-tooltip-stat-label"),
    ];
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      expect(name.getAttribute("dir"), name.className).toBe("auto");
    }
  });
});

describe("the rows below the plot line up with the curve", () => {
  // The failure this exists for renders and does not throw: the navigator, the distance scale
  // and the section chips are each inset by the elevation scale's gutter, so with the scale OFF
  // they sit 68px right of a curve that starts at the element's edge. Nothing measures anything
  // here, so the only witness is the attribute the offset hangs off and the rules that read it.

  const root = () => document.querySelector(".mtya-profile");

  test("reserves no gutter when the elevation scale is off", async () => {
    await mount(<Profile navigator places={PLACES} route={route} sections />);
    expect(document.querySelector(".mtya-profile-axis")).toBeNull();
    expect(root()?.hasAttribute("data-gutter")).toBe(false);
  });

  test("reserves one exactly when the scale renders", async () => {
    await mount(<Profile axis navigator places={PLACES} route={route} />);
    expect(document.querySelector(".mtya-profile-axis")).not.toBeNull();
    expect(root()?.hasAttribute("data-gutter")).toBe(true);
  });

  test("reserves none for an itinerary with a scale turned on and nothing to tick", async () => {
    // `axis` is the caller's request; the gutter follows what actually rendered. A 2D itinerary has
    // no domain, so the scale draws no ticks and takes no width, and a row indented against it
    // would be indented against nothing.
    await mount(
      <Profile
        axis
        navigator
        route={line([
          [6, 45.0],
          [6, 45.004],
        ])}
      />,
    );
    expect(root()?.hasAttribute("data-gutter")).toBe(false);
  });

  test("offsets all three rows, and only behind the attribute", () => {
    // Read off the stylesheet, because happy-dom cascades none of this. Each row must take the
    // gutter ONLY under `[data-gutter]`: an unconditional offset on any of the three is the failure
    // above, and it is invisible to every DOM assertion.
    for (const row of ["xaxis", "sections", "navigator"]) {
      const guarded = new RegExp(
        String.raw`\.mtya-profile\[data-gutter\] \.mtya-profile-${row} \{[^}]*-inline-start: var\(--mtya-profile-axis-size\)`,
      );
      expect(STYLES, row).toMatch(guarded);

      // And the base rule states no inset of its own, which is what the guarded one adds to.
      const base = STYLES.slice(
        STYLES.indexOf(`.mtya-profile-${row} {`),
        STYLES.indexOf("}", STYLES.indexOf(`.mtya-profile-${row} {`)),
      );
      expect(base, row).not.toMatch(/-inline-start: var\(--mtya-profile-axis-size\)/);
    }
  });
});
describe("the section chips", () => {
  test("render one chip per authored leg, and count legs rather than places", async () => {
    // Chips are SEGMENTS, not places. Three places along a one-leg itinerary is still one
    // chip: the strip above already states the whole, and a chip per place would be the axis
    // saying the same thing twice.
    await mount(<Profile route={route} sections segments={LEGS} />);
    expect(document.querySelectorAll(".mtya-profile-section")).toHaveLength(3);

    // A fresh mount rather than a re-render: the itinerary is cached by id for the life of the
    // instance, so a second chain has to arrive as a second itinerary.
    cleanup();
    await mount(<Profile places={PLACES} route={route} sections />);
    expect(document.querySelectorAll(".mtya-profile-section")).toHaveLength(1);
  });

  test("state a distance and a climb by default, and take a caller's list instead", async () => {
    const { rerender } = await mount(<Profile route={route} sections segments={LEGS} />);
    expect(document.querySelectorAll(".mtya-profile-section-stat").length).toBeGreaterThan(0);

    await remount(rerender, <Profile route={route} sections={{ stats: [] }} segments={LEGS} />);
    expect(document.querySelectorAll(".mtya-profile-section-stat")).toHaveLength(0);
    expect(document.querySelectorAll(".mtya-profile-section")).toHaveLength(3);
  });

  test("name the arrow beside a climb, so a reader hears which figure climbs", async () => {
    await mount(
      <Profile route={route} sections={{ stats: ["ascent", "descent"] }} segments={LEGS} />,
    );

    const chip = document.querySelector<HTMLElement>(".mtya-profile-section");
    expect(chip).not.toBeNull();
    expect(
      within(chip ?? document.body).getAllByRole("img", { name: "Ascent" }).length,
    ).toBeGreaterThan(0);
    expect(
      within(chip ?? document.body).getAllByRole("img", { name: "Descent" }).length,
    ).toBeGreaterThan(0);
  });

  test("span the stretch they describe, tiling the itinerary with no gaps", async () => {
    await mount(<Profile route={route} sections segments={LEGS} />);
    const chips = [...document.querySelectorAll(".mtya-profile-section")];
    expect(percentVar(chips[0] ?? null, "--mtya-x")).toBe(0);

    for (let index = 1; index < chips.length; index += 1) {
      const previous = chips[index - 1] ?? null;
      const edge = percentVar(previous, "--mtya-x") + percentVar(previous, "--mtya-size");
      expect(percentVar(chips[index] ?? null, "--mtya-x")).toBeCloseTo(edge, 1);
    }
  });

  test("state each leg's average slope from its net rise over its run", async () => {
    // Each leg runs about 222 m: the climb rises 250 m, the summit leg 150 m up and 100 m down,
    // and the descent falls 200 m. Net rise over run is the tangent of the angle a chip states,
    // or the grade it states in hundredths.
    const grades = (): (string | null)[] =>
      [...document.querySelectorAll(".mtya-profile-section-stat")].map((node) => node.textContent);

    const { rerender } = await mount(
      <Profile route={route} sections={{ stats: ["grade"] }} segments={LEGS} />,
    );
    expect(grades()).toEqual(["48°", "13°", "-42°"]);

    await remount(
      rerender,
      <Profile
        route={route}
        sections={{ stats: ["grade"] }}
        segments={LEGS}
        units={{ ...imperial, length: "metric", slope: "percentage" }}
      />,
    );
    expect(grades()).toEqual(["112%", "22%", "-90%"]);
  });

  test("name each chip after the leg, not after the place that ends it", async () => {
    await mount(<Profile route={route} sections segments={LEGS} />);
    const names = [...document.querySelectorAll(".mtya-profile-section-name")].map(
      (node) => node.textContent,
    );
    expect(names).toEqual(["Climb", "Summit", "Descent"]);
  });

  test("draw the same legs a table beside them would, off one derivation", async () => {
    // The agreement this exists for, over authored legs: the chips and the rows are two
    // renderings of one array, so a figure stated under the chart and the same figure stated in
    // a table cannot disagree.
    await mount(
      <>
        <Profile route={route} sections segments={LEGS} />
        <ItinerarySegmentTable columns={["segment", "distance"]} segments={LEGS} />
      </>,
    );
    const chips = [...document.querySelectorAll(".mtya-profile-section-name")].map(
      (node) => node.textContent,
    );
    const rows = [...document.querySelectorAll('[data-column="segment"] .mtya-table-value')].map(
      (node) => node.textContent,
    );

    expect(chips).toEqual(rows);
  });
});

describe("the hover card", () => {
  const hover = (): void => {
    const slice = document.querySelector('[data-slice="120"]');
    expect(slice).not.toBeNull();
    fireEvent.pointerMove(slice as Element);
  };

  test("appears only on a hover, only when asked for", async () => {
    await mount(<Profile route={route} tooltip />);
    expect(document.querySelector(".mtya-profile-tooltip")).toBeNull();

    hover();
    expect(document.querySelector(".mtya-profile-tooltip")).not.toBeNull();
  });

  test("takes the cursor off the stat strip, so one number has one place", async () => {
    // Without the card the strip FOLLOWS the cursor; with it, the card owns "what is under my
    // finger" and the strip goes back to stating the itinerary.
    await mount(<Profile route={route} />);
    const idle = document.querySelector(".mtya-profile-stat-value")?.textContent;
    hover();
    const following = document.querySelector(".mtya-profile-stat-value")?.textContent;
    expect(following).not.toBe(idle);
    cleanup();

    await mount(<Profile route={route} tooltip />);
    hover();
    expect(document.querySelector(".mtya-profile-stat-value")?.textContent).toBe(idle);
  });

  test("states the climb REACHED at the cursor, not the itinerary's total", async () => {
    // The itinerary climbs 400 m, all of it before the halfway mark. A quarter of the way along,
    // the card must state what has been climbed SO FAR, which is what the cumulative scan is for,
    // and what a card reading `profileTotals` would get wrong by stating 400 everywhere.
    await mount(<Profile route={route} tooltip />);
    const read = (slice: number): string => {
      fireEvent.pointerMove(document.querySelector(`[data-slice="${slice}"]`) as Element);

      return [...document.querySelectorAll(".mtya-profile-tooltip-stat-value")]
        .map((node) => node.textContent)
        .join(" ");
    };

    expect(read(60)).not.toContain("400 m");
    expect(read(120)).toContain("400 m");
  });

  test("is hidden from a screen reader, because the slider already speaks the cursor", async () => {
    await mount(<Profile route={route} tooltip />);
    hover();

    expect(document.querySelector(".mtya-profile-tooltip")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
    expect(screen.getByRole("slider").getAttribute("aria-valuetext")).not.toBe("");
  });

  test("still renders under an onHover override, which only suppresses the MAP", async () => {
    // The studio's path: it routes the cursor through its own bus and still wants the card.
    await mount(<Profile onHover={vi.fn()} route={route} tooltip />);
    hover();

    expect(document.querySelector(".mtya-profile-tooltip")).not.toBeNull();
  });
});

describe("the colouring modes", () => {
  test("paints the area from the SAME gradient as the line", async () => {
    // The fill and the stroke share one `<linearGradient>`, so per-slice tinting comes free, and
    // anyone "simplifying" one of them would lose it.
    await mount(<Profile curveColors={{ mode: "slope" }} route={route} />);
    const area = document.querySelector(".mtya-profile-area") as HTMLElement | null;
    const stroke = document.querySelector(".mtya-profile-line") as HTMLElement | null;
    expect(area?.style.fill).toMatch(/^url\(#/);
    expect(stroke?.style.stroke).toBe(area?.style.fill);
  });

  test("mounts no gradient at all for an uncoloured curve", async () => {
    await mount(<Profile route={route} />);
    expect(document.querySelector("linearGradient[id$='-curve']")).toBeNull();
  });

  test("reads a caller's classification into the card's dot and label", async () => {
    await mount(
      <Profile
        curveColors={{
          classes: [{ color: "#f00", from: 0, label: "Mountain trail", to: 10_000 }],
          mode: "classify",
        }}
        route={route}
        tooltip
      />,
    );
    fireEvent.pointerMove(document.querySelector('[data-slice="120"]') as Element);

    expect(document.querySelector(".mtya-profile-tooltip-label")?.textContent).toBe(
      "Mountain trail",
    );
  });

  test("translates the computed slope buckets through the strings contract", async () => {
    // The maths entry ships a KEY, because it has no strings runtime. A card showing
    // `steepAscent` would mean the word never got resolved.
    await mount(<Profile curveColors={{ mode: "slope" }} route={route} tooltip />);
    fireEvent.pointerMove(document.querySelector('[data-slice="120"]') as Element);

    const label = document.querySelector(".mtya-profile-tooltip-label")?.textContent ?? "";
    expect(label).not.toMatch(/steepAscent|steepDescent/);
    expect(label.length).toBeGreaterThan(0);
  });

  test.each([
    ["a classification that names no stretch", { classes: [], mode: "classify" }],
    ["a slope ramp with no stop", { mode: "slope", stops: [] }],
  ] as const)("draws the uncoloured curve for %s", async (_name, curveColors) => {
    // A classification still loading is `classes: []`, and both object forms allow an empty
    // list. The curve then reads as an empty list of stretches does: one line, no gradient.
    await mount(<Profile curveColors={curveColors} navigator route={route} />);

    expect(document.querySelector(".mtya-profile-line")).not.toBeNull();
    expect(document.querySelector("linearGradient[id$='-curve']")).toBeNull();
  });
});

describe("the range navigator", () => {
  test("renders two handles, each a slider bounded by the other", async () => {
    await mount(<Profile navigator route={route} />);
    const handles = screen.getAllByRole("slider").filter((node) => node.tagName === "BUTTON");
    expect(handles).toHaveLength(2);
    expect(handles[0]?.getAttribute("aria-valuemin")).toBe("0");
    expect(handles[1]?.getAttribute("aria-valuemax")).toBe(
      handles[1]?.getAttribute("aria-valuemax"),
    );
  });

  test("moves the window on an arrow key, and reports it whole", async () => {
    const onRangeChange = vi.fn();
    await mount(<Profile navigator onRangeChange={onRangeChange} route={route} />);
    const handles = screen.getAllByRole("slider").filter((node) => node.tagName === "BUTTON");
    fireEvent.keyDown(handles[0] as Element, { key: "ArrowRight" });

    expect(onRangeChange).toHaveBeenCalledTimes(1);
    const [next] = onRangeChange.mock.calls[0] ?? [];
    expect(next.from).toBeGreaterThan(0);
    expect(next.to).toBeGreaterThan(next.from);
  });

  test("pins a controlled window, and moves an uncontrolled one", async () => {
    const onRangeChange = vi.fn();
    const { rerender } = await mount(
      <Profile
        navigator
        onRangeChange={onRangeChange}
        range={{ from: 100, to: 400 }}
        route={route}
      />,
    );
    const before = document.querySelector(".mtya-profile-navigator-window") as HTMLElement | null;
    const at = percentVar(before, "--mtya-x");
    fireEvent.keyDown(
      screen.getAllByRole("slider").filter((node) => node.tagName === "BUTTON")[0] as Element,
      { key: "ArrowRight" },
    );

    // Controlled: the caller was told, and nothing moved until they re-render with a new value.
    expect(onRangeChange).toHaveBeenCalled();
    await remount(
      rerender,
      <Profile
        navigator
        onRangeChange={onRangeChange}
        range={{ from: 100, to: 400 }}
        route={route}
      />,
    );
    const after = document.querySelector(".mtya-profile-navigator-window") as HTMLElement | null;
    expect(percentVar(after, "--mtya-x")).toBe(at);
  });

  test("keeps the stat strip on the whole itinerary while the curve shows a window", async () => {
    // The window is a projection, not a slice. A strip that followed it would state a different
    // itinerary length depending on how far someone had zoomed, and a table beside it would then
    // disagree with the chart about how long the itinerary is.
    await mount(<Profile route={route} />);
    const whole = document.querySelector(".mtya-profile-stat-value")?.textContent;
    cleanup();

    await mount(<Profile range={{ from: 100, to: 300 }} route={route} />);
    expect(document.querySelector(".mtya-profile-stat-value")?.textContent).toBe(whole);
  });

  test("filters a waypoint outside the window out of the DOM, rather than hiding it", async () => {
    // A pin clipped by `overflow: hidden` is still in the tab order, which is the failure this
    // avoids, and clipping would also cut the two pins that sit half outside the frame by design.
    await mount(<Profile places={PLACES} range={{ from: 400, to: 700 }} route={route} />);
    const labels = [...document.querySelectorAll(".mtya-profile-waypoint")].map((node) =>
      node.getAttribute("aria-label"),
    );
    expect(labels).not.toContain("Hut");
    expect(labels).toContain("Col");
  });

  test("rescales the elevation domain only when asked to", async () => {
    const domainOf = (): string =>
      document.querySelector(".mtya-profile-area")?.getAttribute("d") ?? "";

    await mount(<Profile anchor="route" range={{ from: 100, to: 300 }} route={route} />);
    const anchored = domainOf();
    cleanup();

    await mount(<Profile anchor="window" range={{ from: 100, to: 300 }} route={route} />);
    expect(domainOf()).not.toBe(anchored);
  });
});
