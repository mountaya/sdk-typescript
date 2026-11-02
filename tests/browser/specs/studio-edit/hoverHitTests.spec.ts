import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The feature-hover seam against a real renderer.
 *
 * `viewClient.test.ts` holds the seam's routing over a fake map: one map-level listener, one
 * hit-test per frame, each subscription told the topmost feature on its own layers. What a fake
 * cannot hold is the cost the seam exists to remove, because that cost is paid inside MapLibre:
 * a layer-scoped listener is answered with a `queryRenderedFeatures` of the renderer's own on
 * every mousemove, one each for the enter, the move and the leave of every hover layer, and
 * none of them crosses the client. So the count here is taken on the map itself, under real
 * pointer events.
 *
 * It is also the proof that the one query the seam makes can be routed at all: a feature the
 * renderer answers names the layer that drew it, which is the only thing telling a hit on the
 * route from a hit on a zone under it.
 */

/**
 * The hit-tests one animation frame of pointer moves may cost the hover seam, however many
 * layers are hovered and however many moves the frame holds.
 */
const HOVER_HIT_TEST_BUDGET = 1;

test.describe("feature hover: one hit-test per frame on a real map", () => {
  test.beforeEach(async ({ page }) => {
    page.on("console", (message) => {
      if (message.type() === "error") {
        test.info().annotations.push({ description: message.text(), type: "console-error" });
      }
    });

    await openHarness(page, "studio-edit");
    await page.evaluate(() => window.studioEditHarness.init());
  });

  test("hot-path budget hover-hit-test: ten pointer moves in one frame over five hover layers cost one hit-test on a real map", async ({
    page,
  }) => {
    const report = await page.evaluate(() => window.studioEditHarness.proveHoverHitTests());

    // The control: every hover layer answers a hit-test, so a count of one is one query that
    // covered them and not one that found nothing to ask.
    expect(report.layersRendered).toBe(5);

    expect(report.hitTestsForBurst).toBeGreaterThan(0);
    expect(report.hitTestsForBurst).not.toBeGreaterThan(HOVER_HIT_TEST_BUDGET);
  });

  test("each subscription hears the feature on its own layers as the pointer walks over, between and off them", async ({
    page,
  }) => {
    const report = await page.evaluate(() => window.studioEditHarness.proveHoverHitTests());

    expect(report.events).toEqual([
      // The burst ends over the leg, the waypoint standing on it, and the zone around both.
      "segment:enter:seg-1",
      "waypoint:enter:wp-1",
      "zone:enter",
      // Along the leg and out of the zone: the leaves are told before the leg is told again.
      "waypoint:leave",
      "zone:leave",
      "segment:enter:seg-1",
      // Off everything.
      "segment:leave",
      // Back over all three.
      "segment:enter:seg-1",
      "waypoint:enter:wp-1",
      "zone:enter",
      // Out of the canvas, with no move to say so.
      "segment:leave",
      "waypoint:leave",
      "zone:leave",
    ]);
    expect(report.cursorOverFeatures).toBe("pointer");
    expect(report.cursorOffFeatures).toBe("");
    expect(report.cursorAfterLeavingCanvas).toBe("");
  });
});
