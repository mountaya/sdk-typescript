import type { OverlayFamily } from "../../fixtures/studio-edit/window";
import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * Surviving a base-map switch, for every overlay beyond the two segment modes.
 *
 * `setStyle` wipes every source and every layer the client added, so each family the studio
 * paints has a `replayAfterStyleReload`. That is a path with an ordinary trigger: a terrain
 * toggle is a restyle, so a family whose replay is missing loses its overlay on a map that is
 * otherwise working, in the middle of whatever the user was doing.
 *
 * The reading is a PIXEL on both sides of the switch, and the layer-count probe in this
 * project is the reason to explain why. A count proves the replay added something again. A
 * replay that adds a source again and forgets to SEED it leaves a layer bound to an empty
 * feature collection (one layer, nothing drawn), and that is the more likely half to omit,
 * because adding is the line a reader writes and seeding is the line they have to remember.
 *
 * The before-pixel is the baseline both readings are compared against rather than "non-blank",
 * which this scene's solid background satisfies on its own: a zone spec held to "non-blank"
 * passes against the background with the draw disabled.
 *
 * Painting and surviving are two tests rather than one. A test carrying both claims at once
 * fails whole, reporting a broken replay identically to an overlay that never drew at all.
 * They have different fixes, and the survival assertion cannot tell them apart. Split, the
 * paint half is the one that answers "did it draw" and stays a live assertion for every family.
 */

/**
 * Every family whose overlay a restyle wipes, listed here because there is no runtime object
 * to read it off: each is arranged through its own published command (an edit is begun, a
 * preview is set, a highlight is rendered), so what they share is the property under test and
 * nothing else. The two segment modes are covered by `studio-edit.spec.ts` and stay there.
 */
const FAMILIES: OverlayFamily[] = [
  "zone",
  "boundary",
  "waypoint",
  "itineraryPreview",
  "searchHighlight",
];

test.describe("overlay survival: every family across a base-map switch", () => {
  test.beforeEach(async ({ page }) => {
    page.on("console", (message) => {
      if (message.type() === "error") {
        test.info().annotations.push({ description: message.text(), type: "console-error" });
      }
    });

    await openHarness(page, "studio-edit");
    await page.evaluate(() => window.studioEditHarness.init());
  });

  for (const family of FAMILIES) {
    test(`a ${family} overlay paints before the base map is switched`, async ({ page }) => {
      const result = await page.evaluate(
        (name) => window.studioEditHarness.proveOverlayReplay(name),
        family,
      );

      // Stated on its own so a family that never painted at all is reported as that rather than
      // as a replay failure. The two have different fixes, and the survival assertion below
      // cannot tell them apart.
      expect(
        result.pixelWhileShown,
        `${family}: the overlay drew nothing at all; pixel ${JSON.stringify(result.pixelWhileShown)} matches the bare scene`,
      ).not.toEqual(result.pixelBefore);
    });

    test(`a ${family} overlay survives a base-map switch`, async ({ page }) => {
      const result = await page.evaluate(
        (name) => window.studioEditHarness.proveOverlayReplay(name),
        family,
      );

      test.info().annotations.push({
        description: `${family} before=${JSON.stringify(result.pixelBefore)} shown=${JSON.stringify(result.pixelWhileShown)} reloaded=${JSON.stringify(result.pixelAfterReload)} layers=${result.layersAfterReload} teardown=${result.teardownError ?? "clean"}`,
        type: "overlay-replay",
      });

      // `setStyle` removed the overlay; the replay is the only thing that could have put it
      // back, and a pixel is the only thing that says it put back something with data in it.
      expect(
        result.pixelAfterReload,
        `${family}: the overlay is gone after the switch; pixel ${JSON.stringify(result.pixelAfterReload)} is the bare scene again`,
      ).not.toEqual(result.pixelBefore);

      expect(
        result.layersAfterReload,
        `${family}: the replay re-added no layer at all`,
      ).toBeGreaterThan(0);

      // Asserted rather than merely reported: with a scene on the map there is a positive
      // difference to read. Tearing an overlay down after a switch that dropped it reaches
      // a library writing to sources the switch removed (the same defect arriving one call
      // later), so a regression in the pre-swap detach fails HERE rather than in a field
      // nobody reads. `waypoint` is the family that makes this worth asserting: its visible
      // overlay is the shared draft marker, which the client adds again itself, so the two
      // readings above pass even when the terra-draw instance beneath it did not survive.
      expect(
        result.teardownError,
        `${family}: tearing the overlay down after the switch threw, so the replay left its library pointing at removed sources`,
      ).toBeNull();
    });
  }
});
