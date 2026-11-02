import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * A live segment edit across a lost WebGL context, on a real canvas, for both engines.
 *
 * As the context is lost MapLibre serializes the style it shows, the edit's own sources and
 * layers included, and empties the style on the map. As the context returns it sets the
 * serialized style again. An edit engine writes to the renderer itself, so what it wrote while
 * the context was lost reached no style. The edit is held here to what a reader sees once the
 * context is back: the line of the vias the edit holds, on the layers it had, once.
 */

test.describe("a segment edit across a lost WebGL context", () => {
  test.beforeEach(async ({ page }) => {
    page.on("console", (message) => {
      if (message.type() === "error") {
        test.info().annotations.push({ description: message.text(), type: "console-error" });
      }
    });

    await openHarness(page, "studio-edit");
    await page.evaluate(() => window.studioEditHarness.init());
  });

  for (const mode of ["directions", "linestring"] as const) {
    test(`${mode}: the line of the vias written meanwhile is drawn once the context returns, on the layers the edit had`, async ({
      page,
    }) => {
      const report = await page.evaluate(
        (engine) => window.studioEditHarness.proveEditAcrossContextLoss(engine),
        mode,
      );

      test.info().annotations.push({ description: JSON.stringify(report), type: "context-loss" });

      expect(report.lost, "the page offers no context to lose").toBe(true);
      expect(report.thrownWhileLost).toBeNull();
      expect(report.layersAfterReturn).toBe(report.layersBefore);
      expect(report.sourcesAfterReturn).toBe(report.sourcesBefore);
      expect(report.endAfterReturn).toEqual(report.writtenWhileLost);
      expect(report.endAfterWrite).toEqual(report.writtenAfterReturn);
      expect(report.teardownError).toBeNull();
      expect(report.layersAfterEnd).toBe(0);
      expect(report.errors).toEqual([]);
    });
  }
});
