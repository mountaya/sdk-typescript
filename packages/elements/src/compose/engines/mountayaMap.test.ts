// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { LngLatBoundsLike, StyleSpecification } from "maplibre-gl";
import { afterEach, beforeEach, describe, expect, expectTypeOf, test, vi } from "vite-plus/test";

import { Mountaya } from "@mountaya/client";

import {
  fakeClient,
  hillshade,
  line,
  manifest,
  overlay,
  polygon,
  specification,
} from "../../../test/clientFake.js";
import {
  built,
  type FakeMap,
  LngLatBounds,
  MAPLIBRE_MAX_ZOOM,
  MAPLIBRE_MIN_ZOOM,
  pinned,
  renderer,
} from "../../../test/mapLibreFake.js";
import { CLIENT_HEADER_VALUE } from "../../auth/rules/clientHeader.js";
import { cameraForBounds } from "../../camera/rules/fit.js";
import {
  MountayaElementsError,
  MountayaElementsNotFoundError,
  MountayaElementsRejectionError,
} from "../../errors/rules/errors.js";
import { accuracyBounds, maxBoundsLongitudes, paddedMaxBounds } from "../../geo/rules/camera.js";
import { lucideIconProvider } from "../../icons/rules/lucideMarkers.gen.js";
import { LayersSelectionEngine } from "../../layers/engines/layersSelection.js";
import { analysisProps } from "../../layers/rules/geoJson.js";
import { LayerRank } from "../../layers/rules/order.js";
import type { TileSpecification } from "../../rules/types.js";
import { BASEMAP_ATTRIBUTION } from "../../style/rules/attribution.js";
import type { MapLibreOptions, MountayaMapOptions } from "../rules/mapOptions.js";
import type {
  Camera,
  Layers,
  MatrixResult,
  MountedSpecification,
  Overlay,
} from "../rules/types.js";
import type { MapEvents } from "./events.js";

// The renderer is the MapLibre stand-in of `test/mapLibreFake.ts`. `vi.mock` is hoisted above
// every import, so its factory reaches that module through an import of its own rather than
// through the bindings above.
vi.mock("maplibre-gl", async () =>
  (await import("../../../test/mapLibreFake.js")).fakeMapLibreModule(),
);

const { MountayaMap } = await import("./mountayaMap.js");
const { isToldToNobody, mapEventEngineOf } = await import("./events.js");

/**
 * The headers every request the derived transform claims carries beside the credential, on a
 * client given no language: the SDK's name, and the wildcard language the client sends itself.
 */
const claimedHeaders = { "Accept-Language": "*", "X-Mountaya-Client": CLIENT_HEADER_VALUE };

/** The façade under test, as a type: the module is imported after the renderer is mocked. */
type Facade = InstanceType<typeof MountayaMap>;

/** Every method the façade publishes, by name. */
type FacadeMethod = {
  [K in keyof Facade]: Facade[K] extends (...args: never[]) => unknown ? K : never;
}[keyof Facade];

/** build constructs a map with no base map, so tests control the style themselves. */
const build = (options: Record<string, unknown> = {}) => {
  const {
    calls,
    client,
    dataCalls,
    itinerarySignals,
    releaseItinerary,
    releaseQueries,
    releaseSpecification,
    specificationSignals,
  } = fakeClient(options as never);
  const map = new MountayaMap({
    client: client as never,
    container: document.createElement("div"),
    // An explicit style suppresses the constructor's terrain fetch, so a test that is not
    // about terrain does not have to await one.
    style: { layers: [], sources: {}, version: 8 },
    ...options,
  } as never);

  return {
    calls,
    client,
    dataCalls,
    fake: built.at(-1) as FakeMap,
    // Each fit the map is asked for, its box and its options as `fitBounds` is handed them. Where
    // the camera then lands is the contract's fit, which the cases of `fitBounds` hold.
    fits: vi.spyOn(map, "fitBounds").mock.calls,
    itinerarySignals,
    map,
    releaseItinerary,
    releaseQueries,
    releaseSpecification,
    specificationSignals,
  };
};

/**
 * flushMicrotasks lets every promise already settled run its handlers, and the handlers those
 * queue, with no timer: each turn awaits one microtask, and the count is past the longest chain
 * a call on the façade makes.
 */
const flushMicrotasks = async (): Promise<void> => {
  for (let turn = 0; turn < 20; turn += 1) {
    await Promise.resolve();
  }
};

/** A source's description arriving, as MapLibre tells it on `sourcedata`: no tile loaded with it. */
const sourceDescribed = { dataType: "source", sourceDataType: "metadata", sourceId: "own" };

/** layerIds reads the ids of every layer on the map, in draw order. */
const layerIds = (fake: FakeMap): string[] => fake.layers.map((layer) => layer.id);

beforeEach(() => {
  built.length = 0;
  pinned.length = 0;
  renderer.startsUnloaded = false;
});

describe("marker sprites", () => {
  test("a plain map draws the waypoint sprite its style names and does not hold, and no other image", async () => {
    // The image decoder and the canvas a sprite is rasterized through, which the test runtime
    // does not provide: every document decodes, and every canvas answers a blank bitmap.
    const decode = vi
      .spyOn(HTMLImageElement.prototype, "decode")
      .mockImplementation(() => Promise.resolve());
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () =>
        ({
          drawImage: () => {},
          getImageData: () => ({ data: new Uint8ClampedArray(48 * 48 * 4), height: 48, width: 48 }),
        }) as unknown as CanvasRenderingContext2D,
    );
    try {
      const { fake } = build();
      const resolve = fake.missingImageResolver;
      if (resolve === null) {
        throw new Error("the map installed no missing-image resolver");
      }

      await resolve("section-icon-hut-1c7ed6");
      await resolve("poi-icon-camping-0b7285");
      await resolve("some-basemap-sprite");
      await resolve("section-icon-no-such-glyph-1c7ed6");

      expect([...fake.images.keys()]).toEqual([
        "section-icon-hut-1c7ed6",
        "poi-icon-camping-0b7285",
      ]);
      expect(fake.repaintCount).toBeGreaterThan(0);
    } finally {
      decode.mockRestore();
      getContext.mockRestore();
    }
  });
});

describe("restricted stretches", () => {
  const STRIPES = "itinerary-line__road-access-stripe";
  const ICONS = "itinerary-line__road-access-icon";

  /** The layer the map drew under `id`, as the stand-in holds it. */
  const drawnLayer = (fake: FakeMap, id: string) =>
    fake.layers.find((layer) => layer.id === id) as
      | { "source-layer"?: string; layout?: { visibility?: string }; source?: string }
      | undefined;

  test("a plain map draws an itinerary's stretches beside its line, over the stretches' own source-layer", async () => {
    const { fake, map } = build();
    await map.setItinerary("itin-1");

    // The stripes over the line, under the points; the icons with the points, above them.
    expect(layerIds(fake)).toEqual(["itinerary-line", STRIPES, "itinerary-point", ICONS]);
    for (const id of [STRIPES, ICONS]) {
      expect(drawnLayer(fake, id)?.source).toBe("itinerary");
      expect(drawnLayer(fake, id)?.["source-layer"]).toBe("itinerary_restrictions");
      expect(drawnLayer(fake, id)?.layout?.visibility).toBeUndefined();
    }
    expect(map.isAccessRestrictionsVisible()).toBe(true);
  });

  test("the stretches come off with the itinerary, ahead of the source they bind", async () => {
    const { fake, map } = build();
    await map.setItinerary("itin-1");
    await map.setItinerary(null);

    expect(fake.layers).toEqual([]);
    expect(fake.sources.size).toBe(0);
  });

  test("hiding them hides both layers in place, and the choice holds for every later drawing", async () => {
    const { fake, map } = build();
    await map.setItinerary("itin-1");

    map.setAccessRestrictionsVisibility(false);
    expect(drawnLayer(fake, STRIPES)?.layout?.visibility).toBe("none");
    expect(drawnLayer(fake, ICONS)?.layout?.visibility).toBe("none");
    // The route itself is no part of the choice.
    expect(drawnLayer(fake, "itinerary-line")?.layout?.visibility).toBeUndefined();

    // A base-map switch draws them again, hidden.
    await map.setTerrain("satellite");
    expect(drawnLayer(fake, STRIPES)?.layout?.visibility).toBe("none");
    expect(map.isAccessRestrictionsVisible()).toBe(false);

    map.setAccessRestrictionsVisibility(true);
    expect(drawnLayer(fake, STRIPES)?.layout?.visibility).toBe("visible");
    expect(drawnLayer(fake, ICONS)?.layout?.visibility).toBe("visible");
  });

  test("a stretch's layer the caller hid by id stays hidden when the stretches are shown", async () => {
    const { fake, map } = build();
    await map.setItinerary("itin-1");
    map.setLayerVisibility(ICONS, false);

    map.setAccessRestrictionsVisibility(false);
    map.setAccessRestrictionsVisibility(true);

    expect(drawnLayer(fake, STRIPES)?.layout?.visibility).toBe("visible");
    expect(drawnLayer(fake, ICONS)?.layout?.visibility).toBe("none");
  });

  test("a plain map draws the stripe pattern its stretches name, and no stripe of a kind it does not know", async () => {
    // The canvas the pattern is stroked onto, which the test runtime does not provide.
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      () =>
        ({
          beginPath: () => {},
          fillRect: () => {},
          getImageData: () => ({ data: new Uint8ClampedArray(16 * 16 * 4), height: 16, width: 16 }),
          lineTo: () => {},
          moveTo: () => {},
          stroke: () => {},
        }) as unknown as CanvasRenderingContext2D,
    );
    try {
      const { fake } = build();
      const resolve = fake.missingImageResolver;
      if (resolve === null) {
        throw new Error("the map installed no missing-image resolver");
      }

      await resolve("road-access-stripe-permit");
      await resolve("road-access-stripe-tolled");

      expect([...fake.images.keys()]).toEqual(["road-access-stripe-permit"]);
    } finally {
      getContext.mockRestore();
    }
  });
});

describe("geometry slots", () => {
  test("the highlight draws above every content band, the preview and the emphasis just above the lines", async () => {
    const { fake, map } = build();
    await map.setItinerary("itin-1");
    const leg: GeoJSON.Feature = { geometry: line, properties: {}, type: "Feature" };

    // Set first, so a band that followed call order would put the highlight beneath the rest.
    map.setHighlight(leg);
    map.setEmphasis(leg);
    map.setPreview(line);

    expect(layerIds(fake)).toEqual([
      "itinerary-line",
      "mountaya-emphasis-casing",
      "mountaya-emphasis-line",
      "mountaya-preview-casing",
      "mountaya-preview-line",
      "itinerary-line__road-access-stripe",
      "itinerary-point",
      "itinerary-line__road-access-icon",
      "mountaya-highlight-casing",
      "mountaya-highlight-line",
      "mountaya-highlight-point",
    ]);
  });
});

describe("construction", () => {
  test("derives MapLibre's credential hook from the injected client", () => {
    const { fake } = build();
    const transform = fake.options.transformRequest as (url: string) => { headers?: object };

    // The credential goes to the tile host the CLIENT is pointed at...
    // ...with the page's own cookies left out, since a key is no cookie credential.
    expect(transform("https://tiles.mountaya.com/v1/zones/1/2/3")).toEqual({
      credentials: "omit",
      headers: { ...claimedHeaders, "X-API-Key": "pk_live_test" },
      url: "https://tiles.mountaya.com/v1/zones/1/2/3",
    });
    // ...and to nowhere else. transformRequest runs for every request MapLibre makes,
    // including third-party base maps and fonts, so this is the security boundary.
    expect(transform("https://tiles.openstreetmap.org/1/2/3.png").headers).toBeUndefined();
  });

  test("honours a local tiles base URL rather than assuming the public host", () => {
    const { fake } = build({ tilesBaseUrl: "http://localhost:8080" });
    const transform = fake.options.transformRequest as (url: string) => { headers?: object };

    expect(transform("http://localhost:8080/v1/zones/1/2/3").headers).toEqual({
      ...claimedHeaders,
      "X-API-Key": "pk_live_test",
    });
  });

  test.each([
    [
      "a path, as a gateway mounted under one has",
      "https://gateway.example.test/tiles",
      "https://gateway.example.test/tiles/v1/zones/1/2/3",
    ],
    ["a trailing slash", "http://localhost:8080/", "http://localhost:8080/v1/zones/1/2/3"],
  ])("sends the credential under a tiles base written with %s", (_form, tilesBaseUrl, tile) => {
    // The client hands its tiles base back as it was written, and the map hands that on.
    const { fake } = build({ tilesBaseUrl });
    const transform = fake.options.transformRequest as (url: string) => { headers?: object };

    expect(transform(tile).headers).toEqual({ ...claimedHeaders, "X-API-Key": "pk_live_test" });
  });

  test("keeps the credential to the path a tiles base names, on its own origin too", () => {
    const { fake } = build({ tilesBaseUrl: "https://gateway.example.test/tiles" });
    const transform = fake.options.transformRequest as (url: string) => { headers?: object };

    expect(transform("https://gateway.example.test/tiles-private/1.png").headers).toBeUndefined();
    expect(transform("https://gateway.example.test/reports/1.png").headers).toBeUndefined();
  });

  test("credits Mountaya by default, on MapLibre's own attribution control", () => {
    // Per-source `attribution` strings reach the native control on their own (tileSourceSpec
    // forwards what the manifest declares), but terrain variants carry none, so a map showing
    // only a base map would credit nobody. That is the one state the tile licences do not
    // allow, and it is the default state of a freshly constructed map.
    const { fake } = build();

    expect(fake.options.attributionControl).toEqual({
      customAttribution: BASEMAP_ATTRIBUTION,
    });
  });

  test("lets the maplibre passthrough replace the attribution control wholesale", () => {
    // The escape hatch, for a host that renders its own credit line in its own chrome. Naming
    // the default BEFORE the spread is what makes this work, so this test is what stops a
    // reorder from silently pinning the control on.
    const { fake } = build({ maplibre: { attributionControl: false } });

    expect(fake.options.attributionControl).toBe(false);
  });

  test("lets a consumer compose its own credit alongside ours", () => {
    const { fake } = build({
      maplibre: { attributionControl: { compact: true, customAttribution: "© Someone" } },
    });

    expect(fake.options.attributionControl).toEqual({
      compact: true,
      customAttribution: "© Someone",
    });
  });

  test("draws the credit line in the form the caller states, beside the Mountaya credit", () => {
    // Two maps of different widths show their credits alike only when the form is stated, so
    // either answer reaches MapLibre as written, and the backstop credit stays with it.
    expect(build({ compactAttribution: true }).fake.options.attributionControl).toEqual({
      compact: true,
      customAttribution: BASEMAP_ATTRIBUTION,
    });
    expect(build({ compactAttribution: false }).fake.options.attributionControl).toEqual({
      compact: false,
      customAttribution: BASEMAP_ATTRIBUTION,
    });
  });

  test("leaves the credit line's form to MapLibre when the caller states none", () => {
    // A `compact` key holding `undefined` reads as a stated form, so it is not named at all.
    const { fake } = build({ compactAttribution: undefined });

    expect(fake.options.attributionControl).not.toHaveProperty("compact");
  });

  describe("a credit line collapsed from the start", () => {
    /** The renderer's credit line as it draws one into the map's container, compact and open or closed. */
    const credits = (container: HTMLElement, open: boolean): HTMLElement => {
      const line = document.createElement("details");
      line.className = `maplibregl-ctrl maplibregl-ctrl-attrib maplibregl-compact${open ? " maplibregl-compact-show" : ""}`;
      container.append(line);

      return line;
    };
    const isOpen = (line: HTMLElement): boolean =>
      line.classList.contains("maplibregl-compact-show");

    test("is a compact one, beside the Mountaya credit", () => {
      const { fake } = build({ compactAttribution: "collapsed" });

      expect(fake.options.attributionControl).toEqual({
        compact: true,
        customAttribution: BASEMAP_ATTRIBUTION,
      });
    });

    test("is closed at once where the renderer opened it as the control was added", () => {
      const container = document.createElement("div");
      const line = credits(container, true);

      build({ compactAttribution: "collapsed", container });

      expect(isOpen(line)).toBe(false);
    });

    test("is closed in the step the renderer opens it, once, and a line the reader opens stays open", () => {
      // The renderer compacts and opens the line as the style states its first credit, which a
      // style still loading has not: the map closes it then, and only then.
      const container = document.createElement("div");
      const { fake } = build({ compactAttribution: "collapsed", container });
      const line = credits(container, false);
      fake.fire("styledata");
      expect(isOpen(line)).toBe(false);

      line.classList.add("maplibregl-compact-show");
      fake.fire("sourcedata", sourceDescribed);
      expect(isOpen(line)).toBe(false);

      line.classList.add("maplibregl-compact-show");
      fake.fire("sourcedata", sourceDescribed);
      fake.fire("styledata");
      expect(isOpen(line)).toBe(true);
    });

    test("is no line of a map that keeps the renderer's own opening", () => {
      const container = document.createElement("div");
      const line = credits(container, true);
      const { fake } = build({ compactAttribution: true, container });
      fake.fire("sourcedata", sourceDescribed);

      expect(isOpen(line)).toBe(true);
    });
  });
});

describe("a session token that rotates", () => {
  /** What the transform MapLibre was built with attaches to one URL, if anything. */
  const headersOf = (fake: FakeMap, url: string): Record<string, string> | undefined =>
    (fake.options.transformRequest as (target: string) => { headers?: Record<string, string> })(url)
      .headers;

  test("reaches the next tile request, the client's credential being read per claimed request", () => {
    // A client whose projection answers the token current at each read, as a client holding
    // its session token as a function does. A map that copied the credential at construction
    // would send the first token for its whole life, and the Tile API refuses it minutes in.
    const { client } = fakeClient();
    let current = "sess_1";
    let reads = 0;
    const live = {
      ...client,
      transport: {
        get mapCredential() {
          reads += 1;

          return { publishableKey: "pk_live_test", sessionToken: current };
        },
        requestLanguage: undefined,
        tilesBaseUrl: "https://tiles.mountaya.com",
      },
    };
    const { fake } = build({ client: live });

    expect(headersOf(fake, "https://tiles.mountaya.com/v1/zones/1/2/3")).toEqual({
      ...claimedHeaders,
      "X-API-Key": "pk_live_test",
      "X-Session-Token": "sess_1",
    });

    current = "sess_2";

    expect(headersOf(fake, "https://tiles.mountaya.com/v1/zones/1/2/4")).toEqual({
      ...claimedHeaders,
      "X-API-Key": "pk_live_test",
      "X-Session-Token": "sess_2",
    });

    // A request the map does not claim reads no credential at all.
    const before = reads;
    expect(headersOf(fake, "https://tiles.openstreetmap.org/1/2/3.png")).toBeUndefined();
    expect(reads).toBe(before);
  });

  test("a map on a client whose token is a function sends the current one with each tile", () => {
    let current = "sess_1";
    const client = new Mountaya({
      baseUrls: { tiles: "https://tiles.test" },
      credential: { publishableKey: "pk_live_test", sessionToken: () => current },
      fetch: vi.fn<typeof fetch>(),
    });
    const { fake } = build({ client });

    current = "sess_2";

    expect(headersOf(fake, "https://tiles.test/v1/itineraries/abc/11/1080/740.pbf")).toEqual({
      ...claimedHeaders,
      "X-API-Key": "pk_live_test",
      "X-Session-Token": "sess_2",
    });
  });

  test("the map's own manifest read, made after the rotation, carries the current token", async () => {
    // The map's own reads go through its client, so the one function reaches them as it reaches
    // the tiles: a map on a client built per token would read with the token it was built on.
    let current = "sess_1";
    const sent = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ data: manifest }), {
          headers: { "content-type": "application/json" },
        }),
    );
    const client = new Mountaya({
      baseUrls: { rest: "https://api.test", tiles: "https://tiles.test" },
      credential: { publishableKey: "pk_live_test", sessionToken: () => current },
      fetch: sent,
    });
    const { map } = build({ client });

    current = "sess_2";
    await map.loadLayers();

    expect(sent).toHaveBeenCalledOnce();
    expect(new Headers(sent.mock.calls[0]?.[1]?.headers).get("X-Session-Token")).toBe("sess_2");
  });
});

describe("a refusal of a credential the client has replaced since", () => {
  const TILE = "https://tiles.mountaya.com/v1/overlays/slope/12/2130/1462";
  const STYLE = "https://tiles.mountaya.com/v1/styles/own/style.json";

  /**
   * clientOf builds a client whose projection answers the session token held at each read, the
   * key alone while none is, and answers it with the setter that replaces the token.
   */
  const clientOf = (first: string | undefined) => {
    const { client } = fakeClient();
    let token = first;
    const live = {
      ...client,
      transport: {
        get mapCredential() {
          return token === undefined
            ? { publishableKey: "pk_live_test" }
            : { publishableKey: "pk_live_test", sessionToken: token };
        },
        requestLanguage: undefined,
        tilesBaseUrl: "https://tiles.mountaya.com",
      },
    };

    return {
      live,
      replaceToken: (next: string) => {
        token = next;
      },
    };
  };

  /** send makes a request through the transform MapLibre was built with, as MapLibre does. */
  const send = (fake: FakeMap, url: string, resourceType: string): void => {
    (fake.options.transformRequest as (target: string, type: string) => unknown)(url, resourceType);
  };

  /** Every event a refusal could be told on, as each is told. */
  const listen = (map: Facade): string[] => {
    const told: string[] = [];
    map.on("accessrequired", ({ status }) => told.push(`accessrequired ${status}`));
    map.on("accessrestored", () => told.push("accessrestored"));
    map.on("error", () => told.push("error"));

    return told;
  };

  test.each([401, 403])(
    "a %i of a tile that left with a token since replaced is told to nobody and stands for nothing",
    (status) => {
      const { live, replaceToken } = clientOf("sess_1");
      const { fake, map } = build({ client: live });
      fake.addSource("slope", { type: "vector" });
      const told = listen(map);

      send(fake, TILE, "Tile");
      replaceToken("sess_2");
      const refusal = Object.assign(new Error("refused"), { status, url: TILE });
      fake.fire("error", { error: refusal, sourceId: "slope" });

      expect(told).toEqual([]);
      expect(map.isAccessRequired()).toBe(false);
      // What a client over the map reads, so it tells nobody either.
      expect(isToldToNobody(refusal)).toBe(true);

      // Nothing stood, so the next tile of the source ends nothing.
      fake.fire("sourcedata", { dataType: "source", sourceId: "slope", tile: {} });

      expect(told).toEqual([]);
    },
  );

  test("a refusal of a tile that left under the key alone, before the first token arrived, is told to nobody", () => {
    const { live, replaceToken } = clientOf(undefined);
    const { fake, map } = build({ client: live });
    const told = listen(map);

    send(fake, TILE, "Tile");
    replaceToken("sess_1");
    fake.fire("error", { error: { status: 401, url: TILE }, sourceId: "slope" });

    expect(told).toEqual([]);
    expect(map.isAccessRequired()).toBe(false);
  });

  test("a refusal of a tile under the token the client sends is told, and stands", () => {
    // Read for the member's value, not its presence: the request left with a credential, and it
    // is the one the client sends still.
    const { live } = clientOf("sess_1");
    const { fake, map } = build({ client: live });
    const refusals: unknown[] = [];
    map.on("accessrequired", (refusal) => refusals.push(refusal));

    send(fake, TILE, "Tile");
    const refusal = { status: 401, url: TILE };
    fake.fire("error", { error: refusal, sourceId: "slope" });

    expect(refusals).toEqual([{ status: 401, url: TILE }]);
    expect(map.isAccessRequired()).toBe(true);
    expect(isToldToNobody(refusal)).toBe(false);
  });

  test("a 402 of a tile that left with a token since replaced is told, and a 404 is an error", () => {
    // A 402 refuses the organization rather than its credential, and a 404 refuses nothing.
    const { live, replaceToken } = clientOf("sess_1");
    const { fake, map } = build({ client: live });
    const told = listen(map);

    send(fake, TILE, "Tile");
    replaceToken("sess_2");
    fake.fire("error", { error: { status: 402, url: TILE }, sourceId: "slope" });
    fake.fire("error", { error: { status: 404, url: TILE }, sourceId: "slope" });

    expect(told).toEqual(["accessrequired 402", "error"]);
    expect(map.isAccessRequired()).toBe(true);
  });

  test("a refusal of a request a transformRequest of the host's own sent is told", () => {
    // The map cannot read what the host's transform attaches next, so it holds no refusal of one
    // against anything.
    let token = "sess_1";
    const { fake, map } = build({
      transformRequest: (url: string) => ({
        headers: { "X-API-Key": "pk_live_test", "X-Session-Token": token },
        url,
      }),
    });
    const told = listen(map);

    send(fake, TILE, "Tile");
    token = "sess_2";
    fake.fire("error", { error: { status: 401, url: TILE }, sourceId: "slope" });

    expect(told).toEqual(["accessrequired 401"]);
  });

  test("the terrain's style refused at the map's start, under the key alone, is asked for again and drawn", async () => {
    // The case the rule is for: the style leaves before the client's first token arrives, and
    // the API refuses it once the token is on its way to every later request.
    const { live, replaceToken } = clientOf(undefined);
    const { fake, map } = build({ client: live, style: undefined });
    fake.holdsStyles = true;
    const told = listen(map);
    const styleLoads = vi.fn();
    map.on("styleload", styleLoads);
    await flushMicrotasks();
    const terrain = "https://tiles.mountaya.com/outdoors.json";

    expect(fake.setStyleCalls).toEqual([terrain]);

    send(fake, terrain, "Style");
    replaceToken("sess_1");
    fake.fire("error", { error: { status: 401, url: terrain } });
    fake.fire("idle");
    await flushMicrotasks();

    // Asked for again, and nobody told of the refusal.
    expect(fake.setStyleCalls).toEqual([terrain, terrain]);
    expect(told).toEqual([]);
    expect(map.getTerrain()).toBe("outdoors");

    send(fake, terrain, "Style");
    fake.deliverStyle();
    await flushMicrotasks();

    expect(styleLoads).toHaveBeenCalledOnce();
    expect(map.getTerrain()).toBe("outdoors");
    expect(told).toEqual([]);
  });

  test("a style refused under a token since replaced is asked for again once, and its call settles as that one lands", async () => {
    const { live, replaceToken } = clientOf("sess_1");
    const { fake, map } = build({ client: live });
    fake.holdsStyles = true;
    const told = listen(map);
    let settled = false;
    void map.setStyle(STYLE).then(() => {
      settled = true;
    });

    send(fake, STYLE, "Style");
    replaceToken("sess_2");
    fake.fire("error", { error: { status: 403, url: STYLE } });
    fake.fire("idle");
    await flushMicrotasks();

    expect(fake.setStyleCalls).toEqual([STYLE, STYLE]);
    expect(settled).toBe(false);

    // The document asked for again is refused under a token replaced once more: told to nobody,
    // and asked for no third time.
    send(fake, STYLE, "Style");
    replaceToken("sess_3");
    fake.fire("error", { error: { status: 401, url: STYLE } });
    fake.fire("idle");
    await flushMicrotasks();

    expect(fake.setStyleCalls).toEqual([STYLE, STYLE]);
    expect(told).toEqual([]);
    expect(settled).toBe(true);

    // A request of the host's own for the same style asks for it again, as any request does.
    void map.setStyle(STYLE);
    send(fake, STYLE, "Style");
    replaceToken("sess_4");
    fake.fire("error", { error: { status: 401, url: STYLE } });

    expect(fake.setStyleCalls).toEqual([STYLE, STYLE, STYLE, STYLE]);
  });

  describe.each([401, 402, 403])("a %i of a style under the token the client sends", (status) => {
    // Told once, as a refusal, and never as an error: neither as the renderer reports it nor as
    // the switch that asked for the style gives it up on the error and the idle after it. Nor is
    // the style asked for again.
    test("asked for by setStyle is told once, as accessrequired alone", async () => {
      const { live } = clientOf("sess_1");
      const { fake, map } = build({ client: live });
      fake.holdsStyles = true;
      const told = listen(map);
      let settled = false;
      void map.setStyle(STYLE).then(() => {
        settled = true;
      });

      send(fake, STYLE, "Style");
      fake.fire("error", { error: { status, url: STYLE } });
      fake.fire("idle");
      await flushMicrotasks();

      expect(settled).toBe(true);
      expect(told).toEqual([`accessrequired ${status}`]);
      expect(map.isAccessRequired()).toBe(true);
      expect(fake.setStyleCalls).toEqual([STYLE]);
    });

    test("of the catalogue terrain the map is built on is told once, as accessrequired alone", async () => {
      const { live } = clientOf("sess_1");
      const { fake, map } = build({ client: live, style: undefined });
      fake.holdsStyles = true;
      const told = listen(map);
      await flushMicrotasks();
      const terrain = "https://tiles.mountaya.com/outdoors.json";

      send(fake, terrain, "Style");
      fake.fire("error", { error: { status, url: terrain } });
      fake.fire("idle");
      await flushMicrotasks();

      expect(told).toEqual([`accessrequired ${status}`]);
      expect(fake.setStyleCalls).toEqual([terrain]);
    });

    test("the map is built with is told once, as accessrequired alone", async () => {
      // A real map has not loaded the style it is built with as its constructor returns.
      renderer.startsUnloaded = true;
      const { live } = clientOf("sess_1");
      const { fake, map } = build({ client: live, style: STYLE });
      const told = listen(map);

      send(fake, STYLE, "Style");
      fake.fire("error", { error: { status, url: STYLE } });
      await flushMicrotasks();

      expect(told).toEqual([`accessrequired ${status}`]);
      expect(fake.setStyleCalls).toEqual([]);
    });
  });
});

describe("layer ordering", () => {
  test("places each layer at its rank, whatever order the specification lists them in", async () => {
    const { map, fake } = build();

    // Points first, line second: the order that catches a registry updated too late. The
    // point outranks the line, so the line must still end up BELOW it.
    await map.setItinerary(
      specification("itinerary", [
        { id: "itinerary-point", sourceLayer: "itinerary_points", type: "symbol" },
        { id: "itinerary-line", sourceLayer: "itinerary_lines" },
      ]),
    );

    expect(fake.layers.map((l) => l.id)).toEqual([
      "itinerary-line",
      "itinerary-line__road-access-stripe",
      "itinerary-point",
      "itinerary-line__road-access-icon",
    ]);
  });

  test("an overlay added after an itinerary draws beneath it", async () => {
    const { map, fake } = build();

    await map.setItinerary(null);
    await map.setItinerary(
      specification("itinerary", [{ id: "itinerary-line", sourceLayer: "itinerary_lines" }]),
    );
    await map.setOverlay("slope");

    // The headline promise of LayerRank: add order does not decide z-order.
    expect(fake.layers.map((l) => l.id)).toEqual([
      "slope-fill",
      "itinerary-line",
      "itinerary-line__road-access-stripe",
      "itinerary-line__road-access-icon",
    ]);
  });

  test("an enrichment stacks without displacing the classic overlay below it", async () => {
    const { map, fake } = build();

    await map.setOverlay("slope");
    await map.addEnrichment("hillshade");

    // Hillshade ranks below a generic overlay, so it lands underneath despite being added
    // second, and the classic overlay is still there, because enrichments stack.
    expect(fake.layers.map((l) => l.id)).toEqual(["hillshade-layer", "slope-fill"]);
  });
});

describe("set replaces, add appends", () => {
  test("setOverlay replaces the previous overlay", async () => {
    const { map, fake } = build();

    await map.setOverlay("slope");
    await map.setOverlay("aspect");

    expect(fake.layers.map((l) => l.id)).toEqual(["aspect-fill"]);
    expect(fake.sources.has("slope-src")).toBe(false);
  });

  test("addEnrichment appends, and each removes independently", async () => {
    const { map } = build();

    await map.addEnrichment("contours");
    await map.addEnrichment("hillshade");
    expect(map.getEnrichments()).toEqual(["contours", "hillshade"]);

    map.removeEnrichment("contours");
    expect(map.getEnrichments()).toEqual(["hillshade"]);

    map.clearEnrichments();
    expect(map.getEnrichments()).toEqual([]);
  });

  test("setItinerary(null) clears the slot", async () => {
    const { map, fake } = build();

    await map.setItinerary("itin-1");
    // The line, its restricted stretches beside it, and the points.
    expect(fake.layers.length).toBe(4);

    await map.setItinerary(null);
    expect(fake.layers).toEqual([]);
    expect(fake.sources.size).toBe(0);
  });

  test("a specification already held is drawn without a second request", async () => {
    const { map, calls } = build();

    await map.setItinerary(
      specification("itinerary", [{ id: "itinerary-line", sourceLayer: "itinerary_lines" }]),
    );

    expect(calls).not.toContain("getItinerarySpecification");
  });

  test("an id is fetched through the injected client", async () => {
    const { map, calls } = build();

    await map.setItinerary("itin-1");

    expect(calls).toContain("getItinerarySpecification");
  });
});

describe("a specification you already hold", () => {
  /** cached stands in for bytes an application read through its own cache. */
  const cached = (id: string, sourceLayer = "slope", type = "fill") =>
    specification(`${id}-src`, [{ id: `${id}-layer`, sourceLayer, type }]);

  test("draws without asking the client for anything", async () => {
    const { map, fake, calls, dataCalls } = build();

    await map.setSpecification(
      "cached-itinerary",
      cached("cached-itinerary", "itinerary_lines", "line"),
    );

    // The whole reason the surface exists: an application reading through a query client or
    // a server-rendered payload holds the bytes already, and every other `set` here takes an
    // id and spends a round trip re-reading them.
    expect(calls).toEqual([]);
    expect(dataCalls).toEqual([]);
    expect(fake.layers.map((l) => l.id)).toEqual([
      "cached-itinerary-layer",
      "cached-itinerary-layer__road-access-stripe",
      "cached-itinerary-layer__road-access-icon",
    ]);
  });

  test("lands at its rank, so it cannot cover an itinerary already drawn", async () => {
    const { map, fake } = build();

    await map.setItinerary("itin-1");
    await map.setSpecification("slope", cached("slope"));

    // Mounted last and drawn first. `applySpecification` on its own appends, which is the
    // overlay-over-the-itinerary bug a consumer bringing their own bytes would otherwise inherit.
    expect(fake.layers.map((l) => l.id)).toEqual([
      "slope-layer",
      "itinerary-line",
      "itinerary-line__road-access-stripe",
      "itinerary-point",
      "itinerary-line__road-access-icon",
    ]);
  });

  test("survives a base-map switch, which a directly applied specification does not", async () => {
    const { map, fake } = build();

    await map.setSpecification(
      "cached-itinerary",
      cached("cached-itinerary", "itinerary_lines", "line"),
    );
    await map.setTerrain("satellite");

    // Recorded as intent rather than only as layers. `setStyle` destroys both the source and
    // the layer, and nothing errors when a layer simply is not there any more, so a slot
    // that recorded only what it mounted vanishes here and never comes back.
    expect(fake.layers.map((l) => l.id)).toEqual([
      "cached-itinerary-layer",
      "cached-itinerary-layer__road-access-stripe",
      "cached-itinerary-layer__road-access-icon",
    ]);
    expect(fake.sources.has("cached-itinerary-src")).toBe(true);
  });

  test("ranks every layer of a multi-layer source, and holds that order across a switch", async () => {
    const { map, fake } = build();

    // One source carrying several layers is the shape a manifest arrives in, and its layers
    // are not declared in draw order: the source lists what it serves, and the rank of each
    // source-layer decides what covers what. Declared points-first here so an implementation
    // that preserved declaration order would paint the fill over the line and the line over
    // the points, which reads as a styling mistake rather than as an ordering bug.
    await map.setSpecification(
      "manifest",
      specification("manifest-src", [
        { id: "manifest-points", sourceLayer: "itinerary_points", type: "circle" },
        { id: "manifest-fill", sourceLayer: "fills", type: "fill" },
        { id: "manifest-line", sourceLayer: "itinerary_lines", type: "line" },
      ]),
    );

    const ranked = [
      "manifest-fill",
      "manifest-line",
      "manifest-line__road-access-stripe",
      "manifest-points",
      "manifest-line__road-access-icon",
    ];
    expect(fake.layers.map((l) => l.id)).toEqual(ranked);

    await map.setTerrain("satellite");

    // The replay re-adds them one at a time, so each insertion re-resolves its anchor against
    // whatever is already back. Getting that wrong reorders the set rather than dropping it:
    // the map still draws, and only the wrong thing being on top says so.
    expect(fake.layers.map((l) => l.id)).toEqual(ranked);
    expect(fake.sources.has("manifest-src")).toBe(true);
  });

  test("mounting the same name again replaces rather than stacking a second copy", async () => {
    const { map, fake } = build();

    await map.setSpecification("cached-itinerary", cached("v1", "itinerary_lines", "line"));
    await map.setSpecification("cached-itinerary", cached("v2", "itinerary_lines", "line"));

    // What makes this safe to call on every render: a component re-rendering with fresher
    // bytes leaves one drawing, not one per render.
    expect(fake.layers.map((l) => l.id)).toEqual([
      "v2-layer",
      "v2-layer__road-access-stripe",
      "v2-layer__road-access-icon",
    ]);
    expect(fake.sources.has("v1-src")).toBe(false);
    expect(map.getSpecifications()).toEqual(["cached-itinerary"]);
  });

  test("removeSpecification takes it off the map, and a name holding nothing is a no-op", async () => {
    const { map, fake } = build();

    await map.setSpecification(
      "cached-itinerary",
      cached("cached-itinerary", "itinerary_lines", "line"),
    );
    map.removeSpecification("cached-itinerary");

    expect(fake.layers).toEqual([]);
    expect(fake.sources.size).toBe(0);
    expect(map.getSpecifications()).toEqual([]);
    // A component unmounting twice is not an error worth a throw.
    expect(() => map.removeSpecification("cached-itinerary")).not.toThrow();
  });

  test("clearSpecifications removes every one and leaves this package's own slots drawn", async () => {
    const { map, fake } = build();

    await map.setItinerary("itin-1");
    await map.setSpecification("a", cached("a"));
    await map.setSpecification("b", cached("b"));

    map.clearSpecifications();

    expect(map.getSpecifications()).toEqual([]);
    expect(fake.layers.map((l) => l.id)).toEqual([
      "itinerary-line",
      "itinerary-line__road-access-stripe",
      "itinerary-point",
      "itinerary-line__road-access-icon",
    ]);
  });

  test("a name this package reserves for itself draws beside that slot, never over it", async () => {
    const { map, fake } = build();

    await map.setItinerary("itin-1");
    await map.addEnrichment("hillshade");
    await map.setSpecification("itinerary", cached("mine-a"));
    await map.setSpecification("enrichment:hillshade", cached("mine-b"));

    // Caller names are namespaced, so neither reaches the slot it spells. Without that, a
    // consumer who happened to pick `itinerary` would replace the drawn itinerary with their
    // own overlay and have nothing on the map to blame.
    expect(fake.layers.map((l) => l.id)).toEqual([
      "hillshade-layer",
      "mine-a-layer",
      "mine-b-layer",
      "itinerary-line",
      "itinerary-line__road-access-stripe",
      "itinerary-point",
      "itinerary-line__road-access-icon",
    ]);

    // And this package's own sweeps do not reach them either.
    map.clearEnrichments();

    expect(map.getEnrichments()).toEqual([]);
    expect(map.getSpecifications()).toEqual(["itinerary", "enrichment:hillshade"]);
    expect(fake.layers.map((l) => l.id)).toEqual([
      "mine-a-layer",
      "mine-b-layer",
      "itinerary-line",
      "itinerary-line__road-access-stripe",
      "itinerary-point",
      "itinerary-line__road-access-icon",
    ]);
  });

  test("refuses a name that names nothing, rather than drawing something unaddressable", async () => {
    const { map, fake } = build();

    const refused = map.setSpecification("   ", cached("nameless"));
    await expect(refused).rejects.toBeInstanceOf(MountayaElementsError);
    await expect(refused).rejects.toThrow(/empty/);
    expect(() => map.removeSpecification("")).toThrow(MountayaElementsError);
    expect(() => map.removeSpecification("")).toThrow(/empty/);

    expect(map.getSpecifications()).toEqual([]);
    expect(fake.layers).toEqual([]);
  });
});

describe("an unknown slug asked for before the manifest has answered", () => {
  test.each([
    ["setOverlay", 'No classic overlay named "typo"'],
    ["addEnrichment", 'No enrichment named "typo"'],
  ] as const)(
    "%s rejects, and the overlay waiting on the style in its slot is drawn all the same",
    async (verb, message) => {
      renderer.startsUnloaded = true;
      const { fake, map } = build();
      const held = verb === "setOverlay" ? overlay : hillshade;
      const waiting =
        verb === "setOverlay"
          ? map.setOverlaySpecification(held as never)
          : map.addEnrichmentSpecification({ ...held, slug: "typo" } as never);

      await expect(map[verb]("typo")).rejects.toThrow(message);
      fake.finishStyle();
      await waiting;

      expect(layerIds(fake)).toEqual(
        verb === "setOverlay" ? ["slope-fill"] : expect.arrayContaining([expect.any(String)]),
      );
    },
  );
});

describe("an overlay you already hold", () => {
  /** The two manifest entries the fetching form resolves, as a caller holding them passes them. */
  const slope = overlay as unknown as Overlay;
  const hill = hillshade as unknown as Overlay;

  /**
   * held builds a further enrichment, for the compositions the manifest fixture cannot show.
   *
   * The fixture carries two overlays and one of them is the classic overlay under test, so
   * stacking two enrichments over it needs sources of their own: sharing `slope-src` would
   * make a removal look independent when it is one source answering to two slots.
   */
  const held = (slug: string): Overlay =>
    ({
      capabilities: { client: { timestamp: false }, server: { timestamp: false } },
      content_type: "application/x-protobuf",
      id: `overlay-${slug}`,
      locales: {},
      slug,
      sources: specification(`${slug}-src`, [
        { id: `${slug}-layer`, sourceLayer: slug, type: "fill" },
      ]).sources,
    }) as unknown as Overlay;

  test("draws what the slug form draws, without reading the manifest", async () => {
    const fetched = build();
    await fetched.map.setOverlay("slope");

    const cached = build();
    await cached.map.setOverlaySpecification(slope);

    expect(cached.fake.layers.map((l) => l.id)).toEqual(fetched.fake.layers.map((l) => l.id));
    expect([...cached.fake.sources.keys()]).toEqual([...fetched.fake.sources.keys()]);

    // The whole reason the pair exists. An application that reads the manifest through its
    // own cache holds these bytes already, and the slug form spends a round trip re-reading
    // them, on a map that, with no terrain switch and no other overlay, would otherwise
    // never need the manifest at all.
    expect(fetched.calls).toEqual(["getLayers"]);
    expect(cached.calls).toEqual([]);
  });

  test("adds the enrichment the slug form adds, under the manifest's own slug", async () => {
    const fetched = build();
    await fetched.map.addEnrichment("hillshade");

    const cached = build();
    await cached.map.addEnrichmentSpecification(hill);

    // The slot is named from `overlay.slug`, so the two forms cannot land anywhere but on
    // the same one, which is what lets a caller mix them and still remove by slug.
    expect(cached.map.getEnrichments()).toEqual(fetched.map.getEnrichments());
    expect(cached.fake.layers.map((l) => l.id)).toEqual(fetched.fake.layers.map((l) => l.id));
    expect(cached.calls).toEqual([]);
  });

  test("replaces the previous classic overlay, and clearOverlay still reaches it", async () => {
    const { map, fake } = build();

    await map.setOverlaySpecification(slope);
    await map.setOverlaySpecification(hill);

    // One slot, so the second replaces the first. A specification mounted by name instead
    // would stack, and two classic overlays repainting the same ground is the composition
    // the exclusivity exists to prevent.
    expect(fake.layers.map((l) => l.id)).toEqual(["hillshade-layer"]);
    expect(fake.sources.has("slope-src")).toBe(false);

    map.clearOverlay();

    expect(fake.layers).toEqual([]);
    expect(fake.sources.size).toBe(0);
  });

  test("setOverlay(null) clears one mounted from bytes in hand", async () => {
    const { map, fake } = build();

    await map.setOverlaySpecification(slope);
    await map.setOverlay(null);

    // The other half of the slot: the clears are written against `slots.OVERLAY`, so they
    // reach whichever form put something there.
    expect(fake.layers).toEqual([]);
    expect(fake.sources.size).toBe(0);
  });

  test("enrichments stack, remove independently, and clear without touching the overlay", async () => {
    const { map, fake } = build();

    await map.setOverlaySpecification(slope);
    await map.addEnrichmentSpecification(held("snow"));
    await map.addEnrichmentSpecification(held("wind"));

    expect(map.getEnrichments()).toEqual(["snow", "wind"]);

    map.removeEnrichment("snow");

    expect(map.getEnrichments()).toEqual(["wind"]);
    expect(fake.sources.has("snow-src")).toBe(false);
    expect(fake.sources.has("wind-src")).toBe(true);

    map.clearEnrichments();

    expect(map.getEnrichments()).toEqual([]);
    expect(fake.sources.has("wind-src")).toBe(false);

    // The classic overlay held its own slot throughout. Mounted by name instead, it would
    // be invisible to all three verbs above, and so would the enrichments.
    expect(fake.layers.map((l) => l.id)).toEqual(["slope-fill"]);
  });
});

describe("the instant pinned for the overlay the server stamps", () => {
  /** The instant the cases pin, and the stamp it writes into an address. */
  const nine = new Date("2026-03-14T09:00:00Z");
  const NINE_STAMP = "timestamp=2026-03-14T09%3A00%3A00.000Z";
  const later = new Date("2026-03-15T18:30:00Z");
  const LATER_STAMP = "timestamp=2026-03-15T18%3A30%3A00.000Z";

  /**
   * overlayOf builds an overlay of one source of one fill layer at every zoom, drawn from `tiles`,
   * whose time the server resolves where `server` says so and the client otherwise.
   */
  const overlayOf = (slug: string, tiles: string[], server = true): Overlay => {
    const [source] = specification(`${slug}-src`, [
      { id: `${slug}-layer`, sourceLayer: slug, type: "fill" },
    ]).sources;

    return {
      capabilities: { client: { timestamp: !server }, server: { timestamp: server } },
      content_type: "application/x-protobuf",
      id: `overlay-${slug}`,
      locales: {},
      slug,
      sources: [{ ...source, tiles }],
    } as unknown as Overlay;
  };

  const snowDepth = overlayOf("snow-depth", ["https://tiles.test/snow-depth/{z}/{x}/{y}?key=pk"]);
  const wind = overlayOf("wind", ["https://tiles.test/wind/{z}/{x}/{y}"]);

  /** The addresses the renderer holds for a source, as the map drew or swapped them. */
  const tilesOf = (fake: FakeMap, id: string): unknown =>
    (fake.getSource(id) as { tiles?: unknown } | undefined)?.tiles;

  test("draws the manifest's own addresses with none pinned", async () => {
    const { fake, map } = build();

    await map.setOverlaySpecification(snowDepth);

    expect(map.getInstant()).toBeNull();
    expect(tilesOf(fake, "snow-depth-src")).toEqual([
      "https://tiles.test/snow-depth/{z}/{x}/{y}?key=pk",
    ]);
  });

  test("asks the overlay drawn for the instant pinned, in place, its layers where they stand", async () => {
    const { fake, map } = build();
    await map.setOverlaySpecification(snowDepth);
    const layers = layerIds(fake);

    await map.setInstant(nine);

    expect(map.getInstant()).toEqual(nine);
    expect(tilesOf(fake, "snow-depth-src")).toEqual([
      `https://tiles.test/snow-depth/{z}/{x}/{y}?key=pk&${NINE_STAMP}`,
    ]);
    expect(fake.setTilesCalls).toEqual(["snow-depth-src"]);
    expect(fake.addSourceCalls).toEqual(["snow-depth-src"]);
    expect(layerIds(fake)).toEqual(layers);
  });

  test("stamps an overlay drawn under a pin as it is drawn", async () => {
    const { fake, map } = build();

    await map.setInstant(nine);
    await map.setOverlaySpecification(wind);

    expect(tilesOf(fake, "wind-src")).toEqual([
      `https://tiles.test/wind/{z}/{x}/{y}?${NINE_STAMP}`,
    ]);
    expect(fake.setTilesCalls).toEqual([]);
  });

  test("asks again as the pin moves, and draws the manifest's own addresses once none is pinned", async () => {
    const { fake, map } = build();
    await map.setOverlaySpecification(wind);

    await map.setInstant(nine);
    await map.setInstant(later);

    expect(tilesOf(fake, "wind-src")).toEqual([
      `https://tiles.test/wind/{z}/{x}/{y}?${LATER_STAMP}`,
    ]);

    await map.setInstant(null);

    expect(map.getInstant()).toBeNull();
    expect(tilesOf(fake, "wind-src")).toEqual(["https://tiles.test/wind/{z}/{x}/{y}"]);
    expect(fake.setTilesCalls).toEqual(["wind-src", "wind-src", "wind-src"]);
  });

  test("asks nothing again for the instant already pinned", async () => {
    const { fake, map } = build();
    await map.setOverlaySpecification(wind);

    await map.setInstant(nine);
    await map.setInstant(new Date(nine.getTime()));
    await map.setInstant(null);
    await map.setInstant(new Date("tomorrow"));

    expect(fake.setTilesCalls).toEqual(["wind-src", "wind-src"]);
  });

  test("stamps an address that holds a timestamp through the rule, in the timestamp's place", async () => {
    const { fake, map } = build();
    const forecast = overlayOf("forecast", [
      "https://tiles.test/forecast/{z}/{x}/{y}?timestamp=2026-01-01T00%3A00%3A00Z&scale=2",
    ]);
    await map.setOverlaySpecification(forecast);

    await map.setInstant(nine);

    expect(tilesOf(fake, "forecast-src")).toEqual([
      `https://tiles.test/forecast/{z}/{x}/{y}?${NINE_STAMP}&scale=2`,
    ]);
  });

  test("draws an enrichment, and a classic overlay whose time the client resolves, as written", async () => {
    const { fake, map } = build();
    const radar = overlayOf("radar", ["https://tiles.test/radar/{z}/{x}/{y}"]);
    const slopes = overlayOf("slopes", ["https://tiles.test/slopes/{z}/{x}/{y}"], false);

    await map.setInstant(nine);
    await map.addEnrichmentSpecification(radar);
    await map.setOverlaySpecification(slopes);
    await map.setInstant(later);

    expect(tilesOf(fake, "radar-src")).toEqual(["https://tiles.test/radar/{z}/{x}/{y}"]);
    expect(tilesOf(fake, "slopes-src")).toEqual(["https://tiles.test/slopes/{z}/{x}/{y}"]);
    expect(fake.setTilesCalls).toEqual([]);
  });

  test("holds the pin over a cleared overlay, for the next one drawn", async () => {
    const { fake, map } = build();
    await map.setOverlaySpecification(snowDepth);
    await map.setInstant(nine);

    await map.setOverlay(null);
    await map.setOverlaySpecification(wind);

    expect(map.getInstant()).toEqual(nine);
    expect(tilesOf(fake, "wind-src")).toEqual([
      `https://tiles.test/wind/{z}/{x}/{y}?${NINE_STAMP}`,
    ]);
  });

  test("keeps the addresses asked for over a base-map switch, for the pin held as it lands", async () => {
    const { fake, map } = build();
    await map.setInstant(nine);
    await map.setOverlaySpecification(wind);
    await map.setInstant(later);

    await map.setStyle("https://example.test/custom.json");

    // Drawn again onto the style that landed, for the pin held then.
    expect(fake.addSourceCalls.filter((id) => id === "wind-src")).toHaveLength(2);
    expect(tilesOf(fake, "wind-src")).toEqual([
      `https://tiles.test/wind/{z}/{x}/{y}?${LATER_STAMP}`,
    ]);

    await map.setInstant(null);
    await map.setStyle("https://example.test/other.json");

    expect(tilesOf(fake, "wind-src")).toEqual(["https://tiles.test/wind/{z}/{x}/{y}"]);
  });

  test("asks the overlay the style before a switch still shows, where the switch never lands", async () => {
    const { fake, map } = build();
    await map.setOverlaySpecification(wind);
    fake.holdsStyles = true;
    const switched = map.setStyle("https://example.test/custom.json").catch(() => undefined);
    await flushMicrotasks();

    await map.setInstant(nine);
    fake.failStyle();
    await switched;
    await flushMicrotasks();

    expect(layerIds(fake)).toContain("wind-layer");
    expect(tilesOf(fake, "wind-src")).toEqual([
      `https://tiles.test/wind/{z}/{x}/{y}?${NINE_STAMP}`,
    ]);
  });

  test("tells a stamped tile refused as any refusal, at the address it was asked at", async () => {
    const { fake, map } = build();
    const told: unknown[] = [];
    map.on("accessrequired", (refusal) => {
      told.push(refusal);
    });
    await map.setOverlaySpecification(wind);
    await map.setInstant(nine);

    const url = `https://tiles.test/wind/3/4/5?${NINE_STAMP}`;
    fake.fire("error", {
      error: Object.assign(new Error("Forbidden"), { status: 403, url }),
      sourceId: "wind-src",
    });

    expect(told).toEqual([{ status: 403, url }]);
  });

  test("pins none for an Invalid Date, and answers a date of the caller's own", async () => {
    const { map } = build();

    await map.setInstant(nine);
    map.getInstant()?.setTime(0);

    expect(map.getInstant()).toEqual(nine);

    await map.setInstant(new Date("tomorrow"));

    expect(map.getInstant()).toBeNull();
  });

  test("is driven by a layers selection, which holds the pin the map is asked for", async () => {
    const { fake, map } = build();
    const selection = new LayersSelectionEngine({ map });
    await map.setOverlaySpecification(wind);

    selection.setInstant(nine);
    await flushMicrotasks();

    expect(selection.getSnapshot().instant).toEqual(nine);
    expect(tilesOf(fake, "wind-src")).toEqual([
      `https://tiles.test/wind/{z}/{x}/{y}?${NINE_STAMP}`,
    ]);
  });
});

describe("finishing a mount", () => {
  const cached = (id: string) =>
    specification(`${id}-src`, [{ id: `${id}-layer`, sourceLayer: id, type: "fill" }]);

  test("fires once the layers are live, carrying the ids they were given", async () => {
    const { map } = build();
    const seen: MountedSpecification[] = [];

    await map.setSpecification("slope", cached("slope"), {
      onMounted: (mounted) => {
        seen.push(mounted);
      },
    });

    // The ids are the payload because a caller cannot spell them in advance: a manifest
    // assigns them a per-source prefix that is not stable. They are also what a companion
    // layer anchors against and what a paint fold is written onto.
    expect(seen).toHaveLength(1);
    expect(seen[0]?.layerIds).toEqual(["slope-layer"]);
    expect(seen[0]?.sourceIds).toEqual(["slope-src"]);
    expect(seen[0]?.specification).toEqual(cached("slope"));
  });

  test("fires again after a style swap, which is where a fold done by hand is lost", async () => {
    const { map } = build();
    const seen: MountedSpecification[] = [];

    await map.setOverlaySpecification(overlay as unknown as Overlay, {
      onMounted: (mounted) => {
        seen.push(mounted);
      },
    });

    await map.setTerrain("satellite");

    // `setStyle` destroys every source and layer, and layers a caller added themselves are
    // not replayed. Without a hook on the replay the mount comes back whole and the
    // caller's half of it does not, silently, because nothing errors when a layer simply
    // is not there any more.
    expect(seen).toHaveLength(2);
    expect(seen[1]).toEqual(seen[0]);
  });

  test("a hook that throws at the call site rejects that mount, leaving the slot drawn", async () => {
    const { map, fake } = build();

    const mounting = map.setSpecification("slope", cached("slope"), {
      onMounted: () => {
        throw new MountayaElementsError("the fold failed");
      },
    });

    // There is a caller awaiting right here and its own hook throwing is its own bug, so
    // the throw goes back where it was written rather than onto an event stream that may
    // have no listener. The slot is drawn and recorded by then either way.
    await expect(mounting).rejects.toThrow(/the fold failed/);
    expect(fake.layers.map((l) => l.id)).toEqual(["slope-layer"]);
    expect(map.getSpecifications()).toEqual(["slope"]);
  });

  test("a hook that throws during a replay is emitted, and the slots after it still run", async () => {
    const { map, fake } = build();
    const errors: string[] = [];
    const ran: string[] = [];

    map.on("error", ({ error }) => {
      errors.push(error.message);
    });

    let drawn = false;
    await map.setSpecification("a", cached("a"), {
      onMounted: () => {
        if (drawn) {
          throw new Error("the fold failed");
        }

        drawn = true;
        ran.push("a");
      },
    });
    await map.setSpecification("b", cached("b"), {
      onMounted: () => {
        ran.push("b");
      },
    });

    expect(ran).toEqual(["a", "b"]);

    await map.setTerrain("satellite");

    // A replay is on behalf of every slot at once and has no caller to reject to. Left
    // loose, the first throw abandons the hooks after it: one caller's broken fold
    // silently costing another its companion layer, on a map that otherwise looks replayed.
    expect(errors).toEqual(["the fold failed"]);
    expect(ran).toEqual(["a", "b", "b"]);
    expect(fake.layers.map((l) => l.id).sort()).toEqual(["a-layer", "b-layer"]);
  });
});

describe("the search highlight", () => {
  /** The layers the highlight drew, in draw order. */
  const highlightLayers = (fake: FakeMap): string[] =>
    layerIds(fake).filter((id) => id.startsWith("mountaya-search-highlight-"));

  /** Waits for the drawing, which is loaded the first time a result is drawn, to draw `id`. */
  const drawn = async (fake: FakeMap, id: string): Promise<void> => {
    await vi.waitFor(
      () => {
        expect(layerIds(fake)).toContain(id);
      },
      { interval: 5, timeout: 10_000 },
    );
  };

  test("draws a picked place in the accent its container is drawn under, above every band", async () => {
    const container = document.createElement("div");
    container.style.setProperty("--mtya-accent", "#E8590C");
    document.body.append(container);
    const { fake, map } = build({ container });
    map.addLayer({ id: "route", source: "own", type: "line" } as never, LayerRank.CHROME - 1);

    map.setSearchHighlight({ kind: "place", point: [6.86, 45.83] });
    await drawn(fake, "mountaya-search-highlight-place");

    expect(layerIds(fake)).toEqual(["route", "mountaya-search-highlight-place"]);
    expect(fake.getLayer("mountaya-search-highlight-place")).toMatchObject({
      layout: { "icon-image": "poi-icon-point-e8590c" },
    });
    container.remove();
  });

  test("pins the map pin where the glyph set holds no point", async () => {
    const icons = {
      ...lucideIconProvider,
      has: (glyph: string) => glyph !== "point" && lucideIconProvider.has(glyph),
    };
    const { fake, map } = build({ icons });

    map.setSearchHighlight({ anchor: [6.5, 45.5], kind: "way" });
    await drawn(fake, "mountaya-search-highlight-place");

    // A container that declares no accent is drawn under the token's own default.
    expect(fake.getLayer("mountaya-search-highlight-place")).toMatchObject({
      layout: { "icon-image": "poi-icon-map-pin-1c7ed6" },
    });
  });

  test("draws one result at a time, a later call replacing what an earlier one drew or would", async () => {
    const { fake, map } = build();

    map.setSearchHighlight({ kind: "place", point: [6.86, 45.83] });
    map.setSearchHighlight({
      anchor: [6.85, 45.82],
      coordinates: [
        [6.8, 45.8],
        [6.9, 45.85],
      ],
      kind: "way",
    });
    await drawn(fake, "mountaya-search-highlight-line");

    expect(highlightLayers(fake)).toEqual([
      "mountaya-search-highlight-halo",
      "mountaya-search-highlight-casing",
      "mountaya-search-highlight-line",
      "mountaya-search-highlight-endpoints",
    ]);

    // A clear takes the result down at once, and a pick it overtook draws nothing after it.
    map.setSearchHighlight({ kind: "place", point: [7, 46] });
    map.setSearchHighlight(null);
    expect(highlightLayers(fake)).toEqual([]);
    expect(fake.getSource("mountaya-search-highlight")).toBeUndefined();

    map.setSearchHighlight({ anchor: [6.5, 45.5], bounds: [6, 45, 7, 46], kind: "way" });
    await drawn(fake, "mountaya-search-highlight-bounds");
    expect(highlightLayers(fake)).toEqual([
      "mountaya-search-highlight-bounds-fill",
      "mountaya-search-highlight-bounds",
    ]);
  });

  test("is drawn again on the base map a switch brings in", async () => {
    const { fake, map } = build();

    map.setSearchHighlight({ category: "PEAK", kind: "poi", point: [6.86, 45.83] });
    await drawn(fake, "mountaya-search-highlight-poi");
    await map.setTerrain("satellite");

    expect(highlightLayers(fake)).toEqual(["mountaya-search-highlight-poi"]);
    expect(fake.getLayer("mountaya-search-highlight-poi")).toMatchObject({
      layout: { "icon-image": "poi-icon-mountain-5d4037" },
    });
  });
});

describe("setTerrain", () => {
  test("replays the desired content onto the new style", async () => {
    const { map, fake } = build();

    await map.setItinerary("itin-1");
    await map.setOverlay("slope");
    expect(fake.layers).toHaveLength(5);

    await map.setTerrain("satellite");

    // The whole reason the desired set is kept apart from the live one. Without the replay
    // this is an empty array, which is the "my overlays vanished when I changed the base
    // map" report every MapLibre integrator eventually files.
    expect(fake.layers.map((l) => l.id).sort()).toEqual([
      "itinerary-line",
      "itinerary-line__road-access-icon",
      "itinerary-line__road-access-stripe",
      "itinerary-point",
      "slope-fill",
    ]);
  });

  test("re-establishes the rank order after the replay, not the replay order", async () => {
    const { map, fake } = build();

    await map.setItinerary("itin-1");
    await map.setOverlay("slope");
    await map.setTerrain("satellite");

    // The itinerary was replayed first and the overlay second, yet the overlay is still
    // underneath: each replayed layer resolves its own anchor rather than appending.
    expect(fake.layers.map((l) => l.id)).toEqual([
      "slope-fill",
      "itinerary-line",
      "itinerary-line__road-access-stripe",
      "itinerary-point",
      "itinerary-line__road-access-icon",
    ]);
  });

  test("replays a preview and a highlight, which tile-backed slots always got for free", async () => {
    const { map, fake } = build();

    map.setPreview({
      coordinates: [
        [6.8, 45.8],
        [6.9, 45.9],
      ],
      type: "LineString",
    });
    map.setHighlight({
      geometry: { coordinates: [6.86, 45.83], type: "Point" },
      properties: {},
      type: "Feature",
    });
    expect(fake.layers.length).toBeGreaterThan(0);

    await map.setTerrain("satellite");

    // What the slots record into the DESIRED registry as well as the LIVE one. A geometry slot
    // recorded live alone would be destroyed by a base-map switch with nothing to put back,
    // silently, because a layer that is simply absent errors on nobody: a reader draws an
    // itinerary preview, changes the base map, and watches it vanish.
    expect(fake.layers.map((l) => l.id).sort()).toEqual([
      "mountaya-highlight-casing",
      "mountaya-highlight-line",
      "mountaya-highlight-point",
      "mountaya-preview-casing",
      "mountaya-preview-line",
    ]);
  });

  test("emphasis is its own slot, so a hover cannot wipe a search result", async () => {
    // The whole reason it is not `setHighlight`. Highlight belongs to search (a result the
    // reader chose stays lit while they decide what to do with it), and emphasis changes on
    // every row a cursor crosses. On one slot, every hover over a table would take the result
    // down, which is not a conflict either caller can see coming.
    const { map, fake } = build();

    map.setHighlight({
      geometry: { coordinates: [6.86, 45.83], type: "Point" },
      properties: {},
      type: "Feature",
    });
    map.setEmphasis({
      geometry: {
        coordinates: [
          [6.8, 45.8],
          [6.9, 45.9],
        ],
        type: "LineString",
      },
      properties: {},
      type: "Feature",
    });

    expect(fake.layers.map((layer) => layer.id).sort()).toEqual([
      "mountaya-emphasis-casing",
      "mountaya-emphasis-line",
      "mountaya-highlight-casing",
      "mountaya-highlight-line",
      "mountaya-highlight-point",
    ]);

    // And it survives a base-map switch, like every other client-side geometry slot.
    await map.setTerrain("satellite");
    expect(fake.layers.map((layer) => layer.id)).toContain("mountaya-emphasis-line");

    map.clearEmphasis();
    expect(fake.layers.map((layer) => layer.id).sort()).toEqual([
      "mountaya-highlight-casing",
      "mountaya-highlight-line",
      "mountaya-highlight-point",
    ]);
  });

  test("does not resurrect a preview that was cleared before the switch", async () => {
    const { map, fake } = build();

    map.setPreview({
      coordinates: [
        [6.8, 45.8],
        [6.9, 45.9],
      ],
      type: "LineString",
    });
    map.setPreview(null);
    await map.setTerrain("satellite");

    // The other half: recording intent is only correct if clearing forgets it. A replay
    // that redrew everything ever asked for would be worse than one that redrew nothing.
    expect(fake.layers).toEqual([]);
  });

  test("switches to the requested terrain's style URL", async () => {
    const { map, fake } = build();

    await map.setTerrain("satellite");

    expect(fake.setStyleCalls).toEqual(["https://tiles.mountaya.com/satellite.json"]);
  });

  test("picks the dark rendition when the map was built for it", async () => {
    const { map, fake } = build({ terrainVariant: "dark" });

    await map.setTerrain("outdoors");

    expect(fake.setStyleCalls).toEqual(["https://tiles.mountaya.com/outdoors-dark.json"]);
  });

  test("re-selecting the current terrain is a no-op", async () => {
    const { map, fake } = build();

    await map.setTerrain("satellite");
    await map.setTerrain("satellite");

    // Not merely wasteful: a redundant setStyle tears down and rebuilds every layer, which
    // the user sees as the whole map flashing.
    expect(fake.setStyleCalls).toHaveLength(1);
  });

  test("names the available terrains when asked for one that does not exist", async () => {
    const { map } = build();

    const missing = map.setTerrain("moon");
    await expect(missing).rejects.toBeInstanceOf(MountayaElementsNotFoundError);
    await expect(missing).rejects.toThrow(/outdoors, satellite/);
  });

  test("a style asked for while a terrain switch reads the manifest is the base map shown", async () => {
    // A terrain switch reads the manifest before it swaps, and a style swaps at once, so the
    // terrain is the older request by the time it could swap and yields to the style.
    const { map, fake } = build();

    const terrain = map.setTerrain("satellite");
    const style = map.setStyle("https://example.test/custom.json");
    await Promise.all([terrain, style]);

    expect(fake.setStyleCalls.at(-1)).toBe("https://example.test/custom.json");
    expect(fake.setStyleCalls).not.toContain("https://tiles.mountaya.com/satellite.json");
  });

  test("a style asked for in the same tick as a terrain switch wins with the manifest read", async () => {
    const { map, fake } = build();
    await map.loadLayers();

    const terrain = map.setTerrain("satellite");
    const style = map.setStyle("https://example.test/custom.json");
    await Promise.all([terrain, style]);

    expect(fake.setStyleCalls.at(-1)).toBe("https://example.test/custom.json");
  });

  test("of two terrain switches asked for while the manifest is read, the later one is shown", async () => {
    const { map, fake } = build();

    await Promise.all([map.setTerrain("satellite"), map.setTerrain("outdoors")]);

    expect(fake.setStyleCalls).toEqual(["https://tiles.mountaya.com/outdoors.json"]);
    // The switch that yields leaves the terrain the map reports alone, so re-selecting the
    // shown one is still a no-op.
    await map.setTerrain("outdoors");
    expect(fake.setStyleCalls).toHaveLength(1);
  });

  test("a terrain switch asked for after a style is the base map shown", async () => {
    // The pin on the other order: the latest request wins, and here it is the terrain.
    const { map, fake } = build();

    const style = map.setStyle("https://example.test/custom.json");
    const terrain = map.setTerrain("satellite");
    await Promise.all([style, terrain]);

    expect(fake.setStyleCalls.at(-1)).toBe("https://tiles.mountaya.com/satellite.json");
  });
});

describe("the terrain's light or dark variant", () => {
  const outdoorsDark = "https://tiles.mountaya.com/outdoors-dark.json";

  test("switches the terrain shown to its other variant, and keeps everything drawn on it", async () => {
    const { fake, map } = build();
    await map.setTerrain("outdoors");
    await map.setSpecification("held", heldSpecification);

    await map.setTerrainVariant("dark");

    expect(fake.setStyleCalls.at(-1)).toBe(outdoorsDark);
    expect(map.getTerrain()).toBe("outdoors");
    expect(map.getTerrainVariant()).toBe("dark");
    expect(layerIds(fake)).toEqual(["held-line"]);
  });

  test("asks for no style where the variant is the one shown, or the terrain draws both alike", async () => {
    const { fake, map } = build();
    await map.setTerrain("satellite");
    await map.setTerrainVariant("light");
    await map.setTerrainVariant("dark");

    expect(fake.setStyleCalls).toEqual(["https://tiles.mountaya.com/satellite.json"]);
    expect(map.getTerrainVariant()).toBe("dark");
  });

  test("under a style of the host's own asks for nothing, and the next terrain asked for is drawn in it", async () => {
    const { fake, map } = build();

    await map.setTerrainVariant("dark");
    expect(fake.setStyleCalls).toEqual([]);

    await map.setTerrain("outdoors");
    expect(fake.setStyleCalls).toEqual([outdoorsDark]);
  });

  test("draws a terrain asked for while the manifest is read in the variant asked for since, with one switch", async () => {
    const { fake, map } = build();

    const switching = map.setTerrain("outdoors");
    const recolouring = map.setTerrainVariant("dark");
    await Promise.all([switching, recolouring]);

    expect(fake.setStyleCalls).toEqual([outdoorsDark]);
    expect(map.getTerrain()).toBe("outdoors");
  });

  test("switches the terrain shown, not a switch to an unknown terrain that was refused", async () => {
    const { fake, map } = build();
    await map.setTerrain("outdoors");
    await expect(map.setTerrain("typo")).rejects.toThrow('No terrain named "typo"');

    await map.setTerrainVariant("dark");

    expect(fake.setStyleCalls).toEqual(["https://tiles.mountaya.com/outdoors.json", outdoorsDark]);
    expect(map.getTerrain()).toBe("outdoors");
    expect(map.getTerrainVariant()).toBe("dark");
  });

  test("keeps the variant asked for when the manifest cannot be read, and the call made again draws it", async () => {
    const { fake, map } = build({ layersFailures: 2, style: undefined });
    map.on("error", () => undefined);
    await flushMicrotasks();

    await expect(map.setTerrainVariant("dark")).rejects.toThrow("layers manifest: 503");
    // Nothing is drawn, so the answer is the variant the next terrain is drawn in.
    expect(map.getTerrainVariant()).toBe("dark");
    expect(fake.setStyleCalls).toEqual([]);

    await map.setTerrainVariant("dark");

    expect(fake.setStyleCalls).toEqual([outdoorsDark]);
    expect(map.getTerrain()).toBe("outdoors");
  });

  test("asks for the variant again once a document of it that did not arrive is asked for again", async () => {
    const { fake, map } = build();
    map.on("error", () => undefined);
    await map.setTerrain("outdoors");
    fake.failingStyles = 1;

    await map.setTerrainVariant("dark");
    expect(map.getTerrain()).toBe("outdoors");
    expect(map.getTerrainVariant()).toBe("light");
    await map.setTerrainVariant("dark");

    expect(fake.setStyleCalls).toEqual([
      "https://tiles.mountaya.com/outdoors.json",
      outdoorsDark,
      outdoorsDark,
    ]);
    expect(map.getTerrainVariant()).toBe("dark");
  });

  test("draws the terrain asked for next in the variant asked for, after a document of it did not arrive", async () => {
    const { fake, map } = build();
    map.on("error", () => undefined);
    await map.setTerrain("outdoors");
    fake.failingStyles = 1;
    await map.setTerrainVariant("dark");
    expect(map.getTerrainVariant()).toBe("light");

    await map.setTerrain("outdoors");

    expect(fake.setStyleCalls.at(-1)).toBe(outdoorsDark);
    expect(map.getTerrainVariant()).toBe("dark");
  });

  test("draws a terrain asked for after a style of the host's own in the variant asked for, after a document of it did not arrive", async () => {
    const { fake, map } = build();
    map.on("error", () => undefined);
    await map.setTerrain("outdoors");
    fake.failingStyles = 1;
    await map.setTerrainVariant("dark");

    await map.setStyle("https://example.test/custom.json");
    expect(map.getTerrainVariant()).toBe("dark");
    await map.setTerrain("outdoors");

    expect(fake.setStyleCalls.at(-1)).toBe(outdoorsDark);
  });

  test("keeps a variant asked for under a style of the host's own while an older call fails", async () => {
    const { fake, map } = build({ layersFailures: 2, style: undefined });
    map.on("error", () => undefined);
    await flushMicrotasks();

    const toDark = map.setTerrainVariant("dark");
    const styling = map.setStyle("https://example.test/custom.json");
    await map.setTerrainVariant("dark");
    await expect(toDark).rejects.toThrow("layers manifest: 503");
    await styling;
    expect(map.getTerrainVariant()).toBe("dark");

    await map.setTerrain("outdoors");
    expect(fake.setStyleCalls.at(-1)).toBe(outdoorsDark);
  });

  test("names the variant of a document that lands after the switch gave up on it, once it lands", async () => {
    const { fake, map } = build();
    map.on("error", () => undefined);
    await map.setTerrain("outdoors");
    fake.holdsStyles = true;

    const switching = map.setTerrainVariant("dark");
    await flushMicrotasks();
    fake.failStyle();
    await switching;
    expect(map.getTerrainVariant()).toBe("light");

    fake.deliverStyle();
    await flushMicrotasks();

    expect(map.getTerrainVariant()).toBe("dark");
    expect(map.getTerrain()).toBe("outdoors");
  });

  test("asks for nothing on a map whose terrain was refused as it was built, and draws the next terrain asked for in the variant", async () => {
    const { fake, map } = build({ style: undefined, terrain: "typo" });
    map.on("error", () => undefined);
    await flushMicrotasks();

    await map.setTerrainVariant("dark");

    expect(fake.setStyleCalls).toEqual([]);
    expect(map.getTerrain()).toBeNull();
    expect(map.getTerrainVariant()).toBe("dark");

    await map.setTerrain("outdoors");
    expect(fake.setStyleCalls).toEqual([outdoorsDark]);
  });

  test("of two calls that both fail, draws the next terrain in the variant the later one asked for", async () => {
    const { fake, map } = build({ layersFailures: 2, style: undefined });
    map.on("error", () => undefined);
    await flushMicrotasks();

    const toDark = map.setTerrainVariant("dark");
    const toLight = map.setTerrainVariant("light");
    await expect(toDark).rejects.toThrow("layers manifest: 503");
    await expect(toLight).rejects.toThrow("layers manifest: 503");
    expect(map.getTerrainVariant()).toBe("light");

    await map.setTerrain("outdoors");
    expect(fake.setStyleCalls).toEqual(["https://tiles.mountaya.com/outdoors.json"]);
  });

  test("of two calls that both fail, names the variant the later one asked for", async () => {
    const { map } = build({ layersFailures: 2, style: undefined, terrainVariant: "dark" });
    map.on("error", () => undefined);
    await flushMicrotasks();

    const toLight = map.setTerrainVariant("light");
    const toDark = map.setTerrainVariant("dark");
    await expect(toLight).rejects.toThrow("layers manifest: 503");
    await expect(toDark).rejects.toThrow("layers manifest: 503");

    expect(map.getTerrainVariant()).toBe("dark");
  });

  test("refuses a variant the manifest does not name as the map is built, before the renderer is", () => {
    const builtBefore = built.length;

    expect(() => build({ terrainVariant: "auto" })).toThrow(
      'new MountayaMap: terrainVariant is "auto"; pass "light" or "dark".',
    );
    expect(built).toHaveLength(builtBefore);
  });

  test("refuses a variant the manifest does not name, and changes nothing", async () => {
    const { fake, map } = build();
    await map.setTerrain("outdoors");

    await expect(map.setTerrainVariant("sepia" as never)).rejects.toThrow(
      'setTerrainVariant: variant is "sepia"; pass "light" or "dark".',
    );
    expect(map.getTerrainVariant()).toBe("light");
    expect(fake.setStyleCalls).toHaveLength(1);
  });
});

describe("getTerrain", () => {
  test("answers the terrain the map was built on, once the manifest has named it", async () => {
    const { map } = build({ style: undefined, terrain: "satellite" });

    // Nothing is known of the catalogue yet, so no terrain is claimed.
    expect(map.getTerrain()).toBeNull();

    await map.loadLayers();
    await flushMicrotasks();

    // The catalogue lists `outdoors` first: the answer is the terrain the map was asked for.
    expect(map.getTerrain()).toBe("satellite");
  });

  test("answers the catalogue's first terrain for a map built with none named", async () => {
    const { map } = build({ style: undefined });

    await map.loadLayers();
    await flushMicrotasks();

    expect(map.getTerrain()).toBe("outdoors");
  });

  test("answers null under a style of the host's own, and the terrain switched to after it", async () => {
    const { map } = build();
    expect(map.getTerrain()).toBeNull();

    await map.setTerrain("satellite");
    expect(map.getTerrain()).toBe("satellite");

    await map.setStyle("https://example.test/custom.json");
    expect(map.getTerrain()).toBeNull();
  });

  test("is what a layers picker over the map marks as its manifest lands", async () => {
    const { fake, map } = build({ style: undefined, terrain: "satellite" });
    const picker = new LayersSelectionEngine({ map });
    const release = picker.subscribe(() => undefined);

    await map.loadLayers();
    await flushMicrotasks();

    // The picker reads the map and never drives it: the one style asked for is the map's own.
    expect(picker.getSnapshot().terrain).toBe("satellite");
    expect(fake.setStyleCalls).toEqual(["https://tiles.mountaya.com/satellite.json"]);

    release();
  });
});

describe("the layers manifest", () => {
  test("is fetched once and shared by every slug lookup", async () => {
    const { map, calls } = build();

    await map.loadLayers();
    await map.setOverlay("slope");
    await map.setTerrain("satellite");
    await map.loadLayers();

    expect(calls.filter((call) => call === "getLayers")).toHaveLength(1);
  });

  test("names the available overlays when asked for one that does not exist", async () => {
    const { map } = build();

    const missing = map.setOverlay("snow-depth");
    await expect(missing).rejects.toBeInstanceOf(MountayaElementsNotFoundError);
    await expect(missing).rejects.toThrow(
      'No classic overlay named "snow-depth". Available: slope, aspect.',
    );
  });

  test("names the available enrichments when asked for one that does not exist", async () => {
    const { map } = build();

    const missing = map.addEnrichment("snow-depth");
    await expect(missing).rejects.toBeInstanceOf(MountayaElementsNotFoundError);
    await expect(missing).rejects.toThrow(
      'No enrichment named "snow-depth". Available: hillshade, contours.',
    );
  });

  test("setOverlay refuses an enrichment's slug, which would take the slot classic overlays share", async () => {
    const { fake, map } = build();

    const refused = map.setOverlay("hillshade");

    await expect(refused).rejects.toBeInstanceOf(MountayaElementsNotFoundError);
    await expect(refused).rejects.toThrow(
      'No classic overlay named "hillshade": it is an enrichment, which addEnrichment draws. ' +
        "Available: slope, aspect.",
    );
    expect(fake.layers).toEqual([]);
  });

  test("addEnrichment refuses a classic overlay's slug, which would stack two of them", async () => {
    const { fake, map } = build();
    await map.setOverlay("slope");

    const refused = map.addEnrichment("aspect");

    await expect(refused).rejects.toBeInstanceOf(MountayaElementsNotFoundError);
    await expect(refused).rejects.toThrow(
      'No enrichment named "aspect": it is a classic overlay, which setOverlay draws. ' +
        "Available: hillshade, contours.",
    );
    expect(map.getEnrichments()).toEqual([]);
    expect(layerIds(fake)).toEqual(["slope-fill"]);
  });

  test("answers undefined synchronously until it has resolved, and the catalogue after", async () => {
    const { calls, map } = build();

    // Nothing has read it, so there is nothing to answer with, and crucially the read does
    // not go and get one. A caller polling this in a render would otherwise issue a request
    // per frame, which is the failure the contract sentence exists to prevent.
    expect(map.getLayers()).toBeUndefined();
    expect(calls.filter((call) => call === "getLayers")).toHaveLength(0);

    const resolved = await map.loadLayers();

    // The same object the promise resolved, not a copy: this is a second way to reach one
    // catalogue rather than a second catalogue.
    expect(map.getLayers()).toBe(resolved);
    expect(calls.filter((call) => call === "getLayers")).toHaveLength(1);
  });

  test("fills the synchronous read for a caller who was not the first to ask", async () => {
    const { map } = build();

    // Two readers race the same cold manifest. The second awaits the memoized promise rather
    // than starting its own, so if the value were stored by the CALLER rather than inside the
    // chain, whichever of them resolved second would leave the field unset for everyone.
    const [first, second] = await Promise.all([map.loadLayers(), map.loadLayers()]);

    expect(first).toBe(second);
    expect(map.getLayers()).toBe(first);
  });
});

describe("the studio scope the manifest is read for", () => {
  /** A manifest read that a case settles by hand, and the arguments it was asked with. */
  const heldReads = (client: { tiles: object }) => {
    const reads: {
      readonly args: unknown;
      readonly resolve: (layers: Layers) => void;
      readonly reject: (error: unknown) => void;
    }[] = [];
    Object.assign(client.tiles, {
      getTileLayers: (args: unknown) =>
        new Promise<{ data: Layers }>((resolve, reject) => {
          reads.push({ args, reject, resolve: (layers) => resolve({ data: layers }) });
        }),
    });

    return reads;
  };

  const catalogue = (slug: string): Layers =>
    ({ overlays: [], terrains: [{ slug }] }) as unknown as Layers;

  test("reads the manifest for the organization it names, and the read that names none by default", async () => {
    const { client, map } = build();
    const reads = heldReads(client);

    void map.loadLayers();
    map.setLayersOrganization("org-1");
    void map.loadLayers();

    expect(reads.map((read) => read.args)).toEqual([{}, { query: { organization_id: "org-1" } }]);
  });

  test("drops the manifest held and tells layerschange, then tells it again as the new scope's lands", async () => {
    const { client, map } = build();
    const reads = heldReads(client);
    const changes: unknown[] = [];
    map.on("layerschange", () => changes.push(map.getLayers()));
    const personal = catalogue("personal");
    const scoped = catalogue("scoped");

    const first = map.loadLayers();
    reads[0]?.resolve(personal);
    await first;
    map.setLayersOrganization("org-1");
    const second = map.loadLayers();
    reads[1]?.resolve(scoped);

    await expect(second).resolves.toBe(scoped);
    expect(map.getLayers()).toBe(scoped);
    expect(changes).toEqual([personal, undefined, scoped]);
  });

  test("drops a read that lands for the scope before, and answers its readers the current scope's", async () => {
    // The race the method exists for: a read still out for the personal scope lands after the
    // switch, holding a catalogue whose overlays the organization's scope may not draw.
    const { client, map } = build();
    const reads = heldReads(client);
    const changes: unknown[] = [];
    map.on("layerschange", () => changes.push(map.getLayers()));
    const stale = catalogue("stale");
    const scoped = catalogue("scoped");

    const waiting = map.loadLayers();
    map.setLayersOrganization("org-1");
    reads[0]?.resolve(stale);
    await vi.waitFor(() => expect(reads).toHaveLength(2));

    // The stale read was kept by nobody and told to nobody.
    expect(map.getLayers()).toBeUndefined();
    expect(changes).toEqual([]);
    expect(reads[1]?.args).toEqual({ query: { organization_id: "org-1" } });

    reads[1]?.resolve(scoped);

    await expect(waiting).resolves.toBe(scoped);
    expect(map.getLayers()).toBe(scoped);
    expect(changes).toEqual([scoped]);
  });

  test("reports no failure of a read for the scope before, which says nothing of the current one", async () => {
    const { client, map } = build();
    const reads = heldReads(client);
    const scoped = catalogue("scoped");

    const waiting = map.loadLayers();
    map.setLayersOrganization("org-1");
    reads[0]?.reject(new Error("layers manifest: 404"));
    await vi.waitFor(() => expect(reads).toHaveLength(2));
    reads[1]?.resolve(scoped);

    await expect(waiting).resolves.toBe(scoped);
  });

  test("changes nothing for the scope it already reads for, an empty id reading as none", async () => {
    const { client, map } = build();
    const reads = heldReads(client);
    const changes: unknown[] = [];
    map.on("layerschange", () => changes.push(map.getLayers()));
    const held = catalogue("held");

    const first = map.loadLayers();
    reads[0]?.resolve(held);
    await first;
    map.setLayersOrganization(null);
    map.setLayersOrganization("");

    expect(map.getLayers()).toBe(held);
    expect(changes).toEqual([held]);
    await expect(map.loadLayers()).resolves.toBe(held);
    expect(reads).toHaveLength(1);
  });

  test("tells nothing for a switch while nothing is held, since getLayers answers the same", () => {
    const { map } = build();
    const changes: unknown[] = [];
    map.on("layerschange", () => changes.push(map.getLayers()));

    map.setLayersOrganization("org-1");

    expect(changes).toEqual([]);
  });

  test("does nothing on a destroyed map", async () => {
    const { client, map } = build();
    const reads = heldReads(client);
    map.destroy();

    map.setLayersOrganization("org-1");

    expect(reads).toEqual([]);
    expect(map.getLayers()).toBeUndefined();
  });

  test("a destroyed map answers the manifest it holds, and reads none", async () => {
    const { client, map } = build();
    const reads = heldReads(client);
    const held = catalogue("held");
    const first = map.loadLayers();
    reads[0]?.resolve(held);
    await first;

    map.destroy();

    await expect(map.loadLayers()).resolves.toBe(held);
    expect(map.getLayers()).toBe(held);
    expect(reads).toHaveLength(1);
  });

  test("a destroyed map holding no manifest refuses a load, and reads none", async () => {
    const { client, map } = build();
    const reads = heldReads(client);
    const failed = map.loadLayers();
    reads[0]?.reject(new Error("layers manifest: 503"));
    await expect(failed).rejects.toThrow("layers manifest: 503");

    map.destroy();
    const refused = map.loadLayers();

    await expect(refused).rejects.toBeInstanceOf(MountayaElementsError);
    await expect(refused).rejects.toThrow(
      "loadLayers: the map is destroyed and holds no layers manifest",
    );
    expect(map.getLayers()).toBeUndefined();
    expect(reads).toHaveLength(1);
  });
});

describe("zoom-range easing", () => {
  test("eases into range when the overlay resolves at another zoom", async () => {
    const { map, fake } = build();
    fake.setZoom(6);

    await map.setOverlay("slope");

    // Without this the overlay is on, renders nothing, and reports nothing, which reads as
    // a dead control rather than as a zoom problem.
    expect(fake.easeToCalls).toEqual([{ duration: 250, zoom: 10 }]);
  });

  test("does not move the camera when the zoom is already in range", async () => {
    const { map, fake } = build();
    fake.setZoom(12);

    await map.setOverlay("slope");

    expect(fake.easeToCalls).toEqual([]);
  });

  test("eases down to the maximum when the camera is zoomed in past it", async () => {
    const { map, fake } = build();
    fake.setZoom(18);

    await map.setOverlay("slope");

    expect(fake.easeToCalls).toEqual([{ duration: 250, zoom: 14 }]);
  });

  test("easeIntoZoomRange gives the same move to a specification you mounted yourself", async () => {
    const { map, fake } = build();
    fake.setZoom(6);

    const spec = specification(
      "cached-slope-src",
      [{ id: "cached-slope-layer", sourceLayer: "slope", type: "fill" }],
      { max: 14, min: 10 },
    );
    await map.setSpecification("cached-slope", spec);

    // The mount leaves the camera where it is, as every other `set` does: an application
    // driving its own camera is not overruled by a layer arriving.
    expect(fake.easeToCalls).toEqual([]);

    map.easeIntoZoomRange(spec);

    // Asked for, the move is the one `setOverlay` makes: without it the layer is mounted,
    // renders nothing and reports nothing, which reads as a dead control.
    expect(fake.easeToCalls).toEqual([{ duration: 250, zoom: 10 }]);
  });

  test("easeIntoZoomRange leaves the camera alone when the window already holds it", () => {
    const { map, fake } = build();
    fake.setZoom(12);

    map.easeIntoZoomRange(specification("cached-slope-src", [], { max: 14, min: 10 }));

    expect(fake.easeToCalls).toEqual([]);
  });

  test("easeIntoZoomRange leaves the camera alone when no layer paints at all", () => {
    // Sources with no layer draw nothing at any zoom, and a lurch to one of their windows would
    // be worse than a blank the caller can at least explain.
    const { map, fake } = build();
    fake.setZoom(6);

    const low = specification("low-src", [], { max: 8, min: 0 });
    const high = specification("high-src", [], { max: 14, min: 12 });

    map.easeIntoZoomRange({ sources: [...low.sources, ...high.sources] });

    expect(fake.easeToCalls).toEqual([]);
  });

  test("easeIntoZoomRange keeps a camera the layers paint at, past the source's own zoom", () => {
    // The points-of-interest shape: tiles served from 7 to 15 and overzoomed past it, layers
    // drawn from 7 to 22. A camera at 18 is looking at painted features, and easing it out to
    // 15 would be the facade reading the wrong bound.
    const { map, fake } = build();
    fake.setZoom(18);

    map.easeIntoZoomRange(
      specification(
        "pois-src",
        [{ id: "pois-layer", sourceLayer: "poi_food", type: "symbol", zoom: { max: 22, min: 7 } }],
        { max: 15, min: 7 },
      ),
    );

    expect(fake.easeToCalls).toEqual([]);
  });

  test("easeIntoZoomRange eases up to the lowest layer floor across every source", () => {
    const { map, fake } = build();
    fake.setZoom(3);

    const trails = specification(
      "trails-src",
      [{ id: "trails-line", sourceLayer: "trails", zoom: { max: 22, min: 9 } }],
      { max: 15, min: 7 },
    );
    const huts = specification(
      "huts-src",
      [{ id: "huts-symbol", sourceLayer: "huts", zoom: { max: 18, min: 8 } }],
      { max: 14, min: 6 },
    );

    map.easeIntoZoomRange({ sources: [...trails.sources, ...huts.sources] });

    expect(fake.easeToCalls).toEqual([{ duration: 250, zoom: 8 }]);
  });

  test("easeIntoZoomRange takes a bare window, and eases up to its minimum", () => {
    // The form a caller holds when they read one layer of the manifest, or a layer of their
    // own: MapLibre's own spelling, so it passes straight through with no translation.
    const { map, fake } = build();
    fake.setZoom(6);

    map.easeIntoZoomRange({ maxzoom: 14, minzoom: 10 });

    expect(fake.easeToCalls).toEqual([{ duration: 250, zoom: 10 }]);
  });

  test("easeIntoZoomRange eases a bare window down to its maximum", () => {
    const { map, fake } = build();
    fake.setZoom(18);

    map.easeIntoZoomRange({ maxzoom: 14, minzoom: 10 });

    expect(fake.easeToCalls).toEqual([{ duration: 250, zoom: 14 }]);
  });

  test("easeIntoZoomRange leaves the camera alone when a bare window already holds it", () => {
    const { map, fake } = build();
    fake.setZoom(12);

    map.easeIntoZoomRange({ maxzoom: 14, minzoom: 10 });

    expect(fake.easeToCalls).toEqual([]);
  });

  test("easeIntoZoomRange ignores a window with nothing in it", () => {
    // A maximum below its minimum names no zoom at all. Easing to either bound would be a
    // lurch that satisfies neither, exactly as with sources that overlap on nothing.
    const { map, fake } = build();
    fake.setZoom(6);

    map.easeIntoZoomRange({ maxzoom: 8, minzoom: 12 });

    expect(fake.easeToCalls).toEqual([]);
  });
});

describe("idempotence", () => {
  test("mounting the same specification twice leaves one copy", async () => {
    const { map, fake } = build();

    await map.setItinerary("itin-1");
    await map.setItinerary("itin-1");

    expect(fake.layers.map((l) => l.id)).toEqual([
      "itinerary-line",
      "itinerary-line__road-access-stripe",
      "itinerary-point",
      "itinerary-line__road-access-icon",
    ]);
  });

  test("setItineraries(true) twice fetches once", async () => {
    const { map, fake } = build();

    await map.setItineraries(true);
    await map.setItineraries(true);

    expect(fake.layers.map((l) => l.id)).toEqual([
      "itineraries-line",
      "itineraries-line__road-access-stripe",
      "itineraries-line__road-access-icon",
    ]);
  });

  test("destroy is safe to call twice", () => {
    const { map } = build();

    map.destroy();
    expect(() => map.destroy()).not.toThrow();
  });

  test("destroy detaches every MapLibre listener it attached", () => {
    const { map, fake } = build();
    expect(fake.listenerCount()).toBeGreaterThan(0);

    map.destroy();

    // Not tidiness. `setStyle` leaves listeners attached, so they accumulate across every
    // setTerrain, and each handler here is an inline arrow that could not be passed back to
    // `map.off` without one object holding the reference.
    expect(fake.listenerCount()).toBe(0);
  });

  test("a terrain switch does not accumulate listeners", async () => {
    const { map, fake } = build();
    const afterFirst = fake.listenerCount();

    await map.setTerrain("satellite");
    await map.setTerrain("outdoors");

    // The failure this catches is silent and unbounded: MapLibre keeps listeners across a
    // style swap, so re-binding on each one would double the handler count per switch and
    // fire every callback twice, then three times.
    expect(fake.listenerCount()).toBe(afterFirst);
  });
});

describe("events", () => {
  test("on returns an unsubscribe", () => {
    const { map, fake } = build();
    const seen: unknown[] = [];

    const off = map.on("moveend", (camera) => seen.push(camera));
    fake.fire("moveend");
    off();
    fake.fire("moveend");

    expect(seen).toHaveLength(1);
  });

  test("move arrives per frame through a gesture, carrying the live pose", () => {
    // The reason the two channels exist. A compass told only at the end of a drag stands
    // still through it and then snaps, which reads as a broken control rather than a
    // deliberate one.
    const { map, fake } = build();
    const seen: Camera[] = [];

    map.on("move", (camera) => seen.push(camera));

    for (const zoom of [12.4, 13.1, 13.9]) {
      fake.setZoom(zoom);
      fake.fire("move");
    }

    expect(seen.map((camera) => camera.zoom)).toEqual([12.4, 13.1, 13.9]);
    expect(seen[0]).toEqual({ bearing: 0, center: [6.86, 45.83], pitch: 0, zoom: 12.4 });
  });

  test("moveend arrives once, at the settle, and not on the frames before it", () => {
    // The other half of the same split: an area-scoped query on this channel runs once per
    // gesture, where the same handler on `move` would run once per frame of it.
    const { map, fake } = build();
    const live: number[] = [];
    const settled: number[] = [];

    map.on("move", (camera) => live.push(camera.zoom));
    map.on("moveend", (camera) => settled.push(camera.zoom));

    fake.setZoom(14);
    fake.fire("move");
    fake.fire("move");
    fake.fire("moveend");

    expect(live).toEqual([14, 14]);
    expect(settled).toEqual([14]);
  });

  test("unsubscribing one camera channel leaves the other attached", () => {
    // They are separate subscriptions on one gesture, so releasing a live readout must not
    // silence a settled one that a different control is holding.
    const { map, fake } = build();
    const live: number[] = [];
    const settled: number[] = [];

    const offLive = map.on("move", (camera) => live.push(camera.zoom));
    map.on("moveend", (camera) => settled.push(camera.zoom));

    offLive();
    fake.fire("move");
    fake.fire("moveend");

    expect(live).toEqual([]);
    expect(settled).toHaveLength(1);
  });

  test("reclassifies an entitlement refusal as accessrequired, not error", () => {
    const { map, fake } = build();
    const refusals: { status: number }[] = [];
    const errors: unknown[] = [];

    map.on("accessrequired", (payload) => refusals.push(payload));
    map.on("error", (payload) => errors.push(payload));

    const refusal = Object.assign(new Error("Forbidden"), {
      status: 403,
      url: "https://tiles.mountaya.com/v1/overlays/slope/8/1/2",
    });
    fake.fire("error", { error: refusal });

    // The distinction an application needs to show an access notice rather than "the map
    // broke". Both look identical in MapLibre's own error channel.
    expect(refusals).toEqual([
      { status: 403, url: "https://tiles.mountaya.com/v1/overlays/slope/8/1/2" },
    ]);
    expect(errors).toEqual([]);
  });

  test("a refusal stands for its source until a tile of it loads, and its end is told once", () => {
    const { map, fake } = build();
    fake.addSource("slope", { type: "vector" });
    fake.addSource("zones", { type: "vector" });
    const told: string[] = [];
    map.on("accessrequired", () => told.push(`required ${String(map.isAccessRequired())}`));
    map.on("accessrestored", () => told.push(`restored ${String(map.isAccessRequired())}`));
    const refused = { status: 402, url: "https://tiles.mountaya.com/v1/overlays/slope/8/1/2" };

    expect(map.isAccessRequired()).toBe(false);
    fake.fire("error", { error: refused, sourceId: "slope" });
    fake.fire("error", { error: refused, sourceId: "zones" });
    fake.fire("sourcedata", { dataType: "source", sourceId: "slope", tile: {} });
    expect(map.isAccessRequired()).toBe(true);
    fake.fire("sourcedata", { dataType: "source", sourceId: "zones", tile: {} });
    fake.fire("sourcedata", { dataType: "source", sourceId: "zones", tile: {} });

    // Told as standing as it is reported, and as over as its end is.
    expect(told).toEqual(["required true", "required true", "restored false"]);
    expect(map.isAccessRequired()).toBe(false);
  });

  test("a refusal that names no source stands until the next style loads", () => {
    const { map, fake } = build();
    const restored = vi.fn();
    map.on("accessrestored", restored);

    fake.fire("error", { error: { status: 401, url: "https://tiles.mountaya.com/sprite.json" } });
    fake.fire("sourcedata", { dataType: "source", sourceId: "slope", tile: {} });
    expect(map.isAccessRequired()).toBe(true);

    fake.fire("style.load");
    expect(map.isAccessRequired()).toBe(false);
    expect(restored).toHaveBeenCalledTimes(1);
  });

  test("a source that left the style takes its refusal with it at the next answer", () => {
    const { map, fake } = build();
    const restored = vi.fn();
    map.on("accessrestored", restored);
    fake.addSource("slope", { type: "vector" });

    fake.fire("error", {
      error: { status: 403, url: "https://tiles.mountaya.com/x" },
      sourceId: "slope",
    });
    fake.removeSource("slope");
    fake.fire("sourcedata", { dataType: "source", sourceId: "zones", tile: {} });

    expect(map.isAccessRequired()).toBe(false);
    expect(restored).toHaveBeenCalledTimes(1);
  });

  test("a genuine failure still arrives on error", () => {
    const { map, fake } = build();
    const errors: { error: Error }[] = [];

    map.on("error", (payload) => errors.push(payload));
    fake.fire("error", { error: new Error("WebGL context lost") });

    expect(errors).toHaveLength(1);
    expect(errors[0]?.error.message).toBe("WebGL context lost");
  });

  test("a lost WebGL context reaches the error listeners once, as an error of the family", () => {
    // MapLibre reports the loss as its own `webglcontextlost` event and never on `error`, so a
    // host listening for failures alone would hear nothing as the canvas goes blank.
    const { map, fake } = build();
    const errors: Error[] = [];
    const refusals = vi.fn();
    map.on("error", ({ error }) => errors.push(error));
    map.on("accessrequired", refusals);
    const lost = new Event("webglcontextlost");

    fake.fire("webglcontextlost", { originalEvent: lost, type: "webglcontextlost" });

    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(MountayaElementsError);
    expect(errors[0]?.message).toBe(
      "The map lost its WebGL context, so its canvas is blank. The browser restores a lost " +
        "context on its own when it can, and the map redraws then; if it stays blank, destroy " +
        "the map and build it again.",
    );
    expect(errors[0]?.cause).toBe(lost);
    expect(refusals).not.toHaveBeenCalled();
  });

  test("hit-tests nothing on hover until something is listening for it", async () => {
    // This runs on every pointer move. `emit` drops an event nobody listens for, but a payload
    // is built before the call, so without this guard a map that is merely drawn on pays a
    // hit-test per frame for its whole life.
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number =>
      frames.push(callback),
    );
    const { map, fake } = build();

    await map.setItinerary("itin-1");
    fake.fire("mousemove", { lngLat: { lat: 45.83, lng: 6.86 }, point: { x: 1, y: 2 } });

    // No frame is even asked for, so there is nothing left waiting to run.
    expect(frames).toEqual([]);
    expect(fake.queryCount).toBe(0);

    map.on("featurehover", () => {});
    fake.fire("mousemove", { lngLat: { lat: 45.83, lng: 6.86 }, point: { x: 1, y: 2 } });
    for (const frame of frames.splice(0)) {
      frame(0);
    }

    expect(fake.queryCount).toBe(1);
  });

  test("hands on a longitude read over a copy of the world within [-180, 180]", async () => {
    const { map, fake } = build();
    const heard: unknown[] = [];
    map.on("click", ({ lngLat }) => heard.push(["click", lngLat]));
    map.on("contextmenu", ({ lngLat }) => heard.push(["contextmenu", lngLat]));
    map.on("featurehover", ({ lngLat }) => heard.push(["featurehover", lngLat]));

    const overACopy = { lngLat: { lat: 45, lng: 190 }, point: { x: 1, y: 2 } };
    fake.fire("click", overACopy);
    fake.fire("contextmenu", overACopy);
    fake.fire("mouseout", { lngLat: { lat: 45, lng: -190 }, point: { x: 1, y: 2 } });
    await flushMicrotasks();

    expect(heard).toEqual([
      ["featurehover", [170, 45]],
      ["click", [-170, 45]],
      ["contextmenu", [-170, 45]],
    ]);
  });

  test("hit-tests nothing on click until something is listening, and still emits click", async () => {
    // The cheap half must survive the guard: `click` carries coordinates and is what most
    // callers actually want, so it cannot be gated behind `featureclick` having a listener.
    //
    // An itinerary is mounted first so the rank registry is non-empty: queryLayers
    // early-returns when nothing it holds is live, which would make this pass either way.
    const { map, fake } = build();
    const clicks: unknown[] = [];

    await map.setItinerary("itin-1");
    map.on("click", (payload) => clicks.push(payload));
    fake.fire("click", { lngLat: { lat: 45.83, lng: 6.86 }, point: { x: 1, y: 2 } });
    // A click is told once every listener of the gesture has run, a microtask later.
    await flushMicrotasks();

    expect(clicks).toHaveLength(1);
    expect(fake.queryCount).toBe(0);

    map.on("featureclick", () => {});
    fake.fire("click", { lngLat: { lat: 45.83, lng: 6.86 }, point: { x: 1, y: 2 } });
    await flushMicrotasks();

    expect(fake.queryCount).toBe(1);
  });
});

describe("the camera options handed to MapLibre", () => {
  test("names no camera key it was not given", () => {
    // MapLibre merges over its defaults with Object.assign, which COPIES a key holding
    // undefined rather than skipping it. Its constructor then calls jumpTo with the key
    // always present, and jumpTo coerces: `+undefined` is NaN, a NaN bearing yields a NaN
    // projection matrix, and the map paints a blank canvas with nothing thrown. The
    // package's own quickstart passes center and zoom only, so this is that path.
    const { fake } = build({ bearing: undefined, center: undefined, pitch: undefined });

    expect("bearing" in fake.options).toBe(false);
    expect("pitch" in fake.options).toBe(false);
    expect("center" in fake.options).toBe(false);
  });

  test("passes a camera key it WAS given, including a deliberate zero", () => {
    // Zero is a real bearing and a real pitch. Stripping falsy rather than undefined would
    // silently drop north-up-and-flat, which is the most common thing anyone asks for.
    const { fake } = build({ bearing: 0, pitch: 0, zoom: 12 });

    expect(fake.options.bearing).toBe(0);
    expect(fake.options.pitch).toBe(0);
    expect(fake.options.zoom).toBe(12);
  });
});

describe("query", () => {
  test("elevationAt reads the Data API through the injected client", async () => {
    const { map } = build();

    // Not read off the map: a rendered terrain is a shaded image, not a height field.
    await expect(map.elevationAt([6.86, 45.83])).resolves.toBe(1834);
  });

  test("elevationAt asks for the one field it returns", async () => {
    const { map, dataCalls } = build();

    await map.elevationAt([6.86, 45.83]);

    // The assertion is on the REQUEST. A sample also carries slope, aspect, its octant, a
    // steepness band and a distance; dropping the selection would answer the same number
    // and quietly pay for five more fields per call, which no assertion on the result
    // could see.
    expect(dataCalls[0]?.select).toEqual({ samples: { elevation: true } });
  });

  test("featuresAt scopes to our layers and skips ids not in the live style", async () => {
    const { fake, map } = build();
    await map.setItinerary("itin-1");
    fake.rendered = [
      { layer: { id: "itinerary-line" }, properties: { name: "ours" } },
      { layer: { id: "basemap-road" }, properties: { name: "the base map's" } },
    ];
    // A layer the registry still ranks and the style has lost, as for a beat in a base-map
    // switch. MapLibre throws on an id it does not hold where it could have skipped it.
    fake.removeLayer("itinerary-point");

    // Answered as a GeoJSON feature naming the layer that drew it, never the renderer's object.
    expect(map.featuresAt([10, 10])).toStrictEqual([
      {
        geometry: undefined,
        layer: "itinerary-line",
        properties: { name: "ours" },
        type: "Feature",
      },
    ]);
    expect(fake.queries).toEqual([
      {
        layers: [
          "itinerary-line",
          "itinerary-line__road-access-stripe",
          "itinerary-line__road-access-icon",
        ],
        point: [10, 10],
      },
    ]);
  });

  test("featuresAt asks the renderer nothing while nothing of ours is drawn", () => {
    const { fake, map } = build();

    expect(map.featuresAt([10, 10])).toEqual([]);
    expect(fake.queryCount).toBe(0);
  });

  test("a query asks about a layer placed again at its rank where it was, and at another rank last", () => {
    // The layers a query names are in the order the map placed them. A layer placed again at the
    // rank it holds was not placed anew, while one moved to another rank was.
    const { fake, map } = build();
    const own = (id: string) => ({ id, source: "own", type: "line" }) as never;
    map.addLayer(own("itinerary-line"), LayerRank.ITINERARY_LINE);
    map.addLayer(own("itinerary-point"), LayerRank.ITINERARY_POINT);
    map.addLayer(own("hut"), LayerRank.POI);

    map.addLayer(own("itinerary-line"), LayerRank.ITINERARY_LINE);
    map.featuresAt([1, 2]);
    map.addLayer(own("itinerary-line"), LayerRank.ITINERARY_POINT);
    map.featuresAt([1, 2]);
    map.itinerariesAt([1, 2]);

    expect(fake.queries.map(({ layers }) => layers)).toEqual([
      ["itinerary-line", "itinerary-point", "hut"],
      ["itinerary-point", "hut", "itinerary-line"],
      ["itinerary-point", "itinerary-line"],
    ]);
  });

  test("poisAt and zonesAt answer for the layers of their own rank alone", async () => {
    const { fake, map } = build();
    await map.setZones(true);
    map.addLayer({ id: "hut", source: "own", type: "symbol" } as never, LayerRank.POI);
    fake.rendered = [
      { layer: { id: "zone-fill" }, properties: { kind: "zone" } },
      { layer: { id: "hut" }, properties: { kind: "poi" } },
    ];

    expect(map.zonesAt([1, 2])).toEqual([
      { layer: "zone-fill", properties: { kind: "zone" }, type: "Feature" },
    ]);
    expect(map.poisAt([1, 2])).toEqual([
      { layer: "hut", properties: { kind: "poi" }, type: "Feature" },
    ]);
  });

  test("project and unproject answer pairs, read off the renderer", () => {
    const { map } = build();

    expect(map.project([6, 45])).toEqual([60, 450]);
    expect(map.unproject([60, 450])).toEqual([6, 45]);
  });
});

describe("the rank vocabulary", () => {
  test("is the one exported from this package", () => {
    // Guards against a second copy of the ordering drifting into existence: the ranks the
    // façade inserts against and the ranks a consumer reads must be the same enum.
    expect(LayerRank.OVERLAY).toBeLessThan(LayerRank.ITINERARY_LINE);
  });
});

describe("Data API results", () => {
  test("add accumulates, and each handle removes independently", async () => {
    const { map, fake } = build();

    const first = await map.addIsochrones({
      activity: "HIKING_AND_TRAIL",
      locations: [[6.86, 45.83]],
      range: [900],
      rangeType: "TIME",
    });
    const second = await map.addIsochrones({
      activity: "HIKING_AND_TRAIL",
      locations: [[6.92, 45.88]],
      range: [900],
      rangeType: "TIME",
    });

    expect(first.id).not.toBe(second.id);
    expect(fake.sources.size).toBe(2);

    map.removeIsochrones(first.id);

    // The point of `add` over `set`: comparing two isochrones from different trailheads is
    // the normal case, and dropping one must leave the other exactly as it was.
    expect(fake.sources.size).toBe(1);
    expect([...fake.sources.keys()][0]).toContain(second.id);
  });

  test("returns the typed result, not just a drawing", async () => {
    const { map } = build();

    const { result } = await map.addMatrix({
      activity: "HIKING_AND_TRAIL",
      locations: [
        [6.86, 45.83],
        [6.92, 45.88],
      ],
      metrics: ["DURATION"],
    });

    // A matrix IS numbers. Swallowing the result would force a second query for data the
    // first one already returned.
    expect(result.durations?.[0]?.[1]).toBe(100);
  });

  test("edit MERGES a partial onto the stored input rather than replacing it", async () => {
    const { map, dataCalls } = build();

    const { id } = await map.addIsochrones({
      activity: "HIKING_AND_TRAIL",
      locations: [[6.86, 45.83]],
      range: [900],
      rangeType: "TIME",
    });
    await map.editIsochrones(id, { range: [1800] });

    // The assertion is on the REQUEST, not the map: a replace bug draws an identical
    // picture and only the input sent shows the difference.
    expect(dataCalls[1]?.input).toEqual({
      activity: "HIKING_AND_TRAIL",
      locations: [[6.86, 45.83]],
      range: [1800],
      rangeType: "TIME",
    });
  });

  test("an edit aborts the query still in flight for that slot", async () => {
    const { map, dataCalls, releaseQueries } = build({ holdQueries: true });

    const adding = map.addIsochrones({
      activity: "HIKING_AND_TRAIL",
      locations: [[6.86, 45.83]],
      range: [900],
      rangeType: "TIME",
    });
    await Promise.resolve();
    releaseQueries();
    const { id } = await adding;

    const editing = map.editIsochrones(id, { range: [1800] });
    await Promise.resolve();
    void map.editIsochrones(id, { range: [2700] });
    await Promise.resolve();

    // Asserted on the signal, never on timing. Without the abort the two race and the
    // SLOWER one wins, settling the drawing on an input nobody asked for last.
    expect(dataCalls[1]?.signal.aborted).toBe(true);
    expect(dataCalls[2]?.signal.aborted).toBe(false);

    releaseQueries();
    await editing;
  });

  test("an edit with an empty patch restyles from the held result, asking nothing", async () => {
    const { map, dataCalls } = build();

    const { id } = await map.addSuggestions({
      activity: "HIKING_AND_TRAIL",
      candidates: 2,
      distance: 12_000,
      start: [6.86, 45.83],
    });
    await map.editSuggestions(id, {}, { chosen: 1 });

    // Suggestions are SEEDED: re-running would answer a different set of itineraries than the
    // one whose candidate the user just picked, so picking is a restyle, not a re-query.
    expect(dataCalls.filter((call) => call.op === "suggestions")).toHaveLength(1);
  });

  test("accepts a result the caller already fetched, without asking again", async () => {
    const { map, dataCalls } = build();

    await map.addIsochrones({
      isochrones: [
        { area: 1, center: [6.86, 45.83], geometry: polygon, reachFactor: 1, value: 60 },
      ],
    } as never);

    expect(dataCalls).toHaveLength(0);
  });

  test("draws a directions result the caller already fetched, without asking again", async () => {
    const { client, dataCalls, fake, map } = build();
    const result = await client.data.directions({});
    dataCalls.length = 0;

    const handle = await map.addDirections(result as never);

    // A directions result carries `routes`, and it is drawn as it is handed over.
    expect(dataCalls).toHaveLength(0);
    expect(handle.result).toBe(result);
    const source = fake.sources.get(`mountaya-${handle.id}`) as { data: GeoJSON.FeatureCollection };
    expect(source.data.features).toHaveLength(1);
  });

  test("draws a suggestions result the caller already fetched, without asking again", async () => {
    const { client, dataCalls, fake, map } = build();
    const result = await client.data.suggestions({});
    dataCalls.length = 0;

    const handle = await map.addSuggestions(result as never);

    expect(dataCalls).toHaveLength(0);
    expect(handle.result).toBe(result);
    const source = fake.sources.get(`mountaya-${handle.id}`) as { data: GeoJSON.FeatureCollection };
    expect(source.data.features).toHaveLength(2);
  });

  test.each([
    ["directions", { activity: "HIKING_AND_TRAIL", waypoints: [] }],
    ["suggestions", { activity: "HIKING_AND_TRAIL", distance: 12_000, start: [6.86, 45.83] }],
    ["isochrones", { activity: "HIKING_AND_TRAIL", locations: [], range: [900] }],
    ["geocode", { query: "chamonix" }],
    ["matrix", { activity: "HIKING_AND_TRAIL", locations: [], metrics: ["DURATION"] }],
    ["pois", { categories: ["WATER"] }],
  ] as const)(
    "an input of %s is sent to the Data API, never drawn as a result",
    async (op, input) => {
      const { dataCalls, map } = build();
      const add = {
        directions: () => map.addDirections(input as never),
        geocode: () => map.addPlaces(input as never),
        isochrones: () => map.addIsochrones(input as never),
        matrix: () => map.addMatrix(input as never),
        pois: () => map.setPointsOfInterest(input as never),
        suggestions: () => map.addSuggestions(input as never),
      }[op];

      await add();

      expect(dataCalls.map((call) => call.op)).toEqual([op]);
      expect(dataCalls[0]?.input).toBe(input);
    },
  );

  test("clear removes every result of one kind and leaves the others", async () => {
    const { map, fake } = build();

    await map.addIsochrones({
      activity: "HIKING_AND_TRAIL",
      locations: [[6.86, 45.83]],
      range: [900],
      rangeType: "TIME",
    });
    await map.addDirections({
      activity: "HIKING_AND_TRAIL",
      waypoints: [
        [6.86, 45.83],
        [6.92, 45.88],
      ],
    });

    map.clearIsochrones();

    expect(fake.sources.size).toBe(1);
    expect([...fake.sources.keys()][0]).toContain("directions");
  });

  test("removing an id that is not drawn is a no-op, not a throw", () => {
    const { map } = build();

    // What a component unmounting twice does. It is not an error worth crashing a render.
    expect(() => map.removeIsochrones("analysis:isochrones:404")).not.toThrow();
  });

  test("editing an id that is not drawn says so", async () => {
    const { map } = build();

    const missing = map.editIsochrones("analysis:isochrones:404", {});
    await expect(missing).rejects.toBeInstanceOf(MountayaElementsNotFoundError);
    await expect(missing).rejects.toThrow(/never added or already removed/);
  });

  test("isochrones band at ZONE, beneath an itinerary", async () => {
    const { map, fake } = build();

    await map.addDirections({
      activity: "HIKING_AND_TRAIL",
      waypoints: [
        [6.86, 45.83],
        [6.92, 45.88],
      ],
    });
    await map.addIsochrones({
      activity: "HIKING_AND_TRAIL",
      locations: [[6.86, 45.83]],
      range: [900],
      rangeType: "TIME",
    });

    // Added second, drawn underneath: an isochrone is a zone, and a zone never covers the
    // itinerary drawn through it.
    const ids = fake.layers.map((l) => l.id);
    expect(ids.findIndex((id) => id.includes("isochrones"))).toBeLessThan(
      ids.findIndex((id) => id.includes("directions")),
    );
  });

  test("survives a terrain switch", async () => {
    const { map, fake } = build();

    await map.addIsochrones({
      activity: "HIKING_AND_TRAIL",
      locations: [[6.86, 45.83]],
      range: [900],
      rangeType: "TIME",
    });
    await map.setTerrain("satellite");

    expect(fake.layers.some((l) => l.id.includes("isochrones"))).toBe(true);
  });

  test("setPointsOfInterest replaces rather than accumulating", async () => {
    const { map, fake } = build();

    await map.setPointsOfInterest({ categories: ["WATER"] } as never);
    await map.setPointsOfInterest({ categories: ["SHELTER"] } as never);

    // The one `set` in the family: a POI query result is the answer to a question, and
    // asking a second question replaces the first answer.
    expect(fake.sources.size).toBe(1);

    map.clearPointsOfInterest();
    expect(fake.sources.size).toBe(0);
  });
});

describe("the lifecycle the whole façade keeps", () => {
  test("every set has an explicit clear", async () => {
    const { map, fake } = build();

    await map.setItinerary("itin-1");
    map.clearItinerary();

    expect(fake.layers).toEqual([]);
  });

  test("editPreview keeps the geometry when only the colour changes", () => {
    const { map, fake } = build();

    map.setPreview({
      coordinates: [
        [6.8, 45.8],
        [6.9, 45.9],
      ],
      type: "LineString",
    });
    map.editPreview({ color: "#ff0000" });

    // Recolouring an itinerary as it becomes valid must not mean re-passing a geometry that has
    // not moved, and re-passing it would rebuild the source on every recolour.
    const data = fake.sources.get("mountaya-preview") as { data: GeoJSON.FeatureCollection };
    expect(data.data.features[0]?.geometry).toEqual({
      coordinates: [
        [6.8, 45.8],
        [6.9, 45.9],
      ],
      type: "LineString",
    });
  });

  test.each([
    ["editPreview", "mountaya-preview"],
    ["editHighlight", "mountaya-highlight"],
    ["setEmphasis", "mountaya-emphasis"],
  ] as const)(
    "%s with a colour alone sends no geometry to the worker again, and repaints the line",
    (verb, sourceId) => {
      const { map, fake } = build();
      const feature: GeoJSON.Feature = { geometry: line, properties: {}, type: "Feature" };
      if (verb === "editPreview") {
        map.setPreview(line);
      } else if (verb === "editHighlight") {
        map.setHighlight(feature);
      } else {
        map.setEmphasis(feature);
      }
      const source = fake.sources.get(sourceId) as { setData: (data: unknown) => void };
      const setData = vi.spyOn(source, "setData");

      if (verb === "editPreview") {
        map.editPreview({ color: "#ff0000" });
      } else if (verb === "editHighlight") {
        map.editHighlight({ color: "#ff0000" });
      } else {
        map.setEmphasis(feature, { color: "#ff0000" });
      }

      expect(setData).not.toHaveBeenCalled();
      const drawn = fake.layers.find((layer) => layer.id === `${sourceId}-line`) as
        | { paint?: Record<string, unknown> }
        | undefined;
      expect(drawn?.paint?.["line-color"]).toBe("#ff0000");
    },
  );

  test("editPreview keeps the geometry and the colour a patch states as undefined", () => {
    const { map, fake } = build();

    map.setPreview(line, { color: "#00ff00" });
    // A caller forwarding values it may not hold names both members and holds neither.
    map.editPreview({ color: undefined, geometry: undefined });

    const source = fake.sources.get("mountaya-preview") as { data: GeoJSON.FeatureCollection };
    expect(source.data.features[0]?.geometry).toEqual(line);
    const drawn = fake.layers.find((layer) => layer.id === "mountaya-preview-line") as
      | { paint?: Record<string, unknown> }
      | undefined;
    expect(drawn?.paint?.["line-color"]).toBe("#00ff00");
  });

  test("editMarker keeps what the patch does not name", () => {
    const { map } = build();

    map.addMarker({ color: "#123456", glyph: "hut", id: "m1", lngLat: [6.86, 45.83] });

    expect(() => map.editMarker("m1", { lngLat: [6.9, 45.9] })).not.toThrow();
    expect(() => map.editMarker("gone", { color: "#fff" })).toThrow(MountayaElementsNotFoundError);
    expect(() => map.editMarker("gone", { color: "#fff" })).toThrow(/never added, or removed/);
  });
});

describe("setLayerVisibility", () => {
  const visibilityOf = (fake: FakeMap, id: string) =>
    (fake.layers.find((l) => l.id === id) as { layout?: { visibility?: string } } | undefined)
      ?.layout?.visibility;

  test("hides one layer of a drawn overlay without touching the rest", async () => {
    // The unit is a LAYER, not an overlay: a points-of-interest overlay is one slug carrying
    // a layer per category, so offering the categories separately means addressing them
    // separately.
    const { map, fake } = build();

    await map.setItinerary("itin-1");
    map.setLayerVisibility("itinerary-point", false);

    expect(visibilityOf(fake, "itinerary-point")).toBe("none");
    expect(visibilityOf(fake, "itinerary-line")).toBeUndefined();
  });

  test("hiding leaves the layer on the map rather than removing it", async () => {
    // Removing and re-adding refetches tiles the browser already holds, so a category
    // toggled twice would flicker. It is a layout property for exactly that reason.
    const { map, fake } = build();

    await map.setItinerary("itin-1");
    map.setLayerVisibility("itinerary-point", false);

    expect(fake.layers.map((l) => l.id)).toContain("itinerary-point");
  });

  test("showing a hidden layer puts it back", async () => {
    const { map, fake } = build();

    await map.setItinerary("itin-1");
    map.setLayerVisibility("itinerary-point", false);
    map.setLayerVisibility("itinerary-point", true);

    expect(visibilityOf(fake, "itinerary-point")).toBe("visible");
    expect(map.isLayerVisible("itinerary-point")).toBe(true);
  });

  test("the choice survives a base-map switch", async () => {
    // `setStyle` wipes every layer and the replay re-adds them at their manifest default, so
    // without re-applying the intent a category switched off comes back the next time the
    // user changes terrain, visibly, with nothing to blame.
    const { map, fake } = build();

    await map.setItinerary("itin-1");
    map.setLayerVisibility("itinerary-point", false);
    await map.setTerrain("satellite");

    expect(fake.layers.map((l) => l.id)).toContain("itinerary-point");
    expect(visibilityOf(fake, "itinerary-point")).toBe("none");
  });

  test("a layer the style does not carry records the intent instead of throwing", async () => {
    // A caller reading category ids out of the manifest is naming layers that may not be
    // mounted yet. Throwing would make a picker's own initial state a crash.
    const { map, fake } = build();

    expect(() => map.setLayerVisibility("not-mounted-yet", false)).not.toThrow();
    expect(map.isLayerVisible("not-mounted-yet")).toBe(false);

    await map.setItinerary("itin-1");

    expect(visibilityOf(fake, "itinerary-line")).toBeUndefined();
  });

  test("reaches a specification the caller mounted, and holds across a base-map switch", async () => {
    // A specification a consumer brought is addressed by layer id like any other, so the
    // categories inside one they fetched themselves stay individually switchable.
    const { map, fake } = build();

    await map.setSpecification(
      "cached-pois",
      specification("cached-pois-src", [
        { id: "cached-food", sourceLayer: "poi_food", type: "symbol" },
        { id: "cached-water", sourceLayer: "poi_tourism", type: "symbol" },
      ]),
    );
    map.setLayerVisibility("cached-food", false);
    await map.setTerrain("satellite");

    expect(visibilityOf(fake, "cached-food")).toBe("none");
    expect(visibilityOf(fake, "cached-water")).toBeUndefined();
  });

  test("isLayerVisible answers the intent, so it is right before the layer mounts", () => {
    // A picker rendering its own checkboxes needs the answer the map WILL apply, not the one
    // the style happens to hold this frame.
    const { map } = build();

    expect(map.isLayerVisible("poi_food")).toBe(true);

    map.setLayerVisibility("poi_food", false);

    expect(map.isLayerVisible("poi_food")).toBe(false);
  });

  test("a layer mounting into an already-hidden state is born hidden", async () => {
    // The decision can precede the layer: a category switched off while one overlay was up,
    // then a different specification arriving that carries the same category. Recording the
    // intent and correcting the layer afterwards would paint one frame of a layer the user
    // has already switched off.
    const { map, fake } = build();

    map.setLayerVisibility("cached-food", false);
    await map.setSpecification(
      "cached-pois",
      specification("cached-pois-src", [
        { id: "cached-food", sourceLayer: "poi_food", type: "symbol" },
      ]),
    );

    expect(visibilityOf(fake, "cached-food")).toBe("none");
  });

  test("re-mounting the same name keeps the caller's visibility choices", async () => {
    // A re-mount is the same slot restating the same content (which is what makes
    // setSpecification safe to call on every render), so it must not quietly re-show a
    // category the user switched off.
    const { map, fake } = build();
    const pois = specification("cached-pois-src", [
      { id: "cached-food", sourceLayer: "poi_food", type: "symbol" },
    ]);

    await map.setSpecification("cached-pois", pois);
    map.setLayerVisibility("cached-food", false);
    await map.setSpecification("cached-pois", pois);

    expect(visibilityOf(fake, "cached-food")).toBe("none");
    expect(map.isLayerVisible("cached-food")).toBe(false);
  });

  test("removing a specification ends the visibility intent its layers carried", async () => {
    // Intent kept past the layer it described has nothing left to describe: the ids in a
    // manifest carry a per-source prefix that is not stable, so it can land on an unrelated
    // layer that reuses the id later, and until it does `isLayerVisible` answers for
    // something nobody is drawing.
    const { map, fake } = build();
    const pois = specification("cached-pois-src", [
      { id: "cached-food", sourceLayer: "poi_food", type: "symbol" },
    ]);

    await map.setSpecification("cached-pois", pois);
    map.setLayerVisibility("cached-food", false);
    map.removeSpecification("cached-pois");

    expect(map.isLayerVisible("cached-food")).toBe(true);

    await map.setSpecification("cached-pois", pois);

    expect(visibilityOf(fake, "cached-food")).toBeUndefined();
  });

  test("writes to the live style on the spot when the style is settled", async () => {
    // The intent is recorded and the write is made through the event engine, which runs its
    // work immediately when there is nothing to wait for, so to a caller this stays a plain
    // setter, readable back on the same tick with no await in between.
    const { map, fake } = build();

    await map.setItinerary("itin-1");
    map.setLayerVisibility("itinerary-point", false);

    expect(visibilityOf(fake, "itinerary-point")).toBe("none");
  });

  test("holds the live write for the style a reload is bringing in", async () => {
    // Mid-swap the layer named here belongs to the style being replaced. Writing to it lands
    // on layers about to be discarded, and the incoming style would show the category the
    // user just switched off.
    const { map, fake } = build();

    await map.setItinerary("itin-1");
    const writes = vi.spyOn(fake, "setLayoutProperty");

    const swap = map.setStyle("https://example.test/custom.json");
    map.setLayerVisibility("itinerary-point", false);

    // Recorded straight away; written to nothing yet.
    expect(map.isLayerVisible("itinerary-point")).toBe(false);
    expect(writes).not.toHaveBeenCalled();

    await swap;

    expect(visibilityOf(fake, "itinerary-point")).toBe("none");
  });
});

describe("narrowing the drawn keys to one band", () => {
  /** A specification carrying a hillshade, a generic overlay and two POI source-layers. */
  const mixed = () =>
    specification("mixed-src", [
      { id: "shade", sourceLayer: "hillshade", type: "hillshade" },
      { id: "weather", sourceLayer: "weather", type: "fill" },
      { id: "food", sourceLayer: "poi_food", type: "symbol" },
      { id: "parking-fill", sourceLayer: "parking", type: "fill" },
    ]);

  test("lists every drawn key when no band is named", async () => {
    const { map } = build();

    await map.setSpecification("mixed", mixed());

    expect(map.drawnLayerKeys()).toEqual(["hillshade", "weather", "poi_food", "parking"]);
  });

  test("narrows to the keys of one band", async () => {
    // What a points-of-interest control offers. Unfiltered it would list the hillshade and
    // the weather overlay beside the restaurants, because a drawn key is a drawn key.
    const { map } = build();

    await map.setSpecification("mixed", mixed());

    expect(map.drawnLayerKeys(LayerRank.POI)).toEqual(["poi_food", "parking"]);
    expect(map.drawnLayerKeys(LayerRank.HILLSHADE)).toEqual(["hillshade"]);
    expect(map.drawnLayerKeys(LayerRank.ZONE)).toEqual([]);
  });

  test("lists a key once when several of its layers sit in the band", async () => {
    // A concept drawn as a fill plus its label is one row in a picker, not two: the same
    // rule the unfiltered listing keeps.
    const { map } = build();

    await map.setSpecification(
      "pois",
      specification("poi-src", [
        { id: "p-fill", sourceLayer: "parking", type: "fill" },
        { id: "p-label", sourceLayer: "parking", type: "symbol" },
      ]),
    );

    expect(map.drawnLayerKeys(LayerRank.POI)).toEqual(["parking"]);
  });
});

describe("Street View coverage", () => {
  test("draws the keyless coverage raster beneath the content it is dropped onto", async () => {
    const { map, fake } = build();

    await map.setItinerary("itin-1");
    map.setStreetviewCoverage(true);

    const source = fake.sources.get("sv-coverage") as { tileSize?: number; tiles?: string[] };

    expect(source?.tileSize).toBe(256);
    expect(source?.tiles?.[0]).toContain("mts1.googleapis.com");
    // No key of ours or of the caller's rides on the tile template.
    expect(source?.tiles?.[0]).not.toMatch(/key=/);

    // COVERAGE ranks below the itinerary line, so the backdrop never hides what the drop is
    // aimed at.
    const ids = fake.layers.map((l) => l.id);

    expect(ids.indexOf("sv-coverage-layer")).toBeLessThan(ids.indexOf("itinerary-line"));
  });

  test("paints the coverage at a fixed opacity with the fade disabled", async () => {
    // A raster layer is draped onto the terrain mesh and honours its fade-in, so over the
    // default 300 ms ramp a coverage shown for the length of a drag can finish fading up
    // after the drag ended, having painted nothing the user saw.
    const { map, fake } = build();

    map.setStreetviewCoverage(true);

    const layer = fake.layers.find((l) => l.id === "sv-coverage-layer") as {
      paint?: Record<string, number>;
    };

    expect(layer?.paint).toEqual({ "raster-fade-duration": 0, "raster-opacity": 0.75 });
  });

  test("a paint member stated as undefined keeps the default, and reaches the layer as no key", () => {
    const { map, fake } = build();

    map.setStreetviewCoverage(true, {
      "raster-contrast": undefined,
      "raster-hue-rotate": 180,
      // A member outside the published paint, as a JavaScript caller may write one.
      ...({ "raster-opacity": undefined } as object),
    });

    const layer = fake.layers.find((l) => l.id === "sv-coverage-layer") as {
      paint?: Record<string, number>;
    };
    expect(layer?.paint).toEqual({
      "raster-fade-duration": 0,
      "raster-hue-rotate": 180,
      "raster-opacity": 0.75,
    });
    expect(Object.keys(layer?.paint ?? {}).sort()).toEqual([
      "raster-fade-duration",
      "raster-hue-rotate",
      "raster-opacity",
    ]);
  });

  test("a caller's paint merges over the defaults without losing them", async () => {
    // The seam a dark-scheme surface needs: keyless Google coverage glares against a tinted
    // base map, and the layer lives inside a deferred callback, so there is no moment at
    // which setPaintProperty can reach it. Stating the tint as part of the request is the
    // only way in.
    const { map, fake } = build();

    map.setStreetviewCoverage(true, { "raster-hue-rotate": 180 });

    const layer = fake.layers.find((l) => l.id === "sv-coverage-layer") as {
      paint?: Record<string, number>;
    };

    // The fade stays 0. That is the assertion worth having: a caller stating one property
    // must not be able to drop the one this layer paints at all under draped terrain.
    expect(layer?.paint).toEqual({
      "raster-fade-duration": 0,
      "raster-hue-rotate": 180,
      "raster-opacity": 0.75,
    });
  });

  test("showing it twice leaves one copy", async () => {
    // A pegman control re-rendering mid-drag asks again, which is ordinary. Adding the
    // source a second time throws on the duplicate id.
    const { map, fake } = build();

    map.setStreetviewCoverage(true);

    expect(() => map.setStreetviewCoverage(true)).not.toThrow();
    expect(fake.layers.filter((l) => l.id === "sv-coverage-layer")).toHaveLength(1);
  });

  test("hiding it removes the layer before the source", async () => {
    // MapLibre refuses to remove a source a layer still draws from, so the order is the
    // whole content of the teardown.
    const { map, fake } = build();
    const removeLayer = vi.spyOn(fake, "removeLayer");
    const removeSource = vi.spyOn(fake, "removeSource");

    map.setStreetviewCoverage(true);
    map.setStreetviewCoverage(false);

    expect(fake.layers.map((l) => l.id)).not.toContain("sv-coverage-layer");
    expect(fake.sources.has("sv-coverage")).toBe(false);
    expect(removeLayer.mock.invocationCallOrder[0]).toBeLessThan(
      removeSource.mock.invocationCallOrder[0] as number,
    );
  });

  test("hiding something that was never shown is not an error", async () => {
    const { map } = build();

    expect(() => map.setStreetviewCoverage(false)).not.toThrow();
  });

  test("is not replayed across a base-map switch, because it is scoped to a gesture", async () => {
    // Unlike the overlays this class draws. A coverage that came back after a base-map
    // switch the user made mid-drag is a decoration nobody asked for.
    const { map, fake } = build();

    map.setStreetviewCoverage(true);
    await map.setTerrain("satellite");

    expect(fake.layers.map((l) => l.id)).not.toContain("sv-coverage-layer");
    expect(fake.sources.has("sv-coverage")).toBe(false);
  });

  test("waits for the style a reload is bringing in", async () => {
    // The layer would otherwise be added to the style being replaced, and the incoming one
    // would wipe it: a pegman drag over a map that just changed terrain, showing nothing.
    const { map, fake } = build();

    const swap = map.setStyle("https://example.test/custom.json");
    map.setStreetviewCoverage(true);

    expect(fake.sources.has("sv-coverage")).toBe(false);

    await swap;

    expect(fake.layers.map((l) => l.id)).toContain("sv-coverage-layer");
  });
});

describe("search", () => {
  test("passes the input and the abort signal straight to the Data API", async () => {
    // Stateless: it draws nothing and holds nothing, so the only thing to assert is that
    // what the caller asked for is what the client was asked for.
    const { map, dataCalls } = build();
    const controller = new AbortController();

    const result = await map.search(
      { query: "chamonix", targets: { places: true } },
      { signal: controller.signal },
    );

    expect(dataCalls.map((call) => call.op)).toEqual(["search"]);
    expect(dataCalls[0]?.input).toEqual({ query: "chamonix", targets: { places: true } });
    expect(dataCalls[0]?.signal).toBe(controller.signal);
    expect(result.query).toBe("chamonix");
  });

  test("selects nothing, so a caller reads the whole result", async () => {
    // Unlike elevationAt, which reads one field. Every target's rows, their geometry and the
    // per-target errors are all read by whatever renders a search, so narrowing here would
    // only make the renderer ask twice.
    const { map, dataCalls } = build();

    await map.search({ query: "chamonix", targets: { places: true } });

    expect(dataCalls[0]?.select).toBeUndefined();
  });

  test("works with no options at all", async () => {
    const { map, dataCalls } = build();

    await map.search({ query: "chamonix", targets: { places: true } });

    expect(dataCalls[0]?.signal).toBeUndefined();
  });

  test("lets the client's own error through rather than swallowing it", async () => {
    // The error taxonomy belongs to @mountaya/client. Wrapping it here would give a consumer
    // two vocabularies for one failure.
    const { client, map } = build();
    const failure = new Error("The Data API refused the query.");
    client.data.search = async () => {
      throw failure;
    };

    await expect(map.search({ query: "x", targets: { places: true } })).rejects.toBe(failure);
  });
});

describe("toggling by manifest key", () => {
  const visibilityOf = (fake: FakeMap, id: string) =>
    (fake.layers.find((l) => l.id === id) as { layout?: { visibility?: string } } | undefined)
      ?.layout?.visibility;

  /** A concept drawn by TWO layers, which is the case the key exists for. */
  const parking = () =>
    ({
      sources: [
        {
          id: "poi-src",
          layers: [
            {
              id: "p-fill",
              key: "parking",
              layout: null,
              paint: null,
              source: "poi-src",
              source_layer: "parking",
              type: "fill",
              zoom_max: 22,
              zoom_min: 0,
            },
            {
              id: "p-label",
              key: "parking",
              layout: null,
              paint: null,
              source: "poi-src",
              source_layer: "parking",
              type: "symbol",
              zoom_max: 22,
              zoom_min: 0,
            },
            {
              id: "food",
              key: "poi_food",
              layout: null,
              paint: null,
              source: "poi-src",
              source_layer: "poi_food",
              type: "symbol",
              zoom_max: 22,
              zoom_min: 0,
            },
          ],
          tiles: ["https://tiles.mountaya.com/poi/{z}/{x}/{y}"],
          type: "vector",
          zoom_max: 22,
          zoom_min: 0,
        },
      ],
    }) as unknown as TileSpecification;

  test("lists each concept once, however many layers draw it", async () => {
    const { map } = build();

    await map.setSpecification("pois", parking());

    expect(map.drawnLayerKeys()).toEqual(["parking", "poi_food"]);
    expect(map.layerIdsForKey("parking")).toEqual(["p-fill", "p-label"]);
  });

  test("hides every layer of a concept, not just the first", async () => {
    // The reason this exists. Hiding the fill and leaving the symbol renders labels floating
    // over nothing, which reads as a rendering bug rather than as a control that half-worked.
    const { map, fake } = build();

    await map.setSpecification("pois", parking());
    map.setKeyVisibility("parking", false);

    expect(visibilityOf(fake, "p-fill")).toBe("none");
    expect(visibilityOf(fake, "p-label")).toBe("none");
    expect(visibilityOf(fake, "food")).toBeUndefined();
    expect(map.isKeyVisible("parking")).toBe(false);
    expect(map.isKeyVisible("poi_food")).toBe(true);
  });

  test("a concept nothing draws is visible and toggling it is not an error", async () => {
    const { map } = build();

    expect(map.isKeyVisible("never-mounted")).toBe(true);
    expect(() => map.setKeyVisibility("never-mounted", false)).not.toThrow();
  });

  test("the choice survives a base-map switch, like any other", async () => {
    const { map, fake } = build();

    await map.setSpecification("pois", parking());
    map.setKeyVisibility("parking", false);
    await map.setTerrain("satellite");

    expect(visibilityOf(fake, "p-fill")).toBe("none");
    expect(visibilityOf(fake, "p-label")).toBe("none");
  });
});

describe("a layer of your own added before the style can take it", () => {
  const own = { id: "own", source: "own", type: "line" } as never;

  test("before the first style has loaded, waits for it and is placed at its rank, with one displaychange", () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    fake.checksLoaded = true;
    const changes = vi.fn();
    map.on("displaychange", changes);

    expect(() => map.addLayer(own, LayerRank.POI)).not.toThrow();
    expect(layerIds(fake)).toEqual([]);
    expect(changes).not.toHaveBeenCalled();

    fake.finishStyle();

    expect(layerIds(fake)).toEqual(["own"]);
    expect(changes).toHaveBeenCalledTimes(1);
  });

  test("removed again before the style has loaded, is never placed", () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    fake.checksLoaded = true;

    map.addLayer(own, LayerRank.POI);
    map.removeLayer("own");
    fake.finishStyle();

    expect(layerIds(fake)).toEqual([]);
  });

  test("added twice before the style has loaded, is placed once, as it was last added", () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    fake.checksLoaded = true;

    map.addLayer(own, LayerRank.POI);
    map.addLayer({ id: "own", source: "own", type: "circle" } as never, LayerRank.ZONE);
    fake.finishStyle();

    expect(fake.layers).toEqual([{ id: "own", source: "own", type: "circle" }]);
    expect(fake.addLayerCalls).toEqual(["own"]);
  });

  test("while MapLibre builds a style from scratch, waits for that style in place of MapLibre's own refusal", () => {
    const { fake, map } = build();
    fake.checksLoaded = true;
    const changes = vi.fn();
    map.on("displaychange", changes);
    fake.rebuildStyle();

    expect(() => map.addLayer(own, LayerRank.POI)).not.toThrow();
    expect(layerIds(fake)).toEqual([]);
    expect(changes).not.toHaveBeenCalled();

    fake.finishStyle();

    expect(layerIds(fake)).toEqual(["own"]);
    expect(changes).toHaveBeenCalledTimes(1);
  });

  test("while the style returns with a lost WebGL context, waits for it and is on the style as styleload is heard", () => {
    const { fake, map } = build();
    fake.checksLoaded = true;
    const onStyle: string[][] = [];
    map.on("styleload", () => onStyle.push(layerIds(fake)));
    fake.loseContext();
    fake.restoreContext();

    expect(() => map.addLayer(own, LayerRank.POI)).not.toThrow();
    expect(layerIds(fake)).toEqual([]);

    fake.finishRestore();

    expect(onStyle).toEqual([["own"]]);
  });

  test("withdrawn while MapLibre builds a style from scratch, is never placed", () => {
    const { fake, map } = build();
    fake.checksLoaded = true;
    fake.rebuildStyle();

    map.addLayer(own, LayerRank.POI);
    map.removeLayer("own");
    fake.finishStyle();

    expect(layerIds(fake)).toEqual([]);
  });

  test("on a style that has loaded, is placed in the same step", () => {
    const { fake, map } = build();

    map.addLayer(own, LayerRank.POI);

    expect(layerIds(fake)).toEqual(["own"]);
  });

  test("while a switch fetches its document, is placed at once on the style still shown", async () => {
    const { fake, map } = build();
    fake.holdsStyles = true;
    const switching = map.setStyle("https://example.test/slow.json");
    await flushMicrotasks();

    map.addLayer(own, LayerRank.POI);

    expect(layerIds(fake)).toEqual(["own"]);
    fake.deliverStyle();
    await switching;
  });

  test("is on the style ahead of the styleload that reports it", () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    fake.checksLoaded = true;
    const seen: string[][] = [];
    map.on("styleload", () => seen.push(layerIds(fake)));

    map.addLayer(own, LayerRank.POI);
    fake.finishStyle();

    expect(seen).toEqual([["own"]]);
  });

  test("a waiting layer the style refuses is reported on error, and the one after it is placed", () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    fake.checksLoaded = true;
    const errors: string[] = [];
    map.on("error", ({ error }) => errors.push(error.message));
    const addLayer = fake.addLayer.bind(fake);
    fake.addLayer = (spec, beforeId) => {
      if (spec.id === "refused") {
        throw new Error("the style refuses this layer");
      }

      addLayer(spec, beforeId);
    };

    map.addLayer({ id: "refused", source: "own", type: "line" } as never, LayerRank.POI);
    map.addLayer(own, LayerRank.POI);
    fake.finishStyle();

    expect(errors).toEqual(["the style refuses this layer"]);
    expect(layerIds(fake)).toEqual(["own"]);
  });

  test("after the style the map was built with failed, waits for the style a switch brings", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    fake.checksLoaded = true;
    fake.fire("error", { error: new Error("style document: 503") });

    map.addLayer(own, LayerRank.POI);
    // A switch whose document fails as well leaves the map with no style, and the layer waiting.
    fake.failingStyles = 1;
    await settles(map.setStyle("https://example.test/unreachable.json"));
    expect(layerIds(fake)).toEqual([]);

    await map.setStyle("https://example.test/custom.json");

    expect(layerIds(fake)).toEqual(["own"]);
  });

  test("from work the event engine releases ahead of style.load, after a source of the caller's own, is placed in that step", () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    fake.checksLoaded = true;
    let placedInTheStep: boolean | undefined;
    map.events.afterStyleLoad(() => {
      fake.addSource("mine", { type: "geojson" });
      // On a real canvas a source just added is still loading, so the style reports unloaded.
      fake.isStyleLoaded = () => false;
      map.addLayer(own, LayerRank.POI);
      placedInTheStep = fake.getLayer("own") !== undefined;
    });

    // The engine releases that work on the styledata MapLibre fires ahead of style.load.
    fake.finishStyle();

    expect(placedInTheStep).toBe(true);
  });

  test("a layer that waited is placed ahead of one added from work the event engine releases, in the order they were added", () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    fake.checksLoaded = true;
    map.addLayer(own, LayerRank.POI);
    map.events.afterStyleLoad(() => {
      map.addLayer({ id: "later", source: "own", type: "line" } as never, LayerRank.POI);
    });

    fake.finishStyle();

    expect(fake.addLayerCalls).toEqual(["own", "later"]);
  });

  test("a destroyed map holds no layer for a style", () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    fake.checksLoaded = true;

    map.addLayer(own, LayerRank.POI);
    map.destroy();
    fake.finishStyle();

    expect(layerIds(fake)).toEqual([]);
  });
});

describe("a layer of your own added on a style that has parsed, while its tiles still load", () => {
  const own = { id: "own", source: "own", type: "line" } as never;

  test("from the first styleload handler, is placed in that step", () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    map.on("styleload", () => map.addLayer(own, LayerRank.POI));

    // MapLibre fires style.load as the document parses. Its sources and tiles still load, so
    // isStyleLoaded() answers false, and the style takes a layer all the same.
    fake.isStyleLoaded = () => false;
    fake.fire("style.load");

    expect(layerIds(fake)).toEqual(["own"]);
  });

  test("after style.load, with nothing of the map's waited on, is placed in that step", () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    fake.isStyleLoaded = () => false;
    fake.fire("style.load");

    map.addLayer(own, LayerRank.POI);

    expect(layerIds(fake)).toEqual(["own"]);
  });

  test("on a loaded style whose tiles load again, is placed in that step", () => {
    const { fake, map } = build();
    fake.isStyleLoaded = () => false;

    map.addLayer(own, LayerRank.POI);

    expect(layerIds(fake)).toEqual(["own"]);
  });

  test("while a switch fetches its document and the style still shown reports unloaded, is placed on that style", async () => {
    const { fake, map } = build();
    fake.holdsStyles = true;
    // On a real canvas isStyleLoaded() answers false through a switch's fetch whenever the style
    // still shown has tiles in flight, and for a moment after the swap marker's source is added.
    let loading = false;
    const isStyleLoaded = fake.isStyleLoaded.bind(fake);
    fake.isStyleLoaded = () => !loading && isStyleLoaded();

    const switching = map.setStyle("https://example.test/slow.json");
    loading = true;
    map.addLayer(own, LayerRank.POI);

    // Held for the next style, the layer would meet a style without the caller's own source.
    expect(layerIds(fake)).toEqual(["own"]);

    loading = false;
    fake.deliverStyle();
    await switching;
  });
});

describe("layers of your own", () => {
  const corridor = { id: "corridor", source: "corridor-src", type: "line" } as never;

  test("places a caller's layer at its rank rather than on top of everything", async () => {
    const { map, fake } = build();

    await map.setItinerary("itin-1");
    map.addLayer(corridor, LayerRank.STREETVIEW_COVERAGE);

    // COVERAGE ranks below the itinerary line, so the corridor must land under it, which is
    // the opposite of what map.raw.addLayer would have done.
    const ids = fake.layers.map((l) => l.id);

    expect(ids.indexOf("corridor")).toBeLessThan(ids.indexOf("itinerary-line"));
  });

  test("registers the layer so what is added afterwards orders against it", async () => {
    // The reason this exists at all. A caller keeping its own registry places correctly
    // within its own set and wrongly against this one, and the result is an itinerary drawn under
    // its overlay: a wrong-looking map rather than an error.
    const { map, fake } = build();

    map.addLayer(corridor, LayerRank.POI);
    await map.setItinerary("itin-1");

    const ids = fake.layers.map((l) => l.id);

    expect(ids.indexOf("itinerary-line")).toBeLessThan(ids.indexOf("corridor"));
  });

  test("adding an id already in the style at the same rank leaves one copy where it is", async () => {
    // What a caller replaying its own layers after a style swap does, and it should not have
    // to check first.
    const { map, fake } = build();

    map.addLayer(corridor, LayerRank.POI);

    expect(() => map.addLayer(corridor, LayerRank.POI)).not.toThrow();
    expect(fake.layers.filter((l) => l.id === "corridor")).toHaveLength(1);
    expect(fake.addLayerCalls).toEqual(["corridor"]);
  });

  test("re-ranks an id already in the style: the layer moves to the rank it is added at again", async () => {
    const { map, fake } = build();
    const between = { id: "between", source: "own", type: "line" } as never;

    map.addLayer(corridor, LayerRank.POI);
    map.addLayer(corridor, LayerRank.CHROME);
    // A layer of a rank between the two lands under the moved one, as the registry says.
    map.addLayer(between, LayerRank.ITINERARY_POINT);

    expect(layerIds(fake)).toEqual(["between", "corridor"]);

    // And down again: the layer never anchors against its own earlier place.
    map.addLayer(corridor, LayerRank.POI);

    expect(layerIds(fake)).toEqual(["corridor", "between"]);
    expect(fake.layers.filter((l) => l.id === "corridor")).toHaveLength(1);
  });

  test("is answerable to setLayerVisibility, before and after it is added", async () => {
    const { map, fake } = build();

    map.setLayerVisibility("corridor", false);
    map.addLayer(corridor, LayerRank.POI);

    expect(
      (fake.layers.find((l) => l.id === "corridor") as { layout?: { visibility?: string } })?.layout
        ?.visibility,
    ).toBe("none");
  });

  test("removeLayer forgets the rank and the visibility along with the layer", async () => {
    const { map, fake } = build();

    map.addLayer(corridor, LayerRank.POI);
    map.setLayerVisibility("corridor", false);
    map.removeLayer("corridor");

    expect(fake.layers.map((l) => l.id)).not.toContain("corridor");
    expect(map.isLayerVisible("corridor")).toBe(true);
  });

  test("removeLayer resyncs a registry whose layer went away by another itinerary", async () => {
    // A style swap wipes the layer; the caller is expected to re-add, and may instead decide
    // not to. Either way removing something already gone is not an error.
    const { map } = build();

    map.addLayer(corridor, LayerRank.POI);

    expect(() => map.removeLayer("corridor")).not.toThrow();
    expect(() => map.removeLayer("never-added")).not.toThrow();
  });

  test("is drawn again across a base-map switch, at its rank, over the source it draws from", async () => {
    // Carried over as the map's own content is. The source the caller registered goes into the
    // style the switch brings in, so MapLibre keeps it rather than fetching it again, and the
    // layer is placed again at its rank among the content drawn again.
    const { map, fake } = build();
    fake.addSource("corridor-src", { type: "geojson" });
    const source = fake.getSource("corridor-src");
    await map.setItinerary("itin-1");
    map.addLayer(corridor, LayerRank.POI);

    await map.setTerrain("satellite");

    expect(
      layerIds(fake).filter((id) => ["corridor", "itinerary-line", "itinerary-point"].includes(id)),
    ).toEqual(["itinerary-line", "corridor", "itinerary-point"]);
    expect(fake.getSource("corridor-src")).toBe(source);
    expect(fake.addSourceCalls.filter((id) => id === "corridor-src")).toHaveLength(1);
    // Ranked again, so a query reads it as one of the map's.
    map.featuresAt([1, 2]);
    expect(fake.queries.at(-1)?.layers).toContain("corridor");
  });

  test("is drawn hidden after a base-map switch where it was hidden", async () => {
    const { map, fake } = build();
    fake.addSource("corridor-src", { type: "geojson" });
    map.addLayer(corridor, LayerRank.POI);
    map.setLayerVisibility("corridor", false);

    await map.setTerrain("satellite");

    expect(
      (fake.layers.find((l) => l.id === "corridor") as { layout?: { visibility?: string } })?.layout
        ?.visibility,
    ).toBe("none");
  });

  test("over a source of the map's own, is drawn again over the source the map draws again", async () => {
    // The map's own source is drawn again from what its content asks for now, and never carried
    // as the style before held it.
    const { map, fake } = build();
    await map.setItinerary("itin-1");
    const [itinerarySource] = [...fake.sources.keys()];
    map.addLayer(
      { id: "companion", source: itinerarySource, type: "line" } as never,
      LayerRank.POI,
    );

    await map.setTerrain("satellite");

    expect(layerIds(fake)).toContain("companion");
    expect(fake.addSourceCalls.filter((id) => id === itinerarySource)).toHaveLength(2);
  });

  test("is not drawn again where it was removed while the switch was on its way", async () => {
    const { map, fake } = build();
    fake.addSource("corridor-src", { type: "geojson" });
    map.addLayer(corridor, LayerRank.POI);
    fake.holdsStyles = true;
    const switching = map.setTerrain("satellite");
    await flushMicrotasks();

    map.removeLayer("corridor");
    fake.holdsStyles = false;
    fake.deliverStyle();
    await switching;

    expect(layerIds(fake)).not.toContain("corridor");
  });

  test("hands MapLibre no transformStyle while no layer of the caller's own is drawn", async () => {
    const { map, fake } = build();
    map.addLayer(corridor, LayerRank.POI);
    map.removeLayer("corridor");

    await map.setTerrain("satellite");

    expect(fake.setStyleOptions.at(-1)).toBeUndefined();
  });
});

describe("setStyle", () => {
  test("replays what the façade drew, exactly as a terrain switch does", async () => {
    // The whole reason to offer this rather than let a caller reach for map.raw.setStyle,
    // which leaves the itinerary gone and reports nothing.
    const { map, fake } = build();

    await map.setItinerary("itin-1");
    await map.setStyle("https://example.test/custom.json");

    expect(fake.layers.map((l) => l.id)).toContain("itinerary-line");
  });

  test("hands MapLibre a transformStyle, which calls the caller's once as the document lands", async () => {
    // The only point at which a source can be added to the style DOCUMENT rather than to the
    // map on top of it, which is what a DEM for 3D relief needs.
    const { map, fake } = build();
    const next = { layers: [], sources: { dem: { type: "raster-dem" } }, version: 8 } as const;
    const transformStyle = vi.fn((_previous, document) => document);

    await map.setStyle(next as never, { transformStyle });

    expect(Object.keys(fake.setStyleOptions.at(-1) ?? {})).toEqual(["transformStyle"]);
    expect(transformStyle).toHaveBeenCalledTimes(1);
    expect(transformStyle.mock.calls[0]?.[1]).toBe(next);
  });

  test("the caller's transformStyle reads the style on the map without the source a switch is marked with", async () => {
    const { map, fake } = build();
    fake.addSource("mine", { type: "geojson" });
    const read: string[][] = [];

    await map.setStyle("https://example.test/custom.json", {
      transformStyle: (previous, next) => {
        read.push(Object.keys(previous?.sources ?? {}));

        return next;
      },
    });

    expect(read).toEqual([["mine"]]);
  });

  describe("under a transformStyle that carries every source of the style before over", () => {
    const carryOver = {
      transformStyle: (
        previous: StyleSpecification | undefined,
        next: StyleSpecification,
      ): StyleSpecification => ({ ...next, sources: { ...previous?.sources, ...next.sources } }),
    };

    test("the style that arrives holds the caller's sources, and no marker of the map's", async () => {
      const { map, fake } = build();
      fake.addSource("mine", { type: "geojson" });

      await map.setStyle("https://example.test/custom.json", carryOver);

      expect([...fake.sources.keys()]).toEqual(["mine"]);
    });

    test("a switch to the document already on the map settles", async () => {
      const { map, fake } = build();
      fake.addSource("mine", { type: "geojson" });
      await map.setStyle("https://example.test/custom.json", carryOver);

      expect(await settles(map.setStyle("https://example.test/custom.json", carryOver))).toBe(
        "fulfilled",
      );
    });
  });

  test("omits the options argument entirely when no transform was given", async () => {
    // MapLibre reads its own defaults out of an absent options object; handing it one full
    // of undefined is not the same call.
    const { map, fake } = build();

    await map.setStyle("https://example.test/custom.json");

    expect(fake.setStyleOptions.at(-1)).toBeUndefined();
  });

  test("lets a later setTerrain swap back to the terrain that was showing", async () => {
    // setTerrain skips a slug it believes is already up. Leaving the slug set through a
    // custom style would make that early return fire against a map showing something else,
    // and report success.
    const { map, fake } = build();

    await map.setTerrain("satellite");
    await map.setStyle("https://example.test/custom.json");
    await map.setTerrain("satellite");

    expect(fake.setStyleCalls.at(-1)).toBe("https://tiles.mountaya.com/satellite.json");
  });

  test("rejects rather than hanging when MapLibre throws on the style document", async () => {
    // `setStyle` refuses a style it cannot parse synchronously, before it fires anything at
    // all. The reload was announced a statement earlier, so without the cancel the flag
    // stays raised, this promise never settles, and every later readiness wait parks behind
    // a `style.load` that is not coming: a map that stops responding, with nothing raised.
    const { map, fake } = build();
    const rejected = new Error("Unimplemented type: 9");
    fake.setStyle = () => {
      throw rejected;
    };

    await expect(map.setStyle("https://example.test/broken.json")).rejects.toBe(rejected);
    expect(map.events.isStyleReloading()).toBe(false);

    // And the map is usable afterwards: work deferred now runs against the style it kept.
    const ran = vi.fn();
    map.events.afterStyleLoad(ran);

    expect(ran).toHaveBeenCalledTimes(1);
  });
});

describe("a base-map switch to the document already on the map", () => {
  test("setStyle settles, twice over, and the map still takes what is asked of it", async () => {
    const { fake, map } = build();
    await map.setStyle("https://example.test/custom.json");

    expect(await settles(map.setStyle("https://example.test/custom.json"))).toBe("fulfilled");
    expect(await settles(map.setStyle("https://example.test/custom.json"))).toBe("fulfilled");

    // Nothing is left waiting on a reload that never ends.
    expect(map.events.isStyleReloading()).toBe(false);
    map.setHighlight(lineFeature);
    expect(fake.sources.has("mountaya-highlight")).toBe(true);
  });

  test("the style the map was built with, set again before anything is drawn, settles too", async () => {
    const { map } = build();

    expect(await settles(map.setStyle({ layers: [], sources: {}, version: 8 }))).toBe("fulfilled");
  });

  test("a slot drawn on the style is replayed onto the same document", async () => {
    const { fake, map } = build();
    await map.setStyle("https://example.test/custom.json");
    await map.setSpecification("held", heldSpecification);

    await map.setStyle("https://example.test/custom.json");

    expect(layerIds(fake)).toEqual(["held-line"]);
  });
});

describe("a credential option the map cannot send", () => {
  const client = {
    transport: {
      mapCredential: {},
      requestLanguage: undefined,
      tilesBaseUrl: "https://tiles.mountaya.com",
    },
  };

  test.each([
    [
      "a secret key in the publishable key's place",
      { publishableKey: "sk_live_1" },
      "credential.publishableKey is a secret key",
    ],
    [
      "a share token under another prefix",
      { shareToken: "tok_1" },
      'credential.shareToken must start with "share_"',
    ],
    [
      "an empty session token",
      { publishableKey: "pk_live_1", sessionToken: "" },
      "credential.sessionToken is an empty string",
    ],
  ])("refuses %s by the map's own option, with no map built", (_label, credential, reason) => {
    const before = built.length;
    const construct = () =>
      new MountayaMap({
        client: client as never,
        container: document.createElement("div"),
        credential,
        style: { layers: [], sources: {}, version: 8 },
      });

    expect(construct).toThrow(MountayaElementsError);
    expect(construct).toThrow(`new MountayaMap: ${reason}`);
    // The refusal is the credential's own, never read as the client's address.
    expect(construct).not.toThrow("tilesBaseUrl");
    expect(built.length).toBe(before);
  });
});

describe("a client that states no usable Tile API address", () => {
  const clientStating = (tilesBaseUrl: unknown) => ({
    transport: { mapCredential: {}, requestLanguage: undefined, tilesBaseUrl },
  });

  test.each([
    ["undefined", undefined, "is undefined"],
    ["no string", 42, "is 42"],
    ["a URL over another scheme", "ftp://tiles.example.test", 'is "ftp://tiles.example.test"'],
  ])(
    "is refused in the map's own words when it states %s, with no map built",
    (_form, stated, quoted) => {
      const before = built.length;
      const construct = () =>
        new MountayaMap({
          client: clientStating(stated) as never,
          container: document.createElement("div"),
          style: { layers: [], sources: {}, version: 8 },
        });

      expect(construct).toThrow(MountayaElementsError);
      expect(construct).toThrow(
        `new MountayaMap: the client's Tile API address (client.transport.tilesBaseUrl) ${quoted}`,
      );
      expect(construct).toThrow("baseUrls.tiles");
      expect(construct).toThrow("transformRequest");
      // The transform's own sentence names an option the caller never wrote, and stays the cause.
      expect(construct).not.toThrow("origins[0]");
      expect(built.length).toBe(before);
    },
  );

  test("keeps the transform's own refusal as the cause", () => {
    let thrown: unknown;
    try {
      new MountayaMap({
        client: clientStating(undefined) as never,
        container: document.createElement("div"),
        style: { layers: [], sources: {}, version: 8 },
      });
    } catch (error) {
      thrown = error;
    }

    expect((thrown as Error).cause).toBeInstanceOf(MountayaElementsError);
    expect(((thrown as Error).cause as Error).message).toContain(
      "createTransformRequest: origins[0]",
    );
  });

  test("names an address that holds a password and never quotes it, in the message and its cause", () => {
    let thrown: unknown;
    try {
      new MountayaMap({
        client: clientStating("https://user:s3cret@tiles.example.test") as never,
        container: document.createElement("div"),
        style: { layers: [], sources: {}, version: 8 },
      });
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(MountayaElementsError);
    const refusal = thrown as Error;
    expect(refusal.message).toContain(
      'the client\'s Tile API address (client.transport.tilesBaseUrl) holds an "@" and is not quoted',
    );
    expect(refusal.message).not.toContain("s3cret");
    expect(refusal.cause).toBeInstanceOf(MountayaElementsError);
    expect((refusal.cause as Error).message).not.toContain("s3cret");
  });

  test("a map handed a transformRequest of its own reads no address of the client's", () => {
    expect(
      () =>
        new MountayaMap({
          client: clientStating(undefined) as never,
          container: document.createElement("div"),
          style: { layers: [], sources: {}, version: 8 },
          transformRequest: (url: string) => ({ url }),
        }),
    ).not.toThrow();
  });
});

describe("a failure nobody awaits whose cause is no Error", () => {
  /** A value `String()` throws a TypeError for: it has no `toString` to call. */
  const bare: object = Object.create(null);

  test("a hook that throws one as a base-map switch replays its slot is reported on error, and the switch still resolves", async () => {
    const { map } = build();
    const errors: Error[] = [];
    map.on("error", ({ error }) => errors.push(error));
    let calls = 0;
    await map.setSpecification("held", heldSpecification, {
      onMounted: () => {
        calls += 1;
        if (calls > 1) {
          throw bare;
        }
      },
    });

    expect(await settles(map.setStyle("https://example.test/custom.json"))).toBe("fulfilled");

    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(MountayaElementsRejectionError);
    expect(errors[0]?.cause).toBe(bare);
    expect(errors[0]?.message).toContain("onMounted");
  });

  test("a layers manifest read that rejects with one is reported on error, with the value as its cause", async () => {
    const { client } = build();
    const errors: Error[] = [];
    client.tiles.getTileLayers = () => Promise.reject(bare);
    const map = new MountayaMap({
      client: client as never,
      container: document.createElement("div"),
    } as never);
    map.on("error", ({ error }) => errors.push(error));
    await flushMicrotasks();

    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(MountayaElementsRejectionError);
    expect(errors[0]?.cause).toBe(bare);
    expect(errors[0]?.message).toContain("base map");
  });

  test("an error the renderer reports with a string reaches a handler as an Error, with the string as its cause", () => {
    const { fake, map } = build();
    const errors: Error[] = [];
    map.on("error", ({ error }) => errors.push(error));

    fake.fire("error", { error: "a protocol of the host's own rejected with a string" });

    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(MountayaElementsRejectionError);
    expect(errors[0]?.cause).toBe("a protocol of the host's own rejected with a string");
    expect(errors[0]?.message).toContain("renderer");
  });

  test("an error the renderer reports as an object that holds a message and is no Error reaches a handler as an Error", () => {
    const { fake, map } = build();
    const errors: Error[] = [];
    map.on("error", ({ error }) => errors.push(error));
    // The shape of the renderer's own validation report: a message, and no Error behind it.
    const report = { message: "sources.video: urls is required" };

    fake.fire("error", { error: report });

    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(MountayaElementsRejectionError);
    expect(errors[0]?.cause).toBe(report);
  });

  test("an Error the renderer reports reaches a handler as it was fired", () => {
    const { fake, map } = build();
    const errors: Error[] = [];
    map.on("error", ({ error }) => errors.push(error));
    const fired = new Error("a tile failed to decode");

    fake.fire("error", { error: fired });

    expect(errors).toEqual([fired]);
    expect(errors[0]).toBe(fired);
  });

  test("a refusal that quotes a value no JSON can be made of still names the option", () => {
    const { map } = build();
    const ring: { padding?: unknown } = {};
    ring.padding = ring;

    expect(() => map.fitBounds([6, 45, 7, 46], { padding: 12n as never })).toThrow(
      "fitBounds: padding is 12n",
    );
    expect(() => map.fitBounds([6, 45, 7, 46], { padding: ring as never })).toThrow(
      'fitBounds: padding is {"padding":a value that holds itself}',
    );
    expect(() => map.setConstraints({ maxBounds: [ring, ring] as never })).toThrow(
      MountayaElementsError,
    );
  });
});

describe("a drawing asked for after the first style has loaded, on a map nothing waited on", () => {
  test("is on the style in the step it is asked for, while tiles of that style are in flight", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    // The style loads with nothing of the map's waited on, and its tiles are still loading.
    fake.finishStyle();
    vi.spyOn(fake, "isStyleLoaded").mockReturnValue(false);

    map.setPreview(line);
    map.setHighlight(lineFeature);
    map.setStreetviewCoverage(true);
    void map.setSpecification("held", heldSpecification);
    await flushMicrotasks();

    expect(fake.sources.has("mountaya-preview")).toBe(true);
    expect(fake.sources.has("mountaya-highlight")).toBe(true);
    expect(fake.sources.has("sv-coverage")).toBe(true);
    expect(layerIds(fake)).toContain("held-line");
  });

  test("asked for from the first styleload handler, is on the style in that step", () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    const drawnInTheStep: boolean[] = [];
    map.on("styleload", () => {
      vi.spyOn(fake, "isStyleLoaded").mockReturnValue(false);
      map.setPreview(line);
      drawnInTheStep.push(fake.sources.has("mountaya-preview"));
    });

    fake.finishStyle();

    expect(drawnInTheStep).toEqual([true]);
  });

  test("leaves no listener of its own on the map once that style has loaded", () => {
    renderer.startsUnloaded = true;
    const { fake } = build();
    const waiting = fake.listenerCount();

    fake.finishStyle();

    expect(fake.listenerCount()).toBeLessThan(waiting);
    expect(fake.handlers.get("idle") ?? []).toEqual([]);
  });
});

describe("a preview, a highlight or an emphasis set while a switch fetches its document", () => {
  test("is drawn at once on the base map still shown, as a slot set then is", async () => {
    const { fake, map } = build();
    fake.holdsStyles = true;
    const switching = map.setStyle("https://example.test/slow.json");
    await flushMicrotasks();

    map.setPreview(line);
    map.setHighlight(lineFeature);
    map.setEmphasis(lineFeature);

    expect(fake.sources.has("mountaya-preview")).toBe(true);
    expect(fake.sources.has("mountaya-highlight")).toBe(true);
    expect(fake.sources.has("mountaya-emphasis")).toBe(true);

    fake.deliverStyle();
    await switching;
  });

  test("is drawn again on the style that arrives", async () => {
    const { fake, map } = build();
    fake.holdsStyles = true;
    const switching = map.setStyle("https://example.test/slow.json");
    await flushMicrotasks();
    map.setPreview(line);

    fake.deliverStyle();
    await switching;

    expect(fake.sources.has("mountaya-preview")).toBe(true);
    expect(layerIds(fake)).toEqual(["mountaya-preview-casing", "mountaya-preview-line"]);
  });

  test("stays as drawn, once, on the style that stayed when the document does not arrive", async () => {
    const { fake, map } = build();
    fake.holdsStyles = true;
    const switching = map.setStyle("https://example.test/unreachable.json");
    await flushMicrotasks();
    map.setPreview(line);
    const layers = [...fake.addLayerCalls];

    fake.failStyle();
    await switching;

    expect(fake.addLayerCalls).toEqual(layers);
    expect(layerIds(fake)).toEqual(["mountaya-preview-casing", "mountaya-preview-line"]);
  });

  test("waits for the switch to end while the base map still shown has not loaded", async () => {
    const { fake, map } = build();
    fake.holdsStyles = true;
    const switching = map.setStyle("https://example.test/slow.json");
    await flushMicrotasks();
    vi.spyOn(fake, "isStyleLoaded").mockReturnValue(false);

    map.setPreview(line);

    expect(fake.sources.has("mountaya-preview")).toBe(false);

    vi.mocked(fake.isStyleLoaded).mockRestore();
    fake.deliverStyle();
    await switching;

    expect(fake.sources.has("mountaya-preview")).toBe(true);
  });
});

describe("fit on a Data API drawing", () => {
  const isochronesInput = {
    activity: "HIKING_AND_TRAIL",
    locations: [[6.86, 45.83]],
    range: [900],
    rangeType: "TIME",
  } as const;

  test("fit options the camera cannot frame with are refused by name on an add, before the query", async () => {
    const { dataCalls, fake, map } = build();

    for (const [fit, quoted] of [
      [{ maxZoom: Number.NaN }, "addIsochrones({ fit }): maxZoom is NaN"],
      [{ duration: -1 }, "addIsochrones({ fit }): duration is -1"],
      [{ padding: Number.NaN }, "addIsochrones({ fit }): padding is NaN"],
      [null, "addIsochrones({ fit }): fit is null"],
    ] as const) {
      const refused = map.addIsochrones(isochronesInput as never, { fit: fit as never });
      await expect(refused).rejects.toBeInstanceOf(MountayaElementsError);
      await expect(refused).rejects.toThrow(quoted);
    }

    expect(dataCalls).toEqual([]);
    expect(fake.layers).toEqual([]);
    expect(fake.flyToCalls).toEqual([]);
  });

  test("each add names its own method in the refusal", async () => {
    const { dataCalls, map } = build();
    const fit = { padding: -1 };

    await expect(map.addDirections({} as never, { fit })).rejects.toThrow(
      "addDirections({ fit }): padding is -1",
    );
    await expect(map.addSuggestions({} as never, { fit })).rejects.toThrow(
      "addSuggestions({ fit }): padding is -1",
    );
    await expect(map.addPlaces({} as never, { fit })).rejects.toThrow(
      "addPlaces({ fit }): padding is -1",
    );
    await expect(map.addMatrix({ locations: [] } as never, { fit })).rejects.toThrow(
      "addMatrix({ fit }): padding is -1",
    );
    await expect(map.setPointsOfInterest({} as never, { fit })).rejects.toThrow(
      "setPointsOfInterest({ fit }): padding is -1",
    );
    expect(dataCalls).toEqual([]);
  });

  test("an edit refuses them the same way, with the drawing and its query left as they are", async () => {
    const { dataCalls, fake, map } = build();
    const { id } = await map.addIsochrones(isochronesInput as never);
    await map.setPointsOfInterest({} as never);
    const layersBefore = layerIds(fake);

    const rerun = map.editIsochrones(id, { range: [1800] }, { fit: { padding: -1 } });
    await expect(rerun).rejects.toBeInstanceOf(MountayaElementsError);
    await expect(rerun).rejects.toThrow("editIsochrones({ fit }): padding is -1");
    const restyle = map.editIsochrones(id, {}, { fit: null as never });
    await expect(restyle).rejects.toThrow("editIsochrones({ fit }): fit is null");
    await expect(map.editPointsOfInterest({}, { fit: { duration: -1 } })).rejects.toThrow(
      "editPointsOfInterest({ fit }): duration is -1",
    );

    expect(dataCalls).toHaveLength(2);
    expect(layerIds(fake)).toEqual(layersBefore);
    expect(fake.flyToCalls).toEqual([]);
  });

  test("a fit the camera can frame with still frames the drawing once it is on the map", async () => {
    const { fake, fits, map } = build();

    await map.addIsochrones(isochronesInput as never, { fit: { duration: 0, padding: 24 } });

    expect(fits).toHaveLength(1);
    expect(fits.at(-1)?.[1]).toEqual({ duration: 0, padding: 24 });
    expect(fake.flyToCalls).toHaveLength(1);
  });

  test("a destroyed map refuses nothing", async () => {
    const { map } = build();
    map.destroy();

    await expect(
      map.addIsochrones(isochronesInput as never, { fit: { padding: -1 } }),
    ).resolves.toBeDefined();
  });
});

describe("a WebGL context lost and given back", () => {
  const otherLine: GeoJSON.LineString = {
    coordinates: [
      [7.1, 46.1],
      [7.2, 46.2],
    ],
    type: "LineString",
  };

  /**
   * A map built as MapLibre hands one over, before its first style has loaded, and waited on
   * until it has. The event engine then counts the style as parsed, so a write made while the
   * context is lost is made at once, onto the empty style MapLibre stands up for it.
   */
  const buildAndWait = async () => {
    renderer.startsUnloaded = true;
    const stood = build();
    const ready = stood.map.whenReady();
    stood.fake.finishStyle();
    await ready;

    return stood;
  };

  /** The collection a GeoJSON source of the stand-in holds. */
  const collectionOf = (fake: FakeMap, sourceId: string): unknown =>
    (fake.sources.get(sourceId) as { data?: unknown } | undefined)?.data;

  test("a slot asked for while the context is lost is on the style once the context returns", async () => {
    const { fake, map } = await buildAndWait();
    fake.loseContext();

    await map.setSpecification("held", heldSpecification);
    map.setPreview(line);
    fake.restoreContext();
    fake.finishRestore();
    await flushMicrotasks();

    expect(layerIds(fake)).toContain("held-line");
    expect(fake.sources.has("mountaya-preview")).toBe(true);
    expect(map.getSpecifications()).toEqual(["held"]);
  });

  test("a slot cleared while the context is lost stays off the style the context brings back", async () => {
    const { fake, map } = await buildAndWait();
    await map.setSpecification("held", heldSpecification);
    map.setHighlight(lineFeature);
    fake.loseContext();

    map.removeSpecification("held");
    map.clearHighlight();
    fake.restoreContext();
    fake.finishRestore();
    await flushMicrotasks();

    expect(layerIds(fake)).toEqual([]);
    expect([...fake.sources.keys()]).toEqual([]);
    expect(map.getSpecifications()).toEqual([]);
  });

  test("a layer of your own removed while the context is lost stays off the style the context brings back", async () => {
    const { fake, map } = await buildAndWait();
    const own = { id: "own", source: "own-source", type: "line" } as never;
    const kept = { id: "kept", source: "own-source", type: "line" } as never;
    map.addLayer(own, LayerRank.POI);
    map.addLayer(kept, LayerRank.POI);
    fake.loseContext();

    map.removeLayer("own");
    fake.restoreContext();
    fake.finishRestore();
    await flushMicrotasks();

    // The style kept aside holds both. The one removed meanwhile comes off as it returns, and
    // the one left alone is back under the rank it had.
    expect(layerIds(fake)).toEqual(["kept"]);
    map.addLayer({ id: "under", source: "own-source", type: "line" } as never, LayerRank.OVERLAY);
    expect(layerIds(fake)).toEqual(["under", "kept"]);
  });

  test("a layer removed while the context is lost and added again on the styleload that follows is the one added", async () => {
    const { fake, map } = await buildAndWait();
    map.addLayer({ id: "own", paint: { "line-width": 1 }, type: "line" } as never, LayerRank.POI);
    fake.loseContext();
    map.removeLayer("own");
    map.on("styleload", () => {
      map.addLayer({ id: "own", paint: { "line-width": 4 }, type: "line" } as never, LayerRank.POI);
    });

    fake.restoreContext();
    fake.finishRestore();
    await flushMicrotasks();

    expect(fake.layers.filter((layer) => layer.id === "own")).toEqual([
      { id: "own", paint: { "line-width": 4 }, type: "line" },
    ]);
  });

  test("a layer of your own added while the context is lost is yours to add again on the styleload that follows", async () => {
    const { fake, map } = await buildAndWait();
    const added = { id: "added", source: "own-source", type: "line" } as never;
    fake.loseContext();

    map.addLayer(added, LayerRank.POI);
    const onStyleAsItLoads: string[][] = [];
    map.on("styleload", () => {
      onStyleAsItLoads.push(layerIds(fake));
      map.addLayer(added, LayerRank.POI);
    });
    fake.restoreContext();
    fake.finishRestore();
    await flushMicrotasks();

    // The style the context brings back never held the layer, as after a base-map switch.
    expect(onStyleAsItLoads).toEqual([[]]);
    expect(layerIds(fake)).toEqual(["added"]);
  });

  test("a Street View coverage hidden while the context is lost stays off, and is shown again when asked", async () => {
    const { fake, map } = await buildAndWait();
    map.setStreetviewCoverage(true);
    fake.loseContext();

    map.setStreetviewCoverage(false);
    fake.restoreContext();
    fake.finishRestore();
    await flushMicrotasks();

    expect(layerIds(fake)).toEqual([]);
    expect(fake.sources.has("sv-coverage")).toBe(false);

    map.setStreetviewCoverage(true);

    expect(layerIds(fake)).toEqual(["sv-coverage-layer"]);
  });

  test("a Street View coverage hidden and shown again while the context is lost is on the style it brings back", async () => {
    const { fake, map } = await buildAndWait();
    map.setStreetviewCoverage(true);
    fake.loseContext();

    map.setStreetviewCoverage(false);
    map.setStreetviewCoverage(true);
    fake.restoreContext();
    fake.finishRestore();
    await flushMicrotasks();

    expect(layerIds(fake)).toEqual(["sv-coverage-layer"]);
    expect(fake.sources.has("sv-coverage")).toBe(true);
  });

  test("a Street View coverage hidden and shown again under another paint while the context is lost returns under that paint", async () => {
    const { fake, map } = await buildAndWait();
    map.setStreetviewCoverage(true);
    fake.loseContext();

    map.setStreetviewCoverage(false);
    map.setStreetviewCoverage(true, { "raster-hue-rotate": 180 });
    fake.restoreContext();
    fake.finishRestore();
    await flushMicrotasks();

    expect(layerIds(fake)).toEqual(["sv-coverage-layer"]);
    expect(paintOf(fake, "sv-coverage-layer", "raster-hue-rotate")).toBe(180);
    expect(paintOf(fake, "sv-coverage-layer", "raster-fade-duration")).toBe(0);
  });

  test("a Street View coverage shown and hidden again while the context is lost stays off the style it brings back", async () => {
    const { fake, map } = await buildAndWait();
    map.setStreetviewCoverage(true);
    fake.loseContext();

    map.setStreetviewCoverage(false);
    map.setStreetviewCoverage(true, { "raster-hue-rotate": 180 });
    map.setStreetviewCoverage(false);
    fake.restoreContext();
    fake.finishRestore();
    await flushMicrotasks();

    expect(layerIds(fake)).toEqual([]);
    expect(fake.sources.has("sv-coverage")).toBe(false);
  });

  test("a slot drawn before the loss and left alone is the one the context brings back, drawn once", async () => {
    const { fake, map } = await buildAndWait();
    const onMounted = vi.fn();
    await map.setSpecification("held", heldSpecification, { onMounted });
    map.setHighlight(lineFeature);
    fake.loseContext();
    fake.addLayerCalls.length = 0;
    fake.addSourceCalls.length = 0;
    onMounted.mockClear();

    fake.restoreContext();
    fake.finishRestore();
    await flushMicrotasks();

    expect(layerIds(fake)).toEqual(expect.arrayContaining(["held-line"]));
    expect(fake.addLayerCalls).toEqual([]);
    expect(fake.addSourceCalls).toEqual([]);
    expect(onMounted).not.toHaveBeenCalled();
    // The registry answers for the layers the reader sees again.
    map.removeSpecification("held");
    expect(layerIds(fake)).not.toContain("held-line");
  });

  test("a preview moved while the context is lost reads where it was moved to", async () => {
    const { fake, map } = await buildAndWait();
    map.setPreview(line);
    fake.loseContext();

    map.setPreview(otherLine);
    fake.restoreContext();
    fake.finishRestore();
    await flushMicrotasks();

    expect(collectionOf(fake, "mountaya-preview")).toEqual({
      features: [{ geometry: otherLine, properties: {}, type: "Feature" }],
      type: "FeatureCollection",
    });
  });

  test("a layer shown again while the context is lost is visible once it returns, and one hidden meanwhile is hidden", async () => {
    const { fake, map } = await buildAndWait();
    await map.setSpecification(
      "held",
      specification("held", [
        { id: "held-line", sourceLayer: "lines" },
        { id: "held-point", sourceLayer: "points" },
      ]),
    );
    map.setLayerVisibility("held-line", false);
    fake.loseContext();

    map.setLayerVisibility("held-line", true);
    map.setLayerVisibility("held-point", false);
    fake.restoreContext();
    fake.finishRestore();
    await flushMicrotasks();

    const visibility = (id: string): unknown =>
      (fake.layers.find((layer) => layer.id === id) as { layout?: { visibility?: unknown } })
        ?.layout?.visibility;
    expect(visibility("held-line")).toBe("visible");
    expect(visibility("held-point")).toBe("none");
  });

  test("reports one styleload, as the style returns, and none for the empty style a write stands up meanwhile", async () => {
    const { fake, map } = await buildAndWait();
    const heard: string[] = [];
    map.on("styleload", () => heard.push("styleload"));
    fake.loseContext();

    map.setPreview(line);
    expect(heard).toEqual([]);

    fake.restoreContext();
    fake.finishRestore();
    await flushMicrotasks();

    expect(heard).toEqual(["styleload"]);
  });

  test("a hook of a slot drawn while the context was lost that throws as it returns is reported on error", async () => {
    const { fake, map } = await buildAndWait();
    const errors: Error[] = [];
    map.on("error", ({ error }) => errors.push(error));
    fake.loseContext();
    errors.length = 0;
    let calls = 0;
    await map.setSpecification("held", heldSpecification, {
      onMounted: () => {
        calls += 1;
        if (calls > 1) {
          throw new Error("the hook broke on the way back");
        }
      },
    });

    fake.restoreContext();
    fake.finishRestore();
    await flushMicrotasks();

    expect(errors.map((error) => error.message)).toEqual(["the hook broke on the way back"]);
    expect(layerIds(fake)).toContain("held-line");
  });

  describe("a base-map switch asked for meanwhile", () => {
    const customStyle = "https://example.test/custom.json";
    const satelliteStyle = "https://tiles.mountaya.com/satellite.json";

    test("is made once the context returns and settles then, with every slot drawn on the style it brings in", async () => {
      const { fake, map } = await buildAndWait();
      await map.setSpecification("held", heldSpecification);
      fake.loseContext();

      const switching = map.setStyle(customStyle);
      // A renderer that holds no context is asked for no style, and the call waits on its switch.
      await expect(settles(switching)).resolves.toBe("pending");
      expect(fake.setStyleCalls).toEqual([]);

      fake.restoreContext();
      fake.finishRestore();
      await switching;

      expect(fake.setStyleCalls).toEqual([customStyle]);
      expect(layerIds(fake)).toEqual(["held-line"]);
    });

    test("is the terrain getTerrain names from the call on, across the loss and the return", async () => {
      const { fake, map } = await buildAndWait();
      await map.setTerrain("outdoors");
      fake.loseContext();

      const switching = map.setTerrain("satellite");
      await flushMicrotasks();
      expect(map.getTerrain()).toBe("satellite");

      fake.restoreContext();
      expect(map.getTerrain()).toBe("satellite");
      fake.finishRestore();
      await switching;

      expect(map.getTerrain()).toBe("satellite");
      expect(fake.setStyleCalls.at(-1)).toBe(satelliteStyle);
    });

    test("holds the work queued behind it through an error and an idle the renderer reports while it waits", async () => {
      const { fake, map } = await buildAndWait();
      fake.loseContext();
      const ranOver: unknown[] = [];

      const switching = map.setStyle(customStyle);
      map.events.afterStyleLoad(() => {
        ranOver.push(fake.setStyleCalls.at(-1));
      });
      // A source of the host's own whose description fails, with no context to draw on.
      fake.fire("error", { error: new Error("source: 503") });
      fake.fire("idle");
      expect(ranOver).toEqual([]);
      expect(map.events.isStyleReloading()).toBe(true);

      fake.restoreContext();
      fake.finishRestore();
      await switching;

      expect(ranOver).toEqual([customStyle]);
    });

    test("yields to a later one asked for meanwhile, which is the one made", async () => {
      const { fake, map } = await buildAndWait();
      fake.loseContext();

      const earlier = map.setStyle("https://example.test/earlier.json");
      const later = map.setStyle(customStyle);
      fake.restoreContext();
      fake.finishRestore();
      await Promise.all([earlier, later]);

      expect(fake.setStyleCalls).toEqual([customStyle]);
    });

    test("asks the renderer for no style where the terrain asked for is the one the context brings back", async () => {
      const { fake, map } = await buildAndWait();
      await map.setTerrain("outdoors");
      fake.loseContext();
      fake.setStyleCalls.length = 0;

      const away = map.setTerrain("satellite");
      await flushMicrotasks();
      const back = map.setTerrain("outdoors");
      await flushMicrotasks();
      fake.restoreContext();
      fake.finishRestore();
      await Promise.all([away, back]);

      expect(fake.setStyleCalls).toEqual([]);
      expect(map.getTerrain()).toBe("outdoors");
    });

    test("rejects with the package's error where the map is destroyed before the context returns", async () => {
      const { fake, map } = await buildAndWait();
      fake.loseContext();

      const switching = map.setStyle(customStyle);
      await flushMicrotasks();
      map.destroy();

      await expect(switching).rejects.toBeInstanceOf(MountayaElementsError);
      await expect(switching).rejects.toThrow(
        "The map was destroyed while a base-map switch waited for its WebGL context to return",
      );
      expect(fake.setStyleCalls).toEqual([]);
    });

    test("is made over the style a transformStyle reads as the one the context brought back", async () => {
      const { fake, map } = await buildAndWait();
      map.addLayer({ id: "own", source: "own-source", type: "line" } as never, LayerRank.POI);
      fake.loseContext();
      const seen: string[][] = [];

      const switching = map.setStyle(customStyle, {
        transformStyle: (previous, next) => {
          seen.push((previous?.layers ?? []).map((layer) => layer.id));

          return next;
        },
      });
      fake.restoreContext();
      fake.finishRestore();
      await switching;

      expect(seen).toEqual([["own"]]);
    });

    test("rejects with the package's error, and asks the renderer for no style, where the map is destroyed from the styleload of the style the context brings back", async () => {
      const { fake, map } = await buildAndWait();
      fake.loseContext();

      const switching = map.setStyle(customStyle);
      await flushMicrotasks();
      map.on("styleload", () => {
        map.destroy();
      });
      fake.restoreContext();
      fake.finishRestore();

      await expect(switching).rejects.toBeInstanceOf(MountayaElementsError);
      await expect(switching).rejects.toThrow(
        "The map was destroyed while a base-map switch waited for its WebGL context to return",
      );
      expect(fake.setStyleCalls).toEqual([]);
    });

    test("holds the work queued behind it through events.afterStyleLoad until the style it brings in has loaded", async () => {
      const { fake, map } = await buildAndWait();
      fake.loseContext();
      const ranOver: unknown[][] = [];

      const switching = map.setStyle(customStyle);
      map.events.afterStyleLoad(() => {
        ranOver.push([...fake.setStyleCalls]);
      });
      // Not on a renderer that holds no style, and not on the style the context brings back,
      // which the switch replaces.
      expect(ranOver).toEqual([]);
      fake.restoreContext();
      fake.finishRestore();
      expect(ranOver).toEqual([]);
      await switching;

      expect(ranOver).toEqual([[customStyle]]);
      expect(map.events.isStyleReloading()).toBe(false);
    });

    test("draws a slot asked for while it waits on the style it brings in, and settles the call that asked for the slot then", async () => {
      const { fake, map } = await buildAndWait();
      fake.loseContext();

      const switching = map.setStyle(customStyle);
      map.setPreview(line);
      const mounting = map.setSpecification("held", heldSpecification);
      await expect(settles(mounting)).resolves.toBe("pending");
      fake.restoreContext();
      fake.finishRestore();
      await Promise.all([switching, mounting]);

      expect(fake.setStyleCalls).toEqual([customStyle]);
      expect(layerIds(fake)).toEqual(
        expect.arrayContaining(["held-line", "mountaya-preview-casing", "mountaya-preview-line"]),
      );
      expect(map.getSpecifications()).toEqual(["held"]);
    });

    test("places a Street View coverage first shown while it waits on the style it brings in, as behind a switch made at once", async () => {
      const { fake, map } = await buildAndWait();
      fake.loseContext();

      const switching = map.setStyle(customStyle);
      map.setStreetviewCoverage(true, { "raster-hue-rotate": 180 });
      fake.restoreContext();
      fake.finishRestore();
      await switching;

      expect(layerIds(fake)).toEqual(["sv-coverage-layer"]);
      expect(paintOf(fake, "sv-coverage-layer", "raster-hue-rotate")).toBe(180);
    });

    test("holds that work across a second loss of the context, met while the document of the switch is on its way", async () => {
      const { fake, map } = await buildAndWait();
      fake.loseContext();
      const ranOver: unknown[][] = [];

      const switching = map.setStyle(customStyle);
      map.events.afterStyleLoad(() => {
        ranOver.push([...fake.setStyleCalls]);
      });
      fake.holdsStyles = true;
      fake.restoreContext();
      fake.finishRestore();
      await flushMicrotasks();
      // The switch is asked of the renderer, and the context goes again before its document lands.
      expect(fake.setStyleCalls).toEqual([customStyle]);
      fake.loseContext();
      fake.holdsStyles = false;
      fake.restoreContext();
      fake.finishRestore();
      expect(ranOver).toEqual([]);
      await switching;

      expect(ranOver).toEqual([[customStyle, customStyle]]);
      expect(map.events.isStyleReloading()).toBe(false);
    });

    test("holds that work through the empty style the renderer stands up for a write made with no context", async () => {
      const { fake, map } = await buildAndWait();
      fake.loseContext();
      const ranOver: unknown[][] = [];

      const switching = map.setStyle(customStyle);
      map.events.afterStyleLoad(() => {
        ranOver.push([...fake.setStyleCalls]);
      });
      map.raw.addSource("own-source", {
        data: { features: [], type: "FeatureCollection" },
        type: "geojson",
      });
      expect(ranOver).toEqual([]);
      fake.restoreContext();
      fake.finishRestore();
      await switching;

      expect(ranOver).toEqual([[customStyle]]);
    });

    test("releases that work onto the style the context brings back where that style shows the terrain asked for", async () => {
      const { fake, map } = await buildAndWait();
      await map.setTerrain("outdoors");
      fake.loseContext();
      fake.setStyleCalls.length = 0;
      let ran = 0;

      const away = map.setTerrain("satellite");
      await flushMicrotasks();
      const back = map.setTerrain("outdoors");
      await flushMicrotasks();
      map.events.afterStyleLoad(() => {
        ran += 1;
      });
      expect(ran).toBe(0);
      fake.restoreContext();
      fake.finishRestore();
      await Promise.all([away, back]);

      expect({ asked: fake.setStyleCalls, ran }).toEqual({ asked: [], ran: 1 });
      expect(map.events.isStyleReloading()).toBe(false);
    });
  });

  test("a base-map switch whose document was on its way as the context was lost holds the work queued behind it until the style it is made again with has loaded", async () => {
    const { fake, map } = await buildAndWait();
    const satelliteStyle = "https://tiles.mountaya.com/satellite.json";
    await map.setTerrain("outdoors");
    fake.holdsStyles = true;
    const switching = map.setTerrain("satellite");
    await flushMicrotasks();
    const ranOver: unknown[][] = [];
    map.events.afterStyleLoad(() => {
      ranOver.push([...fake.setStyleCalls]);
    });
    fake.loseContext();
    fake.holdsStyles = false;
    fake.setStyleCalls.length = 0;

    fake.restoreContext();
    fake.finishRestore();
    // The style the context brings back is the one the switch replaces a step later.
    expect(ranOver).toEqual([]);
    await switching;

    expect(ranOver).toEqual([[satelliteStyle]]);
    expect(map.events.isStyleReloading()).toBe(false);
  });

  test("a base-map switch asked for after the loss keeps the wait when the switch the loss interrupted comes back to it", async () => {
    const { fake, map } = await buildAndWait();
    await map.setTerrain("outdoors");
    fake.holdsStyles = true;
    const interrupted = map.setTerrain("satellite");
    await flushMicrotasks();
    fake.loseContext();
    fake.holdsStyles = false;
    fake.setStyleCalls.length = 0;

    // A terrain switch reads the manifest first, so it reaches the wait between the step the
    // loss interrupts the earlier switch in and the step that switch comes back to wait in.
    const later = map.setTerrain("outdoors");
    await flushMicrotasks();

    // The later request is the one that waits, and the context is still lost.
    await expect(settles(later)).resolves.toBe("pending");
    expect(map.events.isStyleReloading()).toBe(true);

    fake.restoreContext();
    fake.finishRestore();
    await Promise.all([interrupted, later]);

    // The style the context brings back shows the terrain asked for last.
    expect(fake.setStyleCalls).toEqual([]);
    expect(map.getTerrain()).toBe("outdoors");
    expect(map.events.isStyleReloading()).toBe(false);
  });

  test.each([0, 1, 2, 3, 4, 5, 6])(
    "a map destroyed %i steps after the loss interrupted a switch settles that switch's call",
    async (steps) => {
      const { fake, map } = await buildAndWait();
      await map.setTerrain("outdoors");
      fake.holdsStyles = true;
      const interrupted = map.setTerrain("satellite");
      await flushMicrotasks();
      fake.loseContext();

      // The switch comes back to wait for the context some steps after the loss, and the map
      // may go at any of them.
      for (let step = 0; step < steps; step += 1) {
        await Promise.resolve();
      }
      map.destroy();

      await expect(settles(interrupted)).resolves.not.toBe("pending");
    },
  );

  test("a base-map switch whose document was on its way as the context was lost is made again once the context returns", async () => {
    const { fake, map } = await buildAndWait();
    await map.setTerrain("outdoors");
    fake.holdsStyles = true;
    const switching = map.setTerrain("satellite");
    await flushMicrotasks();
    fake.loseContext();
    fake.holdsStyles = false;
    fake.setStyleCalls.length = 0;

    fake.restoreContext();
    expect(map.getTerrain()).toBe("satellite");
    fake.finishRestore();
    await switching;

    expect(fake.setStyleCalls).toEqual(["https://tiles.mountaya.com/satellite.json"]);
    expect(map.getTerrain()).toBe("satellite");
  });

  describe("a Street View coverage first shown meanwhile", () => {
    test("is on the style once the context returns", async () => {
      const { fake, map } = await buildAndWait();
      fake.loseContext();

      map.setStreetviewCoverage(true);
      fake.restoreContext();
      fake.finishRestore();
      await flushMicrotasks();

      expect(layerIds(fake)).toEqual(["sv-coverage-layer"]);
      expect(fake.sources.has("sv-coverage")).toBe(true);
    });

    test("returns under the paint it was asked for, over the defaults", async () => {
      const { fake, map } = await buildAndWait();
      fake.loseContext();

      map.setStreetviewCoverage(true, { "raster-hue-rotate": 180 });
      fake.restoreContext();
      fake.finishRestore();
      await flushMicrotasks();

      expect(paintOf(fake, "sv-coverage-layer", "raster-hue-rotate")).toBe(180);
      expect(paintOf(fake, "sv-coverage-layer", "raster-fade-duration")).toBe(0);
    });

    test("stays off the style the context brings back where it was hidden again meanwhile", async () => {
      const { fake, map } = await buildAndWait();
      fake.loseContext();

      map.setStreetviewCoverage(true);
      map.setStreetviewCoverage(false);
      fake.restoreContext();
      fake.finishRestore();
      await flushMicrotasks();

      expect(layerIds(fake)).toEqual([]);
      expect(fake.sources.has("sv-coverage")).toBe(false);
    });

    test("is written onto no style while the map holds no context", async () => {
      const { fake, map } = await buildAndWait();
      fake.loseContext();
      fake.addLayerCalls.length = 0;
      fake.addSourceCalls.length = 0;

      map.setStreetviewCoverage(true);

      expect(fake.addLayerCalls).toEqual([]);
      expect(fake.addSourceCalls).toEqual([]);
    });
  });

  test("a Street View coverage shown as the context was lost and asked for again meanwhile is on the style once, under the paint it had", async () => {
    const { fake, map } = await buildAndWait();
    map.setStreetviewCoverage(true);
    fake.loseContext();
    fake.addLayerCalls.length = 0;

    map.setStreetviewCoverage(true, { "raster-hue-rotate": 180 });
    fake.restoreContext();
    fake.finishRestore();
    await flushMicrotasks();

    expect(layerIds(fake)).toEqual(["sv-coverage-layer"]);
    expect(fake.addLayerCalls).toEqual([]);
    expect(paintOf(fake, "sv-coverage-layer", "raster-hue-rotate")).toBeUndefined();
  });
});

describe("a WebGL context lost on a map that holds no loaded style, which the renderer keeps none of", () => {
  const customStyle = "https://example.test/custom.json";

  /** A map whose first style failed to load, as MapLibre reports one: `error`, and no load. */
  const builtOnAFailedStyle = () => {
    renderer.startsUnloaded = true;
    const stood = build();
    stood.fake.failStyle();

    return stood;
  };

  /** A map whose first style has loaded, as {@link build} hands one over once it has. */
  const builtAndLoaded = async () => {
    renderer.startsUnloaded = true;
    const stood = build();
    const ready = stood.map.whenReady();
    stood.fake.finishStyle();
    await ready;

    return stood;
  };

  test("a base-map switch asked for while the context is lost is made as the context returns, and the work queued behind it runs on its style", async () => {
    const { fake, map } = builtOnAFailedStyle();
    fake.loseContext();
    const ranOver: unknown[][] = [];

    map.setPreview(line);
    const switching = map.setStyle(customStyle);
    map.events.afterStyleLoad(() => {
      ranOver.push([...fake.setStyleCalls]);
    });
    await expect(settles(switching)).resolves.toBe("pending");
    expect(fake.setStyleCalls).toEqual([]);

    // The renderer kept no style aside, so it sets none again and no load follows the return.
    fake.restoreContext();
    await expect(settles(switching)).resolves.toBe("fulfilled");

    expect(fake.setStyleCalls).toEqual([customStyle]);
    expect(ranOver).toEqual([[customStyle]]);
    expect(layerIds(fake)).toEqual(["mountaya-preview-casing", "mountaya-preview-line"]);
    expect(map.events.isStyleReloading()).toBe(false);
  });

  test("a base-map switch under a transformStyle asked for while the context is lost is made from the document alone", async () => {
    const { fake, map } = builtOnAFailedStyle();
    fake.loseContext();
    const seen: unknown[] = [];

    const switching = map.setStyle(customStyle, {
      transformStyle: (previous, next) => {
        seen.push(previous);

        return next;
      },
    });
    fake.restoreContext();

    await expect(settles(switching)).resolves.toBe("fulfilled");
    expect(fake.setStyleCalls.at(-1)).toBe(customStyle);
    expect(seen).toEqual([undefined]);
    expect(map.events.isStyleReloading()).toBe(false);
  });

  test.each([
    ["with no hook", {}],
    [
      "under a transformStyle",
      {
        transformStyle: (_previous: StyleSpecification | undefined, next: StyleSpecification) =>
          next,
      },
    ],
  ])(
    "a base-map switch %s asked for once the context is back is made, and the work queued behind it runs once, on its style",
    async (_title, options) => {
      const { fake, map } = builtOnAFailedStyle();
      fake.loseContext();
      fake.restoreContext();
      await flushMicrotasks();
      const ranOver: unknown[] = [];

      const switching = map.setStyle(customStyle, options);
      map.events.afterStyleLoad(() => {
        ranOver.push(fake.setStyleCalls.at(-1));
      });

      await expect(settles(switching)).resolves.toBe("fulfilled");
      expect(ranOver).toEqual([customStyle]);
      expect(fake.addSourceCalls).toEqual([]);
      expect(map.events.isStyleReloading()).toBe(false);
    },
  );

  test("a terrain asked for while the context is lost is made as the context returns, and is the one getTerrain names", async () => {
    const { fake, map } = builtOnAFailedStyle();
    fake.loseContext();

    const switching = map.setTerrain("satellite");
    await flushMicrotasks();
    fake.restoreContext();

    await expect(settles(switching)).resolves.toBe("fulfilled");
    expect(fake.setStyleCalls).toEqual(["https://tiles.mountaya.com/satellite.json"]);
    expect(map.getTerrain()).toBe("satellite");
  });

  test("a base map asked for again as the context returns with no style kept ends its reload on the failure of its document", async () => {
    // A style has loaded on this map, but the renderer holds none as the context returns, and it
    // draws no frame over none: the idle a reload over a loaded style waits for never comes.
    const { fake, map } = await builtAndLoaded();
    const errors: unknown[] = [];
    map.on("error", ({ error }) => {
      errors.push(error);
    });
    fake.loseContext();
    // The style kept aside is set again and is still loading as the context goes a second time,
    // so the renderer keeps nothing aside.
    fake.restoreContext();
    fake.loseContext();
    fake.failingStyles = 1;

    fake.restoreContext();
    await flushMicrotasks();
    const ran = vi.fn();
    map.events.afterStyleLoad(ran);

    expect(map.events.isStyleReloading()).toBe(false);
    expect(ran).toHaveBeenCalledTimes(1);
    expect(errors.length).toBeGreaterThan(0);
  });

  test("a switch made over the style the renderer stood up for a write made with no context settles, with that write gone", async () => {
    const { fake, map } = builtOnAFailedStyle();
    fake.loseContext();
    map.raw.addSource("own-source", {
      data: { features: [], type: "FeatureCollection" },
      type: "geojson",
    });

    const switching = map.setStyle(customStyle);
    fake.restoreContext();

    await expect(settles(switching)).resolves.toBe("fulfilled");
    expect(fake.setStyleCalls).toEqual([customStyle]);
    expect(fake.sources.has("own-source")).toBe(false);
  });

  test("the terrain a style under construction went with can be asked for again, and is asked of the renderer", async () => {
    const { fake, map } = await builtAndLoaded();
    const outdoorsStyle = "https://tiles.mountaya.com/outdoors.json";
    await map.setTerrain("outdoors");
    fake.holdsStyles = true;
    const away = map.setTerrain("satellite");
    await flushMicrotasks();
    // The renderer cannot apply the switch as a change and builds its style from scratch: the
    // style on the map has not loaded as the context goes, so none is kept aside.
    fake.rebuildStyle();
    fake.loseContext();
    fake.holdsStyles = false;
    fake.setStyleCalls.length = 0;

    const back = map.setTerrain("outdoors");
    await flushMicrotasks();
    fake.restoreContext();
    await Promise.all([away, back]);

    // No style on the map shows that terrain any more, so the switch is made.
    expect(fake.setStyleCalls).toEqual([outdoorsStyle]);
    expect(map.getTerrain()).toBe("outdoors");
  });

  test("a Street View coverage asked for while the context is lost is asked for again as the context returns with no style", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    // A wait the failure's idle releases, which leaves the event engine counting the style as
    // able to take a write: the coverage is then read in the step it is asked for.
    map.events.afterStyleLoad(() => {});
    fake.failStyle();
    fake.loseContext();

    map.setStreetviewCoverage(true, { "raster-hue-rotate": 180 });
    expect(layerIds(fake)).toEqual([]);
    fake.restoreContext();

    expect(layerIds(fake)).toEqual(["sv-coverage-layer"]);
    expect(paintOf(fake, "sv-coverage-layer", "raster-hue-rotate")).toBe(180);
  });

  test("a switch whose document fails, on a map no style has loaded on, settles on the failure", async () => {
    const { fake, map } = builtOnAFailedStyle();
    fake.failingStyles = 1;

    const switching = map.setStyle(customStyle);
    await flushMicrotasks();

    await expect(settles(switching)).resolves.toBe("fulfilled");
    expect(map.events.isStyleReloading()).toBe(false);
  });

  test("a terrain asked for while the first style is still on its way as the context goes is made as the context returns", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    // The renderer drops the first style's request with the context and reports nothing.
    fake.loseContext();

    const switching = map.setTerrain("satellite");
    await flushMicrotasks();
    fake.restoreContext();
    await flushMicrotasks();

    await expect(settles(switching)).resolves.toBe("fulfilled");
    expect(fake.setStyleCalls).toEqual(["https://tiles.mountaya.com/satellite.json"]);
    expect(map.getTerrain()).toBe("satellite");
  });

  describe("after a second loss, met before the style kept aside at the first has loaded", () => {
    /** A map that lost its context twice, the second time while the style kept aside was set again. */
    const lostTwice = async () => {
      const stood = await builtAndLoaded();
      await stood.map.setSpecification("held", heldSpecification);
      stood.fake.loseContext();
      stood.fake.restoreContext();
      stood.fake.loseContext();

      return stood;
    };

    test("the base map that went with the context is asked for again as it returns, and the work held for it runs on it", async () => {
      const { fake, map } = await lostTwice();
      const ran: unknown[][] = [];
      map.events.afterStyleLoad(() => {
        ran.push([...fake.setStyleCalls]);
      });
      fake.setStyleCalls.length = 0;

      fake.restoreContext();
      expect(ran).toEqual([]);
      await flushMicrotasks();

      const hostStyle = { layers: [], sources: {}, version: 8 };
      expect(fake.setStyleCalls).toEqual([hostStyle]);
      expect(ran).toEqual([[hostStyle]]);
      expect(layerIds(fake)).toEqual(["held-line"]);
      expect(map.getTerrain()).toBeNull();
      expect(map.events.isStyleReloading()).toBe(false);
    });

    test("a catalogue terrain that went with the context is asked for again, and getTerrain names it throughout", async () => {
      const { fake, map } = await builtAndLoaded();
      await map.setTerrain("outdoors");
      await map.setSpecification("held", heldSpecification);
      fake.loseContext();
      fake.restoreContext();
      fake.loseContext();
      fake.setStyleCalls.length = 0;

      fake.restoreContext();
      expect(map.getTerrain()).toBe("outdoors");
      await flushMicrotasks();

      expect(fake.setStyleCalls).toEqual(["https://tiles.mountaya.com/outdoors.json"]);
      expect(map.getTerrain()).toBe("outdoors");
      expect(layerIds(fake)).toEqual(["held-line"]);
    });

    test("a style the renderer stands up for a write made meanwhile is reported by no styleload", async () => {
      const { map } = await lostTwice();
      let loads = 0;
      map.on("styleload", () => {
        loads += 1;
      });

      map.raw.addSource("own-source", {
        data: { features: [], type: "FeatureCollection" },
        type: "geojson",
      });

      // The context is still lost: the style is the empty one, and the reader never sees it.
      expect(loads).toBe(0);
    });

    test("a base-map switch asked for afterwards is made, and every slot is drawn on the style it brings in", async () => {
      const { fake, map } = await lostTwice();
      fake.restoreContext();
      await flushMicrotasks();

      await expect(settles(map.setStyle(customStyle))).resolves.toBe("fulfilled");

      expect(fake.setStyleCalls.at(-1)).toBe(customStyle);
      expect(layerIds(fake)).toEqual(["held-line"]);
    });
  });
});

describe("a base-map switch under a transformStyle, after the style the map was built with failed to load", () => {
  const customStyle = "https://example.test/custom.json";

  /** A map whose first style failed to load, as MapLibre reports one: `error`, and no load. */
  const builtOnAFailedStyle = () => {
    renderer.startsUnloaded = true;
    const stood = build();
    stood.fake.failStyle();

    return stood;
  };

  test("is made: the renderer drops the style that never loaded, the hook reads no style before the document, and the call resolves", async () => {
    const { fake, map } = builtOnAFailedStyle();
    const seen: unknown[] = [];

    const switching = map.setStyle(customStyle, {
      transformStyle: (previous, next) => {
        seen.push(previous);

        return next;
      },
    });

    await expect(settles(switching)).resolves.toBe("fulfilled");
    expect(fake.setStyleCalls).toEqual([null, customStyle]);
    expect(seen).toEqual([undefined]);
  });

  test("draws what was asked for meanwhile onto the style the switch brings in", async () => {
    const { fake, map } = builtOnAFailedStyle();
    map.setPreview(line);

    const switching = map.setStyle(customStyle, { transformStyle: (_previous, next) => next });

    await expect(settles(switching)).resolves.toBe("fulfilled");
    expect(layerIds(fake)).toEqual(["mountaya-preview-casing", "mountaya-preview-line"]);
  });

  test("is made after a switch under a hook whose own document failed to load: the renderer drops that style too, and the hook reads no style before the document", async () => {
    const { fake, map } = builtOnAFailedStyle();
    const goneStyle = "https://example.test/gone.json";
    const seen: unknown[] = [];
    const hook = {
      transformStyle: (previous: StyleSpecification | undefined, next: StyleSpecification) => {
        seen.push(previous);

        return next;
      },
    };
    fake.failingStyles = 1;
    const failed = map.setStyle(goneStyle, hook);
    await flushMicrotasks();

    const switching = map.setStyle(customStyle, hook);

    await expect(settles(switching)).resolves.toBe("fulfilled");
    expect(fake.setStyleCalls).toEqual([null, goneStyle, null, customStyle]);
    expect(seen).toEqual([undefined]);
    // The switch that failed is the earlier request, and settles as the later one is made.
    await expect(settles(failed)).resolves.toBe("fulfilled");
  });

  test("a switch with no hook from that state asks the renderer to drop nothing", async () => {
    const { fake, map } = builtOnAFailedStyle();

    await map.setStyle(customStyle);

    expect(fake.setStyleCalls).toEqual([customStyle]);
  });

  test("a switch under a hook from a style that loaded asks the renderer to drop nothing", async () => {
    const { fake, map } = build();

    await map.setStyle(customStyle, { transformStyle: (_previous, next) => next });

    expect(fake.setStyleCalls).toEqual([customStyle]);
  });
});

describe("a transformStyle that throws", () => {
  const hookFault = new Error("the hook broke");
  const brokenHook = {
    transformStyle: (): StyleSpecification => {
      throw hookFault;
    },
  };

  test("rejects the call with what the hook threw, and ends the reload", async () => {
    const { map } = build();

    await expect(map.setStyle("https://example.test/custom.json", brokenHook)).rejects.toBe(
      hookFault,
    );
    expect(map.events.isStyleReloading()).toBe(false);
  });

  test("rejects with a value that is no Error as thrown", async () => {
    const { map } = build();
    const thrown = { reason: "not even an Error" };

    await expect(
      map.setStyle("https://example.test/custom.json", {
        transformStyle: () => {
          throw thrown;
        },
      }),
    ).rejects.toBe(thrown);
  });

  test("leaves the style on the map with what was drawn on it, and no marker of the map's", async () => {
    const { fake, map } = build();
    await map.setSpecification("held", heldSpecification);
    map.setHighlight(lineFeature);
    const sourcesBefore = [...fake.sources.keys()].sort();
    const layersBefore = layerIds(fake);
    fake.addSourceCalls.length = 0;
    fake.addLayerCalls.length = 0;

    await expect(map.setStyle("https://example.test/custom.json", brokenHook)).rejects.toBe(
      hookFault,
    );

    expect(layerIds(fake)).toEqual(layersBefore);
    expect([...fake.sources.keys()].sort()).toEqual(sourcesBefore);
    // Nothing is drawn a second time: the style that stayed holds every slot as it asks.
    expect(fake.addLayerCalls).toEqual([]);
    expect(fake.addSourceCalls).toEqual(["mountaya-swap"]);
    expect(map.getSpecifications()).toEqual(["held"]);
  });

  test("emits no styleload and no error, since the style shown is the one that was", async () => {
    const { map } = build();
    const heard: string[] = [];
    map.on("styleload", () => heard.push("styleload"));
    map.on("error", () => heard.push("error"));

    await expect(map.setStyle("https://example.test/custom.json", brokenHook)).rejects.toBe(
      hookFault,
    );

    expect(heard).toEqual([]);
  });

  test("gives the terrain's name back to the base map still shown", async () => {
    const { map } = build();
    await map.setTerrain("satellite");

    await expect(map.setStyle("https://example.test/custom.json", brokenHook)).rejects.toBe(
      hookFault,
    );

    expect(map.getTerrain()).toBe("satellite");
  });

  test("draws what was asked for while the switch was on its way, and what is asked for after it", async () => {
    const { fake, map } = build();
    fake.holdsStyles = true;

    const swap = map.setStyle("https://example.test/custom.json", brokenHook);
    const refused = expect(swap).rejects.toBe(hookFault);
    map.setPreview(line);
    fake.deliverStyle();
    await refused;
    map.setHighlight(lineFeature);

    expect(fake.sources.has("mountaya-preview")).toBe(true);
    expect(fake.sources.has("mountaya-highlight")).toBe(true);
  });

  test("leaves the next switch to land on the document it asks for", async () => {
    const { fake, map } = build();
    await map.setSpecification("held", heldSpecification);

    await expect(map.setStyle("https://example.test/custom.json", brokenHook)).rejects.toBe(
      hookFault,
    );

    expect(await settles(map.setStyle("https://example.test/custom.json"))).toBe("fulfilled");
    expect(layerIds(fake)).toEqual(["held-line"]);
    expect(fake.sources.has("mountaya-swap")).toBe(false);
  });

  test("a switch that superseded it answers for the style, and the call still rejects", async () => {
    const { fake, map } = build();

    const first = map.setStyle({ layers: [], sources: { a: {} }, version: 8 } as never, brokenHook);
    const refused = expect(first).rejects.toBe(hookFault);
    const second = map.setStyle("https://example.test/custom.json");

    await refused;
    expect(await settles(second)).toBe("fulfilled");
    expect(fake.setStyleCalls.at(-1)).toBe("https://example.test/custom.json");
    expect(map.events.isStyleReloading()).toBe(false);
  });
});

describe("the event engine", () => {
  test("is the same one the façade announces its own swaps through", async () => {
    // Two event engines over one map are not two views of one truth: a swap is readable only from
    // the engine it was announced on, so a second one never learns of it and work deferred
    // there runs against the style being torn down.
    //
    // Checked through setStyle rather than setTerrain because it reaches the announcement
    // synchronously: setTerrain awaits the manifest first, and racing that await would test
    // the scheduler rather than the wiring.
    const { map, fake } = build();
    const ran: string[] = [];

    const swap = map.setStyle("https://example.test/custom.json");

    expect(map.events.isStyleReloading()).toBe(true);

    // Asked DURING the swap. An engine that knew nothing of it would see a style that still
    // reports itself loaded and run this immediately, against the one about to be discarded.
    map.events.afterStyleLoad(() => ran.push("deferred"));

    expect(ran).toEqual([]);

    await swap;

    expect(ran).toEqual(["deferred"]);
    expect(map.events.isStyleReloading()).toBe(false);
    expect(fake.setStyleCalls.at(-1)).toBe("https://example.test/custom.json");
  });
});

describe("a load a later request superseded", () => {
  test("an itinerary asked for after another is the one drawn, whichever answers first", async () => {
    const { fake, map, releaseSpecification } = build({ holdSpecifications: true });

    const first = map.setItinerary("A");
    const second = map.setItinerary("B");
    releaseSpecification("B");
    await second;
    releaseSpecification("A");
    await first;

    // Drawn as it answers, the slower first answer lands last and puts A back on the map the
    // caller has moved on from.
    expect(layerIds(fake)).toContain("line-B");
    expect(layerIds(fake)).not.toContain("line-A");
  });

  test("an itinerary cleared while it loads stays cleared", async () => {
    const { fake, map, releaseSpecification } = build({ holdSpecifications: true });

    const drawing = map.setItinerary("A");
    map.clearItinerary();
    releaseSpecification("A");
    await drawing;

    expect(layerIds(fake)).not.toContain("line-A");
  });

  test("an itinerary set to null while it loads stays cleared", async () => {
    const { fake, map, releaseSpecification } = build({ holdSpecifications: true });

    const drawing = map.setItinerary("A");
    await map.setItinerary(null);
    releaseSpecification("A");
    await drawing;

    expect(layerIds(fake)).not.toContain("line-A");
  });

  test("the itineraries layer switched off while it loads stays off", async () => {
    const { fake, map, releaseSpecification } = build({ holdSpecifications: true });

    const drawing = map.setItineraries(true);
    await map.setItineraries(false);
    releaseSpecification("itineraries");
    await drawing;

    expect(layerIds(fake)).not.toContain("line-itineraries");
  });

  test("a specification cleared while the style it waits for loads stays cleared", async () => {
    // The wait for a style still loading is a load of its own, and a clear inside it would come
    // undone the same way.
    const { fake, map } = build();

    const swap = map.setStyle("https://example.test/custom.json");
    const drawing = map.setItinerary(
      specification("itinerary", [{ id: "itinerary-line", sourceLayer: "itinerary_lines" }]),
    );
    map.clearItinerary();
    await swap;
    await drawing;

    expect(layerIds(fake)).not.toContain("itinerary-line");
  });

  test("an overlay cleared while the manifest it is found in loads stays cleared", async () => {
    const { fake, map } = build();

    const drawing = map.setOverlay("slope");
    await map.setOverlay(null);
    await drawing;

    expect(layerIds(fake)).not.toContain("slope-fill");
  });

  test("an enrichment removed while the manifest it is found in loads stays removed", async () => {
    const { fake, map } = build();

    const drawing = map.addEnrichment("hillshade");
    map.removeEnrichment("hillshade");
    await drawing;

    expect(layerIds(fake)).not.toContain("hillshade-layer");
    expect(map.getEnrichments()).toEqual([]);
  });

  test("a specification a later request superseded while the style it waits for loads is never drawn", async () => {
    // A base-map switch draws what each slot asks for as soon as the new style loads, before a
    // mount waiting on that load resumes. So the superseded mount must no longer be what its slot
    // asks for by then, or the switch draws it, and every later switch draws it again.
    const { fake, map, releaseSpecification } = build({ holdSpecifications: true });

    const swap = map.setStyle("https://example.test/custom.json");
    const first = map.setItinerary(specification("spec-A", [{ id: "line-A", sourceLayer: "A" }]));
    const second = map.setItinerary("B");
    await swap;
    await first;
    expect(layerIds(fake)).not.toContain("line-A");

    await map.setStyle("https://example.test/other.json");
    expect(layerIds(fake)).not.toContain("line-A");

    releaseSpecification("B");
    await second;
    expect(layerIds(fake)).toContain("line-B");
    expect(layerIds(fake)).not.toContain("line-A");
  });

  test("a base-map switch keeps what a superseded mount would have replaced, until the latest lands", async () => {
    // Without the switch, the map goes on showing what the slot held before the superseded mount
    // until the latest request draws, and the switch redraws that same content.
    const { fake, map, releaseSpecification } = build({ holdSpecifications: true });
    await map.setItinerary(specification("spec-X", [{ id: "line-X", sourceLayer: "X" }]));

    const swap = map.setStyle("https://example.test/custom.json");
    const first = map.setItinerary(specification("spec-A", [{ id: "line-A", sourceLayer: "A" }]));
    const second = map.setItinerary("B");
    await swap;
    await first;
    expect(layerIds(fake)).toContain("line-X");
    expect(layerIds(fake)).not.toContain("line-A");

    releaseSpecification("B");
    await second;
    expect(layerIds(fake)).toContain("line-B");
    expect(layerIds(fake)).not.toContain("line-X");
  });

  test("a Data API result cleared while its query is in flight stays cleared", async () => {
    const { dataCalls, fake, map, releaseQueries } = build({ holdQueries: true });

    const adding = map.addIsochrones({
      activity: "HIKING_AND_TRAIL",
      locations: [[6.86, 45.83]],
      range: [900],
      rangeType: "TIME",
    });
    await Promise.resolve();
    map.clearIsochrones();
    releaseQueries();
    await adding;

    // The query is cancelled with the clear, and an answer that lands all the same draws nothing.
    expect(dataCalls[0]?.signal.aborted).toBe(true);
    expect(fake.sources.size).toBe(0);
  });

  test("a Data API result removed while an edit's query is in flight stays removed", async () => {
    const { fake, map, releaseQueries } = build({ holdQueries: true });
    const adding = map.addIsochrones({
      activity: "HIKING_AND_TRAIL",
      locations: [[6.86, 45.83]],
      range: [900],
      rangeType: "TIME",
    });
    await Promise.resolve();
    releaseQueries();
    const { id } = await adding;

    const editing = map.editIsochrones(id, { range: [1800] });
    await Promise.resolve();
    map.removeIsochrones(id);
    releaseQueries();
    await editing;

    expect(fake.sources.size).toBe(0);
    await expect(map.editIsochrones(id, {})).rejects.toThrow(MountayaElementsNotFoundError);
  });
});

describe("the layers manifest after a failed read", () => {
  test("is read again on the next ask rather than failing it too", async () => {
    // Kept as the answer, one failed read would fail every later setTerrain, setOverlay and
    // addEnrichment on the map, and every caller that retries would be handed the same rejection.
    const { calls, map } = build({ layersFailures: 1 });

    await expect(map.loadLayers()).rejects.toThrow("layers manifest: 503");
    await expect(map.loadLayers()).resolves.toMatchObject({ terrains: manifest.terrains });

    expect(calls.filter((call) => call === "getLayers")).toHaveLength(2);
  });

  test("lets the calls that read it through succeed once it answers", async () => {
    const { fake, map } = build({ layersFailures: 1 });

    await expect(map.setOverlay("slope")).rejects.toThrow("layers manifest: 503");
    await map.setOverlay("slope");

    expect(layerIds(fake)).toContain("slope-fill");
  });

  test("is still read once and shared once it has answered", async () => {
    const { calls, map } = build();

    await map.loadLayers();
    await map.loadLayers();

    expect(calls.filter((call) => call === "getLayers")).toHaveLength(1);
  });
});

describe("the language labels are drawn in", () => {
  test("defaults to the client's language, read by its primary subtag, over the browser's", () => {
    // The client sends its language with every request the map makes, so labels in the browser's
    // language instead put two languages on one map, the legend in one and the labels in another.
    vi.stubGlobal("navigator", { language: "en-US" });
    const { map } = build({ requestLanguage: "fr-CA" });

    expect(map.getLanguage()).toBe("fr");
  });

  test("defaults to the browser's where the client names none", () => {
    vi.stubGlobal("navigator", { language: "de-AT" });
    const { map } = build();

    expect(map.getLanguage()).toBe("de");
  });

  test("leaves the requests the map claims asking for the client's language, the wildcard where it names none", () => {
    // The labels follow the browser where the client names no language, and the tiles, the style,
    // the sprite and the glyphs the map asks for ask for no language in particular, as every
    // request the client makes itself does.
    vi.stubGlobal("navigator", { language: "de-AT" });
    const tile = "https://tiles.mountaya.com/v1/zones/1/2/3";
    const headersAt = (fake: FakeMap) =>
      (fake.options.transformRequest as (url: string) => { headers?: Record<string, string> })(tile)
        .headers;

    const unstated = build();
    const stated = build({ requestLanguage: "fr-CA" });

    expect(unstated.map.getLanguage()).toBe("de");
    expect(headersAt(unstated.fake)?.["Accept-Language"]).toBe("*");
    expect(headersAt(stated.fake)?.["Accept-Language"]).toBe("fr-CA");
  });

  test("takes the client's even when it names a language the tiles do not carry", () => {
    // The environment is read only where the client sends no language at all. A client that sends
    // one the tiles carry no labels in reads English, as its requests are answered in that
    // fallback.
    vi.stubGlobal("navigator", { language: "fr-FR" });
    const { map } = build({ requestLanguage: "pt-BR" });

    expect(map.getLanguage()).toBe("en");
  });

  test("is the one the map is given, when it is given one", () => {
    vi.stubGlobal("navigator", { language: "de-AT" });
    const { map } = build({ language: "it", requestLanguage: "fr-CA" });

    expect(map.getLanguage()).toBe("it");
  });

  test("setLanguage reads a regional tag by its primary subtag", () => {
    const { map } = build();

    map.setLanguage("zh-Hant-TW");

    expect(map.getLanguage()).toBe("zh");
  });
});

/** The zoom window a map is built with when it is given none: MapLibre's own. */
const builtWindow = { max: MAPLIBRE_MAX_ZOOM, min: MAPLIBRE_MIN_ZOOM };

/**
 * The canvas MapLibre lays a map out on where its container lays out at none, as the test runtime
 * lays out every element: MapLibre's own 400 by 300 pixels.
 */
const unlaidCanvas: [number, number] = [400, 300];

describe("fitBounds", () => {
  test("flies to the camera the contract's fit computes, with a duration only where one is stated", () => {
    // A member left out, or stated as `undefined`, takes its default: no padding, the window's
    // ceiling, and the length MapLibre gives the flight. MapLibre copies a call's options over
    // its defaults, so the flight carries a duration only where the caller states one.
    const { fake, map } = build();
    const box: [number, number, number, number] = [6.86, 45.83, 6.91, 45.9];
    const landed = (fit: { maxZoom?: number; padding?: number } = {}) =>
      cameraForBounds(box, { ...fit, canvas: unlaidCanvas, window: builtWindow });

    map.fitBounds(box);
    map.fitBounds(box, { padding: 48 });
    map.fitBounds(box, { maxZoom: 10, padding: 48 });
    map.fitBounds(box, { duration: 0, maxZoom: 10, padding: 48 });
    // A caller compiling with `exactOptionalPropertyTypes` forwards a value it may not have.
    map.fitBounds(box, { duration: undefined, maxZoom: undefined, padding: undefined });

    expect(fake.flyToCalls).toEqual([
      landed(),
      landed({ padding: 48 }),
      landed({ maxZoom: 10, padding: 48 }),
      { ...landed({ maxZoom: 10, padding: 48 }), duration: 0 },
      landed(),
    ]);
    // The control: the padding and the ceiling each move the camera, so no call reads as another.
    expect(landed({ maxZoom: 10, padding: 48 })?.zoom).toBe(10);
    expect(landed({ padding: 48 })?.zoom).toBeLessThan(landed()?.zoom ?? 0);
  });

  test("lands an uneven padding past the window's floor where the contract's fit lands it", () => {
    const { fake, map } = build();
    const box: [number, number, number, number] = [-10, 35, 30, 60];
    const padding = { bottom: 90, left: 120, right: 20, top: 10 };
    map.setConstraints({ zoom: { min: 6 } });

    map.fitBounds(box, { padding });

    const landed = cameraForBounds(box, {
      canvas: unlaidCanvas,
      padding,
      window: { max: MAPLIBRE_MAX_ZOOM, min: 6 },
    });
    expect(fake.flyToCalls).toEqual([landed]);
    // The control, that this is the corner: the box fits under zoom 2 and the floor holds the
    // camera at 6. MapLibre's own fit measures the padding's shift of the centre at the zoom it
    // computes, the fit with the floor released, and its flight keeps that centre as it stops at
    // the floor, degrees west of the contract's.
    const released = cameraForBounds(box, { canvas: unlaidCanvas, padding, window: builtWindow });
    expect(released?.zoom).toBeLessThan(2);
    expect(landed?.zoom).toBe(6);
    expect((landed?.center[0] ?? 0) - (released?.center[0] ?? 0)).toBeGreaterThan(8);
  });

  test("lands an uneven padding under the window's ceiling where the contract's fit lands it", () => {
    // A canvas of 800 by 600, stated, since the test runtime lays out no element.
    const container = document.createElement("div");
    Object.defineProperties(container, {
      clientHeight: { value: 600 },
      clientWidth: { value: 800 },
    });
    const { fake, map } = build({ container });
    const box: [number, number, number, number] = [6.864, 45.828, 6.866, 45.8295];
    const padding = { bottom: 160, left: 20, right: 100, top: 20 };
    map.setConstraints({ zoom: { max: 16 } });

    map.fitBounds(box, { maxZoom: 20, padding });

    const landed = cameraForBounds(box, {
      canvas: [800, 600],
      maxZoom: 20,
      padding,
      window: { max: 16, min: MAPLIBRE_MIN_ZOOM },
    });
    expect(fake.flyToCalls).toEqual([landed]);
    // The control, that this is the corner: the box fits past zoom 17 and the window's ceiling
    // holds the camera at 16, under the fit's own. MapLibre's own fit measures the shift at the
    // zoom it computes under the fit's ceiling alone, the fit with the window's released.
    const released = cameraForBounds(box, {
      canvas: [800, 600],
      maxZoom: 20,
      padding,
      window: builtWindow,
    });
    expect(released?.zoom).toBeGreaterThan(17);
    expect(landed?.zoom).toBe(16);
    expect(landed?.center).not.toEqual(released?.center);
  });

  test("reads any other shape MapLibre takes for bounds by its corners, as MapLibre reads them", () => {
    const { fake, map } = build();

    map.fitBounds([179.5, -17, 180.5, -16]);
    map.fitBounds([
      [179.5, -17],
      [180.5, -16],
    ]);
    // A south-west corner east of the north-east one: across the antimeridian, as MapLibre reads it.
    map.fitBounds(new LngLatBounds([179.5, -17], [-179.5, -16]));

    const across = cameraForBounds([179.5, -17, 180.5, -16], {
      canvas: unlaidCanvas,
      window: builtWindow,
    });
    expect(fake.flyToCalls).toEqual([across, across, across]);
  });

  test("moves nothing for a padding that leaves the canvas no room", () => {
    const { fake, map } = build();

    map.fitBounds([6.86, 45.83, 6.91, 45.9], {
      padding: { bottom: 0, left: 200, right: 200, top: 0 },
    });

    expect(fake.flyToCalls).toEqual([]);
  });
});

describe("a box across the antimeridian", () => {
  test("fitBounds frames it across the line rather than up to it", () => {
    const { fake, map } = build();

    map.fitBounds([179.5, -17, 180.5, -16]);
    map.fitBounds([-180.5, -17, -179.5, -16]);

    // One box a degree wide, written two ways: the camera lands on the line both times, at the
    // zoom a degree fits, where a box read up to the line would frame the world.
    const across = cameraForBounds([179.5, -17, 180.5, -16], {
      canvas: unlaidCanvas,
      window: builtWindow,
    });
    expect(fake.flyToCalls).toEqual([across, across]);
    expect(across?.center[0]).toBeCloseTo(180, 9);
    expect(across?.zoom).toBeGreaterThan(7);
  });

  test("setConstraints locks it across the line rather than cutting it there", () => {
    const { fake, map } = build();

    map.setConstraints({ maxBounds: [179.5, -17, 180.5, -16] });

    expect(fake.maxBoundsCalls).toEqual([[179.5, -17, 180.5, -16]]);
  });
});

describe("a pan lock a turn or more wide", () => {
  /** lockOf reads the one lock the map handed MapLibre, as a BoundingBox. */
  const lockOf = (fake: FakeMap): [number, number, number, number] => {
    expect(fake.maxBoundsCalls).toHaveLength(1);

    return fake.maxBoundsCalls[0] as [number, number, number, number];
  };

  test.each([
    ["the whole world as normalizeBoundingBox writes it", [-180, -60, 180, 60], 0],
    ["a turn written from the prime meridian", [0, -60, 360, 60], 180],
    ["more than a turn", [-200, -60, 200, 60], 0],
    ["an edge at an infinity", [Number.NEGATIVE_INFINITY, -60, 10, 60], 0],
  ] as const)(
    "is the whole world a hair under a turn, centred on the box: %s",
    (_label, box, centre) => {
      // MapLibre wraps both edges of a lock into one world before it measures it, so the edges of a
      // lock a whole turn wide meet and MapLibre throws a TypeError from inside its transform, out
      // of the package's error family. paddedMaxBounds writes the whole world the way it takes it.
      const { fake, map } = build();

      expect(() => map.setConstraints({ maxBounds: [...box] })).not.toThrow();

      const [west, south, east, north] = lockOf(fake);
      expect(east - west).toBeLessThan(360);
      expect(east - west).toBeGreaterThan(359.999_999);
      expect(((((west + east) / 2 - centre) % 360) + 360) % 360).toBeCloseTo(0, 6);
      expect([south, north]).toEqual([-60, 60]);
    },
  );

  test.each([
    ["a BoundingBox", [-200, -60, 200, 70]],
    [
      "a pair of corners",
      [
        [-200, -60],
        [200, 70],
      ],
    ],
  ] as [string, LngLatBoundsLike][])(
    "is written by the one rule paddedMaxBounds and the editor's client write it by: %s",
    (_label, bounds) => {
      // The same lock is pinned in the rule's own suite and in the editor client's, so every
      // one of them answers the same edges for it.
      const { fake, map } = build();

      map.setConstraints({ maxBounds: bounds });

      const [west, , east] = lockOf(fake);
      expect([west, east]).toEqual(maxBoundsLongitudes(-200, 200));
      expect([west, east]).toEqual([-179.9999999999, 179.9999999999]);
      expect([west, east]).toEqual([
        paddedMaxBounds([-200, -60, 200, 70])[0],
        paddedMaxBounds([-200, -60, 200, 70])[2],
      ]);
    },
  );

  test("a lock narrower than a turn is handed over as it is written", () => {
    const { fake, map } = build();

    map.setConstraints({ maxBounds: [5, 45, 7, 46] });

    expect(fake.maxBoundsCalls).toEqual([[5, 45, 7, 46]]);
  });

  test("a lock narrower than a turn, written as MapLibre's own bounds, is handed over untouched", () => {
    const { fake, map } = build();
    const bounds: [[number, number], [number, number]] = [
      [5, 45],
      [7, 46],
    ];

    map.setConstraints({ maxBounds: bounds });

    expect(fake.maxBoundsCalls).toEqual([bounds]);
  });

  describe("written as MapLibre's own bounds", () => {
    // MapLibre reads its own shapes into the same two longitude edges, so the whole world written
    // as a pair of corners, or as an LngLatBounds, meets the TypeError a BoundingBox a turn wide
    // does.
    const cases: [label: string, bounds: LngLatBoundsLike, centre: number][] = [
      [
        "a pair of corners a turn apart",
        [
          [-180, -85],
          [180, 85],
        ],
        0,
      ],
      [
        "a pair of LngLat-like corners a turn apart from the prime meridian",
        [
          { lat: -85, lng: 0 },
          { lat: 85, lng: 360 },
        ],
        180,
      ],
      ["an LngLatBounds a turn wide", new LngLatBounds([-180, -85], [180, 85]), 0],
    ];

    test.each(cases)(
      "is the whole world a hair under a turn, centred on the lock: %s",
      (_label, bounds, centre) => {
        const { fake, map } = build();

        expect(() => map.setConstraints({ maxBounds: bounds })).not.toThrow();

        const [west, south, east, north] = lockOf(fake);
        expect(east - west).toBeLessThan(360);
        expect(east - west).toBeGreaterThan(359.999_999);
        expect(((((west + east) / 2 - centre) % 360) + 360) % 360).toBeCloseTo(0, 6);
        expect([south, north]).toEqual([-85, 85]);
      },
    );

    test("is the whole world a hair under a turn when the constructor is handed it", () => {
      const { fake } = build({
        constraints: {
          maxBounds: [
            [-180, -85],
            [180, 85],
          ],
        },
      });

      const [west, , east] = lockOf(fake);
      expect(east - west).toBeLessThan(360);
    });

    test("a pair whose west corner lies east of its east corner is handed over untouched", () => {
      // MapLibre reads that pair as a lock across the antimeridian, twenty degrees wide here, so
      // ordering its corners would lock the other three hundred and forty.
      const { fake, map } = build();
      const bounds: LngLatBoundsLike = [
        [170, -10],
        [-170, 10],
      ];

      map.setConstraints({ maxBounds: bounds });

      expect(fake.maxBoundsCalls).toEqual([bounds]);
    });
  });
});

/** Refuses anything but `false`, so a probe that stopped being false fails to compile. */
const refuted = <T extends false>(_probe: T): void => {};

/** Requires `true`, so a positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

describe("MapLibre's own options, the `maplibre` bag", () => {
  const TILE = "https://tiles.mountaya.com/v1/zones/1/2/3";

  /** A transform a caller wrote, stamping a header no derived transform sends. */
  const supplied = (url: string) => ({ headers: { "X-From": "the-caller" }, url });

  /** What the transform MapLibre was built with answers for one URL. */
  const transformed = (fake: FakeMap, url: string): unknown =>
    (fake.options.transformRequest as (target: string) => unknown)(url);

  test("add to the map's own options and replace none of them", () => {
    // The bag is applied before the options the map states for itself. Applied after them, a key
    // in it would replace the derived transform, and every tile would leave with no credential
    // and nothing thrown. A caller writing JavaScript, or casting, can still name those keys.
    const container = document.createElement("div");
    const style = { layers: [], sources: {}, version: 8 };
    const { fake } = build({
      container,
      maplibre: {
        container: "elsewhere",
        style: "https://example.test/other.json",
        transformRequest: supplied,
      },
      style,
    });

    expect(fake.options.container).toBe(container);
    expect(fake.options.style).toBe(style);
    expect(transformed(fake, TILE)).toEqual({
      credentials: "omit",
      headers: { ...claimedHeaders, "X-API-Key": "pk_live_test" },
      url: TILE,
    });
  });

  test("a camera option the map states wins over the same key in the bag", () => {
    const { fake } = build({ maplibre: { pitch: 30, zoom: 3 }, zoom: 12 });

    expect(fake.options.zoom).toBe(12);
    // A key the map was not given stays the bag's, since the map names no camera key it holds no
    // value for.
    expect(fake.options.pitch).toBe(30);
  });

  test("the `transformRequest` option replaces the derived transform", () => {
    // What the credential projection cannot know is the caller's to state: a share token scoped
    // to one path, a published-surface opt-in, an origin the client does not speak to.
    const { fake } = build({ transformRequest: supplied });

    expect(transformed(fake, TILE)).toEqual({ headers: { "X-From": "the-caller" }, url: TILE });
  });

  test("the bag's type holds none of the keys the map states for itself", () => {
    type Bag = NonNullable<MountayaMapOptions["maplibre"]>;

    refuted<"transformRequest" extends keyof Bag ? true : false>(false);
    refuted<"container" extends keyof Bag ? true : false>(false);
    refuted<"style" extends keyof Bag ? true : false>(false);
    // The control: the bag is MapLibre's own options, so a key the map does not state is there.
    held<"attributionControl" extends keyof Bag ? true : false>(true);
    held<"canvasContextAttributes" extends keyof MapLibreOptions ? true : false>(true);
    held<Bag extends MapLibreOptions ? true : false>(true);
  });
});

describe("a layers manifest the API refuses", () => {
  /** A client whose every REST read is answered with one status, and what it was asked. */
  const refusedClient = (status: number) => {
    const sent = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ errors: [{ message: "refused" }] }), {
          headers: { "content-type": "application/json" },
          status,
        }),
    );

    return new Mountaya({
      baseUrls: { rest: "https://api.test", tiles: "https://tiles.test" },
      credential: { publishableKey: "pk_live_test" },
      fetch: sent,
    });
  };

  /**
   * Lets the manifest read the constructor started answer, and what it reports land: the map
   * shares the read in flight with every reader, so awaiting it here asks nothing more.
   */
  const settle = async (map: Facade): Promise<void> => {
    await map.loadLayers().catch(() => undefined);
    await flushMicrotasks();
  };

  test.each([401, 402, 403])(
    "a %i read at construction is reported as accessrequired, with the manifest's address",
    async (status) => {
      // The map reads the manifest for itself when it is handed no style, with no call of the
      // caller's on the stack to reject. A listener attached as soon as the map is built hears it.
      const { map } = build({ client: refusedClient(status), style: undefined });
      const refusals: { status: number; url: string }[] = [];
      const errors: unknown[] = [];
      map.on("accessrequired", (refusal) => refusals.push(refusal));
      map.on("error", (payload) => errors.push(payload));

      await settle(map);

      expect(refusals).toEqual([{ status, url: "https://tiles.test/v1/tile-layers" }]);
      expect(errors).toEqual([]);
      // The manifest names no source, as a style does: the refusal stands until one loads.
      expect(map.isAccessRequired()).toBe(true);
    },
  );

  test("reads the manifest from the Tile API, so a key that draws tiles draws a map", async () => {
    // The catalog is the Tile API's own, under the `tiles` scope the tiles need: a key carrying
    // only that scope reads it, and the Map Studio API is never asked.
    const sent = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ data: manifest }), {
          headers: { "content-type": "application/json" },
          status: 200,
        }),
    );
    const client = new Mountaya({
      baseUrls: { rest: "https://api.test", tiles: "https://tiles.test" },
      credential: { publishableKey: "pk_live_test" },
      fetch: sent,
    });
    const { map } = build({ client, style: undefined });

    await expect(map.loadLayers()).resolves.toEqual(manifest);

    // The Tile API's own catalog path, which is not the Map Studio API's `/v1/layers`.
    const urls = sent.mock.calls.map(([input]) => String(input));
    expect(urls).toContain("https://tiles.test/v1/tile-layers");
    expect(urls.some((url) => url.endsWith("/v1/layers"))).toBe(false);
    expect(urls.some((url) => url.startsWith("https://api.test"))).toBe(false);
  });

  test("is named in the README by the path the map reads it from, and read there the same way", () => {
    // The README tells an application that already holds the manifest how to read it: a path or
    // a call that is not the map's own sends that application to the Map Studio API's catalogue,
    // which its `tiles` key cannot read.
    const readme = readFileSync(join(import.meta.dirname, "..", "..", "..", "README.md"), "utf8");
    const named = [...readme.matchAll(/`(\/v1\/[a-z-]+)`\s+manifest/g)].map(([, path]) => path);

    expect(named.length).toBeGreaterThan(1);
    expect(new Set(named)).toEqual(new Set(["/v1/tile-layers"]));
    expect(readme).toContain("await mountaya.tiles.getTileLayers()");
    expect(readme).not.toContain("studio.layers.getLayers()");
  });

  test("is explained in the README by the address the map is refused at, and the scope it reads with", async () => {
    // The README tells an application what a 402 and a 403 on the manifest mean, naming the read
    // the map makes and the scope that read needs. A path or an API that is not the map's own
    // sends the reader to a catalogue the map never reads, and another scope to a key that the
    // map would still be refused with.
    const readme = readFileSync(join(import.meta.dirname, "..", "..", "..", "README.md"), "utf8");
    const mentions = [...readme.matchAll(/A\s+402\s+on\s+the\s+(?:layers\s+)?manifest/g)];
    const stated = [
      ...readme.matchAll(
        /A\s+402\s+on\s+the\s+(?:layers\s+)?manifest\s+\(`GET\s+(\/v1\/[a-z-]+)`\s+on\s+the\s+Tile\s+API\)[^.]*?a\s+403\s+that\s+the\s+key\s+lacks\s+`([a-z_]+)`/g,
      ),
    ].map(([, path, scope]) => ({ path, scope }));

    // A positive control: both the reference and the troubleshooting entry state it, so a sentence
    // that stopped matching cannot leave an empty list agreeing with nothing, and every mention
    // states the path, the API and the scope whole.
    expect(mentions.length).toBeGreaterThan(1);
    expect(stated).toHaveLength(mentions.length);

    // Where the map is refused, taken from what it asks rather than from a literal of this test.
    const refusedAt = new Set<string>();
    for (const status of [402, 403]) {
      const { map } = build({ client: refusedClient(status), style: undefined });
      const refusals: { status: number; url: string }[] = [];
      map.on("accessrequired", (refusal) => refusals.push(refusal));

      await settle(map);

      expect(refusals.map((refusal) => refusal.status)).toEqual([status]);
      for (const { url } of refusals) {
        // The Tile API's own base, which the client was handed apart from the REST one.
        expect(new URL(url).origin).toBe("https://tiles.test");
        refusedAt.add(new URL(url).pathname);
      }
    }

    expect(refusedAt.size).toBe(1);
    for (const { path, scope } of stated) {
      expect(refusedAt).toContain(path);
      // The scope every Tile API read needs, the tiles' own: a key that draws tiles reads the
      // catalogue, as the read above under a publishable key carrying only that scope shows.
      expect(scope).toBe("tiles");
    }
  });

  test("any other failure of that read still arrives on error", async () => {
    const { map } = build({ layersFailures: 1, style: undefined });
    const refusals: unknown[] = [];
    const errors: { error: Error }[] = [];
    map.on("accessrequired", (refusal) => refusals.push(refusal));
    map.on("error", (payload) => errors.push(payload));

    await settle(map);

    expect(errors.map(({ error }) => error.message)).toEqual(["layers manifest: 503"]);
    expect(refusals).toEqual([]);
  });
});

/**
 * The hit-tests a burst of pointer moves inside one animation frame may cost a map with a
 * `featurehover` listener.
 */
const HIT_TESTS_PER_FRAME = 1;

describe("featurehover", () => {
  /** Holds every animation frame asked for until the test runs them. */
  const holdFrames = () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number => {
      frames.push(callback);

      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", (handle: number): void => {
      frames[handle - 1] = () => {};
    });

    return {
      run: (): void => {
        for (const frame of frames.splice(0)) {
          frame(0);
        }
      },
    };
  };

  /** One pointer move, at a pixel and the coordinate under it. */
  const move = (fake: FakeMap, x: number, y: number): void => {
    fake.fire("mousemove", { lngLat: { lat: 45.83, lng: 6.86 + x / 1000 }, point: { x, y } });
  };

  /** A map drawing an itinerary and the zones, with a feature of each under the pointer. */
  const drawn = async () => {
    const built = build();
    await built.map.setItinerary("itin-1");
    await built.map.setZones(true);
    const hits = {
      line: { layer: { id: "itinerary-line" }, properties: { segment_id: "seg-1" } },
      zone: { layer: { id: "zone-fill" }, properties: { zone_id: "zone-1" } },
    };
    // The line's feature as a hover tells it: a GeoJSON feature naming the layer that drew it.
    const told = {
      line: { layer: "itinerary-line", properties: hits.line.properties, type: "Feature" },
    };

    return { ...built, hits, told };
  };

  test("reports the itinerary's features under the pointer, and none of the map's other layers", async () => {
    const frames = holdFrames();
    const { fake, hits, map, told } = await drawn();
    const heard: { features: readonly GeoJSON.Feature[] }[] = [];
    map.on("featurehover", (payload) => heard.push(payload));

    // Over a zone alone: a feature of ours, and not the itinerary's.
    fake.rendered = [hits.zone];
    move(fake, 1, 2);
    frames.run();

    // Over the line where it crosses the zone.
    fake.rendered = [hits.line, hits.zone];
    move(fake, 3, 2);
    frames.run();

    expect(heard.map(({ features }) => features)).toEqual([[], [told.line]]);
    for (const query of fake.queries) {
      expect(query.layers).toEqual([
        "itinerary-line",
        "itinerary-point",
        "itinerary-line__road-access-icon",
      ]);
    }
  });

  test("a burst of pointer moves inside one frame costs featurehover one hit-test", async () => {
    const frames = holdFrames();
    const { fake, hits, map, told } = await drawn();
    const heard: { features: readonly GeoJSON.Feature[]; lngLat: [number, number] }[] = [];
    map.on("featurehover", (payload) => heard.push(payload));
    fake.rendered = [hits.line];

    for (let x = 0; x < 10; x += 1) {
      move(fake, x, 2);
    }
    frames.run();

    expect(fake.queryCount).toBeLessThanOrEqual(HIT_TESTS_PER_FRAME);
    // The work the budget is about still happened, once, where the pointer ended the frame.
    expect(heard).toEqual([{ features: [told.line], lngLat: [6.86 + 9 / 1000, 45.83] }]);
    expect(fake.queries).toEqual([
      {
        layers: ["itinerary-line", "itinerary-point", "itinerary-line__road-access-icon"],
        point: [9, 2],
      },
    ]);
  });

  test("the pointer leaving the canvas over a feature reports an empty list", async () => {
    // No pointer move follows the one that leaves, so without a report of its own the last
    // feature stays lit in whatever follows the hover: a table row, a profile cursor.
    const frames = holdFrames();
    const { fake, hits, map, told } = await drawn();
    const heard: { features: readonly GeoJSON.Feature[]; lngLat: [number, number] }[] = [];
    map.on("featurehover", (payload) => heard.push(payload));
    fake.rendered = [hits.line];
    move(fake, 1, 2);
    frames.run();

    fake.fire("mouseout", { lngLat: { lat: 45.9, lng: 6.99 }, point: { x: 400, y: 2 } });

    expect(heard.map(({ features }) => features)).toEqual([[told.line], []]);
    expect(heard[1]?.lngLat).toEqual([6.99, 45.9]);
  });

  test("a hit-test still waiting on its frame when the pointer leaves the canvas asks nothing", async () => {
    // It would answer for a position the pointer no longer holds, after the leave was reported.
    const frames = holdFrames();
    const { fake, hits, map } = await drawn();
    const heard: { features: readonly GeoJSON.Feature[] }[] = [];
    map.on("featurehover", (payload) => heard.push(payload));
    fake.rendered = [hits.line];

    move(fake, 1, 2);
    fake.fire("mouseout", { lngLat: { lat: 45.9, lng: 6.99 }, point: { x: 400, y: 2 } });
    frames.run();

    expect(fake.queryCount).toBe(0);
    expect(heard.map(({ features }) => features)).toEqual([[]]);
  });

  test("a pointer leaving the canvas asks and reports nothing while nothing listens", async () => {
    const { fake, map } = await drawn();
    const off = map.on("featurehover", () => {});
    off();

    expect(() =>
      fake.fire("mouseout", { lngLat: { lat: 45.9, lng: 6.99 }, point: { x: 400, y: 2 } }),
    ).not.toThrow();
    expect(fake.queryCount).toBe(0);
  });

  test("a hit-test still waiting on its frame when the map is destroyed asks nothing", async () => {
    const frames = holdFrames();
    const { fake, map } = await drawn();
    map.on("featurehover", () => {});

    move(fake, 1, 2);
    map.destroy();
    frames.run();

    expect(fake.queryCount).toBe(0);
  });
});

describe("a pan lock with no area", () => {
  test.each([
    ["a box whose west and east edges are one meridian", [5, 45, 5, 46]],
    [
      "a pair of corners on one meridian",
      [
        [5, 45],
        [5, 46],
      ],
    ],
    [
      "a pair across the antimeridian whose corners meet on it",
      [
        [180, -10],
        [-180, 10],
      ],
    ],
    ["a box whose south and north edges are one parallel", [5, 45, 7, 45]],
    [
      "a pair of corners a turn apart on one parallel",
      [
        [-180, 45],
        [180, 45],
      ],
    ],
  ] as [string, LngLatBoundsLike][])(
    "is refused in the package's own words: %s",
    (_label, bounds) => {
      // MapLibre divides by the width and the height of a lock, so one with neither throws a
      // TypeError from inside its transform, naming nothing the caller wrote.
      const { fake, map } = build();

      expect(() => map.setConstraints({ maxBounds: bounds })).toThrow(MountayaElementsError);
      expect(() => map.setConstraints({ maxBounds: bounds })).toThrow(/maxBounds/);
      expect(fake.maxBoundsCalls).toEqual([]);
    },
  );

  test("is refused at construction before a map is built", () => {
    // Refused after the map exists, the constructor throws with a WebGL context nobody holds.
    expect(() => build({ constraints: { maxBounds: [5, 45, 5, 46] } })).toThrow(
      MountayaElementsError,
    );
    expect(built).toEqual([]);
  });

  test("leaves the zoom limits of the same call unapplied", () => {
    // One call, one answer: a refused lock applies nothing, so the caller corrects it and calls
    // again from the limits it had.
    const { fake, map } = build();
    const minZoom = vi.spyOn(fake, "setMinZoom");

    expect(() => map.setConstraints({ maxBounds: [5, 45, 5, 46], zoom: { min: 4 } })).toThrow(
      MountayaElementsError,
    );
    expect(minZoom).not.toHaveBeenCalled();
  });

  test("a box whose latitudes are held onto one parallel is told where they were held", () => {
    // The box is written with two latitudes that differ, and both lie past the limit the
    // projection draws to, so the refusal names the parallel they were held to rather than
    // telling the caller its two edges were written alike.
    const { fake, map } = build();

    expect(() => map.setConstraints({ maxBounds: [5, 91, 6, 95] })).toThrow(MountayaElementsError);
    expect(() => map.setConstraints({ maxBounds: [5, 91, 6, 95] })).toThrow(
      "The maxBounds [5,91,6,95] has no height: held within the latitudes a map draws, its " +
        "south and north edges are one parallel, 85.051129.",
    );
    expect(() => map.setConstraints({ maxBounds: [5, 45, 7, 45] })).toThrow(
      "The maxBounds [5,45,7,45] has no height: its south and north edges are one parallel.",
    );
    expect(fake.maxBoundsCalls).toEqual([]);
  });
});

describe("a pan lock with an edge at no coordinate", () => {
  test.each([
    ["a box holding NaN for a longitude", [Number.NaN, 45, 6, 46], "[NaN,45,6,46]"],
    ["a box holding NaN for a latitude", [5, Number.NaN, 6, 46], "[5,NaN,6,46]"],
    [
      "a box with both longitudes at one infinity",
      [Number.POSITIVE_INFINITY, 45, Number.POSITIVE_INFINITY, 46],
      "[Infinity,45,Infinity,46]",
    ],
    [
      "a pair of corners holding NaN",
      [
        [Number.NaN, 45],
        [6, 46],
      ],
      "[[NaN,45],[6,46]]",
    ],
    [
      "a pair of corners at opposite infinities, the eastern one first",
      [
        [Number.POSITIVE_INFINITY, 45],
        [Number.NEGATIVE_INFINITY, 46],
      ],
      "[[Infinity,45],[-Infinity,46]]",
    ],
    [
      "a pair of corners with a latitude past the pole",
      [
        [5, 91],
        [6, 95],
      ],
      "[[5,91],[6,95]]",
    ],
  ] as [string, LngLatBoundsLike, string][])(
    "is refused in the package's own words, quoted as it is written: %s",
    (_label, bounds, quoted) => {
      // MapLibre refuses each of these from inside its own LngLat or its transform, with an
      // Error that names no option, so the map reads the lock first and answers for it.
      const { fake, map } = build();

      expect(() => map.setConstraints({ maxBounds: bounds })).toThrow(MountayaElementsError);
      expect(() => map.setConstraints({ maxBounds: bounds })).toThrow(`The maxBounds ${quoted} `);
      expect(fake.maxBoundsCalls).toEqual([]);
    },
  );

  test("is refused at construction before a map is built", () => {
    expect(() => build({ constraints: { maxBounds: [Number.NaN, 45, 6, 46] } })).toThrow(
      MountayaElementsError,
    );
    expect(() =>
      build({
        constraints: {
          maxBounds: [
            [Number.NaN, 45],
            [6, 46],
          ],
        },
      }),
    ).toThrow(MountayaElementsError);
    expect(built).toEqual([]);
  });

  test("carries what MapLibre said about a lock in its own shapes that it cannot read", () => {
    const { map } = build();
    const refused = (): void =>
      map.setConstraints({
        maxBounds: [
          [5, 91],
          [6, 95],
        ],
      });

    expect(refused).toThrow(/must be between -90 and 90/);
    expect(refused).toThrow(expect.objectContaining({ cause: expect.any(Error) }));
  });

  test("refuses bounds that hold no corner, quoted as they are built", () => {
    // What a caller holds after extending bounds over an empty list. MapLibre cannot read it, and
    // its own `toArray` throws for it, so the refusal quotes how the bounds were built.
    const { fake, map } = build();
    const refused = (): void => map.setConstraints({ maxBounds: new LngLatBounds() });

    expect(refused).toThrow(MountayaElementsError);
    expect(refused).toThrow(/^The maxBounds new LngLatBounds\(\) cannot be read as a pan lock/);
    expect(fake.maxBoundsCalls).toEqual([]);
  });

  test("an edge at an infinity on a lock as wide as the world is still the whole world", () => {
    // The control: a longitude at an infinity is refused only where it places the lock nowhere.
    const { fake, map } = build();

    expect(() =>
      map.setConstraints({ maxBounds: [Number.NEGATIVE_INFINITY, -60, 10, 60] }),
    ).not.toThrow();
    expect(fake.maxBoundsCalls).toHaveLength(1);
  });
});

describe("a map destroyed while a load is in flight", () => {
  test("draws nothing for a specification that answers afterwards", async () => {
    const { fake, map, releaseSpecification } = build({ holdSpecifications: true });

    const drawing = map.setItinerary("A");
    map.destroy();
    releaseSpecification("A");
    await drawing;

    expect(layerIds(fake)).not.toContain("line-A");
    expect(fake.sources.size).toBe(0);
  });

  test("swaps no style for a terrain switch that was still reading the manifest", async () => {
    const { fake, map } = build();

    const switching = map.setTerrain("satellite");
    map.destroy();
    await switching;

    expect(fake.setStyleCalls).toEqual([]);
  });

  test("draws nothing for a Data API result that answers afterwards", async () => {
    const { fake, map, releaseQueries } = build({ holdQueries: true });

    const adding = map.addDirections({ waypoints: [] } as never);
    map.destroy();
    releaseQueries();
    await adding;

    expect(fake.sources.size).toBe(0);
    expect(fake.layers).toEqual([]);
  });

  test("redraws nothing for an edit whose query answers afterwards", async () => {
    const { fake, map, releaseQueries } = build({ holdQueries: true });
    const adding = map.addIsochrones({
      activity: "HIKING_AND_TRAIL",
      locations: [[6.86, 45.83]],
      range: [900],
      rangeType: "TIME",
    });
    await Promise.resolve();
    releaseQueries();
    const { id } = await adding;
    const addSource = vi.spyOn(fake, "addSource");
    const removeSource = vi.spyOn(fake, "removeSource");

    const editing = map.editIsochrones(id, { range: [1800] });
    await Promise.resolve();
    map.destroy();
    releaseQueries();

    // The edit still resolves to what the query answered. On a real renderer a redraw would
    // read a style the removed map no longer has, and reject outside the package's errors.
    await expect(editing).resolves.toBeDefined();
    expect(addSource).not.toHaveBeenCalled();
    expect(removeSource).not.toHaveBeenCalled();
  });
});

describe("the stylesheet probe", () => {
  test("warns once the map has loaded onto a canvas the stylesheet never placed", () => {
    // The whole of the wiring: the probe's own cases are in `developmentWarnings.test.ts`.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { fake } = build();
    fake.canvas = document.createElement("canvas");
    document.body.append(fake.canvas);

    fake.fire("load");

    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("@mountaya/elements/styles.css"));
    fake.canvas.remove();
  });
});

describe("the container probe", () => {
  test("warns once the map has loaded into a container with no height", () => {
    // The whole of the wiring: the probe's own cases are in `developmentWarnings.test.ts`.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const container = document.createElement("div");
    container.id = "collapsed-map";
    Object.defineProperty(container, "clientWidth", { value: 640 });
    // A box laid out with no height lists one client rectangle, which jsdom lays out none of.
    Object.defineProperty(container, "getClientRects", { value: () => ({ length: 1 }) });
    document.body.append(container);
    const { fake } = build({ container: "collapsed-map" });
    // A canvas outside the document, which the stylesheet probe beside this one passes over.
    fake.canvas = document.createElement("canvas");

    fake.fire("load");

    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("container has no height"));
    container.remove();
  });
});

/**
 * settles reports whether a promise settles within the microtasks a call on the façade takes,
 * with no timer: a call left waiting on a style that is never coming reads as "pending".
 */
const settles = (promise: Promise<unknown>): Promise<"fulfilled" | "rejected" | "pending"> =>
  Promise.race([
    promise.then(
      () => "fulfilled" as const,
      () => "rejected" as const,
    ),
    flushMicrotasks().then(() => "pending" as const),
  ]);

/**
 * recordTouches replaces every method of a stand-in with a recorder, and returns the names
 * called from then on. A method the stand-in does not have throws as it is called, so a call
 * the façade makes on a removed renderer is seen either way.
 */
const recordTouches = (fake: FakeMap): string[] => {
  const touched: string[] = [];
  const names = new Set<string>();
  for (
    let level: object | null = fake;
    level !== null && level !== Object.prototype;
    level = Object.getPrototypeOf(level) as object | null
  ) {
    for (const name of Object.getOwnPropertyNames(level)) {
      names.add(name);
    }
  }

  // `fire` is the stand-in's own way of raising an event, which a style still on its way calls
  // from inside the stand-in: it is no call of the façade's.
  for (const name of names) {
    const ownToTheStandIn = name === "constructor" || name === "fire";
    if (!ownToTheStandIn && typeof Reflect.get(fake, name) === "function") {
      Reflect.set(fake, name, () => {
        touched.push(name);
      });
    }
  }

  return touched;
};

const heldSpecification = specification("held", [{ id: "held-line", sourceLayer: "lines" }]);
const isochronesResult = {
  isochrones: [{ area: 1, center: [6.86, 45.83], geometry: polygon, reachFactor: 1, value: 60 }],
};
const lineFeature: GeoJSON.Feature = { geometry: line, properties: {}, type: "Feature" };

describe("a destroyed map", () => {
  /** The analyses a map held as it was destroyed, by the id each was drawn under. */
  interface HeldIds {
    readonly directions: string;
    readonly isochrones: string;
  }

  /**
   * One call per published method, each with arguments a live map takes. The type holds the
   * table to the class: a method published without an entry here fails to compile.
   *
   * `ids` are what the map held as it was destroyed, so an edit names an analysis that was
   * drawn and never one that reads as a typo.
   */
  const afterDestroy: {
    readonly [K in FacadeMethod]: (map: Facade, ids: HeldIds) => unknown;
  } = {
    addDirections: (map) => map.addDirections({ routes: [] } as never),
    addEnrichment: (map) => map.addEnrichment("hillshade"),
    addEnrichmentSpecification: (map) => map.addEnrichmentSpecification(hillshade as never),
    addIsochrones: (map) => map.addIsochrones(isochronesResult as never),
    addLayer: (map) =>
      map.addLayer({ id: "own", source: "own", type: "line" } as never, LayerRank.POI),
    addMarker: (map) => map.addMarker({ id: "late", lngLat: [6.86, 45.83] }),
    addMatrix: (map) =>
      map.addMatrix({ locations: [], metrics: ["DURATION"] } as never, {
        result: { durations: [[0]] },
      }),
    addPlaces: (map) => map.addPlaces({ count: 0, places: [] } as never),
    addSuggestions: (map) => map.addSuggestions({ routes: [] } as never),
    clearCollection: (map) => map.clearCollection(),
    clearDirections: (map) => map.clearDirections(),
    clearEmphasis: (map) => map.clearEmphasis(),
    clearEnrichments: (map) => map.clearEnrichments(),
    clearHighlight: (map) => map.clearHighlight(),
    clearIsochrones: (map) => map.clearIsochrones(),
    clearItinerary: (map) => map.clearItinerary(),
    clearMarkers: (map) => map.clearMarkers(),
    clearMatrix: (map) => map.clearMatrix(),
    clearOverlay: (map) => map.clearOverlay(),
    clearPlaces: (map) => map.clearPlaces(),
    clearPointsOfInterest: (map) => map.clearPointsOfInterest(),
    clearPreview: (map) => map.clearPreview(),
    clearSpecifications: (map) => map.clearSpecifications(),
    clearSuggestions: (map) => map.clearSuggestions(),
    destroy: (map) => map.destroy(),
    drawnLayerKeys: (map) => map.drawnLayerKeys(),
    easeIntoZoomRange: (map) => map.easeIntoZoomRange({ maxzoom: 4, minzoom: 2 }),
    editDirections: () => undefined,
    editHighlight: (map) => map.editHighlight({ color: "#000000" }),
    editIsochrones: (map, ids) => map.editIsochrones(ids.isochrones, {}),
    editLayer: (map) => map.editLayer("held-line", { paint: { "line-color": "#000000" } }),
    editMarker: (map) => map.editMarker("pin", { color: "#000000" }),
    editMatrix: () => undefined,
    editPlaces: () => undefined,
    editPointsOfInterest: () => undefined,
    editPreview: (map) => map.editPreview({ color: "#000000" }),
    editSuggestions: () => undefined,
    elevationAt: () => undefined,
    featuresAt: (map) => map.featuresAt([1, 2]),
    fitBounds: (map) => map.fitBounds([6, 45, 7, 46]),
    flyTo: (map) => map.flyTo({ zoom: 4 }),
    // The one read of the renderer a destroyed map still makes: the pose it ended on, held in a
    // case of its own below.
    getCamera: () => undefined,
    getCredits: (map) => map.getCredits(),
    getEnrichments: (map) => map.getEnrichments(),
    getGeometry: (map) => map.getGeometry("preview"),
    getInstant: (map) => map.getInstant(),
    getLanguage: (map) => map.getLanguage(),
    getLayers: (map) => map.getLayers(),
    getOrganization: (map) => map.getOrganization(),
    getSpecifications: (map) => map.getSpecifications(),
    getTerrain: (map) => map.getTerrain(),
    getTerrainVariant: (map) => map.getTerrainVariant(),
    // A read of the renderer too, as getCamera is: the window it ended on, held with the pose in
    // the case below.
    getZoomLimits: () => undefined,
    isAccessRequired: (map) => map.isAccessRequired(),
    isAccessRestrictionsVisible: (map) => map.isAccessRestrictionsVisible(),
    isKeyVisible: (map) => map.isKeyVisible("lines"),
    isLayerVisible: (map) => map.isLayerVisible("held-line"),
    itinerariesAt: (map) => map.itinerariesAt([1, 2]),
    jumpTo: (map) => map.jumpTo({ zoom: 4 }),
    layerIdsForKey: (map) => map.layerIdsForKey("lines"),
    loadLayers: () => undefined,
    // Refused rather than inert: a closed map holding no organization refuses its load as
    // `closed`, which `map.organization.read` holds in the conformance suite.
    loadOrganization: () => undefined,
    locate: () => undefined,
    on: (map) => map.on("click", () => {}),
    poisAt: (map) => map.poisAt([1, 2]),
    project: (map) => map.project([6.86, 45.83]),
    removeDirections: (map) => map.removeDirections("analysis:directions:0"),
    removeEnrichment: (map) => map.removeEnrichment("hillshade"),
    removeIsochrones: (map, ids) => map.removeIsochrones(ids.isochrones),
    removeLayer: (map) => map.removeLayer("held-line"),
    removeMarker: (map) => map.removeMarker("pin"),
    removeMatrix: (map) => map.removeMatrix("analysis:matrix:0"),
    removePlaces: (map) => map.removePlaces("analysis:places:0"),
    removeSpecification: (map) => map.removeSpecification("held"),
    removeSuggestions: (map) => map.removeSuggestions("analysis:suggestions:0"),
    resetNorth: (map) => map.resetNorth(),
    search: () => undefined,
    easeTo: (map) => map.easeTo({ zoom: 4 }),
    setAccessRestrictionsVisibility: (map) => map.setAccessRestrictionsVisibility(false),
    setCollection: (map) => map.setCollection("collection-1"),
    setConstraints: (map) => map.setConstraints({ maxBounds: null, zoom: { max: 10, min: 2 } }),
    setEmphasis: (map) => map.setEmphasis(lineFeature),
    setHighlight: (map) => map.setHighlight(lineFeature),
    setItineraries: (map) => map.setItineraries(true),
    setInstant: (map) => map.setInstant(new Date("2026-03-14T09:00:00Z")),
    setItinerary: (map) => map.setItinerary("itin-1"),
    setKeyVisibility: (map) => map.setKeyVisibility("lines", false),
    setLanguage: (map) => map.setLanguage("fr"),
    setLayerVisibility: (map) => map.setLayerVisibility("held-line", false),
    setLayersOrganization: (map) => map.setLayersOrganization("org-1"),
    setOverlay: (map) => map.setOverlay("slope"),
    setOverlaySpecification: (map) => map.setOverlaySpecification(overlay as never),
    setPointsOfInterest: (map) => map.setPointsOfInterest({ count: 0, pois: [] } as never),
    setPreview: (map) => map.setPreview(line),
    setSearchHighlight: (map) => map.setSearchHighlight({ kind: "place", point: [6.86, 45.83] }),
    setSpecification: (map) => map.setSpecification("late", heldSpecification),
    setStreetviewCoverage: (map) => map.setStreetviewCoverage(true),
    setStyle: (map) => map.setStyle("https://example.test/custom.json"),
    setTerrain: (map) => map.setTerrain("satellite"),
    setTerrainVariant: (map) => map.setTerrainVariant("dark"),
    setZones: (map) => map.setZones(true),
    unproject: (map) => map.unproject([1, 2]),
    whenReady: (map) => map.whenReady(),
    zoomIn: (map) => map.zoomIn(),
    zoomOut: (map) => map.zoomOut(),
    zonesAt: (map) => map.zonesAt([1, 2]),
  };

  /**
   * A map with a slot, a marker and two analyses drawn, then destroyed: one drawn from a result
   * in hand, and one from an input, which is the kind an edit can merge a patch onto.
   */
  const destroyed = async () => {
    const built = build();
    await built.map.setSpecification("held", heldSpecification);
    built.map.addMarker({ id: "pin", lngLat: [6.86, 45.83] });
    const isochrones = await built.map.addIsochrones(isochronesResult as never);
    const directions = await built.map.addDirections({ waypoints: [] } as never);
    built.map.destroy();
    built.calls.length = 0;
    built.dataCalls.length = 0;
    const ids: HeldIds = { directions: directions.id, isochrones: isochrones.id };

    return { ...built, ids, touched: recordTouches(built.fake) };
  };

  test("every method is inert: none reaches the renderer, throws or is left pending", async () => {
    const { calls, dataCalls, ids, map, touched } = await destroyed();

    for (const [name, call] of Object.entries(afterDestroy)) {
      let outcome: unknown;
      expect(() => {
        outcome = call(map, ids);
      }, name).not.toThrow();

      if (outcome instanceof Promise) {
        await expect(settles(outcome), name).resolves.toBe("fulfilled");
      }
    }

    expect(touched).toEqual([]);
    // Nothing is read through the client for a drawing nobody will see.
    expect(calls).toEqual([]);
    expect(dataCalls).toEqual([]);
  });

  test("a set, a toggle and a base-map switch resolve as a superseded one does", async () => {
    const { map } = await destroyed();

    await expect(map.setItinerary("itin-1")).resolves.toEqual({ drawn: false });
    await expect(map.setItinerary(heldSpecification)).resolves.toEqual({ drawn: false });
    await expect(map.setTerrain("no-such-terrain")).resolves.toBeUndefined();
    await expect(map.setSpecification("", heldSpecification)).resolves.toBeUndefined();
  });

  test("keeps answering what it showed, and a later call changes none of it", async () => {
    const live = build();
    live.map.setConstraints({ zoom: { max: 12, min: 8 } });
    const camera = live.map.getCamera();
    live.map.destroy();
    live.map.jumpTo({ zoom: 3 });
    live.map.setConstraints({ zoom: { max: 5, min: 2 } });
    // The pose and the zoom window the renderer ended on, which a removed renderer keeps.
    expect(live.map.getCamera()).toEqual(camera);
    expect(live.map.getZoomLimits()).toEqual({ max: 12, min: 8 });

    const { ids, map } = await destroyed();

    map.removeSpecification("held");
    map.clearSpecifications();
    map.setLayerVisibility("held-line", false);
    map.setLanguage("fr");
    map.removeIsochrones(ids.isochrones);

    expect(map.getSpecifications()).toEqual(["held"]);
    expect(map.drawnLayerKeys()).toEqual(["lines"]);
    expect(map.isLayerVisible("held-line")).toBe(true);
    expect(map.getLanguage()).toBe("en");
    // The analysis it held is still the one an edit with nothing to change answers with.
    await expect(map.editIsochrones(ids.isochrones, {})).resolves.toBe(isochronesResult);
  });

  test("answers no feature and no point, having no renderer to ask", async () => {
    const { map } = await destroyed();

    expect(map.featuresAt([1, 2])).toEqual([]);
    expect(map.itinerariesAt([1, 2])).toEqual([]);
    expect(map.project([6.86, 45.83])).toEqual([Number.NaN, Number.NaN]);
    expect(map.unproject([1, 2])).toEqual([Number.NaN, Number.NaN]);
  });

  test("tells a listener attached afterwards nothing, and its unsubscribe is safe", async () => {
    const { map } = await destroyed();
    const heard = vi.fn();

    const off = map.on("error", heard);
    map.setLayerVisibility("held-line", false);

    expect(heard).not.toHaveBeenCalled();
    expect(() => off()).not.toThrow();
  });

  test("still answers a Data API read through the client, and draws none of it", async () => {
    const { dataCalls, ids, map, touched } = await destroyed();

    await expect(map.elevationAt([6.86, 45.83])).resolves.toBe(1834);
    await expect(map.search({ query: "chamonix" } as never)).resolves.toBeDefined();
    const added = await map.addDirections({ waypoints: [] } as never);
    const edited = await map.editDirections(ids.directions, { avoid: [] });

    // An add and an edit name a query, and their answer is the query's: the handle and the
    // result are the client's, and no layer is drawn or recorded for them.
    expect(dataCalls.map((call) => call.op)).toEqual([
      "terrainSamples",
      "search",
      "directions",
      "directions",
    ]);
    expect(dataCalls.at(-1)?.input).toEqual({ avoid: [], waypoints: [] });
    expect(added.result).toBeDefined();
    expect(edited).toBeDefined();
    expect(touched).toEqual([]);
  });

  test("refuses to locate, asking the device nothing", async () => {
    const locate = vi.fn();
    const built = build({ geolocation: { locate } });
    built.map.destroy();

    const located = built.map.locate();

    await expect(located).rejects.toBeInstanceOf(MountayaElementsError);
    await expect(located).rejects.toThrow("Geolocation is unavailable: the map is destroyed.");
    expect(locate).not.toHaveBeenCalled();
  });

  test("an edit of an analysis it never held still says so", async () => {
    const { map } = await destroyed();

    await expect(map.editIsochrones("analysis:isochrones:404", {})).rejects.toBeInstanceOf(
      MountayaElementsNotFoundError,
    );
  });
});

describe("a map destroyed while a call waits on its style", () => {
  test("settles a mount waiting on the first style, and draws nothing", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();

    const drawing = map.setItinerary(heldSpecification);
    const overlaying = map.setOverlaySpecification(overlay as never);
    const ready = map.whenReady();
    map.destroy();

    await expect(settles(drawing)).resolves.toBe("fulfilled");
    await expect(settles(overlaying)).resolves.toBe("fulfilled");
    await expect(settles(ready)).resolves.toBe("fulfilled");
    await expect(drawing).resolves.toEqual({ drawn: false });
    expect(fake.layers).toEqual([]);
    expect(fake.easeToCalls).toEqual([]);
  });

  test("settles a base-map switch whose style was still on its way, and replays nothing", async () => {
    const { fake, map } = build();
    await map.setSpecification("held", heldSpecification);

    const switching = map.setStyle("https://example.test/custom.json");
    map.destroy();
    const touched = recordTouches(fake);

    await expect(settles(switching)).resolves.toBe("fulfilled");
    expect(touched).toEqual([]);
  });

  test("settles a Data API result waiting on the style, and draws nothing", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();

    const adding = map.addIsochrones(isochronesResult as never);
    map.destroy();

    await expect(settles(adding)).resolves.toBe("fulfilled");
    expect(fake.sources.size).toBe(0);
  });
});

describe("a camera pose", () => {
  const movers = [
    ["jumpTo", (fake: FakeMap) => fake.jumpToCalls],
    ["flyTo", (fake: FakeMap) => fake.flyToCalls],
    ["easeTo", (fake: FakeMap) => fake.easeToCalls],
  ] as const;

  test.each(movers)("%s hands MapLibre only the members the pose states", (method, callsOf) => {
    // MapLibre copies a pose over the camera it holds, `undefined` included, and a bearing that
    // arrives as `undefined` is coerced to NaN: a blank canvas with nothing thrown.
    const { fake, map } = build();

    map[method]({ bearing: undefined, center: [6.86, 45.83], pitch: undefined, zoom: undefined });

    expect(callsOf(fake)).toStrictEqual([{ center: [6.86, 45.83] }]);
  });

  test.each(movers)(
    "%s takes a pose that states every member, a zero included",
    (method, callsOf) => {
      const { fake, map } = build();

      map[method]({ bearing: 0, center: [6.86, 45.83], pitch: 0, zoom: 0 });

      expect(callsOf(fake)).toStrictEqual([
        { bearing: 0, center: [6.86, 45.83], pitch: 0, zoom: 0 },
      ]);
    },
  );

  test.each([
    ["zoom", { zoom: Number.NaN }, "zoom is NaN"],
    ["bearing", { bearing: Number.POSITIVE_INFINITY }, "bearing is Infinity"],
    ["pitch", { pitch: Number.NEGATIVE_INFINITY }, "pitch is -Infinity"],
    ["center", { center: [Number.NaN, 45.83] }, "center is [NaN,45.83]"],
    ["a latitude past a pole", { center: [6.86, 91] }, "center is [6.86,91]"],
  ] as const)("a mover refuses %s by name, and moves nothing", (_what, pose, quoted) => {
    const { fake, map } = build();

    for (const [method, callsOf] of movers) {
      const move = () => map[method](pose as never);

      expect(move).toThrow(MountayaElementsError);
      expect(move).toThrow(`${method}: ${quoted}`);
      expect(callsOf(fake)).toEqual([]);
    }
  });

  test("the constructor refuses a view option that is no finite number, before a map is built", () => {
    for (const [option, quoted] of [
      [{ zoom: Number.NaN }, "new MountayaMap: zoom is NaN"],
      [{ bearing: Number.NaN }, "new MountayaMap: bearing is NaN"],
      [{ pitch: Number.POSITIVE_INFINITY }, "new MountayaMap: pitch is Infinity"],
      [{ center: [6.86, Number.NaN] }, "new MountayaMap: center is [6.86,NaN]"],
    ] as const) {
      expect(() => build(option)).toThrow(MountayaElementsError);
      expect(() => build(option)).toThrow(quoted);
    }

    expect(built).toEqual([]);
  });

  test("the constructor refuses a number that is not finite among MapLibre's own options by its path, before a map is built", () => {
    // The renderer answers one there with an error of its own that names no option, thrown
    // from inside its constructor, or with a map built over it and nothing thrown.
    for (const [maplibre, quoted] of [
      [{ maxPitch: Number.NaN }, "new MountayaMap: maplibre.maxPitch is NaN"],
      [{ bearing: Number.POSITIVE_INFINITY }, "new MountayaMap: maplibre.bearing is Infinity"],
      [{ maxZoom: Number.POSITIVE_INFINITY }, "new MountayaMap: maplibre.maxZoom is Infinity"],
      [{ minPitch: Number.NEGATIVE_INFINITY }, "new MountayaMap: maplibre.minPitch is -Infinity"],
      [{ minZoom: Number.NaN }, "new MountayaMap: maplibre.minZoom is NaN"],
      [{ bearing: Number.NaN }, "new MountayaMap: maplibre.bearing is NaN"],
      [{ fadeDuration: Number.NaN }, "new MountayaMap: maplibre.fadeDuration is NaN"],
      [
        { fitBoundsOptions: { maxZoom: Number.NaN } },
        "new MountayaMap: maplibre.fitBoundsOptions.maxZoom is NaN",
      ],
    ] as const) {
      expect(() => build({ maplibre })).toThrow(MountayaElementsError);
      expect(() => build({ maplibre })).toThrow(quoted);
    }

    expect(built).toEqual([]);
  });

  test("the constructor hands MapLibre every other number among its own options as written", () => {
    const { fake } = build({ maplibre: { fadeDuration: 0, maxZoom: 24 } });

    expect(fake.options).toMatchObject({ fadeDuration: 0, maxZoom: 24 });
  });

  test("fitBounds refuses a box that is no box by name, and moves nothing", () => {
    const { fake, map } = build();

    for (const [bounds, quoted] of [
      [[6.8, 45.8, Number.NaN, 45.9], "fitBounds: bounds is [6.8,45.8,NaN,45.9]"],
      [[6.8, 45.8, 6.9], "fitBounds: bounds is [6.8,45.8,6.9]"],
      [new LngLatBounds(), "fitBounds: bounds is new LngLatBounds()"],
    ] as const) {
      const fit = () => map.fitBounds(bounds as never);

      expect(fit).toThrow(MountayaElementsError);
      expect(fit).toThrow(quoted);
    }

    expect(fake.flyToCalls).toEqual([]);
  });

  test("fitBounds refuses an option that is no number MapLibre can frame with, by name", () => {
    const { fake, map } = build();
    const box: [number, number, number, number] = [6, 45, 7, 46];

    for (const [options, quoted] of [
      [{ maxZoom: Number.NaN }, "fitBounds: maxZoom is NaN"],
      [{ duration: -1 }, "fitBounds: duration is -1"],
      [{ padding: Number.NaN }, "fitBounds: padding is NaN"],
      [
        { padding: { bottom: 0, left: 0, right: Number.NaN, top: 0 } },
        'fitBounds: padding is {"bottom":0,"left":0,"right":NaN,"top":0}',
      ],
    ] as const) {
      expect(() => map.fitBounds(box, options)).toThrow(MountayaElementsError);
      expect(() => map.fitBounds(box, options)).toThrow(quoted);
    }

    expect(fake.flyToCalls).toEqual([]);
  });
});

describe("displaychange", () => {
  const other = specification("other", [{ id: "other-line", sourceLayer: "others" }]);
  const twoLayers = specification("pois", [
    { id: "hut-fill", sourceLayer: "hut", type: "fill" },
    { id: "hut-label", sourceLayer: "hut", type: "symbol" },
  ]);

  const changesOf = (map: Facade) => {
    const heard = vi.fn();
    map.on("displaychange", heard);

    return heard;
  };

  test("a slot drawn, replaced and cleared is reported once each, and a call that changes nothing never", async () => {
    const { map } = build();
    const changes = changesOf(map);

    await map.setItinerary(heldSpecification);
    expect(changes).toHaveBeenCalledTimes(1);

    // The same specification again restates the slot and changes nothing of what is drawn.
    await map.setItinerary(heldSpecification);
    expect(changes).toHaveBeenCalledTimes(1);

    await map.setItinerary(other);
    expect(changes).toHaveBeenCalledTimes(2);

    await map.setItinerary(null);
    expect(changes).toHaveBeenCalledTimes(3);

    await map.setItinerary(null);
    map.clearItinerary();
    expect(changes).toHaveBeenCalledTimes(3);
  });

  test("a toggle is reported as it turns on and as it turns off", async () => {
    const { map } = build();
    const changes = changesOf(map);

    await map.setItineraries(true);
    await map.setItineraries(true);
    expect(changes).toHaveBeenCalledTimes(1);

    await map.setItineraries(false);
    await map.setItineraries(false);
    expect(changes).toHaveBeenCalledTimes(2);
  });

  test("an overlay, an enrichment and a specification are reported as they mount and as they go", async () => {
    const { map } = build();
    const changes = changesOf(map);

    await map.setOverlaySpecification(overlay as never);
    map.clearOverlay();
    expect(changes).toHaveBeenCalledTimes(2);

    await map.addEnrichmentSpecification(hillshade as never);
    map.removeEnrichment("hillshade");
    map.removeEnrichment("hillshade");
    expect(changes).toHaveBeenCalledTimes(4);

    await map.setSpecification("held", heldSpecification);
    map.removeSpecification("held");
    map.clearSpecifications();
    expect(changes).toHaveBeenCalledTimes(6);
  });

  test("is heard with the change already readable from the map", async () => {
    const { map } = build();
    const drawn: (readonly string[])[] = [];
    map.on("displaychange", () => drawn.push(map.drawnLayerKeys()));

    await map.setSpecification("held", heldSpecification);
    map.removeSpecification("held");

    expect(drawn).toEqual([["lines"], []]);
  });

  test("a layer of the caller's own is reported as it is added and as it is removed", () => {
    const { map } = build();
    const changes = changesOf(map);
    const corridor = { id: "corridor", source: "own", type: "line" } as never;

    map.addLayer(corridor, LayerRank.POI);
    map.addLayer(corridor, LayerRank.POI);
    expect(changes).toHaveBeenCalledTimes(1);

    map.removeLayer("corridor");
    map.removeLayer("corridor");
    expect(changes).toHaveBeenCalledTimes(2);
  });

  test("a layer hidden or shown is reported once, and the same choice again never", async () => {
    const { map } = build();
    await map.setSpecification("held", heldSpecification);
    const changes = changesOf(map);

    map.setLayerVisibility("held-line", false);
    map.setLayerVisibility("held-line", false);
    expect(changes).toHaveBeenCalledTimes(1);

    map.setLayerVisibility("held-line", true);
    map.setLayerVisibility("held-line", true);
    expect(changes).toHaveBeenCalledTimes(2);
  });

  test("a key hidden is reported once however many layers draw it, and a key nothing draws never", async () => {
    const { map } = build();
    await map.setSpecification("pois", twoLayers);
    const changes = changesOf(map);

    map.setKeyVisibility("hut", false);
    expect(changes).toHaveBeenCalledTimes(1);
    expect(map.isKeyVisible("hut")).toBe(false);

    map.setKeyVisibility("hut", false);
    map.setKeyVisibility("no-such-key", false);
    expect(changes).toHaveBeenCalledTimes(1);
  });

  test("a base-map switch replays the same content, and reports the style alone", async () => {
    const { map } = build();
    await map.setSpecification("held", heldSpecification);
    const changes = changesOf(map);
    const styles = vi.fn();
    map.on("styleload", styles);

    await map.setTerrain("satellite");

    expect(styles).toHaveBeenCalledOnce();
    expect(changes).not.toHaveBeenCalled();
  });

  test("a preview, a highlight, an emphasis, a Data API result and a marker are not reported", async () => {
    const { map } = build();
    const changes = changesOf(map);

    map.setPreview(line);
    map.setHighlight(lineFeature);
    map.setEmphasis(lineFeature);
    map.clearPreview();
    await map.addIsochrones(isochronesResult as never);
    map.addMarker({ id: "pin", lngLat: [6.86, 45.83] });

    expect(changes).not.toHaveBeenCalled();
  });

  test("a slot restated while its mount waits on the first style is one change, and no more", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    const changes = changesOf(map);

    void map.setSpecification("held", heldSpecification);
    const restated = map.setSpecification("held", heldSpecification);
    expect(changes).toHaveBeenCalledTimes(1);

    void map.setItinerary(other);
    const drawing = map.setItinerary(other);
    expect(changes).toHaveBeenCalledTimes(2);

    fake.finishStyle();
    await Promise.all([restated, drawing]);

    expect(changes).toHaveBeenCalledTimes(2);
    expect(layerIds(fake).sort()).toEqual(["held-line", "other-line"]);
  });

  test("an overlay you hold, restated, changes nothing", async () => {
    const { map } = build();
    await map.setOverlaySpecification(overlay as never);
    const changes = changesOf(map);

    await map.setOverlaySpecification(overlay as never);

    expect(changes).not.toHaveBeenCalled();
  });

  test("an enrichment you hold, restated, changes nothing", async () => {
    const { map } = build();
    await map.addEnrichmentSpecification(hillshade as never);
    const changes = changesOf(map);

    await map.addEnrichmentSpecification(hillshade as never);

    expect(changes).not.toHaveBeenCalled();
  });

  test("an overlay and an enrichment named by slug, restated, change nothing", async () => {
    const { map } = build();
    await map.setOverlay("slope");
    await map.addEnrichment("hillshade");
    const changes = changesOf(map);

    await map.setOverlay("slope");
    await map.addEnrichment("hillshade");

    expect(changes).not.toHaveBeenCalled();
  });

  test("an overlay named by slug again while its mount waits on the first style is one change", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    await map.loadLayers();
    const changes = changesOf(map);

    const first = map.setOverlay("slope");
    await flushMicrotasks();
    expect(changes).toHaveBeenCalledTimes(1);

    const restated = map.setOverlay("slope");
    await flushMicrotasks();
    expect(changes).toHaveBeenCalledTimes(1);

    fake.finishStyle();
    await Promise.all([first, restated]);

    expect(changes).toHaveBeenCalledTimes(1);
    expect(layerIds(fake)).toEqual(["slope-fill"]);
  });

  test("a slot taken from a call that waits on the style, and given back as the taker is withdrawn, is a change each way", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build({ holdSpecifications: true });
    const changes = changesOf(map);
    const controller = new AbortController();

    const first = map.setItinerary(heldSpecification);
    expect(changes).toHaveBeenCalledTimes(1);

    const second = map.setItinerary("B", { signal: controller.signal });
    expect(changes).toHaveBeenCalledTimes(2);
    expect(map.drawnLayerKeys()).toEqual([]);

    controller.abort();
    expect(changes).toHaveBeenCalledTimes(3);
    expect(map.drawnLayerKeys()).toEqual(["lines"]);

    await expect(second).rejects.toBeDefined();
    fake.finishStyle();
    await expect(first).resolves.toEqual({ drawn: true });
    expect(changes).toHaveBeenCalledTimes(3);
  });

  test("Street View coverage switched on and off is not reported", () => {
    const { map } = build();
    const changes = changesOf(map);

    map.setStreetviewCoverage(true);
    map.setStreetviewCoverage(false);

    expect(changes).not.toHaveBeenCalled();
  });

  test("each list getter answers the same array until the next change, and a new one after it", async () => {
    const { map } = build();
    await map.setSpecification("held", heldSpecification);
    await map.addEnrichmentSpecification(hillshade as never);

    const read = () => ({
      enrichments: map.getEnrichments(),
      ids: map.layerIdsForKey("lines"),
      keys: map.drawnLayerKeys(),
      ranked: map.drawnLayerKeys(LayerRank.HILLSHADE),
      specifications: map.getSpecifications(),
    });
    const before = read();
    const again = read();

    // The snapshot `useSyncExternalStore` compares by identity: read twice, it is one array.
    expect(again.enrichments).toBe(before.enrichments);
    expect(again.ids).toBe(before.ids);
    expect(again.keys).toBe(before.keys);
    expect(again.ranked).toBe(before.ranked);
    expect(again.specifications).toBe(before.specifications);

    await map.setSpecification("pois", twoLayers);
    const after = read();

    expect(after.keys).not.toBe(before.keys);
    expect(after.keys).toEqual(["lines", "hillshade", "hut"]);
    expect(after.specifications).not.toBe(before.specifications);
    expect(after.specifications).toEqual(["held", "pois"]);
    expect(after.enrichments).toEqual(["hillshade"]);
    expect(after.ids).toEqual(["held-line"]);
    expect(before.keys).toEqual(["lines", "hillshade"]);
  });

  test("a list a getter answered is not written to by the map, and cannot be by its reader", async () => {
    const { map } = build();
    await map.setSpecification("held", heldSpecification);
    const keys = map.drawnLayerKeys();

    await map.setSpecification("pois", twoLayers);

    expect(keys).toEqual(["lines"]);
    expect(Object.isFrozen(keys)).toBe(true);
  });
});

describe("a listener of the map that throws", () => {
  const fault = new Error("the listener's own defect");

  /**
   * faultsSurfaced answers the faults handed to the runtime on a microtask, each caught where
   * the runtime would report it as an uncaught error. Every other microtask runs as written.
   */
  const faultsSurfaced = (): unknown[] => {
    const surfaced: unknown[] = [];
    const enqueue = globalThis.queueMicrotask;
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      enqueue(() => {
        try {
          task();
        } catch (thrown) {
          surfaced.push(thrown);
        }
      });
    });

    return surfaced;
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("stops neither the command that reported a change nor the listeners after it", async () => {
    const surfaced = faultsSurfaced();
    const { fake, map } = build();
    map.on("displaychange", () => {
      throw fault;
    });
    const heard = vi.fn();
    map.on("displaychange", heard);

    await map.setSpecification("held", heldSpecification);

    // The slot is drawn and the listener attached after the one that threw is told.
    expect(layerIds(fake)).toEqual(["held-line"]);
    expect(heard).toHaveBeenCalledTimes(1);

    expect(() => map.setLayerVisibility("held-line", false)).not.toThrow();
    expect(() => map.removeSpecification("held")).not.toThrow();
    expect(layerIds(fake)).toEqual([]);
    expect(heard).toHaveBeenCalledTimes(3);

    // Each fault reaches the program as an uncaught error of its own, on a microtask, and never
    // as the outcome of the command that reported the change.
    await flushMicrotasks();
    expect(surfaced).toEqual([fault, fault, fault]);
  });

  test("tells every listener of one event, then hands the runtime the first fault alone", async () => {
    const surfaced = faultsSurfaced();
    const { map } = build();
    const later = new Error("a second listener's own defect");
    const told: string[] = [];
    map.on("displaychange", () => {
      told.push("first");
      throw fault;
    });
    map.on("displaychange", () => {
      told.push("second");
      throw later;
    });
    map.on("displaychange", () => told.push("third"));

    await map.setSpecification("held", heldSpecification);

    // One report, three listeners told in the order they subscribed, and one uncaught error:
    // the rule every fan-out of the package tells its listeners by.
    expect(told).toEqual(["first", "second", "third"]);
    await flushMicrotasks();
    expect(surfaced).toEqual([fault]);
  });

  test("does not reject a call as its claim on the slot is reported, and the call draws", async () => {
    const surfaced = faultsSurfaced();
    renderer.startsUnloaded = true;
    const { fake, map, releaseSpecification } = build({ holdSpecifications: true });
    map.on("displaychange", () => {
      throw fault;
    });

    const first = map.setItinerary(heldSpecification);
    const second = map.setItinerary("B");
    await Promise.resolve();
    fake.finishStyle();
    releaseSpecification("B");

    await expect(second).resolves.toEqual({ drawn: true });
    await expect(first).resolves.toEqual({ drawn: false });
    expect(layerIds(fake)).toEqual(["line-B"]);
    await flushMicrotasks();
    expect(surfaced.every((thrown) => thrown === fault)).toBe(true);
    expect(surfaced.length).toBeGreaterThan(0);
  });

  test("on styleload leaves the switch to settle with the map's content drawn again", async () => {
    const surfaced = faultsSurfaced();
    const { fake, map } = build();
    await map.setSpecification("held", heldSpecification);
    map.on("styleload", () => {
      throw fault;
    });

    const switching = map.setStyle("https://example.test/custom.json");
    await flushMicrotasks();

    expect(layerIds(fake)).toEqual(["held-line"]);
    await expect(switching).resolves.toBeUndefined();
    expect(surfaced).toEqual([fault]);
  });
});

describe("what setCollection resolves to", () => {
  test("says a call a later one superseded drew nothing, and the later one drew", async () => {
    const { fake, map, releaseSpecification } = build({ holdSpecifications: true });

    const first = map.setCollection("A");
    const second = map.setCollection("B");
    releaseSpecification("B");
    releaseSpecification("A");

    await expect(first).resolves.toEqual({ drawn: false });
    await expect(second).resolves.toEqual({ drawn: true });
    expect(layerIds(fake)).toEqual(["line-B"]);
  });

  test("hands its signal to the read, and an abort rejects with its reason and leaves the slot as it was", async () => {
    const { fake, map, releaseSpecification } = build({ holdSpecifications: true });
    const drawn = map.setCollection("A");
    releaseSpecification("A");
    await drawn;
    const controller = new AbortController();
    const reason = new Error("switched away");

    const withdrawn = map.setCollection("B", { signal: controller.signal });
    controller.abort(reason);

    await expect(withdrawn).rejects.toBe(reason);
    expect(layerIds(fake)).toEqual(["line-A"]);
  });
});

describe("a collection framed as it is drawn", () => {
  /** The extent the suite's collection answers, wider than the suite's line. */
  const COLLECTION_BOUNDS: [number, number, number, number] = [6.8, 45.8, 7.1, 46];

  test("fit frames the extent its specification states once it is drawn, and reads nothing more", async () => {
    const { calls, fake, fits, map } = build({ collectionBounds: { "col-1": COLLECTION_BOUNDS } });

    await expect(map.setCollection("col-1", { fit: true })).resolves.toEqual({ drawn: true });

    expect(calls).not.toContain("getItinerary");
    expect(fits).toEqual([[COLLECTION_BOUNDS, {}]]);
    expect(fake.flyToCalls).toHaveLength(1);
  });

  test("fit given as options frames with them", async () => {
    const { fits, map } = build({ collectionBounds: { "col-1": COLLECTION_BOUNDS } });

    await map.setCollection("col-1", { fit: { duration: 0, maxZoom: 15, padding: 48 } });

    expect(fits).toEqual([[COLLECTION_BOUNDS, { duration: 0, maxZoom: 15, padding: 48 }]]);
  });

  test("a call that asks for no fit leaves the camera where it is", async () => {
    const { fake, map } = build({ collectionBounds: { "col-1": COLLECTION_BOUNDS } });

    await map.setCollection("col-1");
    await map.setCollection("col-1", { fit: false });
    await map.setCollection("col-1", { fit: undefined });

    expect(fake.flyToCalls).toEqual([]);
  });

  test("a specification in hand frames on its own extent", async () => {
    const { fake, fits, map } = build();
    const held = { ...specification("held", [{ id: "held-line", sourceLayer: "lines" }]) };

    await expect(
      map.setCollection({ ...held, bbox: COLLECTION_BOUNDS }, { fit: true }),
    ).resolves.toEqual({ drawn: true });

    expect(layerIds(fake)).toEqual(["held-line"]);
    expect(fits.map(([box]) => box)).toEqual([COLLECTION_BOUNDS]);
  });

  test("an extent across the antimeridian, answered west past east, frames the short way", async () => {
    // Itineraries near 179.8 and -179.9 degrees: the API writes the box as RFC 7946 does. Read
    // as written it would be ordered into a box 359.7 degrees wide, the whole world.
    const { fits, map } = build({ collectionBounds: { fiji: [179.8, -17, -179.9, -16] } });

    await expect(map.setCollection("fiji", { fit: true })).resolves.toEqual({ drawn: true });

    expect(fits.map(([box]) => box)).toEqual([[179.8, -17, 180.1, -16]]);
  });

  test("a specification in hand across the antimeridian frames the short way too", async () => {
    const { fits, map } = build();
    const held = { ...specification("held", [{ id: "held-line", sourceLayer: "lines" }]) };

    await map.setCollection({ ...held, bbox: [179.8, -17, -179.9, -16] }, { fit: true });

    expect(fits.map(([box]) => box)).toEqual([[179.8, -17, 180.1, -16]]);
  });

  test("a specification whose tiles draw no itinerary is drawn, and frames nothing", async () => {
    const { fake, map } = build({ collectionBounds: { empty: null } });

    await expect(map.setCollection("empty", { fit: true })).resolves.toEqual({ drawn: true });
    await expect(map.setCollection("bare", { fit: true })).resolves.toEqual({ drawn: true });
    await expect(map.setCollection(heldSpecification, { fit: true })).resolves.toEqual({
      drawn: true,
    });

    expect(fake.flyToCalls).toEqual([]);
  });

  test("a call a later one superseded frames nothing, and the later one frames its own extent", async () => {
    const { fits, map, releaseSpecification } = build({
      collectionBounds: { A: COLLECTION_BOUNDS, B: [10, 50, 11, 51] },
      holdSpecifications: true,
    });

    const first = map.setCollection("A", { fit: true });
    const second = map.setCollection("B", { fit: true });
    releaseSpecification("B");
    await expect(second).resolves.toEqual({ drawn: true });
    releaseSpecification("A");

    await expect(first).resolves.toEqual({ drawn: false });
    expect(fits.map(([box]) => box)).toEqual([[10, 50, 11, 51]]);
  });

  test("fit options the camera cannot frame with are refused by name, before anything is read or drawn", async () => {
    const { fake, map } = build({ collectionBounds: { "col-1": COLLECTION_BOUNDS } });

    for (const [fit, quoted] of [
      [{ maxZoom: Number.NaN }, "setCollection({ fit }): maxZoom is NaN"],
      [null, "setCollection({ fit }): fit is null"],
    ] as const) {
      const refused = map.setCollection("col-1", { fit: fit as never });
      await expect(refused).rejects.toBeInstanceOf(MountayaElementsError);
      await expect(refused).rejects.toThrow(quoted);
    }

    expect(fake.layers).toEqual([]);
    expect(fake.flyToCalls).toEqual([]);
  });

  test("a base-map switch replays the collection and leaves the camera where the reader moved it", async () => {
    const { fake, map } = build({ collectionBounds: { "col-1": COLLECTION_BOUNDS } });
    await map.setCollection("col-1", { fit: true });

    await map.setStyle("https://example.test/custom.json");

    expect(fake.flyToCalls).toHaveLength(1);
  });

  test("a destroyed map reads nothing and frames nothing", async () => {
    const { fake, map } = build({ collectionBounds: { "col-1": COLLECTION_BOUNDS } });
    map.destroy();

    await expect(map.setCollection("col-1", { fit: true })).resolves.toEqual({ drawn: false });
    await expect(map.setCollection("col-1", { fit: null as never })).resolves.toEqual({
      drawn: false,
    });

    expect(fake.flyToCalls).toEqual([]);
  });
});

describe("what setItinerary resolves to", () => {
  test("says the itinerary is drawn, for an id and for a specification in hand", async () => {
    const { map } = build();

    await expect(map.setItinerary("itin-1")).resolves.toEqual({ drawn: true });
    await expect(map.setItinerary(heldSpecification)).resolves.toEqual({ drawn: true });
  });

  test("says a call a later one superseded drew nothing", async () => {
    const { fake, map, releaseSpecification } = build({ holdSpecifications: true });

    const first = map.setItinerary("A");
    const second = map.setItinerary("B");
    releaseSpecification("B");
    releaseSpecification("A");

    await expect(first).resolves.toEqual({ drawn: false });
    await expect(second).resolves.toEqual({ drawn: true });
    expect(layerIds(fake)).toEqual(["line-B"]);
  });

  test("says a call a clear superseded drew nothing, and so does the clear", async () => {
    const { map, releaseSpecification } = build({ holdSpecifications: true });

    const drawing = map.setItinerary("A");
    const clearing = map.setItinerary(null);
    releaseSpecification("A");

    await expect(drawing).resolves.toEqual({ drawn: false });
    await expect(clearing).resolves.toEqual({ drawn: false });
  });

  test("hands its signal to the client's read, and rejects with the abort", async () => {
    const { fake, map, specificationSignals } = build({ holdSpecifications: true });
    const controller = new AbortController();
    const reason = new Error("the reader moved on");

    const drawing = map.setItinerary("A", { signal: controller.signal });
    await Promise.resolve();
    expect(specificationSignals).toEqual([controller.signal]);

    controller.abort(reason);

    await expect(drawing).rejects.toBe(reason);
    expect(fake.layers).toEqual([]);
  });

  test("a signal aborted before the call rejects at once, reads nothing and leaves the slot as it is", async () => {
    const { calls, fake, map } = build();
    await map.setItinerary(heldSpecification);
    calls.length = 0;
    const reason = new Error("aborted before it began");

    await expect(map.setItinerary("itin-1", { signal: AbortSignal.abort(reason) })).rejects.toBe(
      reason,
    );
    await expect(map.setItinerary(null, { signal: AbortSignal.abort(reason) })).rejects.toBe(
      reason,
    );

    expect(calls).toEqual([]);
    expect(layerIds(fake)).toEqual(["held-line"]);
  });

  test("an abort while the mount waits on its style rejects, and the slot keeps what it showed", async () => {
    const { fake, map } = build();
    await map.setItinerary(heldSpecification);
    const controller = new AbortController();
    const reason = new Error("aborted while the style loads");

    const switching = map.setStyle("https://example.test/custom.json");
    const drawing = map.setItinerary("itin-1", { signal: controller.signal });
    await Promise.resolve();
    controller.abort(reason);

    await expect(drawing).rejects.toBe(reason);
    await switching;
    // The replay draws what the slot held before the aborted call asked for another.
    expect(layerIds(fake)).toEqual(["held-line"]);
  });

  test("an abort after the itinerary is drawn changes nothing", async () => {
    const { fake, map } = build();
    const controller = new AbortController();

    await expect(map.setItinerary("itin-1", { signal: controller.signal })).resolves.toEqual({
      drawn: true,
    });
    controller.abort();
    await flushMicrotasks();

    expect(layerIds(fake)).toContain("itinerary-line");
  });

  test("an aborted call gives the slot back to the call it superseded while that one waited on the first style", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build({ holdSpecifications: true });
    const controller = new AbortController();
    const reason = new Error("the reader went back");

    const first = map.setItinerary(heldSpecification);
    const second = map.setItinerary("B", { signal: controller.signal });
    await Promise.resolve();
    controller.abort(reason);
    await expect(second).rejects.toBe(reason);

    fake.finishStyle();

    await expect(first).resolves.toEqual({ drawn: true });
    expect(layerIds(fake)).toEqual(["held-line"]);
  });

  test("an aborted call gives the slot back to the call it superseded while that one waited on a base-map switch", async () => {
    const { fake, map } = build({ holdSpecifications: true });
    const controller = new AbortController();
    const reason = new Error("the reader went back");

    const switching = map.setStyle("https://example.test/custom.json");
    const first = map.setItinerary(heldSpecification);
    const second = map.setItinerary("B", { signal: controller.signal });
    controller.abort(reason);

    await expect(second).rejects.toBe(reason);
    await switching;
    await expect(first).resolves.toEqual({ drawn: true });
    expect(layerIds(fake)).toEqual(["held-line"]);
  });

  test("an aborted call gives the slot back to a call whose read is still out, which draws as it answers", async () => {
    const { fake, map, releaseSpecification } = build({ holdSpecifications: true });
    const controller = new AbortController();
    const reason = new Error("the reader went back");

    const first = map.setItinerary("A");
    const second = map.setItinerary("B", { signal: controller.signal });
    await Promise.resolve();
    controller.abort(reason);
    await expect(second).rejects.toBe(reason);

    releaseSpecification("A");

    await expect(first).resolves.toEqual({ drawn: true });
    expect(layerIds(fake)).toEqual(["line-A"]);
  });

  test("a call whose style loads while a later one can still be withdrawn waits for it, and draws once it is", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build({ holdSpecifications: true });
    const controller = new AbortController();
    const reason = new Error("the reader went back");
    const answers: unknown[] = [];

    const first = map.setItinerary(heldSpecification);
    void first.then((answer) => answers.push(answer));
    const second = map.setItinerary("B", { signal: controller.signal });
    await Promise.resolve();

    // The style loads while the later call is still reading: the earlier one is not told it drew
    // nothing, since the later one may still give the slot back.
    fake.finishStyle();
    await flushMicrotasks();
    expect(answers).toEqual([]);
    expect(layerIds(fake)).toEqual([]);

    controller.abort(reason);

    await expect(second).rejects.toBe(reason);
    await expect(first).resolves.toEqual({ drawn: true });
    expect(layerIds(fake)).toEqual(["held-line"]);
  });

  test("a call whose read answers while a later one can still be withdrawn waits for it, and draws once it is", async () => {
    const { fake, map, releaseSpecification } = build({ holdSpecifications: true });
    const controller = new AbortController();
    const reason = new Error("the reader went back");
    const answers: unknown[] = [];

    const first = map.setItinerary("A");
    void first.then((answer) => answers.push(answer));
    const second = map.setItinerary("B", { signal: controller.signal });
    await Promise.resolve();

    releaseSpecification("A");
    await flushMicrotasks();
    expect(answers).toEqual([]);
    expect(layerIds(fake)).toEqual([]);

    controller.abort(reason);

    await expect(second).rejects.toBe(reason);
    await expect(first).resolves.toEqual({ drawn: true });
    expect(layerIds(fake)).toEqual(["line-A"]);
  });

  test("a call that can be withdrawn and is drawn instead ends the wait of the call it superseded", async () => {
    renderer.startsUnloaded = true;
    const { fake, map, releaseSpecification } = build({ holdSpecifications: true });
    const controller = new AbortController();

    const first = map.setItinerary(heldSpecification);
    const second = map.setItinerary("B", { signal: controller.signal });
    await Promise.resolve();
    fake.finishStyle();
    releaseSpecification("B");

    await expect(second).resolves.toEqual({ drawn: true });
    await expect(first).resolves.toEqual({ drawn: false });
    expect(layerIds(fake)).toEqual(["line-B"]);
  });

  test("an abort while the call and an earlier one both wait on the first style gives the slot back to the earlier one", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    const controller = new AbortController();
    const reason = new Error("the reader went back");
    const other = specification("other", [{ id: "other-line", sourceLayer: "others" }]);

    const first = map.setItinerary(heldSpecification);
    const second = map.setItinerary(other, { signal: controller.signal });
    controller.abort(reason);
    fake.finishStyle();

    await expect(second).rejects.toBe(reason);
    await expect(first).resolves.toEqual({ drawn: true });
    expect(layerIds(fake)).toEqual(["held-line"]);
  });

  test("a call aborted after a later one superseded it rejects, and takes nothing from the later one", async () => {
    const { fake, map, releaseSpecification } = build({ holdSpecifications: true });
    const earlier = new AbortController();
    const later = new AbortController();
    const reason = new Error("the reader moved on twice");

    const first = map.setItinerary("A", { signal: earlier.signal });
    const second = map.setItinerary("B", { signal: later.signal });
    await Promise.resolve();
    earlier.abort(reason);
    await expect(first).rejects.toBe(reason);

    releaseSpecification("B");

    await expect(second).resolves.toEqual({ drawn: true });
    expect(layerIds(fake)).toEqual(["line-B"]);
  });

  test("a read the client fails rejects the call and leaves the call it superseded superseded", async () => {
    renderer.startsUnloaded = true;
    const { client, fake, map } = build();
    const failure = new Error("itinerary specification: 503");
    const controller = new AbortController();

    const first = map.setItinerary(heldSpecification);
    client.tiles.getItinerarySpecification = async () => {
      throw failure;
    };
    const second = map.setItinerary("B", { signal: controller.signal });

    await expect(second).rejects.toBe(failure);
    fake.finishStyle();
    await expect(first).resolves.toEqual({ drawn: false });
    expect(layerIds(fake)).toEqual([]);
  });

  test("a read the client fails keeps what the slot had drawn", async () => {
    const { client, fake, map } = build();
    await map.setItinerary(heldSpecification);
    const failure = new Error("itinerary specification: 503");
    client.tiles.getItinerarySpecification = async () => {
      throw failure;
    };

    await expect(map.setItinerary("B")).rejects.toBe(failure);

    expect(layerIds(fake)).toEqual(["held-line"]);
  });

  test("a map destroyed while a superseded call waits settles it", async () => {
    renderer.startsUnloaded = true;
    const { map } = build({ holdSpecifications: true });
    const controller = new AbortController();

    const first = map.setItinerary(heldSpecification);
    const second = map.setItinerary("B", { signal: controller.signal });
    await Promise.resolve();
    map.destroy();

    await expect(first).resolves.toEqual({ drawn: false });
    // The later call's read is still out and is the client's to settle: it draws nothing either way.
    controller.abort();
    await expect(second).rejects.toBeDefined();
  });

  test("a call aborted while it waits on the style rejects as its signal aborts, and the style that loads later draws nothing of it", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    const controller = new AbortController();
    const reason = new Error("the reader went back");

    const drawing = map.setItinerary(heldSpecification, { signal: controller.signal });
    await flushMicrotasks();
    controller.abort(reason);

    // The style has not loaded, and may never: the call is answered all the same.
    expect(await settles(drawing)).toBe("rejected");
    await expect(drawing).rejects.toBe(reason);

    fake.finishStyle();
    await flushMicrotasks();
    expect(layerIds(fake)).toEqual([]);
  });

  test("a call whose read answered and that is aborted while it waits on the style rejects as its signal aborts", async () => {
    renderer.startsUnloaded = true;
    const { map, releaseSpecification } = build({ holdSpecifications: true });
    const controller = new AbortController();
    const reason = new Error("the reader went back");

    const drawing = map.setItinerary("A", { signal: controller.signal });
    await Promise.resolve();
    releaseSpecification("A");
    await flushMicrotasks();
    controller.abort(reason);

    expect(await settles(drawing)).toBe("rejected");
    await expect(drawing).rejects.toBe(reason);
  });

  test("a call a later one supersedes while it waits on the style resolves as it is superseded", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    const other = specification("other", [{ id: "other-line", sourceLayer: "others" }]);

    const first = map.setItinerary(heldSpecification);
    await flushMicrotasks();
    const second = map.setItinerary(other);

    // Decided as the later call is made, with the style still to load.
    expect(await settles(first)).toBe("fulfilled");
    await expect(first).resolves.toEqual({ drawn: false });
    expect(await settles(second)).toBe("pending");

    fake.finishStyle();
    await expect(second).resolves.toEqual({ drawn: true });
    expect(layerIds(fake)).toEqual(["other-line"]);
  });

  test("a call a clear supersedes while it waits on the style resolves as the clear is made", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();

    const drawing = map.setItinerary(heldSpecification);
    await flushMicrotasks();
    map.clearItinerary();

    expect(await settles(drawing)).toBe("fulfilled");
    await expect(drawing).resolves.toEqual({ drawn: false });

    fake.finishStyle();
    await flushMicrotasks();
    expect(layerIds(fake)).toEqual([]);
  });

  test("a call superseded by one that can be withdrawn resolves once a third takes the slot for good, with the second's read still out", async () => {
    const { fake, map, releaseSpecification } = build({ holdSpecifications: true });
    const controller = new AbortController();

    const first = map.setItinerary("A");
    const second = map.setItinerary("B", { signal: controller.signal });
    await Promise.resolve();
    const third = map.setItinerary(heldSpecification);
    await expect(third).resolves.toEqual({ drawn: true });

    // The first call's read answers. The second can no longer give the slot back, so the first
    // waits on nothing of it.
    releaseSpecification("A");
    expect(await settles(first)).toBe("fulfilled");
    await expect(first).resolves.toEqual({ drawn: false });
    expect(await settles(second)).toBe("pending");

    releaseSpecification("B");
    await expect(second).resolves.toEqual({ drawn: false });
    expect(layerIds(fake)).toEqual(["held-line"]);
  });

  test("a call superseded by one that can be withdrawn resolves as a clear takes the slot for good", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build({ holdSpecifications: true });
    const controller = new AbortController();

    const first = map.setItinerary(heldSpecification);
    const second = map.setItinerary("B", { signal: controller.signal });
    await flushMicrotasks();
    expect(await settles(first)).toBe("pending");

    map.clearItinerary();

    expect(await settles(first)).toBe("fulfilled");
    await expect(first).resolves.toEqual({ drawn: false });

    // An abort of the second has nothing to give back to the first.
    controller.abort(new Error("the reader went back"));
    await expect(second).rejects.toBeDefined();
    fake.finishStyle();
    await flushMicrotasks();
    expect(layerIds(fake)).toEqual([]);
  });

  test("an abort made in the step the itinerary reaches the map changes nothing, and the call it superseded stays superseded", async () => {
    const { fake, map, releaseSpecification } = build({ holdSpecifications: true });
    const controller = new AbortController();
    const other = specification("other", [{ id: "other-line", sourceLayer: "others" }]);
    const addLayer = fake.addLayer.bind(fake);
    // Aborts once the layer is on the map, ahead of the call's own continuation.
    fake.addLayer = (spec, beforeId) => {
      addLayer(spec, beforeId);
      queueMicrotask(() => controller.abort(new Error("after the drawing")));
    };

    const first = map.setItinerary("A");
    const second = map.setItinerary(other, { signal: controller.signal });

    await expect(second).resolves.toEqual({ drawn: true });
    releaseSpecification("A");
    await expect(first).resolves.toEqual({ drawn: false });
    expect(layerIds(fake)).toEqual(["other-line"]);
  });
});

/** The box the suite's line spans, as the renderer is handed it. */
const LINE_BOUNDS = [6.86, 45.83, 6.92, 45.88];

describe("an itinerary framed as it is drawn", () => {
  /** A second itinerary's line, far from the first, so the camera says which was framed. */
  const farLine: GeoJSON.LineString = {
    coordinates: [
      [10, 50],
      [11, 51],
    ],
    type: "LineString",
  };

  test("fit reads the itinerary beside its specification and frames its bounds once it is drawn", async () => {
    const { calls, fake, fits, map } = build();

    await expect(map.setItinerary("itin-1", { fit: true })).resolves.toEqual({ drawn: true });

    expect(calls).toEqual(["getItinerarySpecification", "getItinerary"]);
    expect(layerIds(fake)).toContain("itinerary-line");
    expect(fits).toEqual([[LINE_BOUNDS, {}]]);
    expect(fake.flyToCalls).toHaveLength(1);
  });

  test("fit given as options frames with them", async () => {
    const { fits, map } = build();

    await map.setItinerary("itin-1", { fit: { duration: 0, maxZoom: 15, padding: 48 } });

    expect(fits).toEqual([[LINE_BOUNDS, { duration: 0, maxZoom: 15, padding: 48 }]]);
  });

  test("a call that asks for no fit reads no itinerary and leaves the camera where it is", async () => {
    const { calls, fake, map } = build();

    await map.setItinerary("itin-1");
    await map.setItinerary("itin-1", { fit: false });
    await map.setItinerary("itin-1", { fit: undefined });

    expect(calls).not.toContain("getItinerary");
    expect(fake.flyToCalls).toEqual([]);
  });

  test("the camera is framed as the drawing reaches the map, and not while it waits on the style", async () => {
    renderer.startsUnloaded = true;
    const { fake, fits, map } = build();

    const drawing = map.setItinerary("itin-1", { fit: true });
    await flushMicrotasks();
    expect(fake.flyToCalls).toEqual([]);

    fake.finishStyle();

    await expect(drawing).resolves.toEqual({ drawn: true });
    expect(fits.map(([box]) => box)).toEqual([LINE_BOUNDS]);
    expect(fake.flyToCalls).toHaveLength(1);
  });

  test("a call a later one superseded frames nothing, and the later one frames its own itinerary", async () => {
    const { fake, fits, map, releaseItinerary, releaseSpecification } = build({
      holdItineraries: true,
      holdSpecifications: true,
      itineraryGeometries: { B: farLine },
    });

    const first = map.setItinerary("A", { fit: true });
    const second = map.setItinerary("B", { fit: true });
    releaseSpecification("B");
    releaseItinerary("B");
    await expect(second).resolves.toEqual({ drawn: true });
    releaseSpecification("A");
    releaseItinerary("A");

    await expect(first).resolves.toEqual({ drawn: false });
    expect(fits.map(([box]) => box)).toEqual([[10, 50, 11, 51]]);
    expect(layerIds(fake)).toEqual(["line-B"]);
  });

  test("a call a clear superseded frames nothing", async () => {
    const { fake, map, releaseItinerary, releaseSpecification } = build({
      holdItineraries: true,
      holdSpecifications: true,
    });

    const drawing = map.setItinerary("A", { fit: true });
    map.clearItinerary();
    releaseSpecification("A");
    releaseItinerary("A");

    await expect(drawing).resolves.toEqual({ drawn: false });
    expect(fake.flyToCalls).toEqual([]);
  });

  test("an aborted call frames nothing, and both of its reads are handed its signal", async () => {
    const { fake, itinerarySignals, map, specificationSignals } = build({
      holdItineraries: true,
      holdSpecifications: true,
    });
    const controller = new AbortController();
    const reason = new Error("the reader moved on");

    const drawing = map.setItinerary("A", { fit: true, signal: controller.signal });
    expect(specificationSignals).toEqual([controller.signal]);
    expect(itinerarySignals).toEqual([controller.signal]);

    controller.abort(reason);

    await expect(drawing).rejects.toBe(reason);
    expect(fake.flyToCalls).toEqual([]);
    expect(fake.layers).toEqual([]);
  });

  test("a call aborted while it waits on the style frames nothing once that style loads", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    const controller = new AbortController();
    const reason = new Error("the reader moved on");

    const drawing = map.setItinerary("itin-1", { fit: true, signal: controller.signal });
    await flushMicrotasks();
    controller.abort(reason);
    await expect(drawing).rejects.toBe(reason);

    fake.finishStyle();
    await flushMicrotasks();
    expect(fake.flyToCalls).toEqual([]);
    expect(layerIds(fake)).toEqual([]);
  });

  test("an itinerary read the client fails rejects the call, with nothing drawn and nothing framed", async () => {
    const { client, fake, map } = build();
    await map.setItinerary(heldSpecification);
    const failure = new Error("itinerary: 503");
    client.studio.itineraries.getItinerary = async () => {
      throw failure;
    };

    await expect(map.setItinerary("B", { fit: true })).rejects.toBe(failure);

    expect(layerIds(fake)).toEqual(["held-line"]);
    expect(fake.flyToCalls).toEqual([]);
  });

  test("an itinerary whose segments hold no geometry yet is drawn, and frames nothing", async () => {
    const { fake, map } = build({ itineraryGeometries: { blank: null } });

    await expect(map.setItinerary("blank", { fit: true })).resolves.toEqual({ drawn: true });

    expect(layerIds(fake)).toContain("itinerary-line");
    expect(fake.flyToCalls).toEqual([]);
  });

  test("an itinerary's specification in hand states no bounds, so fit with one is refused by name and the slot stays as it was", async () => {
    const { calls, fake, map } = build();
    await map.setItinerary(heldSpecification);
    const other = specification("other", [{ id: "other-line", sourceLayer: "others" }]);

    const refused = map.setItinerary(other, { fit: true });

    await expect(refused).rejects.toBeInstanceOf(MountayaElementsError);
    await expect(refused).rejects.toThrow(
      "setItinerary: fit frames an itinerary named by its id, whose geometry the map reads " +
        "through its client, and an itinerary's specification states no bounds.",
    );
    expect(calls).toEqual([]);
    expect(layerIds(fake)).toEqual(["held-line"]);
    expect(fake.flyToCalls).toEqual([]);

    // With fit left out or off, the specification is drawn as it is handed over.
    await expect(map.setItinerary(other, { fit: false })).resolves.toEqual({ drawn: true });
    expect(layerIds(fake)).toEqual(["other-line"]);
  });

  test("a clear draws nothing to frame, whatever fit says", async () => {
    const { calls, fake, map } = build();
    await map.setItinerary(heldSpecification);

    await expect(map.setItinerary(null, { fit: true })).resolves.toEqual({ drawn: false });

    expect(calls).toEqual([]);
    expect(layerIds(fake)).toEqual([]);
    expect(fake.flyToCalls).toEqual([]);
  });

  test("fit options the camera cannot frame with are refused by name, before anything is read or drawn", async () => {
    const { calls, fake, map } = build();

    for (const [fit, quoted] of [
      [{ maxZoom: Number.NaN }, "setItinerary({ fit }): maxZoom is NaN"],
      [{ duration: -1 }, "setItinerary({ fit }): duration is -1"],
      [{ padding: Number.NaN }, "setItinerary({ fit }): padding is NaN"],
    ] as const) {
      const refused = map.setItinerary("itin-1", { fit });
      await expect(refused).rejects.toBeInstanceOf(MountayaElementsError);
      await expect(refused).rejects.toThrow(quoted);
    }

    expect(calls).toEqual([]);
    expect(fake.layers).toEqual([]);
    expect(fake.flyToCalls).toEqual([]);
  });

  test("a fit stated as null is refused by name, as options the camera cannot frame with are", async () => {
    const { calls, map } = build();

    const refused = map.setItinerary("itin-1", { fit: null as never });

    await expect(refused).rejects.toBeInstanceOf(MountayaElementsError);
    await expect(refused).rejects.toThrow("setItinerary({ fit }): fit is null");
    expect(calls).toEqual([]);
  });

  test("a base-map switch replays the itinerary and leaves the camera where the reader moved it", async () => {
    const { fake, map } = build();
    await map.setItinerary("itin-1", { fit: true });
    expect(fake.flyToCalls).toHaveLength(1);

    await map.setStyle("https://example.test/custom.json");

    expect(layerIds(fake)).toContain("itinerary-line");
    expect(fake.flyToCalls).toHaveLength(1);
  });

  test("a destroyed map reads nothing and frames nothing", async () => {
    const { calls, fake, map } = build();
    map.destroy();

    await expect(map.setItinerary("itin-1", { fit: true })).resolves.toEqual({ drawn: false });
    await expect(map.setItinerary(heldSpecification, { fit: true })).resolves.toEqual({
      drawn: false,
    });

    expect(calls).toEqual([]);
    expect(fake.flyToCalls).toEqual([]);
  });
});

describe("a gesture another listener took", () => {
  /** A MapLibre mouse event, with the flag `preventDefault` raises on the real one. */
  const mouseEvent = () => {
    let prevented = false;

    return {
      get defaultPrevented() {
        return prevented;
      },
      lngLat: { lat: 45.83, lng: 6.86 },
      point: { x: 1, y: 2 },
      preventDefault: () => {
        prevented = true;
      },
    };
  };

  /** Takes every event of one type, from a listener attached after the façade's own. */
  const take = (map: Facade, type: "click" | "contextmenu") =>
    map.events.on(type, (event: { preventDefault: () => void }) => {
      event.preventDefault();
    });

  test("a click an edit engine took reaches no click listener and asks no hit-test", async () => {
    // MapLibre calls every listener of an event whatever one of them prevents, and the façade's
    // own is attached first, as the map is built: it reads the flag once every listener has run.
    const { fake, map } = build();
    await map.setItinerary("itin-1");
    fake.rendered = [{ layer: { id: "itinerary-line" }, properties: {} }];
    const clicks = vi.fn();
    const features = vi.fn();
    map.on("click", clicks);
    map.on("featureclick", features);
    const release = take(map, "click");

    fake.fire("click", mouseEvent());
    await flushMicrotasks();

    expect(clicks).not.toHaveBeenCalled();
    expect(features).not.toHaveBeenCalled();
    expect(fake.queryCount).toBe(0);

    // The same click with nobody taking it reaches both.
    release();
    fake.fire("click", mouseEvent());
    await flushMicrotasks();

    expect(clicks).toHaveBeenCalledWith({ lngLat: [6.86, 45.83], point: [1, 2] });
    expect(features).toHaveBeenCalledOnce();
  });

  test("a right-click an edit engine took reaches no contextmenu listener", async () => {
    const { fake, map } = build();
    const menus = vi.fn();
    map.on("contextmenu", menus);
    const release = take(map, "contextmenu");

    fake.fire("contextmenu", mouseEvent());
    await flushMicrotasks();
    expect(menus).not.toHaveBeenCalled();

    release();
    fake.fire("contextmenu", mouseEvent());
    await flushMicrotasks();
    expect(menus).toHaveBeenCalledWith({ lngLat: [6.86, 45.83], point: [1, 2] });
  });

  test("a click that lands as the map is destroyed is told to nobody", async () => {
    const { fake, map } = build();
    const clicks = vi.fn();
    map.on("click", clicks);

    fake.fire("click", mouseEvent());
    map.destroy();
    await flushMicrotasks();

    expect(clicks).not.toHaveBeenCalled();
  });
});

/** paintOf reads one paint property off a layer the stand-in holds. */
const paintOf = (fake: FakeMap, layerId: string, property: string): unknown =>
  (fake.getLayer(layerId) as { paint?: Record<string, unknown> } | undefined)?.paint?.[property];

const pointFeature: GeoJSON.Feature = {
  geometry: { coordinates: [6.86, 45.83], type: "Point" },
  properties: {},
  type: "Feature",
};

describe("a colour given to a slot already drawn", () => {
  test("recolours a drawn preview on the spot, rebuilding neither its source nor its layers", () => {
    const { fake, map } = build();

    map.setPreview(line);
    map.editPreview({ color: "#ff0000" });

    expect(paintOf(fake, "mountaya-preview-line", "line-color")).toBe("#ff0000");
    expect(fake.addSourceCalls).toEqual(["mountaya-preview"]);
    expect(fake.addLayerCalls).toEqual(["mountaya-preview-casing", "mountaya-preview-line"]);
  });

  test("recolours a drawn emphasis when it is set again in another colour", () => {
    // What `useSegmentEmphasis` does as its `color` changes over one leg.
    const { fake, map } = build();

    map.setEmphasis(lineFeature, { color: "#111111" });
    map.setEmphasis(lineFeature, { color: "#222222" });

    expect(paintOf(fake, "mountaya-emphasis-line", "line-color")).toBe("#222222");
  });

  test("recolours a drawn highlight, its line and its point alike", () => {
    const { fake, map } = build();

    map.setHighlight(pointFeature);
    map.editHighlight({ color: "#00ff00" });

    expect(paintOf(fake, "mountaya-highlight-line", "line-color")).toBe("#00ff00");
    expect(paintOf(fake, "mountaya-highlight-point", "circle-color")).toBe("#00ff00");
  });

  test("leaves the paint alone when the colour did not change", () => {
    const { fake, map } = build();
    const setPaintProperty = vi.spyOn(fake, "setPaintProperty");

    map.setPreview(line, { color: "#ff0000" });
    map.editPreview({ geometry: { ...line } });

    expect(setPaintProperty).not.toHaveBeenCalled();
  });

  test("keeps the new colour across a base-map switch", async () => {
    const { fake, map } = build();

    map.setPreview(line);
    map.editPreview({ color: "#ff0000" });
    await map.setTerrain("satellite");

    expect(paintOf(fake, "mountaya-preview-line", "line-color")).toBe("#ff0000");
  });
});

describe("a geometry slot asked for while the style cannot take it", () => {
  test("a preview, a highlight and an emphasis asked for before the first style loads are drawn once it has", () => {
    // The state a map is in for the tick its constructor returns in. MapLibre refuses a source
    // or a layer there with "Style is not done loading.".
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    fake.checksLoaded = true;

    expect(() => {
      map.setPreview(line);
      map.editPreview({ color: "#ff0000" });
      map.setHighlight(lineFeature);
      map.editHighlight({ color: "#00ff00" });
      map.setEmphasis(lineFeature);
    }).not.toThrow();
    expect(fake.layers).toEqual([]);

    fake.finishStyle();

    expect(layerIds(fake)).toEqual(
      expect.arrayContaining([
        "mountaya-preview-line",
        "mountaya-highlight-line",
        "mountaya-emphasis-line",
      ]),
    );
    expect(paintOf(fake, "mountaya-preview-line", "line-color")).toBe("#ff0000");
    expect(paintOf(fake, "mountaya-highlight-line", "line-color")).toBe("#00ff00");
  });

  test("one cleared before the style loads is never drawn", () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    fake.checksLoaded = true;

    map.setPreview(line);
    map.clearPreview();
    map.setHighlight(lineFeature);
    map.setHighlight(null);
    fake.finishStyle();

    expect(fake.layers).toEqual([]);
    expect(fake.sources.size).toBe(0);
  });

  test("one asked for while a base-map switch loads waits for the incoming style", async () => {
    const { fake, map } = build();
    fake.checksLoaded = true;

    const switching = map.setStyle("https://example.test/custom.json");
    expect(() => map.setPreview(line)).not.toThrow();
    // Nothing of the preview is written to the style being replaced: the one source it holds is
    // the switch's own, which the document asked for takes off.
    expect(fake.addSourceCalls).toEqual(["mountaya-swap"]);
    await switching;

    expect(fake.addSourceCalls).toEqual(["mountaya-swap", "mountaya-preview"]);
    expect(layerIds(fake)).toEqual(["mountaya-preview-casing", "mountaya-preview-line"]);
  });
});

describe("a tile slot whose turn to draw comes as a base-map switch begins", () => {
  test("set in the same step as the switch, waits for the style that arrives", async () => {
    const { fake, map } = build();
    fake.checksLoaded = true;

    const drawing = map.setSpecification("held", heldSpecification);
    const switching = map.setStyle("https://example.test/custom.json");

    await expect(Promise.all([drawing, switching])).resolves.toBeDefined();
    expect(layerIds(fake)).toEqual(["held-line"]);
  });

  test("asked for while the first base map waits on the style the map was built with, is drawn on the base map", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build({ style: undefined });
    fake.checksLoaded = true;
    await map.loadLayers();
    await flushMicrotasks();

    // The base map and the itinerary both wait on the first style, and the base map goes first.
    const drawing = map.setItinerary(heldSpecification);
    fake.finishStyle();

    await expect(drawing).resolves.toEqual({ drawn: true });
    expect(map.getTerrain()).toBe("outdoors");
    expect(layerIds(fake)).toEqual(["held-line"]);
  });
});

describe("a highlight", () => {
  test("draws a point feature, which is what a place from a search is", () => {
    const { fake, map } = build();

    map.setHighlight(pointFeature, { color: "#f59f00" });

    const point = fake.getLayer("mountaya-highlight-point") as
      | { filter?: unknown; paint?: Record<string, unknown>; source?: string; type?: string }
      | undefined;
    expect(point?.type).toBe("circle");
    expect(point?.source).toBe("mountaya-highlight");
    expect(point?.paint?.["circle-color"]).toBe("#f59f00");
    // The circle is kept to the points: over a line it would dot every vertex.
    expect(point?.filter).toEqual(["in", ["geometry-type"], ["literal", ["Point", "MultiPoint"]]]);
  });

  test("still draws a line and an area as a cased line, with the point layer over them", () => {
    const { fake, map } = build();

    map.setHighlight(lineFeature);

    expect(layerIds(fake)).toEqual([
      "mountaya-highlight-casing",
      "mountaya-highlight-line",
      "mountaya-highlight-point",
    ]);
  });

  test("leaves a preview and an emphasis as lines, which is what they are stated to draw", () => {
    const { fake, map } = build();

    map.setPreview(line);
    map.setEmphasis(lineFeature);

    expect(layerIds(fake).filter((id) => id.endsWith("-point"))).toEqual([]);
  });

  test("editHighlight changes the feature and keeps the colour, and the other way round", () => {
    const { fake, map } = build();
    map.setHighlight(lineFeature, { color: "#123456" });

    map.editHighlight({ feature: pointFeature });
    const source = fake.sources.get("mountaya-highlight") as { data: GeoJSON.FeatureCollection };

    expect(source.data.features[0]?.geometry).toEqual(pointFeature.geometry);
    expect(paintOf(fake, "mountaya-highlight-line", "line-color")).toBe("#123456");

    map.editHighlight({ color: "#654321" });
    expect(source.data.features[0]?.geometry).toEqual(pointFeature.geometry);
    expect(paintOf(fake, "mountaya-highlight-point", "circle-color")).toBe("#654321");
  });
});

describe("a base-map switch whose style never arrives", () => {
  test("is not the terrain the map is on, is heard on error, and can be asked for again", async () => {
    const { fake, map } = build();
    await map.setTerrain("outdoors");
    const errors = vi.fn();
    map.on("error", errors);
    fake.failingStyles = 1;

    await map.setTerrain("satellite");

    // The style on the map is still the one that was there, and the map says so.
    expect(map.getTerrain()).toBe("outdoors");
    expect(errors).toHaveBeenCalledOnce();

    await map.setTerrain("satellite");

    expect(fake.setStyleCalls).toEqual([
      "https://tiles.mountaya.com/outdoors.json",
      "https://tiles.mountaya.com/satellite.json",
      "https://tiles.mountaya.com/satellite.json",
    ]);
    expect(map.getTerrain()).toBe("satellite");
  });

  test("a first base map that failed is asked for again, by slug and by null", async () => {
    const { fake, map } = build({ style: undefined });
    fake.failingStyles = 1;
    await map.loadLayers();
    await flushMicrotasks();

    expect(map.getTerrain()).toBeNull();

    await map.setTerrain(null);

    expect(fake.setStyleCalls).toEqual([
      "https://tiles.mountaya.com/outdoors.json",
      "https://tiles.mountaya.com/outdoors.json",
    ]);
    expect(map.getTerrain()).toBe("outdoors");
  });

  test("a style of the host's own that never arrives leaves the terrain still shown as the answer", async () => {
    const { fake, map } = build();
    await map.setTerrain("outdoors");
    fake.failingStyles = 1;

    await map.setStyle("https://example.test/unreachable.json");

    expect(map.getTerrain()).toBe("outdoors");
  });

  test("a style MapLibre refuses outright leaves the terrain still shown as the answer", async () => {
    const { fake, map } = build();
    await map.setTerrain("outdoors");
    const refused = new Error("Unimplemented type: 9");
    fake.setStyle = () => {
      throw refused;
    };

    await expect(map.setTerrain("satellite")).rejects.toBe(refused);

    expect(map.getTerrain()).toBe("outdoors");
  });

  test("leaves the registry describing the style that stayed: features are found and layers still rank", async () => {
    const { fake, map } = build();
    await map.setItinerary("itin-1");
    map.addLayer({ id: "corridor", source: "own", type: "line" } as never, LayerRank.POI);
    fake.failingStyles = 1;

    await map.setTerrain("satellite");

    fake.rendered = [
      { layer: { id: "itinerary-line" }, properties: {} },
      { layer: { id: "corridor" }, properties: {} },
    ];
    expect(map.featuresAt([1, 2])).toHaveLength(2);
    expect(map.itinerariesAt([1, 2])).toHaveLength(1);
    expect(map.poisAt([1, 2])).toHaveLength(1);

    // A layer mounted afterwards still finds the itinerary above it.
    await map.setOverlaySpecification(overlay as never);
    const ids = layerIds(fake);
    expect(ids.indexOf("slope-fill")).toBeLessThan(ids.indexOf("itinerary-line"));

    map.clearItinerary();
    expect(layerIds(fake)).not.toContain("itinerary-line");
  });

  test("after a style MapLibre refuses outright, a clear still removes what is drawn", async () => {
    const { fake, map } = build();
    await map.setItinerary("itin-1");
    const setStyle = fake.setStyle.bind(fake);
    fake.setStyle = () => {
      throw new Error("Unimplemented type: 9");
    };

    await expect(map.setStyle("https://example.test/broken.json")).rejects.toThrow();
    fake.setStyle = setStyle;
    map.clearItinerary();

    expect(fake.layers).toEqual([]);
    expect(fake.sources.size).toBe(0);
  });

  test("takes off the style that stayed what a slot stopped asking for while the switch was on its way", async () => {
    const { fake, map } = build();
    await map.setItinerary("itin-1");
    await map.setSpecification("held", heldSpecification);
    fake.failingStyles = 1;

    const switching = map.setStyle("https://example.test/unreachable.json");
    map.clearItinerary();
    const replacing = map.setSpecification(
      "held",
      specification("other", [{ id: "other-line", sourceLayer: "others" }]),
    );
    await Promise.all([switching, replacing]);

    expect(layerIds(fake)).toEqual(["other-line"]);
    expect([...fake.sources.keys()]).toEqual(["other"]);
  });

  test("begun as another switch arrives, leaves the terrain that arrived as the answer, with its content replayed", async () => {
    const { fake, map } = build();
    await map.setItinerary("itin-1");
    let failing: Promise<void> | undefined;
    const off = map.on("styleload", () => {
      // A second switch asked for from inside the first one's arrival, before the first has
      // replayed anything, and for a style that never comes.
      off();
      fake.failingStyles = 1;
      failing = map.setStyle("https://example.test/unreachable.json");
    });

    await map.setTerrain("outdoors");
    await failing;

    expect(map.getTerrain()).toBe("outdoors");
    expect(layerIds(fake)).toContain("itinerary-line");
  });

  test("a later switch that arrives still replays, and its terrain is the answer", async () => {
    const { fake, map } = build();
    await map.setItinerary("itin-1");
    fake.failingStyles = 1;
    await map.setTerrain("satellite");

    await map.setTerrain("satellite");

    expect(layerIds(fake)).toContain("itinerary-line");
    expect(map.getTerrain()).toBe("satellite");
  });

  test("a style that arrives after its switch was given up on is the terrain the map is on, with its content replayed and a way back", async () => {
    const { fake, map } = build();
    await map.setTerrain("outdoors");
    await map.setItinerary("itin-1");
    fake.holdsStyles = true;

    const switching = map.setTerrain("satellite");
    await flushMicrotasks();
    // A tile of the style still shown fails and the map settles, well before the document lands.
    fake.failStyle();
    await switching;

    expect(map.getTerrain()).toBe("outdoors");
    expect(layerIds(fake)).toContain("itinerary-line");
    const styles = vi.fn();
    map.on("styleload", styles);

    fake.deliverStyle();
    await flushMicrotasks();

    // The document wiped what was drawn as it landed, and the map drew it again.
    expect(styles).toHaveBeenCalledOnce();
    expect(map.getTerrain()).toBe("satellite");
    expect(layerIds(fake)).toEqual([
      "itinerary-line",
      "itinerary-line__road-access-stripe",
      "itinerary-point",
      "itinerary-line__road-access-icon",
    ]);
    fake.rendered = [{ layer: { id: "itinerary-line" }, properties: {} }];
    expect(map.itinerariesAt([1, 2])).toHaveLength(1);

    fake.holdsStyles = false;
    await map.setTerrain("outdoors");

    expect(fake.setStyleCalls).toEqual([
      "https://tiles.mountaya.com/outdoors.json",
      "https://tiles.mountaya.com/satellite.json",
      "https://tiles.mountaya.com/outdoors.json",
    ]);
    expect(map.getTerrain()).toBe("outdoors");
  });

  test("a press of the terrain still shown, after a switch was given up on, asks MapLibre for it again, so the slow document is dropped and the later request stands", async () => {
    const { fake, map } = build();
    await map.setTerrain("outdoors");
    await map.setItinerary("itin-1");
    fake.holdsStyles = true;

    const switching = map.setTerrain("satellite");
    await flushMicrotasks();
    fake.failStyle();
    await switching;
    expect(map.getTerrain()).toBe("outdoors");

    // The reader goes back to the terrain they still see. MapLibre drops a document still on its
    // way as it is asked for another, so asking is what keeps the slow one off the map.
    const pressing = map.setTerrain("outdoors");
    await flushMicrotasks();
    expect(fake.setStyleCalls).toEqual([
      "https://tiles.mountaya.com/outdoors.json",
      "https://tiles.mountaya.com/satellite.json",
      "https://tiles.mountaya.com/outdoors.json",
    ]);

    fake.deliverStyle();
    await pressing;

    expect(map.getTerrain()).toBe("outdoors");
    expect(layerIds(fake)).toEqual([
      "itinerary-line",
      "itinerary-line__road-access-stripe",
      "itinerary-point",
      "itinerary-line__road-access-icon",
    ]);
  });

  test("a press of the terrain shown, with no switch given up on, asks MapLibre nothing", async () => {
    const { fake, map } = build();
    await map.setTerrain("outdoors");

    await map.setTerrain("outdoors");

    expect(fake.setStyleCalls).toEqual(["https://tiles.mountaya.com/outdoors.json"]);
  });

  test("runs no hook again for a slot that stayed drawn, and runs the hook of one asked for meanwhile once", async () => {
    const { fake, map } = build();
    const stayed = vi.fn();
    const asked = vi.fn();
    await map.setSpecification("held", heldSpecification, { onMounted: stayed });
    expect(stayed).toHaveBeenCalledTimes(1);
    fake.holdsStyles = true;

    const switching = map.setStyle("https://example.test/unreachable.json");
    await flushMicrotasks();
    const other = specification("other", [{ id: "other-line", sourceLayer: "others" }]);
    const mounting = map.setSpecification("other", other, { onMounted: asked });
    await flushMicrotasks();
    fake.failStyle();
    await Promise.all([switching, mounting]);

    // No swap happened: the slot that was drawn is as it was, and nothing replayed it.
    expect(stayed).toHaveBeenCalledTimes(1);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(layerIds(fake).sort()).toEqual(["held-line", "other-line"]);
  });

  test("a tile slot set again while the switch was on its way stays drawn on the style that stayed, with its hook run for that mount alone", async () => {
    const { fake, map } = build();
    const onMounted = vi.fn();
    await map.setSpecification("held", heldSpecification);
    fake.holdsStyles = true;
    const switching = map.setStyle("https://example.test/unreachable.json");
    await flushMicrotasks();

    await map.setSpecification("held", heldSpecification, { onMounted });
    fake.failStyle();
    await switching;

    expect(layerIds(fake)).toEqual(["held-line"]);
    expect(onMounted).toHaveBeenCalledTimes(1);
  });

  test("a preview changed while the switch was on its way is drawn as it was last asked for, on the style that stayed", async () => {
    const { fake, map } = build();
    map.setPreview(line);
    fake.holdsStyles = true;
    const switching = map.setStyle("https://example.test/unreachable.json");
    await flushMicrotasks();
    const moved: GeoJSON.LineString = {
      coordinates: [
        [6.9, 45.9],
        [7, 46],
      ],
      type: "LineString",
    };

    map.setPreview(moved);
    fake.failStyle();
    await switching;

    expect(layerIds(fake)).toEqual(["mountaya-preview-casing", "mountaya-preview-line"]);
    const source = fake.sources.get("mountaya-preview") as { data: GeoJSON.FeatureCollection };
    expect(source.data.features[0]?.geometry).toBe(moved);
  });

  test("a preview changed while the switch was on its way is written in place on the style still shown: no layer is added again", async () => {
    const { fake, map } = build();
    map.setPreview(line);
    const layers = [...fake.addLayerCalls];
    fake.holdsStyles = true;
    const switching = map.setStyle("https://example.test/unreachable.json");
    await flushMicrotasks();

    map.setPreview({
      coordinates: [
        [6.9, 45.9],
        [7, 46],
      ],
      type: "LineString",
    });
    fake.failStyle();
    await switching;

    expect(fake.addLayerCalls).toEqual(layers);
  });

  test("a Data API result restyled while a switch fetches its document is written onto its source: no layer is rebuilt", async () => {
    const { fake, map } = build();
    const { id } = await map.addSuggestions({ distance: 12_000 } as never);
    const layers = [...fake.addLayerCalls];
    const source = fake.sources.get(`mountaya-${id}`) as { data: GeoJSON.FeatureCollection };
    fake.holdsStyles = true;
    const switching = map.setStyle("https://example.test/unreachable.json");
    await flushMicrotasks();

    await map.editSuggestions(id, {}, { chosen: 1 });

    // The style before the switch still stands, and the restyle is a write of its source's data.
    expect(fake.addLayerCalls).toEqual(layers);
    expect(source.data.features.map((feature) => feature.properties?.chosen)).toEqual([
      false,
      true,
    ]);

    fake.failStyle();
    await switching;
    expect(fake.addLayerCalls).toEqual(layers);
  });

  test("a slot mounted while a document is fetched is drawn again as the document lands", async () => {
    const { fake, map } = build();
    const onMounted = vi.fn();
    fake.holdsStyles = true;

    const switching = map.setStyle("https://example.test/slow.json");
    await flushMicrotasks();
    // The style before the swap is still whole while the document is fetched, and takes the mount.
    await map.setSpecification("held", heldSpecification, { onMounted });
    expect(layerIds(fake)).toEqual(["held-line"]);
    expect(onMounted).toHaveBeenCalledTimes(1);

    fake.deliverStyle();
    await switching;

    expect(layerIds(fake)).toEqual(["held-line"]);
    expect(onMounted).toHaveBeenCalledTimes(2);
  });

  test("a slot mounted while a document is fetched and the style still shown reports unloaded waits for the switch to end", async () => {
    const { fake, map } = build();
    fake.holdsStyles = true;
    // On a real canvas the style still shown reports unloaded whenever its tiles are in flight.
    let loading = false;
    const isStyleLoaded = fake.isStyleLoaded.bind(fake);
    fake.isStyleLoaded = () => !loading && isStyleLoaded();

    const switching = map.setStyle("https://example.test/slow.json");
    await flushMicrotasks();
    loading = true;
    const mounting = map.setSpecification("held", heldSpecification);
    await flushMicrotasks();
    expect(layerIds(fake)).toEqual([]);

    loading = false;
    fake.deliverStyle();
    await Promise.all([switching, mounting]);

    expect(layerIds(fake)).toEqual(["held-line"]);
  });

  test("a style a renderer refuses outright, before it drops the switch on its way, leaves that switch to land with its content replayed", async () => {
    // A guard, on a stand-in that delivers the earlier document after the refusal. MapLibre
    // 6.10 drops the earlier request on both of its roads out of setStyle before either can
    // throw, so on that renderer no document lands after a refusal.
    const { fake, map } = build();
    await map.setTerrain("outdoors");
    await map.setSpecification("held", heldSpecification);
    fake.holdsStyles = true;
    const earlier = map.setTerrain("satellite");
    await flushMicrotasks();

    const setStyle = fake.setStyle.bind(fake);
    fake.setStyle = () => {
      throw new Error("the renderer refused the style");
    };
    await expect(map.setStyle("https://example.test/refused.json")).rejects.toThrow(
      "the renderer refused the style",
    );
    fake.setStyle = setStyle;
    await earlier;
    expect(map.getTerrain()).toBe("outdoors");

    // The earlier document lands all the same, and is the base map from then on.
    fake.deliverStyle();
    await flushMicrotasks();

    expect(map.getTerrain()).toBe("satellite");
    expect(layerIds(fake)).toEqual(["held-line"]);
  });

  test("a slot cleared while a switch is on its way ends the visibility of its layers as it is cleared, whichever way the switch ends", async () => {
    for (const ending of ["arrives", "is given up on"] as const) {
      const { fake, map } = build();
      await map.setSpecification("held", heldSpecification);
      map.setLayerVisibility("held-line", false);
      fake.holdsStyles = true;
      const switching = map.setStyle("https://example.test/slow.json");
      await flushMicrotasks();
      const heard: boolean[] = [];
      map.on("displaychange", () => heard.push(map.isLayerVisible("held-line")));

      map.removeSpecification("held");

      // The clear's own event is the one that says the layer's visibility ended.
      expect(heard, ending).toEqual([true]);
      if (ending === "arrives") {
        fake.deliverStyle();
      } else {
        fake.failStyle();
      }
      await switching;
      await flushMicrotasks();

      expect(map.isLayerVisible("held-line"), ending).toBe(true);
      expect(heard, ending).toEqual([true]);
      expect(layerIds(fake), ending).toEqual([]);
    }
  });

  test("a slot cleared or replaced while a document is fetched comes off the style still shown in the same step", async () => {
    const { fake, map } = build();
    await map.setSpecification("held", heldSpecification);
    await map.setItinerary("itin-1");
    fake.holdsStyles = true;
    const switching = map.setStyle("https://example.test/slow.json");
    await flushMicrotasks();
    const other = specification("other", [{ id: "other-line", sourceLayer: "others" }]);

    // The style before the swap stays on the map until the document lands, and the reader is
    // looking at it: a clear and a replacement show there at once.
    map.removeSpecification("held");
    expect(layerIds(fake)).toEqual([
      "itinerary-line",
      "itinerary-line__road-access-stripe",
      "itinerary-point",
      "itinerary-line__road-access-icon",
    ]);
    await map.setItinerary(other);
    expect(layerIds(fake)).toEqual(["other-line"]);

    fake.deliverStyle();
    await switching;
    expect(layerIds(fake)).toEqual(["other-line"]);
  });

  test("a style of the host's own that arrives after its switch was given up on leaves no terrain as the answer", async () => {
    const { fake, map } = build();
    await map.setTerrain("outdoors");
    fake.holdsStyles = true;

    const switching = map.setStyle("https://example.test/slow.json");
    await flushMicrotasks();
    fake.failStyle();
    await switching;
    expect(map.getTerrain()).toBe("outdoors");

    fake.deliverStyle();
    await flushMicrotasks();

    expect(map.getTerrain()).toBeNull();
  });

  test("a style that arrives after a later switch began is that switch's, and the one given up on is forgotten", async () => {
    const { fake, map } = build();
    await map.setTerrain("outdoors");
    fake.holdsStyles = true;
    const first = map.setTerrain("satellite");
    await flushMicrotasks();
    fake.failStyle();
    await first;

    const second = map.setStyle("https://example.test/custom.json");
    await flushMicrotasks();
    fake.deliverStyle();
    await second;

    expect(map.getTerrain()).toBeNull();
  });

  test("a style set again as a lost context returns is not taken for the switch given up on", async () => {
    const { fake, map } = build();
    await map.setTerrain("outdoors");
    await map.setItinerary("itin-1");
    fake.holdsStyles = true;
    const switching = map.setTerrain("satellite");
    await flushMicrotasks();
    fake.failStyle();
    await switching;

    // MapLibre drops the document it was fetching with the context, and sets the style it had,
    // layers included, as the context returns.
    fake.loseContext();
    fake.restoreContext();
    fake.finishRestore();
    await flushMicrotasks();

    expect(map.getTerrain()).toBe("outdoors");
  });

  test("a first base map asked for before the map's own style has loaded waits for that style, and is not taken to have arrived with it", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build({ style: undefined });
    fake.holdsStyles = true;
    await map.loadLayers();
    await flushMicrotasks();

    // The style the map was built with loads first, and then the terrain's document fails.
    fake.finishStyle();
    await flushMicrotasks();
    fake.failStyle();
    await flushMicrotasks();

    expect(map.getTerrain()).toBeNull();

    fake.holdsStyles = false;
    await map.setTerrain(null);

    expect(fake.setStyleCalls).toEqual([
      "https://tiles.mountaya.com/outdoors.json",
      "https://tiles.mountaya.com/outdoors.json",
    ]);
    expect(map.getTerrain()).toBe("outdoors");
  });

  test("asks MapLibre for no base map until the style the map was built with has loaded", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build({ style: undefined, terrain: "satellite" });
    await map.loadLayers();
    await flushMicrotasks();

    // The answer is the terrain on its way from the moment the manifest names it.
    expect(map.getTerrain()).toBe("satellite");
    expect(fake.setStyleCalls).toEqual([]);

    fake.finishStyle();
    await flushMicrotasks();

    expect(fake.setStyleCalls).toEqual(["https://tiles.mountaya.com/satellite.json"]);
    expect(map.getTerrain()).toBe("satellite");
  });

  test("of the base maps asked for before the map's own style has loaded, the latest is the one asked of MapLibre", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();

    const first = map.setTerrain("satellite");
    await flushMicrotasks();
    const second = map.setStyle("https://example.test/custom.json");
    fake.finishStyle();
    await Promise.all([first, second]);

    expect(fake.setStyleCalls).toEqual(["https://example.test/custom.json"]);
    expect(map.getTerrain()).toBeNull();
  });

  test("a base map asked for while the style the map was built with fails to load is asked for all the same", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build({ style: "https://example.test/unreachable.json" });

    const switching = map.setTerrain("outdoors");
    await flushMicrotasks();
    expect(fake.setStyleCalls).toEqual([]);

    // MapLibre reports the style the map was built with as unreachable: no `style.load` follows.
    fake.fire("error", { error: new Error("style document: 503") });
    await switching;

    expect(fake.setStyleCalls).toEqual(["https://tiles.mountaya.com/outdoors.json"]);
    expect(map.getTerrain()).toBe("outdoors");
  });

  test("a style asked for after the style the map was built with failed to load is asked of MapLibre", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build({ style: "https://example.test/unreachable.json" });

    // The failure is heard while no switch waits on it, and MapLibre fires nothing more for a
    // style that never loaded.
    fake.fire("error", { error: new Error("style document: 503") });
    const switching = map.setStyle("https://example.test/fallback.json");
    await flushMicrotasks();

    expect(fake.setStyleCalls).toEqual(["https://example.test/fallback.json"]);
    await expect(switching).resolves.toBeUndefined();
  });

  test("a base map asked for from inside the map's own error handler, as its first style fails, is asked of MapLibre", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build({ style: "https://example.test/unreachable.json" });
    let recovering: Promise<void> | undefined;
    map.on("error", () => {
      recovering ??= map.setTerrain(null);
    });

    fake.fire("error", { error: new Error("style document: 503") });
    await flushMicrotasks();

    expect(fake.setStyleCalls).toEqual(["https://tiles.mountaya.com/outdoors.json"]);
    await expect(recovering).resolves.toBeUndefined();
    expect(map.getTerrain()).toBe("outdoors");
  });

  test("a map destroyed while a base map waits for its first style settles the call, and asks MapLibre for nothing", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();

    const switching = map.setTerrain("outdoors");
    await flushMicrotasks();
    map.destroy();

    await expect(switching).resolves.toBeUndefined();
    expect(fake.setStyleCalls).toEqual([]);
  });
});

describe("a zoom window", () => {
  test("raised above the current ceiling, and lowered under the current floor, applies both limits", () => {
    // MapLibre refuses a floor above the ceiling it holds, whatever ceiling the call goes on to set.
    const { fake, map } = build();

    map.setConstraints({ zoom: { max: 5, min: 2 } });
    expect(() => map.setConstraints({ zoom: { max: 12, min: 8 } })).not.toThrow();
    expect([fake.getMinZoom(), fake.getMaxZoom()]).toEqual([8, 12]);

    expect(() => map.setConstraints({ zoom: { max: 3, min: 1 } })).not.toThrow();
    expect([fake.getMinZoom(), fake.getMaxZoom()]).toEqual([1, 3]);
  });

  test("keeps the limit a call leaves out", () => {
    const { fake, map } = build();

    map.setConstraints({ zoom: { max: 12, min: 8 } });
    map.setConstraints({ zoom: { min: 10 } });
    map.setConstraints({ zoom: { max: undefined } });

    expect([fake.getMinZoom(), fake.getMaxZoom()]).toEqual([10, 12]);
  });

  test("is released by null: each limit goes back to the one a map is built with when it is given none", () => {
    const { fake, map } = build();
    map.setConstraints({ zoom: { max: 12, min: 8 } });

    map.setConstraints({ zoom: { max: null } });
    expect([fake.getMinZoom(), fake.getMaxZoom()]).toEqual([8, MAPLIBRE_MAX_ZOOM]);

    map.setConstraints({ zoom: { min: null } });
    expect([fake.getMinZoom(), fake.getMaxZoom()]).toEqual([MAPLIBRE_MIN_ZOOM, MAPLIBRE_MAX_ZOOM]);

    map.setConstraints({ zoom: { max: 5, min: 2 } });
    map.setConstraints({ zoom: { max: null, min: null } });
    expect([fake.getMinZoom(), fake.getMaxZoom()]).toEqual([MAPLIBRE_MIN_ZOOM, MAPLIBRE_MAX_ZOOM]);
  });

  test("a window the map cannot hold is refused by name, and applies nothing", () => {
    const { fake, map } = build();
    map.setConstraints({ zoom: { max: 12, min: 8 } });

    for (const [zoom, quoted] of [
      [{ max: 5, min: 9 }, "setConstraints: zoom.min is 9, above zoom.max, which is 5"],
      [{ min: 13 }, "setConstraints: zoom.min is 13, above the ceiling of 12 the map holds"],
      [{ max: 7 }, "setConstraints: zoom.max is 7, under the floor of 8 the map holds"],
      [{ min: Number.NaN }, "setConstraints: zoom.min is NaN"],
    ] as const) {
      expect(() => map.setConstraints({ maxBounds: null, zoom })).toThrow(MountayaElementsError);
      expect(() => map.setConstraints({ maxBounds: null, zoom })).toThrow(quoted);
    }

    expect([fake.getMinZoom(), fake.getMaxZoom()]).toEqual([8, 12]);
    expect(fake.maxBoundsCalls).toEqual([]);
  });

  test("is answered by getZoomLimits, as the renderer holds it", () => {
    const { map } = build();

    map.setConstraints({ zoom: { max: 12, min: 8 } });

    expect(map.getZoomLimits()).toEqual({ max: 12, min: 8 });
  });

  test("that moves is told once, with the window it leaves, and one that stays is told to nobody", () => {
    // What a zoom button gated on the limits follows: a window that moves with the camera standing
    // still moves no camera, so `move` cannot tell it.
    const { map } = build();
    const told: { max: number; min: number }[] = [];
    map.on("zoomlimitschange", (window) => told.push(window));

    map.setConstraints({ zoom: { max: 12, min: 8 } });
    map.setConstraints({ zoom: { max: 12, min: 8 } });
    map.setConstraints({ maxBounds: null });
    map.setConstraints({ zoom: { max: 14 } });

    expect(told).toEqual([
      { max: 12, min: 8 },
      { max: 14, min: 8 },
    ]);
  });

  test("refused tells nobody", () => {
    const { map } = build();
    map.setConstraints({ zoom: { max: 12, min: 8 } });
    const told = vi.fn();
    map.on("zoomlimitschange", told);

    expect(() => map.setConstraints({ zoom: { min: 13 } })).toThrow(MountayaElementsError);

    expect(told).not.toHaveBeenCalled();
  });

  test("stated at construction is what the map is built with, above MapLibre's default ceiling too", () => {
    const { fake } = build({ constraints: { zoom: { max: 24, min: 23 } } });

    expect(fake.options.minZoom).toBe(23);
    expect(fake.options.maxZoom).toBe(24);
  });

  test("names no zoom limit the constructor was not given", () => {
    const { fake } = build({ constraints: { zoom: { min: 4 } } });

    expect(fake.options.minZoom).toBe(4);
    expect("maxZoom" in fake.options).toBe(false);
    expect("minZoom" in build().fake.options).toBe(false);
  });

  test("the constructor refuses a window the map cannot hold, before a map is built", () => {
    for (const [zoom, quoted] of [
      [{ min: 23 }, "new MountayaMap({ constraints }): zoom.min is 23, above the ceiling of 22"],
      [{ max: 4, min: 6 }, "new MountayaMap({ constraints }): zoom.min is 6, above zoom.max"],
      [{ max: Number.NaN }, "new MountayaMap({ constraints }): zoom.max is NaN"],
    ] as const) {
      expect(() => build({ constraints: { zoom } })).toThrow(MountayaElementsError);
      expect(() => build({ constraints: { zoom } })).toThrow(quoted);
    }

    expect(built).toEqual([]);
  });

  test("a floor above MapLibre's default ceiling stands beside a ceiling the caller's MapLibre options state", () => {
    const { fake } = build({ constraints: { zoom: { min: 23 } }, maplibre: { maxZoom: 24 } });

    expect(fake.options.minZoom).toBe(23);
    expect(fake.options.maxZoom).toBe(24);
  });
});

describe("an edit of a Data API result", () => {
  const sourceOf = (fake: FakeMap, id: string) =>
    fake.sources.get(`mountaya-${id}`) as { data: GeoJSON.FeatureCollection };

  test("whose query answers after a later set draws nothing over it", async () => {
    const { fake, map, releaseQueries } = build({ holdQueries: true });
    const setting = map.setPointsOfInterest({ categories: ["WATER"] } as never);
    await Promise.resolve();
    releaseQueries();
    await setting;

    const editing = map.editPointsOfInterest({ categories: ["SHELTER"] } as never);
    await Promise.resolve();
    // A result in hand runs no query, so nothing cancels the edit: only its request can.
    const later = { count: 1, pois: [{ category: "PEAK", name: "Later", point: [7, 46] }] };
    await map.setPointsOfInterest(later as never);
    releaseQueries();
    await editing;

    expect(sourceOf(fake, "analysis:pois").data.features[0]?.properties?.name).toBe("Later");
    // The later set is also what the map holds: an edit with nothing to change answers it.
    await expect(map.editPointsOfInterest({})).resolves.toBe(later);
  });

  test("keeps a restyle made while its query was out", async () => {
    const { fake, map, releaseQueries } = build({ holdQueries: true });
    const adding = map.addSuggestions({ distance: 12_000 } as never);
    await Promise.resolve();
    releaseQueries();
    const { id } = await adding;

    const editing = map.editSuggestions(id, { distance: 15_000 });
    await Promise.resolve();
    await map.editSuggestions(id, {}, { chosen: 1 });
    releaseQueries();
    await editing;

    // The second candidate is still the chosen one once the re-run query is drawn.
    expect(sourceOf(fake, id).data.features.map((feature) => feature.properties?.chosen)).toEqual([
      false,
      true,
    ]);
  });

  test("with nothing to change redraws on the live source: no source and no layer is rebuilt", async () => {
    const { fake, map } = build();
    const { id } = await map.addSuggestions({ distance: 12_000 } as never);
    const sources = [...fake.addSourceCalls];
    const layers = [...fake.addLayerCalls];
    const removeLayer = vi.spyOn(fake, "removeLayer");
    const source = sourceOf(fake, id);
    const setData = vi.spyOn(source as never as { setData: () => void }, "setData");

    await map.editSuggestions(id, {}, { chosen: 1 });

    expect(fake.addSourceCalls).toEqual(sources);
    expect(fake.addLayerCalls).toEqual(layers);
    expect(removeLayer).not.toHaveBeenCalled();
    // One write of the new collection, and it is the one drawn.
    expect(setData).toHaveBeenCalledTimes(1);
    expect(source.data.features.map((feature) => feature.properties?.chosen)).toEqual([
      false,
      true,
    ]);
  });

  test("named by the id of another kind is refused, and runs no query of that other kind", async () => {
    const { dataCalls, map } = build();
    const { id } = await map.addIsochrones({
      activity: "HIKING_AND_TRAIL",
      locations: [[6.86, 45.83]],
      range: [900],
      rangeType: "TIME",
    });
    dataCalls.length = 0;

    // An isochrone set is no directions result: the edit would otherwise re-run isochrones with
    // a directions patch merged in, and resolve their answer as if it were routes.
    const edited = map.editDirections(id, { avoid: [] });

    await expect(edited).rejects.toBeInstanceOf(MountayaElementsNotFoundError);
    await expect(edited).rejects.toThrow(
      `No directions analysis is drawn under "${id}": it holds an isochrones one. Edit it ` +
        "with the method of its own kind.",
    );
    expect(dataCalls).toEqual([]);
  });

  test("drawn from a result holds no input: a patch is refused by name, and asks nothing", async () => {
    const { dataCalls, map } = build();
    const { id } = await map.addIsochrones(isochronesResult as never);

    const edited = map.editIsochrones(id, { range: [1800] });

    await expect(edited).rejects.toBeInstanceOf(MountayaElementsError);
    await expect(edited).rejects.toThrow(
      `The analysis drawn under "${id}" was drawn from a result, so it holds no input to merge ` +
        "a patch onto. Remove it and add the query with its whole input, or pass an empty " +
        "patch to restyle it.",
    );
    expect(dataCalls).toEqual([]);

    // Restyling needs no input, and still works.
    await expect(map.editIsochrones(id, {})).resolves.toBe(isochronesResult);
  });

  describe("a member stated as undefined", () => {
    const isochronesInput = {
      activity: "HIKING_AND_TRAIL",
      locations: [[6.86, 45.83]],
      range: [900],
      rangeType: "TIME",
    } as const;

    test("in a patch that states nothing else, leaves the query as it is: the edit restyles and asks nothing", async () => {
      const { dataCalls, map } = build();
      const { id, result } = await map.addIsochrones(isochronesInput as never);
      dataCalls.length = 0;

      await expect(map.editIsochrones(id, { range: undefined })).resolves.toBe(result);

      expect(dataCalls).toEqual([]);
    });

    test("beside a member the patch states, keeps the held one in the input the re-run sends", async () => {
      const { dataCalls, map } = build();
      const { id } = await map.addIsochrones(isochronesInput as never);
      dataCalls.length = 0;

      await map.editIsochrones(id, { range: [1800], rangeType: undefined });

      expect(dataCalls.map((call) => call.input)).toEqual([{ ...isochronesInput, range: [1800] }]);
    });

    test("in the draw options of a restyle and of a re-run, leaves the option the analysis holds", async () => {
      const { fake, map } = build();
      const { id } = await map.addSuggestions(
        { activity: "HIKING_AND_TRAIL", distance: 12_000, start: [6.86, 45.83] } as never,
        { chosen: 1 },
      );
      const chosen = (): unknown[] =>
        sourceOf(fake, id).data.features.map((feature) => feature.properties?.chosen);

      await map.editSuggestions(id, {}, { chosen: undefined });
      expect(chosen()).toEqual([false, true]);

      await map.editSuggestions(id, { distance: 15_000 }, { chosen: undefined });
      expect(chosen()).toEqual([false, true]);
    });
  });

  describe("a matrix, whose connectors run between its input's locations", () => {
    const matrixInput = {
      activity: "HIKING_AND_TRAIL",
      locations: [
        [6.86, 45.83],
        [6.92, 45.88],
      ],
      metrics: ["DURATION"],
    } as const;

    /** A grid the caller already holds for that input, with figures the client's stub never answers. */
    const heldGrid = {
      durations: [
        [0, 640],
        [720, 0],
      ],
    };

    /** The features a matrix drew, by the kind each states. */
    const drawnKinds = (fake: FakeMap, id: string): unknown[] => {
      const source = fake.sources.get(`mountaya-${id}`) as { data: GeoJSON.FeatureCollection };

      return source.data.features.map((feature) => feature.properties?.[analysisProps.KIND]);
    };

    test("addMatrix given its input and a result already held asks the client nothing and draws the connectors", async () => {
      const { dataCalls, fake, map } = build();

      const handle = await map.addMatrix(matrixInput as never, { result: heldGrid });

      expect(dataCalls).toEqual([]);
      expect(handle.result).toBe(heldGrid);
      expect(drawnKinds(fake, handle.id)).toEqual([
        "matrix-connector",
        "matrix-connector",
        "matrix-location",
        "matrix-location",
      ]);
    });

    test("editMatrix merges its patch onto the input a held result was drawn with, and the held result goes with the query it answered", async () => {
      const { dataCalls, map } = build();
      const { id } = await map.addMatrix(matrixInput as never, { result: heldGrid });

      const edited = await map.editMatrix(id, { metrics: ["DISTANCE"] } as never);

      expect(dataCalls.map((call) => call.input)).toEqual([
        { ...matrixInput, metrics: ["DISTANCE"] },
      ]);
      expect(edited).not.toBe(heldGrid);
      // A restyle redraws the answer of the latest query, never the result the add was handed.
      await expect(map.editMatrix(id, {})).resolves.toBe(edited);
    });

    test("a result with no input is refused by name, and nothing is drawn or asked", async () => {
      const { dataCalls, fake, map } = build();

      const refused = map.addMatrix(heldGrid as never);

      await expect(refused).rejects.toBeInstanceOf(MountayaElementsError);
      await expect(refused).rejects.toThrow(
        "addMatrix: a matrix is drawn between the locations of its input, and a result holds " +
          "none. Pass the input, with the result you hold as `options.result`.",
      );
      expect(dataCalls).toEqual([]);
      expect(fake.sources.size).toBe(0);
    });

    test("a bare result leaves addMatrix's signature, and its options take one", () => {
      type MatrixArguments = Parameters<Facade["addMatrix"]>;

      refuted<MatrixResult extends MatrixArguments[0] ? true : false>(false);
      held<
        { readonly result: MatrixResult } extends NonNullable<MatrixArguments[1]> ? true : false
      >(true);
    });
  });

  test("a re-run whose query fails while the first draw still waits on the style leaves the result held to be drawn", async () => {
    renderer.startsUnloaded = true;
    const { client, fake, map } = build();
    const adding = map.addIsochrones({
      activity: "HIKING_AND_TRAIL",
      locations: [[6.86, 45.83]],
      range: [900],
      rangeType: "TIME",
    });
    await flushMicrotasks();
    const failure = new Error("isochrones: 503");
    client.data.isochrones = async () => {
      throw failure;
    };

    // The re-run takes the slot from the draw that waits, and its query answers nothing to draw
    // in its place: the analysis is still held, so its result is what the style gets.
    await expect(map.editIsochrones("analysis:isochrones:0", { range: [1800] })).rejects.toBe(
      failure,
    );
    fake.finishStyle();
    await flushMicrotasks();

    expect([...fake.sources.keys()]).toContain("mountaya-analysis:isochrones:0");
    await expect(adding).resolves.toMatchObject({ id: "analysis:isochrones:0" });
  });
});

describe("a marker", () => {
  test("with no glyph and no colour is a visible disc in the accent, with a dot at its centre", () => {
    const { map } = build();

    map.addMarker({ id: "plain", lngLat: [6.86, 45.83] });

    const element = pinned[0]?.element;
    // Drawn whole by its own styles: this package ships no stylesheet that could size an
    // unstyled box, which is how a plain marker used to draw nothing at all.
    expect(element?.style.width).toBe("28px");
    expect(element?.style.height).toBe("28px");
    expect(element?.style.borderRadius).toBe("50%");
    expect(element?.style.backgroundColor).toBe("var(--mountaya-marker-color)");
    expect(element?.style.getPropertyValue("--mountaya-marker-color")).toBe(
      "var(--mtya-accent, #1c7ed6)",
    );
    expect(element?.querySelector("svg")).toBeNull();
    expect(element?.querySelector("span")?.style.width).toBe("8px");
  });

  test("with a glyph draws it in white at the disc's centre, and no dot", () => {
    const { map } = build();

    map.addMarker({ color: "#123456", glyph: "hut", id: "m1", lngLat: [6.86, 45.83] });

    const element = pinned[0]?.element;
    expect(element?.style.color).toBe("#ffffff");
    expect(element?.querySelector("svg")?.getAttribute("width")).toBe("16");
    expect(element?.querySelector("span")).toBeNull();
  });

  test("is pinned at its coordinate, with its glyph parsed into elements and its colour as a property", () => {
    const { map } = build();

    map.addMarker({ color: "#123456", glyph: "hut", id: "m1", lngLat: [6.86, 45.83] });

    expect(pinned).toHaveLength(1);
    const element = pinned[0]?.element;
    expect(pinned[0]?.lngLat).toEqual([6.86, 45.83]);
    expect(element?.className).toBe("mountaya-marker");
    expect(element?.style.getPropertyValue("--mountaya-marker-color")).toBe("#123456");
    const svg = element?.querySelector("svg");
    expect(svg?.getAttribute("viewBox")).toBe(`0 0 ${map.icons.viewBox} ${map.icons.viewBox}`);
    // The glyph is built as nodes, so it holds real children and no markup was assigned.
    expect(svg?.children.length).toBeGreaterThan(0);
  });

  test("falls back to a plain pin for a glyph the provider cannot draw", () => {
    const { map } = build();

    map.addMarker({ glyph: "no-such-glyph", id: "m1", lngLat: [6.86, 45.83] });

    expect(pinned[0]?.element?.querySelector("svg")).toBeNull();
  });

  test("hands its label to the popup as text, never as markup", () => {
    const { map } = build();

    map.addMarker({ id: "m1", label: "<img src=x onerror=alert(1)>", lngLat: [6.86, 45.83] });

    expect(pinned[0]?.label).toBe("<img src=x onerror=alert(1)>");
    expect(pinned[0]?.labelIsText).toBe(true);
  });

  test("runs onClick on a click of its element, the glyph pin and a rendered one alike", () => {
    const { map } = build();
    const clicked = vi.fn();
    const custom = document.createElement("button");

    map.addMarker({ id: "pin", lngLat: [6.86, 45.83], onClick: clicked });
    map.addMarker({ id: "own", lngLat: [6.86, 45.83], onClick: clicked, render: () => custom });
    pinned[0]?.element?.click();
    custom.click();

    expect(pinned[1]?.element).toBe(custom);
    expect(clicked).toHaveBeenCalledTimes(2);
  });

  test("replaces the marker pinned under its id, leaving one on the map", () => {
    const { map } = build();

    map.addMarker({ id: "m1", lngLat: [6.86, 45.83] });
    map.addMarker({ id: "m1", lngLat: [6.9, 45.9] });

    expect(pinned.map((marker) => marker.removed)).toEqual([true, false]);
    expect(pinned[1]?.lngLat).toEqual([6.9, 45.9]);
  });

  test("editMarker keeps a member its patch states as undefined, and takes the ones it states", () => {
    const { map } = build();
    map.addMarker({ color: "#123456", id: "m1", label: "Camp", lngLat: [6.86, 45.83] });

    map.editMarker("m1", { color: "#654321", label: undefined, lngLat: undefined });

    expect(pinned[1]?.lngLat).toEqual([6.86, 45.83]);
    expect(pinned[1]?.label).toBe("Camp");
    expect(pinned[1]?.element?.style.getPropertyValue("--mountaya-marker-color")).toBe("#654321");

    // What the marker is held as took nothing from the members left undefined either.
    map.editMarker("m1", { lngLat: [6.9, 45.9] });
    expect(pinned[2]?.lngLat).toEqual([6.9, 45.9]);
    expect(pinned[2]?.label).toBe("Camp");
  });

  test("removeMarker and clearMarkers take markers off the map and forget them", () => {
    const { map } = build();
    map.addMarker({ id: "a", lngLat: [6.86, 45.83] });
    map.addMarker({ id: "b", lngLat: [6.86, 45.83] });
    map.addMarker({ id: "c", lngLat: [6.86, 45.83] });

    map.removeMarker("a");
    expect(pinned.map((marker) => marker.removed)).toEqual([true, false, false]);
    expect(() => map.editMarker("a", { color: "#000000" })).toThrow(MountayaElementsNotFoundError);

    map.clearMarkers();
    expect(pinned.map((marker) => marker.removed)).toEqual([true, true, true]);
    expect(() => map.editMarker("b", { color: "#000000" })).toThrow(MountayaElementsNotFoundError);
  });

  test("removeMarker takes an id and nothing else: a removed marker is never pinned again by an edit", () => {
    const { map } = build();
    map.addMarker({ id: "a", lngLat: [6.86, 45.83] });

    // The published method takes an id and nothing else: no flag of the map's own rides on it.
    expectTypeOf<Parameters<Facade["removeMarker"]>>().toEqualTypeOf<[id: string]>();
    (map.removeMarker as (id: string, options: object) => void)("a", { keepOptions: true });

    expect(() => map.editMarker("a", { color: "#000000" })).toThrow(MountayaElementsNotFoundError);
    expect(pinned).toHaveLength(1);
  });

  test("a position the renderer cannot hold is refused by name, and the marker pinned under its id stays", () => {
    const { map } = build();
    map.addMarker({ id: "m1", lngLat: [6.86, 45.83] });

    const add = () => map.addMarker({ id: "m1", lngLat: [0, 100] });
    expect(add).toThrow(MountayaElementsError);
    expect(add).toThrow(
      "addMarker: lngLat is [0,100]; pass [longitude, latitude] as two finite numbers, the " +
        "latitude from -90 to 90, with its altitude after them if you hold one.",
    );
    expect(() => map.editMarker("m1", { lngLat: [6.86, Number.NaN] })).toThrow(
      "editMarker: lngLat is [6.86,NaN]",
    );
    expect(() => map.addMarker({ id: "m1", lngLat: [6.86, 45.83, 1035, 0] as never })).toThrow(
      MountayaElementsError,
    );
    expect(pinned.map((marker) => marker.removed)).toEqual([false]);

    map.editMarker("m1", { color: "#000000" });
    expect(pinned[1]?.lngLat).toEqual([6.86, 45.83]);
  });

  test("a position carrying an altitude is pinned at its longitude and latitude", () => {
    const { map } = build();

    map.addMarker({ id: "summit", lngLat: [6.8652, 45.8326, 4806] });
    map.editMarker("summit", { lngLat: [6.87, 45.83, 3842] });

    expect(pinned.map((marker) => marker.lngLat)).toEqual([
      [6.8652, 45.8326],
      [6.87, 45.83],
    ]);
  });

  test("an edit keeps the marker's place among the others, where an add pins on top", () => {
    const container = document.createElement("div");
    const { map } = build({ container });
    for (const id of ["a", "b", "c"]) {
      map.addMarker({ id, label: id, lngLat: [6.86, 45.83] });
    }
    const stacked = () =>
      [...container.children].map((element) => pinned.find((m) => m.element === element)?.label);

    map.editMarker("a", { color: "#000000" });
    expect(stacked()).toEqual(["a", "b", "c"]);

    map.addMarker({ id: "b", label: "b", lngLat: [6.9, 45.9] });
    expect(stacked()).toEqual(["a", "c", "b"]);
  });

  test("a render that throws pins nothing and records nothing", () => {
    const { map } = build();
    const broken = new Error("the element could not be built");
    const render = () => {
      throw broken;
    };

    expect(() => map.addMarker({ id: "a", lngLat: [6.86, 45.83], render })).toThrow(broken);

    expect(pinned).toEqual([]);
    expect(() => map.editMarker("a", { color: "#000000" })).toThrow(MountayaElementsNotFoundError);
  });

  test("a render that throws on a replacement leaves the marker under that id as it was", () => {
    const { map } = build();
    map.addMarker({ color: "#123456", id: "a", lngLat: [6.86, 45.83] });
    const render = () => {
      throw new Error("the element could not be built");
    };

    expect(() => map.editMarker("a", { render })).toThrow();

    expect(pinned.map((marker) => marker.removed)).toEqual([false]);
    // The options it was pinned with are still the ones an edit merges onto.
    map.editMarker("a", { lngLat: [6.9, 45.9] });
    expect(pinned[1]?.element?.style.getPropertyValue("--mountaya-marker-color")).toBe("#123456");
  });
});

describe("the camera moves a control asks for", () => {
  test("zoomIn, zoomOut and resetNorth each ease the renderer to the camera the control asks for", () => {
    const { fake, map } = build();
    fake.setZoom(12.4);

    map.zoomIn();
    map.zoomOut();
    map.resetNorth();

    // Each hands the renderer the members that move, unrounded, so it keeps every other.
    expect(fake.easeToCalls).toEqual([
      { zoom: 13.4 },
      { zoom: 12.4 },
      { bearing: 0, duration: 1000, pitch: 0, roll: 0 },
    ]);
    expect(fake.moves).toEqual([]);
  });

  test("a zoom step past an end of the zoom window stops at it", () => {
    const { fake, map } = build();
    map.setConstraints({ zoom: { max: 14, min: 10 } });
    fake.setZoom(13.6);

    map.zoomIn();
    fake.setZoom(10.3);
    map.zoomOut();

    expect(fake.easeToCalls).toEqual([{ zoom: 14 }, { zoom: 10 }]);
  });

  test("locate frames the box the fix's accuracy spans, at zoom 16 at most, and resolves the fix", async () => {
    const locate = vi.fn(async () => ({ accuracyMeters: 25, ok: true, position: [6.86, 45.83] }));
    const { fake, fits, map } = build({ geolocation: { locate } });

    await expect(map.locate({ highAccuracy: true } as never)).resolves.toEqual([6.86, 45.83]);

    expect(locate).toHaveBeenCalledWith({ highAccuracy: true });
    expect(fits).toEqual([[accuracyBounds([6.86, 45.83], 25), { maxZoom: 16 }]]);
    expect(fake.flyToCalls).toHaveLength(1);
    expect(fake.easeToCalls).toEqual([]);
  });

  test("locate frames a fix that states no accuracy as its position alone", async () => {
    const locate = vi.fn(async () => ({ ok: true, position: [6.86, 45.83] }));
    const { fake, fits, map } = build({ geolocation: { locate } });

    await map.locate();

    expect(fits).toEqual([[[6.86, 45.83, 6.86, 45.83], { maxZoom: 16 }]]);
    // A box of one point fits at every zoom, so the ceiling frames it.
    expect(fake.flyToCalls).toEqual([
      { bearing: 0, center: [expect.closeTo(6.86, 9), expect.closeTo(45.83, 9)], zoom: 16 },
    ]);
  });

  test("locate rejects with the seam's reason when it refuses, and moves nothing", async () => {
    const locate = vi.fn(async () => ({ ok: false, reason: "denied" }));
    const { fake, map } = build({ geolocation: { locate } });

    const located = map.locate();

    await expect(located).rejects.toBeInstanceOf(MountayaElementsError);
    await expect(located).rejects.toThrow("Geolocation is unavailable: denied.");
    expect(fake.easeToCalls).toEqual([]);
    expect(fake.flyToCalls).toEqual([]);
  });
});

describe("a Data API result drawn as an itinerary", () => {
  const paint = { itinerary: { casingColor: "#000000", lineWidthStops: [0, 6, 22, 12] } };
  const stops = ["interpolate", ["linear"], ["zoom"], 0, 6, 22, 12];

  test("a directions result takes the map's own paint, over a casing", async () => {
    const { fake, map } = build({ paint });

    const { id } = await map.addDirections({ waypoints: [] } as never);

    // The four places an itinerary is drawn in read one resolved paint: a preview is the control.
    map.setPreview(line);
    expect(paintOf(fake, "mountaya-preview-line", "line-width")).toEqual(stops);
    expect(paintOf(fake, `mountaya-${id}-line`, "line-width")).toEqual(stops);
    expect(paintOf(fake, `mountaya-${id}-casing`, "line-color")).toBe("#000000");

    const ids = layerIds(fake);
    expect(ids.indexOf(`mountaya-${id}-casing`)).toBeLessThan(ids.indexOf(`mountaya-${id}-line`));
  });

  test("a suggestion set takes the map's own widths and dash", async () => {
    const { fake, map } = build({
      paint: { itinerary: { dashArray: [1, 3], lineWidthStops: [0, 6, 22, 12] } },
    });

    const { id } = await map.addSuggestions({ distance: 12_000 } as never);

    expect(paintOf(fake, `mountaya-${id}-chosen`, "line-width")).toEqual(stops);
    expect(paintOf(fake, `mountaya-${id}-alternative`, "line-width")).toEqual(stops);
    expect(paintOf(fake, `mountaya-${id}-alternative`, "line-dasharray")).toEqual([1, 3]);
  });
});

describe("a call given its slot back in the step it lost it", () => {
  test("superseded and given the slot back in one step, before the first style has loaded, a call waits for that style", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build({ holdSpecifications: true });
    // MapLibre refuses a write to a style that has not parsed.
    fake.checksLoaded = true;
    const controller = new AbortController();
    const reason = new Error("the reader went back");

    const first = map.setItinerary(heldSpecification);
    await flushMicrotasks();
    expect(await settles(first)).toBe("pending");

    // Made and withdrawn in one step: the first call has its slot back before it resumes.
    const second = map.setItinerary("B", { signal: controller.signal });
    controller.abort(reason);
    await expect(second).rejects.toBe(reason);

    expect(await settles(first)).toBe("pending");
    expect(layerIds(fake)).toEqual([]);

    fake.finishStyle();
    await expect(first).resolves.toEqual({ drawn: true });
    expect(layerIds(fake)).toEqual(["held-line"]);
  });

  test("the same holds where both calls carry a specification in hand", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    fake.checksLoaded = true;
    const controller = new AbortController();
    const reason = new Error("the reader went back");
    const other = specification("other", [{ id: "other-line", sourceLayer: "others" }]);

    const first = map.setItinerary(heldSpecification);
    await flushMicrotasks();
    const second = map.setItinerary(other, { signal: controller.signal });
    controller.abort(reason);
    await expect(second).rejects.toBe(reason);

    expect(await settles(first)).toBe("pending");

    fake.finishStyle();
    await expect(first).resolves.toEqual({ drawn: true });
    expect(layerIds(fake)).toEqual(["held-line"]);
  });

  test("a call that asks for a fit frames once, as it draws on the style it waited for again", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    fake.checksLoaded = true;
    const controller = new AbortController();

    const first = map.setItinerary("itin-1", { fit: true });
    await flushMicrotasks();
    const second = map.setItinerary("itin-2", { signal: controller.signal });
    controller.abort(new Error("the reader went back"));
    await expect(second).rejects.toBeDefined();

    expect(await settles(first)).toBe("pending");
    expect(fake.flyToCalls).toEqual([]);

    fake.finishStyle();
    await expect(first).resolves.toEqual({ drawn: true });
    expect(fake.flyToCalls).toHaveLength(1);
  });
});

describe("a layer of your own added again as a rebuilt style parses", () => {
  test("keeps its rank, so a layer added later at a lower rank lands beneath it", async () => {
    const { fake, map } = build();
    fake.holdsStyles = true;
    const own = { id: "own", source: "own", type: "line" } as never;
    map.addLayer(own, LayerRank.POI);

    // The idiom a MapLibre user keeps a layer across a style swap with.
    map.events.on("styledata", () => {
      map.addLayer(own, LayerRank.POI);
    });
    // A rebuilt style says `styledata` ahead of `style.load`, as MapLibre's own load does.
    const fire = fake.fire.bind(fake);
    fake.fire = (event: string, payload?: unknown) => {
      if (event === "style.load") {
        fire("styledata");
      }
      fire(event, payload);
    };

    const switching = map.setStyle("https://example.test/rebuilt.json");
    await flushMicrotasks();
    fake.deliverStyle();
    await switching;
    expect(layerIds(fake)).toEqual(["own"]);

    map.addLayer({ id: "under", source: "own", type: "line" } as never, LayerRank.ZONE);

    expect(layerIds(fake)).toEqual(["under", "own"]);
  });
});

describe("mapEventEngineOf", () => {
  test("answers the engine behind a map's events, which the map publishes as MapEvents alone", () => {
    const { map } = build();

    expect(mapEventEngineOf(map)).toBe(map.events);
  });

  test("refuses events that are no engine, by what a client needs", () => {
    const events = { afterStyleLoad: () => {} } as unknown as MapEvents;

    expect(() => mapEventEngineOf({ events })).toThrow(MountayaElementsError);
  });
});

describe("editLayer", () => {
  /** A layer of your own, a new object each time: the stand-in writes a paint onto the one it holds. */
  const ownLayer = () =>
    ({
      id: "own",
      paint: { "line-color": "#228be6", "line-width": 2 },
      source: "own-source",
      type: "line",
    }) as never;

  /** The paint the stand-in holds for a layer. */
  const paintOf = (fake: FakeMap, id: string): unknown =>
    (fake.getLayer(id) as { paint?: unknown } | undefined)?.paint;

  test("merges the edit onto the layer's paint and layout, keeping what it does not state", () => {
    const { fake, map } = build();
    map.addLayer(ownLayer(), LayerRank.POI);
    map.addLayer({ id: "above", source: "own-source", type: "line" } as never, LayerRank.POI);

    map.editLayer("own", {
      layout: { "line-cap": "round" },
      paint: { "line-color": "#e64980", "line-width": undefined },
    });

    expect(fake.getLayer("own")).toEqual({
      id: "own",
      layout: { "line-cap": "round" },
      paint: { "line-color": "#e64980", "line-width": 2 },
      source: "own-source",
      type: "line",
    });
    // In its place among the others.
    expect(layerIds(fake)).toEqual(["own", "above"]);
  });

  test("writes null, which MapLibre reads as its default, and zero as values, and nothing for a member left undefined", () => {
    const { fake, map } = build();
    map.addLayer(ownLayer(), LayerRank.POI);
    const paints = vi.spyOn(fake, "setPaintProperty");
    const layouts = vi.spyOn(fake, "setLayoutProperty");

    map.editLayer("own", {
      layout: { "line-cap": undefined, "line-sort-key": 0 },
      paint: { "line-color": null, "line-opacity": 0, "line-width": undefined },
    });

    expect(paints.mock.calls).toEqual([
      ["own", "line-color", null],
      ["own", "line-opacity", 0],
    ]);
    expect(layouts.mock.calls).toEqual([["own", "line-sort-key", 0]]);
  });

  test("edits a layer of a drawing of the map's own", async () => {
    const { fake, map } = build();
    await map.setSpecification("held", heldSpecification);

    map.editLayer("held-line", { paint: { "line-color": "#e64980" } });

    expect(paintOf(fake, "held-line")).toEqual(
      expect.objectContaining({ "line-color": "#e64980" }),
    );
  });

  test("refuses an id the map places no layer under, and a layer of the base map's own, changing nothing", () => {
    const { fake, map } = build();
    fake.addLayer({ id: "water", source: "base", type: "fill" } as never);
    const paints = vi.spyOn(fake, "setPaintProperty");

    for (const id of ["missing", "water"]) {
      const edit = () => map.editLayer(id, { paint: { "line-color": "#e64980" } });

      expect(edit).toThrow(MountayaElementsNotFoundError);
      expect(edit).toThrow(
        `editLayer: the map places no layer under "${id}". Add it with addLayer first; a layer ` +
          "of the base map's own is set on map.raw.",
      );
    }
    expect(paints).not.toHaveBeenCalled();
  });

  test("refuses a layer removed, as one never added", () => {
    const { map } = build();
    map.addLayer(ownLayer(), LayerRank.POI);
    map.removeLayer("own");

    expect(() => map.editLayer("own", { paint: { "line-width": 4 } })).toThrow(
      MountayaElementsNotFoundError,
    );
  });

  test("refuses a visibility in the layout, leaving the layer and the map's word on it as they were", () => {
    const { fake, map } = build();
    map.addLayer(ownLayer(), LayerRank.POI);

    expect(() => map.editLayer("own", { layout: { visibility: "none" } } as never)).toThrow(
      'editLayer: layout.visibility is "none"; show or hide a layer with setLayerVisibility',
    );
    expect((fake.getLayer("own") as { layout?: unknown }).layout).toBeUndefined();
    expect(map.isLayerVisible("own")).toBe(true);
  });

  test("a layer waiting for the first style is placed with every edit made while it waited", () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    fake.checksLoaded = true;
    map.addLayer(ownLayer(), LayerRank.POI);

    map.editLayer("own", { paint: { "line-color": "#e64980" } });
    map.editLayer("own", { layout: { "line-cap": "round" }, paint: { "line-width": 4 } });
    expect(layerIds(fake)).toEqual([]);

    fake.finishStyle();

    expect(fake.getLayer("own")).toEqual({
      id: "own",
      layout: { "line-cap": "round" },
      paint: { "line-color": "#e64980", "line-width": 4 },
      source: "own-source",
      type: "line",
    });
  });

  test("a layer added again while it waits is placed as it was last added, without the edit of the one it replaced", () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    fake.checksLoaded = true;
    map.addLayer(ownLayer(), LayerRank.POI);
    map.editLayer("own", { paint: { "line-color": "#e64980" } });

    map.addLayer(ownLayer(), LayerRank.POI);
    fake.finishStyle();

    expect(paintOf(fake, "own")).toEqual({ "line-color": "#228be6", "line-width": 2 });
  });

  test("a layer the map held as its WebGL context was lost takes the edit made meanwhile as the context returns", async () => {
    renderer.startsUnloaded = true;
    const { fake, map } = build();
    const ready = map.whenReady();
    fake.finishStyle();
    await ready;
    map.addLayer(ownLayer(), LayerRank.POI);
    fake.loseContext();

    map.editLayer("own", { paint: { "line-color": "#e64980" } });
    map.editLayer("own", { paint: { "line-opacity": 0.5 } });
    fake.restoreContext();
    fake.finishRestore();
    await flushMicrotasks();

    expect(paintOf(fake, "own")).toEqual({
      "line-color": "#e64980",
      "line-opacity": 0.5,
      "line-width": 2,
    });
  });
});

describe("getCredits", () => {
  const provider =
    '<a href="https://www.openstreetmap.org/copyright" target="_blank">&copy; OpenStreetMap contributors</a>';
  const satellite = "Imagery &copy; Satellite Provider";

  test("credits Mountaya first, then each source a layer draws, in the style's order, each once", () => {
    const { fake, map } = build();
    fake.addSource("satellite", { attribution: satellite, type: "raster" } as never);
    fake.addSource("openmaptiles", { attribution: provider, type: "vector" } as never);
    fake.addSource("mountaya", { attribution: BASEMAP_ATTRIBUTION, type: "vector" } as never);
    fake.addSource("roads", { attribution: provider, type: "vector" } as never);
    fake.addSource("blank", { attribution: "  ", type: "vector" } as never);
    for (const source of ["openmaptiles", "satellite", "mountaya", "roads", "blank"]) {
      fake.addLayer({ id: source, source, type: "line" } as never);
    }

    expect(map.getCredits()).toEqual([BASEMAP_ATTRIBUTION, satellite, provider]);
  });

  test("leaves out a source no layer draws at the camera's zoom, and lists it once one does", () => {
    const { fake, map } = build();
    fake.addSource("contours", { attribution: "&copy; Contours", type: "vector" } as never);
    fake.addLayer({ id: "contour-lines", minzoom: 13, source: "contours", type: "line" } as never);

    expect(map.getCredits()).toEqual([BASEMAP_ATTRIBUTION]);

    fake.setZoom(13);
    expect(map.getCredits()).toEqual([BASEMAP_ATTRIBUTION, "&copy; Contours"]);

    map.setLayerVisibility("contour-lines", false);
    expect(map.getCredits()).toEqual([BASEMAP_ATTRIBUTION]);
  });

  test("credits a drawing of the map's own by the credit its specification states", async () => {
    const { map } = build();
    const trails = specification("trails", [{ id: "trail-lines", sourceLayer: "trails" }]);
    await map.setSpecification("trails", {
      sources: trails.sources.map((source) => ({ ...source, attribution: "&copy; Trails" })),
    });

    expect(map.getCredits()).toEqual([BASEMAP_ATTRIBUTION, "&copy; Trails"]);
  });

  test("credits Mountaya alone before a style has loaded, and once the map is destroyed", () => {
    renderer.startsUnloaded = true;
    const unloaded = build();
    unloaded.fake.getStyle = () => undefined as never;

    expect(unloaded.map.getCredits()).toEqual([BASEMAP_ATTRIBUTION]);

    renderer.startsUnloaded = false;
    const { fake, map } = build();
    fake.addSource("openmaptiles", { attribution: provider, type: "vector" } as never);
    fake.addLayer({ id: "roads", source: "openmaptiles", type: "line" } as never);
    map.destroy();

    expect(map.getCredits()).toEqual([BASEMAP_ATTRIBUTION]);
  });
});

describe("getGeometry", () => {
  test("answers what each slot holds from the step of the call, the geometry by identity", () => {
    const { map } = build();
    map.setPreview(line, { color: "#123456" });
    map.setHighlight(lineFeature);

    expect(map.getGeometry("preview")).toEqual({ color: "#123456", geometry: line });
    expect(map.getGeometry("preview").geometry).toBe(line);
    expect(map.getGeometry("highlight")).toEqual({ color: "#f59f00", geometry: line });
    // A slot no call wrote holds no geometry, in its own colour.
    expect(map.getGeometry("emphasis")).toEqual({ color: "#e9501e", geometry: null });
  });

  test("an edit keeps what it does not name, and a clear gives the slot back its own colour", () => {
    const { map } = build();
    map.setPreview(line, { color: "#123456" });
    map.editPreview({ color: "#654321" });

    expect(map.getGeometry("preview")).toEqual({ color: "#654321", geometry: line });

    map.clearPreview();
    expect(map.getGeometry("preview")).toEqual({ color: "#2b8a3e", geometry: null });
  });

  test("answers before the first style has loaded, which draws nothing yet", () => {
    renderer.startsUnloaded = true;
    const { map } = build();
    map.setEmphasis(lineFeature, { color: "#000000" });

    expect(map.getGeometry("emphasis")).toEqual({ color: "#000000", geometry: line });
  });

  test("refuses a slot the map does not hold, by the value", () => {
    const { map } = build();

    expect(() => map.getGeometry("search" as never)).toThrow(
      'getGeometry: slot is "search"; pass "preview", "highlight" or "emphasis".',
    );
  });
});
