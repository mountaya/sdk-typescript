import type { Page } from "@playwright/test";

import { expect, test } from "../../pageErrors.js";
import { BLUE_PIXEL, serveAndOpen } from "./served.js";

/**
 * What a `MountayaMap` does over a real canvas where a stand-in for the renderer can only model
 * it: a WebGL context the browser takes away and gives back, a map destroyed while calls wait on
 * its style, a geometry slot asked for before the first style has loaded, a base-map switch
 * whose document never arrives, a zoom window raised above the one in place, and a click another
 * listener took.
 *
 * Each case builds the map the way a host does and reads what MapLibre itself reports: the
 * style's layers, a rendered feature, the transform's limits, a pixel of the frame.
 */

/** How long a call may take to settle before it is read as pending, in milliseconds. */
const SETTLE_TIMEOUT_MS = 4_000;

/** A point in the valley every case here centres its map on. */
const VALLEY_CENTRE: [number, number] = [6.89, 45.86];

/** Builds the map over the blue style, centred on the valley, and waits for it to draw. */
const buildOverBlue = async (page: Page): Promise<void> => {
  await page.evaluate(async (center) => {
    window.swapProbe.buildWith({ center, style: "/styles/a.json", zoom: 11 });
    await window.swapProbe.map?.whenReady();
  }, VALLEY_CENTRE);
};

test("a map built with no bearing and no pitch faces north and looks straight down", async ({
  page,
}) => {
  await serveAndOpen(page);
  await buildOverBlue(page);

  const camera = await page.evaluate(() => {
    const map = window.swapProbe.map;

    return map === undefined
      ? null
      : { ...map.getCamera(), rawBearing: map.raw.getBearing(), rawPitch: map.raw.getPitch() };
  });

  expect(camera).toEqual({
    bearing: 0,
    center: VALLEY_CENTRE,
    pitch: 0,
    rawBearing: 0,
    rawPitch: 0,
    zoom: 11,
  });
  expect((await page.evaluate(() => window.swapProbe.sampleCenter())).pixel).toEqual(BLUE_PIXEL);
});

test("a WebGL context the browser takes away reaches the error listeners once, as an error of the family, and what the map had drawn is drawn again when the context returns", async ({
  page,
}) => {
  await serveAndOpen(page);
  await buildOverBlue(page);

  const outcome = await page.evaluate(async () => {
    const map = window.swapProbe.map;
    const canvas = map?.raw.getCanvas();
    // Held from before the loss: a lost context answers no extension.
    const lose = (canvas?.getContext("webgl2") ?? canvas?.getContext("webgl"))?.getExtension(
      "WEBGL_lose_context",
    );
    if (map === undefined || lose === null || lose === undefined) {
      return null;
    }

    const heard = (event: "idle" | "webglcontextlost" | "webglcontextrestored"): Promise<void> =>
      new Promise((resolve) => {
        map.raw.once(event, () => resolve());
      });
    const shown = () => ({
      layers: map.raw.getStyle()?.layers.map((layer) => layer.id) ?? [],
      sources: ["mountaya-highlight", "probe-source"].filter(
        (id) => map.raw.getSource(id) !== undefined,
      ),
    });

    // A point on the canvas centre and an itinerary, both drawn before the loss.
    map.setHighlight(
      { geometry: { coordinates: [6.89, 45.86], type: "Point" }, properties: {}, type: "Feature" },
      { color: "#ff0000" },
    );
    await map.setItinerary("itin");
    await heard("idle");
    const before = { ...shown(), pixel: (await window.swapProbe.sampleCenter()).pixel };

    const lost = heard("webglcontextlost");
    lose.loseContext();
    await lost;
    const failures = [...window.swapProbe.failures];
    // The browser takes no restore asked for while it still dispatches the loss.
    await new Promise((resolve) => setTimeout(resolve, 0));

    const restored = heard("webglcontextrestored");
    lose.restoreContext();
    await restored;
    await heard("idle");

    return {
      after: { ...shown(), pixel: (await window.swapProbe.sampleCenter()).pixel },
      before,
      failures,
      failuresOnceRestored: window.swapProbe.failures.length,
    };
  });

  // The itinerary's line and the stripes and warning icon of its restricted stretches, then the
  // highlight, which draws at the chrome band above every band of content.
  const drawn = {
    layers: [
      "background-a",
      "probe-line",
      "probe-line__road-access-stripe",
      "probe-line__road-access-icon",
      "mountaya-highlight-casing",
      "mountaya-highlight-line",
      "mountaya-highlight-point",
    ],
    pixel: [255, 0, 0, 255],
    sources: ["mountaya-highlight", "probe-source"],
  };
  expect(outcome).toEqual({
    after: drawn,
    before: drawn,
    failures: [
      {
        cause: "webglcontextlost",
        family: true,
        message: expect.stringContaining("The map lost its WebGL context"),
      },
    ],
    failuresOnceRestored: 1,
  });
});

