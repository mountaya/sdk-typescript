import type { Page } from "@playwright/test";
import type { StyleSpecification } from "maplibre-gl";

import { harnessUrl, openHarness } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";

/**
 * A base-map switch on a real canvas, where MapLibre decides what a stand-in can only model.
 *
 * MapLibre applies a switch as a diff against the style on the map. A diff that holds no
 * operation fires nothing, a document still on its way is dropped as another is asked for, and
 * the style before a switch stays whole while the next document is fetched. `MountayaMap` is
 * held here to what it does with each: a switch to the document shown resolves, the later of
 * two base-map requests stands, what is cleared while a document is fetched leaves the map at
 * once, and `setItinerary` with `fit` frames a real camera.
 *
 * A style takes a layer from the moment its document has parsed, while `isStyleLoaded()` answers
 * false for as long as a tile is in flight. The cases on a layer of the caller's own hold
 * `addLayer` to the first of the two: a style whose tiles the spec holds back takes the layer in
 * the step of the call.
 */

// The harness page Vite serves; the webServer in the config boots it.
const HARNESS_URL = harnessUrl("map-swap");

/** How long a call may take to settle before it is read as pending, in milliseconds. */
const SETTLE_TIMEOUT_MS = 4_000;

/** How long the spec holds every tile of the slow source, in milliseconds. */
const TILE_DELAY_MS = 2_500;

/** A style of one background layer, named so the map says which document it shows. */
const styleOf = (id: string, color: string) => ({
  layers: [{ id, paint: { "background-color": color }, type: "background" }],
  sources: {},
  version: 8,
});

/**
 * A style over one raster source whose tiles the spec holds back, so the style reports unloaded
 * after its `style.load`, as any base map does while its tiles are still loading.
 */
const slowStyle = {
  layers: [
    { id: "background-slow", paint: { "background-color": "rgb(0, 0, 255)" }, type: "background" },
    { id: "slow-raster", source: "slow", type: "raster" },
  ],
  sources: {
    slow: { tileSize: 256, tiles: [`${HARNESS_URL}slow/{z}/{x}/{y}.png`], type: "raster" },
  },
  version: 8,
};

const styleDocuments: Record<string, unknown> = {
  a: styleOf("background-a", "rgb(0, 0, 255)"),
  b: styleOf("background-b", "rgb(0, 160, 0)"),
};

/** A one-pixel PNG, which is every tile of the slow source. */
const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

/** A layer of the caller's own, over a source it states inline. */
const ownLayer = {
  id: "own",
  paint: { "line-color": "#ff0000" },
  source: {
    data: {
      features: [
        {
          geometry: {
            coordinates: [
              [6.86, 45.83],
              [6.91, 45.9],
            ],
            type: "LineString",
          },
          properties: {},
          type: "Feature",
        },
      ],
      type: "FeatureCollection",
    },
    type: "geojson",
  },
  type: "line",
};

const terrain = (slug: string) => ({
  id: `terrain-${slug}`,
  locales: {},
  slug,
  variants: {
    dark: { style: { url: `${HARNESS_URL}styles/${slug}.json` }, tiles: {} },
    light: { style: { url: `${HARNESS_URL}styles/${slug}.json` }, tiles: {} },
  },
});

const layersManifest = {
  data: { itineraries: null, overlays: [], terrains: [terrain("a"), terrain("b")], zones: null },
};

/** A specification of one vector source, whose tiles the spec answers empty. */
const lineSpecification = {
  sources: [
    {
      id: "probe-source",
      layers: [
        {
          id: "probe-line",
          key: "lines",
          layout: null,
          paint: null,
          source: "probe-source",
          source_layer: "itinerary_lines",
          type: "line",
          zoom_max: 22,
          zoom_min: 0,
        },
      ],
      tiles: [`${HARNESS_URL}tiles/probe/{z}/{x}/{y}`],
      type: "vector",
      zoom_max: 14,
      zoom_min: 0,
    },
  ],
};

/** The itinerary the client reads for a fit: one segment across a valley. */
const valleyItinerary = {
  data: {
    id: "itin",
    segments: [
      {
        geojson: {
          coordinates: [
            [6.86, 45.83],
            [6.91, 45.9],
          ],
          type: "LineString",
        },
        position: 0,
      },
    ],
  },
};

/** The documents the spec holds back, each released by name. */
interface Holds {
  hold: (name: string) => void;
  release: (name: string) => void;
}

