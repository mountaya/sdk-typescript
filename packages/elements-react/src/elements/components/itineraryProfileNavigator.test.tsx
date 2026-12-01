// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import {
  clampRange,
  defaultUnits,
  distanceForSlice,
  type ElevationSeries,
  formatDistance,
  HIT_SLICES,
  type ProfileRange,
} from "@mountaya/elements/profile";

import {
  ItineraryProfileNavigator,
  type ItineraryProfileNavigatorProps,
} from "./ItineraryProfileNavigator.js";

/**
 * The navigator mounted by itself, with the window it is handed and the one it reports.
 *
 * `<ItineraryProfile>` clamps what the navigator reports and hands the result back, so a suite
 * over the profile reads the two together. Mounted alone the navigator shows what it reports
 * before any clamp: which handle a drag moves, the distance a column stands for, what each key
 * asks, and when a drag is over.
 */

/** Twenty-four kilometers, so one column of the grid is a hundred meters wide. */
const TOTAL_DISTANCE = 24_000;

const navigatorSeries: ElevationSeries = {
  hasElevation: true,
  maxElevation: 1400,
  minElevation: 1000,
  points: [
    { distance: 0, elevation: 1000, index: 0, lngLat: [6, 45] },
    { distance: 12_000, elevation: 1400, index: 1, lngLat: [6, 45.1] },
    { distance: TOTAL_DISTANCE, elevation: 1100, index: 2, lngLat: [6, 45.2] },
  ],
  totalDistance: TOTAL_DISTANCE,
};

/** The window every case starts from: four kilometers in to sixteen kilometers in. */
const shownWindow: ProfileRange = { from: 4000, to: 16_000 };

/** The whole itinerary, which is what a column's index is read against. */
const wholeItinerary: ProfileRange = { from: 0, to: TOTAL_DISTANCE };

const mountNavigator = (props: Partial<ItineraryProfileNavigatorProps> = {}) => {
  const onRangeChange = vi.fn<(next: ProfileRange) => void>();
  // No `disabled`: a part composed alone is enabled unless told otherwise.
  const view = render(
    <ItineraryProfileNavigator
      curveColors={[]}
      domain={{ max: 1500, min: 900 }}
      onRangeChange={onRangeChange}
      range={shownWindow}
      series={navigatorSeries}
      units={defaultUnits}
      {...props}
    />,
  );

  return { ...view, onRangeChange };
};

const startHandle = (): HTMLElement =>
  screen.getByRole("slider", { name: "Start of the range shown" });

const endHandle = (): HTMLElement => screen.getByRole("slider", { name: "End of the range shown" });

const gridColumn = (container: HTMLElement, slice: number): Element => {
  const found = container.querySelector(`.mtya-profile-navigator-hit[data-slice="${slice}"]`);
  if (found === null) {
    throw new Error(`The navigator mounted no column ${slice}.`);
  }

  return found;
};

const customProperty = (element: Element | null, name: string): string | undefined =>
  element instanceof HTMLElement ? element.style.getPropertyValue(name) : undefined;

afterEach(cleanup);

