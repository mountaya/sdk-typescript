import type { LineString, Point, Polygon } from "geojson";
import { describe, expect, test } from "vite-plus/test";

import type {
  DirectionsResult,
  GeocodeResult,
  IsochronesResult,
  MatrixResult,
  PoisResult,
  SuggestionsResult,
} from "@mountaya/client";

import { ISOCHRONE_RAMP, MATRIX_LINE_MAX_WIDTH, MATRIX_LINE_MIN_WIDTH } from "./analysis.js";
import {
  analysisProps,
  directionsToGeoJson,
  isochronesToGeoJson,
  matrixToGeoJson,
  placesToGeoJson,
  poisToGeoJson,
  suggestionsToGeoJson,
} from "./geoJson.js";

const polygon = (n: number): Polygon => ({
  coordinates: [
    [
      [n, n],
      [n + 1, n],
      [n + 1, n + 1],
      [n, n],
    ],
  ],
  type: "Polygon",
});

const line = (n: number): LineString => ({
  coordinates: [
    [n, n],
    [n + 1, n + 1],
  ],
  type: "LineString",
});

const isochrones = (values: number[]): IsochronesResult =>
  ({
    isochrones: values.map((value, index) => ({
      area: value * 10,
      center: [6.86, 45.83],
      geometry: polygon(index),
      reachFactor: 0.8,
      value,
    })),
  }) as unknown as IsochronesResult;

describe("isochronesToGeoJson", () => {
  test("stamps each band's datum onto its feature", () => {
    const [first] = isochronesToGeoJson(isochrones([900, 1800])).features;

    // What makes featureclick answer something useful rather than an anonymous polygon.
    expect(first?.properties).toMatchObject({
      area: 9000,
      reachFactor: 0.8,
      value: 900,
      [analysisProps.KIND]: "isochrone",
    });
  });

  test("keeps the API's order, which is back-to-front", () => {
    // Bands nest by construction, so the order they were requested in is also the order
    // they must draw in. Sorting by value would put the largest on top and hide every band
    // inside it: a map showing exactly one polygon where three were asked for.
    const features = isochronesToGeoJson(isochrones([2700, 900, 1800])).features;

    expect(features.map((f) => f.properties?.value)).toEqual([2700, 900, 1800]);
  });

  test("colours by position in the sequence, not by absolute value", () => {
    // Three bands are three bands: a 15-minute walk and a 3-hour drive ask the same
    // question and must look the same. Colouring by the value itself would make them
    // incomparable.
    const short = isochronesToGeoJson(isochrones([60, 120, 180])).features;
    const long = isochronesToGeoJson(isochrones([900, 1800, 2700])).features;

    expect(short.map((f) => f.properties?.[analysisProps.COLOR])).toEqual(
      long.map((f) => f.properties?.[analysisProps.COLOR]),
    );
  });

  test("cycles the ramp rather than running out of colours", () => {
    const features = isochronesToGeoJson(isochrones([1, 2, 3, 4, 5, 6, 7])).features;

    // Visibly wrong at a glance beats subtly wrong: a seventh band repeating the first
    // colour reads as "too many bands", where undefined would render as no fill at all.
    expect(features[6]?.properties?.[analysisProps.COLOR]).toBe(ISOCHRONE_RAMP[0]);
  });

  test("survives a result with no bands", () => {
    expect(isochronesToGeoJson({ isochrones: [] } as unknown as IsochronesResult).features).toEqual(
      [],
    );
  });
});

describe("directionsToGeoJson", () => {
  test("carries the metrics the query already paid for", () => {
    const result = {
      routes: [{ distance: 12_000, duration: 5400, geometry: line(0), summary: "Via the col" }],
    } as unknown as DirectionsResult;

    expect(directionsToGeoJson(result).features[0]?.properties).toMatchObject({
      distance: 12_000,
      duration: 5400,
      summary: "Via the col",
    });
  });
});

