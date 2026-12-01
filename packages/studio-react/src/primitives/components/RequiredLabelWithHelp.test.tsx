// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { RequiredLabelWithHelp } from "./RequiredLabelWithHelp.js";

afterEach(cleanup);

// Mantine's Tooltip reads matchMedia + ResizeObserver through Floating UI at mount;
// happy-dom provides neither, so stub both so the trigger mounts and the tooltip opens.
beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    },
  );
});

afterEach(() => vi.unstubAllGlobals());

const renderLabel = () =>
  render(
    <MantineProvider>
      <RequiredLabelWithHelp
        help="Why this field matters"
        helpLabel="About the field"
        label="Organization"
      />
    </MantineProvider>,
  );

test("renders the label text, then the required asterisk, then the help glyph in that order", () => {
  renderLabel();

  // The house order is "Label * ⓘ": the asterisk hugs the label text and the help
  // glyph trails, so the mark never lands after the whole node the way Mantine's own
  // auto-asterisk would once a glyph is inside the label.
  const text = screen.getByText("Organization");
  const mark = screen.getByText("*");
  const info = screen.getByRole("button", { name: "About the field" });
  const row = text.parentElement as HTMLElement;
  const order = Array.from(row.children);

  expect(order.indexOf(text)).toBeLessThan(order.indexOf(mark));
  expect(order.indexOf(mark)).toBeLessThan(order.indexOf(info));
});

test("paints the required asterisk in the Mantine error color", () => {
  renderLabel();

  // The manual mark stands in for Mantine's suppressed auto-asterisk, so it wears the
  // same error color token the framework uses for the required mark.
  const mark = screen.getByText("*");
  expect(mark.getAttribute("style")).toContain("var(--mantine-color-error)");
});

test("reveals the help content in a tooltip on hover", async () => {
  const { findAllByText } = renderLabel();

  // The help text lives in the tooltip, so it is not in the always-visible body until
  // the info glyph is hovered.
  expect(screen.queryByText("Why this field matters")).toBeNull();

  fireEvent.mouseEnter(screen.getByRole("button", { name: "About the field" }));

  expect((await findAllByText("Why this field matters")).length).toBeGreaterThan(0);
});

test("a keyboard reaches the help glyph, and focusing it reveals the help", async () => {
  const { findAllByText } = renderLabel();

  // The tooltip is the help's only home, so the glyph takes focus and opens it for a reader who
  // never hovers.
  const info = screen.getByRole("button", { name: "About the field" });
  expect(info.tabIndex).toBe(0);

  act(() => {
    info.focus();
  });

  expect((await findAllByText("Why this field matters")).length).toBeGreaterThan(0);
});
