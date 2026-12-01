import { expect, test } from "vite-plus/test";

import { createIntlFormatters } from "./formatters.js";

/**
 * The formatting seam, tested where the surfaces reading it cannot be.
 *
 * Every member here stands where a call site would otherwise build a string by hand: a `m:ss`
 * assembled with `padStart`, a `toFixed` coordinate, a `${n}%` template, an English date
 * pattern spelled as a literal. Each of those is WRONG only in a locale nobody testing it reads
 * in. That is the failure this suite exists for: the English output of all four is correct, so
 * a render test in English passes over every one of them.
 *
 * So the assertions are paired. English pins the output the studio ships; a second locale pins
 * that the output actually moves.
 */

const en = createIntlFormatters("en");
const fr = createIntlFormatters("fr-FR");

test("a clock reads m:ss, and its digits belong to the locale", () => {
  // The four cases a hand-built clock is written for, byte-identical: a zero, a single-digit
  // second that must pad, a minute rollover, and a minute past nine that must not truncate.
  expect(en.formatClock(0)).toBe("0:00");
  expect(en.formatClock(5_000)).toBe("0:05");
  expect(en.formatClock(65_000)).toBe("1:05");
  expect(en.formatClock(725_000)).toBe("12:05");

  // Rounding to the nearest whole second, not truncation: the transport readout would
  // otherwise sit on 0:04 for the whole of the fifth second.
  expect(en.formatClock(4_400)).toBe("0:04");
  expect(en.formatClock(4_600)).toBe("0:05");

  // The rounding comes before the split, so half a second short of a minute rolls over rather
  // than reading 0:60, and an hour stays in minutes rather than growing a third field.
  expect(en.formatClock(59_500)).toBe("1:00");
  expect(en.formatClock(3_600_000)).toBe("60:00");

  // And the half a template literal cannot do. Arabic-Indic digits are what the rest of that
  // screen is already using.
  expect(createIntlFormatters("ar-EG").formatClock(65_000)).toBe("١:٠٥");
});

test("writes no position: a position is spelled the one way formatLngLat spells it", () => {
  // A comma decimal mark beside the comma that parts two coordinates is ambiguous, so the seam
  // carries no per-locale coordinate a surface could reach for instead.
  expect(Object.keys(en)).not.toContain("formatCoordinate");
});

test("a percentage takes a ratio and spells the symbol the locale's way", () => {
  expect(en.formatPercent(0.45)).toBe("45%");

  // French puts a NO-BREAK space before the sign, and a NARROW no-break one in its thousands
  // separator: two different code points, neither of them the ASCII space a template literal
  // produces. Written as escapes rather than pasted: all three are indistinguishable in a
  // diff, and a pasted one is a test that passes for a reason nobody can see.
  expect(fr.formatPercent(0.45)).toBe("45\u00a0%");
  expect(fr.formatNumber(1234.5)).toBe("1\u202f234,5");

  // Whole by default (a share of a route is not a measurement to two places), and the default
  // is overridable for the surface that wants one.
  expect(en.formatPercent(0.4567)).toBe("46%");
  expect(en.formatPercent(0.4567, { maximumFractionDigits: 1 })).toBe("45.7%");
});

test("the date-time pattern is the locale's field order, in LDML symbols", () => {
  // en is day-second and counts to twelve; fr is day-first and counts to twenty-four. A field
  // hard-coded to one of them is unreadable in the other.
  //
  // **Every space is normalised before the comparison, and that is a rule about the assertion
  // rather than about the pattern.** CLDR versions differ on the separator before an `en` day
  // period (an ASCII space or U+202F), so which one `Intl` hands back is a property of the ICU the
  // RUNTIME bundles: Node 24 emits the narrow no-break space here and Node 26 emits a plain one.
  // The subject of this test is the field order and the symbols, and a pinned separator would
  // make it a test of which Node ran it, passing on one leg of the CI matrix and failing on the
  // other with a diff that renders identically in a terminal.
  //
  // The literal reaches a caller either way: `ldmlPattern` passes a non-letter through verbatim,
  // by design, because bracket-escaping a separator would make the rendering library print the
  // brackets. A consumer whose pattern parser cannot read U+202F is a real case and not this
  // test's: it is the same case on any runtime whose ICU emits one.
  const spaced = (pattern: string) => pattern.replace(/\p{White_Space}/gu, " ");

  expect(spaced(en.dateTimePattern())).toBe("MM/DD/YYYY, hh:mm A");
  expect(spaced(fr.dateTimePattern())).toBe("DD/MM/YYYY HH:mm");
  expect(spaced(createIntlFormatters("ja-JP").dateTimePattern())).toBe("YYYY/MM/DD HH:mm");

  // The normalisation's control: it must collapse the SPACING and nothing else, so a pattern
  // that lost a symbol cannot pass by having its remains normalised into the expected shape.
  expect(en.dateTimePattern()).toMatch(/^MM\/DD\/YYYY, hh:mm\p{White_Space}A$/u);
});

