import { describe, expect, test } from "vite-plus/test";

import { makeLineSegment } from "../../testing/itinerary.js";
import { bandColor, profileModelOf } from "./profileModel.js";

describe("bandColor", () => {
  test("an organization segment color paints the whole curve in that one color", () => {
    // The embed passes the org's color, so every stretch takes it no matter what color its
    // segment carries: the curve reads as one route, matching what the map paints.
    expect(bandColor("#ff6b00", "#fa5252")).toBe("#ff6b00");
    expect(bandColor("#ff6b00", null)).toBe("#ff6b00");
  });

  test("without an organization segment color each stretch keeps its own", () => {
    // The in-app studio and the share view pass no color, so a segment's own hue survives and a
    // colorless one falls back to the neutral the segment chooser's circle shows.
    expect(bandColor(undefined, "#fa5252")).toBe("#fa5252");
    expect(bandColor(undefined, null)).toBe("var(--mantine-color-gray-6)");
  });

  test("every color it resolves is one an SVG gradient stop can actually paint", () => {
    // The trap a neutral fallback sits in. The curve is painted through a gradient,
    // and `stop-color` resolves a custom property but NOT a Mantine shorthand, so
    // "gray.6" renders as nothing at all, silently, on exactly the segments that carry no
    // color of their own. Stated as a rule rather than as one value so a future fallback
    // cannot quietly bring a token back.
    for (const color of [
      bandColor(undefined, null),
      bandColor(undefined, "#fa5252"),
      bandColor("#ff6b00", null),
    ]) {
      expect(color).toMatch(/^(#|rgb|hsl|var\()/);
    }
  });
});

describe("profileModelOf", () => {
  test("paints each segment's stretch of curve in its own colour, or in the one it is handed", () => {
    const segments = [
      makeLineSegment({ color: "#fa5252", id: "a" }),
      makeLineSegment({ color: "#228be6", id: "b" }),
    ];

    expect(profileModelOf(segments, undefined).curveColors.map((span) => span.color)).toEqual([
      "#fa5252",
      "#228be6",
    ]);
    expect(profileModelOf(segments, "#ff6b00").curveColors.map((span) => span.color)).toEqual([
      "#ff6b00",
      "#ff6b00",
    ]);
  });
});
