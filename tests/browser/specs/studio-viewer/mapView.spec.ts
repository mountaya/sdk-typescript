import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The published `<MapView>` over the map it really builds.
 *
 * The component's suite hands it a double for the map, and the map's suite a double for the
 * renderer, so a refusal that starts in a real map and ends in a host's `onAccessRequired` is
 * held in two halves that nothing joins. Here the component is mounted under React's strict
 * mode, which sets every effect up, tears it down and sets it up again, around a real WebGL
 * context.
 */

const mapViewPage = { global: "mapViewHarness", path: "mapView.html" };

test.describe("MapView over a real map, under React's strict mode", () => {
  test.beforeEach(async ({ page }) => {
    await openHarness(page, "studio-viewer", mapViewPage);
  });

  test("a manifest the API refuses with 401 reaches onAccessRequired once, and onError never", async ({
    page,
  }) => {
    await page.evaluate(() => window.mapViewHarness.mount({ manifestStatus: 401 }));
    await page.waitForFunction(
      async () => (await window.mapViewHarness.heard()).accessRequired.length > 0,
    );
    // The frames in which a second report would land.
    await page.evaluate(async () => {
      for (let frame = 0; frame < 30; frame += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
      }
    });

    const heard = await page.evaluate(() => window.mapViewHarness.heard());

    expect(heard.accessRequired).toEqual(["401 /v1/tile-layers"]);
    expect(heard.errors).toEqual([]);
  });

  test("a mount hands onReady one map, draws one canvas, and an unmount hands that map to onDestroy and leaves none", async ({
    page,
  }) => {
    await page.evaluate(() => window.mapViewHarness.mount({}));
    await page.waitForFunction(async () => (await window.mapViewHarness.heard()).ready > 0);

    expect(await page.evaluate(() => window.mapViewHarness.heard())).toEqual({
      accessRequired: [],
      destroyed: 0,
      errors: [],
      ready: 1,
    });
    expect(await page.evaluate(() => window.mapViewHarness.canvases())).toBe(1);

    await page.evaluate(() => window.mapViewHarness.unmount());

    expect(await page.evaluate(() => window.mapViewHarness.heard())).toEqual({
      accessRequired: [],
      destroyed: 1,
      errors: [],
      ready: 1,
    });
    expect(await page.evaluate(() => window.mapViewHarness.canvases())).toBe(0);
  });
});