/** Serves everything the page asks for, and holds the style documents a case named. */
const serve = async (page: Page): Promise<Holds> => {
  const held = new Map<string, { promise: Promise<void>; release: () => void }>();

  await page.route("**/styles/*.json", async (route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop()?.replace(".json", "");
    await held.get(name ?? "")?.promise;
    await route.fulfill({ json: styleDocuments[name ?? ""] ?? styleDocuments.a });
  });
  await page.route("**/styles/missing.json", (route) => route.fulfill({ body: "no", status: 404 }));
  await page.route("**/slow/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, TILE_DELAY_MS));
    // The page may be gone by the time a held tile is answered.
    await route.fulfill({ body: pixel, contentType: "image/png" }).catch(() => {});
  });
  await page.route("**/tiles/v1/tile-layers**", (route) => route.fulfill({ json: layersManifest }));
  await page.route("**/tiles/probe/**", (route) => route.fulfill({ body: "", status: 204 }));
  await page.route("**/tiles/v1/itineraries/*/specification**", (route) =>
    route.fulfill({ json: { data: lineSpecification } }),
  );
  await page.route("**/api/v1/itineraries/*", (route) => route.fulfill({ json: valleyItinerary }));

  return {
    hold: (name) => {
      let release = (): void => {};
      const promise = new Promise<void>((resolve) => {
        release = resolve;
      });
      held.set(name, { promise, release });
    },
    release: (name) => {
      held.get(name)?.release();
      held.delete(name);
    },
  };
};

const open = async (page: Page): Promise<void> => {
  await openHarness(page, "map-swap");
};

/** The layers of the style on the map and the terrain the facade names. */
const shown = (page: Page) =>
  page.evaluate(() => ({
    layers: window.swapProbe.map?.raw.getStyle()?.layers.map((layer) => layer.id) ?? [],
    terrain: window.swapProbe.map?.getTerrain() ?? null,
  }));

test("a switch to the document already on the map resolves, and the map still takes what is asked of it", async ({
  page,
}) => {
  await serve(page);
  await open(page);
  await page.evaluate((style) => window.swapProbe.build(style as never), styleDocuments.a);

  const outcome = await page.evaluate(async (timeout) => {
    const map = window.swapProbe.map;
    if (map === undefined) {
      return null;
    }

    const settles = (promise: Promise<unknown>): Promise<string> =>
      Promise.race([
        promise.then(
          () => "fulfilled",
          (error: unknown) => `rejected: ${String(error)}`,
        ),
        new Promise<string>((resolve) => setTimeout(() => resolve("pending"), timeout)),
      ]);

    const first = await settles(map.setStyle("/styles/a.json"));
    const second = await settles(map.setStyle("/styles/a.json"));
    map.setHighlight({
      geometry: { coordinates: [6.86, 45.83], type: "Point" },
      properties: {},
      type: "Feature",
    });
    await new Promise((resolve) => setTimeout(resolve, 300));

    return {
      first,
      highlightDrawn: map.raw.getSource("mountaya-highlight") !== undefined,
      marker: map.raw.getSource("mountaya-swap") !== undefined,
      second,
    };
  }, SETTLE_TIMEOUT_MS);

  expect(outcome).toEqual({
    first: "fulfilled",
    highlightDrawn: true,
    marker: false,
    second: "fulfilled",
  });
});

test("a transformStyle that carries every source over reads no marker of the map's, and a switch to the document shown resolves under it", async ({
  page,
}) => {
  await serve(page);
  await open(page);
  await page.evaluate((style) => window.swapProbe.build(style as never), styleDocuments.a);

  const outcome = await page.evaluate(async (timeout) => {
    const map = window.swapProbe.map;
    if (map === undefined) {
      return null;
    }

    const settles = (promise: Promise<unknown>): Promise<string> =>
      Promise.race([
        promise.then(
          () => "fulfilled",
          (error: unknown) => `rejected: ${String(error)}`,
        ),
        new Promise<string>((resolve) => setTimeout(() => resolve("pending"), timeout)),
      ]);

    // The sources the hook reads on the style before, each time MapLibre calls it.
    const read: string[][] = [];
    const transformStyle = (
      previous: StyleSpecification | undefined,
      next: StyleSpecification,
    ): StyleSpecification => {
      read.push(Object.keys(previous?.sources ?? {}).sort());

      return { ...next, sources: { ...previous?.sources, ...next.sources } };
    };

    map.raw.addSource("mine", {
      data: { features: [], type: "FeatureCollection" },
      type: "geojson",
    });
    const first = await settles(map.setStyle("/styles/b.json", { transformStyle }));
    const second = await settles(map.setStyle("/styles/b.json", { transformStyle }));

    return { first, read, second, sources: Object.keys(map.raw.getStyle().sources).sort() };
  }, SETTLE_TIMEOUT_MS);

  expect(outcome).toEqual({
    first: "fulfilled",
    read: [["mine"], ["mine"]],
    second: "fulfilled",
    sources: ["mine"],
  });
});

