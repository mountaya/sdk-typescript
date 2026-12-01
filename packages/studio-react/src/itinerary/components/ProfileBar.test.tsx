// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";

import type { InfoBand } from "@mountaya/elements/profile";
import { PROFILE_LABEL_COLUMN, PROFILE_PLOT_RIGHT_INSET } from "@mountaya/elements/profile";

import { ProfileBar } from "./ProfileBar.js";

// globals:false in the vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

/**
 * threeBands lays three same-axis stretches end to end, so the rendered cells are
 * first / interior / last in order, the shape the end-only radius logic keys on.
 */
const threeBands: InfoBand<string>[] = [
  { endKm: 1, startKm: 0, value: "a" },
  { endKm: 2, startKm: 1, value: "b" },
  { endKm: 3, startKm: 2, value: "c" },
];

/** renderBar mounts the bar over the three-band fixture against a 3 km total. */
const renderBar = (bands: InfoBand<string>[] = threeBands) =>
  render(
    <MantineProvider>
      <ProfileBar
        activeFraction={null}
        bands={bands}
        colorOf={(value) => `color-${value}`}
        label="Surface"
        labelOf={(value) => `label-${value}`}
        totalKm={3}
      />
    </MantineProvider>,
  );

/**
 * bandCells returns the absolutely-positioned band cells in render order. Each cell
 * is positioned by a percent left/width derived from its distance range; the cursor
 * line (the only other absolute child) is a fixed 1 px wide and is not rendered when
 * activeFraction is null, so a percent width picks out only the band cells.
 */
const bandCells = (container: HTMLElement): HTMLElement[] =>
  Array.from(container.querySelectorAll<HTMLElement>("div")).filter(
    (el) => el.style.position === "absolute" && el.style.width.endsWith("%"),
  );

/**
 * cornerRadii reads the four border-radius corners of the band cell at `index` as
 * [topLeft, topRight, bottomRight, bottomLeft] (clockwise from top-left), throwing
 * when the cell is missing so the assertion fails loudly rather than on undefined.
 */
const cornerRadii = (cells: HTMLElement[], index: number): [string, string, string, string] => {
  const cell = cells[index];
  if (!cell) {
    throw new Error(`expected a band cell at index ${index}`);
  }

  return [
    cell.style.borderTopLeftRadius,
    cell.style.borderTopRightRadius,
    cell.style.borderBottomRightRadius,
    cell.style.borderBottomLeftRadius,
  ];
};

test("each band starts at its share of the distance and spans its share of it, in CSS percent", () => {
  const { container } = render(
    <MantineProvider>
      <ProfileBar
        activeFraction={null}
        bands={[
          { endKm: 1, startKm: 0, value: "a" },
          { endKm: 3, startKm: 1, value: "b" },
          { endKm: 4, startKm: 3, value: "c" },
        ]}
        colorOf={(value) => `color-${value}`}
        label="Surface"
        labelOf={(value) => `label-${value}`}
        totalKm={4}
      />
    </MantineProvider>,
  );

  const cells = bandCells(container);

  // A quarter, a half and a quarter of 4 km: the ratio of the whole, stated in percent.
  expect(cells.map((cell) => cell.style.left)).toEqual(["0%", "25%", "75%"]);
  expect(cells.map((cell) => cell.style.width)).toEqual(["25%", "50%", "25%"]);
});

test("the cursor line sits at the active fraction of the strip, in CSS percent", () => {
  const { container } = render(
    <MantineProvider>
      <ProfileBar
        activeFraction={0.25}
        bands={threeBands}
        colorOf={(value) => `color-${value}`}
        label="Surface"
        labelOf={(value) => `label-${value}`}
        totalKm={3}
      />
    </MantineProvider>,
  );

  const label = container.querySelector<HTMLElement>(".mantine-Text-root");
  const plot = label?.nextElementSibling as HTMLElement | null;

  expect(plot?.style.getPropertyValue("--mtya-profile-cursor-x")).toBe("25%");
});

test("only the first band rounds its left corners and only the last rounds its right corners", () => {
  const { container } = renderBar();
  const cells = bandCells(container);
  expect(cells).toHaveLength(3);

  // The first cell rounds its left edge but leaves its right edge square so it
  // butts flush against the interior cell.
  expect(cornerRadii(cells, 0)).toEqual(["2px", "0px", "0px", "2px"]);

  // The interior cell is square on every corner so the bands read as one
  // continuous bar.
  expect(cornerRadii(cells, 1)).toEqual(["0px", "0px", "0px", "0px"]);

  // The last cell rounds only its right edge.
  expect(cornerRadii(cells, 2)).toEqual(["0px", "2px", "2px", "0px"]);
});

test("a single band rounds all four corners because it is both the first and the last cell", () => {
  const { container } = renderBar([{ endKm: 3, startKm: 0, value: "solo" }]);
  const cells = bandCells(container);

  expect(cornerRadii(cells, 0)).toEqual(["2px", "2px", "2px", "2px"]);
});

test("the strip starts and ends exactly where the chart's own plot does", () => {
  const { container } = renderBar();

  // The caption column is the same gutter the chart reserves for its elevation labels, so
  // the strip starts where the curve starts and a band sits under the stretch it describes.
  const label = container.querySelector<HTMLElement>(".mantine-Text-root");
  expect(label?.style.width).toBe(`${PROFILE_LABEL_COLUMN}px`);

  // And the same inset the chart leaves on the right, so they end together too. Either one
  // alone slides every band off the stretch above it by the difference.
  const plot = label?.nextElementSibling as HTMLElement | null;
  expect(plot?.style.marginRight).toBe(`${PROFILE_PLOT_RIGHT_INSET}px`);
});

test("the strip renders at its thin fixed height", () => {
  const { container } = renderBar();

  // The plot box is the caption's sibling; it is a thin 6 px band so it reads as a
  // legend stripe under the curve rather than competing with it.
  const label = container.querySelector<HTMLElement>(".mantine-Text-root");
  const plot = label?.nextElementSibling as HTMLElement | null;
  expect(plot?.style.height).toBe("6px");
});

test("hovering a band shows a tooltip reading its label and its rounded share of the view", async () => {
  // Each of the three equal bands covers a third of the 3 km total, so the share
  // rounds to 33% and the tooltip composes "label-<value>: 33%" (`profile.bandShare`).
  const { container } = renderBar();
  const cells = bandCells(container);
  const first = cells[0];
  if (!first) {
    throw new Error("expected a band cell to hover");
  }

  fireEvent.mouseEnter(first);

  const labels = await screen.findAllByText("label-a: 33%");
  expect(labels.length).toBeGreaterThan(0);
});

test("a band's hover tooltip renders at the reduced extra-small font size", async () => {
  // The tooltip body carries the shrunk font so the readout stays compact over the
  // dense profile.
  const { container } = renderBar();
  const cells = bandCells(container);
  const first = cells[0];
  if (!first) {
    throw new Error("expected a band cell to hover");
  }

  fireEvent.mouseEnter(first);
  await screen.findAllByText("label-a: 33%");

  const tooltip = document.querySelector<HTMLElement>(".mantine-Tooltip-tooltip");
  expect(tooltip?.style.fontSize).toBe("var(--mantine-font-size-xs)");
});
