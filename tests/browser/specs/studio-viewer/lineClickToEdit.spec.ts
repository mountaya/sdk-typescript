import type { Page } from "@playwright/test";

import { drawnFrames, openHarness, recordPageErrors } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * Click-to-edit from the map, on tiles as the Tile API writes them.
 *
 * In the editor a click on a line of the open itinerary selects the segment and begins editing
 * its geometry. Both verbs name the segment by the `segment_id` attribute of the tile feature
 * the renderer hit-tested, which carries no feature id, so the gesture is driven here the whole
 * way: a real pointer, a real tile, the hooks the assembled studio mounts, the host's bus. The
 * edit that begins restyles the tiles the map has already parsed, and the renderer then draws
 * them for several frames before it has parsed them again, so each case also holds the page to
 * no error thrown from those frames.
 */

const editorPage = { global: "studioEditorHarness", path: "editor.html" };

const SEGMENT_ID = "22222222-2222-4222-8222-222222222222";

/**
 * The verbs the pointer's move over the line dispatches, which are no part of the click: the
 * hovered feature, and the emphasis the studio draws from it and from the session that begins.
 */
const HOVER_VERBS: readonly string[] = [
  "studio.itinerary.emphasis.set",
  "studio.itinerary.hover.set",
];

/** Presses a point of the map's canvas with a real pointer. */
const clickCanvas = async (page: Page, point: readonly [number, number]): Promise<void> => {
  const box = await page.locator("#root canvas.maplibregl-canvas").boundingBox();
  if (box === null) {
    throw new Error("the editor's map has no canvas");
  }

  await page.mouse.click(box.x + point[0], box.y + point[1]);
};

/** How many frames the renderer draws after the edit begins before the page's errors are read. */
const FRAMES_AFTER_EDIT = 30;

test.describe("click-to-edit from the editor's map, on real tiles", () => {
  let pageErrors: readonly Error[] = [];

  test.beforeEach(async ({ page }) => {
    pageErrors = recordPageErrors(page);
    await openHarness(page, "studio-viewer", editorPage);
    await page.evaluate(() => window.studioEditorHarness.mount());
  });

  // Inside the drawn zone the line is the topmost feature under the pointer, so the click is the
  // segment's alone there too: the zone under it opens nothing.
  for (const where of ["outside-zone", "inside-zone"] as const) {
    test(`a click on a line of the open itinerary, ${where.replace("-", " a ")}, selects the segment its tile names and begins its edit alone`, async ({
      page,
    }) => {
      const point = await page.evaluate(
        (asked) => window.studioEditorHarness.linePoint(asked),
        where,
      );
      if (point === null) {
        throw new Error(`the renderer draws no line of the itinerary ${where}`);
      }

      const before = (await page.evaluate(() => window.studioEditorHarness.dispatches())).length;
      await clickCanvas(page, point);
      await expect
        .poll(() => page.evaluate(() => window.studioEditorHarness.state()))
        .toEqual({ editLocked: true, editing: SEGMENT_ID, selected: null, zoneId: null });

      const dispatched = (await page.evaluate(() => window.studioEditorHarness.dispatches()))
        .slice(before)
        .filter((dispatch) => !HOVER_VERBS.includes(dispatch.name));

      expect(dispatched).toEqual([
        { code: null, name: "studio.itinerary.segment.select", ok: true },
        { code: null, name: "studio.itinerary.segment.editBegin", ok: true },
      ]);
      expect(await page.evaluate(() => window.studioEditorHarness.refusedRequests())).toEqual([]);

      await drawnFrames(page, FRAMES_AFTER_EDIT);
      expect(pageErrors.map((error) => error.message)).toEqual([]);
    });
  }
});
