import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * A base-map switch asked of the editor's client while the WebGL context is lost, on a real
 * canvas, read through what the client draws outside the map's own slots.
 *
 * The client queues the replay of its own drawings right behind the switch it asks of the map,
 * for the style the switch brings in. With no context the map makes the switch once the context
 * is back, a step after the style MapLibre kept aside has loaded again. A replay that ran any
 * earlier wrote onto a renderer with no style, or onto the style the switch then replaces, and
 * the drawing is on neither afterwards. Each family is held to the layers it had, on the style
 * asked for, and the same switch on a map that holds its context is the control.
 */

test.describe("a base-map switch asked of the client across a lost WebGL context", () => {
  test.beforeEach(async ({ page }) => {
    page.on("console", (message) => {
      if (message.type() === "error") {
        test.info().annotations.push({ description: message.text(), type: "console-error" });
      }
    });

    await openHarness(page, "studio-edit");
    await page.evaluate(() => window.studioEditHarness.init());
  });

  for (const family of ["itineraryPreview", "searchHighlight"] as const) {
    for (const loseContext of [false, true]) {
      const context = loseContext
        ? "asked for while the context is lost"
        : "on a map that holds its context";

      test(`${family}, ${context}: the drawing is on the style the switch brings in`, async ({
        page,
      }) => {
        const pageErrors: string[] = [];
        page.on("pageerror", (error) => pageErrors.push(error.message));

        const report = await page.evaluate(
          ([overlay, lose]) => window.studioEditHarness.proveSwitchAcrossContextLoss(overlay, lose),
          [family, loseContext] as const,
        );

        test.info().annotations.push({ description: JSON.stringify(report), type: "switch" });

        expect(report.lost, "the page offers no context to lose").toBe(loseContext);
        expect(report.layersBefore).toBeGreaterThan(0);
        expect({
          errors: report.errors,
          layersAfterSwitch: report.layersAfterSwitch,
          switched: report.switched,
          teardownError: report.teardownError,
        }).toEqual({
          errors: [],
          layersAfterSwitch: report.layersBefore,
          switched: true,
          teardownError: null,
        });
        expect(pageErrors).toEqual([]);
      });
    }
  }
});
