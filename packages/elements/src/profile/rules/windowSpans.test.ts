import { describe, expect, it } from "vite-plus/test";

import { placeSpans } from "./windowSpans.js";

describe("placeSpans", () => {
  it("leaves out a stretch the window does not reach, and one that only touches its end", () => {
    const placed = placeSpans(
      [
        { from: 0, to: 4000 },
        { from: 4000, to: 5000 },
        { from: 4000, to: 10000 },
      ],
      10000,
      { from: 5000, to: 10000 },
    );

    expect(placed.map(({ index }) => index)).toEqual([2]);
  });

  it("cuts a stretch at the window's ends, keeping its own ends in order", () => {
    expect(placeSpans([{ from: 9000, to: 1000 }], 10000, { from: 2000, to: 8000 })).toEqual([
      { end: 100, from: 1000, index: 0, span: { from: 9000, to: 1000 }, start: 0, to: 9000 },
    ]);
  });

  it("leaves out a stretch of no length, which a screen reader would announce with no width", () => {
    expect(placeSpans([{ from: 3000, to: 3000 }], 10000).map(({ index }) => index)).toEqual([]);
  });

  it("places along the whole itinerary where no window is given, in the order given", () => {
    const placed = placeSpans(
      [
        { color: "b", from: 6000, to: 8000 },
        { color: "a", from: 2000, to: 4000 },
        { color: "c", from: 10000, to: 12000 },
      ],
      10000,
    );

    expect(placed.map(({ end, span, start }) => [span.color, start, end])).toEqual([
      ["b", 60, 80],
      ["a", 20, 40],
    ]);
  });

  it("reads a window given backwards in order", () => {
    expect(
      placeSpans([{ from: 4000, to: 6000 }], 10000, { from: 8000, to: 2000 }).map(
        ({ end, start }) => [start, end],
      ),
    ).toEqual([[33.333, 66.667]]);
  });
});
