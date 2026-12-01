// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { zoneLevelColors } from "@mountaya/elements";
import { MountayaElementsProvider } from "@mountaya/elements-react";

import { elementTranslations } from "../../../test/studioLanguages.js";
import { ZoneLevelSelect } from "./ZoneLevelSelect.js";

// The package's Vitest config leaves globals off, so cleanup is registered explicitly.
afterEach(cleanup);

const renderControl = (props: {
  disabled?: boolean;
  onChange?: (level: string) => void;
  value?: string;
}) =>
  render(
    <MountayaElementsProvider language="en" translations={elementTranslations}>
      <MantineProvider>
        <ZoneLevelSelect
          disabled={props.disabled}
          // The component's onChange is typed to ZoneEditLevel; the test stub widens
          // to string so it can record whatever the control reports.
          onChange={(level) => props.onChange?.(level)}
          value={(props.value ?? "info") as never}
        />
      </MantineProvider>
    </MountayaElementsProvider>,
  );

test("renders the four severity levels as icon segments with accessible names", () => {
  const { container } = renderControl({ value: "info" });

  // Each level is an icon segment; the level name rides as the radio's accessible
  // name (a VisuallyHidden label) so the icon-only control stays legible, and a
  // glyph of the registry paints each segment.
  for (const name of ["Info", "Resolved", "Warning", "Danger"]) {
    expect(screen.getByRole("radio", { name })).toBeTruthy();
  }

  expect(container.querySelectorAll("svg").length).toBe(4);
});

test("the group of segments is named by the field's label", () => {
  renderControl({});

  expect(screen.getByRole("radiogroup", { name: "Severity" })).toBeTruthy();
});

test("picking a level reports it", () => {
  const onChange = vi.fn();
  renderControl({ onChange, value: "info" });

  fireEvent.click(screen.getByText("Danger"));

  expect(onChange).toHaveBeenCalledWith("danger");
});

test("tints each level glyph with the shared zone palette so a swatch can't drift from the painted color", () => {
  const { container } = renderControl({ value: "info" });

  // Each severity glyph paints in its zoneLevelColors hue, the one source the engine and
  // the tiles also read. The hue is a `color` DECLARATION on the svg rather than an
  // attribute: the glyph comes through the icon seam, which paints from `currentColor` and
  // takes no colour of its own, which is what lets a licensee swap the set without losing
  // the palette.
  const tints = Array.from(container.querySelectorAll("svg")).map((svg) => svg.style.color);
  for (const level of ["info", "resolved", "warning", "danger"] as const) {
    expect(tints).toContain(zoneLevelColors[level]);
  }
});

test("disabled freezes every segment", () => {
  renderControl({ disabled: true, value: "info" });

  const radios = screen.getAllByRole("radio") as HTMLInputElement[];
  expect(radios.length).toBe(4);
  expect(radios.every((radio) => radio.disabled)).toBe(true);
});