describe("a drag moves the handle that was pressed", () => {
  test("the start handle, dragged over a column, reports that column's distance and keeps the end", () => {
    const { container, onRangeChange } = mountNavigator();

    fireEvent.pointerDown(startHandle(), { pointerId: 1 });
    fireEvent.pointerMove(gridColumn(container, 60), { pointerId: 1 });

    // The middle of column 60 of 240 over 24 km.
    expect(distanceForSlice(60, wholeItinerary)).toBe(6050);
    expect(onRangeChange).toHaveBeenCalledExactlyOnceWith({ from: 6050, to: 16_000 });
  });

  test("the end handle, dragged over a column, reports that column's distance and keeps the start", () => {
    const { container, onRangeChange } = mountNavigator();

    fireEvent.pointerDown(endHandle(), { pointerId: 1 });
    fireEvent.pointerMove(gridColumn(container, 200), { pointerId: 1 });

    expect(onRangeChange).toHaveBeenCalledExactlyOnceWith({ from: 4000, to: 20_050 });
  });

  test("a column is read against the whole itinerary, whatever window is shown", () => {
    // The strip draws the whole itinerary, so its first column is the itinerary's start and not
    // the start of the window.
    const { container, onRangeChange } = mountNavigator();

    fireEvent.pointerDown(startHandle(), { pointerId: 1 });
    fireEvent.pointerMove(gridColumn(container, 0), { pointerId: 1 });
    fireEvent.pointerDown(endHandle(), { pointerId: 1 });
    fireEvent.pointerMove(gridColumn(container, HIT_SLICES - 1), { pointerId: 1 });

    expect(onRangeChange.mock.calls.map(([next]) => next)).toEqual([
      { from: 50, to: 16_000 },
      { from: 4000, to: 23_950 },
    ]);
  });

  test("every column crossed is reported, one call each", () => {
    const { container, onRangeChange } = mountNavigator();

    fireEvent.pointerDown(endHandle(), { pointerId: 1 });
    for (const slice of [150, 151, 152]) {
      fireEvent.pointerMove(gridColumn(container, slice), { pointerId: 1 });
    }

    expect(onRangeChange.mock.calls.map(([next]) => next.to)).toEqual([15_050, 15_150, 15_250]);
  });

  test("a handle dragged past the other reports the window clampRange makes of it", () => {
    // The navigator used alone reports a window a host can draw as it is: ordered, inside the
    // itinerary and never narrower than the floor.
    const { container, onRangeChange } = mountNavigator();

    fireEvent.pointerDown(startHandle(), { pointerId: 1 });
    fireEvent.pointerMove(gridColumn(container, 200), { pointerId: 1 });

    expect(onRangeChange).toHaveBeenCalledExactlyOnceWith(
      clampRange({ from: 20_050, to: 16_000 }, TOTAL_DISTANCE),
    );
  });

  test("a step past the itinerary's start reports a window that starts at it", () => {
    const { onRangeChange } = mountNavigator({ range: { from: 50, to: 16_000 } });

    fireEvent.keyDown(startHandle(), { key: "ArrowLeft" });

    expect(onRangeChange).toHaveBeenCalledExactlyOnceWith({ from: 0, to: 16_000 });
  });

  test("a pointer crossing the strip with no handle held reports nothing", () => {
    const { container, onRangeChange } = mountNavigator();

    fireEvent.pointerMove(gridColumn(container, 60), { pointerId: 1 });

    expect(onRangeChange).not.toHaveBeenCalled();
  });

  test("a move over the grid that lands on no column reports nothing", () => {
    const { container, onRangeChange } = mountNavigator();
    const grid = gridColumn(container, 0).parentElement;
    if (grid === null) {
      throw new Error("The navigator's first column stands in no grid.");
    }

    fireEvent.pointerDown(startHandle(), { pointerId: 1 });
    fireEvent.pointerMove(grid, { pointerId: 1 });

    expect(onRangeChange).not.toHaveBeenCalled();
  });

  test("a handle gives up the capture a touch took on it, and leaves a pointer that holds none", () => {
    // Under a capture every move is dispatched to the handle, and the columns the finger
    // crosses are never the event's target.
    mountNavigator();
    const released: number[] = [];
    Object.assign(startHandle(), {
      hasPointerCapture: (pointerId: number) => pointerId === 7,
      releasePointerCapture: (pointerId: number) => {
        released.push(pointerId);
      },
    });

    fireEvent.pointerDown(startHandle(), { pointerId: 1 });
    fireEvent.pointerDown(startHandle(), { pointerId: 7 });

    expect(released).toEqual([7]);
  });

  test("the handle pressed last is the one a drag moves", () => {
    const { container, onRangeChange } = mountNavigator();

    fireEvent.pointerDown(startHandle(), { pointerId: 1 });
    fireEvent.pointerDown(endHandle(), { pointerId: 1 });
    fireEvent.pointerMove(gridColumn(container, 100), { pointerId: 1 });

    expect(onRangeChange).toHaveBeenCalledExactlyOnceWith({ from: 4000, to: 10_050 });
  });
});

describe("a drag ends when the pointer stops being held", () => {
  const endings = [
    ["lifts", fireEvent.pointerUp],
    ["leaves the strip", fireEvent.pointerLeave],
    ["is cancelled by the browser", fireEvent.pointerCancel],
  ] as const;

  test.each(endings)("a pointer that %s lets the handle go", (_how, end) => {
    const { container, onRangeChange } = mountNavigator();
    const strip = screen.getByRole("group", { name: "Itinerary overview" });

    fireEvent.pointerDown(startHandle(), { pointerId: 1 });
    fireEvent.pointerMove(gridColumn(container, 60), { pointerId: 1 });
    expect(onRangeChange).toHaveBeenCalledOnce();

    end(strip, { pointerId: 1 });
    fireEvent.pointerMove(gridColumn(container, 90), { pointerId: 1 });

    expect(onRangeChange).toHaveBeenCalledOnce();
  });

  test("a handle pressed again after a drag ended is dragged again", () => {
    const { container, onRangeChange } = mountNavigator();
    const strip = screen.getByRole("group", { name: "Itinerary overview" });

    fireEvent.pointerDown(startHandle(), { pointerId: 1 });
    fireEvent.pointerUp(strip, { pointerId: 1 });
    fireEvent.pointerDown(endHandle(), { pointerId: 1 });
    fireEvent.pointerMove(gridColumn(container, 100), { pointerId: 1 });

    expect(onRangeChange).toHaveBeenCalledExactlyOnceWith({ from: 4000, to: 10_050 });
  });
});

