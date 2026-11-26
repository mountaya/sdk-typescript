/**
 * What a time slider draws and commits over its track, a {@link TimeSliderWindow}: its ticks,
 * what a release of its thumb pins, and what its thumb reads at a stop.
 *
 * A slider in any binding is these three answers and the track's own members: its thumb stands
 * at `valueAt` of the pinned instant, its fill runs from `nowValue` to the thumb, and it is held,
 * under the word `layers.timeUnavailable`, where `startMs` is null. The words a tick and a readout
 * carry are keys of the elements' `layers` section, so every binding says them in the reader's
 * language through the same copy.
 */

import { convertDuration } from "../../units/rules/conversions.js";
import type { TimeSliderWindow } from "./timeWindow.js";

/** How many stops of a time slider's track make a day: a stop stands for an hour. */
export const TIME_SLIDER_DAY_STOPS = convertDuration(1, "day", "hour");

/** The words of the elements' `layers` section a tick of a time slider is labelled with. */
type TickWord = "timeMinus2d" | "timeNow" | "timePlus2d" | "timePlus5d";

/**
 * The days whose ticks carry a word, each as whole days from the stop of the clock's reading,
 * with the word of the elements' `layers` section it carries: two days back, the clock's reading,
 * two days ahead and five days ahead, so the track has fixed anchors to read and the days between
 * them stay bare.
 */
export const TIME_SLIDER_LABELLED_DAYS: readonly {
  readonly days: number;
  readonly word: TickWord;
}[] = [
  { days: -2, word: "timeMinus2d" },
  { days: 0, word: "timeNow" },
  { days: 2, word: "timePlus2d" },
  { days: 5, word: "timePlus5d" },
];

/** TimeSliderTick is one tick of a time slider's track. */
export interface TimeSliderTick {
  /** The stop the tick stands at. */
  readonly value: number;
  /** The word of the elements' `layers` section the tick is labelled with, or null for none. */
  readonly word: TickWord | null;
}

/**
 * timeSliderTicks answers the ticks of a time slider: one at the stop of the clock's reading and
 * one at every whole day either side of it, as far as the track runs, in the track's order. A
 * tick of a labelled day carries its word, `timeMinus2d`, `timeNow`, `timePlus2d` or
 * `timePlus5d`, and every other tick none.
 *
 * The ticks are the same for every reading, since the track's stops are hours and its length is
 * no clock's: a track of no instant ticks as any other.
 *
 * @param timeWindow The track, as `timeSliderWindow` lays it out.
 *
 * @example
 * ```ts
 * import { timeSliderTicks, timeSliderWindow } from "@mountaya/elements/layers";
 *
 * const ticks = timeSliderTicks(timeSliderWindow(Date.now()));
 * ```
 */
export const timeSliderTicks = (
  timeWindow: Pick<TimeSliderWindow, "maxValue" | "nowValue">,
): readonly TimeSliderTick[] => {
  const { maxValue, nowValue } = timeWindow;
  const ticks: TimeSliderTick[] = [];

  for (
    let value = nowValue % TIME_SLIDER_DAY_STOPS;
    value <= maxValue;
    value += TIME_SLIDER_DAY_STOPS
  ) {
    const labelled = TIME_SLIDER_LABELLED_DAYS.find(
      ({ days }) => nowValue + days * TIME_SLIDER_DAY_STOPS === value,
    );
    ticks.push({ value, word: labelled?.word ?? null });
  }

  return ticks;
};

/**
 * timeSliderRelease answers what a release of a time slider's thumb on a stop commits: the
 * instant the stop stands for as the pin, or no pin on the stop of the clock's reading, so every
 * surface that reads the time follows the clock again rather than holding the moment it read at
 * the release.
 *
 * A track of no instant commits nothing: a stop of it names no time to show.
 *
 * @param timeWindow The track, as `timeSliderWindow` lays it out.
 * @param value The stop the thumb is let go on.
 * @returns `{ pin }`, the instant to pin or null for none, which a binding hands to the layers
 *   selection's `setInstant`; or null where the release commits nothing.
 *
 * @example
 * ```ts
 * import { type LayersSelectionEngine, timeSliderRelease, timeSliderWindow } from "@mountaya/elements/layers";
 *
 * declare const selection: LayersSelectionEngine;
 * declare const value: number;
 *
 * const released = timeSliderRelease(timeSliderWindow(Date.now()), value);
 * if (released !== null) {
 *   selection.setInstant(released.pin);
 * }
 * ```
 */
