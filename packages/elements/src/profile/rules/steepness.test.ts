import { expect, test } from "vite-plus/test";

import { classifySteepness, STEEPNESS_OVERLAY_SLUG, STEEPNESS_THRESHOLDS } from "./steepness.js";

test("STEEPNESS_OVERLAY_SLUG matches the backend slug", () => {
  // The studio identifies the overlay by the exact slug the layers manifest carries: the value
  // ships unchanged through the manifest, so the studio reads the same string on both sides of
  // the wire.
  expect(STEEPNESS_OVERLAY_SLUG).toBe("steepness");
});

test("STEEPNESS_THRESHOLDS define the five band breakpoints in degrees", () => {
  expect(STEEPNESS_THRESHOLDS).toEqual([25, 30, 35, 40, 45]);
});

test("classifySteepness returns null below the lowest threshold", () => {
  // The overlay paints transparent below 25°, so the readout drops the field
  // rather than carrying a bottom-band label there.
  expect(classifySteepness(0)).toBeNull();
  expect(classifySteepness(24.9)).toBeNull();
});

test("classifySteepness places a slope into the band that starts at its floor", () => {
  // Each threshold is inclusive of its own band and exclusive of the next, so a
  // slope landing exactly on a breakpoint is classified into the higher band.
  expect(classifySteepness(25)).toBe("25-30");
  expect(classifySteepness(29.99)).toBe("25-30");
  expect(classifySteepness(30)).toBe("30-35");
  expect(classifySteepness(34.99)).toBe("30-35");
  expect(classifySteepness(35)).toBe("35-40");
  expect(classifySteepness(39.99)).toBe("35-40");
  expect(classifySteepness(40)).toBe("40-45");
  expect(classifySteepness(44.99)).toBe("40-45");
});

test("classifySteepness returns the top-open band for slopes at or above 45°", () => {
  expect(classifySteepness(45)).toBe("45+");
  expect(classifySteepness(60)).toBe("45+");
  expect(classifySteepness(89.9)).toBe("45+");
});

test("classifySteepness has no band for a slope that is no number", () => {
  // Every comparison with NaN is false, so read on it falls through to the last answer: the
  // steepest band, on a readout a skier decides by.
  expect(classifySteepness(Number.NaN)).toBeNull();
  // What a caller the compiler does not check hands over for a point with no slope.
  expect(classifySteepness(undefined as never)).toBeNull();
  expect(classifySteepness(null as never)).toBeNull();
});

test("classifySteepness reads a slope past every threshold, an infinite one included, as the last band", () => {
  expect(classifySteepness(89)).toBe("45+");
  expect(classifySteepness(Number.POSITIVE_INFINITY)).toBe("45+");
  expect(classifySteepness(Number.NEGATIVE_INFINITY)).toBeNull();
});