describe("the keyboard moves a handle by the grid's own step", () => {
  /** One column of the grid, in meters. */
  const STEP = TOTAL_DISTANCE / HIT_SLICES;

  // Up and Down step as Right and Left do, as the slider pattern has them.
  const steps: readonly (readonly [string, number])[] = [
    ["ArrowLeft", -STEP],
    ["ArrowDown", -STEP],
    ["ArrowRight", STEP],
    ["ArrowUp", STEP],
    ["PageDown", -STEP * 10],
    ["PageUp", STEP * 10],
  ];

  test.each(steps)("%s moves the start handle by %d meters and keeps the end", (key, delta) => {
    const { onRangeChange } = mountNavigator();

    const unhandled = fireEvent.keyDown(startHandle(), { key });

    expect(onRangeChange).toHaveBeenCalledExactlyOnceWith({ from: 4000 + delta, to: 16_000 });
    // The key is the slider's: a page that scrolls on an arrow stays where it is.
    expect(unhandled).toBe(false);
  });

  test.each(steps)("%s moves the end handle by %d meters and keeps the start", (key, delta) => {
    const { onRangeChange } = mountNavigator();

    const unhandled = fireEvent.keyDown(endHandle(), { key });

    expect(onRangeChange).toHaveBeenCalledExactlyOnceWith({ from: 4000, to: 16_000 + delta });
    expect(unhandled).toBe(false);
  });

  test("Home sends the start handle to the itinerary's start", () => {
    const { onRangeChange } = mountNavigator();

    const unhandled = fireEvent.keyDown(startHandle(), { key: "Home" });

    expect(onRangeChange).toHaveBeenCalledExactlyOnceWith({ from: 0, to: 16_000 });
    expect(unhandled).toBe(false);
  });

  test("End sends the start handle to the other handle, its bound", () => {
    const { onRangeChange } = mountNavigator();

    const unhandled = fireEvent.keyDown(startHandle(), { key: "End" });

    expect(onRangeChange).toHaveBeenCalledExactlyOnceWith(
      clampRange({ from: 16_000, to: 16_000 }, TOTAL_DISTANCE),
    );
    expect(unhandled).toBe(false);
  });

  test("Home sends the end handle to the other handle, its bound", () => {
    const { onRangeChange } = mountNavigator();

    const unhandled = fireEvent.keyDown(endHandle(), { key: "Home" });

    expect(onRangeChange).toHaveBeenCalledExactlyOnceWith(
      clampRange({ from: 4000, to: 4000 }, TOTAL_DISTANCE),
    );
    expect(unhandled).toBe(false);
  });

  test("End sends the end handle to the itinerary's end", () => {
    const { onRangeChange } = mountNavigator();

    const unhandled = fireEvent.keyDown(endHandle(), { key: "End" });

    expect(onRangeChange).toHaveBeenCalledExactlyOnceWith({ from: 4000, to: TOTAL_DISTANCE });
    expect(unhandled).toBe(false);
  });

  test.each(["Tab", "Enter", " ", "a"])(
    "a key that is not the slider's (%j) reports nothing and is left to the page",
    (key) => {
      const { onRangeChange } = mountNavigator();

      const unhandled = fireEvent.keyDown(startHandle(), { key });

      expect(onRangeChange).not.toHaveBeenCalled();
      expect(unhandled).toBe(true);
    },
  );
});

