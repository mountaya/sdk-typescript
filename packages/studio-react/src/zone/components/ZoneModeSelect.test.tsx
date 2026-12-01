// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { MountayaElementsProvider } from "@mountaya/elements-react";

import { elementTranslations } from "../../../test/studioLanguages.js";
import { ZoneModeSelect } from "./ZoneModeSelect.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

const renderControl = (props: {
  locked?: boolean;
  onChange?: (mode: string) => void;
  value: string | null;
}) =>
  render(
    <MountayaElementsProvider language="en" translations={elementTranslations}>
      <MantineProvider>
        <ZoneModeSelect
          locked={props.locked ?? false}
          // The component's onChange is typed to ZoneEditMode; the test stub
          // widens to string so it can record whatever the control reports.
          onChange={(mode) => props.onChange?.(mode)}
          value={props.value as never}
        />
      </MantineProvider>
    </MountayaElementsProvider>,
  );

test("renders the five zone shapes as icon segments with accessible names", () => {
  const { container } = renderControl({ value: null });

  // Each shape is an icon segment; the shape name rides as the radio's accessible
  // name (a VisuallyHidden label) so the icon-only control stays legible, and a
  // glyph of the registry paints each of the five segments.
  for (const name of ["Circle", "Polygon", "Sector", "Sensor", "Freehand"]) {
    expect(screen.getByRole("radio", { name })).toBeTruthy();
  }

  expect(container.querySelectorAll("svg").length).toBe(5);
});

test("the group of segments is named by the field's label", () => {
  renderControl({ value: null });

  expect(screen.getByRole("radiogroup", { name: "Shape" })).toBeTruthy();
});

test("picking a shape reports the mode", () => {
  const onChange = vi.fn();
  renderControl({ onChange, value: null });

  fireEvent.click(screen.getByText("Sector"));

  expect(onChange).toHaveBeenCalledWith("sector");
});

test("locked disables every segment so the mode cannot change after a shape is chosen", () => {
  renderControl({ locked: true, value: "polygon" });

  // SegmentedControl renders radio inputs; when locked they are all disabled, so
  // the immutable mode reads but cannot be re-picked.
  const radios = screen.getAllByRole("radio") as HTMLInputElement[];
  expect(radios.length).toBeGreaterThan(0);
  expect(radios.every((radio) => radio.disabled)).toBe(true);
});

test("always shows the fixed-shape hint, even before a shape is picked", () => {
  renderControl({ value: null });

  // The hint that the shape locks once drawing starts reads upfront, in the same
  // dimmed chrome as the visibility control, shown whether or not a shape is set.
  expect(
    screen.getByText("The shape type is fixed once drawing starts and can't be changed."),
  ).toBeTruthy();
});
