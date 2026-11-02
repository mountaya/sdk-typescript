import type { Page } from "@playwright/test";

import type { AnimatedSurface } from "../../fixtures/studio-edit/window";
import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The reduced-motion preference, honoured by the code that reads it rather than by an injection.
 *
 * Both animated surfaces in the editor gate their loop on a predicate, and the unit tests drive
 * that predicate directly, which proves the loop obeys whatever it is told and says nothing
 * about what it is told. The default behind the predicate is a
 * `matchMedia("(prefers-reduced-motion: reduce)")` read, and for the user who set the
 * preference that read IS the feature: a predicate wired to the wrong query, or to no query at
 * all, leaves a correct loop animating against an explicit instruction not to.
 *
 * happy-dom cannot stand in for this. Its `matchMedia` answers `false` for every query, so a
 * DOM test reaches the motion-allowed branch of the default and can never reach the other one,
 * which is the branch that exists for an accessibility setting, and the one a suite with no
 * browser in it would report as covered.
 *
 * The reading is the SAME paint property twice, a span of frames apart. A tick counter would
 * have to be wired into the loop; the property either moved or it did not, and that difference
 * is precisely what the preference is supposed to make.
 *
 * Both directions are asserted for both surfaces, because one of them alone proves nothing. An
 * animator that never starts satisfies the still case under every preference, and an animator
 * that ignores the query satisfies the moving case under every preference: it is the PAIR that
 * says the preference is what decides.
 */

/**
 * Every surface with a loop of its own, and what a reader should call it.
 *
 * Listed rather than derived because there is nothing to derive it from: each engine owns its
 * own animator, its own layer and its own paint property, and the only thing they share is the
 * preference under test.
 */
const SURFACES: Array<{ surface: AnimatedSurface; what: string }> = [
  { surface: "directionFlow", what: "the edit-view direction flow's dash" },
  { surface: "peerDraft", what: "a peer draft ghost's halo" },
];

/**
 * open emulates one motion preference, loads the harness, and waits for it.
 *
 * The order is the point: `emulateMedia` before `goto`, because an animator reads the query
 * when it is built and never asks again. A spec that navigated first would be setting a
 * preference for a page that had already decided.
 */
const open = async (page: Page, reducedMotion: "no-preference" | "reduce"): Promise<void> => {
  await page.emulateMedia({ reducedMotion });
  await openHarness(page, "studio-edit");

  await page.evaluate(() => window.studioEditHarness.init());
};

test.describe("reduced motion: the preference the animators actually read", () => {
  for (const { surface, what } of SURFACES) {
    test(`${what} animates when no preference is set`, async ({ page }) => {
      await open(page, "no-preference");

      const report = await page.evaluate(
        (name: AnimatedSurface) => window.studioEditHarness.proveAnimatedPaint(name),
        surface,
      );

      test.info().annotations.push({ description: JSON.stringify(report), type: "motion" });

      // The page agrees it was asked for motion, so the reading below is about the animator
      // rather than about an emulation that never arrived.
      expect(
        report.reducedMotion,
        `${surface}: the page reports a reduced-motion preference it was not given`,
      ).toBe(false);

      // It moved. Without this the still case below would be satisfied by an animator that
      // never starts under any preference at all.
      expect(
        report.second,
        `${surface}: the property never moved: ${JSON.stringify(report.first)} throughout`,
      ).not.toEqual(report.first);
    });

    test(`${what} holds still under prefers-reduced-motion`, async ({ page }) => {
      await open(page, "reduce");

      const report = await page.evaluate(
        (name: AnimatedSurface) => window.studioEditHarness.proveAnimatedPaint(name),
        surface,
      );

      test.info().annotations.push({ description: JSON.stringify(report), type: "motion" });

      expect(
        report.reducedMotion,
        `${surface}: the page does not report the reduced-motion preference, so nothing below is about the animator`,
      ).toBe(true);

      // Held at the value the layer was created with, which is the whole behaviour: the
      // animation is disabled outright rather than slowed, so what a user sees is the static
      // seed and the same one it started as.
      expect(
        report.second,
        `${surface}: the property moved under a reduced-motion preference, so the animator is reading a different query or none`,
      ).toEqual(report.first);
    });
  }
});