test("a map destroyed while calls wait on its style settles each of them, takes every later call and leaves its container empty", async ({
  page,
}) => {
  const served = await serveAndOpen(page);
  served.hold("a");

  const outcome = await page.evaluate(async (timeout) => {
    const probe = window.swapProbe;
    probe.buildWith({ center: [6.89, 45.86], style: "/styles/a.json", zoom: 11 });
    const map = probe.map;
    if (map === undefined) {
      return null;
    }

    const settles = (promise: Promise<unknown>): Promise<string> =>
      Promise.race([
        promise.then(
          (value) => `fulfilled ${JSON.stringify(value)}`,
          (error: unknown) => `rejected ${String(error)}`,
        ),
        new Promise<string>((resolve) => setTimeout(() => resolve("pending"), timeout)),
      ]);

    // Each of the three waits on the style the page has not been answered yet.
    const waiting = [map.whenReady(), map.setItinerary("itin"), map.setTerrain("b")].map(settles);
    for (let turn = 0; turn < 20; turn += 1) {
      await Promise.resolve();
    }

    const canvasesBefore = document.querySelectorAll("#map canvas").length;
    map.destroy();
    const settled = await Promise.all(waiting);

    const later = await Promise.all(
      [
        map.setTerrain("b"),
        map.setStyle("/styles/b.json"),
        map.setItinerary("itin"),
        map.whenReady(),
      ].map(settles),
    );
    const threw = probe.thrownBy((destroyed) => {
      destroyed.setHighlight({
        geometry: { coordinates: [6.89, 45.86], type: "Point" },
        properties: {},
        type: "Feature",
      });
      destroyed.setConstraints({ maxBounds: [6, 45, 7, 46], zoom: { max: 12, min: 4 } });
      destroyed.fitBounds([6, 45, 7, 46]);
      destroyed.jumpTo({ zoom: 3 });
      destroyed.clearItinerary();
      destroyed.destroy();
    });

    return {
      camera: map.getCamera(),
      canvasesAfter: document.querySelectorAll("#map canvas").length,
      canvasesBefore,
      features: map.featuresAt([10, 10]),
      later,
      projected: map.project([6.89, 45.86]).map((value) => String(value)),
      settled,
      threw,
    };
  }, SETTLE_TIMEOUT_MS);

  expect(outcome).toEqual({
    camera: { bearing: 0, center: VALLEY_CENTRE, pitch: 0, zoom: 11 },
    canvasesAfter: 0,
    canvasesBefore: 1,
    features: [],
    later: [
      "fulfilled undefined",
      "fulfilled undefined",
      'fulfilled {"drawn":false}',
      "fulfilled undefined",
    ],
    projected: ["NaN", "NaN"],
    settled: ["fulfilled undefined", 'fulfilled {"drawn":false}', "fulfilled undefined"],
    threw: null,
  });

  // The style the map was built with lands on a renderer that is gone, and nothing reports it.
  const askedAtDestroy = served.asked.length;
  served.release("a");
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.swapProbe.heard)).toEqual([]);
  expect(served.asked.length).toBe(askedAtDestroy);
});

