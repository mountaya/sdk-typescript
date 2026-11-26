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
 * once by MapLibre GL JS's own fit, and each camera is held to the case's. Where the rule finds no
 * camera, a map's own fit moves nothing.
 *
 * A case whose camera holds no number is the rule's alone, which the conformance suite holds: a
 * fit flies to a camera, and there is no centre of no number to fly to, so none is fitted here.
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

/**
 * One case of the fixture: a box and what it is framed in, and the camera it lands on, or null
 * where the padding leaves the canvas no room and there is none.
 */
interface FitCase {
  readonly expect: BoundsCamera | null;
  readonly input: BoundsCameraOptions & { readonly bounds: [number, number, number, number] };
  readonly name: string;
}

/** The numbers JSON cannot carry, by the spelling the contract writes each in. */
const nonFinite: Readonly<Record<string, number>> = {
  "-Infinity": Number.NEGATIVE_INFINITY,
  Infinity: Number.POSITIVE_INFINITY,
  NaN: Number.NaN,
};

/**
 * The fixture's text as data, with every number JSON cannot carry decoded from the
 * `{ "$number": "NaN" }` the contract writes it as, before any case is read.
 */
const readFixture = (text: string): unknown =>
  JSON.parse(text, (_key, value: unknown) => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return value;
    }

    const spelled = Object.keys(value).length === 1 && "$number" in value ? value.$number : null;

    return typeof spelled === "string" && Object.hasOwn(nonFinite, spelled)
      ? nonFinite[spelled]
      : value;
  });

/** The fixture, or null where no checkout stands beside this repository. */
const fixture = existsSync(FIXTURE)
  ? // The contract's own document, whose shape `check:sdk` in `schemas` holds.
    (readFixture(readFileSync(FIXTURE, "utf8")) as {
      readonly cases: FitCase[];
      readonly tolerance: { readonly value: number };
    })
  : null;

/** Whether a camera holds a number for its zoom and for each coordinate of its centre. */
const holdsNumbers = (camera: BoundsCamera): boolean =>
  [camera.zoom, ...camera.center].every(Number.isFinite);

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

    // The cases a fit lands on a camera in, and those where the rule finds none.
    const landings = fixture.cases.filter(
      ({ expect: camera }) => camera !== null && holdsNumbers(camera),
    );
    const noCamera = fixture.cases.filter(({ expect: camera }) => camera === null);
    // MapLibre GL JS's own fit is held to the landings alone: where the padding leaves the canvas
    // no room it computes a camera of no number, and throws on it.
    const cases =
      fit === "map"
        ? [...landings, ...noCamera]
        : landings.filter(({ name }) => !GL_JS_LANDS_ELSEWHERE.includes(name));
    // The control: each case left out is named in the fixture, so none is left out by a typo.
    expect(cases.length).toBe(
      fit === "map"
        ? landings.length + noCamera.length
        : landings.length - GL_JS_LANDS_ELSEWHERE.length,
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
          const before = map.getCamera();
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

          return { after: map.getCamera(), before };
        });
      },
      { cases, fit },
    );

    test.info().annotations.push({ description: JSON.stringify(landed), type: "landed" });

    const tolerance = fixture.tolerance.value;
    for (const [index, { expect: camera, name }] of cases.entries()) {
      const moved = landed[index];
      expect(moved, name).toBeDefined();
      if (camera === null) {
        expect(moved?.after, `${name}: a fit that finds no camera moved the map`).toEqual(
          moved?.before,
        );
        continue;
      }

      const at = moved?.after;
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
