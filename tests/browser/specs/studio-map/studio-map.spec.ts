import type { WaypointIcon } from "@mountaya/client";

import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * Real-WebGL studio-map harness. These specs mount the production MapLibreClient
 * over an offline scene (served by the harness fixture) and assert the behaviours
 * the FakeMap unit tests cannot reach, the ones that need a true GL context and
 * the real browser canvas:
 *
 *   1. inline-GeoJSON tiles paint on load with no style-reload race;
 *   2. an inline fixture survives a setBaseTerrain style reload and still paints;
 *   3. the real itinerary and overlay layer specs (the ["zoom"]-class expressions)
 *      are accepted by the renderer with no GL/console error;
 *   4. the styleimagemissing sprite generator rasterizes a marker for every
 *      WaypointIcon and the marker paints a non-blank pixel;
 *   5. queryOverlayFeaturesAt is scoped to setOverlayQueryLayers and an unscoped
 *      POI query behaves independently.
 *
 * The harness publishes window.studioMapHarness; each spec awaits init() once through
 * the shared beforeEach, then drives one behaviour and asserts its serializable
 * readout.
 */

/**
 * Every icon a waypoint is drawn with, as the wire states them.
 *
 * A record keyed by the wire's own type, so it is the compiler that holds the list whole: an
 * icon the contract adds is a member this record misses, and one it drops is a key the type no
 * longer takes. Either fails the type-check of this suite by name.
 */
const waypointIcons = {
  "apartment-building": true,
  bed: true,
  bus: true,
  "cable-car": true,
  "camper-van": true,
  camping: true,
  "charging-station": true,
  "circle-check": true,
  "circle-info": true,
  "circle-warning": true,
  climbing: true,
  cutlery: true,
  droplet: true,
  eye: true,
  flag: true,
  "flag-end": true,
  "flag-start": true,
  gate: true,
  helicopter: true,
  hut: true,
  ladder: true,
  "map-pin": true,
  "medical-cross": true,
  megaphone: true,
  "parking-sign": true,
  picnic: true,
  shop: true,
  shower: true,
  signal: true,
  toilet: true,
  train: true,
  trash: true,
  trophy: true,
} satisfies Record<WaypointIcon, true>;

/** The icons the sprite generator is driven through, each named by the wire's own word. */
const WAYPOINT_ICONS = Object.keys(waypointIcons);

// A representative feature colour the tiles emit (Mantine blue-6, 6 hex, no #), so
// the generated id matches the section-icon-{icon}-{hex} contract exactly.
const FEATURE_HEX = "1c7ed6";

