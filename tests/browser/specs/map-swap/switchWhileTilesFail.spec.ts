import type { Page } from "@playwright/test";

import { harnessUrl } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";
import { serveAndOpen } from "./served.js";

/**
 * A base-map switch whose document does not arrive while tiles of the style shown fail, on a
 * real canvas.
 *
 * `MountayaMap` gives a switch up on an error followed by the map going idle. MapLibre draws no
 * frame of its own after a tile the server failed on, and reports idle from a frame alone, so
 * the idle after such an error waits for something else to ask for one: the reader moving the
 * map. The map is held here to asking for that frame itself: the switch is given up on with the
 * camera left alone, the style shown stays, and the map goes on taking what is asked of it.
 */

const HARNESS_URL = harnessUrl("map-swap");

/** How long a call may take to settle before it is read as pending, in milliseconds. */
const SETTLE_TIMEOUT_MS = 4_000;

/** A style over one raster source, every tile of which the spec answers with a 500. */
const brokenTilesStyle = {
  layers: [
    {
      id: "background-broken",
      paint: { "background-color": "rgb(0, 0, 255)" },
      type: "background",
    },
    { id: "broken-raster", source: "broken", type: "raster" },
  ],
  sources: {
    broken: { tileSize: 256, tiles: [`${HARNESS_URL}broken/{z}/{x}/{y}.png`], type: "raster" },
  },
  version: 8,
};

/** Answers every tile of the broken source with a 500, and counts them. */
const failTiles = async (page: Page): Promise<{ readonly count: () => number }> => {
  let failed = 0;
  await page.route("**/broken/**", async (route) => {
    failed += 1;
    await route.fulfill({ body: "no", status: 500 });
  });

  return { count: () => failed };
};

/** Builds the map over the style whose tiles fail and waits until every tile in view has. */
const buildOverBrokenTiles = async (page: Page, tiles: { readonly count: () => number }) => {
  await page.evaluate((style) => {
    window.swapProbe.buildWith({ center: [6.89, 45.86], style: style as never, zoom: 11 });
  }, brokenTilesStyle);
  await page.evaluate(() => window.swapProbe.map?.whenReady());
  await expect.poll(() => tiles.count()).toBeGreaterThan(0);
  // The errors of the tiles in view are in: no failure is reported for half a second.
  await page.evaluate(async () => {
    let heard = window.swapProbe.failures.length;
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (window.swapProbe.failures.length === heard) {
        return;
      }

      heard = window.swapProbe.failures.length;
    }
  });
};

test("a switch whose document cannot be fetched is given up on while tiles of the style shown fail, with the camera left alone", async ({
  page,
}) => {
  const served = await serveAndOpen(page);
  const tiles = await failTiles(page);
  served.fail("b");
  await buildOverBrokenTiles(page, tiles);

  const outcome = await page.evaluate(async (timeout) => {
    const map = window.swapProbe.map;
    if (map === undefined) {
      return null;
    }

    const settled = await Promise.race([
      map.setStyle("/styles/b.json").then(
        () => "fulfilled",
        (error: unknown) => `rejected: ${String(error)}`,
      ),
      new Promise<string>((resolve) => setTimeout(() => resolve("pending"), timeout)),
    ]);
    map.setHighlight({
      geometry: { coordinates: [6.86, 45.83], type: "Point" },
      properties: {},
      type: "Feature",
    });
    await new Promise((resolve) => setTimeout(resolve, 300));

    return {
      highlightDrawn: map.raw.getSource("mountaya-highlight") !== undefined,
      layers: map.raw.getStyle().layers.map((layer) => layer.id),
      marker: map.raw.getSource("mountaya-swap") !== undefined,
      reloading: map.events.isStyleReloading(),
      settled,
    };
  }, SETTLE_TIMEOUT_MS);

  expect(outcome?.settled).toBe("fulfilled");
  expect(outcome?.reloading).toBe(false);
  expect(outcome?.layers).toContain("background-broken");
  expect(outcome?.highlightDrawn).toBe(true);
  expect(outcome?.marker).toBe(false);
});

test("a switch whose document is only slow while tiles fail is given up on, and the document is the base map once it lands", async ({
  page,
}) => {
  const served = await serveAndOpen(page);
  const tiles = await failTiles(page);
  served.hold("b");
  await buildOverBrokenTiles(page, tiles);

  const settled = await page.evaluate(async (timeout) => {
    const map = window.swapProbe.map;
    if (map === undefined) {
      return null;
    }

    const switching = map.setStyle("/styles/b.json");
    // A tile of the style still shown fails while the document is on its way.
    map.raw.fire("error", { error: new Error("a tile failed") });

    return Promise.race([
      switching.then(
        () => "fulfilled",
        (error: unknown) => `rejected: ${String(error)}`,
      ),
      new Promise<string>((resolve) => setTimeout(() => resolve("pending"), timeout)),
    ]);
  }, SETTLE_TIMEOUT_MS);

  expect(settled).toBe("fulfilled");

  served.release("b");
  await expect
    .poll(() =>
      page.evaluate(
        () => window.swapProbe.map?.raw.getStyle().layers.map((layer) => layer.id) ?? [],
      ),
    )
    .toContain("background-b");
});
