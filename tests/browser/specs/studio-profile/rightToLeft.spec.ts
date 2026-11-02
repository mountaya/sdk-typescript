import type { Page } from "@playwright/test";

import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The distance scale under a right-to-left page.
 *
 * A profile is a chart: distance runs from the left, where the itinerary starts, to the right,
 * where it ends, in every language. The stylesheet places each name with `inset-inline-start`,
 * which a right-to-left page reads from the right, so the scale states `dir="ltr"` on its root
 * and each name keeps its own direction inside its label. happy-dom lays nothing out, so the
 * case reads the browser's own boxes under both directions and holds them equal.
 */

/** Wide enough that every name of the fixture shows, so each one has a box to compare. */
const WIDTH = 1_400;

/**
 * The left edge of each name the scale shows, by its key, from the left edge of the box the scale
 * is laid out in, under a page of one direction. A right-to-left page aligns that box to the
 * right of a narrower viewport, which moves every name by the same amount and says nothing about
 * the scale.
 */
const leftEdges = async (page: Page, direction: "ltr" | "rtl"): Promise<Record<string, number>> => {
  await page.evaluate((dir) => {
    document.documentElement.dir = dir;
  }, direction);
  const report = await page.evaluate(
    (width) => window.studioProfileHarness.proveAxisCulling(width),
    WIDTH,
  );

  const origin = await page.evaluate(
    () => document.querySelector("#profile-host")?.getBoundingClientRect().left ?? Number.NaN,
  );

  return Object.fromEntries(report.labels.map(({ key, left }) => [key, Math.round(left - origin)]));
};

test("the distance scale lays its names out from the left under a right-to-left page", async ({
  page,
}) => {
  await openHarness(page, "studio-profile");
  await page.evaluate(() => window.studioProfileHarness.init());

  const leftToRight = await leftEdges(page, "ltr");
  const rightToLeft = await leftEdges(page, "rtl");

  expect(Object.keys(leftToRight).length, "the scale showed no name").toBeGreaterThan(1);
  expect(rightToLeft).toEqual(leftToRight);
});
