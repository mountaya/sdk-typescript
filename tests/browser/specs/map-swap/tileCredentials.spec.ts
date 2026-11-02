import type { Page, Request } from "@playwright/test";

import { harnessUrl } from "../../harnesses.js";
import { expect, test } from "../../pageErrors.js";
import { serveAndOpen } from "./served.js";

/**
 * What a tile request carries when the Tile API is the page's own origin, read off the request
 * the browser sends from MapLibre's worker.
 *
 * A request to the page's own origin takes the page's cookies unless it says otherwise, so a map
 * under a publishable key would send a host's session beside the key it states. And a worker
 * resolves a relative address against its own script, never against the page, so a tile address
 * relative to the document is fetched where the page means it only when it is resolved before
 * the worker is handed it. Both are decided by the request MapLibre is answered by the map's
 * transform, and only a real browser sends it.
 */

const HARNESS_URL = harnessUrl("map-swap");

/** A cookie of the page's own origin, as a host's session is. */
const sessionCookie = { name: "host_session", url: HARNESS_URL, value: "signed-in" };

/** The publishable key the map is built under. */
const PUBLISHABLE_KEY = "pk_test_browser";

/** What one request to the Tile API carried, as the browser sent it. */
interface Sent {
  readonly apiKey: string | null;
  readonly cookie: string | null;
  readonly path: string;
}

/**
 * Records every request whose path holds a marker as the browser sends it. The requests are let
 * through to the harness's server, since the cookies a request carries are attached by the
 * network stack and a request the spec answers itself never reaches it.
 */
const recordSent = async (page: Page, marker: string): Promise<Sent[]> => {
  const sent: Sent[] = [];
  const read = async (request: Request): Promise<void> => {
    const { pathname } = new URL(request.url());
    if (!pathname.includes(marker)) {
      return;
    }

    // Read once the request is answered, which is when the headers it was sent with are known.
    await request.response();
    const headers = await request.allHeaders();
    sent.push({
      apiKey: headers["x-api-key"] ?? null,
      cookie: headers.cookie ?? null,
      path: pathname,
    });
  };

  page.on("requestfinished", (request) => {
    // A tile still on its way as the case ends is read by nobody: its page is closed.
    read(request).catch(() => {});
  });
  await page.route(
    (url) => url.pathname.includes(marker),
    (route) => route.continue(),
  );

  return sent;
};

/** A vector layer of the caller's own over tiles at an address the case states. */
const ownTileLayer = (id: string, tiles: string) => ({
  id,
  paint: { "line-color": "#ff0000" },
  source: { maxzoom: 14, minzoom: 0, tiles: [tiles], type: "vector" as const },
  "source-layer": "lines",
  type: "line" as const,
});

test("a tile asked for under a publishable key, of the page's own origin, carries the key and no cookie of the page", async ({
  context,
  page,
}) => {
  await context.addCookies([sessionCookie]);
  await serveAndOpen(page);
  const sent = await recordSent(page, "tiles/own/");

  await page.evaluate(
    async ({ key, layer }) => {
      window.swapProbe.buildWith({
        center: [6.89, 45.86],
        publishableKey: key,
        style: "/styles/a.json",
        zoom: 11,
      });
      await window.swapProbe.map?.whenReady();
      window.swapProbe.addOwnLayer(layer);
      // The control: a request of the page's own, to the same origin, takes the cookie.
      await fetch("/tiles/own/control.pbf", { credentials: "include" });
    },
    {
      key: PUBLISHABLE_KEY,
      layer: ownTileLayer("own-tiles", `${HARNESS_URL}tiles/own/{z}/{x}/{y}.pbf`),
    },
  );
  await expect
    .poll(() => sent.filter((request) => !request.path.endsWith("control.pbf")).length)
    .toBeGreaterThan(0);
  await expect.poll(() => sent.some((request) => request.path.endsWith("control.pbf"))).toBe(true);

  const control = sent.find((request) => request.path.endsWith("control.pbf"));
  const tiles = sent.filter((request) => !request.path.endsWith("control.pbf"));

  expect(control).toEqual({
    apiKey: null,
    cookie: `${sessionCookie.name}=${sessionCookie.value}`,
    path: "/tiles/own/control.pbf",
  });
  expect(new Set(tiles.map((request) => request.apiKey))).toEqual(new Set([PUBLISHABLE_KEY]));
  expect(new Set(tiles.map((request) => request.cookie))).toEqual(new Set([null]));
});

