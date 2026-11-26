/**
 * An instant a place records, read as the client reads a timestamp and handed to the caller's
 * formatter: a cut-off and a `date` field alike.
 *
 * A wall-clock time needs a time zone, and only the application holds the reader's, so the words a
 * cut-off is printed in are the caller's formatter's. What reaches that formatter is the instant
 * itself, never its text: a formatter handed text parses it again, and two formatters parse one
 * text two ways. The reading is the contract's, the one `@mountaya/client` decodes a declared
 * instant by. This package takes the client as a type-only peer, so it states the grammar here
 * rather than importing the client's.
 */

/**
 * A timestamp carrying a zone, as the contract writes one, capturing the fields the calendar check
 * reads: year, month, day, hour, minute, second, and the offset's hours and minutes.
 */
const timestamp =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-](\d{2}):(\d{2}))$/;

/** The days in each month of a common year, January first. */
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** isLeapYear reports whether a year of the proleptic Gregorian calendar has a leap day. */
const isLeapYear = (year: number): boolean =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/** daysIn answers how many days a month of a year has, January being 1. */
const daysIn = (year: number, month: number): number =>
  month === 2 && isLeapYear(year) ? 29 : (MONTH_DAYS[month - 1] ?? 0);

/**
 * readInstant answers the instant a text names, or null where it names none: a date with no time,
 * a time with no zone, a lowercase `t` or `z`, an offset without its colon, a second of 60, an
 * hour of 24 and a day the month does not have each name none.
 */
const readInstant = (value: string): Date | null => {
  const fields = timestamp.exec(value);
  if (fields === null) {
    return null;
  }

  // An offset of `Z` captures nothing, which reads as zero hours and zero minutes.
  const field = (index: number): number => Number(fields[index] ?? 0);
  const year = field(1);
  const month = field(2);
  const day = field(3);
  const named =
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysIn(year, month) &&
    field(4) <= 23 &&
    field(5) <= 59 &&
    field(6) <= 59 &&
    field(7) <= 23 &&
    field(8) <= 59;
  if (!named) {
    return null;
  }

  const instant = new Date(value);

  return Number.isNaN(instant.getTime()) ? null : instant;
};

/**
 * formattedInstant writes an instant a place records through the caller's formatter: it hands
 * `format` the instant `value` names, read as the client reads a timestamp, and answers `value` as
 * it stands where it names none.
 *
 * @param value The instant as the place records it, an RFC 3339 timestamp with its zone.
 * @param format The caller's formatter, which writes an instant in the reader's zone and language.
 * @returns What the formatter writes, or `value` itself where it names no instant.
 *
 * @example
 * ```ts
 * import { formattedInstant } from "@mountaya/elements/profile";
 *
 * const time = new Intl.DateTimeFormat("fr", { timeStyle: "short", timeZone: "Europe/Paris" });
 *
 * formattedInstant("2026-07-14T09:00:00.000Z", (instant) => time.format(instant)); // "11:00"
 * formattedInstant("at dawn", (instant) => time.format(instant)); // "at dawn"
 * ```
 */
export const formattedInstant = (value: string, format: (instant: Date) => string): string => {
  const instant = readInstant(value);

  return instant === null ? value : format(instant);
};