describe("each handle is a slider bounded by the other", () => {
  test("the start handle runs from the itinerary's start to the end handle", () => {
    mountNavigator({ range: { from: 4000.4, to: 15_999.6 } });
    const handle = startHandle();

    expect(handle.getAttribute("aria-valuemin")).toBe("0");
    expect(handle.getAttribute("aria-valuemax")).toBe("16000");
    expect(handle.getAttribute("aria-valuenow")).toBe("4000");
    expect(handle.getAttribute("aria-valuetext")).toBe(formatDistance(4000.4, defaultUnits));
  });

  test("the end handle runs from the start handle to the itinerary's end", () => {
    mountNavigator({ range: { from: 4000.4, to: 15_999.6 } });
    const handle = endHandle();

    expect(handle.getAttribute("aria-valuemin")).toBe("4000");
    expect(handle.getAttribute("aria-valuemax")).toBe("24000");
    expect(handle.getAttribute("aria-valuenow")).toBe("16000");
    expect(handle.getAttribute("aria-valuetext")).toBe(formatDistance(15_999.6, defaultUnits));
  });

  test("a handle states its distance in the reader's units", () => {
    mountNavigator({ units: { ...defaultUnits, length: "imperial" } });

    expect(startHandle().getAttribute("aria-valuetext")).toBe(
      formatDistance(4000, { ...defaultUnits, length: "imperial" }),
    );
    expect(startHandle().getAttribute("aria-valuetext")).not.toBe(
      formatDistance(4000, defaultUnits),
    );
  });
});

describe("the window is drawn where the handles stand", () => {
  test("the window spans the two handles and a veil covers each side of it", () => {
    // A sixth of the way in to two thirds of the way in, in the unit space of a hundred.
    const { container } = mountNavigator();
    const [before, after] = container.querySelectorAll(".mtya-profile-navigator-veil");
    const shown = container.querySelector(".mtya-profile-navigator-window");

    expect(customProperty(startHandle(), "--mtya-x")).toBe("16.667");
    expect(customProperty(endHandle(), "--mtya-x")).toBe("66.667");
    expect(customProperty(shown, "--mtya-x")).toBe("16.667");
    expect(Number(customProperty(shown, "--mtya-size"))).toBeCloseTo(50, 9);
    expect(customProperty(before ?? null, "--mtya-x")).toBe("0");
    expect(customProperty(before ?? null, "--mtya-size")).toBe("16.667");
    expect(customProperty(after ?? null, "--mtya-x")).toBe("66.667");
    expect(Number(customProperty(after ?? null, "--mtya-size"))).toBeCloseTo(33.333, 9);
  });

  test("a window over the whole itinerary leaves both veils empty", () => {
    const { container } = mountNavigator({ range: wholeItinerary });
    const [before, after] = container.querySelectorAll(".mtya-profile-navigator-veil");

    expect(customProperty(before ?? null, "--mtya-size")).toBe("0");
    expect(customProperty(after ?? null, "--mtya-size")).toBe("0");
    expect(
      customProperty(container.querySelector(".mtya-profile-navigator-window"), "--mtya-size"),
    ).toBe("100");
  });

  test("an itinerary with no length yet places both handles at the start and divides by nothing", () => {
    const { container } = mountNavigator({
      range: { from: 0, to: 0 },
      series: { ...navigatorSeries, points: [], totalDistance: 0 },
    });

    expect(customProperty(startHandle(), "--mtya-x")).toBe("0");
    expect(customProperty(endHandle(), "--mtya-x")).toBe("0");
    expect(
      customProperty(container.querySelector(".mtya-profile-navigator-window"), "--mtya-size"),
    ).toBe("0");
  });
});

describe("the strip's own curve", () => {
  test("the grid holds one column per slice, each stating its own index", () => {
    const { container } = mountNavigator();
    const columns = [...container.querySelectorAll(".mtya-profile-navigator-hit")];

    expect(columns).toHaveLength(HIT_SLICES);
    expect(columns.map((column) => column.getAttribute("data-slice"))).toEqual(
      Array.from({ length: HIT_SLICES }, (_, slice) => String(slice)),
    );
  });

  test("an uncoloured curve mounts no gradient and takes the stylesheet's paint", () => {
    const { container } = mountNavigator();

    expect(container.querySelector("linearGradient")).toBeNull();
    expect(
      container.querySelector(".mtya-profile-navigator-area")?.getAttribute("style"),
    ).toBeNull();
    expect(
      container.querySelector(".mtya-profile-navigator-line")?.getAttribute("style"),
    ).toBeNull();
  });

  test("a coloured stretch paints the area and the line from one gradient, the rest with the accent", () => {
    const { container } = mountNavigator({
      curveColors: [{ color: "#c2410c", from: 6000, to: 12_000 }],
    });
    const gradient = container.querySelector("linearGradient");
    const stops = [...container.querySelectorAll("linearGradient stop")].map((stop) => [
      stop.getAttribute("offset"),
      stop.getAttribute("stop-color"),
    ]);

    // A stop's offset is a fraction of the strip: a quarter in to half way in.
    expect(gradient).not.toBeNull();
    expect(stops).toEqual([
      ["0", "var(--mtya-accent)"],
      ["0.25", "var(--mtya-accent)"],
      ["0.25", "#c2410c"],
      ["0.5", "#c2410c"],
      ["0.5", "var(--mtya-accent)"],
      ["1", "var(--mtya-accent)"],
    ]);

    const paint = `url(#${gradient?.getAttribute("id")})`;
    const area = container.querySelector(".mtya-profile-navigator-area");
    const line = container.querySelector(".mtya-profile-navigator-line");
    expect(area instanceof SVGElement ? area.style.fill : undefined).toBe(paint);
    expect(line instanceof SVGElement ? line.style.stroke : undefined).toBe(paint);
  });

  test("the drawing is hidden from a screen reader, which reads the two sliders", () => {
    const { container } = mountNavigator();

    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(screen.getAllByRole("slider")).toHaveLength(2);
  });
});

