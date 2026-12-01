// @vitest-environment happy-dom

import { MantineProvider, MantineThemeProvider, ThemeIcon } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { densityThemes } from "../../theme/rules/density.js";
import { StudioToggleRow } from "./StudioToggleRow.js";

// globals:false in the vitest config: register cleanup explicitly.
afterEach(cleanup);

/**
 * The row as its two mount points mount it: inside the panel density, which is what the layers
 * panel and the POI picker both put above it. Rendered bare, the row reads Mantine's own
 * defaults, and the size this file is about would be the one nobody ships.
 */
const renderInPanel = (node: ReactNode) =>
  render(
    <MantineProvider env="test">
      <MantineThemeProvider theme={densityThemes.compact.panel}>{node}</MantineThemeProvider>
    </MantineProvider>,
  );

/** The Switch root the row classes, whose `--label-fz` is what the label actually reads at. */
const rowRoot = () => document.querySelector(".mtya-toggle-row") as HTMLElement;

test("takes its size from the density the panel around it mounts", () => {
  renderInPanel(<StudioToggleRow checked={false} label="Water" onToggle={vi.fn()} />);

  // `Switch` was the last control in a panel still reading Mantine's `sm` while every select and
  // text input beside it read `xs`. Its OUTER label sizes off the control's own size through
  // `--label-fz`, so the tier is what has to say it. A row cannot: it is mounted in an `xs`
  // dropdown and in an `sm` panel, and it cannot know which.
  expect(rowRoot().style.getPropertyValue("--label-fz")).toBe("var(--mantine-font-size-xs)");
});

test("reads at one size whether or not the row leads with a chip", () => {
  const glyph = (
    <ThemeIcon color="blue" radius="sm" size="sm" variant="filled">
      <svg aria-hidden />
    </ThemeIcon>
  );

  renderInPanel(<StudioToggleRow checked glyph={glyph} label="Parking" onToggle={vi.fn()} />);

  // The two branches of this component differ by a chip and by NOTHING else. The glyph branch
  // wraps its label in a Text, and a Text that sized itself resolved to Mantine's `md`. That is
  // how the POI picker's categories came to read two steps above the master switch directly
  // over them, inside one dropdown.
  const label = screen.getByText("Parking");
  expect(label.getAttribute("data-inherit")).toBe("true");
  expect(label.getAttribute("style") ?? "").not.toContain("--text-fz");
});

test("the comfortable tier moves it, which is what makes the size a density rather than a constant", () => {
  renderInPanel(<StudioToggleRow checked={false} label="Water" onToggle={vi.fn()} />);
  const compact = rowRoot().style.getPropertyValue("--label-fz");
  cleanup();

  render(
    <MantineProvider env="test">
      <MantineThemeProvider theme={densityThemes.comfortable.panel}>
        <StudioToggleRow checked={false} label="Water" onToggle={vi.fn()} />
      </MantineThemeProvider>
    </MantineProvider>,
  );

  // The positive control for the test above: a row that read `xs` because something else pinned
  // it would pass that one and this one would still say `xs` here.
  expect(rowRoot().style.getPropertyValue("--label-fz")).not.toBe(compact);
});
