import type { Page } from "@playwright/test";

import { expect, test } from "../../pageErrors.js";
import { serveAndOpen } from "./served.js";

/**
 * A draw made while the WebGL context is lost, on a real canvas.
 *
 * As the context is lost MapLibre serializes the style it shows and empties the style on the
 * map. As the context returns it sets the serialized style again, which holds nothing drawn
 * since the loss. `MountayaMap` is held here to what it does about it: what the map was asked
 * to draw while the context was lost is on the style once the context returns, what was cleared
 * meanwhile is not, and what was drawn before the loss is drawn once.
 */

/** What the page reports once the context has returned and the map has settled. */
interface ContextLossOutcome {
  /** What `setItinerary` resolved with while the context was lost. */
  readonly itinerary: unknown;
  /** The layers of the map's own on the style, by id. */
  readonly layers: string[];
  /** The sources of the map's own on the style, by id. */
  readonly sources: string[];
}

/**
 * Builds the map, runs `before` on it, loses the context, runs the draws of a case, restores the
 * context and reports what is on the style once the map is idle.
 */
const drawAcrossContextLoss = (
  page: Page,
  scenario: "cleared meanwhile" | "drawn meanwhile",
): Promise<ContextLossOutcome | null> =>
  page.evaluate(async (which) => {
    window.swapProbe.buildWith({ center: [6.89, 45.86], style: "/styles/a.json", zoom: 11 });
    const map = window.swapProbe.map;
    if (map === undefined) {
      return null;
    }

    await map.whenReady();
    const valley: GeoJSON.LineString = {
      coordinates: [
        [6.86, 45.83],
        [6.91, 45.9],
      ],
      type: "LineString",
    };
    if (which === "cleared meanwhile") {
      map.setPreview(valley);
      map.setHighlight({ geometry: valley, properties: {}, type: "Feature" });
    }

    const canvas = map.raw.getCanvas();
    const lose = (canvas.getContext("webgl2") ?? canvas.getContext("webgl"))?.getExtension(
      "WEBGL_lose_context",
    );
    if (lose === null || lose === undefined) {
      return null;
    }

    const heard = (event: "idle" | "webglcontextlost" | "webglcontextrestored"): Promise<void> =>
      new Promise((resolve) => {
        map.raw.once(event, () => resolve());
      });

    const lost = heard("webglcontextlost");
    lose.loseContext();
    await lost;
    await new Promise((resolve) => setTimeout(resolve, 0));

    let itinerary: unknown = null;
    if (which === "drawn meanwhile") {
      map.setPreview(valley);
      itinerary = await map.setItinerary("itin");
    } else {
      map.clearPreview();
    }

    const restored = heard("webglcontextrestored");
    lose.restoreContext();
    await restored;
    await heard("idle");

    const style = map.raw.getStyle();

    return {
      itinerary,
      layers: style.layers.map((layer) => layer.id).filter((id) => id !== "background-a"),
      sources: Object.keys(style.sources).sort(),
    };
  }, scenario);

test("a preview and an itinerary asked for while the context is lost are drawn once the context returns", async ({
  page,
}) => {
  await serveAndOpen(page);

  const outcome = await drawAcrossContextLoss(page, "drawn meanwhile");

  expect(outcome?.itinerary).toEqual({ drawn: true });
  expect(outcome?.sources).toEqual(["mountaya-preview", "probe-source"]);
  expect(outcome?.layers).toEqual(expect.arrayContaining(["probe-line"]));
  expect(new Set(outcome?.layers).size).toBe(outcome?.layers.length);
});

test("a preview cleared while the context is lost stays cleared once the context returns, and a highlight drawn before the loss is drawn once", async ({
  page,
}) => {
  await serveAndOpen(page);

  const outcome = await drawAcrossContextLoss(page, "cleared meanwhile");

  expect(outcome?.sources).toEqual(["mountaya-highlight"]);
  expect(new Set(outcome?.layers).size).toBe(outcome?.layers.length);
  expect(
    await page.evaluate(() => window.swapProbe.failures.map(({ message }) => message)),
  ).toEqual([expect.stringContaining("lost its WebGL context")]);
});

