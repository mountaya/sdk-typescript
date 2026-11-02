import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The route of a request a directions edit replaced, landing after the newer one's, on a real
 * canvas.
 *
 * The directions plugin draws whatever its fetch is answered and reads no signal once the
 * answer is in. The engine answers that fetch itself, from the host's router, so what a router
 * answers for a request the edit has replaced is the engine's to keep off the map: the line a
 * reader sees is the route of the vias the edit holds.
 */

test.describe("a route that lands for a request the edit replaced", () => {
  test.beforeEach(async ({ page }) => {
    page.on("console", (message) => {
      if (message.type() === "error") {
        test.info().annotations.push({ description: message.text(), type: "console-error" });
      }
    });

    await openHarness(page, "studio-edit");
    await page.evaluate(() => window.studioEditHarness.init());
  });

  test("leaves the line on the route of the vias the edit holds", async ({ page }) => {
    const report = await page.evaluate(() => window.studioEditHarness.proveSupersededRoute());

    test.info().annotations.push({ description: JSON.stringify(report), type: "superseded-route" });

    // One route for the seed and one for the vias that replaced it.
    expect(report.routesAsked).toBe(2);
    expect(report.spanAfterNewer).toEqual(report.newerSpan);
    expect(
      report.spanAfterReplaced,
      "the route of the replaced request is drawn over the newer vias",
    ).toEqual(report.newerSpan);
  });
});
