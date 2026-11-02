import { ZONE_MODES } from "@mountaya/elements/data";

import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The two authoring families that arm in a fake, drawn in a browser.
 *
 * `zoneEngine.test.ts` and `boundaryEngine.test.ts` both fake terra-draw at the engine's
 * `createDraw` seam. That is the right shape for what they assert (the store-API calls, the
 * interactive-versus-programmatic change, the geometry-kind guard), and both headers say so
 * outright, each leaving "TerraDraw actually painting" to a Playwright harness. This is where
 * that lands.
 *
 * What the gap costs is specific rather than theoretical. Between arming a draw mode and a
 * shape appearing on a canvas sit an adapter, a store flush, a source write and a rasterize,
 * and MapLibre's answer to a failure anywhere along that chain is a console line. So an engine
 * that arms, accepts a geometry and reports a draft back (every assertion the fake suites can
 * make) is indistinguishable from one that draws nothing, and what a user gets is a zone
 * surface that swallows their gesture.
 *
 * The zone half is a table over `ZONE_MODES` rather than a spot check on one, because the
 * modes are exactly where this hides: the parametric ones never receive an interactive gesture
 * at all (a circle, a sector and a sensor are built into a Polygon by this family's own
 * geometry rules and applied whole), so a mode whose adapter broke would be the one nobody drew
 * by hand while writing the test.
 */

test.describe("zone and boundary authoring: the draw reaching the canvas", () => {
  test.beforeEach(async ({ page }) => {
    page.on("console", (message) => {
      if (message.type() === "error") {
        test.info().annotations.push({ description: message.text(), type: "console-error" });
      }
    });

    await openHarness(page, "studio-edit");
    await page.evaluate(() => window.studioEditHarness.init());
  });

  // The table comes from the published tuple rather than from a list written here, which is the
  // only version that stays right: a mode added to `ZONE_MODES` is in this loop the day it
  // ships, and a mode removed takes its case with it.
  for (const mode of ZONE_MODES) {
    test(`a ${mode} zone draft paints and leaves nothing behind`, async ({ page }) => {
      const result = await page.evaluate(
        (zoneMode) => window.studioEditHarness.proveZoneDraw(zoneMode),
        mode,
      );

      test.info().annotations.push({
        description: `${mode} layers=${result.layersWhileEditing} before=${JSON.stringify(result.pixelBefore)} after=${JSON.stringify(result.pixel)}`,
        type: "zone-draw",
      });

      // Three claims in ascending strength, and each one is a different failure. The engine
      // rendered layers at all; the applied geometry actually reached its store; and the GL
      // context rasterized it. A fake can prove the first two and nothing can prove the third
      // except a frame.
      expect(result.layersWhileEditing, `${mode}: the engine rendered no layers`).toBeGreaterThan(
        0,
      );
      expect(result.draftIsPresent, `${mode}: the applied geometry produced no draft`).toBe(true);

      // The canvas CHANGED, which is the assertion, not that it is non-blank. The base style
      // paints a solid colour, so a blank-pixel check passes against the background alone and a
      // draw that rasterizes nothing reads as a pass: zeroing the draw mode's fill opacity leaves
      // a non-blank assertion green on every mode.
      expect(
        result.pixel,
        `${mode}: the canvas is unchanged, so the draft drew nothing; pixel ${JSON.stringify(result.pixel)}`,
      ).not.toEqual(result.pixelBefore);

      // And the cycle closes. A zone surface is opened and closed many times in a session, so
      // an engine that paints and leaks accumulates a draw layer per edit until the style is
      // the leak.
      expect(result.netLayerDelta, `${mode}: layers leaked after the edit ended`).toBe(0);
      expect(result.netSourceDelta, `${mode}: sources leaked after the edit ended`).toBe(0);
    });
  }

  test("a boundary box paints the rectangle its bounding box describes and leaves nothing behind", async ({
    page,
  }) => {
    const result = await page.evaluate(() => window.studioEditHarness.proveBoundaryDraw());

    test.info().annotations.push({
      description: `layers=${result.layersWhileEditing} before=${JSON.stringify(result.pixelBefore)} after=${JSON.stringify(result.pixel)}`,
      type: "boundary-draw",
    });

    expect(result.layersWhileEditing, "the boundary engine rendered no layers").toBeGreaterThan(0);
    // The seam speaks a bounding box and terra-draw draws a ring, so between the two is a
    // conversion no other test runs against a renderer. One that produced a degenerate ring
    // arms cleanly, stores a feature and draws nothing at all.
    expect(result.draftIsPresent, "the applied bbox produced no draft").toBe(true);
    expect(
      result.pixel,
      `the canvas is unchanged, so the boundary box drew nothing; pixel ${JSON.stringify(result.pixel)}`,
    ).not.toEqual(result.pixelBefore);

    expect(result.netLayerDelta, "layers leaked after the boundary edit ended").toBe(0);
    expect(result.netSourceDelta, "sources leaked after the boundary edit ended").toBe(0);
  });
});
