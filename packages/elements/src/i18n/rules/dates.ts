/**
 * A date as a reader of its language writes one: the one way this family writes a date or a range
 * of two for a screen.
 *
 * `Intl.DateTimeFormat` writes the fields, their order, their words and their digits in the
 * locale's own way, and that stays so. What it leaves undone is a language's typography, and
 * French holds these rules, which `Intl` does not:
 *
 * - the first day of a month is an ordinal, "1er" ("1er janv.", "vendredi 1er janvier 2027"),
 *   where `Intl` writes "1 janv.", beside a month written as a word: an all-numeric date keeps
 *   its digits ("01/01/2027", and "1/01/27" in Belgian French);
 * - a date never breaks across two lines, so "1er" never ends a line with "janv." opening the
 *   next: every space inside one is a no-break space (U+00A0);
 * - a range's two ends are separated by a spaced dash, whether they share their month or not
 *   ("1er – 31 déc." beside "3 oct. – 1er nov."), where `Intl` writes "1–31 déc." for the first.
 *   The space before the dash is a no-break one, so the dash never opens a line, and the one
 *   after it a plain one, where a long range may wrap.
 *
 * Every other language reads exactly as `Intl` writes it. The formatter is the cache's
 * (`dateTimeFormat` of `./profile`), so a date written on a scrub constructs nothing. It is
 * published from `./i18n`, beside the words, since what it decides is how a language writes.
 */

import { dateTimeFormat } from "../../profile/rules/intl.js";

/** NBSP is the no-break space French sets inside a date and before a range's dash. */
const NBSP = "\u00a0";

/** FRENCH_RANGE_DASH separates a French range's two ends. */
const FRENCH_RANGE_DASH = `${NBSP}– `;

/** RANGE_DASH is the en dash `Intl` writes a range's separator with. */
const RANGE_DASH = "–";

/** innerSpaces are the spaces `Intl` writes between a date's parts: plain, thin and narrow. */
const innerSpaces = /[ \u2009\u202f]/g;

/**
 * frenchFormatters remembers, for each formatter the cache hands out, whether it writes French:
 * the question is asked of every date written, and its answer is the formatter's for good.
 */
const frenchFormatters = new WeakMap<Intl.DateTimeFormat, boolean>();

/**
 * writesFrench tells whether a formatter writes French, whatever region its tag names: the
 * locale it resolved to is a canonical tag, whose first subtag is its language.
 */
const writesFrench = (format: Intl.DateTimeFormat): boolean => {
  let french = frenchFormatters.get(format);
  if (french === undefined) {
    french = format.resolvedOptions().locale.split("-")[0] === "fr";
    frenchFormatters.set(format, french);
  }

  return french;
};

/** digitsOnly matches a part written in digits alone, in any numbering system. */
const digitsOnly = /^\p{Nd}+$/u;

/**
 * frenchText writes a French date from the parts `Intl` writes it in, by the rules above.
 * The first of a month is an ordinal only where a day is written beside its month written as a
 * word: a day alone is a number, and so is a day beside a month in digits, "1/01/27".
 */
const frenchText = (
  parts: readonly (Intl.DateTimeFormatPart | Intl.DateTimeRangeFormatPart)[],
): string => {
  const withMonthWord = parts.some((part) => part.type === "month" && !digitsOnly.test(part.value));

  return parts
    .map(({ type, value }) => {
      if (type === "day") {
        return value === "1" && withMonthWord ? "1er" : value;
      }

      if (type !== "literal") {
        return value;
      }

      return value.includes(RANGE_DASH) ? FRENCH_RANGE_DASH : value.replace(innerSpaces, NBSP);
    })
    .join("");
};

/** namesInstant tells whether a value names an instant a formatter can write. */
const namesInstant = (value: Date | number): boolean =>
  !Number.isNaN(typeof value === "number" ? value : value.getTime());

/**
 * formatDate writes a date in a locale, its fields as `options` asks, in that language's
 * typography: in French, the first of a month is "1er" and the date never breaks across two
 * lines. Every other language reads as `Intl.DateTimeFormat` writes it.
 *
 * A language `Intl` refuses as a tag writes as the tag it spells with hyphens, or in English, and
 * the calendar is the Gregorian one, as every date {@link dateTimeFormat} writes.
 *
 * @param locale The BCP 47 tag of the locale the date is written for.
 * @param value The instant, as a `Date` or as milliseconds since the epoch.
 * @param options The options `Intl.DateTimeFormat` takes: the fields, their lengths and the
 * `timeZone` the instant is placed in.
 * @returns The date, or `null` where `value` names no instant or `options.timeZone` names a zone
 * the runtime's zone data does not hold.
 *
 * @example
 * ```ts
 * import { formatDate } from "@mountaya/elements/i18n";
 *
 * formatDate("fr", new Date("2027-01-01T00:00:00Z"), { dateStyle: "medium", timeZone: "UTC" });
 * // "1er janv. 2027", its spaces no-break ones
 * ```
 */
export const formatDate = (
  locale: string,
  value: Date | number,
  options: Intl.DateTimeFormatOptions = {},
): string | null => {
  const format = dateTimeFormat(locale, options);
  if (format === null || !namesInstant(value)) {
    return null;
  }

  return writesFrench(format) ? frenchText(format.formatToParts(value)) : format.format(value);
};

/**
 * formatDateRange writes two dates as one range, both included, in a locale and that language's
 * typography: what the ends share is said once ("Dec 1 – 31"), and two ends that write alike read
 * as one date. In French, the first of a month is "1er" at either end and the dash is always
 * spaced ("1er – 31 déc."). Every other language reads as `Intl.DateTimeFormat` writes it.
 *
 * @param locale The BCP 47 tag of the locale the range is written for.
 * @param start The range's first instant.
 * @param end The range's last instant.
 * @param options The options `Intl.DateTimeFormat` takes, as {@link formatDate} reads them.
 * @returns The range, or `null` where either end names no instant or `options.timeZone` names a
 * zone the runtime's zone data does not hold.
 *
 * @example
 * ```ts
 * import { formatDateRange } from "@mountaya/elements/i18n";
 *
 * formatDateRange("fr", new Date("2026-12-01T00:00:00Z"), new Date("2026-12-31T00:00:00Z"), {
 *   day: "numeric",
 *   month: "short",
 *   timeZone: "UTC",
 * });
 * // "1er – 31 déc."
 * ```
 */
export const formatDateRange = (
  locale: string,
  start: Date | number,
  end: Date | number,
  options: Intl.DateTimeFormatOptions = {},
): string | null => {
  const format = dateTimeFormat(locale, options);
  if (format === null || !namesInstant(start) || !namesInstant(end)) {
    return null;
  }

  return writesFrench(format)
    ? frenchText(format.formatRangeToParts(start, end))
    : format.formatRange(start, end);
};
