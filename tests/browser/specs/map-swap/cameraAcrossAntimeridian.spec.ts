import { expect, test } from "../../pageErrors.js";
import { serveAndOpen } from "./served.js";

/**
 * The camera a map reports once a pan has carried it across the antimeridian.
 *
 * `getCamera` states a centre a host saves and hands back, and the API takes a longitude between
 * -180 and 180. The map reads the centre off the renderer, which wraps it as a pan crosses the
 * line, so the case holds the renderer to that: a renderer that kept the longitude a pan reached
 * would hand a host 181.
 */

test("a map panned east across the antimeridian reports its centre between -180 and 180", async ({
  page,
}) => {
  await serveAndOpen(page);
  await page.evaluate(async () => {
    await window.swapProbe.build({
      layers: [{ id: "background", paint: { "background-color": "#00f" }, type: "background" }],
      sources: {},
      version: 8,
    });
  });

  const reading = await page.evaluate(() => {
    const map = window.swapProbe.map;
    if (map === undefined) {
      throw new Error("no map is built");
    }

    map.jumpTo({ center: [179.5, 0], zoom: 6 });
    // East by a degree and more, as a drag carries the camera: continuously, past the line.
    const east = map.raw.project([179.5, 0]);
    const past = map.raw.project([181, 0]);
    map.raw.panBy([past.x - east.x, 0], { animate: false });

    return { camera: map.getCamera().center, raw: map.raw.getCenter().lng };
  });

  test.info().annotations.push({ description: JSON.stringify(reading), type: "camera" });

  const [longitude] = reading.camera;

  expect(longitude).toBeGreaterThanOrEqual(-180);
  expect(longitude).toBeLessThanOrEqual(180);
  expect(longitude).toBeCloseTo(-179, 3);
});
