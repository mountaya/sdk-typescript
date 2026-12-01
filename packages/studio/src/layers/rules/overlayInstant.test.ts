import { expect, test } from "vite-plus/test";

import { overlayInstant as elementsOverlayInstant } from "@mountaya/elements/layers";
import { convertDuration } from "@mountaya/elements/units";

import { zoneTimeReferenceSeconds } from "../../map/rules/mapProjection.js";
import { overlayInstant } from "./overlayInstant.js";

/**
 * The one moment a studio's time-dependent surfaces show. What it answers is the elements' rule,
 * whose suite holds it; this one holds the studio to it and to its zone layers.
 */

/** The clock's reading the cases share: the first millisecond of a minute. */
const MINUTE_START_MS = 1_773_489_600_000;

test("is the elements' own", () => {
  expect(overlayInstant).toBe(elementsOverlayInstant);
});

test("with none pinned it is the instant the zone layers are read against, so the surfaces agree", () => {
  for (const nowMs of [MINUTE_START_MS, MINUTE_START_MS + 1, MINUTE_START_MS + 59_999]) {
    const instant = overlayInstant(null, nowMs);

    expect(instant?.getTime()).toBe(
      convertDuration(zoneTimeReferenceSeconds(null, nowMs), "second", "millisecond"),
    );
  }
});

test("a pin the zone layers read is the instant the surfaces show", () => {
  const pinned = "2026-03-14T09:26:00.000Z";

  expect(overlayInstant(new Date(pinned), MINUTE_START_MS)?.getTime()).toBe(
    convertDuration(zoneTimeReferenceSeconds(pinned, MINUTE_START_MS), "second", "millisecond"),
  );
});
