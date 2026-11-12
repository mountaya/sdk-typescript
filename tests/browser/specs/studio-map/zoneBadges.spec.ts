import type {
  ZoneBadgeReport,
  ZoneBadgeSpot,
  ZoneBadgeView,
} from "../../fixtures/studio-map/badgesWindow";
import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The clock badge of an out-of-window zone: exactly one per zone on the canvas, inside the part
 * of the zone the canvas shows.
 *
 * The package suites hold the placement to its rules over a map double, which answers a query of
 * the screen with whatever a test seeded. What only a renderer decides is what that query
 * answers over real tiles, and when: a zone reaches MapLibre as one piece per tile, each carried
 * as far as a window around its tile, so a zone four tiles wide is a dozen overlapping pieces and
 * a tile lying wholly inside it holds a square whose middle is outside the tile. A symbol laid
 * out on those pieces draws several badges for the zone at one zoom and none at the next, with
 * nothing raised anywhere.
 *
 * So the page draws such tiles through the production editor client, and each case reads the
 * badges off the canvas once the map has gone idle. What a view should draw is worked out on the
 * page from the zones' rectangles and the camera, and never from the renderer's feature index.
 */

/** The instant the closed zones' windows ended at, in epoch seconds, as the page writes it. */
const CLOSED_AT = 1_600_000_000;

/** An instant after the closed zones' windows, in epoch seconds: the one the page starts at. */
const AFTER_THE_WINDOW = 1_700_000_000;

const SPOTS: readonly ZoneBadgeSpot[] = ["middle", "inside", "corner", "edge"];

/**
 * How long the engine spends placing badges in one frame, in milliseconds, as it states it. A
 * view whose placement takes more than twice that is one it spreads over frames.
 */
const FRAME_BUDGET_MS = 4;

/** From a zoom the whole scene fits on the canvas at, to one where a tile is wider than it. */
const ZOOMS = [10, 11, 12, 13, 14, 15, 16] as const;

test.describe("zone clock badges: one per out-of-window zone on the canvas", () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page, "studio-map", { global: "zoneBadgeHarness", path: "badges.html" });
    await page.evaluate(() => window.zoneBadgeHarness.init());
  });

  for (const zoom of ZOOMS) {
    test(`at zoom ${zoom}, each closed zone on the canvas draws one badge, inside what shows of it`, async ({
      page,
    }) => {
      for (const spot of SPOTS) {
        const report = await page.evaluate(
          (view: ZoneBadgeView) => window.zoneBadgeHarness.measure(view),
          { spot, zoom },
        );

        test.info().annotations.push({
          description: JSON.stringify({ report, spot }),
          type: "zone-badges",
        });

        expect(
          report.expected.length,
          `zoom ${zoom}, ${spot}: the view shows no closed zone, so the case proves nothing`,
        ).toBeGreaterThan(0);
        expect(
          report.badged,
          `zoom ${zoom}, ${spot}: a zone on the canvas drew another number of badges than one`,
        ).toEqual(report.expected);
        expect(
          report.strays,
          `zoom ${zoom}, ${spot}: a badge stands off the part of its zone the canvas shows`,
        ).toEqual([]);
      }
    });
  }

  test("a badge keeps its place through a pan that leaves it on the canvas, and is placed again once a pan carries it off", async ({
    page,
  }) => {
    const first = await page.evaluate(() =>
      window.zoneBadgeHarness.measure({ spot: "middle", zoom: 14 }),
    );
    expect(first.badged).toEqual(["closed-large"]);

    // The canvas is inside the zone before and after: the badge is carried along with the map.
    const nudged = await page.evaluate(() => window.zoneBadgeHarness.pan(140, 90));
    expect(nudged.badged).toEqual(["closed-large"]);
    expect(nudged.places["closed-large"]).toEqual(first.places["closed-large"]);
    expect(nudged.strays).toEqual([]);

    // Westward, further than the place it stood at is from the canvas's edge, with the zone
    // still on the canvas: the zone is badged where it shows now.
    const carried = await page.evaluate(() => window.zoneBadgeHarness.pan(-1_040, 0));
    expect(carried.badged).toEqual(["closed-large"]);
    expect(carried.places["closed-large"]).not.toEqual(first.places["closed-large"]);
    expect(carried.strays).toEqual([]);
  });

  test("the badges follow the instant the zones are read at", async ({ page }) => {
    const closed = await page.evaluate(() =>
      window.zoneBadgeHarness.measure({ spot: "edge", zoom: 13 }),
    );
    expect(closed.badged).toEqual(["closed-large", "closed-small"]);

    // An instant inside every zone's window: none is out of it, and none is badged.
    const open = await page.evaluate(
      (at: number) => window.zoneBadgeHarness.setReference(at),
      CLOSED_AT - 60,
    );
    expect(open.expected).toEqual([]);
    expect(open.badged).toEqual([]);

    const closedAgain = await page.evaluate(
      (at: number) => window.zoneBadgeHarness.setReference(at),
      AFTER_THE_WINDOW,
    );
    expect(closedAgain.badged).toEqual(["closed-large", "closed-small"]);
    expect(closedAgain.strays).toEqual([]);
  });
});