export const timeSliderRelease = (
  timeWindow: Pick<TimeSliderWindow, "dateAt" | "nowValue">,
  value: number,
): { readonly pin: Date | null } | null => {
  const instant = timeWindow.dateAt(value);
  if (instant === null) {
    return null;
  }

  return { pin: value === timeWindow.nowValue ? null : instant };
};

/**
 * TimeSliderReadout is what a time slider's thumb reads at a stop: the instant it stands for, and
 * its offset from the stop of the clock's reading as a word of the elements' `layers` section with
 * its count.
 *
 * The word is `timeNow`, with no count, at the stop of the clock's reading, and otherwise a counted
 * word, `timeHoursAhead` or `timeHoursAgo` under a day and `timeDaysAhead` or `timeDaysAgo` from a
 * day on, with the whole hours or days as its count, never below one.
 */
export type TimeSliderReadout =
  | {
      /** The instant the stop stands for, or null for a stop of a track of no instant. */
      readonly instant: Date | null;
      /** The word the stop of the clock's reading reads. */
      readonly word: "timeNow";
      /** No count: the word counts nothing. */
      readonly count: null;
    }
  | {
      /** The instant the stop stands for, or null for a stop of a track of no instant. */
      readonly instant: Date | null;
      /** The counted word the offset reads, ahead of the clock's reading or behind it. */
      readonly word: "timeDaysAgo" | "timeDaysAhead" | "timeHoursAgo" | "timeHoursAhead";
      /** The whole hours or days of the offset, never below one. */
      readonly count: number;
    };

/**
 * timeSliderReadout answers what a time slider's thumb reads at a stop: the instant the stop
 * stands for, and its offset from the stop of the clock's reading, in hours.
 *
 * No offset reads `timeNow`. An offset under a day reads its whole hours, and one of a day or
 * more its whole days, truncated toward the clock's reading, so 47 hours ahead reads one day
 * ahead: a day here is 24 stops, never a calendar day, which is why the words are counted ones
 * ("in 1 day") and never a platform's relative words ("tomorrow"). A stop of a track of no instant
 * reads its offset alone.
 *
 * A binding writes the tooltip as the instant through the locale services (the reader's weekday,
 * day, month, hour and minute in the device's time zone), then ` · `, then the offset's word.
 *
 * @param timeWindow The track, as `timeSliderWindow` lays it out.
 * @param value The stop the thumb stands at.
 *
 * @example
 * ```ts
 * import { timeSliderReadout, timeSliderWindow } from "@mountaya/elements/layers";
 * import { elementsStrings } from "@mountaya/elements/i18n";
 *
 * const readout = timeSliderReadout(timeSliderWindow(Date.now()), 77);
 * const words = elementsStrings.en.layers;
 * const said = readout.word === "timeNow" ? words.timeNow : words[readout.word](readout.count);
 * ```
 */
export const timeSliderReadout = (
  timeWindow: Pick<TimeSliderWindow, "dateAt" | "nowValue">,
  value: number,
): TimeSliderReadout => {
  const instant = timeWindow.dateAt(value);
  const hours = Math.round(value - timeWindow.nowValue);

  if (hours === 0) {
    return { count: null, instant, word: "timeNow" };
  }

  // Truncated toward the clock's reading: 47 hours is one day, either way.
  const days = Math.trunc(convertDuration(hours, "hour", "day"));
  if (days !== 0) {
    return { count: Math.abs(days), instant, word: days > 0 ? "timeDaysAhead" : "timeDaysAgo" };
  }

  return { count: Math.abs(hours), instant, word: hours > 0 ? "timeHoursAhead" : "timeHoursAgo" };
};
