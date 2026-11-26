import { convertDuration } from "../../units/rules/conversions.js";

/**
 * overlayInstant answers the moment a map's time-dependent surfaces show: the tiles a server
 * stamps with an instant, the light a hillshade is drawn under, and the line a surface states the
 * moment on.
 *
 * A pinned instant is itself, to the millisecond, whatever the clock reads: behind the pin, ahead
 * of it, and under a clock that reads none. With none pinned it is the start of the minute the
 * clock's reading falls in, the reading floored to a whole minute from the epoch, so a reading
 * before the epoch falls in the minute before it. Every surface that reads it therefore shows one
 * moment, and moves when the minute does.
 *
 * An Invalid Date names no instant and is read as none pinned, as a pin restored from a link
 * that names no moment is.
 *
 * It keeps no time and reads no clock: the caller hands over the clock's reading, and asks again
 * when the pin changes or the minute turns.
 *
 * @param pinned The instant a reader pinned, the layers selection's `instant`, or null with none
 *   pinned.
 * @param nowMs The clock's reading, in epoch milliseconds.
 * @returns The instant to show, a `Date` of the caller's own. Null with none pinned under a clock
 *   that reads no instant (`NaN`, an infinity, or a reading past the instants a `Date` holds):
 *   there is no moment to show, and a surface draws nothing for it.
 *
 * @example
 * ```ts
 * import { overlayInstant } from "@mountaya/elements/layers";
 *
 * const minuteStart = Date.UTC(2026, 2, 14, 12, 0);
 *
 * overlayInstant(new Date("2026-03-14T09:26:53.900Z"), minuteStart); // the pinned instant
 * overlayInstant(null, minuteStart + 59_999); // the start of that minute
 * overlayInstant(null, Number.NaN); // null: the clock reads no instant
 * ```
 */
export const overlayInstant = (pinned: Date | null, nowMs: number): Date | null => {
  const pinnedMs = pinned === null ? Number.NaN : pinned.getTime();
  if (!Number.isNaN(pinnedMs)) {
    return new Date(pinnedMs);
  }

  // Floored rather than truncated, so a reading before the epoch falls in the minute before it.
  const minutes = Math.floor(convertDuration(nowMs, "millisecond", "minute"));
  const minute = new Date(convertDuration(minutes, "minute", "millisecond"));

  return Number.isNaN(minute.getTime()) ? null : minute;
};
