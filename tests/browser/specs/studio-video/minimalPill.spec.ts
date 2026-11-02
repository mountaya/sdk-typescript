import type { MapLanguage } from "@mountaya/elements";

import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The minimal overlay's pill, on a canvas that applies letter spacing.
 *
 * The pill measures each of its parts, sizes itself to their sum, and draws them one after the
 * other. The label beside the distance is drawn tracked, through the 2D context's
 * `letterSpacing`, which a DOM without a canvas does not apply: a label measured without its
 * tracking is drawn wider than the room kept for it and runs into the climb badge that follows.
 * On a real canvas that shows as a gap before the badge shorter than the gap the pill keeps
 * after its slope chip, in every language by as much as its label has letters.
 */

/**
 * The languages the overlay words its labels in, one member each: the compiler holds the record
 * whole against `MapLanguage`, so a language the overlay gains has a pill drawn in it.
 */
const pillLanguages = {
  de: true,
  en: true,
  es: true,
  fr: true,
  it: true,
  ja: true,
  zh: true,
} satisfies Record<MapLanguage, true>;

/** The languages a pill is drawn in, each named by the overlay's own tag. */
const PILL_LANGUAGES = Object.keys(pillLanguages);

/** The share of the gap after the chip that the gap before the badge keeps, at least. */
const GAP_SHARE = 0.75;

/** How far the two paddings may differ, in frame pixels: the rounding of two measured edges. */
const PAD_TOLERANCE_PX = 2;

test.describe("the minimal overlay's pill on a real canvas", () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page, "studio-video");
  });

  for (const language of PILL_LANGUAGES) {
    test(`a pill in ${language} keeps its tracked label clear of the climb badge, and as much room after the badge as before the slope chip`, async ({
      page,
    }) => {
      const pill = await page.evaluate(
        (asked) => window.studioVideoHarness.proveMinimalPill(asked),
        language,
      );

      // The controls: a pill was drawn, and both chips stand inside it with text between them.
      expect(pill.width).toBeGreaterThan(200);
      expect(pill.leadingPad).toBeGreaterThan(10);
      expect(pill.gapAfterChip).toBeGreaterThan(5);
      expect(Math.abs(pill.trailingPad - pill.leadingPad)).toBeLessThanOrEqual(PAD_TOLERANCE_PX);
      // One gap is kept after the chip and one before the badge. The second reads shorter by
      // the tracking after the label's last letter, and by far more when the label was
      // measured without its tracking.
      expect(pill.gapBeforeBadge).toBeGreaterThanOrEqual(pill.gapAfterChip * GAP_SHARE);
    });
  }
});
