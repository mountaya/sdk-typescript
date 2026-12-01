// @vitest-environment happy-dom
//
// How the stand-in is drawn: the field it stands in as, under each theme scope a host gives it.
// `DateTimeInput.test.tsx` holds what the stand-in says. `lazy` suspends once per module
// registry, so a case takes the control over a new one (`test/freshModules.ts`) and sees a
// stand-in whatever ran before it.

import { createTheme, MantineProvider, MantineThemeProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { importAfresh } from "../../../test/freshModules.js";
import { StudioFormStack } from "../../panels/components/StudioFormStack.js";

// globals:false in the web vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

// Mantine's DateTimePicker input reads matchMedia and ResizeObserver at mount, and happy-dom
// provides neither.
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

/** Half past nine in the morning of January 15, built from local parts so no zone moves it. */
const morning = new Date(2026, 0, 15, 9, 30);

/**
 * A host's theme that draws its date pickers its own way, through the picker's theme key: the
 * key a studio form stack sizes the picker by.
 */
const hostTheme = createTheme({
  components: {
    DateTimePicker: { defaultProps: { radius: "xl", size: "lg", variant: "filled" } },
  },
});

/**
 * A host's theme that sets the key of Mantine's plain input base. No date picker reads that key,
 * so a stand-in that read it would be drawn unlike the picker that replaces it.
 */
const inputBaseTheme = createTheme({
  components: {
    InputBase: { defaultProps: { radius: "xl", size: "xl", variant: "filled" } },
  },
});

/**
 * A host's theme that draws every date picker's field through the key their shared base reads.
 * The picker states its own size, so the base's key reaches its radius and its variant.
 */
const pickerBaseTheme = createTheme({
  components: {
    PickerInputBase: { defaultProps: { radius: "xl", size: "xl", variant: "filled" } },
  },
});

/** The stand-in for the field under `label`: the labelled control that is marked busy. */
const standIn = (label: string): HTMLButtonElement =>
  screen.getByLabelText<HTMLButtonElement>(label, { selector: "button[aria-busy='true']" });

/** The picker's trigger under `label`, once the calendar's chunk has loaded. */
const field = (label: string): Promise<HTMLButtonElement> =>
  screen.findByLabelText<HTMLButtonElement>(label, { selector: "button:not([aria-busy])" });

/**
 * drawing reads what decides the box of a Mantine input: the size its label is set in, the size,
 * the variant and the radius of the field under it, and whether the field keeps room on its
 * right, as the picker does for its clear button. An unset radius reads as "".
 */
const drawing = (control: HTMLElement) => {
  const root = control.closest(".mantine-InputWrapper-root");
  const wrapper = control.closest<HTMLElement>(".mantine-Input-wrapper");

  return {
    clearRoom: wrapper?.hasAttribute("data-with-right-section") ?? null,
    label: root?.querySelector("label")?.getAttribute("data-size") ?? null,
    radius: wrapper?.style.getPropertyValue("--input-radius") ?? null,
    size: wrapper?.getAttribute("data-size") ?? null,
    variant: wrapper?.getAttribute("data-variant") ?? null,
  };
};

test("a stand-in is drawn as the picker that replaces it, whatever the theme makes of the picker", async () => {
  // Three theme scopes in the one render that shows a stand-in: a bare field, as a waypoint
  // surface mounts it; a field in a studio form stack, which sizes the picker by its theme key
  // (`xs` at the default compact density); and a field under a host's own theme for the picker.
  // A stand-in the key does not reach is drawn at Mantine's defaults, and the form moves when
  // the calendar's chunk lands.
  //
  // The picker keeps room for its clear button while it holds a value and is enabled, so the
  // fields also cover a dated one, an empty one and a disabled one. A stand-in without that
  // room is narrower wherever a field is sized to its content, and its neighbour moves.
  const { DateTimeInput } = await importAfresh(() => import("./DateTimeInput.js"));
  render(
    <MantineProvider>
      <DateTimeInput label="Cut-off" onChange={() => {}} value={morning} />
      <StudioFormStack>
        <DateTimeInput label="Start" onChange={() => {}} value={morning} />
      </StudioFormStack>
      <MantineThemeProvider theme={hostTheme}>
        <DateTimeInput label="Opens" onChange={() => {}} value={null} />
      </MantineThemeProvider>
      <DateTimeInput disabled label="Closed" onChange={() => {}} value={morning} />
      {/* Two keys a host's theme may set beside the picker's own. The picker reads the key of
          its shared base and never the key of the plain input base, and so does the stand-in. */}
      <MantineThemeProvider theme={inputBaseTheme}>
        <DateTimeInput label="Leaves" onChange={() => {}} value={morning} />
      </MantineThemeProvider>
      <MantineThemeProvider theme={pickerBaseTheme}>
        <DateTimeInput label="Returns" onChange={() => {}} value={morning} />
      </MantineThemeProvider>
    </MantineProvider>,
  );

  const before = {
    bare: drawing(standIn("Cut-off")),
    disabled: drawing(standIn("Closed")),
    formStack: drawing(standIn("Start")),
    hostTheme: drawing(standIn("Opens")),
    inputBaseKey: drawing(standIn("Leaves")),
    pickerBaseKey: drawing(standIn("Returns")),
  };
  const after = {
    bare: drawing(await field("Cut-off")),
    disabled: drawing(await field("Closed")),
    formStack: drawing(await field("Start")),
    hostTheme: drawing(await field("Opens")),
    inputBaseKey: drawing(await field("Leaves")),
    pickerBaseKey: drawing(await field("Returns")),
  };

  // The picker first, so each scope is known to draw it differently and the comparison below
  // cannot pass on three fields that all read Mantine's defaults.
  expect(after).toEqual({
    bare: { clearRoom: true, label: "sm", radius: "", size: "sm", variant: "default" },
    disabled: { clearRoom: false, label: "sm", radius: "", size: "sm", variant: "default" },
    formStack: { clearRoom: true, label: "xs", radius: "", size: "xs", variant: "default" },
    hostTheme: {
      clearRoom: false,
      label: "lg",
      radius: "var(--mantine-radius-xl)",
      size: "lg",
      variant: "filled",
    },
    inputBaseKey: { clearRoom: true, label: "sm", radius: "", size: "sm", variant: "default" },
    pickerBaseKey: {
      clearRoom: true,
      label: "sm",
      radius: "var(--mantine-radius-xl)",
      size: "sm",
      variant: "filled",
    },
  });
  expect(before).toEqual(after);
});
