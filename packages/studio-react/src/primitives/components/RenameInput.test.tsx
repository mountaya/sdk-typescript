// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { MantineProvider, MantineThemeProvider } from "@mantine/core";
import { act, cleanup, type RenderResult, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { densityThemes } from "../../theme/rules/density.js";
import { RenameInput } from "./RenameInput.js";

/**
 * Rendering a component the way a consumer mounts one: a `MantineProvider` and nothing
 * else. Mantine components read their theme through context and several (`Popover`, `Menu`,
 * anything portalled) do not render at all without one, so a test that skipped it would
 * assert against an empty container and pass for the wrong reason.
 *
 * No `MountayaElementsProvider`: `useMountayaStrings` resolves DEFAULT_STRINGS without one, so
 * what a test sees is the English copy these components ship with, which is what a consumer
 * gets before overriding anything.
 *
 * Inlined per test file rather than shared. A helper module importing
 * `@testing-library/react` would either ship (putting a devDependency on a consumer's
 * resolution path) or be named `.test.tsx` to avoid that, and a `.test` file imported by
 * another re-registers its own tests inside it.
 */
const renderUi = (ui: ReactNode): RenderResult => render(<MantineProvider>{ui}</MantineProvider>);

// globals:false in this package's vitest config: register cleanup explicitly.
afterEach(cleanup);

// A test that fakes the clock hands it back here as well as at its own end, so one that fails
// midway leaves the next test the real clock.
afterEach(() => {
  vi.useRealTimers();
});

/**
 * renameColumn is the field's own Stack. Mantine injects its stylesheets as the
 * container's leading children, so the rendered tree is reached by class rather than
 * by position.
 */
const renameColumn = (container: HTMLElement): HTMLElement =>
  container.querySelector(".mantine-Stack-root") as HTMLElement;

const noopHandlers = {
  onBlur: vi.fn(),
  onChange: vi.fn(),
  onKeyDown: vi.fn(),
};

test("the column publishes every rename property the stylesheet reads", () => {
  // The one assertion that could not be satisfied by two sides agreeing on the wrong name.
  //
  // The tokens below are the whole mechanism by which the field and the resting name are
  // the same box: the component writes them as custom properties and the package's
  // `styles.css` reads them back on `.mtya-rename-column` and `.mtya-rename-input`. Nothing
  // bridges the two (the build ships the stylesheet as written), so a property spelled one
  // way in the component and another in the CSS resolves invalid-at-computed-value-time, the
  // field silently inherits the wrapper's type instead, and the row grows by the difference.
  // That is not a failure any rendering assertion sees, because nothing throws and nothing
  // is missing; it just reads as a pixel of drift on open.
  //
  // So the names are DERIVED from the stylesheet rather than restated here. A test that
  // spelled them would pass while the two sides disagreed.
  const stylesheet = readFileSync(join(import.meta.dirname, "..", "..", "styles.css"), "utf8");
  const consumed = new Set(
    [...stylesheet.matchAll(/var\((--mtya-rename-[a-z-]+)\)/g)].map((match) => match[1] as string),
  );

  // The positive control. Both assertions below are "every X is in Y", so a regex that
  // stopped matching would report perfect agreement about nothing.
  expect(consumed.size).toBeGreaterThanOrEqual(3);

  const { container } = renderUi(
    <RenameInput
      ariaLabel="Rename"
      errorMessage="Between 2 and 30 characters"
      fw={500}
      {...noopHandlers}
      size="sm"
      value="Alpine crossing"
    />,
  );

  const column = renameColumn(container);
  const unset = [...consumed].filter((name) => column.style.getPropertyValue(name) === "").sort();

  expect(
    unset,
    "The stylesheet reads a rename property the column never sets, so the field falls back " +
      "to Mantine's own type and the row grows when a rename opens.",
  ).toEqual([]);
});

test("the field inherits its type from the column rather than spelling its own", () => {
  const { container } = renderUi(
    <RenameInput
      ariaLabel="Rename"
      errorMessage="Between 2 and 30 characters"
      {...noopHandlers}
      value="Alpine crossing"
    />,
  );

  // A form control does not inherit type by default, and Mantine gives an input a font
  // size and a line height keyed to the CONTROL's size rather than to the text it is
  // standing in for. A field that spelled its own would agree with the xs list rows and
  // drift a pixel or two from every other caller, nudging the row taller the moment a
  // rename opened. Inheriting is what makes the two boxes the same box.
  const input = screen.getByRole("textbox", { name: "Rename" });
  expect(input.getAttribute("style") ?? "").not.toContain("font-size");

  // The column carries the resting name's tokens, which is where the field reads them.
  expect(renameColumn(container).style.getPropertyValue("--mtya-rename-fz")).toBe(
    "var(--mantine-font-size-xs)",
  );
});

test("the caller states the resting size and weight, and the column takes them", () => {
  const { container } = renderUi(
    <RenameInput
      ariaLabel="Rename"
      errorMessage="Between 2 and 30 characters"
      fw={500}
      {...noopHandlers}
      size="sm"
      value="Alpine crossing"
    />,
  );

  // The editor header's title rests at sm/500 while every list row rests at xs, so the
  // pair is the caller's to state: the field cannot know which name it is replacing.
  const column = renameColumn(container);
  expect(column.style.getPropertyValue("--mtya-rename-fw")).toBe("500");
  expect(column.style.getPropertyValue("--mtya-rename-fz")).toBe("var(--mantine-font-size-sm)");
  expect(column.style.getPropertyValue("--mtya-rename-lh")).toBe("var(--mantine-line-height-sm)");
});

test("the column stacks the field over its details with no gap by default", () => {
  const { container } = renderUi(
    <RenameInput
      ariaLabel="Rename"
      details={<span>12 km</span>}
      errorMessage="Between 2 and 30 characters"
      {...noopHandlers}
      value="Alpine crossing"
    />,
  );

  // The common resting layout is a name and a dimmed line stacked as plain blocks
  // inside one button, with no gap between them. A column that spent `xxs` there would
  // grow the segment and waypoint rows by exactly that much the instant a rename
  // opened, which is the vertical shift the field exists to avoid.
  expect(renameColumn(container).style.getPropertyValue("--stack-gap")).toBe("0rem");
});

test("a caller whose resting name column is a Stack hands over that Stack's gap", () => {
  const { container } = renderUi(
    <RenameInput
      ariaLabel="Rename"
      details={<span>12 km</span>}
      errorMessage="Between 2 and 30 characters"
      gap="xxs"
      {...noopHandlers}
      value="Alpine crossing"
    />,
  );

  // The itinerary list row rests inside a Stack of its own, so its field reproduces
  // that spacing instead of the default.
  expect(renameColumn(container).style.getPropertyValue("--stack-gap")).toBe(
    "var(--mantine-spacing-xxs)",
  );
});

test("the field claims focus a task after mounting, not during the commit that opened it", () => {
  vi.useFakeTimers();

  try {
    renderUi(
      <RenameInput
        ariaLabel="Rename"
        errorMessage="Between 2 and 30 characters"
        {...noopHandlers}
        value="Alpine crossing"
      />,
    );

    const input = screen.getByRole("textbox", { name: "Rename" });

    // Opening a rename from a menu item renders the field and closes the menu in ONE
    // commit, and Mantine's menu then returns focus to its trigger, but only if the
    // element focused when it closed is still the focused one. Claiming focus during
    // that commit would satisfy the check and hand focus straight back, so the field
    // would revert to text a few milliseconds after the user asked for it.
    expect(document.activeElement).not.toBe(input);

    act(() => {
      vi.runAllTimers();
    });

    expect(document.activeElement).toBe(input);
    // The whole name is selected, so typing replaces it.
    expect((input as HTMLInputElement).selectionStart).toBe(0);
    expect((input as HTMLInputElement).selectionEnd).toBe("Alpine crossing".length);
  } finally {
    vi.useRealTimers();
  }
});

test("an invalid draft swaps the details line for the reason, in red", () => {
  renderUi(
    <RenameInput
      ariaLabel="Rename"
      details={<span>12 km</span>}
      errorMessage="Between 2 and 30 characters"
      {...noopHandlers}
      value="A"
    />,
  );

  // A one-character name is one the backend would reject, so the field stays open with
  // the reason where the metadata was: the row never grows a line to say it.
  expect(screen.getByText("Between 2 and 30 characters")).toBeTruthy();
  expect(screen.queryByText("12 km")).toBeNull();
});

test("an invalid draft marks the field invalid and describes it by the reason", () => {
  renderUi(
    <RenameInput
      ariaLabel="Rename"
      details={<span>12 km</span>}
      errorMessage="Between 2 and 30 characters"
      {...noopHandlers}
      value="A"
    />,
  );

  // The attribute is what assistive technology hears and what the stylesheet outlines in red.
  const field = screen.getByRole("textbox", { name: "Rename" });
  expect(field.getAttribute("aria-invalid")).toBe("true");
  const reason = screen.getByText("Between 2 and 30 characters");
  expect(reason.id).not.toBe("");
  expect(field.getAttribute("aria-errormessage")).toBe(reason.id);
  // The typed name keeps its colour: the reason beneath it and the outline say what is wrong.
  expect(field.hasAttribute("data-error")).toBe(false);
});

test("a valid draft is marked neither invalid nor described by a reason", () => {
  renderUi(
    <RenameInput
      ariaLabel="Rename"
      details={<span>12 km</span>}
      errorMessage="Between 2 and 30 characters"
      {...noopHandlers}
      value="Alpine crossing"
    />,
  );

  const field = screen.getByRole("textbox", { name: "Rename" });
  expect(field.getAttribute("aria-invalid")).not.toBe("true");
  expect(field.hasAttribute("aria-errormessage")).toBe(false);
});

test("under the run lock's theme the field is disabled at the element, as every text input is", () => {
  // The theme a locked panel mounts disables every TextInput by default. A field that is drawn
  // disabled and stays typeable is a control the lock does not hold.
  render(
    <MantineProvider>
      <MantineThemeProvider theme={densityThemes.compact.lockedPanel}>
        <RenameInput
          ariaLabel="Rename"
          errorMessage="Between 2 and 30 characters"
          {...noopHandlers}
          value="Alpine crossing"
        />
      </MantineThemeProvider>
    </MantineProvider>,
  );

  const field = screen.getByLabelText<HTMLInputElement>("Rename");
  expect({
    drawnDisabled: field.hasAttribute("data-disabled"),
    nativelyDisabled: field.disabled,
  }).toEqual({ drawnDisabled: true, nativelyDisabled: true });
});
