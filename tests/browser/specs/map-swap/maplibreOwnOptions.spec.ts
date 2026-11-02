import { expect, test } from "../../pageErrors.js";
import { serveAndOpen } from "./served.js";

/**
 * A number that is not finite among MapLibre's own options, on a real renderer.
 *
 * `MountayaMapOptions.maplibre` is handed to the renderer as written. The renderer answers a
 * `NaN` there in three ways, read off MapLibre itself: an error of one of its internals thrown
 * from inside its constructor (`Cannot read properties of null` for a `bearing`, a `minZoom` or
 * a `maxZoom`), an error that names another value (`Invalid LngLat object: (NaN, NaN)` for a
 * pitch or a pitch limit), and a map built over it with nothing thrown (a `fadeDuration`, a
 * `clickTolerance`, a `bearingSnap`, a `pixelRatio`), and it holds an infinite zoom ceiling as
 * written, which no camera reaches. So the map refuses a number that is not finite first, by the
 * path it was written at, and builds no renderer.
 */

/** The options of MapLibre itself a case states as `NaN`, one page for each. */
const MEMBERS = [
  "bearing",
  "bearingSnap",
  "clickTolerance",
  "fadeDuration",
  "maxPitch",
  "maxZoom",
  "minPitch",
  "minZoom",
  "pitch",
  "pixelRatio",
  "zoom",
] as const;

for (const member of MEMBERS) {
  test(`a map built with maplibre.${member} of NaN is refused by that path, and builds no renderer`, async ({
    page,
  }) => {
    await serveAndOpen(page);

    const outcome = await page.evaluate((stated) => {
      const failure = window.swapProbe.buildWith({
        center: [6.89, 45.86],
        maplibre: { [stated]: Number.NaN },
        style: "/styles/a.json",
      });

      return {
        canvases: document.querySelectorAll("#map canvas").length,
        failure,
        map: window.swapProbe.map !== undefined,
      };
    }, member);

    expect(outcome.failure).toMatchObject({ family: true });
    expect(outcome.failure?.message).toContain(`new MountayaMap: maplibre.${member} is NaN`);
    expect(outcome).toMatchObject({ canvases: 0, map: false });
  });
}

test("a zoom ceiling of Infinity among MapLibre's own options is refused by its path, and builds no renderer", async ({
  page,
}) => {
  await serveAndOpen(page);

  const outcome = await page.evaluate(() => {
    const failure = window.swapProbe.buildWith({
      center: [6.89, 45.86],
      maplibre: { maxZoom: Number.POSITIVE_INFINITY },
      style: "/styles/a.json",
      zoom: 11,
    });

    return {
      canvases: document.querySelectorAll("#map canvas").length,
      failure,
      map: window.swapProbe.map !== undefined,
    };
  });

  expect(outcome.failure).toMatchObject({ family: true });
  expect(outcome.failure?.message).toContain("new MountayaMap: maplibre.maxZoom is Infinity");
  expect(outcome).toMatchObject({ canvases: 0, map: false });
});
