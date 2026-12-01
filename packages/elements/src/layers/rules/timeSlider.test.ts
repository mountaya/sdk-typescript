import { describe, expect, test } from "vite-plus/test";

import {
  TIME_SLIDER_DAY_STOPS,
  TIME_SLIDER_LABELLED_DAYS,
  type TimeSliderReadout,
  timeSliderReadout,
  timeSliderRelease,
  timeSliderTicks,
} from "./timeSlider.js";
import { timeSliderWindow } from "./timeWindow.js";

const HOUR_MS = 3_600_000;

/** The clock's reading every case lays the track out around. */
const NOW = 1_773_480_413_900;

const track = timeSliderWindow(NOW);

/** The word a readout reads and its count, without the instant. */
const wordOf = ({ count, word }: TimeSliderReadout) => ({ count, word });

/** A track of no instant: the clock reads none. */
const unread = timeSliderWindow(Number.NaN);

describe("timeSliderTicks", () => {
  test("ticks the clock's reading and every whole day either side, labelling four days", () => {
    expect(TIME_SLIDER_DAY_STOPS).toBe(24);
    expect(timeSliderTicks(track)).toEqual([
      { value: 23, word: "timeMinus2d" },
      { value: 47, word: null },
      { value: 71, word: "timeNow" },
      { value: 95, word: null },
      { value: 119, word: "timePlus2d" },
      { value: 143, word: null },
      { value: 167, word: null },
      { value: 191, word: "timePlus5d" },
      { value: 215, word: null },
    ]);
  });

  test("labels the days the list names, from the stop of the clock's reading", () => {
    const words = new Map(timeSliderTicks(track).map(({ value, word }) => [value, word]));

    for (const { days, word } of TIME_SLIDER_LABELLED_DAYS) {
      expect(words.get(track.nowValue + days * TIME_SLIDER_DAY_STOPS), word).toBe(word);
    }
  });

  test("ticks a track of no instant as any other", () => {
    expect(timeSliderTicks(unread)).toEqual(timeSliderTicks(track));
  });
});

describe("timeSliderRelease", () => {
  test("pins the instant a stop stands for", () => {
    expect(timeSliderRelease(track, 77)).toEqual({ pin: new Date(NOW + 6 * HOUR_MS) });
    expect(timeSliderRelease(track, 0)).toEqual({ pin: new Date(track.startMs ?? Number.NaN) });
    expect(timeSliderRelease(track, 215)).toEqual({ pin: new Date(NOW + 144 * HOUR_MS) });
  });

  test("pins nothing on the stop of the clock's reading, so the surfaces follow the clock", () => {
    expect(timeSliderRelease(track, track.nowValue)).toEqual({ pin: null });
  });

  test("commits nothing on a track of no instant", () => {
    expect(timeSliderRelease(unread, 80)).toBeNull();
    expect(timeSliderRelease(unread, unread.nowValue)).toBeNull();
  });
});

describe("timeSliderReadout", () => {
  test("reads now at the stop of the clock's reading", () => {
    expect(timeSliderReadout(track, 71)).toEqual({
      count: null,
      instant: new Date(NOW),
      word: "timeNow",
    });
  });

  test("is flat: the instant, the word and its count, as every SDK's readout is", () => {
    expect(timeSliderReadout(track, 80)).toStrictEqual({
      count: 9,
      instant: new Date(NOW + 9 * HOUR_MS),
      word: "timeHoursAhead",
    });
  });

  test("reads whole hours under a day, either side", () => {
    expect(wordOf(timeSliderReadout(track, 70))).toEqual({ count: 1, word: "timeHoursAgo" });
    expect(wordOf(timeSliderReadout(track, 72))).toEqual({ count: 1, word: "timeHoursAhead" });
    expect(wordOf(timeSliderReadout(track, 48))).toEqual({ count: 23, word: "timeHoursAgo" });
    expect(wordOf(timeSliderReadout(track, 94))).toEqual({ count: 23, word: "timeHoursAhead" });
  });

  test("reads whole days from a day on, truncated toward the clock's reading", () => {
    expect(wordOf(timeSliderReadout(track, 95))).toEqual({ count: 1, word: "timeDaysAhead" });
    expect(wordOf(timeSliderReadout(track, 118))).toEqual({ count: 1, word: "timeDaysAhead" });
    expect(wordOf(timeSliderReadout(track, 47))).toEqual({ count: 1, word: "timeDaysAgo" });
    expect(wordOf(timeSliderReadout(track, 24))).toEqual({ count: 1, word: "timeDaysAgo" });
    expect(wordOf(timeSliderReadout(track, 23))).toEqual({ count: 2, word: "timeDaysAgo" });
    expect(wordOf(timeSliderReadout(track, 0))).toEqual({ count: 2, word: "timeDaysAgo" });
    expect(wordOf(timeSliderReadout(track, 215))).toEqual({ count: 6, word: "timeDaysAhead" });
  });

  test("reads the instant each stop stands for", () => {
    expect(timeSliderReadout(track, 48).instant).toEqual(new Date(NOW - 23 * HOUR_MS));
  });

  test("reads its offset alone at a stop of no instant", () => {
    expect(timeSliderReadout(unread, 71)).toEqual({ count: null, instant: null, word: "timeNow" });
    expect(timeSliderReadout(unread, 80)).toEqual({
      count: 9,
      instant: null,
      word: "timeHoursAhead",
    });
  });
});
