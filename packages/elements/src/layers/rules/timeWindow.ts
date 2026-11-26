import { convertDuration } from "../../units/rules/conversions.js";

/**
 * TIME_WINDOW_PAST_HOURS is how far before the clock's reading a time slider's track reaches, in
 * hours.
 *
 * The Tile API draws an overlay it stamps for an instant from three days back. The track stops an
 * hour short of that on purpose: a request leaves at one instant and is checked against the
 * server's clock at a later one, so an instant a full 72 hours back would already be past the
 * limit when it arrives.
 */
export const TIME_WINDOW_PAST_HOURS = 71;

/**
 * TIME_WINDOW_FUTURE_HOURS is how far after the clock's reading a time slider's track reaches, in
 * hours: the six days ahead the Tile API draws a stamped overlay for.
 */
export const TIME_WINDOW_FUTURE_HOURS = 144;

/**
 * TimeSliderWindow is the track of a time slider, one stop an hour, laid out around one clock
 * reading.
 *
 * A stop is a whole number of hours from the track's start: stop 0 is the earliest instant the
 * time-aware overlays hold, {@link TimeSliderWindow.nowValue} the stop of the clock's reading and
 * {@link TimeSliderWindow.maxValue} the last.
 *
 * A track has an instant at every stop or at none, and {@link TimeSliderWindow.startMs} says
 * which: {@link timeSliderWindow} states when a track has none.
 */
export interface TimeSliderWindow {
  /**
   * dateAt answers the instant a stop stands for: the track's start plus the stop's hours.
   *
   * It answers null on a track of no instant, and for a value that stands for none: one that is
   * not a number, or one so far off the track that a `Date` cannot hold its instant. What it
   * answers is therefore always safe to format and to send.
   */
  readonly dateAt: (value: number) => Date | null;
  /** The track's last stop: its whole length, in hours. */
  readonly maxValue: number;
  /** The stop that stands for the clock's reading. */
  readonly nowValue: number;
  /**
   * The instant stop 0 stands for, in epoch milliseconds, or null on a track of no instant.
   */
  readonly startMs: number | null;
  /**
   * valueAt answers the stop an instant is placed at: its nearest stop, a half hour going to the
   * later one, and the nearest end for an instant off the track, so a pin the track has moved
   * past still places a thumb.
   *
   * No pin is placed at {@link TimeSliderWindow.nowValue}, and so is an Invalid Date, which names
   * no instant, and every instant on a track of no instant.
   */
  readonly valueAt: (instant: Date | null) => number;
}

/**
 * instantAt answers the instant at `ms` epoch milliseconds, or null where a `Date` holds none
 * there.
 */
const instantAt = (ms: number): Date | null => {
  const date = new Date(ms);

  return Number.isNaN(date.getTime()) ? null : date;
};

/**
 * timeSliderWindow lays a time slider's track out around `nowMs`, the clock's reading in epoch
 * milliseconds, at one stop an hour, from {@link TIME_WINDOW_PAST_HOURS} before it to
 * {@link TIME_WINDOW_FUTURE_HOURS} after it.
 *
 * It reads no clock: the caller hands over the reading, so a host that pins or replays time moves
 * the track with it.
 *
 * **A reading that is no instant.** A clock that reads `NaN`, an infinite number, or one so far
 * out that an end of the track falls past the instants a `Date` holds (8.64e15 milliseconds from
 * the epoch) lays out a track of no instant. Its stops are hours and its length is no clock's, so
 * {@link TimeSliderWindow.maxValue} and {@link TimeSliderWindow.nowValue} are what they always
 * are; {@link TimeSliderWindow.startMs} is null, {@link TimeSliderWindow.dateAt} answers null for
 * every stop and {@link TimeSliderWindow.valueAt} places every instant at `nowValue`. A slider
 * reads that as a track with nothing to place and nothing to pin.
 *
 * @example
 * ```ts
 * import { timeSliderWindow } from "@mountaya/elements/layers";
 *
 * declare const pinned: Date | null;
 *
 * const track = timeSliderWindow(Date.now());
 * const thumb = track.valueAt(pinned);
 * const sixHoursLater = track.dateAt(thumb + 6);
 * ```
 */
export const timeSliderWindow = (nowMs: number): TimeSliderWindow => {
  const maxValue = TIME_WINDOW_PAST_HOURS + TIME_WINDOW_FUTURE_HOURS;
  const firstMs = nowMs - convertDuration(TIME_WINDOW_PAST_HOURS, "hour", "millisecond");
  const lastMs = firstMs + convertDuration(maxValue, "hour", "millisecond");

  // Both ends are instants or the track has none: every stop lies between them, so a track whose
  // ends a Date holds has an instant at each of its stops.
  const startMs = instantAt(firstMs) !== null && instantAt(lastMs) !== null ? firstMs : null;

  return {
    dateAt: (value) =>
      startMs === null ? null : instantAt(startMs + convertDuration(value, "hour", "millisecond")),
    maxValue,
    nowValue: TIME_WINDOW_PAST_HOURS,
    startMs,
    valueAt: (instant) => {
      if (instant === null || startMs === null) {
        return TIME_WINDOW_PAST_HOURS;
      }

      // Math.round takes a half hour to the later stop, either side of the epoch.
      const hours = Math.round(convertDuration(instant.getTime() - startMs, "millisecond", "hour"));

      // An Invalid Date has no hour, and no end of the track is nearer.
      return Number.isNaN(hours) ? TIME_WINDOW_PAST_HOURS : Math.min(maxValue, Math.max(0, hours));
    },
  };
};
