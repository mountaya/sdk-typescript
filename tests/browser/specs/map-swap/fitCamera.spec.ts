import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { BoundsCamera, BoundsCameraOptions } from "@mountaya/elements/camera";

import { expect, test } from "../../pageErrors.js";
import { serveAndOpen } from "./served.js";

/**
 * Where a fit lands on a real canvas, held to the camera the contract states for it.
 *
 * The contract's `geo.camera.fit` states where a fit lands, case by case, and the conformance suite
 * holds `cameraForBounds` of `@mountaya/elements/camera` to those cases. A map computes its fits
 * with that rule and flies there, reading the canvas off the page, so every case is fitted here in
 * a canvas of the case's size and a zoom window of the case's, once by `MountayaMap.fitBounds` and
 * once by MapLibre GL JS's own fit, and each camera is held to the case's.
 */

/** This repository's root, from this spec's directory. */
const REPOSITORY_ROOT = join(import.meta.dirname, "..", "..", "..", "..");

/** The contract's fixture, in the checkout beside this repository. */
const FIXTURE = join(REPOSITORY_ROOT, "..", "schemas", "sdk", "fixtures", "geo", "camera-fit.json");

/**
 * The cases MapLibre GL JS's own fit lands elsewhere, by design. It measures an uneven padding's
 * shift of the centre at the zoom it computes before the zoom window holds that zoom, where the
 * contract measures it at the zoom the camera lands at, so the two part wherever the window holds
 * the zoom of a fit with an uneven padding: past the window's floor, or under a window's ceiling
 * below the fit's own. A map's own fit is held to these cases too.
 */
const GL_JS_LANDS_ELSEWHERE = [
  "uneven-padding-moves-the-centre-at-the-windows-floor",
  "uneven-padding-moves-the-centre-at-the-windows-ceiling",
];

/** One case of the fixture: a box and what it is framed in, and the camera it lands on. */
interface FitCase {
  readonly expect: BoundsCamera;
  readonly input: BoundsCameraOptions & { readonly bounds: [number, number, number, number] };
  readonly name: string;
}

/** The fixture, or null where no checkout stands beside this repository. */
const fixture: {
  readonly cases: FitCase[];
  readonly tolerance: { readonly value: number };
} | null = existsSync(FIXTURE) ? JSON.parse(readFileSync(FIXTURE, "utf8")) : null;

/** Which fit frames each case: the map's own, or MapLibre GL JS's. */
const FITS = ["map", "renderer"] as const;

for (const fit of FITS) {
  const whose = fit === "map" ? "A map's own fit" : "MapLibre GL JS's own fit";

  test(`${whose} lands every case it is held to where the contract's fixture states`, async ({
    page,
  }) => {
    // Tolerated where a checkout of the contract is missing, and refused in CI, as the conformance
    // suite treats one.
    test.skip(fixture === null && process.env.CI !== "true", "no schemas checkout beside this one");
    if (fixture === null) {
      throw new Error(`The contract's fixture is missing at ${FIXTURE}.`);
    }

    const cases = fixture.cases.filter(
      ({ name }) => fit === "map" || !GL_JS_LANDS_ELSEWHERE.includes(name),
    );
    // The control: each case left out is named in the fixture, so none is left out by a typo.
    expect(cases.length).toBe(
      fit === "map" ? fixture.cases.length : fixture.cases.length - GL_JS_LANDS_ELSEWHERE.length,
    );

    await serveAndOpen(page);
    await page.evaluate(async () => {
      await window.swapProbe.build({
        layers: [{ id: "background", paint: { "background-color": "#00f" }, type: "background" }],
        sources: {},
        version: 8,
      });
    });

    const landed = await page.evaluate(
      ({ cases, fit }) => {
        const map = window.swapProbe.map;
        if (map === undefined) {
          throw new Error("no map is built");
        }

        const container = map.raw.getContainer();

        return cases.map(({ input }) => {
          // A canvas of the case's size, and the case's zoom window.
          container.style.inset = "auto";
          container.style.width = `${input.canvas[0]}px`;
          container.style.height = `${input.canvas[1]}px`;
          map.raw.resize();
          map.setConstraints({ zoom: { max: input.window.max, min: input.window.min } });
          const options = {
            duration: 0,
            ...(input.maxZoom === undefined ? {} : { maxZoom: input.maxZoom }),
            ...(input.padding === undefined ? {} : { padding: input.padding }),
          };
          if (fit === "map") {
            map.fitBounds(input.bounds, options);
          } else {
            map.raw.fitBounds(input.bounds, options);
          }

          return map.getCamera();
        });
      },
      { cases, fit },
    );

    test.info().annotations.push({ description: JSON.stringify(landed), type: "landed" });

    const tolerance = fixture.tolerance.value;
    for (const [index, { expect: camera, name }] of cases.entries()) {
      const at = landed[index];
      expect(at, name).toBeDefined();
      expect(Math.abs((at?.zoom ?? Number.NaN) - camera.zoom), `${name}: zoom`).toBeLessThanOrEqual(
        tolerance,
      );
      expect(
        Math.abs((at?.center[0] ?? Number.NaN) - camera.center[0]),
        `${name}: longitude`,
      ).toBeLessThanOrEqual(tolerance);
      expect(
        Math.abs((at?.center[1] ?? Number.NaN) - camera.center[1]),
        `${name}: latitude`,
      ).toBeLessThanOrEqual(tolerance);
      expect(at?.bearing, `${name}: bearing`).toBe(camera.bearing);
    }
  });
}
