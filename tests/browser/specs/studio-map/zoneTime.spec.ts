import type { ZoneWindowFixture } from "../../fixtures/studio-map/window";
import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The zone time-bound expressions, evaluated by MapLibre rather than by a stand-in.
 *
 * `zoneTimeStyling.test.ts` covers the same boundary table with a hand-written interpreter
 * over the node kinds the builders emit (`all`, `<=`, `coalesce`, `get`, `concat`, `!`), and
 * that is the right way to pin the arithmetic without a map. Its own header says the real GL
 * evaluation is covered by a Playwright harness, and this is that harness.
 *
 * The gap it leaves is specific and it is the only one of its kind in this family: the test's
 * ORACLE is a substitute for the thing under test. Everywhere else a unit test compares a
 * value against a value; here it compares the renderer's expression against a second
 * implementation of the renderer, written by the same author. A node MapLibre rejects, an
 * absent property it resolves differently, a comparison it coerces another way: each leaves
 * the interpreter agreeing with itself while the map is wrong, and what the map does when it
 * disagrees is take the layer out of the style and paint nothing. No throw, no error event.
 *
 * So a disagreement between these two suites is the finding, and this one is the authority:
 * `activeIds` and `inactiveIds` below are read back from `queryRenderedFeatures` against two
 * layers that differ in nothing but the filter, so each list is MapLibre's own answer.
 *
 * The stripe pattern is the second half, and it needs a pixel rather than a query for the
 * reason `sprites.ts` states outright: a `fill-pattern` id that does not resolve renders
 * nothing, with no throw and no error event, so a drifted prefix reads as "the zones did not
 * load".
 */

/**
 * The boundary table, in OFFSETS from whatever reference the page reads.
 *
 * Offsets rather than epochs because `now == start` and `now == end` are the two cases the
 * inclusive rule turns on, and an epoch chosen in this process against a reference read in the
 * page is two clocks: the one arrangement guaranteed to make those two cases answer by
 * accident. The page builds every window from a single `Date.now()`.
 *
 * `undefined` on a side means the property is OMITTED from the feature, which is how a tile
 * carries an unbounded zone and what the builder's `coalesce` exists for: `["get", …]` on an
 * absent key yields null, and MapLibre THROWS on a numeric comparison against null rather than
 * answering false. That is the difference a structural snapshot cannot see.
 */
const ZONES: ZoneWindowFixture[] = [
  { endOffsetSeconds: 100, id: "inside", level: "warning", startOffsetSeconds: -100 },
  { endOffsetSeconds: 100, id: "no-start", level: "warning" },
  { id: "no-end", level: "danger", startOffsetSeconds: -100 },
  { id: "unbounded", level: "info" },
  { endOffsetSeconds: 100, id: "now-is-the-start", level: "info", startOffsetSeconds: 0 },
  { endOffsetSeconds: 0, id: "now-is-the-end", level: "resolved", startOffsetSeconds: -100 },
  { endOffsetSeconds: -100, id: "ended", level: "resolved", startOffsetSeconds: -200 },
  { endOffsetSeconds: 200, id: "not-started", level: "danger", startOffsetSeconds: 100 },
];

/** The zones MapLibre must consider inside their window at the reference instant. */
const EXPECTED_ACTIVE = [
  "inside",
  "no-end",
  "no-start",
  "now-is-the-end",
  "now-is-the-start",
  "unbounded",
].sort();

/** And the two that are outside it: one finished, one not yet begun. */
const EXPECTED_INACTIVE = ["ended", "not-started"].sort();

test.describe("zone time-bound styling: what MapLibre evaluates, not what an interpreter says", () => {
  test.beforeEach(async ({ page }) => {
    page.on("console", (message) => {
      if (message.type() === "error") {
        test.info().annotations.push({ description: message.text(), type: "console-error" });
      }
    });

    await openHarness(page, "studio-map");
    await page.evaluate(() => window.studioMapHarness.init());
  });

  test("the renderer partitions the boundary table exactly as the active expression says it should", async ({
    page,
  }) => {
    const result = await page.evaluate(
      (zones) => window.studioMapHarness.proveZoneTimeStyling(zones),
      ZONES,
    );

    test
      .info()
      .annotations.push(
        { description: JSON.stringify(result.activeIds), type: "active" },
        { description: JSON.stringify(result.inactiveIds), type: "inactive" },
      );

    // An expression MapLibre refuses takes its layer out of the style, so a rejected filter
    // reads here as an empty partition rather than as a failure that names itself. The error
    // list is checked first so that case is reported as what it is.
    const expressionErrors = result.errors.filter((error) => !error.isTileFetch);
    expect(
      expressionErrors,
      `renderer rejected a zone expression: ${JSON.stringify(expressionErrors)}`,
    ).toEqual([]);

    // Both boundaries are INCLUSIVE, matching the backend's point-in-time filter, so
    // `now-is-the-start` and `now-is-the-end` are active. Those two are where a `<` that should
    // be a `<=` hides, and the only user-visible consequence is a zone that stripes itself for
    // the one second it is exactly on its own edge.
    expect(result.activeIds).toEqual(EXPECTED_ACTIVE);

    // And the negation is a true complement rather than a second, separately-written predicate.
    // A `!` that MapLibre evaluated over a different subtree would show as an overlap or a gap
    // between these two lists, which is a zone that is both striped and plain, or neither.
    expect(result.inactiveIds).toEqual(EXPECTED_INACTIVE);
    expect([...result.activeIds, ...result.inactiveIds].sort()).toEqual(
      ZONES.map((zone) => zone.id).sort(),
    );
  });

  test("the concatenated stripe id resolves to a registered image and paints", async ({ page }) => {
    const result = await page.evaluate(
      (zones) => window.studioMapHarness.proveZoneTimeStyling(zones),
      ZONES,
    );

    test
      .info()
      .annotations.push(
        { description: JSON.stringify(result.stripePixel), type: "stripe-pixel" },
        { description: JSON.stringify(result.registeredStripeIds), type: "registered" },
      );

    // The id grammar itself, pinned on this side: the expression concatenates a fixed prefix
    // with the feature's own `level`, so the image the renderer looks for is `zone-stripe-` plus
    // a level. A prefix that drifted on either side of that pair is the failure this test is
    // for, and it is silent: MapLibre logs a missing image and draws nothing.
    expect(result.registeredStripeIds).toEqual(
      [...new Set(ZONES.map((zone) => `zone-stripe-${zone.level}`))].sort(),
    );

    expect(
      result.stripePainted,
      `the stripe overlay drew nothing; centre pixel ${JSON.stringify(result.stripePixel)}`,
    ).toBe(true);

    // Magenta, which is the stripe image's own colour and no other fixture's here. Reading it
    // at the centre is what separates "the pattern resolved" from "something painted": an
    // unresolved pattern leaves the blue background, and the base zone fill is yellow.
    const [red, green, blue] = result.stripePixel;
    expect(red).toBeGreaterThan(120);
    expect(blue).toBeGreaterThan(120);
    expect(green).toBeLessThan(120);
  });
});
