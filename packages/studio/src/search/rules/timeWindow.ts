/**
 * The forecast window a studio's time is chosen in: the elements' time slider track
 * (`timeSliderWindow`, `TIME_WINDOW_PAST_HOURS`, `TIME_WINDOW_FUTURE_HOURS`), and the bounds a
 * shared link's `time_offset` is clamped to, which are the same window in minutes, so a slider and
 * a link can never name an instant the other refuses.
 */

import { TIME_WINDOW_FUTURE_HOURS, TIME_WINDOW_PAST_HOURS } from "@mountaya/elements/layers";
import { convertDuration } from "@mountaya/elements/units";

export {
  TIME_WINDOW_FUTURE_HOURS,
  TIME_WINDOW_PAST_HOURS,
  type TimeSliderWindow,
  timeSliderWindow,
} from "@mountaya/elements/layers";

/**
 * TIME_OFFSET_MIN_MINUTES is the earliest overlay time offset the studio states, in minutes from
 * now (negative, the past): `TIME_WINDOW_PAST_HOURS` back. The URL's `time_offset` is clamped to it
 * on the way in and on the way out, so an offset never names an instant the time-aware overlays
 * carry no tiles for.
 */
export const TIME_OFFSET_MIN_MINUTES = -convertDuration(TIME_WINDOW_PAST_HOURS, "hour", "minute");

/**
 * TIME_OFFSET_MAX_MINUTES is the latest overlay time offset the studio states, in minutes from
 * now: `TIME_WINDOW_FUTURE_HOURS` ahead, clamped to as {@link TIME_OFFSET_MIN_MINUTES} is.
 */
export const TIME_OFFSET_MAX_MINUTES = convertDuration(TIME_WINDOW_FUTURE_HOURS, "hour", "minute");