test("a preview, a highlight and an emphasis asked for in the step the map is built in draw once its first style loads, a point among them", async ({
  page,
}) => {
  const served = await serveAndOpen(page);
  served.hold("a");

  const asked = await page.evaluate(() => {
    const probe = window.swapProbe;
    probe.buildWith({ center: [6.89, 45.86], style: "/styles/a.json", zoom: 11 });

    return {
      loaded: probe.map?.raw.isStyleLoaded() === true,
      threw: probe.thrownBy((map) => {
        map.setPreview({
          coordinates: [
            [6.86, 45.83],
            [6.91, 45.9],
          ],
          type: "LineString",
        });
        map.setHighlight(
          {
            geometry: { coordinates: [6.89, 45.86], type: "Point" },
            properties: {},
            type: "Feature",
          },
          { color: "#ff0000" },
        );
        map.setEmphasis({
          geometry: {
            coordinates: [
              [6.86, 45.9],
              [6.91, 45.83],
            ],
            type: "LineString",
          },
          properties: {},
          type: "Feature",
        });
        map.editHighlight({ color: "#ff0000" });
      }),
    };
  });

  expect(asked).toEqual({ loaded: false, threw: null });

  served.release("a");
  await page.waitForFunction(() => window.swapProbe.heard.includes("styleload"));

  const drawn = await page.evaluate(async () => {
    const map = window.swapProbe.map;
    if (map === undefined) {
      return null;
    }

    // The highlight is drawn off its source's data, which the renderer's worker tiles.
    await new Promise<void>((resolve) => {
      if (map.raw.loaded()) {
        resolve();
      } else {
        map.raw.once("idle", () => resolve());
      }
    });

    return {
      heard: window.swapProbe.heard,
      sample: await window.swapProbe.sampleCenter(),
      sources: ["mountaya-preview", "mountaya-highlight", "mountaya-emphasis"].filter(
        (id) => map.raw.getSource(id) !== undefined,
      ),
    };
  });

  expect(drawn?.heard).toEqual(["styleload"]);
  expect(drawn?.sources).toEqual(["mountaya-preview", "mountaya-highlight", "mountaya-emphasis"]);
  // The point sits on the canvas's centre: a highlight drawn as lines alone leaves the blue there.
  expect(drawn?.sample.pixel).not.toEqual(BLUE_PIXEL);
});

test("a base-map switch whose document cannot be fetched is reported, leaves the base map and what is drawn on it answering, and is asked of the renderer again", async ({
  page,
}) => {
  const served = await serveAndOpen(page);

  await page.evaluate(async () => {
    window.swapProbe.buildOnManifest();
    await window.swapProbe.map?.whenReady();
  });
  // The terrain is named from the moment the manifest answers, and shown once its style loads.
  await page.waitForFunction(
    () =>
      window.swapProbe.heard.includes("styleload") &&
      window.swapProbe.map?.raw.getStyle()?.layers.some((layer) => layer.id === "background-a"),
  );

  served.fail("b");
  const failed = await page.evaluate(async (timeout) => {
    const probe = window.swapProbe;
    const map = probe.map;
    if (map === undefined) {
      return null;
    }

    probe.addOwnLayer({
      id: "own",
      paint: { "line-color": "#ff0000", "line-width": 8 },
      source: {
        data: {
          geometry: {
            coordinates: [
              [6.86, 45.86],
              [6.92, 45.86],
            ],
            type: "LineString",
          },
          properties: {},
          type: "Feature",
        },
        type: "geojson",
      },
      type: "line",
    });
    await new Promise<void>((resolve) => {
      map.raw.once("idle", () => resolve());
    });
    const hitBefore = map.featuresAt(map.project([6.89, 45.86])).length;

    const settled = await Promise.race([
      map.setTerrain("b").then(
        () => "fulfilled",
        (error: unknown) => `rejected ${String(error)}`,
      ),
      new Promise<string>((resolve) => setTimeout(() => resolve("pending"), timeout)),
    ]);

    return {
      errors: probe.failures.length,
      hitAfter: map.featuresAt(map.project([6.89, 45.86])).length,
      hitBefore,
      layers: map.raw.getStyle()?.layers.map((layer) => layer.id) ?? [],
      settled,
      terrain: map.getTerrain(),
    };
  }, SETTLE_TIMEOUT_MS);

  expect(failed).toEqual({
    errors: 1,
    hitAfter: 1,
    hitBefore: 1,
    layers: ["background-a", "own"],
    settled: "fulfilled",
    terrain: "a",
  });

  served.release("b");
  const again = await page.evaluate(async () => {
    const map = window.swapProbe.map;
    await map?.setTerrain("b");

    return {
      layers: map?.raw.getStyle()?.layers.map((layer) => layer.id) ?? [],
      terrain: map?.getTerrain() ?? null,
    };
  });

  // The layer of the caller's own goes with the switch that lands, as every switch carries one.
  expect(again).toEqual({ layers: ["background-b", "own"], terrain: "b" });
});

