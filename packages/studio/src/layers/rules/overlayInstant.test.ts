import { expect, test } from "vitest";

import { convertDuration } from "@mountaya/elements/units";

import { zoneTimeReferenceSeconds } from "../../map/rules/mapProjection.js";
import { overlayInstant } from "./overlayInstant.js";

/**
 * The one moment a map's time-dependent surfaces show: a pinned instant as it is, and the start
 * of the clock's minute with none pinned, which is the instant the zone layers are read against.
 */

/** The clock's reading the cases share: the first millisecond of a minute. */
const MINUTE_START_MS = 1_773_489_600_000;

/** The instant a reader pinned in these cases, and its epoch milliseconds. */
const PINNED = "2026-03-14T09:26:53.900Z";
const PINNED_MS = 1_773_480_413_900;

test("a pinned instant is itself, to the millisecond, whatever the clock reads", () => {
  expect(overlayInstant(PINNED, MINUTE_START_MS)?.getTime()).toBe(PINNED_MS);
  expect(overlayInstant(PINNED, MINUTE_START_MS + 59_999)?.getTime()).toBe(PINNED_MS);
  // Ahead of the clock as well as behind it.
  expect(overlayInstant(PINNED, PINNED_MS - 3_600_000)?.getTime()).toBe(PINNED_MS);
});

test("a pinned instant that states an offset is the instant it names", () => {
  expect(overlayInstant("2026-03-14T10:26:53.900+01:00", MINUTE_START_MS)?.getTime()).toBe(
    PINNED_MS,
  );
});

test("with none pinned it is the start of the minute the clock reads", () => {
  expect(overlayInstant(null, MINUTE_START_MS)?.getTime()).toBe(MINUTE_START_MS);
  expect(overlayInstant(null, MINUTE_START_MS + 59_999)?.getTime()).toBe(MINUTE_START_MS);
  expect(overlayInstant(null, MINUTE_START_MS + 60_000)?.getTime()).toBe(MINUTE_START_MS + 60_000);
});

test("with none pinned it is the instant the zone layers are read against, so the surfaces agree", () => {
  for (const nowMs of [MINUTE_START_MS, MINUTE_START_MS + 1, MINUTE_START_MS + 59_999]) {
    const instant = overlayInstant(null, nowMs);

    expect(instant?.getTime()).toBe(
      convertDuration(zoneTimeReferenceSeconds(null, nowMs), "second", "millisecond"),
    );
  }
});

test("a pin that names no instant is read as none pinned, the empty string among them", () => {
  expect(overlayInstant("tomorrow", MINUTE_START_MS + 59_999)?.getTime()).toBe(MINUTE_START_MS);
  expect(overlayInstant("", MINUTE_START_MS + 60_000)?.getTime()).toBe(MINUTE_START_MS + 60_000);
});

test("a clock that reads no instant shows none, with nothing pinned", () => {
  expect(overlayInstant(null, Number.NaN)).toBeNull();
  expect(overlayInstant(null, Number.POSITIVE_INFINITY)).toBeNull();
  expect(overlayInstant("tomorrow", Number.NaN)).toBeNull();
});

test("a pinned instant is shown under a clock that reads none", () => {
  expect(overlayInstant(PINNED, Number.NaN)?.getTime()).toBe(PINNED_MS);
});

test("each answer is a date of its own, which a caller may keep", () => {
  const first = overlayInstant(null, MINUTE_START_MS);
  const second = overlayInstant(null, MINUTE_START_MS);

  expect(first).not.toBe(second);
  expect(first).toEqual(second);
});
