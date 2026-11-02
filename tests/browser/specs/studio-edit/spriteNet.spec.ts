import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * Every sprite the editor's overlays ask for is a sprite something registered.
 *
 * This is the quietest failure the renderer has. A symbol layer whose `icon-image` names an id
 * nothing installed draws NOTHING: the add succeeds, the layer lists correctly, the style
 * validates, and the only trace is a console warning nobody is watching. What a user sees is a
 * marker that is simply absent, from a map that is otherwise working perfectly.
 *
 * And nothing in the type system stands between the two ends. Each surface composes its id in
 * its own way: the preview through the published `draftIconImageId`, the search highlight
 * through a template literal written out by hand beside a private builder that says the same
 * thing, the direction arrows and the zone clock through fixed constants. A rename on either
 * side of any of those is a pair of strings that stop matching, and every gate in this
 * repository goes on passing.
 *
 * So the check is a WALK of the live style rather than a list of the ids that exist, which is
 * what makes it a net. A surface added later that paints an icon is covered the day it paints
 * one, with nobody adding a line here.
 *
 * The layer anchor below is what keeps that honest. "No unresolved reference" is satisfied
 * perfectly by a walk that found nothing at all, so the spec says which layers it expects to
 * have SEEN before it says anything about what they asked for.
 */

/**
 * The layers this arrangement must have raised before the walk means anything.
 *
 * A subset rather than the whole style: what is asserted is that each icon-bearing SURFACE the
 * probe arranged actually appeared, so a `beginSegmentEdit` that silently did nothing is
 * reported here rather than as a clean net over an empty map. The style holds other symbol
 * layers too, and enumerating those would make this a second copy of the scene.
 */
const EXPECTED_REFERENCING_LAYERS = [
  "itinerary-direction-chevron",
  "itinerary-preview-symbol",
  "search-highlight-poi",
  "td-waypoint-draft-layer",
];

test.describe("sprite net: every icon-image the editor names is one the map holds", () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page, "studio-edit");
    await page.evaluate(() => window.studioEditHarness.init());
  });

  test("every overlay that paints an icon names a sprite the map registered", async ({ page }) => {
    const report = await page.evaluate(() => window.studioEditHarness.proveSpriteNet());

    test.info().annotations.push({
      description: JSON.stringify(report.referencingLayers),
      type: "sprite-net",
    });

    // The arrangement worked: each surface is on the map and asking for an icon. Asserted
    // first, because every reading below is vacuous over a style that raised nothing.
    expect(
      report.referencingLayers,
      "an icon-bearing surface never reached the style, so the net below covers less than it appears to",
    ).toEqual(expect.arrayContaining(EXPECTED_REFERENCING_LAYERS));

    // And every id any of them named is one the map can answer. Reported as the rows rather
    // than as a count, so a failure names the layer, the id it asked for, and therefore both
    // halves of the mismatch at once.
    expect(
      report.unresolved,
      "a layer names a sprite nothing registered: it will draw nothing, raise nothing, and list correctly",
    ).toEqual([]);
  });

  test("prewarming an itinerary's icons registers them under the published id", async ({
    page,
  }) => {
    const report = await page.evaluate(() => window.studioEditHarness.proveSpriteNet());

    // The prewarm is the one surface with no layer of its own to walk: it exists so the first
    // paint of the itinerary's TILES finds its sprites already there, and those tiles are never
    // fetched in this offline scene. What can be proven is the half that matters: that it
    // registers under the id `waypointIconImageId` builds, which is the id the tile layers
    // reference. Registered under anything else, it warms nothing.
    expect(
      report.prewarmedRegistered,
      `the prewarm registered no image under ${report.prewarmedId}, so the tile layers' first paint finds nothing`,
    ).toBe(true);
  });
});
