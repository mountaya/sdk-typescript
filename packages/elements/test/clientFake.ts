import type { TileSpecification } from "../src/rules/types.js";
import { SECONDS_PER_HOUR } from "../src/units/rules/conversions.js";

/**
 * specification builds a one-source specification whose layers carry the given ids.
 *
 * `zoom` is the SOURCE's window, which is the one the zoom ease reads. It defaults to the
 * full range so a test that is not about zoom never has to think about it.
 *
 * The client below answers its tile reads with one, and a case builds the specification it
 * passes, or the one it expects, the same way.
 */
export const specification = (
  sourceId: string,
  layers: {
    id: string;
    sourceLayer: string;
    type?: string;
    zoom?: { max: number; min: number };
  }[],
  zoom: { max: number; min: number } = { max: 22, min: 0 },
): TileSpecification =>
  ({
    sources: [
      {
        id: sourceId,
        // A layer draws over the source's own window unless it says otherwise, which is the
        // common case; the points-of-interest shape is the exception the easing tests name.
        layers: layers.map((layer) => ({
          id: layer.id,
          key: layer.sourceLayer,
          layout: null,
          paint: null,
          source: sourceId,
          source_layer: layer.sourceLayer,
          type: layer.type ?? "line",
          zoom_max: layer.zoom?.max ?? zoom.max,
          zoom_min: layer.zoom?.min ?? zoom.min,
        })),
        tiles: [`https://tiles.mountaya.com/${sourceId}/{z}/{x}/{y}`],
        type: "vector",
        zoom_max: zoom.max,
        zoom_min: zoom.min,
      },
    ],
  }) as unknown as TileSpecification;

/**
 * A classic overlay as the catalogue lists it: slope, drawn as a fill from zoom 10 to 14.
 * Exported beside the catalogue that holds it, so a case passes the entry the client answers
 * with.
 */
export const overlay = {
  id: "overlay-1",
  slug: "slope",
  sources: [
    {
      id: "slope-src",
      layers: [
        {
          id: "slope-fill",
          key: "slope",
          layout: null,
          paint: null,
          source: "slope-src",
          source_layer: "slope",
          type: "fill",
          zoom_max: 14,
          zoom_min: 10,
        },
      ],
      tiles: ["https://tiles.mountaya.com/slope/{z}/{x}/{y}"],
      type: "vector",
      zoom_max: 14,
      zoom_min: 10,
    },
  ],
};

/**
 * An enrichment as the catalogue lists it: a hillshade over a `raster-dem` source, at every zoom.
 * Exported for the reason {@link overlay} is.
 */
export const hillshade = {
  ...overlay,
  id: "overlay-2",
  slug: "hillshade",
  sources: [
    {
      id: "hillshade-src",
      layers: [
        {
          id: "hillshade-layer",
          key: "hillshade",
          layout: null,
          paint: null,
          source: "hillshade-src",
          source_layer: "hillshade",
          type: "hillshade",
          zoom_max: 22,
          zoom_min: 0,
        },
      ],
      tiles: ["https://tiles.mountaya.com/hillshade/{z}/{x}/{y}"],
      type: "raster-dem",
      zoom_max: 22,
      zoom_min: 0,
    },
  ],
};

/** A second classic overlay, so one can replace another. */
const aspect = {
  ...overlay,
  id: "overlay-3",
  slug: "aspect",
  sources: [
    {
      id: "aspect-src",
      layers: [
        {
          id: "aspect-fill",
          key: "aspect",
          layout: null,
          paint: null,
          source: "aspect-src",
          source_layer: "aspect",
          type: "fill",
          zoom_max: 14,
          zoom_min: 10,
        },
      ],
      tiles: ["https://tiles.mountaya.com/aspect/{z}/{x}/{y}"],
      type: "vector",
      zoom_max: 14,
      zoom_min: 10,
    },
  ],
};

