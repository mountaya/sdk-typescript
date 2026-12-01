import { openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * The tile worker of the published build, on a development server that pre-bundles the package.
 *
 * Every other harness serves the packages' source, which no application does: it installs a build,
 * and its development server runs that build through a dependency optimizer before a page asks for
 * it. The address of the worker is written for a bundler to resolve, and Vite 8's optimizer resolves
 * it to a file nobody published. The map then mounts, its controls work, and no feature is ever
 * drawn, with nothing thrown.
 */

/** One polygon over the whole view, which only a worker turns into something to draw. */
const style = {
  center: [6.89, 45.86] as [number, number],
  layers: [
    { id: "area", paint: { "fill-color": "#ff0000" }, source: "area", type: "fill" as const },
  ],
  sources: {
    area: {
      data: {
        geometry: {
          coordinates: [
            [
              [6, 45],
              [8, 45],
              [8, 47],
              [6, 47],
              [6, 45],
            ],
          ],
          type: "Polygon" as const,
        },
        properties: {},
        type: "Feature" as const,
      },
      type: "geojson" as const,
    },
  },
  version: 8 as const,
  zoom: 10,
};

test("a map of the published build draws what its worker parsed, and no address is warned about", async ({
  page,
}) => {
  const warnings: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "warning" && message.text().includes("[@mountaya/elements]")) {
      warnings.push(message.text());
    }
  });
  await openHarness(page, "built-map");

  await page.evaluate((document) => window.builtMapProbe.build(document), style);

  expect(await page.evaluate(() => window.builtMapProbe.drawn("area"))).toBeGreaterThan(0);
  expect(warnings).toEqual([]);
});

test("the worker's address is a script the server answers, and not its page for any address", async ({
  page,
}) => {
  await openHarness(page, "built-map");
  await page.evaluate((document) => window.builtMapProbe.build(document), style);

  const url = await page.evaluate(() => window.builtMapProbe.workerUrl());
  const response = await page.request.get(url);

  expect(new URL(url).pathname).toMatch(/\/elements\/dist\/maplibre-worker\.mjs$/);
  expect(response.headers()["content-type"]).toMatch(/javascript/);
});

test("the page is served the pre-bundled build, which is what the cases above are about", async ({
  page,
}) => {
  await openHarness(page, "built-map");

  const loaded = await page.evaluate(() =>
    performance.getEntriesByType("resource").map((entry) => new URL(entry.name).pathname),
  );

  expect(loaded.some((path) => path.endsWith("/deps/@mountaya_elements.js"))).toBe(true);
  expect(loaded.filter((path) => /\/packages\/[^/]+\/src\//.test(path))).toEqual([]);
});
