// @vitest-environment happy-dom

import { cleanup, fireEvent, screen } from "@testing-library/react";
import type { Geometry, Position } from "geojson";
import { type ComponentProps, type FunctionComponent, type ReactNode, useState } from "react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import type { ElevationPoint, ItinerarySegmentInput, Waypoint } from "@mountaya/elements/profile";

import { mount, Profile } from "../../../test/itineraryFixture.js";
import { useProfilePlot } from "../providers/profilePlot.js";

/**
 * What a scrub costs the profile.
 *
 * The cursor lives in the element's root, so the root renders once per sample the pointer
 * resolves, and a pointer crossing the chart resolves one per bucket it passes. Everything a
 * scrub does NOT move sits under that render: the curve, whose two path strings are a walk of
 * every sample; the pins, the badges, the cut-offs and the distance axis, which are placed from
 * the geometry; the chips and the navigator, which read the chain and the window. None of them
 * has a different answer at the next sample, so none of them is worth asking again.
 *
 * The failure is invisible to every other suite here. A part that re-renders into the markup it
 * already had changes nothing a query can see, and at the handful of samples a fixture carries
 * the cost is nothing. It is felt on an itinerary of several hundred samples and as many places,
 * as a cursor that trails the pointer.
 *
 * So this suite counts. The two path builders and the parts the root mounts are wrapped, each
 * under its own module specifier, in a function that counts a call and then makes it, which
 * leaves every one of them drawing exactly what it draws anywhere else.
 */

const tally = vi.hoisted(() => {
  const counts = new Map<string, number>();
  const count = (name: string): void => {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  };

  const seen = new Map<string, Set<unknown>>();

  return {
    count,
    /** How many different values `name` has been handed since the last reset. */
    distinct: (name: string): number => seen.get(name)?.size ?? 0,
    /** Records one value handed under `name`, by identity. */
    hand: (name: string, value: unknown): void => {
      seen.set(name, (seen.get(name) ?? new Set()).add(value));
    },
    /** Wraps a part, so each render of it is counted under `name` and then made. */
    counted:
      <Props,>(name: string, Part: (props: Props) => ReactNode) =>
      (props: Props): ReactNode => {
        count(name);

        return Part(props);
      },
    /** How many times `name` has been counted since the last reset. */
    of: (name: string): number => counts.get(name) ?? 0,
    reset: (): void => {
      counts.clear();
      seen.clear();
    },
  };
});

/**
 * The chart's two private parts, `ProfileCurve` and `ProfileHitGrid`, counted where they are
 * made: `memo` is handed a part that counts its own render under the name it was declared
 * with, behind the same comparison. So a count is a render that got past the boundary, read
 * directly and not through what the part happens to call.
 */
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();

  return {
    ...actual,
    memo: <Props extends object>(
      part: FunctionComponent<Props>,
      compare?: (previous: Readonly<Props>, next: Readonly<Props>) => boolean,
    ) => {
      const counted: FunctionComponent<Props> = (props) => {
        tally.count(part.name);

        return part(props);
      };

      return actual.memo(counted, compare);
    },
  };
});

/**
 * The element's root, counted through the one hook it alone calls: `useItineraryResource` is
 * read once per render of the root and by no part under it.
 */
vi.mock("../../hooks/useItineraryResource.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../hooks/useItineraryResource.js")>();

  return {
    ...actual,
    useItineraryResource: (...args: Parameters<typeof actual.useItineraryResource>) => {
      tally.count("root");

      return actual.useItineraryResource(...args);
    },
  };
});

vi.mock("@mountaya/elements/profile", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@mountaya/elements/profile")>();

  return {
    ...actual,
    // The navigator draws the whole itinerary and passes no window, which is how its curve is
    // told from the chart's: the two are rebuilt for different reasons.
    profileAreaPath: (...args: Parameters<typeof actual.profileAreaPath>) => {
      tally.count(args[3] === undefined ? "navigator path" : "chart path");

      return actual.profileAreaPath(...args);
    },
    profilePolyline: (...args: Parameters<typeof actual.profilePolyline>) => {
      tally.count(args[3] === undefined ? "navigator path" : "chart path");

      return actual.profilePolyline(...args);
    },
    // The slope colouring is a walk of every sample, made again only when the series or the
    // caller's colouring changes.
    slopeColors: (...args: Parameters<typeof actual.slopeColors>) => {
      tally.count("slope colours");

      return actual.slopeColors(...args);
    },
  };
});