/** A second enrichment, so two can stack. */
const contours = {
  ...overlay,
  id: "overlay-4",
  slug: "contours",
  sources: [
    {
      id: "contours-src",
      layers: [
        {
          id: "contours-line",
          key: "contours",
          layout: null,
          paint: null,
          source: "contours-src",
          source_layer: "contours",
          type: "line",
          zoom_max: 22,
          zoom_min: 0,
        },
      ],
      tiles: ["https://tiles.mountaya.com/contours/{z}/{x}/{y}"],
      type: "vector",
      zoom_max: 22,
      zoom_min: 0,
    },
  ],
};

/**
 * The catalogue as the API lists it: the classic overlays under a category of their own, and
 * the overlays that stack under the one keyed `enrichment`.
 *
 * The client below answers its layers read with it, and a case that serves the catalogue
 * through another client serves this one.
 */
export const manifest = {
  itineraries: overlay,
  overlays: [
    { children: [overlay, aspect], id: "cat-1", locales: {}, slug: "conditions" },
    { children: [hillshade, contours], id: "cat-2", locales: {}, slug: "enrichment" },
  ],
  terrains: [
    {
      id: "t1",
      locales: {},
      slug: "outdoors",
      variants: {
        dark: { style: { url: "https://tiles.mountaya.com/outdoors-dark.json" }, tiles: {} },
        light: { style: { url: "https://tiles.mountaya.com/outdoors.json" }, tiles: {} },
      },
    },
    {
      id: "t2",
      locales: {},
      slug: "satellite",
      variants: {
        dark: { style: { url: "https://tiles.mountaya.com/satellite.json" }, tiles: {} },
        light: { style: { url: "https://tiles.mountaya.com/satellite.json" }, tiles: {} },
      },
    },
  ],
  zones: overlay,
};

/**
 * line is the geometry an itinerary's one segment holds where a case names no other, and the
 * geometry of every route the client's directions and suggestions answer with. Exported so a
 * case expects the geometry the client answered in the same value.
 */
export const line: GeoJSON.LineString = {
  coordinates: [
    [6.86, 45.83],
    [6.92, 45.88],
  ],
  type: "LineString",
};

/**
 * polygon is the area the client's isochrone answers with. Exported for the reason {@link line}
 * is.
 */
export const polygon: GeoJSON.Polygon = {
  coordinates: [
    [
      [6.8, 45.8],
      [6.9, 45.8],
      [6.9, 45.9],
      [6.8, 45.8],
    ],
  ],
  type: "Polygon",
};

/**
 * fakeClient builds the client a `MountayaMap` is given, answering each read the façade makes from
 * the fixtures of this module: the Tile API's catalogue and specifications, the Data API's
 * queries and the studio's itinerary read. Beside it come what a case reads that traffic back
 * through (the reads made, the Data API calls with their inputs, the signal each read was handed)
 * and a release for each read an override holds open.
 *
 * One client for every suite that drives the real `MountayaMap`, with the fixtures it answers
 * from, so a case states what it expects in the values the client answers with.
 */
