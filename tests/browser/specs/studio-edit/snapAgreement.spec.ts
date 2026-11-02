import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The waypoint magnet's cached index against its un-cached twin, under a real projection.
 *
 * `ScreenSpaceSnapIndex` exists so the magnet does not re-project every coordinate of every
 * segment on every animation frame, and it claims to match `snapToActiveSegments` byte for
 * byte. That claim is entirely about a PROJECTION, and the unit tests on both sides drive a
 * fake map whose project/unproject are two lines of arithmetic, so what they compare is two
 * readings of the same fake agreeing with each other.
 *
 * A Mercator projection under pitch and bearing is a different thing: non-linear in screen
 * space, and with a round trip that is not the identity. The cached index does its screen-space
 * maths on coordinates it projected earlier and unprojects one pixel at the end; the un-cached
 * helper projects everything at the moment of asking. Those are the same answer only if the
 * cache is faithful, and the only oracle for that is a real camera.
 *
 * The second reading is the cache's INVALIDATION, which is the half with a user-visible
 * consequence. The index rebuilds when a string describing the camera changes, so a channel
 * missing from that string leaves it answering from the camera before last, and what a user
 * gets is a magnet that snaps to where the line stood before the rotate, with nothing logged
 * anywhere. A brand-new index at the same camera is the oracle, and it only means anything
 * when the projection genuinely differs between rows: hence a table that pitches and rotates
 * rather than one that pans.
 */

test.describe("waypoint magnet: the cached index against a real projection", () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page, "studio-edit");
    await page.evaluate(() => window.studioEditHarness.init());
  });

  test("the cached index answers what the un-cached helper answers, at every camera", async ({
    page,
  }) => {
    const report = await page.evaluate(() => window.studioEditHarness.proveSnapAgreement());

    test.info().annotations.push({ description: JSON.stringify(report.rows), type: "snap" });

    // It snapped at every camera. Without this the comparisons below are satisfied by two
    // implementations that both declined: agreement about nothing.
    expect(
      report.rows.filter((row) => !row.snapped).map((row) => row.camera),
      "the magnet did not engage at every camera, so the rows below compare two refusals",
    ).toEqual([]);

    // And the two implementations agree. Reported as the disagreeing rows so a failure names
    // the camera and both answers, which between them say whether the cache is stale or the
    // screen-space maths diverged.
    expect(
      report.rows.filter((row) => JSON.stringify(row.cached) !== JSON.stringify(row.uncached)),
      "the cached index and the un-cached helper disagree under a real projection",
    ).toEqual([]);
  });

  test("a camera change rebuilds the cache rather than answering from the old one", async ({
    page,
  }) => {
    const report = await page.evaluate(() => window.studioEditHarness.proveSnapAgreement());

    // One index is held across the whole table, so every row after the first asked a cache to
    // survive a camera change. A brand-new index at the same camera is what it has to match:
    // it has nothing cached, so its answer is the camera the map is actually at.
    expect(
      report.rows.filter((row) => JSON.stringify(row.cached) !== JSON.stringify(row.fresh)),
      "a held index disagreed with a fresh one at the same camera, so its cache key does not capture the channel that moved",
    ).toEqual([]);
  });
});
