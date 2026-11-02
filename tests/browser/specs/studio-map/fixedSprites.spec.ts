import type { FixedSpriteName } from "../../fixtures/studio-map/window";
import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The sprites the editor names as constants, answered by the resolver that ships with it.
 *
 * Most of the editor's sprite ids are composed per feature (an icon and a colour), and the
 * editor harness's sprite walk covers those by reading what a layer references and asking the
 * live map about it. Two are not: the zone clock badge and the direction chevron are fixed ids
 * written once as constants and matched once in `loadMissingIcon`, and a walk cannot reach
 * either in an offline scene. A badge is only demanded when a zone FEATURE paints under it, and
 * these harnesses point every tile source at an unreachable host by design, so the id sits in
 * the style and nothing ever asks for it.
 *
 * The event is therefore raised directly, which is exactly what the renderer does when it meets
 * an icon it has no bitmap for. What that leaves under test is the only half that can be wrong:
 * one constant on the naming side, one matcher on the answering side, and nothing between them.
 *
 * A pixel as well as a registry hit, because `addImage` accepts a bitmap with nothing in it. A
 * rasterization that produced an empty buffer registers under the right id, reports present,
 * and paints nothing: `hasImage` true, the canvas untouched, and no error anywhere.
 *
 * Measured, so the claim stays the one that holds: an empty GLYPH does not reach that state,
 * because the marker sprite draws its pin behind whatever glyph it was given and a pin with
 * nothing on it still paints. What the pixel catches is a bitmap that is blank all the way
 * through, which is what a failed raster leaves behind.
 */

/** Each fixed id, and the surface that names it. */
const FIXED: Array<{ what: string; which: FixedSpriteName }> = [
  { what: "the zone clock badge", which: "zoneClock" },
  { what: "the direction chevron", which: "directionArrow" },
];

test.describe("fixed sprites: the ids the editor writes once and matches once", () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page, "studio-map");
    await page.evaluate(() => window.studioMapHarness.init());
  });

  for (const { what, which } of FIXED) {
    test(`${what} is an id the resolver answers, with something on it`, async ({ page }) => {
      const report = await page.evaluate(
        (name: FixedSpriteName) => window.studioMapHarness.proveFixedSprite(name),
        which,
      );

      test.info().annotations.push({ description: JSON.stringify(report), type: "fixed-sprite" });

      expect(
        report.hasImage,
        `${report.imageId}: the resolver registered nothing for it, so every layer naming it draws a hole`,
      ).toBe(true);

      expect(
        report.painted,
        `${report.imageId}: the sprite registered and the canvas is blank: the bitmap behind it came out empty`,
      ).toBe(true);
    });
  }
});
