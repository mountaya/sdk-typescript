// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { EmbedTintPicker } from "./EmbedTintPicker.js";

/** One option in a Mantine data list: the stored slug and the label it reads under. */
interface TintOption {
  label: string;
  value: string;
}

/**
 * EmbedTintPicker is the embed wizard's light/dark map-tint card grid. These tests assert
 * it renders the tint cards under the shared picker-card testid contract and that
 * choosing a card reports the tint value through onChange (the caller narrows it to the
 * tint union on patch).
 */

// globals:false in the package's Vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

// The light/dark tint options share the catalog option shape; hand-built so the
// picker renders without a translator.
const OPTIONS: readonly TintOption[] = [
  { label: "Light", value: "light" },
  { label: "Dark", value: "dark" },
];

const renderPicker = (props: Partial<Parameters<typeof EmbedTintPicker>[0]> = {}) =>
  render(
    <MantineProvider>
      <EmbedTintPicker
        label="Map tint"
        onChange={() => {}}
        options={OPTIONS}
        value="light"
        {...props}
      />
    </MantineProvider>,
  );

test("renders a card for each tint", () => {
  renderPicker();

  expect(screen.getByTestId("picker-card-embed-tint-light").textContent).toContain("Light");
  expect(screen.getByTestId("picker-card-embed-tint-dark").textContent).toContain("Dark");
});

test("selecting the dark card emits dark", () => {
  const onChange = vi.fn();
  renderPicker({ onChange });

  fireEvent.click(screen.getByTestId("picker-card-embed-tint-dark"));

  expect(onChange).toHaveBeenCalledWith("dark");
});

test("selecting the light card emits light", () => {
  const onChange = vi.fn();
  renderPicker({ onChange, value: "dark" });

  fireEvent.click(screen.getByTestId("picker-card-embed-tint-light"));

  expect(onChange).toHaveBeenCalledWith("light");
});

test("the cards are one group named by the picker's label", () => {
  renderPicker();

  expect(screen.getByRole("radiogroup", { name: "Map tint" })).toBeTruthy();
});

test("a locked picker shows the chosen tint and lets no card change it", () => {
  const onChange = vi.fn();
  renderPicker({ locked: true, onChange });

  const dark = screen.getByTestId("picker-card-embed-tint-dark");
  fireEvent.click(dark);

  expect(dark.getAttribute("data-locked")).toBe("true");
  expect(onChange).not.toHaveBeenCalled();
});
