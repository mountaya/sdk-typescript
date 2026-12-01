import { describe, expect, it } from "vite-plus/test";

import { containedFrameSize } from "./PreviewStage.js";

/**
 * containedFrameSize is the pure letterbox-contain math the preview stage sizes its
 * aspect-true frame with, so the frame reshapes to the exact output ratio (rather
 * than relying on a flex item's fragile aspect-ratio sizing, which did not reshape
 * across aspects). These cases pin the binding-dimension choice and the no-area
 * fallback signal.
 */
describe("containedFrameSize", () => {
  it("binds to the width for an aspect wider than the backdrop", () => {
    // 16:9 (1.778) inside a 1000x600 (1.667) backdrop is limited by width, so the
    // frame spans the full width and its height follows the ratio: exactly 16:9.
    expect(containedFrameSize(1000, 600, 16 / 9)).toEqual({ height: 562.5, width: 1000 });
  });

  it("binds to the height for an aspect taller than the backdrop", () => {
    // 9:16 (0.5625) inside 1000x600 is limited by height, so the frame is as tall as
    // the backdrop and its width follows the ratio.
    expect(containedFrameSize(1000, 600, 9 / 16)).toEqual({ height: 600, width: 337.5 });
  });

  it("fits a square inside a landscape backdrop by its height", () => {
    expect(containedFrameSize(1000, 600, 1)).toEqual({ height: 600, width: 600 });
  });

  it("fits a square inside a portrait backdrop by its width", () => {
    expect(containedFrameSize(600, 1000, 1)).toEqual({ height: 600, width: 600 });
  });

  it("returns null when the backdrop has no area yet", () => {
    expect(containedFrameSize(0, 0, 16 / 9)).toBeNull();
    expect(containedFrameSize(1000, 0, 1)).toBeNull();
    expect(containedFrameSize(0, 600, 1)).toBeNull();
  });

  it("returns null for a non-positive ratio", () => {
    expect(containedFrameSize(1000, 600, 0)).toBeNull();
    expect(containedFrameSize(1000, 600, -1)).toBeNull();
  });

  it("returns null for a side or a ratio that is no positive finite number", () => {
    // A comparison with NaN is false either way, so a guard written as `<= 0` lets NaN
    // through, and a box with a NaN side is no box to render at.
    expect(containedFrameSize(Number.NaN, 600, 1)).toBeNull();
    expect(containedFrameSize(1000, Number.NaN, 1)).toBeNull();
    expect(containedFrameSize(1000, 600, Number.NaN)).toBeNull();
    // An unbounded ratio or backdrop has no box of that aspect that fits.
    expect(containedFrameSize(1000, 600, Number.POSITIVE_INFINITY)).toBeNull();
    expect(containedFrameSize(Number.POSITIVE_INFINITY, 600, 1)).toBeNull();
    expect(containedFrameSize(1000, Number.POSITIVE_INFINITY, 1)).toBeNull();
  });
});
