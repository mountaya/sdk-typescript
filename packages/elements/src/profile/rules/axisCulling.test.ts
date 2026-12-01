import { describe, expect, it } from "vite-plus/test";

import { type AxisLabelBox, cullCrowdedLabels } from "./axisCulling.js";

/** A label of the given width, starting where it is told. */
const box = (key: string, left: number, width = 60): AxisLabelBox => ({
  key,
  left,
  right: left + width,
});

describe("cullCrowdedLabels", () => {
  it("hides nothing when every label clears its neighbour", () => {
    const hidden = cullCrowdedLabels([box("a", 0), box("b", 200), box("c", 400)]);

    expect([...hidden]).toEqual([]);
  });

  it("hides the crowded middle and keeps both ends", () => {
    // The measured failure this exists for: thirteen names on one axis, nine adjacent pairs
    // overlapping, and a row that stated nothing at all.
    const boxes = Array.from({ length: 13 }, (_, index) => box(`w${index}`, index * 20));

    const hidden = cullCrowdedLabels(boxes);

    expect(hidden.has("w0")).toBe(false);
    expect(hidden.has("w12")).toBe(false);
    expect(hidden.size).toBeGreaterThan(0);

    const kept = boxes.filter((entry) => !hidden.has(entry.key));
    for (let index = 1; index < kept.length; index += 1) {
      const previous = kept[index - 1];
      const current = kept[index];

      expect(previous).toBeDefined();
      expect(current).toBeDefined();
      expect(current?.left ?? 0).toBeGreaterThanOrEqual(previous?.right ?? 0);
    }
  });

  it("drops a label that clears its neighbour but would collide with the finish", () => {
    // Greedy left to right alone would keep `b`, then meet the finish with nowhere to put it.
    const hidden = cullCrowdedLabels([box("a", 0), box("b", 100), box("end", 150)]);

    expect([...hidden]).toEqual(["b"]);
  });

  it("keeps both ends of a loop, where the start and the finish share a meter", () => {
    // A circular itinerary projects its first and last waypoints twice, so four labels land on
    // two meters. The ends are kept whatever happens; the duplicate beside each is what goes.
    const hidden = cullCrowdedLabels([
      box("start#0", 0),
      box("finish#0", 0),
      box("finish#1", 900),
      box("start#1", 900),
    ]);

    expect(hidden.has("start#0")).toBe(false);
    expect(hidden.has("start#1")).toBe(false);
    expect([...hidden]).toEqual(["finish#0", "finish#1"]);
  });

  it("hides nothing when there is nothing a label could collide with", () => {
    expect([...cullCrowdedLabels([])]).toEqual([]);
    expect([...cullCrowdedLabels([box("only", 0)])]).toEqual([]);
    expect([...cullCrowdedLabels([box("a", 0), box("b", 1)])]).toEqual([]);
  });

  it("honours a caller's gutter", () => {
    const boxes = [box("a", 0), box("b", 70), box("c", 200)];

    expect([...cullCrowdedLabels(boxes, 0)]).toEqual([]);
    expect([...cullCrowdedLabels(boxes, 20)]).toEqual(["b"]);
  });
});