test("a switch from a style that never loaded resolves on the style asked for", async ({
  page,
}) => {
  await serve(page);
  await open(page);
  await page.evaluate(() => window.swapProbe.buildNow("/styles/missing.json"));
  await page.waitForFunction(() =>
    window.swapProbe.heard.some((entry) => entry.startsWith("error")),
  );

  const outcome = await page.evaluate(
    (timeout) =>
      Promise.race([
        (window.swapProbe.map?.setStyle("/styles/b.json") ?? Promise.resolve()).then(
          () => "fulfilled",
          (error: unknown) => `rejected: ${String(error)}`,
        ),
        new Promise<string>((resolve) => setTimeout(() => resolve("pending"), timeout)),
      ]),
    SETTLE_TIMEOUT_MS,
  );

  expect(outcome).toBe("fulfilled");
  expect((await shown(page)).layers).toEqual(["background-b"]);
});

test("the terrain still shown, asked for after a switch was given up on, keeps the slow document off the map", async ({
  page,
}) => {
  const holds = await serve(page);
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/styles/")) {
      asked.push(request.url().split("/").pop() ?? "");
    }
  });
  await open(page);
  await page.evaluate(() => window.swapProbe.buildOnManifest());
  await page.waitForFunction(() => window.swapProbe.map?.getTerrain() === "a");
  await page.waitForFunction(
    () => window.swapProbe.map?.raw.getStyle()?.layers[0]?.id === "background-a",
  );

  holds.hold("b");
  const givenUp = await page.evaluate(async (timeout) => {
    const map = window.swapProbe.map;
    if (map === undefined) {
      return null;
    }

    const switching = map.setTerrain("b").then(
      () => "fulfilled",
      (error: unknown) => `rejected: ${String(error)}`,
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    // The map reports an error of its own and settles while the document is on its way.
    map.raw.fire("error", { error: new Error("a tile of the style still shown failed") });
    map.raw.jumpTo({ center: [6.8905, 45.8605] });

    return Promise.race([
      switching,
      new Promise<string>((resolve) => setTimeout(() => resolve("pending"), timeout)),
    ]);
  }, SETTLE_TIMEOUT_MS);
  expect(givenUp).toBe("fulfilled");
  expect((await shown(page)).terrain).toBe("a");

  await page.evaluate(() => window.swapProbe.map?.setTerrain("a"));
  expect(asked).toEqual(["a.json", "b.json", "a.json"]);

  holds.release("b");
  await page.waitForTimeout(1_500);
  expect(await shown(page)).toEqual({ layers: ["background-a"], terrain: "a" });
});

test("a slot cleared while the next document is fetched leaves the base map still shown at once", async ({
  page,
}) => {
  const holds = await serve(page);
  await open(page);
  await page.evaluate((style) => window.swapProbe.build(style as never), styleDocuments.a);

  holds.hold("b");
  const during = await page.evaluate(async (specification) => {
    const map = window.swapProbe.map;
    if (map === undefined) {
      return null;
    }

    await map.setSpecification("probe", specification as never);
    const drawn = map.raw.getLayer("probe-line") !== undefined;
    void map.setStyle("/styles/b.json");
    await new Promise((resolve) => setTimeout(resolve, 300));
    map.removeSpecification("probe");

    return {
      drawn,
      layerAfterClear: map.raw.getLayer("probe-line") !== undefined,
      sourceAfterClear: map.raw.getSource("probe-source") !== undefined,
    };
  }, lineSpecification);
  expect(during).toEqual({ drawn: true, layerAfterClear: false, sourceAfterClear: false });

  holds.release("b");
  await page.waitForFunction(
    () => window.swapProbe.map?.raw.getStyle()?.layers[0]?.id === "background-b",
  );
  expect((await shown(page)).layers).toEqual(["background-b"]);
});

