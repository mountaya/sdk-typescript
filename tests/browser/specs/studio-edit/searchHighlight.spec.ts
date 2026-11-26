import type { SearchHighlightVariant } from "../../fixtures/studio-edit/window";
import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The search highlight's fallback chain, one rung at a time, against a real canvas.
 *
 * What `searchHighlight.ts` is, is a chain: a result the studio highlights arrives as a `way`
 * that may carry a polyline, may carry only a bbox, and may carry neither, and the renderer
 * picks a DIFFERENT layer for each (a line, a dashed rectangle, a symbol stamping the pin).
 * Which one appeared is therefore the assertion. "It rendered something" is satisfied by every
 * rung including the wrong one, which is exactly the defect a chain of fallbacks produces: the
 * last rung is the one that always works, so a broken guard above it degrades silently to a pin.
 * The suite compares the whole row, so a rung that took a neighbour's layer is named rather than
 * merely counted.
 *
 * The degenerate inputs are the half worth having a real renderer for. A one-vertex coordinate
 * list is a list that looks drawable and paints a line of zero length; a zero-area bbox is a
 * rectangle that paints nothing at all. Both reach MapLibre without complaint and both leave an
 * empty map, so the only thing that separates "the guard rejected it and fell through" from
 * "the guard accepted it and drew nothing" is what came out on the other side.
 */

/**
 * Each rung, with the primitive it must come to rest on.
 *
 * A whole-row comparison rather than one assertion per primitive: a rung that fell through to
 * its neighbour satisfies every "is present" check the neighbour would, and the only reading
 * that catches it is the row that also says what must be ABSENT. Written as data so the rows
 * sit next to each other and the differences between them are the specification.
 */
const RUNGS: Array<{
  expected: { boundsLayerPresent: boolean; lineLayerPresent: boolean; pinLayerPresent: boolean };
  variant: SearchHighlightVariant;
  what: string;
}> = [
  {
    expected: { boundsLayerPresent: false, lineLayerPresent: true, pinLayerPresent: false },
    variant: "polyline",
    what: "a way carrying a drawable polyline draws the line and nothing else",
  },
  {
    expected: { boundsLayerPresent: true, lineLayerPresent: false, pinLayerPresent: false },
    variant: "bounds",
    what: "a way whose polyline is one vertex falls through to its bbox rectangle",
  },
  {
    expected: { boundsLayerPresent: false, lineLayerPresent: false, pinLayerPresent: true },
    variant: "pin",
    what: "a way with one vertex and a zero-area bbox falls all the way through to the pin",
  },
];

test.describe("search highlight: the way fallback chain against real WebGL", () => {
  test.beforeEach(async ({ page }) => {
    page.on("console", (message) => {
      if (message.type() === "error") {
        test.info().annotations.push({ description: message.text(), type: "console-error" });
      }
    });

    await openHarness(page, "studio-edit");
    await page.evaluate(() => window.studioEditHarness.init());
  });

  for (const rung of RUNGS) {
    test(rung.what, async ({ page }) => {
      const report = await page.evaluate(
        (variant) => window.studioEditHarness.proveSearchHighlight(variant),
        rung.variant,
      );

      test.info().annotations.push({
        description: JSON.stringify(report),
        type: "search-highlight",
      });

      // The whole row at once, so a rung that landed on a neighbour's layer is reported as the
      // swap it is (which layer appeared instead of which) rather than as one boolean that came
      // back false.
      expect(
        {
          boundsLayerPresent: report.boundsLayerPresent,
          lineLayerPresent: report.lineLayerPresent,
          pinLayerPresent: report.pinLayerPresent,
        },
        `${rung.variant}: the chain came to rest on a different layer`,
      ).toEqual(rung.expected);

      // And it PAINTED. This is the half the layer rungs need a real renderer for: a line of
      // zero length and a rectangle of zero area are both accepted by MapLibre without
      // complaint, and both leave the canvas exactly as they found it, so a guard that let a
      // degenerate geometry through would satisfy the row above and draw nothing at all.
      //
      // The polyline is read at the CENTRE, which the fixture lays it across, so the reading
      // says where it drew as well as that it drew. The rectangle is read as coverage over the
      // whole frame, because an outline never crosses the middle of its own bounding box and a
      // dashed one is present-or-absent at any single point along the edge that it does cross.
      // The pin is read as coverage too: what its sprite holds at the anchor is the glyph's to
      // decide, and a sprite that never registered stamps nothing anywhere.
      if (rung.variant === "polyline") {
        expect(
          report.pixel,
          "polyline: the line layer is present and the centre of the canvas is unchanged: the geometry that reached it draws nothing",
        ).not.toEqual(report.pixelBefore);
      }

      if (rung.variant === "bounds") {
        expect(
          report.paintedPixels,
          "bounds: the rectangle layer is present and not one pixel of the frame changed: the bbox that reached it is degenerate",
        ).toBeGreaterThan(0);
      }

      if (rung.variant === "pin") {
        expect(
          report.paintedPixels,
          "pin: the pin layer is present and not one pixel of the frame changed: its sprite stamped nothing",
        ).toBeGreaterThan(0);
      }
    });
  }
});
