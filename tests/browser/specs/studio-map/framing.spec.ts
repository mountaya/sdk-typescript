import type { FramingOptions } from "../../fixtures/studio-map/window";
import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * `MountayaMap.fitBounds` on a real camera, with the options a caller leaves out.
 *
 * MapLibre copies a call's options over its own defaults, and a member that arrives as
 * `undefined` replaces the default it stands over. So the facade hands over the members a
 * caller stated and no others. With `maxZoom` handed over as `undefined` the camera MapLibre
 * computes has no zoom, and the call throws `Invalid LngLat object: (NaN, NaN)`: that is every
 * call here that leaves the ceiling out. A `duration` handed over as `undefined` leaves the
 * ease with no length, which a call cannot report: a frame drawn after it returned would, so
 * the page's own error event is read as well.
 *
 * The engine's suite holds which members reach the renderer. This holds what the renderer does
 * with them, which a double that ignores its options cannot: every call returns, no frame
 * throws, and the camera rests on the box.
 */

/** The centre of the box the harness frames, as longitude and latitude. */
const FRAMED_CENTER = [6.885, 45.865] as const;

/** How far from that centre a camera at rest on the box may be, in degrees. */
const CENTER_TOLERANCE_DEGREES = 0.01;

/** The calls a consumer writes, each by what it leaves out. */
const CALLS: Array<{ calls: FramingOptions[]; what: string }> = [
  { calls: [null], what: "no options" },
  { calls: [{ padding: 48 }], what: "a padding alone" },
  { calls: [{ duration: 0, padding: 48 }], what: "no zoom ceiling" },
  {
    calls: [
      { maxZoom: 15, padding: 48 },
      { maxZoom: 15, padding: 48 },
    ],
    what: "no duration, twice, so the second call finds the camera on the box",
  },
  { calls: [{ duration: 0, maxZoom: 15, padding: 48 }], what: "every option" },
];

test.describe("fitBounds frames a box whatever the caller leaves out", () => {
  for (const { calls, what } of CALLS) {
    test(`with ${what}`, async ({ page }) => {
      // A frame that throws after the call returned reaches the page, not the caller.
      const pageErrors: string[] = [];
      page.on("pageerror", (failure) => pageErrors.push(failure.message));

      await openHarness(page, "studio-map");
      await page.evaluate(() => window.studioMapHarness.init());

      const report = await page.evaluate(
        (options: FramingOptions[]) => window.studioMapHarness.proveFraming(options),
        calls,
      );

      test.info().annotations.push({ description: JSON.stringify(report), type: "framing" });

      expect(report.thrown, "a call threw").toEqual(calls.map(() => null));
      expect(pageErrors, "a render frame threw after the call returned").toEqual([]);
      expect(Number.isFinite(report.zoom), `the camera rests at zoom ${report.zoom}`).toBe(true);
      expect(Math.abs(report.center[0] - FRAMED_CENTER[0])).toBeLessThan(CENTER_TOLERANCE_DEGREES);
      expect(Math.abs(report.center[1] - FRAMED_CENTER[1])).toBeLessThan(CENTER_TOLERANCE_DEGREES);
    });
  }
});
