// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { type SegmentOption, SegmentSelect } from "./SegmentSelect.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

/** The two segments every case offers, as a caller holds them: a list it does not mutate. */
const options: readonly SegmentOption[] = [
  { label: "Day 1", value: "seg-a" },
  { label: "Day 2", value: "seg-b" },
];

const renderSelect = (
  value: string | null,
  onChange: (segmentId: string | null) => void,
  props: { ariaLabel?: string; label?: string; size?: "xs" | "sm" } = { ariaLabel: "Segment" },
) =>
  render(
    <MantineProvider>
      <SegmentSelect
        allSegmentsLabel="All segments"
        ariaLabel={props.ariaLabel}
        label={props.label}
        onChange={onChange}
        options={options}
        size={props.size}
        value={value}
      />
    </MantineProvider>,
  );

test("a null value renders the all-segments sentinel option as the selection", () => {
  renderSelect(null, vi.fn());

  expect(screen.getByDisplayValue("All segments")).toBeTruthy();
});

test("choosing the all-segments row yields null at the boundary, never the sentinel string", () => {
  const onChange = vi.fn();
  renderSelect("seg-a", onChange);

  fireEvent.click(screen.getByDisplayValue("Day 1"));
  fireEvent.click(screen.getByText("All segments"));

  expect(onChange).toHaveBeenCalledWith(null);
});

test("choosing a real segment yields its id", () => {
  const onChange = vi.fn();
  renderSelect(null, onChange);

  fireEvent.click(screen.getByDisplayValue("All segments"));
  fireEvent.click(screen.getByText("Day 2"));

  expect(onChange).toHaveBeenCalledWith("seg-b");
});

test("with no visible label the control still exposes the accessible name", () => {
  // The elevation panel renders the chooser label-less for vertical alignment, so
  // the ariaLabel is what names the control for assistive tech. No visible label
  // row renders, but the input carries the aria-label.
  renderSelect(null, vi.fn(), { ariaLabel: "Segment" });

  const input = screen.getByDisplayValue("All segments");
  expect(input.getAttribute("aria-label")).toBe("Segment");
});

test("a visible label falls through as the accessible name when no ariaLabel is given", () => {
  // With no explicit ariaLabel the visible label doubles as the accessible name, so
  // a labelled Select needs no extra aria wiring.
  renderSelect(null, vi.fn(), { label: "Segment" });

  const input = screen.getByDisplayValue("All segments");
  expect(input.getAttribute("aria-label")).toBe("Segment");
});

test("the size prop forwards to the Select so a tight context can run it compact", () => {
  const { container } = renderSelect(null, vi.fn(), { ariaLabel: "Segment", size: "xs" });

  // Mantine stamps the size token as data-size on the Select wrapper, so passing
  // size lets the elevation panel drop the chooser to the compact tier.
  expect(container.querySelector('[data-size="xs"]')).toBeTruthy();
});

test("the size defaults to sm, preserving the form chooser height when no size is passed", () => {
  const { container } = renderSelect(null, vi.fn());

  expect(container.querySelector('[data-size="sm"]')).toBeTruthy();
});

test("the downward dropdown variant keeps the same null<->id boundary for a dialog caller", () => {
  // A centered dialog (the export modal) opens the list downward with flip on; the
  // boundary contract must be untouched by that positioning change.
  const onChange = vi.fn();
  render(
    <MantineProvider>
      <SegmentSelect
        allSegmentsLabel="All segments"
        ariaLabel="Segment"
        dropdownPosition="bottom"
        flip
        onChange={onChange}
        options={[
          { label: "Day 1", value: "seg-a" },
          { label: "Day 2", value: "seg-b" },
        ]}
        value="seg-a"
      />
    </MantineProvider>,
  );

  fireEvent.click(screen.getByDisplayValue("Day 1"));
  fireEvent.click(screen.getByText("All segments"));

  expect(onChange).toHaveBeenCalledWith(null);
});