vi.mock("./ItineraryProfileAmenities.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ItineraryProfileAmenities.js")>();

  return {
    ...actual,
    ItineraryProfileAmenities: tally.counted("Amenities", actual.ItineraryProfileAmenities),
  };
});

vi.mock("./ItineraryProfileChart.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ItineraryProfileChart.js")>();

  return {
    ...actual,
    // The chart draws the cursor, so it renders at every sample. Its hit grid does not, and is
    // memoized on the handler the chart is handed: the handler's identity is what says whether
    // the grid's columns were skipped.
    ItineraryProfileChart: (props: ComponentProps<typeof actual.ItineraryProfileChart>) => {
      tally.count("Chart");
      tally.hand("scrub handler", props.onScrub);

      return actual.ItineraryProfileChart(props);
    },
  };
});

vi.mock("./ItineraryProfileCutoffs.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ItineraryProfileCutoffs.js")>();

  return {
    ...actual,
    ItineraryProfileCutoffs: tally.counted("Cutoffs", actual.ItineraryProfileCutoffs),
  };
});

vi.mock("./ItineraryProfileDropLines.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ItineraryProfileDropLines.js")>();

  return {
    ...actual,
    ItineraryProfileDropLines: tally.counted("DropLines", actual.ItineraryProfileDropLines),
  };
});

vi.mock("./ItineraryProfileNavigator.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ItineraryProfileNavigator.js")>();

  return {
    ...actual,
    ItineraryProfileNavigator: tally.counted("Navigator", actual.ItineraryProfileNavigator),
  };
});

vi.mock("./ItineraryProfileSections.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ItineraryProfileSections.js")>();

  return {
    ...actual,
    ItineraryProfileSections: tally.counted("Sections", actual.ItineraryProfileSections),
  };
});

vi.mock("./ItineraryProfileStats.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ItineraryProfileStats.js")>();

  return {
    ...actual,
    ItineraryProfileStats: tally.counted("Stats", actual.ItineraryProfileStats),
  };
});

vi.mock("./ItineraryProfileTooltip.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ItineraryProfileTooltip.js")>();

  return {
    ...actual,
    ItineraryProfileTooltip: tally.counted("Tooltip", actual.ItineraryProfileTooltip),
  };
});

vi.mock("./ItineraryProfileWaypoints.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ItineraryProfileWaypoints.js")>();

  return {
    ...actual,
    ItineraryProfileWaypoints: tally.counted("Waypoints", actual.ItineraryProfileWaypoints),
  };
});

vi.mock("./ItineraryProfileXAxis.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./ItineraryProfileXAxis.js")>();

  return {
    ...actual,
    ItineraryProfileXAxis: tally.counted("XAxis", actual.ItineraryProfileXAxis),
  };
});

/** How many samples the pointer visits: a second of scrubbing at a display's frame rate. */
const POSITIONS = 60;

/**
 * What a scrub may cost every part the cursor does not move, over the whole scrub: no curve
 * path rebuilt and no re-render. The curve is the most expensive thing the profile draws and is
 * a function of the itinerary and the window alone, so a count above zero here is work done
 * per pointer frame for a picture that did not change.
 */
const PROFILE_CURSOR_BUDGET = 0;

/**
 * What a scrub may cost the element's root, over the whole scrub: no render. The cursor is held
 * in a store its readers subscribe to (the chart's cursor line, the dot, the hover card, the
 * stat strip and the two map writes), so the root, which derives everything a scrub does not
 * move, is not asked again.
 */
const SCRUB_ROOT_BUDGET = 0;

/** The parts a scrub leaves as they were: placed from the geometry, the chain or the window. */
const UNMOVED = [
  "Amenities",
  "Cutoffs",
  "DropLines",
  "Navigator",
  "Sections",
  "Stats",
  "Waypoints",
  "XAxis",
  "caller's mark",
] as const;

/**
 * A route with a sample under every bucket of the chart's hit grid.
 *
 * Long enough that two neighbouring buckets never resolve the same sample, which is what makes
 * every position below a real move of the cursor: a pointer that stayed on one sample would
 * re-render nothing and prove nothing. It rolls, so the curve is a curve.
 */
const ROLLING: Position[] = Array.from({ length: 481 }, (_, index) => [
  6,
  45 + index * 0.0005,
  1200 + Math.round(300 * Math.sin(index / 24)),
]);

