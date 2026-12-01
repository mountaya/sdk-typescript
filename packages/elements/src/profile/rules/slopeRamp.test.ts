import { expect, test } from "vite-plus/test";

import { slopeRampColor } from "./slopeRamp.js";

/**
 * The ramp's anchors and its blend, read as colours a reader would recognise.
 *
 * The palette is the product decision, not an implementation detail, so the literals are what is
 * pinned: a stop nudged by a degree or a hue is a visible change to every elevation profile drawn
 * with this, and it should be a diff somebody chose.
 */

test("a flat slope reads the shared green floor", () => {
  expect(slopeRampColor(0)).toBe("#66bb6a");
});

test("an uphill slope at a stop reads that ascent color exactly", () => {
  // 6° is an ascent stop (orange); the ramp returns it unblended.
  expect(slopeRampColor(6)).toBe("#ff9800");
});

test("a downhill slope at a stop reads that descent color exactly", () => {
  // -11° is the magnitude-11 descent stop (deep blue).
  expect(slopeRampColor(-11)).toBe("#1565c0");
});

test("a slope steeper than the last stop clamps to its color", () => {
  expect(slopeRampColor(40)).toBe("#b71c1c");
  expect(slopeRampColor(-40)).toBe("#0d47a1");
});

test("a slope between two stops blends their colors by position", () => {
  // 4.5° sits halfway between the 3° yellow (#FFEB3B) and 6° orange (#FF9800)
  // ascent stops, so each channel is the midpoint of the two.
  // R: 0xFF↔0xFF = ff; G: 0xEB(235)↔0x98(152) midpoint 193.5→194 = c2;
  // B: 0x3B(59)↔0x00 midpoint 29.5→30 = 1e.
  expect(slopeRampColor(4.5)).toBe("#ffc21e");
});

test("ascent and descent ramps diverge for the same magnitude", () => {
  // A +3° uphill is warm yellow; a -3° downhill is cool blue.
  expect(slopeRampColor(3)).toBe("#ffeb3b");
  expect(slopeRampColor(-3)).toBe("#29b6f6");
});

test("every colour the ramp returns is lowercase, blended or not", () => {
  // The casing is load-bearing, which is why it is asserted rather than left to the one-off
  // checks above: an at-stop colour comes verbatim out of the table (written uppercase, the way
  // a designer hands them over) and a blended one is built channel-by-channel in lowercase. A
  // caller comparing two colours for equality (a chart deciding whether a stretch needs a new
  // gradient stop) would otherwise see `#FF9800` and `#ff9800` as two different paints.
  const sampled = [-40, -22, -11, -6, -3, -2, -0.5, 0, 0.5, 2, 3, 6, 11, 22, 40].map(
    slopeRampColor,
  );

  expect(sampled.filter((color) => color !== color.toLowerCase())).toEqual([]);
  expect(sampled.filter((color) => /^#[0-9a-f]{6}$/.test(color)).length).toBe(sampled.length);
});

test("a slope that is no number reads the colour of no reading, not the flat green", () => {
  // NaN is neither above nor below zero, so read on it falls through to the answer for a flat
  // slope, and a stretch with no grade is painted as level ground.
  expect(slopeRampColor(Number.NaN)).toBe("#94a3b8");
  expect(slopeRampColor(undefined as never)).toBe("#94a3b8");
  expect(slopeRampColor(Number.NaN)).not.toBe(slopeRampColor(0));
});

test("an infinite slope clamps to the last stop of its half", () => {
  expect(slopeRampColor(Number.POSITIVE_INFINITY)).toBe("#b71c1c");
  expect(slopeRampColor(Number.NEGATIVE_INFINITY)).toBe("#0d47a1");
});
