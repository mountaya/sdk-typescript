import type { SearchHighlightVariant } from "../../fixtures/studio-edit/window";
import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The search highlight's fallback chain, one rung at a time, against a real canvas.
 *
 * What `searchHighlight.ts` is, is a chain: a result the studio highlights arrives as a `way`
 * that may carry a polyline, may carry only a bbox, and may carry neither, and the renderer
 * picks a DIFFERENT primitive for each (a line layer, a dashed rectangle, a DOM marker). Which
 * one appeared is therefore the assertion. "It rendered something" is satisfied by every rung
 * including the wrong one, which is exactly the defect a chain of fallbacks produces: the last
 * rung is the one that always works, so a broken guard above it degrades silently to a pin.
 *
 * It needs a browser for a reason the pin makes plain. The polyline and the rectangle are GL
 * layers; the pin is a marker element the façade adds to the container, so no single reading
 * covers the chain: a canvas probe cannot see the pin and a DOM probe cannot see the line. The
 * suite reads both and compares the whole row, so a rung that took a neighbour's primitive is
 * named rather than merely counted.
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
  expected: { boundsLayerPresent: boolean; lineLayerPresent: boolean; markerCount: number };
  variant: SearchHighlightVariant;
  what: string;
}> = [
  {
    expected: { boundsLayerPresent: false, lineLayerPresent: true, markerCount: 0 },
    variant: "polyline",
    what: "a way carrying a drawable polyline draws the line and nothing else",
  },
  {
    expected: { boundsLayerPresent: true, lineLayerPresent: false, markerCount: 0 },
    variant: "bounds",
    what: "a way whose polyline is one vertex falls through to its bbox rectangle",
  },
  {
    expected: { boundsLayerPresent: false, lineLayerPresent: false, markerCount: 1 },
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

      // The whole row at once, so a rung that landed on a neighbour's primitive is reported as
      // the swap it is (which primitive appeared instead of which) rather than as one
      // boolean that came back false.
      expect(
        {
          boundsLayerPresent: report.boundsLayerPresent,
          lineLayerPresent: report.lineLayerPresent,
          markerCount: report.markerCount,
        },
        `${rung.variant}: the chain came to rest on a different primitive`,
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
    });
  }
});
