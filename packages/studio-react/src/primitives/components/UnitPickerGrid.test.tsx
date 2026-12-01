import { MantineProvider } from "@mantine/core";
// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import type { UnitOption } from "@mountaya/studio/strings";

import { UnitPickerGrid } from "./UnitPickerGrid.js";

/**
 * UnitPickerGrid is the shared two-column unit picker. These tests assert the
 * `picker-card-<kindSlug>-<value>` testid contract the preferences panel and the
 * overlay step key on, the locked attribute every card forwards, and the raw
 * value an option click reports through onChange.
 */

// globals:false in the web vitest config: register cleanup explicitly.
afterEach(cleanup);

// The length unit options, hand-built so the grid renders without a translator:
// it consumes options, it does not build them.
const OPTIONS: readonly UnitOption[] = [
  { name: "Metric", symbol: "km · m", value: "metric" },
  { name: "Imperial", symbol: "mi · ft", value: "imperial" },
];

const renderGrid = (props: Partial<Parameters<typeof UnitPickerGrid>[0]> = {}) =>
  render(
    <MantineProvider>
      <UnitPickerGrid
        kindSlug="length"
        onChange={() => {}}
        options={OPTIONS}
        value="metric"
        {...props}
      />
    </MantineProvider>,
  );

test("renders a card per option under the picker-card-<kindSlug>-<value> testid", () => {
  renderGrid();

  expect(screen.getByTestId("picker-card-length-metric")).toBeTruthy();
  expect(screen.getByTestId("picker-card-length-imperial")).toBeTruthy();
});

test("renders each option's symbol and name", () => {
  renderGrid();

  const metric = screen.getByTestId("picker-card-length-metric");
  expect(metric.textContent).toContain("km · m");
  expect(metric.textContent).toContain("Metric");
});

test("forwards the locked attribute to every card when locked", () => {
  renderGrid({ locked: true });

  expect(screen.getByTestId("picker-card-length-metric").getAttribute("data-locked")).toBe("true");
  expect(screen.getByTestId("picker-card-length-imperial").getAttribute("data-locked")).toBe(
    "true",
  );
});

test("leaves the cards unlocked when locked is unset", () => {
  renderGrid();

  expect(screen.getByTestId("picker-card-length-metric").getAttribute("data-locked")).toBeNull();
});

test("fires onChange with the chosen option's value", () => {
  const onChange = vi.fn();
  renderGrid({ onChange });

  fireEvent.click(screen.getByTestId("picker-card-length-imperial"));

  expect(onChange).toHaveBeenCalledWith("imperial");
});
