// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vite-plus/test";

import { RouteMetricLine } from "./RouteMetricLine.js";

afterEach(cleanup);

/**
 * renderLine mounts the line under the theme provider its Mantine primitives need,
 * with every metric present unless the case overrides one.
 */
const renderLine = (props: Partial<Parameters<typeof RouteMetricLine>[0]> = {}) =>
  render(
    <MantineProvider>
      <RouteMetricLine ascent="640 m" distance="12.8 km" duration="4 h 10" {...props} />
    </MantineProvider>,
  );

/**
 * separators counts the interpuncts on screen. The grammar is defined as much by
 * where the separators are NOT as by the values, so a dropped metric that left its
 * separator behind would read as a missing number rather than an absent one.
 */
const separators = () => screen.queryAllByText("·").length;

test("states distance, ascent and duration separated by interpuncts", () => {
  renderLine();

  expect(screen.getByText("12.8 km")).toBeTruthy();
  expect(screen.getByText("640 m")).toBeTruthy();
  expect(screen.getByText("4 h 10")).toBeTruthy();
  expect(separators()).toBe(2);
});

test("hands each value its own text, so the stylesheet reserves the emphasized width", () => {
  // A hover moves the emphasis between rows; a value whose width followed its weight would
  // reflow a narrow column's line under the pointer. Separators carry no copy: they never bold.
  const { container } = renderLine();

  const values = [...container.querySelectorAll<HTMLElement>(".mtya-route-metric-value")];
  expect(values.map((value) => [value.dataset.text, value.textContent])).toEqual([
    ["12.8 km", "12.8 km"],
    ["640 m", "640 m"],
    ["4 h 10", "4 h 10"],
  ]);
});

test("drops the ascent caption and its separator on a flat route", () => {
  // An empty string is how a caller says "this route does not climb". Rendering a
  // zero there would assert flat ground; the metric simply is not stated.
  renderLine({ ascent: "" });

  expect(screen.queryByText("640 m")).toBeNull();
  expect(screen.getByText("12.8 km")).toBeTruthy();
  expect(screen.getByText("4 h 10")).toBeTruthy();
  expect(separators()).toBe(1);
});

test("drops the duration and its separator when the route has none", () => {
  renderLine({ duration: "" });

  expect(screen.queryByText("4 h 10")).toBeNull();
  expect(separators()).toBe(1);
});

test("leaves no separator when only the distance is stated", () => {
  // The trailing-separator case: with both optional metrics gone, a line that kept
  // its punctuation would read as a value that failed to load.
  renderLine({ ascent: "", duration: "" });

  expect(screen.getByText("12.8 km")).toBeTruthy();
  expect(separators()).toBe(0);
});

test("emphasizes every stated value together, or none of them", () => {
  // The line reads bolder as a whole while its row is the chosen or previewed one:
  // one value bolder than its neighbours would read as a ranking between metrics.
  const { container } = renderLine({ emphasized: true });
  const weights = [...container.querySelectorAll("p")].map(
    (node) => getComputedStyle(node).fontWeight,
  );
  const values = weights.filter((weight) => weight === "600");

  expect(values).toHaveLength(3);

  cleanup();

  const plain = renderLine({ emphasized: false });
  const plainWeights = [...plain.container.querySelectorAll("p")].map(
    (node) => getComputedStyle(node).fontWeight,
  );

  expect(plainWeights.filter((weight) => weight === "600")).toHaveLength(0);
});