test("setItinerary with fit draws the itinerary and frames it, with one read of each", async ({
  page,
}) => {
  await serve(page);
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/itineraries/")) {
      asked.push(new URL(request.url()).pathname);
    }
  });
  await open(page);
  await page.evaluate((style) => window.swapProbe.build(style as never), styleDocuments.a);

  const outcome = await page.evaluate(async () => {
    const map = window.swapProbe.map;
    if (map === undefined) {
      return null;
    }

    const answer = await map.setItinerary("itin", {
      fit: { duration: 0, maxZoom: 15, padding: 48 },
    });
    const { center, zoom } = map.getCamera();

    return {
      center,
      drawn: answer.drawn,
      layer: map.raw.getLayer("probe-line") !== undefined,
      zoom,
    };
  });

  expect(outcome?.drawn).toBe(true);
  expect(outcome?.layer).toBe(true);
  expect(Math.abs((outcome?.center[0] ?? 0) - 6.885)).toBeLessThan(0.01);
  expect(Math.abs((outcome?.center[1] ?? 0) - 45.865)).toBeLessThan(0.01);
  expect(outcome?.zoom).toBeGreaterThan(10);
  expect(outcome?.zoom).toBeLessThanOrEqual(15);
  expect(asked).toEqual(["/tiles/v1/itineraries/itin/specification", "/api/v1/itineraries/itin"]);
});

test("a layer of the caller's own added before the first style has loaded is on the style as styleload is heard", async ({
  page,
}) => {
  await serve(page);
  await open(page);

  const outcome = await page.evaluate(
    ({ layer, style }) =>
      new Promise((resolve) => {
        const probe = window.swapProbe;
        probe.buildNow(style as never);
        const map = probe.map;
        if (map === undefined) {
          resolve(null);

          return;
        }

        let threw = "no";
        try {
          probe.addOwnLayer(layer as never);
        } catch (error) {
          threw = String(error);
        }

        const placedInTheStep = map.raw.getLayer("own") !== undefined;
        let first = true;
        map.on("styleload", () => {
          if (first) {
            first = false;
            resolve({
              placedAtStyleLoad: map.raw.getLayer("own") !== undefined,
              placedInTheStep,
              threw,
            });
          }
        });
      }),
    { layer: ownLayer, style: slowStyle },
  );

  expect(outcome).toEqual({ placedAtStyleLoad: true, placedInTheStep: false, threw: "no" });
});

test("a layer of the caller's own added from work the event engine releases ahead of styleload, after a source of the caller's own, is on the style in that step", async ({
  page,
}) => {
  await serve(page);
  await open(page);

  const outcome = await page.evaluate(
    (style) =>
      new Promise((resolve) => {
        const probe = window.swapProbe;
        probe.buildNow(style as never);
        const map = probe.map;
        if (map === undefined) {
          resolve(null);

          return;
        }

        // A style of no source reports loaded on the `styledata` MapLibre fires as it parses,
        // ahead of `style.load`, and the engine releases the work on that reading.
        map.events.afterStyleLoad(() => {
          const heardStyleLoad = probe.heard.includes("styleload");
          const loadedBefore = map.raw.isStyleLoaded();
          map.raw.addSource("mine", {
            data: { features: [], type: "FeatureCollection" },
            type: "geojson",
          });
          const loadedAfterSource = map.raw.isStyleLoaded();
          probe.addOwnLayer({ id: "mine-line", source: "mine", type: "line" });
          resolve({
            heardStyleLoad,
            loadedAfterSource,
            loadedBefore,
            placedInTheStep: map.raw.getLayer("mine-line") !== undefined,
          });
        });
      }),
    styleDocuments.a,
  );

  expect(outcome).toEqual({
    heardStyleLoad: false,
    loadedAfterSource: false,
    loadedBefore: true,
    placedInTheStep: true,
  });
});

test("a layer of the caller's own added from the first styleload handler, while tiles still load, is on the style in that step", async ({
  page,
}) => {
  await serve(page);
  await open(page);

  const outcome = await page.evaluate(
    ({ layer, style }) =>
      new Promise((resolve) => {
        const probe = window.swapProbe;
        probe.buildNow(style as never);
        const map = probe.map;
        if (map === undefined) {
          resolve(null);

          return;
        }

        let first = true;
        map.on("styleload", () => {
          if (first) {
            first = false;
            const loaded = map.raw.isStyleLoaded();
            probe.addOwnLayer(layer as never);
            resolve({ loaded, placedInTheStep: map.raw.getLayer("own") !== undefined });
          }
        });
      }),
    { layer: ownLayer, style: slowStyle },
  );

  expect(outcome).toEqual({ loaded: false, placedInTheStep: true });
});

