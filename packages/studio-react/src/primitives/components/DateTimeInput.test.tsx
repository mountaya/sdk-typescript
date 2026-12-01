// @vitest-environment happy-dom

import { MantineProvider } from "@mantine/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { createIntlFormatters, type StudioFormatters } from "@mountaya/studio/seams";

import { importAfresh } from "../../../test/freshModules.js";
import { StudioProvider } from "../../headless/providers/studio.js";
import { DateTimeInput } from "./DateTimeInput.js";

// globals:false in the web vitest config: register cleanup explicitly.
afterEach(cleanup);

// Mantine's DateTimePicker input (a PickerInputBase) reads matchMedia + ResizeObserver
// at mount; happy-dom provides neither, so stub both so the field renders without
// throwing.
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

const renderInput = (
  props: {
    disabled?: boolean;
    error?: string;
    formatters?: StudioFormatters;
    onChange?: (value: Date | null) => void;
    value?: Date | null;
  } = {},
) =>
  render(
    <MantineProvider>
      {/* The provider carries the formatting seam, which is where the field's pattern comes
          from. Omitted below, the context default applies (`createDefaultStudioSeams()`, which
          is English), and that is the case every other test here is about. */}
      <StudioProvider
        behavior={{ seams: props.formatters ? { formatters: props.formatters } : undefined }}
      >
        <DateTimeInput
          disabled={props.disabled}
          error={props.error}
          label="Start"
          onChange={props.onChange ?? (() => {})}
          value={props.value ?? null}
        />
      </StudioProvider>
    </MantineProvider>,
  );

/**
 * standIn returns a field as it reads while the calendar's chunk loads: the labelled control
 * that is marked busy.
 */
const standIn = (label: string): HTMLButtonElement | null =>
  screen.queryByLabelText<HTMLButtonElement>(label, { selector: "button[aria-busy='true']" });

/**
 * field resolves the picker's trigger by its accessible label, once the calendar's chunk has
 * loaded and the picker has replaced the stand-in. The DateTimePicker renders its value as a
 * `<button>` (the popover trigger) whose text content is the formatted value, where a text
 * `<input>` would carry it in `.value`, so the displayed value is read off textContent.
 */
const field = (label = "Start"): Promise<HTMLButtonElement> =>
  screen.findByLabelText<HTMLButtonElement>(label, { selector: "button:not([aria-busy])" });

test("renders the field under its label", async () => {
  renderInput();

  expect(await field()).toBeTruthy();
});

test("renders a null value as an empty field (an explicit no-bound)", async () => {
  renderInput({ value: null });

  // No value renders the placeholder slot, so the trigger carries no formatted text.
  expect((await field()).textContent).toBe("");
});

test("renders a Date as its local wall-clock in the locale's field pattern", async () => {
  // Built from local parts so the round-trip is timezone-independent: whatever the
  // test's zone, a Date at 9:30 in the morning of Jan 15 formats to that same local
  // moment. This proves the Date→string conversion (a UTC-shift back to local digits)
  // feeds the picker the right wall-clock and the pattern renders it.
  //
  // The pattern comes off `seams.formatters.dateTimePattern()` rather than a literal
  // `"MMM D, YYYY h:mm A"` carried by the field. That literal is English month names in
  // US field order, rendered unchanged to a French reader in a studio that translates
  // every word around it. Numeric because a field is TYPED into, and because an abbreviated
  // month would render in English whatever the pattern says: `dayjs` has no month data for
  // a locale nobody loaded.
  renderInput({ value: morning });

  expect(spaced((await field()).textContent)).toBe("01/15/2026, 09:30 AM");
});

/**
 * The rendered text with every space normalised to an ASCII one.
 *
 * The separator before an `en` day period is CLDR's and therefore the RUNTIME's: Node 24 emits
 * U+202F here and Node 26 emits a plain space, so an assertion that pinned it was a test of
 * which Node ran it. It failed on one leg of the CI matrix with a diff that renders identically
 * in a terminal, which is the worst way for a test to be wrong.
 *
 * What is under test is the pattern the host's formatters hand back and the wall-clock the field
 * renders through it. Neither is a claim about which space ICU chose. The pattern's own suite
 * (`@mountaya/studio`'s `formatters.test.ts`) keeps a separate assertion that the separator IS
 * whitespace, so normalising here loses nothing.
 */
const spaced = (text: string | null) => (text ?? "").replace(/\p{White_Space}/gu, " ");

test("renders an afternoon Date with the PM marker", async () => {
  // A second local moment pins the 12-hour formatting: 14:05 reads as 02:05 PM.
  renderInput({ value: new Date(2026, 6, 4, 14, 5) });

  expect(spaced((await field()).textContent)).toBe("07/04/2026, 02:05 PM");
});

