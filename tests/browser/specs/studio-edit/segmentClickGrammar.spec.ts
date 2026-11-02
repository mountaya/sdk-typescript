import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * A freehand line drawn the way a user draws one.
 *
 * `segmentEngine.test.ts` fakes terra-draw at the engine's `createDraw` seam and its header
 * defers two things by name: "TerraDraw actually painting, real pointerup→click timing". The
 * first is the same silent-render class the zone, boundary and waypoint specs cover. The second
 * is the one nothing but a browser can settle, and it is the engine's whole reason for
 * existing.
 *
 * The engine deliberately gives a freehand line the DIRECTIONS click grammar: one click, one
 * point, and Save completes it, with no native draw session and no finish gesture. That is a
 * statement about event TIMING, and a fake that calls the store API directly has no timing to
 * be wrong about: it proves the contract the grammar rests on and cannot prove the grammar. A
 * mode left on terra-draw's own would swallow clicks into a draw session and end on a
 * double-click, which is a line the user cannot finish and a Save that commits two points.
 *
 * The click case of `studio-edit.spec.ts` covers directions mode alone and goes through
 * `map.fire("click", …)`, which drives the SDK's delegated handler and reaches terra-draw's
 * container listeners not at all. So this is Playwright's mouse against pixels the harness
 * projects.
 */

test.describe("freehand segment authoring: the click grammar against a real pointer", () => {
  test.beforeEach(async ({ page }) => {
    page.on("console", (message) => {
      if (message.type() === "error") {
        test.info().annotations.push({ description: message.text(), type: "console-error" });
      }
    });

    await openHarness(page, "studio-edit");
    await page.evaluate(() => window.studioEditHarness.init());
  });

  test("three real clicks become three vertices and the line reaches the canvas", async ({
    page,
  }) => {
    const armed = await page.evaluate(() => window.studioEditHarness.armSegmentClicks());

    for (const [x, y] of armed.clickPoints) {
      await page.mouse.click(x, y);
    }

    const result = await page.evaluate(() => window.studioEditHarness.readSegmentClicks());

    test.info().annotations.push({
      description: `vias=${result.viaCount} before=${JSON.stringify(result.pixelBefore)} after=${JSON.stringify(result.pixel)}`,
      type: "segment-clicks",
    });

    // One click, one point. The clicks are spread far enough apart that none can be read as a
    // double-click on its predecessor, so a count below three is the grammar swallowing a
    // gesture into a draw session rather than two points landing on each other.
    expect(
      result.viaCount,
      `three clicks produced ${String(result.viaCount)} vertices; the freehand engine takes the directions grammar`,
    ).toBe(3);

    // And the line drew. A canvas that is unchanged after three placements is an engine that
    // took every gesture and rasterized none of them, which throws nothing, logs a line at
    // most, and reads to a user as a map that ignores them.
    expect(
      result.pixel,
      `the canvas is unchanged, so the line drew nothing; pixel ${JSON.stringify(result.pixel)}`,
    ).not.toEqual(result.pixelBefore);

    expect(result.netLayerDelta, "layers leaked after the segment edit ended").toBe(0);
    expect(result.netSourceDelta, "sources leaked after the segment edit ended").toBe(0);
  });
});