describe("suggestionsToGeoJson", () => {
  const result = {
    routes: [0, 1, 2].map((n) => ({
      distance: 10_000 + n,
      duration: 3600,
      geometry: line(n),
      seed: n,
      summary: `Itinerary ${n}`,
    })),
  } as unknown as SuggestionsResult;

  test("marks the first itinerary chosen, because the API returns them best-first", () => {
    const features = suggestionsToGeoJson(result).features;

    expect(features.map((f) => f.properties?.chosen)).toEqual([true, false, false]);
  });

  test("lets the chosen itinerary be one the user picked instead", () => {
    // Redraw by index rather than reordering the result the caller was handed: the seeds
    // and summaries stay attached to the itineraries they came from.
    const features = suggestionsToGeoJson(result, 2).features;

    expect(features.map((f) => f.properties?.chosen)).toEqual([false, false, true]);
    expect(features[2]?.properties?.seed).toBe(2);
  });

  test("paints the chosen itinerary differently from the alternatives", () => {
    const features = suggestionsToGeoJson(result).features;
    const colors = features.map((f) => f.properties?.[analysisProps.COLOR]);

    expect(colors[0]).not.toBe(colors[1]);
    expect(colors[1]).toBe(colors[2]);
  });
});

describe("placesToGeoJson and poisToGeoJson", () => {
  test("turn a [lng, lat] pair into a real Point geometry", () => {
    const places = {
      places: [
        {
          category: "POPULATED_PLACE",
          label: "Chamonix, FR",
          layer: "CITY",
          name: "Chamonix",
          point: [6.86, 45.92],
        },
      ],
    } as unknown as GeocodeResult;

    expect(placesToGeoJson(places).features[0]?.geometry).toEqual({
      coordinates: [6.86, 45.92],
      type: "Point",
    });
  });

  test("copy the coordinate rather than aliasing the result's array", () => {
    // The caller still owns the result they were handed. Sharing the array would let a
    // downstream mutation move a drawn marker, with nothing in between to blame.
    const pois = {
      count: 1,
      pois: [{ category: "HUT", name: "Refuge du Requin", point: [6.86, 45.92] }],
    } as unknown as PoisResult;
    const geometry = poisToGeoJson(pois).features[0]?.geometry;
    expect(geometry?.type).toBe("Point");

    expect((geometry as Point).coordinates).not.toBe(pois.pois[0]?.point);
  });

  test("draw a datum whose point names no place as a feature with no geometry", () => {
    // RFC 7946 lets a feature carry no geometry, so every datum keeps its feature and its index:
    // a point the answer leaves out, writes short, or writes as no number is no `TypeError`.
    const places = {
      count: 3,
      places: [
        { category: "POPULATED_PLACE", label: "", layer: "CITY", name: "Annecy" },
        { category: "POPULATED_PLACE", label: "", layer: "CITY", name: "Broken", point: [6.13] },
        {
          category: "POPULATED_PLACE",
          label: "",
          layer: "CITY",
          name: "Thônes",
          point: [6.3, 45.9],
        },
      ],
    } as unknown as GeocodeResult;
    const pois = {
      count: 1,
      pois: [{ category: "HUT", name: "Refuge", point: [Number.NaN, 45.85], tags: [] }],
    } as unknown as PoisResult;
    const features = placesToGeoJson(places).features;

    expect(features.map((feature) => feature.geometry)).toEqual([
      null,
      null,
      { coordinates: [6.3, 45.9], type: "Point" },
    ]);
    expect(features.map((feature) => feature.properties?.[analysisProps.INDEX])).toEqual([0, 1, 2]);
    expect(poisToGeoJson(pois).features[0]?.geometry).toBeNull();
  });

  test("write every member they name, null where the datum states none", () => {
    // One shape of properties whatever the answer held, which every SDK writes alike.
    const places = { count: 1, places: [{ point: [6.13, 45.9] }] } as unknown as GeocodeResult;
    const pois = { count: 1, pois: [{ point: [6.85, 45.85] }] } as unknown as PoisResult;

    expect(placesToGeoJson(places).features[0]?.properties).toStrictEqual({
      bounds: null,
      category: null,
      label: null,
      layer: null,
      name: null,
      [analysisProps.COLOR]: "#f59f00",
      [analysisProps.INDEX]: 0,
      [analysisProps.KIND]: "place",
    });
    expect(poisToGeoJson(pois).features[0]?.properties).toStrictEqual({
      category: null,
      distanceMeters: null,
      elevation: null,
      name: null,
      [analysisProps.COLOR]: "#1c7ed6",
      [analysisProps.INDEX]: 0,
      [analysisProps.KIND]: "poi",
    });
  });
});

