import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * Click-to-drop, driven by a real mouse.
 *
 * `waypointEngine.test.ts` fakes terra-draw at the engine's `createDraw` seam and leaves the
 * real-WebGL half ("clean teardown leaving no leaked layers, TerraDraw actually painting") to
 * a studio-edit Playwright spec, which this is. `poiPick.test.ts` leaves the same pair for the
 * sibling engine.
 *
 * The gesture is what makes this one different from the zone and boundary specs next door.
 * Those apply their geometry programmatically, which is how a parametric shape really arrives;
 * a waypoint arrives by somebody clicking the map, and terra-draw's MapLibre adapter listens
 * for pointer events on the canvas container, so the `map.fire("click", …)` that drives the
 * directions SDK's own delegated handler reaches nothing here. The harness projects the target
 * coordinate to a page pixel and Playwright's mouse does the rest, which is the only
 * arrangement that exercises the path a user takes.
 *
 * Three claims, in the order they can fail. A click produces a draft; the draft PAINTS, through
 * the same `section-icon-{icon}-{hex}` sprite a tile-rendered waypoint references rather than
 * a parallel system; and a second click MOVES the one point rather than adding a neighbour: a
 * waypoint edit authors a single position, and an engine that appended would leave the map
 * showing two markers while the side panel, which reads one draft, showed the first.
 *
 * The POI-pick half asserts the branch this offline scene can actually reach, and the limit is
 * worth stating rather than working around: `queryPoisAt` only reports features whose
 * `sourceLayer` is one of the shared POI layers, which is a property of a VECTOR TILE and not
 * something inline GeoJSON can carry. So a click here is always a click on no POI, and what
 * that must produce is nothing at all, while the identical gesture in point mode drops a
 * marker, which is what makes the negative a measurement rather than an assumption.
 */

