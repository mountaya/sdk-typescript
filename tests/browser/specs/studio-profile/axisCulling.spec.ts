import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The distance scale's name row, crowded by a real browser rather than by invented boxes.
 *
 * `cullCrowdedLabels` decides which names under the profile fit and which have to go, and its
 * own suite hands it rectangles. Where those rectangles come from is the part nothing tests: the
 * component renders every label, measures each one with `getBoundingClientRect`, and measures
 * again through a `ResizeObserver` whenever the row changes size.
 *
 * Neither of those exists in the environment every other test here runs in. happy-dom answers
 * every rect with zeroes and defines no `ResizeObserver` at all (the component even branches on
 * its absence), so a test there feeds the rule a row of identical empty boxes and learns what it
 * does with them, which is not the question anyone has. What a user meets is a row of names of
 * different lengths, in a font the page loaded, at a width the surface decided.
 *
 * So the assertions are about the PROPERTY rather than about a particular set of survivors: at a
 * generous width nothing is dropped, at a narrow one something is, and in both cases no two names
 * a reader can see overlap. A specific expected set would be a screenshot written as an array:
 * it would change with the font, the locale's decimal separator, and every name in the fixture.
 */

/** Wide enough that every name of the fixture fits side by side with room to spare. */
const ROOMY_WIDTH = 1_400;

/** Narrow enough that they cannot. */
const CRAMPED_WIDTH = 320;

/** Every pair of visible labels that share horizontal space, named by their keys. */
const overlappingPairs = (
  labels: Array<{ crowded: boolean; key: string; left: number; right: number }>,
): string[] => {
  const visible = labels.filter((label) => !label.crowded).sort((a, b) => a.left - b.left);
  const pairs: string[] = [];

  for (let index = 1; index < visible.length; index += 1) {
    const previous = visible[index - 1];
    const current = visible[index];
    if (previous === undefined || current === undefined) {
      continue;
    }

    if (current.left < previous.right) {
      pairs.push(`${previous.key} + ${current.key}`);
    }
  }

  return pairs;
};

test.describe("profile distance scale: crowding decided over measured text", () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page, "studio-profile");
    await page.evaluate(() => window.studioProfileHarness.init());
  });

  test("a roomy row keeps every name and none of them collide", async ({ page }) => {
    const report = await page.evaluate(
      (width) => window.studioProfileHarness.proveAxisCulling(width),
      ROOMY_WIDTH,
    );

    test.info().annotations.push({ description: JSON.stringify(report), type: "axis" });

    // The row rendered at all, and rendered every name it was given. Without this the two
    // readings below are satisfied by an empty row, which is also what a stylesheet that
    // failed to load produces, since an unpositioned label has no place to collide with.
    expect(report.labels.length, "the scale rendered no names").toBeGreaterThan(0);

    // Given the room, nothing is dropped. This is the half that fails when the measurement is
    // the zeroed one: identical boxes overlap each other, so everything after the first is
    // culled and the row a user sees carries one name.
    expect(
      report.labels.filter((label) => label.crowded).map((label) => label.key),
      `names were dropped from a ${report.width}px row that had space for them`,
    ).toEqual([]);

    expect(
      overlappingPairs(report.labels),
      "two names a reader can see share the same horizontal space",
    ).toEqual([]);
  });

  test("a cramped row drops names until the ones left do not collide", async ({ page }) => {
    const report = await page.evaluate(
      (width) => window.studioProfileHarness.proveAxisCulling(width),
      CRAMPED_WIDTH,
    );

    test.info().annotations.push({ description: JSON.stringify(report), type: "axis" });

    // Something had to go. Stated first, because a rule that never culls satisfies the
    // non-overlap assertion below at every width: it is the pair that says the row was
    // measured rather than waved through.
    expect(
      report.labels.filter((label) => label.crowded).length,
      `nothing was dropped from a ${report.width}px row holding every name`,
    ).toBeGreaterThan(0);

    // And something stayed: culling everything is not fitting a row, it is emptying one.
    expect(
      report.labels.filter((label) => !label.crowded).length,
      "every name was dropped, which is not a row that fits",
    ).toBeGreaterThan(0);

    expect(
      overlappingPairs(report.labels),
      "two names a reader can see share the same horizontal space",
    ).toEqual([]);
  });
});
