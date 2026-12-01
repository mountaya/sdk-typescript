// @vitest-environment happy-dom
//
// What the field reports for the text its picker hands it, in a file of its own: the picker is
// doubled here, and `DateTimeInput.test.tsx` holds the field over the real one.

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";

import { DateTimePickerField } from "./DateTimePickerField.js";

/** What the doubled picker reads of the props the field hands Mantine's. */
interface DoubledPickerProps {
  readonly "aria-label"?: string | undefined;
  readonly getDayAriaLabel?: ((day: string) => string) | undefined;
  readonly onChange: (next: string | null) => void;
  readonly value: string | null;
}

// The double is a plain text field that reports what is typed in it as the picker's own value, a
// string or null for a cleared field. Mantine's picker answers `YYYY-MM-DD HH:mm:ss` and builds
// no other text, so text of another shape reaches the field's conversion through a double alone.
vi.mock("@mantine/dates", () => ({
  DateTimePicker: ({ onChange, value, ...rest }: DoubledPickerProps) => (
    <input
      aria-label={rest["aria-label"]}
      data-first-day={rest.getDayAriaLabel?.("2027-01-01")}
      onChange={(event) => onChange(event.currentTarget.value || null)}
      value={value ?? ""}
    />
  ),
}));

// globals:false in the web vitest config, so cleanup is registered explicitly.
afterEach(cleanup);

/**
 * Mounts the field over a spy and returns the spy with a function that hands the doubled picker
 * a text. The formatting seam is the context's default, which the field reads its pattern from.
 */
const mountPickerField = (value: Date | null = null) => {
  const onChange = vi.fn<(next: Date | null) => void>();

  render(<DateTimePickerField aria-label="Start" onChange={onChange} value={value} />);

  return {
    onChange,
    pick: (text: string) => {
      fireEvent.change(screen.getByLabelText("Start"), { target: { value: text } });
    },
  };
};

test("text that reads as no instant reports the cleared field, and no Date without one", () => {
  const { onChange, pick } = mountPickerField();

  pick("nope");

  expect(onChange).toHaveBeenCalledExactlyOnceWith(null);
});

test("the picker's own text reports the local moment it spells", () => {
  const { onChange, pick } = mountPickerField();

  pick("2026-01-15 09:30:00");

  expect(onChange).toHaveBeenCalledExactlyOnceWith(new Date(2026, 0, 15, 9, 30));
});

test("a cleared picker reports null, the explicit no bound", () => {
  // Half past nine in the morning of January 15, built from local parts so no zone moves it.
  const { onChange, pick } = mountPickerField(new Date(2026, 0, 15, 9, 30));

  expect(screen.getByLabelText<HTMLInputElement>("Start").value).toBe("2026-01-15 09:30:00");

  pick("");

  expect(onChange).toHaveBeenCalledExactlyOnceWith(null);
});

test("the calendar reads a day out as the host's formatters write a long date", () => {
  mountPickerField();

  // The default formatters write in English; a French host's write "1er janvier 2027".
  expect(screen.getByLabelText("Start").getAttribute("data-first-day")).toBe("January 1, 2027");
});