test("a layer of the caller's own and a preview asked for as the context returns, before the style set again has loaded, throw nothing and are on the style once it has", async ({
  page,
}) => {
  await serveAndOpen(page);

  const outcome = await page.evaluate(async () => {
    window.swapProbe.buildWith({ center: [6.89, 45.86], style: "/styles/a.json", zoom: 11 });
    const map = window.swapProbe.map;
    if (map === undefined) {
      return null;
    }

    await map.whenReady();
    const canvas = map.raw.getCanvas();
    const lose = (canvas.getContext("webgl2") ?? canvas.getContext("webgl"))?.getExtension(
      "WEBGL_lose_context",
    );
    if (lose === null || lose === undefined) {
      return null;
    }

    const heard = (event: "idle" | "webglcontextlost"): Promise<void> =>
      new Promise((resolve) => {
        map.raw.once(event, () => resolve());
      });

    const lost = heard("webglcontextlost");
    lose.loseContext();
    await lost;
    await new Promise((resolve) => setTimeout(resolve, 0));

    // MapLibre has set the style it had again by the time it reports the return, and that
    // style loads on a later frame.
    const added = new Promise<{ message: string } | null>((resolve) => {
      map.raw.once("webglcontextrestored", () => {
        resolve(
          window.swapProbe.thrownBy((drawn) => {
            window.swapProbe.addOwnLayer({
              id: "own",
              paint: { "line-color": "#ff0000" },
              source: { data: { features: [], type: "FeatureCollection" }, type: "geojson" },
              type: "line",
            });
            drawn.setPreview({
              coordinates: [
                [6.86, 45.83],
                [6.91, 45.9],
              ],
              type: "LineString",
            });
          }),
        );
      });
    });
    lose.restoreContext();
    const thrown = await added;
    const placedInTheStep = map.raw.getLayer("own") !== undefined;
    await heard("idle");

    return {
      layers: map.raw.getStyle().layers.map((layer) => layer.id),
      placedInTheStep,
      preview: map.raw.getSource("mountaya-preview") !== undefined,
      thrown: thrown?.message ?? null,
    };
  });

  expect(outcome?.thrown).toBeNull();
  expect(outcome?.placedInTheStep).toBe(false);
  expect(outcome?.layers).toContain("own");
  expect(outcome?.preview).toBe(true);
});

test("a layer of the caller's own removed while the context is lost is off the style once the context returns, and one left alone is on it", async ({
  page,
}) => {
  await serveAndOpen(page);

  const outcome = await page.evaluate(async () => {
    window.swapProbe.buildWith({ center: [6.89, 45.86], style: "/styles/a.json", zoom: 11 });
    const map = window.swapProbe.map;
    if (map === undefined) {
      return null;
    }

    await map.whenReady();
    for (const id of ["own", "kept"]) {
      window.swapProbe.addOwnLayer({
        id,
        paint: { "line-color": "#ff0000" },
        source: { data: { features: [], type: "FeatureCollection" }, type: "geojson" },
        type: "line",
      });
    }
    const canvas = map.raw.getCanvas();
    const lose = (canvas.getContext("webgl2") ?? canvas.getContext("webgl"))?.getExtension(
      "WEBGL_lose_context",
    );
    if (lose === null || lose === undefined) {
      return null;
    }

    const heard = (event: "idle" | "webglcontextlost" | "webglcontextrestored"): Promise<void> =>
      new Promise((resolve) => {
        map.raw.once(event, () => resolve());
      });

    const lost = heard("webglcontextlost");
    lose.loseContext();
    await lost;
    await new Promise((resolve) => setTimeout(resolve, 0));

    // MapLibre holds no style while the context is lost, so there is no layer to take off yet:
    // the style it serialized at the loss holds both, and sets them again as the context returns.
    const thrown = window.swapProbe.thrownBy((drawn) => {
      drawn.removeLayer("own");
    });

    const restored = heard("webglcontextrestored");
    lose.restoreContext();
    await restored;
    await heard("idle");

    return {
      kept: map.raw.getLayer("kept") !== undefined,
      own: map.raw.getLayer("own") !== undefined,
      thrown: thrown?.message ?? null,
    };
  });

  expect(outcome).toEqual({ kept: true, own: false, thrown: null });
});
