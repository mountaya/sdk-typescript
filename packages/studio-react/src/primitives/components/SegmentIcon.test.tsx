// @vitest-environment happy-dom

import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

// Capture the position the SegmentIcon hands its Tooltip without depending on
// floating-ui to compute a placement in happy-dom: a thin Tooltip stand-in records
// the prop and renders its target inline (the label rides in the target's
// VisuallyHidden span, so the accessible-name tests still see it). The rest of
// @mantine/core stays real so Center/VisuallyHidden behave as in the app.
const tooltipPosition = vi.hoisted(() => ({ current: "" }));

vi.mock("@mantine/core", async () => {
  const actual = await vi.importActual<typeof import("@mantine/core")>("@mantine/core");

  return {
    ...actual,
    Tooltip: ({ children, position }: { children: ReactNode; position: string }) => {
      tooltipPosition.current = position;

      return children;
    },
  };
});

const { MantineProvider } = await import("@mantine/core");
const { SegmentIcon } = await import("./SegmentIcon.js");

afterEach(cleanup);

const renderIcon = (props: { color?: string; label?: string } = {}) =>
  render(
    <MantineProvider>
      <SegmentIcon color={props.color} glyph="zone-mode-circle" label={props.label ?? "Circle"} />
    </MantineProvider>,
  );

test("renders the role's glyph", () => {
  const { container } = renderIcon();

  expect(container.querySelector("svg")).toBeTruthy();
});

test("exposes the label as accessible text so the icon-only segment stays legible", () => {
  renderIcon({ label: "Sector" });

  // The name rides in a VisuallyHidden span (the segment carries no visible text), so
  // it is present in the DOM as the underlying radio's accessible name even though it
  // does not show visually.
  expect(screen.getByText("Sector")).toBeTruthy();
});

test("tints the glyph with the given color and inherits the control's when unset", () => {
  // The glyph's shapes paint with `currentColor`, so the tint is a `color` DECLARATION on
  // the svg rather than an attribute on it: `<Glyph>` takes no colour of its own, which
  // is what makes it swappable. Leaving it unset writes no style at all, which is what
  // lets the glyph inherit the segmented control's own text color.
  const { container: tinted } = renderIcon({ color: "#f03e3e" });
  expect(tinted.querySelector("svg")?.style.color).toBe("#f03e3e");

  cleanup();

  const { container: plain } = renderIcon();
  expect(plain.querySelector("svg")?.style.color).toBe("");
});

test("opens the tooltip below the segment so it never covers the control above it", () => {
  renderIcon();

  expect(tooltipPosition.current).toBe("bottom");
});