test("the pattern round-trips: what it prints is what it parses", () => {
  // The property that makes a pattern the right answer for a FIELD rather than a formatted
  // string. Every symbol emitted has to be one the rendering library can also read back, so the
  // set is closed and asserted: an unmapped part type falling through as a bare literal is how
  // a pattern silently stops parsing.
  const symbols = /\[[^\]]*\]|Y{2,4}|M{1,2}|D{1,2}|H{1,2}|h{1,2}|m{1,2}|s{1,2}|A/g;

  for (const locale of ["en", "fr-FR", "de-CH", "ja-JP", "es-ES", "ar-EG", "en-GB"]) {
    const pattern = createIntlFormatters(locale).dateTimePattern();
    const remainder = pattern.replace(symbols, "");

    expect(remainder, `${locale} left an unmapped field in ${pattern}`).not.toMatch(/\p{Letter}/u);
  }
});

test("every member answers for a locale the studio ships no copy in", () => {
  // `resolveBundle` lets a consumer supply their own language, so a seam that only worked for
  // the two the studio translates would be a floor nobody declared. Nothing here asserts the
  // German spelling, only that there is one, and that it is not the English.
  const de = createIntlFormatters("de-CH");

  expect(de.formatNumber(1234.5)).not.toBe(en.formatNumber(1234.5));
  expect(de.dateTimePattern()).not.toBe(en.dateTimePattern());
  expect(de.formatDateTime(new Date(Date.UTC(2026, 0, 5)))).toBeTypeOf("string");
});

test("a clock never reads below 0:00, and reads nothing for a duration that is no number", () => {
  // A seek that undershoots by a frame is a position before the start, and rounding it alone
  // gives a signed zero in each field, `-0:-00`.
  expect(en.formatClock(-400)).toBe("0:00");
  expect(en.formatClock(-61_000)).toBe("0:00");
  expect(en.formatClock(-0)).toBe("0:00");

  // A total nobody has measured yet is no position, and reads as a missing measurement does.
  expect(en.formatClock(Number.NaN)).toBe("");
  expect(en.formatClock(Number.POSITIVE_INFINITY)).toBe("");
  expect(en.formatClock(Number.NEGATIVE_INFINITY)).toBe("");
});

test("a date that is no instant reads as nothing, where `Intl` would throw", () => {
  // The seam is total: no method throws. An Invalid Date is what a clock that reads no instant
  // and a record whose date did not parse both hand a surface.
  expect(en.formatDateTime(new Date(Number.NaN))).toBe("");
  expect(fr.formatDateTime(new Date(Number.NaN), { dateStyle: "full" })).toBe("");

  // The control: an instant still reads as one.
  expect(
    en.formatDateTime(new Date(Date.UTC(2026, 0, 5)), { dateStyle: "medium", timeZone: "UTC" }),
  ).toBe("Jan 5, 2026");
});

test("a date in a zone the runtime's zone data lacks reads as nothing, where `Intl` would throw", () => {
  expect(
    en.formatDateTime(new Date(Date.UTC(2026, 0, 5)), {
      dateStyle: "medium",
      timeZone: "Mars/Olympus_Mons",
    }),
  ).toBe("");
});

test("a date is written in the Gregorian calendar whatever calendar the locale keeps", () => {
  // Thai keeps the Buddhist calendar, whose year is 2569; every Mountaya SDK writes 2026.
  expect(
    createIntlFormatters("th-TH").formatDateTime(new Date(Date.UTC(2026, 2, 14)), {
      dateStyle: "long",
      timeZone: "UTC",
    }),
  ).toBe("14 มีนาคม ค.ศ. 2026");
});

test("a French date is set in French typography: the 1st is 1er, and it never breaks", () => {
  // Every surface of the studio writes its instants through this member: the map's context menu,
  // the publication hint, the layers panel's timestamps, a waypoint's cut-off and a date field.
  const nbsp = "\u00a0";

  expect(
    fr.formatDateTime(new Date(Date.UTC(2027, 0, 1, 9, 30)), {
      dateStyle: "long",
      timeZone: "UTC",
    }),
  ).toBe(`1er${nbsp}janvier${nbsp}2027`);
  expect(
    fr.formatDateTime(new Date(Date.UTC(2027, 0, 11, 9, 30)), {
      dateStyle: "medium",
      timeZone: "UTC",
    }),
  ).toBe(`11${nbsp}janv.${nbsp}2027`);
  // English reads as `Intl` writes it.
  expect(
    en.formatDateTime(new Date(Date.UTC(2027, 0, 1, 9, 30)), {
      dateStyle: "long",
      timeZone: "UTC",
    }),
  ).toBe("January 1, 2027");
});

test("a relative moment that is no finite number reads as nothing, where `Intl` would throw", () => {
  expect(en.formatRelativeTime(Number.NaN, "day")).toBe("");
  expect(en.formatRelativeTime(Number.POSITIVE_INFINITY, "hour")).toBe("");
  expect(fr.formatRelativeTime(Number.NEGATIVE_INFINITY, "week", { numeric: "always" })).toBe("");

  // The control: a finite offset still reads as one, in either direction.
  expect(en.formatRelativeTime(-2, "day", { numeric: "always" })).toBe("2 days ago");
  expect(en.formatRelativeTime(6, "hour")).toBe("in 6 hours");
});