export const fakeClient = (
  overrides: {
    /**
     * The extent each collection's specification answers, by collection id, `null` for one whose
     * tiles draw no itinerary. An id left out answers a specification that carries none.
     */
    collectionBounds?: Record<string, [number, number, number, number] | null>;
    itinerary?: TileSpecification;
    mapCredential?: Record<string, string>;
    tilesBaseUrl?: string;
    restBaseUrl?: string;
    holdQueries?: boolean;
    /** Holds every specification load until the test releases it by the name it was asked for. */
    holdSpecifications?: boolean;
    /** Holds every itinerary read until the test releases it by the id it was asked for. */
    holdItineraries?: boolean;
    /**
     * The geometry each itinerary's one segment holds, by itinerary id, `null` for a segment with
     * none yet. An id left out holds the suite's line.
     */
    itineraryGeometries?: Record<string, GeoJSON.Geometry | null>;
    /** How many manifest reads fail before one answers. */
    layersFailures?: number;
    /** The language the client sends as `Accept-Language`. */
    requestLanguage?: string;
  } = {},
) => {
  const calls: string[] = [];

  /** The specification loads held open, by the itinerary id or layer name they were asked for. */
  const heldSpecifications = new Map<string, () => void>();

  /**
   * specificationFor answers one specification load, drawn under layer ids that name what was
   * asked for, so a test reads off the map which answer it is looking at. A held load waits for
   * `releaseSpecification`.
   */
  const specificationFor = async (
    name: string,
    fallback: TileSpecification,
    signal?: AbortSignal,
  ) => {
    // The client rejects a read whose signal aborts, with the signal's own reason.
    signal?.throwIfAborted();

    if (overrides.holdSpecifications === true) {
      await new Promise<void>((resolve, reject) => {
        heldSpecifications.set(name, resolve);
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      });

      return { data: specification(`spec-${name}`, [{ id: `line-${name}`, sourceLayer: name }]) };
    }

    return { data: fallback };
  };

  /** The signal each itinerary specification read was handed, in the order they were made. */
  const specificationSignals: (AbortSignal | undefined)[] = [];

  const releaseSpecification = (name: string) => {
    heldSpecifications.get(name)?.();
    heldSpecifications.delete(name);
  };

  /** The itinerary reads held open, by the id each was asked for. */
  const heldItineraries = new Map<string, () => void>();

  /** The signal each itinerary read was handed, in the order they were made. */
  const itinerarySignals: (AbortSignal | undefined)[] = [];

  const releaseItinerary = (id: string) => {
    heldItineraries.get(id)?.();
    heldItineraries.delete(id);
  };

  let layersFailures = overrides.layersFailures ?? 0;

  /**
   * Every Data API call made, with the input and the signal it was handed.
   *
   * The inputs are what the `edit`-merges-rather-than-replaces test asserts on: a
   * full-replace bug draws exactly the same picture, so the map cannot show it and only the
   * request can. The signals are what the abort test reads, so it never has to race a timer.
   */
  const dataCalls: {
    op: string;
    input: Record<string, unknown>;
    select: unknown;
    signal: AbortSignal;
  }[] = [];

  /** Resolvers held open, so a test can keep a query in flight while it starts another. */
  const pending: (() => void)[] = [];

  const record =
    <R>(op: string, answer: R) =>
    async (
      input: Record<string, unknown>,
      options?: { select?: unknown; signal?: AbortSignal },
    ) => {
      dataCalls.push({
        input,
        op,
        select: options?.select,
        signal: options?.signal as AbortSignal,
      });

      if (overrides.holdQueries === true) {
        await new Promise<void>((resolve) => pending.push(resolve));
      }

      return answer;
    };

  const client = {
    data: {
      // Bare results, with no `data` envelope. That is not a shortcut: REST and tile
      // responses are wrapped, GraphQL operations are not, so a stray `unwrap` in the
      // façade throws "carried no data" here rather than in production.
      directions: record("directions", {
        routes: [{ distance: 12_000, duration: 5400, geometry: line, summary: "Via the col" }],
      }),
      geocode: record("geocode", {
        count: 1,
        places: [
          {
            category: "POPULATED_PLACE",
            label: "Chamonix",
            layer: "CITY",
            name: "Chamonix",
            point: [6.86, 45.92],
          },
        ],
      }),
      isochrones: record("isochrones", {
        isochrones: [
          { area: 1, center: [6.86, 45.83], geometry: polygon, reachFactor: 0.9, value: 900 },
        ],
      }),
      matrix: record("matrix", {
        durations: [
          [0, 100],
          [100, 0],
        ],
      }),
      pois: record("pois", {
        count: 1,
        pois: [{ category: "WATER", name: "Fountain", point: [6.86, 45.92] }],
      }),
      search: record("search", {
        errors: [],
        language: "EN",
        places: { count: 1, places: [{ name: "Chamonix", point: [6.86, 45.92] }] },
        query: "chamonix",
        targets: { places: true },
      }),
      suggestions: record("suggestions", {
        routes: [0, 1].map((n) => ({
          distance: 10_000,
          duration: SECONDS_PER_HOUR,
          geometry: line,
          seed: n,
          summary: `Itinerary ${n}`,
        })),
      }),
      terrainSamples: record("terrainSamples", { samples: [{ elevation: 1834 }] }),
    },
    studio: {
      itineraries: {
        /**
         * Answers an itinerary of one segment, as the API wraps it. The geometry is the one the
         * case gave the id, so a case reads off the camera which itinerary was framed.
         */
        getItinerary: async (
          { itinerary_id }: { itinerary_id: string },
          options?: { signal?: AbortSignal },
        ) => {
          calls.push("getItinerary");
          itinerarySignals.push(options?.signal);
          // The client rejects a read whose signal aborts, with the signal's own reason.
          options?.signal?.throwIfAborted();

          if (overrides.holdItineraries === true) {
            await new Promise<void>((resolve, reject) => {
              heldItineraries.set(itinerary_id, resolve);
              options?.signal?.addEventListener("abort", () => reject(options.signal?.reason), {
                once: true,
              });
            });
          }

          const geometries = overrides.itineraryGeometries ?? {};
          const geojson = itinerary_id in geometries ? geometries[itinerary_id] : line;

          return { data: { id: itinerary_id, segments: [{ geojson, position: 0 }] } };
        },
      },
    },
    tiles: {
      // The layers manifest is the Tile API's own catalog, read under `tiles`. Recorded under
      // the name every case counts it by.
      getTileLayers: async () => {
        calls.push("getLayers");
        if (layersFailures > 0) {
          layersFailures -= 1;

          throw new Error("layers manifest: 503");
        }

        return { data: manifest };
      },
      getCollectionSpecification: async (
        { collection_id }: { collection_id: string },
        options?: { signal?: AbortSignal },
      ) => {
        const answer = await specificationFor(
          collection_id,
          specification("collection", []),
          options?.signal,
        );
        const bbox = overrides.collectionBounds?.[collection_id];

        return bbox === undefined ? answer : { data: { ...answer.data, bbox } };
      },
      getItinerariesSpecification: async () =>
        specificationFor(
          "itineraries",
          specification("itineraries", [
            { id: "itineraries-line", sourceLayer: "itinerary_lines" },
          ]),
        ),
      getItinerarySpecification: async (
        { itinerary_id }: { itinerary_id: string },
        options?: { signal?: AbortSignal },
      ) => {
        calls.push("getItinerarySpecification");
        specificationSignals.push(options?.signal);

        return specificationFor(
          itinerary_id,
          overrides.itinerary ??
            specification("itinerary", [
              { id: "itinerary-line", sourceLayer: "itinerary_lines" },
              { id: "itinerary-point", sourceLayer: "itinerary_points", type: "symbol" },
            ]),
          options?.signal,
        );
      },
      getZonesSpecification: async () => ({
        data: specification("zones", [{ id: "zone-fill", sourceLayer: "fills", type: "fill" }]),
      }),
    },
    transport: {
      mapCredential: overrides.mapCredential ?? { publishableKey: "pk_live_test" },
      requestLanguage: overrides.requestLanguage,
      restBaseUrl: overrides.restBaseUrl ?? "https://api.mountaya.com",
      tilesBaseUrl: overrides.tilesBaseUrl ?? "https://tiles.mountaya.com",
    },
  };

  const releaseQueries = () => {
    for (const resolve of pending.splice(0)) {
      resolve();
    }
  };

  return {
    calls,
    client,
    dataCalls,
    itinerarySignals,
    releaseItinerary,
    releaseQueries,
    releaseSpecification,
    specificationSignals,
  };
};