describe("every named member of a route or a band", () => {
  test("is written, null where the datum states none", () => {
    const routes = { routes: [{ geometry: line(0) }] } as unknown as DirectionsResult;
    const suggestions = { routes: [{ geometry: line(0) }] } as unknown as SuggestionsResult;
    const bands = { isochrones: [{ geometry: polygon(0) }] } as unknown as IsochronesResult;

    expect(directionsToGeoJson(routes).features[0]?.properties).toMatchObject({
      distance: null,
      duration: null,
      summary: null,
    });
    expect(suggestionsToGeoJson(suggestions).features[0]?.properties).toMatchObject({
      distance: null,
      duration: null,
      seed: null,
      summary: null,
    });
    expect(isochronesToGeoJson(bands).features[0]?.properties).toMatchObject({
      area: null,
      center: null,
      reachFactor: null,
      value: null,
    });
  });
});

describe("matrixToGeoJson", () => {
  const locations = [
    [6.86, 45.83],
    [6.92, 45.88],
    [6.79, 45.91],
  ];

  test("draws a connector per solved pair, plus a point per location", () => {
    const result = {
      durations: [
        [0, 100, 200],
        [100, 0, 300],
        [200, 300, 0],
      ],
    } as unknown as MatrixResult;

    const features = matrixToGeoJson({ locations, metrics: ["DURATION"] }, result).features;
    const kinds = features.map((f) => f.properties?.[analysisProps.KIND]);

    // 3 locations → 6 ordered pairs off the diagonal, and 3 points.
    expect(kinds.filter((k) => k === "matrix-connector")).toHaveLength(6);
    expect(kinds.filter((k) => k === "matrix-location")).toHaveLength(3);
  });

  test("skips the diagonal, which is always zero and would draw as a dot", () => {
    const result = {
      durations: [
        [0, 100],
        [100, 0],
      ],
    } as unknown as MatrixResult;

    const connectors = matrixToGeoJson(
      { locations: locations.slice(0, 2), metrics: ["DURATION"] },
      result,
    ).features.filter((f) => f.properties?.[analysisProps.KIND] === "matrix-connector");

    expect(connectors).toHaveLength(2);
    expect(connectors.every((f) => f.properties?.from !== f.properties?.to)).toBe(true);
  });

  test("skips a cell the router could not solve", () => {
    // Null arrives for an unreachable pair. Drawing it would compute a NaN width, which
    // MapLibre renders as nothing while logging nothing: a connector silently missing
    // rather than deliberately absent.
    const result = {
      durations: [
        [0, null],
        [100, 0],
      ],
    } as unknown as MatrixResult;

    const connectors = matrixToGeoJson(
      { locations: locations.slice(0, 2), metrics: ["DURATION"] },
      result,
    ).features.filter((f) => f.properties?.[analysisProps.KIND] === "matrix-connector");

    expect(connectors).toHaveLength(1);
    expect(connectors[0]?.properties).toMatchObject({ from: 1, to: 0 });
  });

  test("scales width across the grid's own spread", () => {
    const result = {
      durations: [
        [0, 100, 900],
        [100, 0, 500],
        [900, 500, 0],
      ],
    } as unknown as MatrixResult;

    const widths = matrixToGeoJson({ locations, metrics: ["DURATION"] }, result)
      .features.filter((f) => f.properties?.[analysisProps.KIND] === "matrix-connector")
      .map((f) => f.properties?.[analysisProps.WIDTH] as number);

    // Relative cost is the whole point: the cheapest pair draws at the floor and the
    // dearest at the ceiling, whatever the absolute numbers are.
    expect(Math.min(...widths)).toBe(MATRIX_LINE_MIN_WIDTH);
    expect(Math.max(...widths)).toBe(MATRIX_LINE_MAX_WIDTH);
  });

  test("draws a single pair at the minimum rather than dividing by zero", () => {
    const result = {
      durations: [
        [0, 100],
        [100, 0],
      ],
    } as unknown as MatrixResult;

    const widths = matrixToGeoJson(
      { locations: locations.slice(0, 2), metrics: ["DURATION"] },
      result,
    )
      .features.filter((f) => f.properties?.[analysisProps.KIND] === "matrix-connector")
      .map((f) => f.properties?.[analysisProps.WIDTH] as number);

    expect(widths).toEqual([MATRIX_LINE_MIN_WIDTH, MATRIX_LINE_MIN_WIDTH]);
  });

  test("reads the distance grid when that is the metric asked for", () => {
    const result = {
      distances: [
        [0, 42],
        [42, 0],
      ],
      durations: [
        [0, 999],
        [999, 0],
      ],
    } as unknown as MatrixResult;

    const connector = matrixToGeoJson(
      { locations: locations.slice(0, 2), metrics: ["DISTANCE"] },
      result,
    ).features.find((f) => f.properties?.[analysisProps.KIND] === "matrix-connector");

    expect(connector?.properties).toMatchObject({ metric: "DISTANCE", value: 42 });
  });

  test("resolves rows through `sources` and columns through `destinations`", () => {
    // A subset grid indexes its own rows, so row 0 is locations[sources[0]], NOT
    // locations[0]. Getting this wrong draws every connector from the wrong place, and it
    // still looks like a plausible map.
    const result = { durations: [[250]] } as unknown as MatrixResult;

    const connector = matrixToGeoJson(
      { destinations: [0], locations, metrics: ["DURATION"], sources: [2] },
      result,
    ).features.find((f) => f.properties?.[analysisProps.KIND] === "matrix-connector");

    expect(connector?.properties).toMatchObject({ from: 2, to: 0 });
    expect(connector?.geometry?.type).toBe("LineString");
    expect((connector?.geometry as LineString | undefined)?.coordinates).toEqual([
      [6.79, 45.91],
      [6.86, 45.83],
    ]);
  });

  test("survives a result with no grid at all", () => {
    const features = matrixToGeoJson(
      { locations, metrics: ["DURATION"] },
      {} as MatrixResult,
    ).features;

    // No connectors, but the locations still draw: the map shows where you asked about
    // even when the router answered nothing.
    expect(features.every((f) => f.properties?.[analysisProps.KIND] === "matrix-location")).toBe(
      true,
    );
    expect(features).toHaveLength(3);
  });

  test("draws no connector for a metric it does not know, nor for a cell that is no number", () => {
    const kinds = (input: Parameters<typeof matrixToGeoJson>[0], result: MatrixResult): unknown[] =>
      matrixToGeoJson(input, result).features.map((f) => f.properties?.[analysisProps.KIND]);
    const solved = {
      durations: [
        [0, 100],
        [100, 0],
      ],
    } as unknown as MatrixResult;
    const unsolved = {
      durations: [
        [0, Number.NaN],
        [Number.POSITIVE_INFINITY, 0],
      ],
    } as unknown as MatrixResult;
    // A metric a later contract adds, which this release's types cannot name.
    const unknownMetric = {
      locations: locations.slice(0, 2),
      metrics: ["TIME"],
    } as unknown as Parameters<typeof matrixToGeoJson>[0];

    // A metric this release does not know names no grid, and the locations still draw.
    expect(kinds(unknownMetric, solved)).toEqual(["matrix-location", "matrix-location"]);
    expect(kinds({ locations: locations.slice(0, 2), metrics: ["DURATION"] }, unsolved)).toEqual([
      "matrix-location",
      "matrix-location",
    ]);
  });

  test("draws a location that names no place as a feature with no geometry", () => {
    const features = matrixToGeoJson(
      { locations: [[6.86, 45.83], [6.92]], metrics: ["DURATION"] },
      {} as MatrixResult,
    ).features;

    expect(features.map((f) => f.geometry)).toEqual([
      { coordinates: [6.86, 45.83], type: "Point" },
      null,
    ]);
    expect(features.map((f) => f.properties?.[analysisProps.INDEX])).toEqual([0, 1]);
  });

  test("scales a grid of two hundred thousand solved pairs without overflowing the stack", () => {
    // The extrema of a grid this size cannot be taken by spreading its cells into one call:
    // an argument list past the engine's limit throws a RangeError, for a matrix the API answers.
    const side = 460;
    const many = Array.from({ length: side }, (_, index) => [6 + index / 1000, 45]);
    const durations = Array.from({ length: side }, (_, row) =>
      Array.from({ length: side }, (_, column) => (row === column ? 0 : 60 + row + column)),
    );

    const features = matrixToGeoJson({ locations: many, metrics: ["DURATION"] }, {
      durations,
    } as unknown as MatrixResult).features;
    const connectors = features.filter(
      (f) => f.properties?.[analysisProps.KIND] === "matrix-connector",
    );
    const widths = connectors.map((f) => f.properties?.[analysisProps.WIDTH] as number);

    expect(connectors).toHaveLength(side * (side - 1));
    // The cheapest pair draws at the minimum and the costliest at the maximum, as on any grid.
    expect(widths[0]).toBe(MATRIX_LINE_MIN_WIDTH);
    expect(widths.at(-1)).toBe(MATRIX_LINE_MAX_WIDTH);
  });
});
