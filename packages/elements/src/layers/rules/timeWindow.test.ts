import { expect, test } from "vite-plus/test";

import {
  TIME_WINDOW_FUTURE_HOURS,
  TIME_WINDOW_PAST_HOURS,
  timeSliderWindow,
} from "./timeWindow.js";

const HOUR_MS = 3_600_000;

/** The instant every case takes as the clock's reading. */
const NOW = Date.parse("2026-03-10T12:00:00Z");

/** at answers the instant `hours` from {@link NOW}. */
const at = (hours: number): Date => new Date(NOW + hours * HOUR_MS);

test("the track runs 71 hours back and 144 hours ahead", () => {
  expect(TIME_WINDOW_PAST_HOURS).toBe(71);
  expect(TIME_WINDOW_FUTURE_HOURS).toBe(144);
});

test("the track has a stop an hour, with the clock's reading 71 stops in", () => {
  const track = timeSliderWindow(NOW);

  expect(track.nowValue).toBe(71);
  expect(track.maxValue).toBe(215);
  expect(track.startMs).toBe(NOW - 71 * HOUR_MS);
});

test("a stop stands for the instant that many hours after the track's start", () => {
  const track = timeSliderWindow(NOW);

  expect(track.dateAt(0)).toEqual(at(-71));
  expect(track.dateAt(track.nowValue)).toEqual(at(0));
  expect(track.dateAt(77)).toEqual(at(6));
  expect(track.dateAt(track.maxValue)).toEqual(at(144));
});

test("an instant is placed at its stop, and no pin at the stop of the clock's reading", () => {
  const track = timeSliderWindow(NOW);

  expect(track.valueAt(null)).toBe(71);
  expect(track.valueAt(at(0))).toBe(71);
  expect(track.valueAt(at(6))).toBe(77);
  expect(track.valueAt(at(-48))).toBe(23);
});

test("an instant between two stops is placed at the nearer, a half hour at the later", () => {
  const track = timeSliderWindow(NOW);

  expect(track.valueAt(new Date(NOW + 29 * 60_000))).toBe(71);
  expect(track.valueAt(new Date(NOW + 31 * 60_000))).toBe(72);
  expect(track.valueAt(new Date(NOW + 30 * 60_000))).toBe(72);
  expect(track.valueAt(new Date(NOW - 30 * 60_000))).toBe(71);
});

test("an instant off the track is placed at its nearest end", () => {
  const track = timeSliderWindow(NOW);

  expect(track.valueAt(at(-72))).toBe(0);
  expect(track.valueAt(at(-500))).toBe(0);
  expect(track.valueAt(at(145))).toBe(215);
  expect(track.valueAt(at(9_000))).toBe(215);
});

test("a stop and the instant it stands for round-trip across the whole track", () => {
  const track = timeSliderWindow(NOW);

  for (let value = 0; value <= track.maxValue; value += 1) {
    expect(track.valueAt(track.dateAt(value)), `${value}`).toBe(value);
  }
});

test("the track follows the reading it is laid out around", () => {
  const later = timeSliderWindow(NOW + 5 * HOUR_MS);

  expect(later.dateAt(later.nowValue)).toEqual(at(5));
  expect(later.valueAt(at(0))).toBe(66);
});

test.each([
  ["NaN", Number.NaN],
  ["Infinity", Number.POSITIVE_INFINITY],
  ["-Infinity", Number.NEGATIVE_INFINITY],
  ["a number past the last instant a Date holds", 8.64e15 + 1],
])("a reading that is no instant (%s) lays out a track of no instant", (_name, nowMs) => {
  // The track is the same, since its stops are hours and its length is no clock's, and it has
  // nothing to place or to pin.
  const track = timeSliderWindow(nowMs);

  expect(track.nowValue).toBe(71);
  expect(track.maxValue).toBe(215);
  expect(track.startMs).toBeNull();
  for (const value of [0, track.nowValue, track.maxValue]) {
    expect(track.dateAt(value), `${value}`).toBeNull();
  }

  expect(track.valueAt(null)).toBe(71);
  expect(track.valueAt(at(6))).toBe(71);
  expect(track.valueAt(at(-500))).toBe(71);
});

test("a track with instants has one at every stop", () => {
  // The last reading whose whole track a Date holds: the far end is the last instant there is.
  const last = timeSliderWindow(8.64e15 - TIME_WINDOW_FUTURE_HOURS * HOUR_MS);

  expect(last.startMs).not.toBeNull();
  expect(last.dateAt(last.maxValue)?.getTime()).toBe(8.64e15);

  // One millisecond later the far end is no instant, so no stop has one.
  const past = timeSliderWindow(8.64e15 - TIME_WINDOW_FUTURE_HOURS * HOUR_MS + 1);

  expect(past.startMs).toBeNull();
  expect(past.dateAt(past.nowValue)).toBeNull();
});

test("a value that is no number, or one whose instant a Date cannot hold, answers no instant", () => {
  const track = timeSliderWindow(NOW);

  expect(track.dateAt(Number.NaN)).toBeNull();
  expect(track.dateAt(Number.POSITIVE_INFINITY)).toBeNull();
  expect(track.dateAt(1e15)).toBeNull();
});

test("an Invalid Date is placed at the stop of the clock's reading, as no pin is", () => {
  const track = timeSliderWindow(NOW);

  expect(track.valueAt(new Date("not a date"))).toBe(71);
  expect(track.valueAt(new Date(Number.NaN))).toBe(71);
});
