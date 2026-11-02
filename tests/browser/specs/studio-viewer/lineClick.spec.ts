import { drawnFrames, openHarness, recordPageErrors } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * A click on the itinerary's line, on tiles as the Tile API writes them.
 *
 * A tile feature states its segment as the `segment_id` attribute and carries no feature id, so
 * a click that names the segment by the feature's id selects nothing on a real map while every
 * suite over a stand-in passes. Here the viewer draws its itinerary from vector tiles written
 * that way, a real pointer moves over the line and presses it, and the cases read what the
 * renderer's hit-test handed the studio: the pointer cursor, and the segment the store selects.
 * Each case also holds the page to no error thrown from a frame the renderer drew meanwhile,
 * which no assertion on the store would see.
 */

const canvas = { height: 400, width: 600 };

test.describe("the viewer's itinerary, drawn from real tiles and pressed with a real pointer", () => {
  let pageErrors: readonly Error[] = [];

  test.beforeEach(async ({ page }) => {
    pageErrors = recordPageErrors(page);
    await openHarness(page, "studio-viewer");
    await page.evaluate((options) => window.studioViewerHarness.mount(options), {
      canvas,
      itineraryId: "compact" as const,
      tiles: "drawn" as const,
    });
    await page.evaluate(() => window.studioViewerHarness.settled(1));
  });

  test.afterEach(async ({ page }) => {
    await drawnFrames(page, 2);
    expect(pageErrors.map((error) => error.message)).toEqual([]);
  });

  test("a click on the line selects the segment its tile names, and a hover shows the pointer cursor", async ({
    page,
  }) => {
    const point = await page.evaluate(() => window.studioViewerHarness.linePoint());
    const box = await page.locator("#root canvas").boundingBox();
    if (point === null || box === null) {
      throw new Error("the renderer draws no line of the itinerary in the middle of the canvas");
    }

    expect(await page.evaluate(() => window.studioViewerHarness.selection())).toEqual({
      cursor: "",
      selected: null,
    });

    await page.mouse.move(box.x + point[0], box.y + point[1]);
    await expect
      .poll(() => page.evaluate(() => window.studioViewerHarness.selection()))
      .toEqual({ cursor: "pointer", selected: null });

    await page.mouse.click(box.x + point[0], box.y + point[1]);
    await expect
      .poll(() => page.evaluate(() => window.studioViewerHarness.selection()))
      .toEqual({ cursor: "pointer", selected: { id: "compact-segment", kind: "segment" } });
  });

  test("a click beside the line selects nothing", async ({ page }) => {
    const point = await page.evaluate(() => window.studioViewerHarness.linePoint());
    const box = await page.locator("#root canvas").boundingBox();
    if (point === null || box === null) {
      throw new Error("the renderer draws no line of the itinerary in the middle of the canvas");
    }

    // The line crosses a tile sixteen times, so twenty pixels above one pass lies between two.
    await page.mouse.click(box.x + point[0], box.y + point[1] - 20);
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );

    expect((await page.evaluate(() => window.studioViewerHarness.selection())).selected).toBeNull();
  });
});