const route: Geometry = { coordinates: ROLLING, type: "LineString" };

/** Places with something for every part to draw: a divider, a badge and a cut-off. */
const PLACES: readonly Waypoint[] = [
  { details: { amenities: ["water"] }, distance: 6_000, id: "spring", name: "Spring" },
  {
    details: { timing: { cutoffAt: "2026-07-04T12:00:00Z" } },
    distance: 14_000,
    id: "col",
    name: "Col",
  },
  { distance: 21_000, id: "hut", name: "Hut" },
];

/** A cut-off formatter, hoisted: a new function is a new way of printing, and redraws the marks. */
const formatCutoffAt = (instant: Date): string => instant.toISOString().slice(11, 16);

/** The route as one leg a caller states, for the chain written inline. */
const STATED_LEGS: readonly ItinerarySegmentInput[] = [
  { geojson: route, id: "leg-1", name: "Leg one" },
];

/** A mark a caller composed for itself, placed the way the README shows: through the plot. */
const CallerMark = () => {
  const { curveAt } = useProfilePlot();
  tally.count("caller's mark");
  const at = curveAt(9_000);

  return at === null ? null : (
    <span
      data-testid="caller-mark"
      style={{ insetBlockStart: `${at.y}%`, insetInlineStart: `${at.x}%` }}
    />
  );
};

/** The profile with every part on, which is the most a scrub can be asked to carry. */
const mountEveryPart = () =>
  mount(
    <Profile
      axis={{ x: true, y: true }}
      formatCutoffAt={formatCutoffAt}
      navigator
      places={PLACES}
      route={route}
      sections
      tooltip
    >
      <CallerMark />
    </Profile>,
  );

const chart = () => screen.getByRole("slider", { name: "Elevation along the itinerary" });

/** Every `step`-th bucket of the chart's hit grid, `POSITIONS` of them. */
const scrubTargets = (container: HTMLElement): Element[] => {
  const slices = Array.from(container.querySelectorAll(".mtya-profile-hit"));
  const step = Math.floor(slices.length / POSITIONS);

  return Array.from({ length: POSITIONS }, (_, position) => slices[position * step]).filter(
    (slice): slice is Element => slice !== undefined,
  );
};

afterEach(() => {
  cleanup();
  tally.reset();
});

