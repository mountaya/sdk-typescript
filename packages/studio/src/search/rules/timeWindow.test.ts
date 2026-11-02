import { expect, test } from "vitest";

import {
  TIME_WINDOW_FUTURE_HOURS,
  TIME_WINDOW_PAST_HOURS,
  timeSliderWindow,
} from "./timeWindow.js";

const HOUR_MS = 3_600_000;

/** The instant every case takes as now. */
const NOW = Date.parse("2026-03-10T12:00:00Z");

/** iso answers the instant `hours` from {@link NOW}, as the store holds an overlay timestamp. */
const iso = (hours: number): string => new Date(NOW + hours * HOUR_MS).toISOString();

test("the forecast window runs 71 hours back and 144 hours ahead", () => {
  expect(TIME_WINDOW_PAST_HOURS).toBe(71);
  expect(TIME_WINDOW_FUTURE_HOURS).toBe(144);
});

test("the slider has one stop per hour of the window, with now 71 stops in", () => {
  const window = timeSliderWindow(NOW);

  expect(window.nowValue).toBe(71);
  expect(window.maxValue).toBe(215);
  expect(window.startMs).toBe(NOW - 71 * HOUR_MS);
});

test("a value stands for the instant that many hours after the window's start", () => {
  const window = timeSliderWindow(NOW);

  expect(window.dateAt(0)?.toISOString()).toBe(iso(-71));
  expect(window.dateAt(window.nowValue)?.toISOString()).toBe(iso(0));
  expect(window.dateAt(77)?.toISOString()).toBe(iso(6));
  expect(window.dateAt(window.maxValue)?.toISOString()).toBe(iso(144));
});

test("a timestamp answers its hour on the slider, and no timestamp answers now", () => {
  const window = timeSliderWindow(NOW);

  expect(window.valueAt(null)).toBe(71);
  expect(window.valueAt("")).toBe(71);
  expect(window.valueAt(iso(0))).toBe(71);
  expect(window.valueAt(iso(6))).toBe(77);
  expect(window.valueAt(iso(-48))).toBe(23);
});

test("a timestamp between two hours answers the nearer one", () => {
  const window = timeSliderWindow(NOW);

  expect(window.valueAt(new Date(NOW + 29 * 60_000).toISOString())).toBe(71);
  expect(window.valueAt(new Date(NOW + 31 * 60_000).toISOString())).toBe(72);
});

test("a timestamp outside the window answers the nearest end", () => {
  const window = timeSliderWindow(NOW);

  expect(window.valueAt(iso(-72))).toBe(0);
  expect(window.valueAt(iso(-500))).toBe(0);
  expect(window.valueAt(iso(145))).toBe(215);
  expect(window.valueAt(iso(9_000))).toBe(215);
});

test("a value and the instant it stands for round-trip across the whole slider", () => {
  const window = timeSliderWindow(NOW);

  for (let value = 0; value <= window.maxValue; value += 1) {
    expect(window.valueAt(window.dateAt(value)?.toISOString() ?? null), `${value}`).toBe(value);
  }
});

test("the window follows the instant it is laid out around", () => {
  const later = timeSliderWindow(NOW + 5 * HOUR_MS);

  expect(later.dateAt(later.nowValue)?.toISOString()).toBe(iso(5));
  expect(later.valueAt(iso(0))).toBe(66);
});

test.each([
  ["NaN", Number.NaN],
  ["Infinity", Number.POSITIVE_INFINITY],
  ["-Infinity", Number.NEGATIVE_INFINITY],
  ["a number past the last instant a Date holds", 8.64e15 + 1],
])("a now that is no instant (%s) lays the track out with no instants", (_name, nowMs) => {
  // A replay clock built on an unparseable start reads NaN. The track is the same, since its
  // stops are hours and its length is no clock's, and it has nothing to place or to commit.
  const window = timeSliderWindow(nowMs);

  expect(window.nowValue).toBe(71);
  expect(window.maxValue).toBe(215);
  expect(window.startMs).toBeNull();
  for (const value of [0, window.nowValue, window.maxValue]) {
    expect(window.dateAt(value), `${value}`).toBeNull();
  }

  expect(window.valueAt(null)).toBe(71);
  expect(window.valueAt(iso(6))).toBe(71);
  expect(window.valueAt(iso(-500))).toBe(71);
});

test("a window with instants has one at every stop of its track", () => {
  // The last now whose whole window a Date holds: the far end is the last instant there is.
  const last = timeSliderWindow(8.64e15 - TIME_WINDOW_FUTURE_HOURS * HOUR_MS);

  expect(last.startMs).not.toBeNull();
  expect(last.dateAt(last.maxValue)?.getTime()).toBe(8.64e15);

  // One millisecond later the far end is no instant, so no stop has one.
  const past = timeSliderWindow(8.64e15 - TIME_WINDOW_FUTURE_HOURS * HOUR_MS + 1);

  expect(past.startMs).toBeNull();
  expect(past.dateAt(past.nowValue)).toBeNull();
});

test("a value that is no number, or one whose instant a Date cannot hold, answers no instant", () => {
  const window = timeSliderWindow(NOW);

  expect(window.dateAt(Number.NaN)).toBeNull();
  expect(window.dateAt(Number.POSITIVE_INFINITY)).toBeNull();
  expect(window.dateAt(1e15)).toBeNull();
});

test("a timestamp that names no instant answers now, as no timestamp does", () => {
  const window = timeSliderWindow(NOW);

  expect(window.valueAt("not a date")).toBe(71);
  expect(window.valueAt("2026-13-45T99:00:00Z")).toBe(71);
});