test.describe("studio map: real WebGL behaviors the FakeMap cannot cover", () => {
  test.beforeEach(async ({ page }) => {
    // Surface in-page console errors in the test output so a renderer warning that
    // does not throw is still visible in a failure.
    page.on("console", (message) => {
      if (message.type() === "error") {
        test.info().annotations.push({ description: message.text(), type: "console-error" });
      }
    });

    await openHarness(page, "studio-map");
    await page.evaluate(() => window.studioMapHarness.init());
  });

  test("inline-GeoJSON tiles paint on load", async ({ page }) => {
    const result = await page.evaluate(() => window.studioMapHarness.renderInlineGeoJson());

    test
      .info()
      .annotations.push({ description: JSON.stringify(result.pixel), type: "center-pixel" });

    const nonFetchErrors = result.errors.filter((error) => !error.isTileFetch);
    expect(
      nonFetchErrors,
      `renderer errors during load: ${JSON.stringify(nonFetchErrors)}`,
    ).toEqual([]);
    expect(
      result.painted,
      `canvas did not paint; center pixel ${JSON.stringify(result.pixel)}`,
    ).toBe(true);

    // The world fill is red; the centre pixel must read red (allow a small
    // tolerance for software-GL colour management).
    const [r, g, b] = result.pixel;
    expect(r).toBeGreaterThan(200);
    expect(g).toBeLessThan(60);
    expect(b).toBeLessThan(60);
  });

  test("an inline fixture survives a base-terrain style reload and still paints", async ({
    page,
  }) => {
    const result = await page.evaluate(() => window.studioMapHarness.switchTerrain());

    test
      .info()
      .annotations.push(
        { description: JSON.stringify(result.pixel), type: "center-pixel" },
        { description: String(result.terrainBaked), type: "terrain-baked" },
      );

    const nonFetchErrors = result.errors.filter((error) => !error.isTileFetch);
    expect(
      nonFetchErrors,
      `renderer errors during terrain switch: ${JSON.stringify(nonFetchErrors)}`,
    ).toEqual([]);
    // The DEM url bakes a terrain block into the reloaded style.
    expect(result.terrainBaked, "terrain block was not baked into the reloaded style").toBe(true);
    expect(
      result.painted,
      `fixture did not paint after reload; center pixel ${JSON.stringify(result.pixel)}`,
    ).toBe(true);

    // The survival fixture fill is green; a green centre proves the replayed scene
    // rendered on the new style rather than a stale or blank frame.
    const [r, g, b] = result.pixel;
    expect(g).toBeGreaterThan(150);
    expect(r).toBeLessThan(80);
    expect(b).toBeLessThan(80);
  });

  test("the real itinerary + overlay layer specs are accepted with no GL error", async ({
    page,
  }) => {
    const result = await page.evaluate(() => window.studioMapHarness.loadRealLayerSpecs());

    test.info().annotations.push({
      description: JSON.stringify(result.lineWidthExpression),
      type: "line-width-expression",
    });

    // The fixture tile URLs are unreachable by design, so tile-load errors are expected
    // and filtered out; only a style/expression error the renderer rejected is a
    // real failure here, and the ["zoom"]-class crash would land as one of these.
    const expressionErrors = result.errors.filter((error) => !error.isTileFetch);
    expect(
      expressionErrors,
      `renderer rejected a layer spec: ${JSON.stringify(expressionErrors)}`,
    ).toEqual([]);
    expect(result.itineraryLinePresent, "itinerary line layer was not accepted").toBe(true);
    expect(result.overlayFillPresent, "overlay fill layer was not accepted").toBe(true);

    // The emphasis override rewrote the manifest's zoom-interpolated line-width by
    // scaling each output while keeping ["zoom"] the top-level interpolation input.
    // The accepted expression must therefore still be an interpolate over ["zoom"].
    const expression = result.lineWidthExpression;
    expect(Array.isArray(expression), "rewritten line-width is not an expression array").toBe(true);

    const asArray = expression as unknown[];
    expect(asArray[0]).toBe("interpolate");
    expect(asArray[2]).toEqual(["zoom"]);
  });

  test("the styleimagemissing generator rasterizes a sprite for every WaypointIcon", async ({
    page,
  }) => {
    const failures: string[] = [];

    for (const icon of WAYPOINT_ICONS) {
      const result = await page.evaluate(
        ([iconName, hex]) => window.studioMapHarness.generateWaypointSprite(iconName, hex),
        [icon, FEATURE_HEX] as const,
      );

      test.info().annotations.push({
        description: `${result.imageId} hasImage=${result.hasImage} painted=${result.painted} pixel=${JSON.stringify(result.pixel)}`,
        type: "sprite",
      });

      if (!result.hasImage) {
        failures.push(`${icon}: sprite was not registered (styleimagemissing did not generate it)`);
      } else if (!result.painted) {
        failures.push(
          `${icon}: sprite registered but the marker pixel was blank ${JSON.stringify(result.pixel)}`,
        );
      }
    }

    expect(failures, `sprite generation failed for: ${failures.join("; ")}`).toEqual([]);
  });

  test("queryOverlayFeaturesAt is scoped to setOverlayQueryLayers", async ({ page }) => {
    const result = await page.evaluate(() => window.studioMapHarness.queryScoping());

    test.info().annotations.push({
      description: JSON.stringify(result.scopedFeatures),
      type: "scoped-features",
    });

    // With the overlay layer in scope the query returns the fixture cell's
    // properties; with the scope cleared the same query is a clean no-op.
    expect(result.scopedFeatureCount, "scoped overlay query returned nothing").toBeGreaterThan(0);
    expect(result.unscopedFeatureCount, "cleared overlay scope still returned features").toBe(0);

    // The fixture cell carries a minValue the cleaned OverlayFeature retains.
    const hasMinValue = result.scopedFeatures.some(
      (feature) => typeof feature.minValue === "number",
    );
    expect(hasMinValue, "scoped feature did not carry the fixture's minValue property").toBe(true);

    // The POI query runs independently of the overlay scope; in this offline scene
    // the fixture carries no POI source-layer, so it surfaces nothing: the
    // documented no-op floor rather than every rendered feature.
    expect(result.poiCount, "unscoped POI query leaked non-POI features").toBe(0);
  });
});