describe("a disabled navigator", () => {
  test("mounts no hit grid and disables both handles", () => {
    const { container } = mountNavigator({ disabled: true });

    expect(container.querySelectorAll(".mtya-profile-navigator-hit")).toHaveLength(0);
    expect(startHandle()).toHaveProperty("disabled", true);
    expect(endHandle()).toHaveProperty("disabled", true);
  });

  test("still draws the curve and the window", () => {
    const { container } = mountNavigator({ disabled: true });

    expect(container.querySelector(".mtya-profile-navigator-line")).not.toBeNull();
    expect(
      customProperty(container.querySelector(".mtya-profile-navigator-window"), "--mtya-x"),
    ).toBe("16.667");
  });

  test("reports nothing for a key or a press on a handle", () => {
    const { onRangeChange, rerender } = mountNavigator({ disabled: true });

    fireEvent.keyDown(startHandle(), { key: "ArrowRight" });
    fireEvent.keyDown(endHandle(), { key: "Home" });
    fireEvent.pointerDown(startHandle(), { pointerId: 1 });

    // Enabled again with the pointer still down: the press a disabled handle met holds nothing.
    rerender(
      <ItineraryProfileNavigator
        curveColors={[]}
        disabled={false}
        domain={{ max: 1500, min: 900 }}
        onRangeChange={onRangeChange}
        range={shownWindow}
        series={navigatorSeries}
        units={defaultUnits}
      />,
    );
    fireEvent.pointerMove(gridColumn(document.body, 60), { pointerId: 1 });

    expect(onRangeChange).not.toHaveBeenCalled();
  });
});

describe("what a host hands the navigator", () => {
  test("the group is named by the provider's words, and by an override written on it", () => {
    const { rerender, onRangeChange } = mountNavigator();
    expect(screen.getByRole("group").getAttribute("aria-label")).toBe("Itinerary overview");

    rerender(
      <ItineraryProfileNavigator
        curveColors={[]}
        disabled={false}
        domain={{ max: 1500, min: 900 }}
        onRangeChange={onRangeChange}
        range={shownWindow}
        series={navigatorSeries}
        strings={{ profile: { navigator: "The whole day", rangeStart: "Where the window opens" } }}
        units={defaultUnits}
      />,
    );

    expect(screen.getByRole("group").getAttribute("aria-label")).toBe("The whole day");
    expect(screen.getByRole("slider", { name: "Where the window opens" })).toBe(
      screen.getAllByRole("slider")[0],
    );
    // A key the override left out keeps the provider's word.
    expect(endHandle()).toBe(screen.getAllByRole("slider")[1]);
  });

  test("a class and a style reach the root, beside the navigator's own class", () => {
    mountNavigator({ className: "report-strip", style: { "--mtya-accent": "#0f766e" } });
    const strip = screen.getByRole("group");

    expect(strip.className).toBe("mtya-profile-navigator report-strip");
    expect(strip.style.getPropertyValue("--mtya-accent")).toBe("#0f766e");
  });

  test("the handler of the latest render is the one a drag reports to", () => {
    const { container, onRangeChange, rerender } = mountNavigator();
    const later = vi.fn<(next: ProfileRange) => void>();

    fireEvent.pointerDown(startHandle(), { pointerId: 1 });
    rerender(
      <ItineraryProfileNavigator
        curveColors={[]}
        disabled={false}
        domain={{ max: 1500, min: 900 }}
        onRangeChange={later}
        range={{ from: 5000, to: 16_000 }}
        series={navigatorSeries}
        units={defaultUnits}
      />,
    );
    fireEvent.pointerMove(gridColumn(container, 60), { pointerId: 1 });

    // The drag outlives the render: the handle stays held, and the new window's end is kept.
    expect(onRangeChange).not.toHaveBeenCalled();
    expect(later).toHaveBeenCalledExactlyOnceWith({ from: 6050, to: 16_000 });
  });
});