test("a layer of the caller's own added after style.load, with nothing of the map's waited on, is on the style in that step", async ({
  page,
}) => {
  await serve(page);
  await open(page);

  const outcome = await page.evaluate(
    ({ layer, style }) =>
      new Promise((resolve) => {
        const probe = window.swapProbe;
        probe.buildNow(style as never);
        const map = probe.map;
        if (map === undefined) {
          resolve(null);

          return;
        }

        // MapLibre's own event, so nothing of the facade's waits on the style before the add.
        map.raw.once("style.load", () => {
          setTimeout(() => {
            const loaded = map.raw.isStyleLoaded();
            probe.addOwnLayer(layer as never);
            resolve({ loaded, placedInTheStep: map.raw.getLayer("own") !== undefined });
          }, 50);
        });
      }),
    { layer: ownLayer, style: slowStyle },
  );

  expect(outcome).toEqual({ loaded: false, placedInTheStep: true });
});

test("a preview, a highlight and a named specification asked for after style.load, with nothing of the map's waited on and tiles in flight, are on the style in that step", async ({
  page,
}) => {
  await serve(page);
  await open(page);

  const outcome = await page.evaluate(
    ({ specification, style }) =>
      new Promise((resolve) => {
        const probe = window.swapProbe;
        probe.buildNow(style as never);
        const map = probe.map;
        if (map === undefined) {
          resolve(null);

          return;
        }

        // MapLibre's own event, so nothing of the facade's waits on the style before the draws.
        map.raw.once("style.load", () => {
          setTimeout(() => {
            const loaded = map.raw.isStyleLoaded();
            map.setPreview({
              coordinates: [
                [6.86, 45.83],
                [6.91, 45.9],
              ],
              type: "LineString",
            });
            map.setHighlight({
              geometry: { coordinates: [6.86, 45.83], type: "Point" },
              properties: {},
              type: "Feature",
            });
            void map.setSpecification("held", specification as never);
            // The mount of a slot resumes a microtask after it is asked for.
            void Promise.resolve()
              .then(() => Promise.resolve())
              .then(() => {
                resolve({
                  highlight: map.raw.getSource("mountaya-highlight") !== undefined,
                  loaded,
                  preview: map.raw.getSource("mountaya-preview") !== undefined,
                  specification: map.raw.getSource("probe-source") !== undefined,
                });
              });
          }, 50);
        });
      }),
    { specification: lineSpecification, style: slowStyle },
  );

  expect(outcome).toEqual({ highlight: true, loaded: false, preview: true, specification: true });
});

test("a layer over a source of the caller's own, added while a switch fetches and tiles are in flight, is on the style still shown and reports nothing as the document lands", async ({
  page,
}) => {
  const holds = await serve(page);
  await open(page);
  await page.evaluate((style) => window.swapProbe.build(style as never), slowStyle);

  holds.hold("b");
  const during = await page.evaluate(async () => {
    const probe = window.swapProbe;
    const map = probe.map;
    if (map === undefined) {
      return null;
    }

    probe.heard.length = 0;
    void map.setStyle("/styles/b.json").then(
      () => probe.heard.push("switch: fulfilled"),
      (error: unknown) => probe.heard.push(`switch: rejected ${String(error)}`),
    );
    await new Promise((resolve) => setTimeout(resolve, 200));

    const loaded = map.raw.isStyleLoaded();
    map.raw.addSource("mine", {
      data: { features: [], type: "FeatureCollection" },
      type: "geojson",
    });
    probe.addOwnLayer({ id: "mine-line", source: "mine", type: "line" });

    return { loaded, placedInTheStep: map.raw.getLayer("mine-line") !== undefined };
  });
  expect(during).toEqual({ loaded: false, placedInTheStep: true });

  holds.release("b");
  await page.waitForFunction(() => window.swapProbe.heard.includes("switch: fulfilled"));
  const heard = await page.evaluate(() => window.swapProbe.heard);
  expect(heard.filter((entry) => entry.startsWith("error"))).toEqual([]);
  expect((await shown(page)).layers).toEqual(["background-b"]);
});
