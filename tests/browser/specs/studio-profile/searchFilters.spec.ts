import type { Page } from "@playwright/test";

import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The search control's filter chips, pressed with a real pointer and laid out by a browser.
 *
 * Three things about the chips are decided where a DOM without layout and without a style
 * engine cannot follow: the pressed chip takes the element's accent from the stylesheet, the row
 * wraps inside the panel at the width the control is given, and a press on a chip moves focus
 * off the field without closing the list the chip sits in.
 */

/** A query, so the control opens its list. */
const QUERY = "lac";

/** What the browser computed and laid out for each chip, in the order they are offered. */
const readChips = (page: Page) =>
  page.locator("#profile-host .mtya-search-filter").evaluateAll((chips) =>
    chips.map((chip) => {
      const box = chip.getBoundingClientRect();
      const style = getComputedStyle(chip);

      return {
        background: style.backgroundColor,
        bottom: box.bottom,
        colour: style.color,
        left: box.left,
        pressed: chip.getAttribute("aria-pressed") === "true",
        right: box.right,
        top: box.top,
      };
    }),
  );

/** Mounts the control at a width, focuses its field with a real pointer and types the query. */
const openList = async (page: Page, options: { accent?: string; width: number }): Promise<void> => {
  await page.evaluate((scene) => window.studioProfileHarness.mountSearch(scene), options);
  await page.locator("#profile-host .mtya-search-input").click();
  await page.keyboard.type(QUERY);
  await expect(page.locator("#profile-host .mtya-search-panel")).toBeVisible();
};

test.describe("the search control's filter chips, in a real browser", () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page, "studio-profile");
    await page.evaluate(() => window.studioProfileHarness.init());
  });

  test("the pressed chip is painted in the accent, the stylesheet's and then a host's own", async ({
    page,
  }) => {
    await openList(page, { width: 360 });

    const chips = await readChips(page);

    expect(chips.map((chip) => chip.pressed)).toEqual([true, false, false, false]);
    expect(chips[0]).toMatchObject({
      background: "rgb(28, 126, 214)",
      colour: "rgb(255, 255, 255)",
    });
    expect(new Set(chips.slice(1).map((chip) => chip.background))).toEqual(
      new Set(["rgba(0, 0, 0, 0)"]),
    );

    await openList(page, { accent: "#e9501e", width: 360 });

    expect((await readChips(page))[0]?.background).toBe("rgb(233, 80, 30)");
  });

  test("a press on a chip moves the filter and leaves the list open over the query", async ({
    page,
  }) => {
    await openList(page, { width: 360 });

    await page.locator("#profile-host .mtya-search-filter").nth(2).click();

    expect((await readChips(page)).map((chip) => chip.pressed)).toEqual([
      false,
      false,
      true,
      false,
    ]);
    await expect(page.locator("#profile-host .mtya-search-panel")).toBeVisible();
    await expect(page.locator("#profile-host .mtya-search-input")).toHaveValue(QUERY);

    // A press outside the control is what closes the list.
    await page.mouse.click(5, 700);
    await expect(page.locator("#profile-host .mtya-search-panel")).toHaveCount(0);
  });

  test("the chips wrap inside the panel at a width too narrow for one row", async ({ page }) => {
    await openList(page, { width: 200 });

    const panel = await page.locator("#profile-host .mtya-search-panel").boundingBox();
    const chips = await readChips(page);
    if (panel === null) {
      throw new Error("the list is open and has no box");
    }

    expect(new Set(chips.map((chip) => chip.top)).size).toBeGreaterThan(1);
    for (const chip of chips) {
      expect(chip.left).toBeGreaterThanOrEqual(panel.x);
      expect(chip.right).toBeLessThanOrEqual(panel.x + panel.width);
    }
  });
});
