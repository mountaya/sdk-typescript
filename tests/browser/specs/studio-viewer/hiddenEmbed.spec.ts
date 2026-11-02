import type { Page } from "@playwright/test";

import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * An embed that has no area when it mounts, and one a host hides and shows again.
 *
 * An iframe in a panel the reader has not opened yet is laid out with no size, and the viewer
 * mounts inside it all the same. A real renderer is what decides what follows: MapLibre gives a
 * container with no area a canvas of its own default size, resizes it when the container is
 * laid out, and enforces the pan lock as it does. The cases hold what a reader meets once the
 * embed shows: a camera on the itinerary, a lock that holds the canvas shown, one ready event.
 */

/** The size the frame is shown at. */
const shownCanvas = { height: 400, width: 600 };

/** A frame with no area, as an iframe in a hidden tab is laid out. */
const noArea = { height: 0, width: 0 };

/** How far a zoom may sit from its framing's and still be the fit, in zoom levels. */
const ZOOM_TOLERANCE = 0.02;

/** How far a centre may sit from its framing's and still be the fit, in degrees. */
const CENTER_TOLERANCE = 1e-3;

/** How far a view's edge may sit past its lock's and still be inside it, in degrees. */
const LOCK_TOLERANCE = 1e-6;

/** How many frames a case lets pass over a frame it expects nothing of. */
const QUIET_FRAMES = 30;

/** Lets a number of animation frames pass in the page. */
const frames = (page: Page, count: number): Promise<void> =>
  page.evaluate(async (wanted) => {
    for (let frame = 0; frame < wanted; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
  }, count);

test.describe("an embed with no area, and one hidden and shown again", () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page, "studio-viewer");
  });

  test("an embed mounted with no area and shown later posts one ready event, and its lock holds the canvas it is shown in", async ({
    page,
  }) => {
    await page.evaluate((options) => window.studioViewerHarness.mount(options), {
      canvas: noArea,
      itineraryId: "compact" as const,
    });
    await frames(page, QUIET_FRAMES);

    // No view is framed and none is posted as settled while nobody can see the embed: the
    // renderer's canvas of its own default size is no canvas of the page's.
    const whileHidden = await page.evaluate(() => window.studioViewerHarness.readyEvents());
    expect(whileHidden.filter((event) => event.error === null)).toEqual([]);

    await page.evaluate((canvas) => window.studioViewerHarness.resize(canvas), shownCanvas);
    const events = await page.evaluate(() => window.studioViewerHarness.settled(1));
    const report = await page.evaluate(() => window.studioViewerHarness.readCamera("compact"));

    // One settled view. A run slow enough for the surface's own deadline posts a timeout ahead
    // of it, which is that deadline's case and none of this one's.
    expect(
      events.filter((event) => event.error === null).map((event) => event.itineraryId),
    ).toEqual(["compact"]);
    expect(report.canvas).toEqual(shownCanvas);
    expect(report.framing).not.toBeNull();

    const framing = report.framing ?? report.camera;
    const [lockWest, lockSouth, lockEast, lockNorth] = report.maxBounds ?? [
      Number.NaN,
      Number.NaN,
      Number.NaN,
      Number.NaN,
    ];
    const [west, south, east, north] = report.view;

    // The lock is as wide and as tall as the view shown, so it zooms the camera past no fit.
    expect(lockWest).toBeLessThanOrEqual(west + LOCK_TOLERANCE);
    expect(lockSouth).toBeLessThanOrEqual(south + LOCK_TOLERANCE);
    expect(lockEast).toBeGreaterThanOrEqual(east - LOCK_TOLERANCE);
    expect(lockNorth).toBeGreaterThanOrEqual(north - LOCK_TOLERANCE);
    // The camera is on the fit of the canvas shown, and not on the wider one a fit of the
    // renderer's default canvas lands on.
    expect(Math.abs(report.camera.zoom - framing.zoom)).toBeLessThan(ZOOM_TOLERANCE);
    expect(Math.abs(report.camera.center[0] - framing.center[0])).toBeLessThan(CENTER_TOLERANCE);
    expect(Math.abs(report.camera.center[1] - framing.center[1])).toBeLessThan(CENTER_TOLERANCE);
    expect(await page.evaluate(() => window.studioViewerHarness.refusedRequests())).toEqual([]);
  });

  test("an embed hidden and shown again at the size it had keeps its camera and its lock, and posts no second ready event", async ({
    page,
  }) => {
    await page.evaluate((options) => window.studioViewerHarness.mount(options), {
      canvas: shownCanvas,
      itineraryId: "compact" as const,
    });
    const posted = await page.evaluate(() => window.studioViewerHarness.settled(1));
    const before = await page.evaluate(() => window.studioViewerHarness.readCamera("compact"));

    await page.evaluate(() => window.studioViewerHarness.setShown(false));
    await frames(page, QUIET_FRAMES);
    await page.evaluate(() => window.studioViewerHarness.setShown(true));
    const events = await page.evaluate(
      (count) => window.studioViewerHarness.settled(count),
      posted.length,
    );
    const after = await page.evaluate(() => window.studioViewerHarness.readCamera("compact"));

    expect(posted.at(-1)).toMatchObject({ error: null, itineraryId: "compact" });
    expect(events).toEqual(posted);
    expect(after.canvas).toEqual(shownCanvas);
    expect(after.maxBounds).toEqual(before.maxBounds);
    expect(Math.abs(after.camera.zoom - before.camera.zoom)).toBeLessThan(ZOOM_TOLERANCE);
    expect(Math.abs(after.camera.center[0] - before.camera.center[0])).toBeLessThan(
      CENTER_TOLERANCE,
    );
    expect(Math.abs(after.camera.center[1] - before.camera.center[1])).toBeLessThan(
      CENTER_TOLERANCE,
    );
  });
});
