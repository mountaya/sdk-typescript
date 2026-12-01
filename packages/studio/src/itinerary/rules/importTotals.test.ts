import { expect, test } from "vite-plus/test";

import type { ImportCandidate, ItineraryDraftSegment } from "./import.js";
import { EMPTY_SEGMENTS, importSegmentCounts } from "./importTotals.js";

/**
 * candidate builds one measured candidate. A null metric stands for something the server did not
 * measure.
 */
const candidate = (
  mode: ImportCandidate["mode"],
  distance: number | null,
  ascent: number | null,
  duration: number | null,
): ImportCandidate => ({
  analysis: null,
  ascent,
  descent: null,
  distance,
  duration,
  elevation: null,
  geojson: {
    coordinates: [
      [6, 45],
      [6.1, 45.1],
    ],
    type: "LineString",
  },
  mode,
});

/**
 * segment builds one draft segment. `directions` null stands for a segment the server could not
 * route at all.
 */
const segment = (
  id: string,
  mode: ItineraryDraftSegment["mode"],
  directions: ImportCandidate | null,
  linestring: ImportCandidate,
): ItineraryDraftSegment => ({
  color: "#e8590c",
  directions,
  id,
  linestring,
  mode,
  name: `Segment ${id}`,
  recommendationReason: null,
  snapLocked: false,
  speed: null,
});

test("counts every population the panel states, in one pass", () => {
  const snapped = segment(
    "0",
    "directions",
    candidate("directions", 4200, 130, 3600),
    candidate("linestring", 4300, 150, 3700),
  );
  const byChoice = segment(
    "1",
    "linestring",
    candidate("directions", 3000, 100, 2400),
    candidate("linestring", 3100, 110, 2500),
  );
  const unroutable = segment("2", "linestring", null, candidate("linestring", 2000, 90, 1800));

  expect(importSegmentCounts([snapped, byChoice, unroutable])).toEqual({
    // On its recording by choice AND with no choice: both are created from the recording, so the
    // panel counts them together.
    exact: 2,
    // Both segments the server produced a routed candidate for: the population whose rows can be
    // toggled at all.
    routable: 2,
    snapped: 1,
    total: 3,
    // Only the segment with nothing to offer, never the one that merely differs: conflating them
    // declares something impossible about a segment that has an answer.
    unroutable: 1,
  });
});

test("a segment left in directions mode with no routed candidate counts as exact", () => {
  // The mode says "routed" and the draft cannot render one, so what gets created is the
  // recording. Counting it as snapped would state a total the confirm never produces.
  const stranded = segment("0", "directions", null, candidate("linestring", 2000, 90, 1800));

  expect(importSegmentCounts([stranded])).toEqual({
    exact: 1,
    routable: 0,
    snapped: 0,
    total: 1,
    unroutable: 1,
  });
});

test("counts a read-only list, which is what a store selector hands back", () => {
  const frozen: readonly ItineraryDraftSegment[] = Object.freeze([
    segment("0", "linestring", null, candidate("linestring", 2000, 90, 1800)),
  ]);

  expect(importSegmentCounts(frozen).total).toBe(1);
});

test("counts nothing for an absent draft", () => {
  expect(importSegmentCounts(EMPTY_SEGMENTS)).toEqual({
    exact: 0,
    routable: 0,
    snapped: 0,
    total: 0,
    unroutable: 0,
  });
  expect(EMPTY_SEGMENTS).toEqual([]);
});

test("the shared empty list refuses a write, so one reader cannot corrupt every absent-draft read", () => {
  // Read through a mutable type, as a caller that cast the list away from `readonly` holds it.
  const held = EMPTY_SEGMENTS as ItineraryDraftSegment[];

  expect(() =>
    held.push(segment("0", "linestring", null, candidate("linestring", 2000, 90, 1800))),
  ).toThrow(TypeError);
  expect(Object.isFrozen(EMPTY_SEGMENTS)).toBe(true);
  expect(EMPTY_SEGMENTS).toHaveLength(0);
});

test("the shared empty list is typed readonly: it is assignable to no mutable array", () => {
  const isMutable: typeof EMPTY_SEGMENTS extends ItineraryDraftSegment[] ? true : false = false;

  expect(isMutable).toBe(false);
});
