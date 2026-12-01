import type { Page } from "@playwright/test";

import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * Where the map's credit line stands, beside the controls.
 *
 * MapLibre draws the line and its own sheet places it: 10 pixels from the map's edges in the button
 * it is on a narrow map, against the corner in the line it is on a wide one. The elements' sheet
 * moves both to the inset the controls keep, by one rule that must outrank MapLibre's wherever the
 * bundler put it, and only a page that lays both sheets out can say it does. So it is read here off
 * the published map view, with the published controls in it.
 */

const mapViewPage = { global: "mapViewHarness", path: "mapView.html" };

/** The end edges of the credit line and of the controls, as far as each stands off the map's own. */
const insets = (page: Page) =>
  page.evaluate(() => {
    const boxOf = (selector: string) => {
      const box = document.querySelector(`#root ${selector}`)?.getBoundingClientRect();
      if (box === undefined) {
        throw new Error(`the page draws no ${selector}`);
      }

      return box;
    };
    const map = boxOf(".maplibregl-map");
    const credits = boxOf(".maplibregl-ctrl-attrib");
    const controls = boxOf(".mtya-controls");

    return {
      controls: { right: map.right - controls.right, top: controls.top - map.top },
      credits: { bottom: map.bottom - credits.bottom, right: map.right - credits.right },
    };
  });

test.describe("the map's credit line", () => {
  for (const { compact, form, width } of [
    { compact: false, form: "the line it is on a wide map", width: 960 },
    { compact: true, form: "the button it is on a narrow one", width: 480 },
  ]) {
    for (const { edgeInset, inset, whose } of [
      { edgeInset: undefined, inset: 16, whose: "the sheet's own inset" },
      { edgeInset: "28px", inset: 28, whose: "a provider's inset" },
    ]) {
      test(`stands off the map's edges as the controls do, at ${whose}, in ${form}`, async ({
        page,
      }) => {
        await openHarness(page, "studio-viewer", mapViewPage);
        // Before the map is built, which reads the width. The page sizes the root itself.
        await page.addStyleTag({ content: `#root { width: ${width}px; }` });
        await page.evaluate(
          (stated) =>
            window.mapViewHarness.mount({
              controls: true,
              ...(stated === undefined ? {} : { edgeInset: stated }),
            }),
          edgeInset,
        );
        const credits = page.locator("#root .maplibregl-ctrl-attrib");
        await expect(credits).toBeVisible();
        await expect(page.locator("#root .mtya-controls")).toBeVisible();

        // The control: MapLibre draws the form this case names, so the two forms are two.
        expect(((await credits.getAttribute("class")) ?? "").includes("maplibregl-compact")).toBe(
          compact,
        );
        expect(await insets(page)).toEqual({
          controls: { right: inset, top: inset },
          credits: { bottom: inset, right: inset },
        });
      });
    }
  }
});
