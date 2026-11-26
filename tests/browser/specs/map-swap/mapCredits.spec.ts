import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { StyleSpecification } from "maplibre-gl";

import { harnessUrl } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";
import { serveAndOpen } from "./served.js";

/**
 * What MapLibre GL JS's credit line shows on a map built here, held to the credits the contract
 * states.
 *
 * The contract's `map.style.attribution` states what a map credits, case by case, and the
 * conformance suite holds the credit list of `style/rules/attribution.ts` to those cases. A map
 * built here does not write its credits: it hands MapLibre's own control the Mountaya credit, and
 * the control reads every other credit off the sources the style draws. So each case is drawn
 * here, its sources as the style's, a layer drawing each source the case draws, and the credits
 * the control shows are held to the case's, by the text each shows. A source the case names by
 * its TileJSON's address is named by an address of the page, which answers that TileJSON.
 */

/** This repository's root, from this spec's directory. */
const REPOSITORY_ROOT = join(import.meta.dirname, "..", "..", "..", "..");

/** The contract's fixture, in the checkout beside this repository. */
const FIXTURE = join(
  REPOSITORY_ROOT,
  "..",
  "schemas",
  "sdk",
  "fixtures",
  "map",
  "style-attribution.json",
);

/** A source of a case, as the fixture states it. */
interface CreditedSource {
  readonly attribution?: string | null;
  readonly drawn: boolean;
  readonly id: string;
  /** The TileJSON the address the style names the source by answers, where it names one. */
  readonly tileJson?: { readonly attribution?: string | null };
}

/** One case of the fixture: the style's sources, and the credits shown. */
interface CreditCase {
  readonly expect: readonly string[];
  readonly input: { readonly sources: readonly CreditedSource[] };
  readonly name: string;
}

/** The fixture's cases, or none where no checkout stands beside this repository. */
const cases: readonly CreditCase[] = existsSync(FIXTURE)
  ? (JSON.parse(readFileSync(FIXTURE, "utf8")) as { cases: CreditCase[] }).cases
  : [];

/** The path a source named by its TileJSON's address is answered under, on the page's origin. */
const TILEJSON_PATH = "/tilejson/";

/** The address every TileJSON of a case, and every tile one names, is answered under. */
const TILEJSON_ADDRESS = new URL(TILEJSON_PATH, harnessUrl("map-swap")).href;

/** The TileJSON a source's address answers: the case's, naming tiles the page answers empty. */
const tileJsonOf = (id: string, stated: NonNullable<CreditedSource["tileJson"]>) => ({
  ...stated,
  tilejson: "3.0.0",
  tiles: [`${TILEJSON_ADDRESS}${id}/{z}/{x}/{y}`],
});

/** The source-layer a source named by its TileJSON is drawn from: its tiles are answered empty. */
const TILEJSON_SOURCE_LAYER = "points";

/**
 * A style drawing a case's sources, under a layer where the case draws it: each as one point, or,
 * where the case names it by its TileJSON's address, as the vector source that address answers.
 */
const styleOf = (sources: readonly CreditedSource[]): StyleSpecification => ({
  layers: [
    { id: "background", paint: { "background-color": "#fff" }, type: "background" },
    ...sources
      .filter(({ drawn }) => drawn)
      .map(({ id, tileJson }) => ({
        id: `${id}-circle`,
        source: id,
        type: "circle" as const,
        ...(tileJson === undefined ? {} : { "source-layer": TILEJSON_SOURCE_LAYER }),
      })),
  ],
  sources: Object.fromEntries(
    sources.map(({ attribution, id, tileJson }) => [
      id,
      tileJson === undefined
        ? {
            data: {
              features: [
                {
                  geometry: { coordinates: [6.86, 45.83], type: "Point" },
                  properties: {},
                  type: "Feature",
                },
              ],
              type: "FeatureCollection",
            },
            type: "geojson",
            ...(typeof attribution === "string" ? { attribution } : {}),
          }
        : { type: "vector", url: `${TILEJSON_ADDRESS}${id}.json` },
    ]),
  ),
  version: 8,
});

test("the contract's credits fixture is beside this repository", () => {
  // Tolerated where a checkout of the contract is missing, and refused in CI, as the conformance
  // suite treats one.
  expect(cases.length > 0 || process.env.CI !== "true", FIXTURE).toBe(true);
});

for (const { expect: credits, input, name } of cases) {
  test(`the credit line shows what the contract states: ${name}`, async ({ page }) => {
    // Each TileJSON the case states, under the address its source is named by, and the tiles it
    // names, answered empty.
    const tileJsons = new Map<string, ReturnType<typeof tileJsonOf>>(
      input.sources.flatMap(({ id, tileJson }) =>
        tileJson === undefined ? [] : [[`${TILEJSON_PATH}${id}.json`, tileJsonOf(id, tileJson)]],
      ),
    );
    await page.route(
      (url) => url.pathname.startsWith(TILEJSON_PATH),
      async (route) => {
        const tileJson = tileJsons.get(new URL(route.request().url()).pathname);
        await (tileJson === undefined
          ? route.fulfill({ body: "", status: 204 })
          : route.fulfill({ json: tileJson }));
      },
    );
    await serveAndOpen(page);

    const shown = await page.evaluate(
      async ({ credits: stated, styleText }) => {
        // Handed over as text: a style's type is deeper than the page's arguments are typed to.
        const style: StyleSpecification = JSON.parse(styleText);
        const failure = window.swapProbe.buildWith({
          center: [6.86, 45.83],
          ownCredits: true,
          style,
          zoom: 12,
        });
        const map = window.swapProbe.map;
        if (failure !== null || map === undefined) {
          throw new Error(`no map is built: ${failure?.message ?? ""}`);
        }

        await new Promise<void>((resolve) => {
          map.raw.once("idle", () => resolve());
        });

        // A credit is markup the control shows as text, so each credit is read the same way.
        const textOf = (markup: string): string => {
          const template = document.createElement("template");
          template.innerHTML = markup;

          return template.content.textContent ?? "";
        };
        const line = map.raw.getContainer().querySelector(".maplibregl-ctrl-attrib-inner");

        return {
          shown: (line?.textContent ?? "").split(" | ").filter((credit) => credit !== ""),
          stated: stated.map(textOf),
        };
      },
      { credits, styleText: JSON.stringify(styleOf(input.sources)) },
    );

    // The control orders credits by length, so the two are compared as sets of texts.
    expect([...shown.shown].sort()).toEqual([...shown.stated].sort());
  });
}