describe("a scrub moves the cursor and nothing else", () => {
  test("hot-path budget profile-cursor: sixty positions rebuild no curve path and re-render no part the cursor does not move", async () => {
    const { container } = await mountEveryPart();
    const targets = scrubTargets(container);
    expect(targets).toHaveLength(POSITIONS);

    // Every part drew once before the pointer arrived, so a zero below is a part that was
    // skipped, not a part that was never mounted.
    for (const part of UNMOVED) {
      expect(tally.of(part), part).toBeGreaterThan(0);
    }
    expect(tally.of("chart path")).toBeGreaterThan(0);
    expect(tally.of("navigator path")).toBeGreaterThan(0);

    tally.reset();
    const visited = new Set<string | null>();
    for (const target of targets) {
      fireEvent.pointerMove(target);
      visited.add(chart().getAttribute("aria-valuenow"));
    }

    // The control: the cursor stood on a different sample at every position, and the two parts
    // a scrub does move, the chart's cursor and the hover card, were drawn for each of them. A
    // count of zero for the rest is therefore a skipped render and not a pointer that went
    // nowhere.
    expect(visited.size).toBe(POSITIONS);
    expect(tally.of("Chart")).toBe(POSITIONS);
    expect(tally.of("Tooltip")).toBe(POSITIONS);
    // One handler for the whole scrub, which is what lets the chart skip its hit grid.
    expect(tally.distinct("scrub handler")).toBe(1);

    expect(tally.of("chart path"), "curve paths rebuilt by the chart").toBe(PROFILE_CURSOR_BUDGET);
    expect(tally.of("navigator path"), "curve paths rebuilt by the navigator").toBe(
      PROFILE_CURSOR_BUDGET,
    );
    expect(
      Object.fromEntries(UNMOVED.map((part) => [part, tally.of(part)])),
      "re-renders of the parts a scrub does not move",
    ).toEqual(Object.fromEntries(UNMOVED.map((part) => [part, PROFILE_CURSOR_BUDGET])));
  });

  test("hot-path budget scrub-root: sixty positions re-render the profile's root at most SCRUB_ROOT_BUDGET times", async () => {
    const { container } = await mountEveryPart();
    const targets = scrubTargets(container);
    expect(targets).toHaveLength(POSITIONS);
    expect(tally.of("root")).toBeGreaterThan(0);

    tally.reset();
    const visited = new Set<string | null>();
    for (const target of targets) {
      fireEvent.pointerMove(target);
      visited.add(chart().getAttribute("aria-valuenow"));
    }

    // The control: the cursor moved at every position and its readers followed it.
    expect(visited.size).toBe(POSITIONS);
    expect(tally.of("Chart")).toBe(POSITIONS);
    expect(tally.of("Tooltip")).toBe(POSITIONS);
    expect(container.querySelector(".mtya-profile-cursor-dot")).not.toBeNull();

    expect(tally.of("root"), "renders of the profile's root").toBeLessThanOrEqual(
      SCRUB_ROOT_BUDGET,
    );
  });

  test("the stat strip follows the cursor when no card does, and the root still renders for no sample", async () => {
    const { container } = await mount(<Profile places={PLACES} route={route} />);
    const targets = scrubTargets(container);

    tally.reset();
    for (const target of targets) {
      fireEvent.pointerMove(target);
    }

    expect(tally.of("Stats")).toBe(POSITIONS);
    expect(tally.of("root")).toBe(0);
  });

  test("a scrub renders neither of the chart's private parts, and a moved window renders both", async () => {
    const { container } = await mountEveryPart();
    const targets = scrubTargets(container);
    expect(tally.of("ProfileCurve")).toBeGreaterThan(0);
    expect(tally.of("ProfileHitGrid")).toBeGreaterThan(0);

    tally.reset();
    for (const target of targets) {
      fireEvent.pointerMove(target);
    }

    expect(tally.of("Chart")).toBe(POSITIONS);
    expect(tally.of("ProfileCurve"), "renders of the curve").toBe(0);
    expect(tally.of("ProfileHitGrid"), "renders of the hit grid").toBe(0);

    // The control: both follow the one thing that moves them, so a zero above is a boundary
    // that held and not a counter that reads nothing.
    const [from] = screen.getAllByRole("slider").filter((node) => node.tagName === "BUTTON");
    fireEvent.keyDown(from as Element, { key: "ArrowRight" });

    expect(tally.of("ProfileCurve")).toBe(1);
    expect(tally.of("ProfileHitGrid")).toBe(1);
  });

  test("the keyboard scrubs at the same cost as the pointer", async () => {
    // One code path in the chart, and one in the root above it: an arrow key resolves a sample
    // and reports it exactly as a bucket does.
    await mountEveryPart();

    tally.reset();
    for (let press = 0; press < POSITIONS; press += 1) {
      fireEvent.keyDown(chart(), { key: "ArrowRight" });
    }

    expect(tally.of("Tooltip")).toBe(POSITIONS);
    expect(tally.of("chart path")).toBe(0);
    expect(
      Object.fromEntries(UNMOVED.map((part) => [part, tally.of(part)])),
      "re-renders of the parts a scrub does not move",
    ).toEqual(Object.fromEntries(UNMOVED.map((part) => [part, 0])));
  });
});

describe("a moved window redraws the chart's curve and not the navigator's", () => {
  test("a handle stepped across the strip rebuilds the navigator's own curve never", async () => {
    // The navigator draws the whole itinerary in miniature, against the itinerary's own domain,
    // so no position of its handles changes a coordinate of it. The chart above it is drawn
    // over the window, so its curve is the one that has to follow.
    const STEPS = 12;
    await mountEveryPart();
    const [from] = screen.getAllByRole("slider").filter((node) => node.tagName === "BUTTON");
    expect(from).toBeDefined();

    tally.reset();
    for (let step = 0; step < STEPS; step += 1) {
      fireEvent.keyDown(from as Element, { key: "ArrowRight" });
    }

    expect(tally.of("Navigator")).toBe(STEPS);
    expect(tally.of("chart path")).toBeGreaterThan(0);
    expect(tally.of("navigator path"), "curve paths rebuilt by the navigator").toBe(0);
  });
});

