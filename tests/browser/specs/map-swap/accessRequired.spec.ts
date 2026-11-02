import { harnessUrl } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";
import { serveAndOpen } from "./served.js";

/**
 * A refusal of access, as a real map reports it.
 *
 * The Tile API refuses a tile from inside MapLibre's own fetching, on MapLibre's worker, and the
 * map tells a refusal from a failure by the status and the address MapLibre's error carries
 * back to the page. The layers manifest is refused to the client instead, with the client's own
 * error. Both reach a host as `accessrequired`, with the status, and neither as `error`.
 */

const HARNESS_URL = harnessUrl("map-swap");

/** A vector layer of the caller's own, over tiles the scene refuses. */
const refusedTiles = {
  id: "refused-tiles",
  paint: { "line-color": "#ff0000" },
  source: {
    maxzoom: 14,
    minzoom: 0,
    tiles: [`${HARNESS_URL}tiles/refused/{z}/{x}/{y}.pbf`],
    type: "vector" as const,
  },
  "source-layer": "lines",
  type: "line" as const,
};

test("a manifest the API refuses reaches the access listeners with its status, and no error listener", async ({
  page,
}) => {
  const served = await serveAndOpen(page);
  served.refuse("/tiles/v1/tile-layers", 401);

  await page.evaluate(() => window.swapProbe.buildOnManifest());
  await page.waitForFunction(() =>
    window.swapProbe.heard.some((entry) => entry.startsWith("accessrequired")),
  );

  const heard = await page.evaluate(() => window.swapProbe.heard);

  expect(heard.filter((entry) => entry.startsWith("accessrequired"))).toEqual([
    `accessrequired 401 ${HARNESS_URL}tiles/v1/tile-layers`,
  ]);
  expect(await page.evaluate(() => window.swapProbe.failures)).toEqual([]);
});

for (const status of [401, 402, 403]) {
  test(`a tile the API refuses with ${status} reaches the access listeners with its status and its address, and no error listener`, async ({
    page,
  }) => {
    const served = await serveAndOpen(page);
    served.refuse("/tiles/refused/", status);

    await page.evaluate(async (layer) => {
      window.swapProbe.buildWith({ center: [6.89, 45.86], style: "/styles/a.json", zoom: 11 });
      await window.swapProbe.map?.whenReady();
      window.swapProbe.addOwnLayer(layer);
    }, refusedTiles);
    await page.waitForFunction(() =>
      window.swapProbe.heard.some((entry) => entry.startsWith("accessrequired")),
    );

    const heard = await page.evaluate(() => window.swapProbe.heard);
    const refusals = heard.filter((entry) => entry.startsWith("accessrequired"));

    expect(refusals.length).toBeGreaterThan(0);
    for (const refusal of refusals) {
      expect(refusal).toMatch(
        new RegExp(`^accessrequired ${status} ${HARNESS_URL}tiles/refused/\\d+/\\d+/\\d+\\.pbf$`),
      );
    }
    expect(await page.evaluate(() => window.swapProbe.failures)).toEqual([]);
  });
}

test("a tile the server fails with 500 reaches the error listeners, and no access listener", async ({
  page,
}) => {
  const served = await serveAndOpen(page);
  served.refuse("/tiles/refused/", 500);

  await page.evaluate(async (layer) => {
    window.swapProbe.buildWith({ center: [6.89, 45.86], style: "/styles/a.json", zoom: 11 });
    await window.swapProbe.map?.whenReady();
    window.swapProbe.addOwnLayer(layer);
  }, refusedTiles);
  await page.waitForFunction(() => window.swapProbe.failures.length > 0);

  const heard = await page.evaluate(() => window.swapProbe.heard);

  expect(heard.filter((entry) => entry.startsWith("accessrequired"))).toEqual([]);
});
