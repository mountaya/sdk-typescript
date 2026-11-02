import type { Page } from "@playwright/test";

import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";
import { readScreenshot, type ScreenshotPixel } from "../../screenshotPixels.js";

/**
 * The colours of the profile's curve, as a browser paints them.
 *
 * A curve coloured by stretch is drawn through a gradient, and a stretch the caller left alone
 * takes the element's accent through a stop whose `stop-color` attribute is `var(--mtya-accent)`.
 * A DOM without a style engine keeps that attribute as text: nothing there resolves the
 * variable, reads an accent a host set on the element, or paints the line. So the cases read the
 * colour each stop computes to and the pixels of the line itself.
 */

/** The accent the stylesheet states, as a computed colour and as a pixel. */
const stylesheetAccent = { computed: "rgb(28, 126, 214)", pixel: [28, 126, 214, 255] } as const;

/** An accent a host sets on the element, as it is written, computed and painted. */
const hostAccent = {
  computed: "rgb(233, 80, 30)",
  pixel: [233, 80, 30, 255],
  written: "#e9501e",
} as const;

const RED_PIXEL = [255, 0, 0, 255] as const;

/** How far a painted pixel may lie from the colour it states, per channel, under antialiasing. */
const CHANNEL_TOLERANCE = 24;

/** What each stop of the curve's gradient states and what the browser computed for it. */
const readStops = (page: Page) =>
  page.locator('#profile-host linearGradient[id$="-curve"] stop').evaluateAll((stops) =>
    stops.map((stop) => ({
      computed: getComputedStyle(stop).stopColor,
      written: stop.getAttribute("stop-color"),
    })),
  );

/**
 * The colour of the curve's line at a fraction of the plot's width: the pixel of that column
 * nearest to a colour, since the level line is two pixels of a plot a hundred and twenty tall.
 */
const lineColourAt = async (
  page: Page,
  fraction: number,
  nearest: ScreenshotPixel,
): Promise<ScreenshotPixel> => {
  const shot = readScreenshot(
    await page.locator("#profile-host .mtya-profile-canvas").screenshot(),
  );
  const x = Math.floor(shot.width * fraction);
  const distance = (pixel: ScreenshotPixel): number =>
    Math.max(...pixel.map((channel, index) => Math.abs(channel - (nearest[index] ?? 0))));

  let best = shot.at(x, 0);
  for (let y = 1; y < shot.height; y += 1) {
    const pixel = shot.at(x, y);
    if (distance(pixel) < distance(best)) {
      best = pixel;
    }
  }

  return best;
};

/** Whether a pixel lies within the tolerance of a colour on every channel. */
const isNear = (pixel: ScreenshotPixel, colour: ScreenshotPixel): boolean =>
  pixel.every((channel, index) => Math.abs(channel - (colour[index] ?? 0)) <= CHANNEL_TOLERANCE);

test.describe("the profile's curve, coloured by stretch and painted by a browser", () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page, "studio-profile");
    await page.evaluate(() => window.studioProfileHarness.init());
  });

  test("a stretch the caller left alone is painted in the stylesheet's accent, and a coloured one in its own", async ({
    page,
  }) => {
    await page.evaluate(() => window.studioProfileHarness.mountChart({ width: 600 }));

    const stops = await readStops(page);
    const left = stops.filter((stop) => stop.written === "var(--mtya-accent)");
    const coloured = stops.filter((stop) => stop.written !== "var(--mtya-accent)");

    expect(left.length).toBeGreaterThan(0);
    expect(coloured.length).toBeGreaterThan(0);
    expect(new Set(left.map((stop) => stop.computed))).toEqual(
      new Set([stylesheetAccent.computed]),
    );
    expect(new Set(coloured.map((stop) => stop.computed))).toEqual(new Set(["rgb(255, 0, 0)"]));

    const first = await lineColourAt(page, 0.25, RED_PIXEL);
    const second = await lineColourAt(page, 0.75, stylesheetAccent.pixel);

    expect(isNear(first, RED_PIXEL), `the first half's line is ${first.join(",")}`).toBe(true);
    expect(
      isNear(second, stylesheetAccent.pixel),
      `the second half's line is ${second.join(",")}`,
    ).toBe(true);
    // Each half holds its own colour alone: the gradient's edge is hard.
    expect(isNear(await lineColourAt(page, 0.75, RED_PIXEL), RED_PIXEL)).toBe(false);
    expect(
      isNear(await lineColourAt(page, 0.25, stylesheetAccent.pixel), stylesheetAccent.pixel),
    ).toBe(false);
  });

  test("an accent a host sets on the chart is the colour of the stretch the caller left alone", async ({
    page,
  }) => {
    await page.evaluate(
      (accent) => window.studioProfileHarness.mountChart({ accent, width: 600 }),
      hostAccent.written,
    );

    const left = (await readStops(page)).filter((stop) => stop.written === "var(--mtya-accent)");

    expect(new Set(left.map((stop) => stop.computed))).toEqual(new Set([hostAccent.computed]));

    const second = await lineColourAt(page, 0.75, hostAccent.pixel);

    expect(isNear(second, hostAccent.pixel), `the second half's line is ${second.join(",")}`).toBe(
      true,
    );
  });
});