describe("a host that keeps the hovered point", () => {
  // The README's own shape: the application holds the point in state of its own, so it renders
  // at every sample and hands the element its props again. What the element is handed twice it
  // has to recognise twice, and a handler written inline is a new function at every one of
  // those renders.

  /** Hoisted options and marks, the shape the case below writes inline. */
  const axis = { x: true, y: true } as const;
  const mark = <CallerMark />;

  const Host = () => {
    const [point, setPoint] = useState<ElevationPoint | null>(null);

    return (
      <>
        <output data-testid="host-point">{point === null ? "" : point.distance}</output>
        <Profile
          axis={axis}
          formatCutoffAt={formatCutoffAt}
          navigator
          onHover={(next) => setPoint(next)}
          places={PLACES}
          route={route}
          sections
          tooltip
        >
          {mark}
        </Profile>
      </>
    );
  };

  test("an inline onHover costs a scrub what a stable one does", async () => {
    const { container } = await mount(<Host />);
    const targets = scrubTargets(container);
    expect(targets).toHaveLength(POSITIONS);

    tally.reset();
    const reported = new Set<string | null>();
    for (const target of targets) {
      fireEvent.pointerMove(target);
      reported.add(screen.getByTestId("host-point").textContent);
    }

    // The control: the host heard a different point at every position and rendered for each, so the
    // element was handed a new handler `POSITIONS` times over.
    expect(reported.size).toBe(POSITIONS);
    expect(tally.of("Chart")).toBe(POSITIONS);

    // One scrub handler all the same, so the hit grid and the plot a caller's mark reads both
    // hold still through the host's renders.
    expect(tally.distinct("scrub handler")).toBe(1);
    expect(tally.of("chart path"), "curve paths rebuilt by the chart").toBe(0);
    expect(
      Object.fromEntries(UNMOVED.map((part) => [part, tally.of(part)])),
      "re-renders of the parts a scrub does not move",
    ).toEqual(Object.fromEntries(UNMOVED.map((part) => [part, 0])));
  });

  test("options, a colouring and a chain written inline cost a scrub what hoisted ones do", async () => {
    // Every prop object written where the element is placed, as a host writes it: a new object
    // of the same members, and a new array of the same legs, at every sample.
    const InlineHost = () => {
      const [point, setPoint] = useState<ElevationPoint | null>(null);

      return (
        <>
          <output data-testid="host-point">{point === null ? "" : point.distance}</output>
          <Profile
            axis={{ x: true, y: true }}
            curveColors={{ mode: "slope" }}
            formatCutoffAt={formatCutoffAt}
            navigator={{ height: 40 }}
            onHover={(next) => setPoint(next)}
            places={PLACES}
            route={route}
            sections={{ stats: ["distance", "ascent"] }}
            segments={[...STATED_LEGS]}
            tooltip={{ placement: "top" }}
          >
            {mark}
          </Profile>
        </>
      );
    };

    const { container } = await mount(<InlineHost />);
    const targets = scrubTargets(container);
    expect(targets).toHaveLength(POSITIONS);
    expect(tally.of("slope colours")).toBeGreaterThan(0);
    for (const part of UNMOVED) {
      expect(tally.of(part), part).toBeGreaterThan(0);
    }

    tally.reset();
    const reported = new Set<string | null>();
    for (const target of targets) {
      fireEvent.pointerMove(target);
      reported.add(screen.getByTestId("host-point").textContent);
    }

    // The control: the host rendered at every position and handed every object again.
    expect(reported.size).toBe(POSITIONS);
    expect(tally.of("slope colours"), "slope colourings derived again").toBe(0);
    expect(tally.of("chart path"), "curve paths rebuilt by the chart").toBe(0);
    expect(tally.of("navigator path"), "curve paths rebuilt by the navigator").toBe(0);
    expect(
      Object.fromEntries(UNMOVED.map((part) => [part, tally.of(part)])),
      "re-renders of the parts a scrub does not move",
    ).toEqual(Object.fromEntries(UNMOVED.map((part) => [part, 0])));
  });

  test("the handler of the latest render is the one a scrub reports to", async () => {
    // One scrub handler for the element's life must not mean the first `onHover` it was handed.
    const heard: string[] = [];
    const Relabelled = ({ label }: { readonly label: string }) => (
      <Profile
        onHover={(point) => {
          if (point !== null) {
            heard.push(label);
          }
        }}
        route={route}
      />
    );
    const { container, rerender } = await mount(<Relabelled label="first" />);
    const [target] = scrubTargets(container);
    expect(target).toBeDefined();

    fireEvent.pointerMove(target as Element);
    rerender(<Relabelled label="second" />);
    fireEvent.pointerMove(scrubTargets(container)[1] as Element);

    expect(heard).toEqual(["first", "second"]);
  });
});