test.describe("waypoint authoring: a real click reaching the map", () => {
  test.beforeEach(async ({ page }) => {
    page.on("console", (message) => {
      if (message.type() === "error") {
        test.info().annotations.push({ description: message.text(), type: "console-error" });
      }
    });

    await openHarness(page, "studio-edit");
    await page.evaluate(() => window.studioEditHarness.init());
  });

  test("a click drops the draft marker, paints it through the shared waypoint sprite, and leaves nothing behind", async ({
    page,
  }) => {
    const armed = await page.evaluate(() =>
      window.studioEditHarness.armWaypointEdit("point", null),
    );

    // A create session shows nothing until the first placement lands, which is what makes the
    // paint assertion below a statement about the CLICK rather than about the arming.
    expect(
      armed.markerPresentBeforeClick,
      "a create session rendered a marker before any click",
    ).toBe(false);

    await page.mouse.click(armed.clickPoint[0], armed.clickPoint[1]);

    const result = await page.evaluate(() => window.studioEditHarness.readWaypointEdit());

    test.info().annotations.push({
      description: `drafts=${result.draftCount} features=${result.draftFeatureCount} sprite=${result.spriteId} registered=${result.spriteRegistered} before=${JSON.stringify(result.pixelBefore)} after=${JSON.stringify(result.pixel)}`,
      type: "waypoint-drop",
    });

    expect(result.draftCount, "the click produced no draft change").toBeGreaterThan(0);
    expect(result.markerPresent, "the draft marker's layer never reached the style").toBe(true);

    // The id is the tile contract's, so the existing `styleimagemissing` handler rasterizes the
    // same glyph a persisted waypoint would. One that drifted from it renders nothing at all,
    // with no throw and no error event, which reads as "the waypoint did not load".
    expect(result.spriteId).toBe("section-icon-hut-e8590c");
    expect(result.spriteRegistered, `${result.spriteId} was never registered`).toBe(true);

    // And the canvas CHANGED. The base style paints a solid colour, so a blank-pixel check
    // passes against the background alone, as the zone specs next door show.
    expect(
      result.pixel,
      `the canvas is unchanged, so the marker drew nothing; pixel ${JSON.stringify(result.pixel)}`,
    ).not.toEqual(result.pixelBefore);

    expect(result.netLayerDelta, "layers leaked after the waypoint edit ended").toBe(0);
    expect(result.netSourceDelta, "sources leaked after the waypoint edit ended").toBe(0);
  });

  test("a second click moves the one draft point rather than adding a neighbour", async ({
    page,
  }) => {
    const armed = await page.evaluate(() =>
      window.studioEditHarness.armWaypointEdit("point", null),
    );

    await page.mouse.click(armed.clickPoint[0], armed.clickPoint[1]);
    // Well away from the first, so a marker that merely failed to move is not mistaken for one
    // that moved correctly.
    await page.mouse.click(armed.clickPoint[0] + 120, armed.clickPoint[1] + 80);

    const result = await page.evaluate(() => window.studioEditHarness.readWaypointEdit());

    test.info().annotations.push({
      description: `drafts=${result.draftCount} features=${result.draftFeatureCount} last=${JSON.stringify(result.lastLngLat)}`,
      type: "waypoint-second-click",
    });

    // Two gestures, two drafts, and ONE point. That pair is the invariant: a waypoint edit
    // authors a single position, so the second placement has to replace the first. An engine
    // that appended would paint two markers while the side panel, which reads one draft,
    // showed the first.
    expect(result.draftCount).toBeGreaterThan(1);
    expect(
      result.draftFeatureCount,
      `the draft source holds ${String(result.draftFeatureCount)} features; a waypoint edit authors one`,
    ).toBe(1);

    // And the one that survived is the second click's, which is the half a feature count alone
    // cannot state: a marker that ignored the second gesture also reports exactly one feature.
    expect(result.lastLngLat, "the draft seam reported no coordinate").not.toBeNull();
    expect(result.lastLngLat?.[0] ?? 0).toBeGreaterThan(6.86);
  });

  test("a POI-pick click that lands on no POI drops nothing, while the same gesture in point mode drops a marker", async ({
    page,
  }) => {
    const armed = await page.evaluate(() =>
      window.studioEditHarness.armWaypointEdit("poi-pick", null),
    );

    await page.mouse.click(armed.clickPoint[0], armed.clickPoint[1]);

    const result = await page.evaluate(() => window.studioEditHarness.readWaypointEdit());

    // A click outside any POI is a documented no-op: POI-pick captures an EXISTING place, so
    // there is nothing to author where there is no place. This scene serves no vector tiles, so
    // every click is that click; the point-mode test above is the control that proves the same
    // gesture at the same pixel does reach the map.
    expect(result.draftCount, "a POI-pick click with no POI under it produced a draft").toBe(0);
    expect(result.draftFeatureCount, "a POI-pick click with no POI under it painted a marker").toBe(
      0,
    );
    expect(result.netLayerDelta).toBe(0);
    expect(result.netSourceDelta).toBe(0);
  });

  test("a POI-pick session opened on a saved waypoint paints its marker before any click", async ({
    page,
  }) => {
    const armed = await page.evaluate(() =>
      window.studioEditHarness.armWaypointEdit("poi-pick", [6.86, 45.83]),
    );

    // An `update` session seeds the marker at the saved coordinate so the user can see the
    // waypoint they are about to swap. It is the one waypoint paint that happens with no
    // gesture at all, and the branch a click-driven test can never reach.
    expect(armed.markerPresentBeforeClick, "the seeded marker never reached the style").toBe(true);

    const result = await page.evaluate(() => window.studioEditHarness.readWaypointEdit());

    expect(result.spriteRegistered, `${result.spriteId} was never registered`).toBe(true);
    expect(
      result.pixel,
      `the canvas is unchanged, so the seeded marker drew nothing; pixel ${JSON.stringify(result.pixel)}`,
    ).not.toEqual(result.pixelBefore);
    expect(result.netLayerDelta).toBe(0);
    expect(result.netSourceDelta).toBe(0);
  });
});
