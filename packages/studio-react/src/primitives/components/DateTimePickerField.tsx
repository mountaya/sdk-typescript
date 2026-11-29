// The one module here that imports `@mantine/dates` as a value, and it is reached through
// `import()` alone: `DateTimeInput` mounts it behind a `lazy()` boundary, so the calendar and the
// date library it brings load when a date field first mounts. `lazyPeers.test.ts` holds both
// halves, in the source and in the built graph.
//
// `@mantine/dates` has a stylesheet of its own, and that sheet is the consumer's to import, the
// same contract Mantine states for every one of its extras. Importing it from this module would
// make a consumer who never mounts a date field download the calendar's rules with the rest of
// the package.
import { DateTimePicker } from "@mantine/dates";

import { convertDuration } from "@mountaya/elements/units";

import { useStudioFormatters } from "../../headless/providers/studio.js";
import type { DateTimeInputProps } from "./DateTimeInput.js";

/**
 * toDateTimeValue renders a Date as the `YYYY-MM-DD HH:mm:ss` string the Mantine
 * DateTimePicker takes, in the browser's local time (the picker is local-time by
 * contract). Returns null for null so the field shows empty. The offset shift makes
 * toISOString, which is UTC, read back as local wall-clock digits, matching what
 * the user sees and picks; the `T` separator is swapped for the space the picker's
 * string form uses and the seconds are appended (the picker's value carries them).
 */
const toDateTimeValue = (date: Date | null): string | null => {
  if (!date) {
    return null;
  }

  // The zone offset is in minutes, and the instant in milliseconds.
  const offset = convertDuration(date.getTimezoneOffset(), "minute", "millisecond");
  const local = new Date(date.getTime() - offset);

  return `${local.toISOString().slice(0, 10)} ${local.toISOString().slice(11, 19)}`;
};

/**
 * parseDateTimeValue parses a DateTimePicker `YYYY-MM-DD HH:mm:ss` value back into a
 * Date, or null when the field is cleared (an explicit "no bound"). The space is
 * swapped for a `T` so every browser reads it as a local-time ES date string (a bare
 * space-separated form is not spec, and Safari rejects it as Invalid Date); with no
 * zone suffix it is interpreted as local wall-clock. A value that reads as no instant
 * answers null. A consumer's tool boundary re-validates via z.coerce.date, so a
 * malformed value is rejected there too.
 */
const parseDateTimeValue = (value: string | null): Date | null => {
  if (value === null || value === "") {
    return null;
  }

  // Text the platform does not read as a date answers a Date with no instant, which is no bound
  // a caller can store: it reports as the cleared field.
  const parsed = new Date(value.replace(" ", "T"));

  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

/**
 * DateTimePickerField is the calendar half of `DateTimeInput`: a Mantine DateTimePicker, a
 * calendar and a time control in one popover, so the moment is picked together and never reads
 * as two separate fields.
 *
 * It takes {@link DateTimeInputProps} whole and owns the Date and picker-string conversion, so
 * that conversion lives in one place. The field is pinned to `mt={0} mb={0}`: a studio panel lays
 * its fields out in the shared form stack, whose gap is the sole source of inter-field spacing.
 * It is `clearable`, so emptying the field yields null (the explicit "no bound" an unbounded
 * start or end carries), and it shows no seconds, since a window is minute-precision.
 *
 * The pattern the field reads and parses in is the host's, `seams.formatters.dateTimePattern()`.
 * A literal `"MMM D, YYYY h:mm A"` would be English month abbreviations, US field order and an
 * AM/PM marker, rendered unchanged to a French reader in a studio that translates every word
 * around it. The calendar reads each of its days out as the host's `formatDateTime` writes a
 * long date ("November 1, 2026", "1er novembre 2026"), where dayjs would say "1 novembre 2026".
 */
export const DateTimePickerField = ({
  disabled,
  error,
  label,
  onChange,
  placeholder,
  value,
  ...rest
}: DateTimeInputProps) => {
  const { dateTimePattern, formatDateTime } = useStudioFormatters();

  return (
    <DateTimePicker
      aria-label={rest["aria-label"]}
      clearable
      disabled={disabled}
      error={error}
      // The picker hands a `YYYY-MM-DD` calendar day, the same day in every zone, so it is read
      // and written in UTC.
      getDayAriaLabel={(day) =>
        formatDateTime(new Date(`${day.slice(0, 10)}T00:00:00Z`), {
          dateStyle: "long",
          timeZone: "UTC",
        })
      }
      label={label}
      mb={0}
      mt={0}
      onChange={(next) => onChange(parseDateTimeValue(next))}
      placeholder={placeholder}
      value={toDateTimeValue(value)}
      valueFormat={dateTimePattern()}
      withSeconds={false}
    />
  );
};