test.describe("zone clock badges across a base-map switch", () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page, "studio-map", { global: "zoneBadgeHarness", path: "badges.html" });
    await page.evaluate(() => window.zoneBadgeHarness.init());
  });

  test("a time tick while the new style loads throws nothing, and every zone in view is badged once after", async ({
    page,
  }) => {
    const before = await page.evaluate(() =>
      window.zoneBadgeHarness.measure({ spot: "edge", zoom: 13 }),
    );
    expect(before.badged).toEqual(["closed-large", "closed-small"]);

    const after = await page.evaluate(() => window.zoneBadgeHarness.switchBaseMap());

    expect(after.expected).toEqual(["closed-large", "closed-small"]);
    expect(after.badged).toEqual(after.expected);
    expect(after.strays).toEqual([]);
  });
});

/**
 * Pitched views over the hill the relief raises under the large zone: up its flank, over its top
 * from the far side, and across the corner and the edge where the small zone shows beside it.
 * Where flat ground and relief part most: a place on the hill is drawn hundreds of pixels higher
 * than flat ground puts it, and the hill hides what lies behind it. A zone seen only past the hill
 * at the horizon is left out: the engine's docblock says why it has no badge.
 */
const RELIEF_VIEWS: readonly ZoneBadgeView[] = [
  { bearing: 0, pitch: 45, spot: "slope", zoom: 15 },
  { bearing: 0, pitch: 60, spot: "slope", zoom: 15 },
  { bearing: 180, pitch: 60, spot: "slope", zoom: 15 },
  { bearing: 180, pitch: 60, spot: "middle", zoom: 14 },
  { bearing: 0, pitch: 60, spot: "middle", zoom: 15 },
  { bearing: 180, pitch: 60, spot: "middle", zoom: 15 },
  { bearing: 90, pitch: 60, spot: "corner", zoom: 13 },
  { bearing: 180, pitch: 60, spot: "corner", zoom: 13 },
  { bearing: 90, pitch: 60, spot: "edge", zoom: 14 },
];

test.describe("zone clock badges over relief: one per zone the canvas shows, drawn on it", () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page, "studio-map", { global: "zoneBadgeHarness", path: "badges.html" });
    await page.evaluate(async () => {
      await window.zoneBadgeHarness.init();
      await window.zoneBadgeHarness.relief();
    });
  });

  test("each closed zone the canvas shows draws one badge, at a pixel that shows the zone", async ({
    page,
  }) => {
    for (const view of RELIEF_VIEWS) {
      const report = await page.evaluate(
        (asked: ZoneBadgeView) => window.zoneBadgeHarness.measure(asked),
        view,
      );
      const at = `bearing ${view.bearing}, pitch ${view.pitch}, ${view.spot}, zoom ${view.zoom}`;

      test.info().annotations.push({
        description: JSON.stringify({ report, view }),
        type: "zone-badges-relief",
      });

      expect(report.expected.length, `${at}: the view shows no closed zone`).toBeGreaterThan(0);
      expect(
        report.badged,
        `${at}: a zone the canvas shows has another number of badges than one`,
      ).toEqual(report.expected);
      expect(
        report.strays,
        `${at}: a badge stands off the canvas or over another place than its zone`,
      ).toEqual([]);
    }
  });
});

test.describe("zone clock badges over a crowd: one per zone at every idle, however long they take to place", () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page, "studio-map", { global: "zoneBadgeHarness", path: "badges.html" });
    await page.evaluate(() => window.zoneBadgeHarness.init("crowd"));
  });

  for (const zoom of [14.5, 15] as const) {
    test(`at zoom ${zoom}, the map goes idle only with every zone in view badged once, inside itself`, async ({
      page,
    }) => {
      // Away first, so the view is placed from nothing as the camera arrives.
      await page.evaluate(() => window.zoneBadgeHarness.measure({ spot: "middle", zoom: 12 }));
      const view: ZoneBadgeView = { spot: "crowd", zoom };
      const report = await page.evaluate(
        (asked: ZoneBadgeView) => window.zoneBadgeHarness.measureEveryIdle(asked),
        view,
      );

      test.info().annotations.push({
        description: JSON.stringify({ idles: report.idles.length, workMs: report.workMs }),
        type: "zone-badges-crowd",
      });

      expect(
        report.workMs,
        "the view's badges take less than two frames to place, so the case proves nothing",
      ).toBeGreaterThan(FRAME_BUDGET_MS * 2);
      expect(report.idles.length, "the map never went idle on the view").toBeGreaterThan(0);
      for (const [index, idle] of report.idles.entries()) {
        const at = (what: string): string => `idle ${index + 1} of ${report.idles.length}: ${what}`;
        const seen: ZoneBadgeReport = idle;

        expect(seen.expected.length, at("the view shows no closed zone")).toBeGreaterThan(100);
        expect(seen.badged, at("a zone in view has another number of badges than one")).toEqual(
          seen.expected,
        );
        expect(seen.strays, at("a badge stands off the part of its zone the canvas shows")).toEqual(
          [],
        );
      }
    });
  }
});
