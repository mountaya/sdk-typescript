// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { EmbedThemePicker } from "./EmbedThemePicker.js";

/**
 * EmbedThemePicker is the embed's light/dark theme card grid. These tests assert it renders the
 * theme cards under the shared picker-card testid contract, reports the chosen theme through
 * onChange, and, locked, shows the choice without letting it change.
 */

// globals:false in the package's Vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

// Hand-built so the picker renders without a translator.
const OPTIONS: readonly { label: string; value: string }[] = [
  { label: "Light", value: "light" },
  { label: "Dark", value: "dark" },
];

const renderPicker = (props: Partial<Parameters<typeof EmbedThemePicker>[0]> = {}) =>
  render(
    <MantineProvider>
      <EmbedThemePicker
        label="Theme"
        onChange={() => {}}
        options={OPTIONS}
        value="light"
        {...props}
      />
    </MantineProvider>,
  );

test("renders a card for each theme", () => {
  renderPicker();

  expect(screen.getByTestId("picker-card-embed-theme-light").textContent).toContain("Light");
  expect(screen.getByTestId("picker-card-embed-theme-dark").textContent).toContain("Dark");
});

test("selecting the dark card emits dark", () => {
  const onChange = vi.fn();
  renderPicker({ onChange });

  fireEvent.click(screen.getByTestId("picker-card-embed-theme-dark"));

  expect(onChange).toHaveBeenCalledWith("dark");
});

test("a locked picker shows the chosen theme and lets no card change it", () => {
  const onChange = vi.fn();
  renderPicker({ locked: true, onChange });

  const dark = screen.getByTestId("picker-card-embed-theme-dark");
  fireEvent.click(dark);

  expect(dark.getAttribute("data-locked")).toBe("true");
  expect(onChange).not.toHaveBeenCalled();
});
