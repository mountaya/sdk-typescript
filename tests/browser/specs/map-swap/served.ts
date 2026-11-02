import type { Page } from "@playwright/test";
import type { StyleSpecification } from "maplibre-gl";

import { harnessUrl, openHarness } from "../../harnesses.js";

/**
 * What the map-swap page is served by the cases that state a whole scene: the style documents,
 * the layers manifest, an itinerary and its tile specification, each answered on the page's own
 * origin, where a case holds one back or fails it by name.
 */

const HARNESS_URL = harnessUrl("map-swap");

/** The colour the style document `a` paints its background in, as a canvas reads it. */
export const BLUE_PIXEL = [0, 0, 255, 255];

/** A style of one background layer, named so the map says which document it shows. */
const styleOf = (id: string, color: string): StyleSpecification => ({
  layers: [{ id, paint: { "background-color": color }, type: "background" }],
  sources: {},
  version: 8,
});

/** The style document the terrain `a` of the manifest asks for: a blue background. */
const blueStyle = styleOf("background-a", "rgb(0, 0, 255)");

/** The style document the terrain `b` of the manifest asks for: a green background. */
const greenStyle = styleOf("background-b", "rgb(0, 160, 0)");

const styleDocuments: Readonly<Record<string, StyleSpecification>> = {
  a: blueStyle,
  b: greenStyle,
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

/** A specification of one vector source, whose tiles the page is answered empty. */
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

/** The itinerary the client reads: one segment across a valley. */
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

/** Matches a request whose path starts with a prefix, on whatever origin it is made. */
const underPath =
  (prefix: string) =>
  (url: URL): boolean =>
    url.pathname.startsWith(prefix);

/** What a case does to the documents the page asks for, each by its name. */
interface Served {
  /** The path of every request the page made of the client's REST and Tile origins, in order. */
  readonly asked: string[];
  /** Answers a style document with a 404 from here on. */
  readonly fail: (name: string) => void;
  /** Holds a style document back until it is released. */
  readonly hold: (name: string) => void;
  /**
   * Answers every request under a path of the client's REST or Tile origin with a status and
   * the API's error body, from here on.
   */
  readonly refuse: (prefix: string, status: number) => void;
  /** Lets a held document through, and a failed one answer again. */
  readonly release: (name: string) => void;
}

/**
 * Serves everything the map-swap page asks for and loads the page.
 *
 * @param page The Playwright page the harness is loaded in.
 * @returns The handle a case holds a document back with, or fails one.
 */
export const serveAndOpen = async (page: Page): Promise<Served> => {
  const held = new Map<string, { promise: Promise<void>; release: () => void }>();
  const failed = new Set<string>();
  const refused = new Map<string, number>();
  const asked: string[] = [];
  /** The status a path is refused with, or undefined for a path that is answered. */
  const refusalOf = (pathname: string): number | undefined =>
    [...refused].find(([prefix]) => pathname.startsWith(prefix))?.[1];
  const refusalBody = (status: number) => ({
    errors: [{ code: "refused", detail: "The scene refuses this request.", status }],
  });

  await page.route("**/styles/*.json", async (route) => {
    const name =
      new URL(route.request().url()).pathname.split("/").pop()?.replace(".json", "") ?? "";
    await held.get(name)?.promise;
    const document = styleDocuments[name];
    if (failed.has(name) || document === undefined) {
      await route.fulfill({ body: "no", status: 404 });

      return;
    }

    await route.fulfill({ json: document });
  });
  // By the path's first segment, never by a glob: Vite serves the packages' own modules from
  // paths that hold `/tiles/` and `/rest/` further down.
  await page.route(underPath("/api/"), async (route) => {
    const { pathname } = new URL(route.request().url());
    asked.push(pathname);
    const status = refusalOf(pathname);
    if (status !== undefined) {
      await route.fulfill({ json: refusalBody(status), status });

      return;
    }

    await route.fulfill({ json: valleyItinerary });
  });
  await page.route(underPath("/tiles/"), async (route) => {
    const { pathname } = new URL(route.request().url());
    asked.push(pathname);
    const status = refusalOf(pathname);
    if (status !== undefined) {
      await route.fulfill({ json: refusalBody(status), status });

      return;
    }

    // The layers manifest is the Tile API's own catalog, read under `tiles`.
    if (pathname.startsWith("/tiles/v1/tile-layers")) {
      await route.fulfill({ json: layersManifest });

      return;
    }

    if (pathname.endsWith("/specification")) {
      await route.fulfill({ json: { data: lineSpecification } });

      return;
    }

    await route.fulfill({ body: "", status: 204 });
  });

  await openHarness(page, "map-swap");

  return {
    asked,
    fail: (name) => {
      failed.add(name);
    },
    hold: (name) => {
      let release = (): void => {};
      const promise = new Promise<void>((resolve) => {
        release = resolve;
      });
      held.set(name, { promise, release });
    },
    refuse: (prefix, status) => {
      refused.set(prefix, status);
    },
    release: (name) => {
      failed.delete(name);
      held.get(name)?.release();
      held.delete(name);
    },
  };
};