test("a zoom window raised above the one in place is the transform's window, and a window the map cannot hold builds nothing", async ({
  page,
}) => {
  await serveAndOpen(page);
  await buildOverBlue(page);

  const raised = await page.evaluate(() => {
    const probe = window.swapProbe;
    const zoomWindow = (): [number, number] => [
      probe.map?.raw.getMinZoom() ?? Number.NaN,
      probe.map?.raw.getMaxZoom() ?? Number.NaN,
    ];

    const low = probe.thrownBy((map) => map.setConstraints({ zoom: { max: 8, min: 5 } }));
    const lowWindow = zoomWindow();
    const high = probe.thrownBy((map) => map.setConstraints({ zoom: { max: 14, min: 10 } }));
    const highWindow = zoomWindow();
    const inverted = probe.thrownBy((map) => map.setConstraints({ zoom: { max: 4, min: 9 } }));

    return {
      high,
      highWindow,
      inverted: inverted === null ? null : { family: inverted.family },
      keptWindow: zoomWindow(),
      low,
      lowWindow,
      zoom: probe.map?.raw.getZoom(),
    };
  });

  expect(raised).toEqual({
    high: null,
    highWindow: [10, 14],
    inverted: { family: true },
    keptWindow: [10, 14],
    low: null,
    lowWindow: [5, 8],
    zoom: 10,
  });

  const refused = await page.evaluate(() => {
    const probe = window.swapProbe;
    probe.map?.destroy();
    const failure = probe.buildWith({
      constraints: { zoom: { max: 4, min: 9 } },
      style: "/styles/a.json",
    });

    return {
      canvases: document.querySelectorAll("#map canvas").length,
      family: failure?.family ?? null,
    };
  });

  expect(refused).toEqual({ canvases: 0, family: true });
});

test("a click another listener of the renderer took is reported to no click listener of the map, and one nobody took is reported once", async ({
  page,
}) => {
  await serveAndOpen(page);
  await buildOverBlue(page);

  await page.evaluate(() => {
    const map = window.swapProbe.map;
    if (map === undefined) {
      return;
    }

    map.on("click", ({ point }) => window.swapProbe.heard.push(`click ${point.join(",")}`));
    map.on("contextmenu", () => window.swapProbe.heard.push("contextmenu"));
    // Attached after the map's own listener, as an edit engine's is: it takes the gestures of
    // the canvas's left half.
    const take = (event: { point: { x: number }; preventDefault: () => void }): void => {
      if (event.point.x < map.raw.getCanvas().clientWidth / 2) {
        event.preventDefault();
      }
    };
    map.raw.on("click", take);
    map.raw.on("contextmenu", take);
  });

  const box = await page.locator("#map canvas").boundingBox();
  if (box === null) {
    throw new Error("the map drew no canvas to click on");
  }

  const left = { x: Math.round(box.width / 4), y: Math.round(box.height / 2) };
  const right = { x: Math.round((box.width * 3) / 4), y: Math.round(box.height / 2) };

  await page.mouse.click(box.x + left.x, box.y + left.y);
  await page.mouse.click(box.x + left.x, box.y + left.y, { button: "right" });
  await page.mouse.click(box.x + right.x, box.y + right.y);
  await page.mouse.click(box.x + right.x, box.y + right.y, { button: "right" });
  await page.waitForFunction(() => window.swapProbe.heard.includes("contextmenu"));

  expect(await page.evaluate(() => window.swapProbe.heard)).toEqual([
    "styleload",
    `click ${right.x},${right.y}`,
    "contextmenu",
  ]);
});