test("an instant is shifted by its own zone offset, in minutes, before the picker reads it", async () => {
  // The two cases above hold in the zone the suite runs in, and in UTC the offset is zero, so
  // they would pass whatever the minutes were multiplied by. The offset here is the instant's
  // own: 04:00 UTC in a zone five and a half hours ahead is half past nine on the wall clock.
  const value = new Date(Date.UTC(2026, 0, 15, 4, 0));
  Object.defineProperty(value, "getTimezoneOffset", { value: () => -330 });
  renderInput({ value });

  expect(spaced((await field()).textContent)).toBe("01/15/2026, 09:30 AM");
});

test("a host that formats differently gets a field that reads and parses differently", async () => {
  // The half no assertion above can make: the pattern is the HOST's. A French studio gets a
  // day-first, 24-hour field, and the same Date reads as something a French reader would type.
  renderInput({ formatters: createIntlFormatters("fr-FR"), value: new Date(2026, 0, 15, 14, 5) });

  expect((await field()).textContent).toBe("15/01/2026 14:05");
});

test("clearing the field reports null (an explicit no-bound)", async () => {
  const onChange = vi.fn();
  // A bound value renders the clear button (clearable shows it only when there is a
  // value); clicking it parses the empty picker value back to null, the unbounded
  // start/end an absent window bound carries. The clear button is the second control
  // rendered (the labeled trigger is the first), so pick the button that is not the
  // labeled field.
  const { container } = renderInput({ onChange, value: morning });

  const trigger = await field();
  const buttons = Array.from(container.querySelectorAll("button"));
  const clearButton = buttons.find((button) => button !== trigger);
  expect(clearButton).toBeTruthy();
  fireEvent.click(clearButton as HTMLButtonElement);

  expect(onChange).toHaveBeenLastCalledWith(null);
});

test("shows the error beneath the field", async () => {
  renderInput({ error: "The end must be on or after the start." });

  await field();
  expect(screen.getByText("The end must be on or after the start.")).toBeTruthy();
});

test("disabled freezes the field", async () => {
  renderInput({ disabled: true });

  expect((await field()).disabled).toBe(true);
});

test("a Date that holds no instant reads as an empty field in the picker", async () => {
  renderInput({ value: new Date("no instant") });

  // The picker turns its value into wall-clock digits, which an instant that is none has not:
  // read as no bound, the field is empty where the render would otherwise throw.
  expect((await field()).textContent?.trim()).toBe("");
});

test("a field stands in for the picker until the calendar's chunk loads", async () => {
  // Last in the file on purpose, after every case that loaded the calendar's chunk. `lazy`
  // suspends once per module registry, so the control is imported over a new one: a stand-in
  // shows again, whatever ran before. Three fields in the render: a bound, an absent one and an
  // unreadable one.
  const { DateTimeInput: FreshDateTimeInput } = await importAfresh(
    () => import("./DateTimeInput.js"),
  );
  const onChange = vi.fn();
  render(
    <MantineProvider>
      <FreshDateTimeInput
        error="The end must be on or after the start."
        label="Start"
        onChange={onChange}
        value={morning}
      />
      <FreshDateTimeInput label="End" onChange={onChange} placeholder="No end" value={null} />
      {/* A Date that holds no instant, as `new Date` answers for text it cannot read. It is no
          bound a field can show, and it reads as none. */}
      <FreshDateTimeInput
        label="Unreadable"
        onChange={onChange}
        placeholder="No bound"
        value={new Date("no instant")}
      />
    </MantineProvider>,
  );

  expect(standIn("Unreadable")?.textContent).toBe("No bound");

  // The stand-in is the same labelled control with the same error beneath it, so a form does not
  // move when the picker arrives, and it reads the instant through the host's own formatter: a
  // bound that exists never reads as an absent one.
  expect(spaced(standIn("Start")?.textContent ?? null)).toBe(
    spaced(createIntlFormatters("en").formatDateTime(morning)),
  );
  expect(screen.getByText("The end must be on or after the start.")).toBeTruthy();
  expect(standIn("End")?.textContent).toBe("No end");

  // Then the picker, in the field pattern, and no stand-in is left.
  expect(spaced((await field("Start")).textContent)).toBe("01/15/2026, 09:30 AM");
  expect((await field("End")).textContent).toBe("No end");
  expect(standIn("Start")).toBeNull();
  expect(standIn("End")).toBeNull();
  // A stand-in reports nothing: it holds no value of its own to change.
  expect(onChange).not.toHaveBeenCalled();
});