test("a tile asked for under the browser's own session, of the page's own origin, carries the page's cookie and no key", async ({
  context,
  page,
}) => {
  await context.addCookies([sessionCookie]);
  await serveAndOpen(page);
  const sent = await recordSent(page, "tiles/own/");

  await page.evaluate(
    async (layer) => {
      window.swapProbe.buildWith({ center: [6.89, 45.86], style: "/styles/a.json", zoom: 11 });
      await window.swapProbe.map?.whenReady();
      window.swapProbe.addOwnLayer(layer);
    },
    ownTileLayer("own-tiles", `${HARNESS_URL}tiles/own/{z}/{x}/{y}.pbf`),
  );
  await expect.poll(() => sent.length).toBeGreaterThan(0);

  expect(new Set(sent.map((request) => request.apiKey))).toEqual(new Set([null]));
  expect(new Set(sent.map((request) => request.cookie))).toEqual(
    new Set([`${sessionCookie.name}=${sessionCookie.value}`]),
  );
});

test("a tile address relative to the document is fetched from the worker at the page's address, with the credential", async ({
  page,
}) => {
  await serveAndOpen(page);
  const sent = await recordSent(page, "tiles/relative/");

  await page.evaluate(
    async ({ key, layer }) => {
      window.swapProbe.buildWith({
        center: [6.89, 45.86],
        publishableKey: key,
        style: "/styles/a.json",
        zoom: 11,
      });
      await window.swapProbe.map?.whenReady();
      window.swapProbe.addOwnLayer(layer);
    },
    // No leading slash: against the worker's own script this address names a file beside it.
    {
      key: PUBLISHABLE_KEY,
      layer: ownTileLayer("relative-tiles", "tiles/relative/{z}/{x}/{y}.pbf"),
    },
  );
  await expect.poll(() => sent.length).toBeGreaterThan(0);

  expect(sent.filter((request) => !request.path.startsWith("/tiles/relative/"))).toEqual([]);
  expect(new Set(sent.map((request) => request.apiKey))).toEqual(new Set([PUBLISHABLE_KEY]));
});

/** A raster layer of the caller's own over tiles at an address the case states. */
const ownRasterLayer = (id: string, tiles: string) => ({
  id,
  source: { tileSize: 256, tiles: [tiles], type: "raster" as const },
  type: "raster" as const,
});

for (const refreshExpiredTiles of [true, false]) {
  test(`a raster tile asked for under no credential at all, of the page's own origin, carries no cookie of the page with refreshExpiredTiles ${refreshExpiredTiles ? "on" : "off"}`, async ({
    context,
    page,
  }) => {
    await context.addCookies([sessionCookie]);
    await serveAndOpen(page);
    const sent = await recordSent(page, "tiles/raster/");

    await page.evaluate(
      async ({ layer, refresh }) => {
        window.swapProbe.buildWith({
          center: [6.89, 45.86],
          noCredential: true,
          refreshExpiredTiles: refresh,
          style: "/styles/a.json",
          zoom: 11,
        });
        await window.swapProbe.map?.whenReady();
        window.swapProbe.addOwnLayer(layer);
        // The control: a request of the page's own, to the same origin, takes the cookie.
        await fetch("/tiles/raster/control.png", { credentials: "include" });
      },
      {
        layer: ownRasterLayer("own-raster", `${HARNESS_URL}tiles/raster/{z}/{x}/{y}.png`),
        refresh: refreshExpiredTiles,
      },
    );
    await expect
      .poll(() => sent.filter((request) => !request.path.endsWith("control.png")).length)
      .toBeGreaterThan(0);
    await expect
      .poll(() => sent.some((request) => request.path.endsWith("control.png")))
      .toBe(true);

    const control = sent.find((request) => request.path.endsWith("control.png"));
    const tiles = sent.filter((request) => !request.path.endsWith("control.png"));

    expect(control?.cookie).toBe(`${sessionCookie.name}=${sessionCookie.value}`);
    expect(new Set(tiles.map((request) => request.apiKey))).toEqual(new Set([null]));
    expect(new Set(tiles.map((request) => request.cookie))).toEqual(new Set([null]));
  });
}
