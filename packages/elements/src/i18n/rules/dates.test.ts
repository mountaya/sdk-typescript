import { describe, expect, it } from "vite-plus/test";

import { formatDate, formatDateRange } from "./dates.js";

const NBSP = "\u00a0";

/**
 * french spells an expected French date with the spaces the rule sets in one: no-break inside a
 * date, a plain one only after a range's dash.
 */
const french = (text: string): string => text.replaceAll(" ", NBSP).replaceAll(`–${NBSP}`, "– ");

/** A morning of the first of January 2027, in UTC. */
const newYear = new Date("2027-01-01T09:13:46Z");

/** utc reads a `YYYY-MM-DD` day as the UTC midnight that starts it. */
const utc = (day: string): Date => new Date(`${day}T00:00:00Z`);

/** The shapes the family writes its dates in, from a day alone to a moment with its weekday. */
const SHAPES: readonly Intl.DateTimeFormatOptions[] = [
  { dateStyle: "medium" },
  { dateStyle: "long" },
  { dateStyle: "full" },
  { dateStyle: "medium", timeStyle: "short" },
  { day: "numeric", month: "short" },
  { day: "numeric", month: "short", year: "numeric" },
  { day: "numeric", hour: "2-digit", minute: "2-digit", month: "short", weekday: "short" },
  { hour: "numeric", minute: "2-digit" },
];

describe("formatDate", () => {
  it("writes every language but French exactly as Intl writes it", () => {
    for (const locale of ["en", "en-GB", "de", "es"]) {
      for (const options of SHAPES) {
        const intl = new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" });

        expect(formatDate(locale, newYear, { ...options, timeZone: "UTC" }), locale).toBe(
          intl.format(newYear),
        );
      }
    }
  });

  it("writes the first of a month 1er in French, wherever a day is written with its month", () => {
    const write = (options: Intl.DateTimeFormatOptions) =>
      formatDate("fr", newYear, { ...options, timeZone: "UTC" });

    expect(write({ dateStyle: "medium" })).toBe(french("1er janv. 2027"));
    expect(write({ dateStyle: "long" })).toBe(french("1er janvier 2027"));
    expect(write({ dateStyle: "full" })).toBe(french("vendredi 1er janvier 2027"));
    expect(write({ day: "numeric", month: "short" })).toBe(french("1er janv."));
    expect(
      write({
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        month: "short",
        weekday: "short",
      }),
    ).toBe(french("ven. 1er janv., 09:13"));
    // A day with no month is a number, and a time of day writes no day.
    expect(write({ day: "numeric" })).toBe("1");
    expect(write({ hour: "numeric", minute: "2-digit" })).toBe("9:13");
  });

  it("keeps a French day beside a month in digits as its number", () => {
    // Belgian French writes its short date `d/MM/yy`: its first of January is `1/01/27`, never
    // `1er/01/27`, the ordinal standing beside a month written as a word alone.
    const belgian = (options: Intl.DateTimeFormatOptions) =>
      formatDate("fr-BE", newYear, { ...options, timeZone: "UTC" });

    expect(belgian({ dateStyle: "short" })).toBe("1/01/27");
    expect(belgian({ dateStyle: "short", timeStyle: "short" })).toBe(french("1/01/27 09:13"));
    expect(belgian({ dateStyle: "medium" })).toBe(french("1er janv. 2027"));
    expect(formatDate("fr", newYear, { day: "numeric", month: "numeric", timeZone: "UTC" })).toBe(
      "01/01",
    );
  });

  it("writes every other French day as its number, the 11th, 21st and 31st included", () => {
    for (const [day, expected] of [
      ["2026-12-11", "11 déc."],
      ["2026-12-21", "21 déc."],
      ["2026-12-31", "31 déc."],
    ] as const) {
      expect(formatDate("fr", utc(day), { day: "numeric", month: "short", timeZone: "UTC" })).toBe(
        french(expected),
      );
    }
  });

  it("sets a regional French the same way, and takes an instant in milliseconds", () => {
    expect(
      formatDate("fr-CA", newYear.getTime(), { day: "numeric", month: "short", timeZone: "UTC" }),
    ).toBe(french("1er janv."));
  });

  it("writes no date for a value that names no instant or a zone the runtime does not hold", () => {
    expect(formatDate("fr", new Date(Number.NaN))).toBeNull();
    expect(formatDate("en", Number.NaN)).toBeNull();
    expect(formatDate("fr", newYear, { timeZone: "Mars/Olympus_Mons" })).toBeNull();
  });
});

describe("formatDateRange", () => {
  const day = { day: "numeric", month: "short", timeZone: "UTC" } as const;
  const date = { dateStyle: "medium", timeZone: "UTC" } as const;

  it("writes every language but French exactly as Intl writes it", () => {
    const intl = new Intl.DateTimeFormat("en", day);

    expect(formatDateRange("en", utc("2026-12-01"), utc("2026-12-31"), day)).toBe(
      intl.formatRange(utc("2026-12-01"), utc("2026-12-31")),
    );
  });

  it("spaces a French range's dash, and writes 1er at either end", () => {
    // A month: Intl writes "1–31 déc.".
    expect(formatDateRange("fr", utc("2026-12-01"), utc("2026-12-31"), day)).toBe(
      french("1er – 31 déc."),
    );
    // The same spaced dash where the ends share their month and neither is the 1st.
    expect(formatDateRange("fr", utc("2026-11-03"), utc("2026-11-06"), date)).toBe(
      french("3 – 6 nov. 2026"),
    );
    // Across two months, and across two years.
    expect(formatDateRange("fr", utc("2026-11-01"), utc("2026-12-01"), day)).toBe(
      french("1er nov. – 1er déc."),
    );
    expect(formatDateRange("fr", utc("2026-12-01"), utc("2027-01-01"), date)).toBe(
      french("1er déc. 2026 – 1er janv. 2027"),
    );
    // Two ends that write alike read as one date.
    expect(formatDateRange("fr", utc("2026-12-01"), utc("2026-12-01"), day)).toBe(
      french("1er déc."),
    );
  });

  it("holds a French date on one line, and lets a range break only after its dash", () => {
    const range = formatDateRange("fr", utc("2026-12-01"), utc("2026-12-31"), day);

    expect(range).toBe("1er\u00a0– 31\u00a0déc.");
    expect(range?.match(/[ \u2009\u202f]/g)).toEqual([" "]);
  });

  it("writes no range where an end names no instant", () => {
    expect(formatDateRange("fr", utc("2026-12-01"), new Date(Number.NaN), day)).toBeNull();
  });
});
