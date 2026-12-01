// @vitest-environment happy-dom

import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

// happy-dom runs no floating-ui, so a real Tooltip never resolves its position into a
// readable attribute. A spy stands in for Tooltip, recording the label + position the
// counter hands it and rendering its target inline, so the capped counter's tooltip and
// its right anchor are asserted on the recorded props. The rest of @mantine/core stays
// real so Group/Stack/Text behave as in the app.
const tooltipSpy = vi.hoisted(() => vi.fn());

vi.mock("@mantine/core", async () => {
  const actual = await vi.importActual<typeof import("@mantine/core")>("@mantine/core");

  return {
    ...actual,
    Tooltip: ({
      children,
      label,
      position,
    }: {
      children: ReactNode;
      label: ReactNode;
      position?: string;
    }) => {
      tooltipSpy({ label, position });

      return children;
    },
  };
});

const { MantineProvider } = await import("@mantine/core");
const { EditorListSection } = await import("./EditorListSection.js");

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

beforeEach(() => tooltipSpy.mockClear());

const renderSection = (count: number, children: ReactNode) =>
  render(
    <MantineProvider>
      <EditorListSection count={count} label="Segments">
        {children}
      </EditorListSection>
    </MantineProvider>,
  );

test("renders the section label and the count", () => {
  renderSection(3, <div>row</div>);

  expect(screen.getByText("Segments")).toBeTruthy();
  expect(screen.getByText("3")).toBeTruthy();
});

test("the section label reads as a form input label: dimmed, xs, medium weight, NOT the uppercase section-label variant", () => {
  renderSection(3, <div>row</div>);

  const label = screen.getByText("Segments");

  // The label matches the normalized input labels: dimmed color, xs font size, and
  // medium weight, surfaced by Mantine's style props as inline declarations (fz →
  // font-size, fw → font-weight, c → color). CSS (text-transform) is what renders
  // text uppercase, so the visual casing is not observable in happy-dom: the
  // absence of the section-label variant is the observable signal that it does not
  // take the uppercase treatment.
  const style = label.getAttribute("style") ?? "";
  expect(style).toContain("font-size: var(--mantine-font-size-xs)");
  expect(style).toContain("font-weight: 500");
  expect(style).toContain("color: var(--mantine-color-dimmed)");

  // It is a plain Text, not the shared uppercase section-label variant (which the
  // nav + other panels use): no variant is stamped on the element.
  expect(label.getAttribute("data-variant")).toBeNull();
});

test("wraps the rows in a bordered box whose direct children are divider-separated", () => {
  const { container } = renderSection(
    2,
    <>
      <div>first</div>
      <div>second</div>
    </>,
  );

  // The box is the EditorListSection.module box class; its direct children are the
  // rows. The CSS module hashes the class name, so it is matched by substring.
  const box = container.querySelector(".mtya-editor-list") as HTMLElement;
  expect(box).toBeTruthy();
  expect(box.children).toHaveLength(2);
  expect(box.textContent).toContain("first");
  expect(box.textContent).toContain("second");
});

test("an empty list still renders the header and an empty box", () => {
  const { container } = renderSection(0, null);

  // The label still shows, and the box renders with no rows so the section's
  // footprint is stable before the first row lands.
  expect(screen.getByText("Segments")).toBeTruthy();

  const box = container.querySelector(".mtya-editor-list") as HTMLElement;
  expect(box).toBeTruthy();
  expect(box.children).toHaveLength(0);
});

test("hides the count when the list is empty", () => {
  renderSection(0, null);

  // A zero count earns no place in the header: only the label shows, so the
  // header reads as a plain section label rather than a stray "0".
  expect(screen.getByText("Segments")).toBeTruthy();
  expect(screen.queryByText("0")).toBeNull();
});

test("shows the count once the list has rows", () => {
  renderSection(2, <div>row</div>);

  // With at least one row the count appears beside the label.
  expect(screen.getByText("Segments")).toBeTruthy();
  expect(screen.getByText("2")).toBeTruthy();
});

test("a capped list renders the counter as X/Y and keeps it visible at zero", () => {
  render(
    <MantineProvider>
      <EditorListSection count={0} label="Segments" limit={2}>
        <div>row</div>
      </EditorListSection>
    </MantineProvider>,
  );

  // The cap stays on screen before the first row lands, so the ceiling reads as "0/2"
  // rather than dropping to nothing the way an uncapped empty section does.
  expect(screen.getByText("0/2")).toBeTruthy();
  expect(screen.queryByText("0")).toBeNull();
});

test("a capped counter is wrapped in a right-anchored tooltip that names the cap", () => {
  render(
    <MantineProvider>
      <EditorListSection
        count={2}
        label="Segments"
        limit={2}
        limitTooltip="Up to 2 segments per itinerary."
      >
        <div>row</div>
      </EditorListSection>
    </MantineProvider>,
  );

  // The counter shows the count against the cap and hands the tooltip the explanatory
  // copy, anchored to the right so it opens away from the panel body.
  expect(screen.getByText("2/2")).toBeTruthy();
  expect(tooltipSpy).toHaveBeenCalledWith({
    label: "Up to 2 segments per itinerary.",
    position: "right",
  });
});

test("a capped counter without explanatory copy renders bare, with no tooltip", () => {
  render(
    <MantineProvider>
      <EditorListSection count={1} label="Segments" limit={2}>
        <div>row</div>
      </EditorListSection>
    </MantineProvider>,
  );

  // The cap still shows, but with no copy there is nothing to explain, so no tooltip is
  // ever mounted around it.
  expect(screen.getByText("1/2")).toBeTruthy();
  expect(tooltipSpy).not.toHaveBeenCalled();
});

test("an uncapped list keeps the bare count and never renders the cap tooltip", () => {
  render(
    <MantineProvider>
      <EditorListSection count={3} label="Segments">
        <div>row</div>
      </EditorListSection>
    </MantineProvider>,
  );

  // With no limit the header keeps the bare count and the tooltip is never involved, so
  // the shared shell reads unchanged for the waypoint and import-draft lists.
  expect(screen.getByText("3")).toBeTruthy();
  expect(screen.queryByText("3/3")).toBeNull();
  expect(tooltipSpy).not.toHaveBeenCalled();
});
