import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * Busting the itinerary tiles once the map has settled: exactly once, and never not at all.
 *
 * The seam exists because MapLibre's `setTiles` does not refetch the current-zoom tile until
 * the view is idle, so a bust fired on the still-rendering frame an edit teardown leaves behind
 * evicts the cache and then paints nothing until the user pans. What a user sees is a segment
 * they just saved missing from the map until they zoom out and back.
 *
 * Fixing that means waiting for a settled frame, and there is no single signal for it. A map
 * with a render pending settles by firing `idle`; a map that is ALREADY settled never fires
 * `idle` again and would wait forever. So the seam arms both (`idle` and a
 * double-`requestAnimationFrame` fallback), and a guard between them decides which one wins.
 *
 * This scene settles through the FALLBACK, and that is measured rather than assumed: with the
 * double-rAF removed the bust never lands here at all, because the tile URLs are unreachable by
 * design and the map therefore never reaches idle. So what these tests hold is the branch whose
 * only promise is that it cannot hang: the one that carries every map sitting still, and the
 * one a unit test can only reach by telling a fake map which signal to fire.
 *
 * The reading is the SEQUENCE of tile-URL templates the source held, sampled every frame across
 * a window that stays open well past both signals. One transition is the pass: the bust landed,
 * and it landed once and stayed. None is the hang. More than one would be both signals landing
 * a bust, which this scene cannot produce, since only one of them ever fires, but the sequence
 * is what the measurement is and trimming it to a boolean would throw the evidence away.
 */

test.describe("settled tile bust: one eviction, on a frame the map can act on", () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page, "studio-map");
    await page.evaluate(() => window.studioMapHarness.init());
  });

  test("a change-feed token rewrites the tile URLs once and stays there", async ({ page }) => {
    const report = await page.evaluate(() =>
      window.studioMapHarness.proveSettledTileBust("rev_42"),
    );

    test.info().annotations.push({
      description: JSON.stringify(report.templates),
      type: "tile-bust",
    });

    // One transition, held. Reported as the whole sequence so a second bust is visible as the
    // extra entry it is, rather than as a count that says only that something is wrong.
    expect(
      report.templates,
      "the source's tile URLs did not take exactly one new value: none means the bust never landed on a map that never goes idle, more than one means it landed twice",
    ).toHaveLength(2);

    const [before, after] = report.templates;

    // It is the URL that changed, not the source. A bust that dropped and re-added the source
    // would lose the layers bound to it.
    expect(before, "the source held no tile template before the bust").not.toBe("");

    // And it carries the token the caller supplied, on the param the backend reads. A bust that
    // fell back to the wall-clock token here would miss the cache rather than pin the revision,
    // which holds only while the backend caches nothing on that param.
    expect(
      after,
      `the bust did not pin the supplied revision; the source now holds ${after}`,
    ).toContain("revision=rev_42");
  });

  test("no token falls back to a wall-clock bust, still exactly once", async ({ page }) => {
    const report = await page.evaluate(() => window.studioMapHarness.proveSettledTileBust(null));

    test.info().annotations.push({
      description: JSON.stringify(report.templates),
      type: "tile-bust",
    });

    expect(
      report.templates,
      "the source's tile URLs did not take exactly one new value: none means the bust never landed on a map that never goes idle, more than one means it landed twice",
    ).toHaveLength(2);

    // The wall-clock param, which the backend ignores and the browser cache does not: the
    // point of it is a URL nothing has fetched before.
    expect(
      report.templates[1],
      `the bust wrote no wall-clock token; the source now holds ${report.templates[1]}`,
    ).toContain("_t=");
  });
});
