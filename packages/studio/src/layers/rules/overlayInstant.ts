import { convertDuration } from "@mountaya/elements/units";

import { zoneTimeReferenceSeconds } from "../../map/rules/mapProjection.js";

/**
 * overlayInstant answers the moment the time-dependent surfaces of a map show: the tiles a
 * server stamps with an instant, the light a hillshade is drawn under, and the "as of" line a
 * surface states beside them.
 *
 * A pinned instant is itself, to the millisecond, whatever the clock reads. With none pinned
 * it is the start of the minute the clock reads, which is the instant the zone layers are read
 * against ({@link zoneTimeReferenceSeconds}), so every surface shows one moment under a host's
 * own clock: a host that replays a past session shows that session's weather, sun and zones
 * together.
 *
 * None is pinned for null, for an empty string and for a string that names no instant
 * ("tomorrow"). The verb that writes the pin refuses such a string, and a pin restored from a
 * link or a past session can still hold one: it is read as no pin, as the zone reference reads
 * it.
 *
 * It keeps no time and reads no clock: the caller hands over the clock seam's reading, and asks
 * again when the pin changes or the minute turns.
 *
 * @param overlayTimestamp The pinned instant as an ISO 8601 string, the store's
 * `overlayTimestamp`, or null with none pinned.
 * @param nowMs The current instant in epoch milliseconds, read off the clock seam.
 * @returns The instant to show, a `Date` of the caller's own. Null with none pinned under a
 * clock that reads no instant (`NaN`, an infinity): there is no moment to show, and a caller
 * draws nothing for it.
 *
 * @example
 * ```ts
 * import { overlayInstant } from "@mountaya/studio";
 *
 * const minuteStart = Date.UTC(2026, 2, 14, 12, 0);
 *
 * overlayInstant("2026-03-14T09:26:53.900Z", minuteStart); // the pinned instant, as a Date
 * overlayInstant(null, minuteStart + 59_999); // the start of that minute
 * overlayInstant(null, Number.NaN); // null: the clock reads no instant
 * ```
 */
export const overlayInstant = (overlayTimestamp: string | null, nowMs: number): Date | null => {
  const pinned = overlayTimestamp ? new Date(overlayTimestamp) : null;
  if (pinned !== null && !Number.isNaN(pinned.getTime())) {
    return pinned;
  }

  const live = new Date(
    convertDuration(zoneTimeReferenceSeconds(null, nowMs), "second", "millisecond"),
  );

  return Number.isNaN(live.getTime()) ? null : live;
};
