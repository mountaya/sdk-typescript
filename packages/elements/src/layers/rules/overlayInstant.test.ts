import { expect, test } from "vite-plus/test";

import { overlayInstant } from "./overlayInstant.js";

/**
 * The one moment a map's time-dependent surfaces show: a pinned instant as it is, and the start
 * of the clock's minute with none pinned.
 */

/** The clock's reading the cases share: the first millisecond of a minute. */
const MINUTE_START_MS = 1_773_489_600_000;

/** The instant a reader pinned in these cases, and its epoch milliseconds. */
const pinned = new Date("2026-03-14T09:26:53.900Z");
const PINNED_MS = 1_773_480_413_900;

test("a pinned instant is itself, to the millisecond, whatever the clock reads", () => {
  expect(overlayInstant(pinned, MINUTE_START_MS)?.getTime()).toBe(PINNED_MS);
  expect(overlayInstant(pinned, MINUTE_START_MS + 59_999)?.getTime()).toBe(PINNED_MS);
  // Ahead of the clock as well as behind it.
  expect(overlayInstant(pinned, PINNED_MS - 3_600_000)?.getTime()).toBe(PINNED_MS);
});

test("with none pinned it is the start of the minute the clock reads", () => {
  expect(overlayInstant(null, MINUTE_START_MS)?.getTime()).toBe(MINUTE_START_MS);
  expect(overlayInstant(null, MINUTE_START_MS + 59_999)?.getTime()).toBe(MINUTE_START_MS);
  expect(overlayInstant(null, MINUTE_START_MS + 60_000)?.getTime()).toBe(MINUTE_START_MS + 60_000);
});

test("a reading before the epoch falls in the minute before it", () => {
  // Floored, never truncated toward zero, which would answer the epoch itself.
  expect(overlayInstant(null, -30_000)?.getTime()).toBe(-60_000);
  expect(overlayInstant(null, -60_000)?.getTime()).toBe(-60_000);
});

test("an Invalid Date is read as none pinned", () => {
  expect(overlayInstant(new Date("tomorrow"), MINUTE_START_MS + 59_999)?.getTime()).toBe(
    MINUTE_START_MS,
  );
});

test("a clock that reads no instant shows none, with nothing pinned", () => {
  expect(overlayInstant(null, Number.NaN)).toBeNull();
  expect(overlayInstant(null, Number.POSITIVE_INFINITY)).toBeNull();
  expect(overlayInstant(new Date(Number.NaN), Number.NaN)).toBeNull();
  // A reading past the last instant a Date holds.
  expect(overlayInstant(null, 8.64e15 + 60_000)).toBeNull();
});

test("a pinned instant is shown under a clock that reads none", () => {
  expect(overlayInstant(pinned, Number.NaN)?.getTime()).toBe(PINNED_MS);
});

test("each answer is a date of its own, which a caller may change", () => {
  const shown = overlayInstant(pinned, MINUTE_START_MS);

  expect(shown).not.toBe(pinned);
  shown?.setTime(0);
  expect(pinned.getTime()).toBe(PINNED_MS);
  expect(overlayInstant(null, MINUTE_START_MS)).not.toBe(overlayInstant(null, MINUTE_START_MS));
});
