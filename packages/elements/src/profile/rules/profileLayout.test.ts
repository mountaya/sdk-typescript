import { expect, it } from "vite-plus/test";

import { distanceToFraction } from "./profileLayout.js";

/**
 * The one thing in the panel's layout that is a FUNCTION rather than a number.
 *
 * The constants beside it are single values a caller reads and hands to a style; there is
 * nothing to assert about `PROFILE_CHART_HEIGHT` that restating it would not also get wrong.
 * `PROFILE_LABEL_COLUMN` is the exception, and it is checked where its twin lives:
 * `elementTokens.test.ts` in `@mountaya/elements-react` holds it against the
 * `--mtya-profile-axis-size` the chart's axis actually occupies. That comparison cannot happen
 * here: this package must not know a stylesheet in another one exists.
 */

it("maps a distance onto the curve's own x fraction, clamped at both ends", () => {
  // A cell and the cursor line at the same distance have to land on the same x as the
  // curve, so the fraction is the plain ratio inside the extent and saturates outside it
  // rather than running off the plot.
  expect(distanceToFraction(0, 12)).toBe(0);
  expect(distanceToFraction(3, 12)).toBe(0.25);
  expect(distanceToFraction(12, 12)).toBe(1);
  expect(distanceToFraction(13.4, 12)).toBe(1);
  expect(distanceToFraction(-2, 12)).toBe(0);
  // A route with no extent yet collapses to the start rather than dividing by zero.
  expect(distanceToFraction(4, 0)).toBe(0);
});
