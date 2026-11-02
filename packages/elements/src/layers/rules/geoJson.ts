/**
 * Turning Data API results into drawable GeoJSON.
 *
 * Pure, synchronous and free of MapLibre, so every conversion is testable without a map, and a
 * port or a headless consumer draws a Data API answer by the same rule: the interesting cases are
 * all data-shaped (an itinerary with no geometry, a matrix cell the router could not solve, a band
 * sequence longer than the ramp).
 *
 * Every feature carries its source datum in `properties`. That is what makes `featureclick`
 * useful rather than decorative: clicking a band answers `{ value: 1800, area, … }` instead
 * of an anonymous polygon, and an application never has to index back into the result it
 * was handed to find out what was clicked.
 */

import type { Feature, FeatureCollection, Point } from "geojson";

import type {
  DataSchema,
  DirectionsResult,
  GeocodeResult,
  IsochronesResult,
  MatrixResult,
  PoisResult,
  SuggestionsResult,
} from "@mountaya/client";

import {
  isochroneColor,
  matrixLineWidth,
  PLACE_POINT_COLOR,
  POI_RESULT_POINT_COLOR,
  SUGGESTION_ALTERNATIVE_COLOR,
  SUGGESTION_CHOSEN_COLOR,
} from "./analysis.js";

/** The property keys the converters stamp, so layer expressions and tests agree on them. */
export const analysisProps = {
  COLOR: "mtyaColor",
  INDEX: "mtyaIndex",
  KIND: "mtyaKind",
  WIDTH: "mtyaWidth",
} as const;

const collection = (features: Feature[]): FeatureCollection => ({
  features,
  type: "FeatureCollection",
});

const point = (coordinates: readonly number[]): Point => ({
  coordinates: [...coordinates],
  type: "Point",
});

/**
 * isochronesToGeoJson draws each band as a polygon, palest nearest.
 *
 * Bands are emitted in the order the API returned them, which is the order they were
 * requested in, and since they nest by construction, that order is also back-to-front.
 * Reversing or sorting here would put the largest band on top and hide every one inside it.
 */
export const isochronesToGeoJson = (result: IsochronesResult): FeatureCollection =>
  collection(
    result.isochrones.map((band, index) => ({
      geometry: band.geometry,
      properties: {
        area: band.area ?? null,
        center: band.center ?? null,
        reachFactor: band.reachFactor ?? null,
        value: band.value,
        [analysisProps.COLOR]: isochroneColor(index),
        [analysisProps.INDEX]: index,
        [analysisProps.KIND]: "isochrone",
      },
      type: "Feature",
    })),
  );

/** directionsToGeoJson draws each returned route, with its metrics on the feature. */
export const directionsToGeoJson = (result: DirectionsResult): FeatureCollection =>
  collection(
    result.routes.map((route, index) => ({
      geometry: route.geometry,
      properties: {
        distance: route.distance,
        duration: route.duration,
        summary: route.summary,
        [analysisProps.INDEX]: index,
        [analysisProps.KIND]: "directions",
      },
      type: "Feature",
    })),
  );

/**
 * suggestionsToGeoJson draws the candidate set, one itinerary chosen and the rest alternatives.
 *
 * The first itinerary is chosen by default because the API returns them best-first. `chosen`
 * overrides that, so an application whose user picked a different candidate redraws by
 * index rather than by reordering the result it was given.
 *
 * @param result The suggestions the Data API answered.
 * @param chosen The index of the chosen itinerary. Defaults to 0, the API's best.
 */
export const suggestionsToGeoJson = (result: SuggestionsResult, chosen = 0): FeatureCollection =>
  collection(
    result.routes.map((route, index) => ({
      geometry: route.geometry,
      properties: {
        chosen: index === chosen,
        distance: route.distance,
        duration: route.duration,
        seed: route.seed,
        summary: route.summary,
        [analysisProps.COLOR]:
          index === chosen ? SUGGESTION_CHOSEN_COLOR : SUGGESTION_ALTERNATIVE_COLOR,
        [analysisProps.INDEX]: index,
        [analysisProps.KIND]: "suggestion",
      },
      type: "Feature",
    })),
  );

/** placesToGeoJson draws geocode hits as points, labelled. */
export const placesToGeoJson = (result: GeocodeResult): FeatureCollection =>
  collection(
    result.places.map((place, index) => ({
      geometry: point(place.point),
      properties: {
        bounds: place.bounds ?? null,
        category: place.category,
        label: place.label,
        layer: place.layer,
        name: place.name,
        [analysisProps.COLOR]: PLACE_POINT_COLOR,
        [analysisProps.INDEX]: index,
        [analysisProps.KIND]: "place",
      },
      type: "Feature",
    })),
  );

/** poisToGeoJson draws POI query hits as points. */
export const poisToGeoJson = (result: PoisResult): FeatureCollection =>
  collection(
    result.pois.map((poi, index) => ({
      geometry: point(poi.point),
      properties: {
        category: poi.category,
        distanceMeters: poi.distanceMeters ?? null,
        elevation: poi.elevation ?? null,
        name: poi.name,
        [analysisProps.COLOR]: POI_RESULT_POINT_COLOR,
        [analysisProps.INDEX]: index,
        [analysisProps.KIND]: "poi",
      },
      type: "Feature",
    })),
  );

/**
 * matrixToGeoJson synthesises what the matrix result does not contain.
 *
 * A matrix answers grids of numbers and no geometry at all, so this is the one converter
 * that invents rather than translates: a straight connector per solved pair, plus a point
 * per location. The connectors are **not itineraries** (they are the straight line between two
 * places, weighted by what the router said travelling between them costs), and the
 * `mtyaKind` of "matrix-connector" says so to anything reading the features back.
 *
 * Three cases are handled because all three are ordinary:
 *
 * - A cell the router could not solve arrives as `null` and is skipped, rather than drawn
 *   at width NaN, which MapLibre renders as nothing while logging nothing.
 * - The diagonal (a location to itself) is skipped; it is always zero and draws as a dot.
 * - `sources` and `destinations` subset the grid, so row `i` is `locations[sources[i]]`
 *   rather than `locations[i]`. Ignoring that draws every connector from the wrong place,
 *   plausibly enough that it survives review.
 */
export const matrixToGeoJson = (
  input: Pick<DataSchema.MatrixInput, "locations" | "metrics" | "sources" | "destinations">,
  result: MatrixResult,
): FeatureCollection => {
  // The grid the caller asked for first is the one drawn; a second metric is returned in
  // the result and left to the application, since one connector cannot carry two widths.
  const metric = input.metrics[0] ?? "DURATION";
  const grid = metric === "DISTANCE" ? result.distances : result.durations;

  const sources = input.sources ?? input.locations.map((_, index) => index);
  const destinations = input.destinations ?? input.locations.map((_, index) => index);

  // The grid's extrema are taken as its cells are read. Spreading the cells into one `Math.min`
  // passes an argument per cell, and a grid the API answers holds more than a call takes.
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;

  const solved: { from: number; to: number; value: number }[] = [];
  for (const [row, fromIndex] of sources.entries()) {
    for (const [column, toIndex] of destinations.entries()) {
      const value = grid?.[row]?.[column];
      if (value === null || value === undefined || fromIndex === toIndex) {
        continue;
      }

      solved.push({ from: fromIndex, to: toIndex, value });
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
  }

  const connectors: Feature[] = solved.flatMap((cell) => {
    const from = input.locations[cell.from];
    const to = input.locations[cell.to];
    if (from === undefined || to === undefined) {
      return [];
    }

    return [
      {
        geometry: { coordinates: [[...from], [...to]], type: "LineString" },
        properties: {
          from: cell.from,
          metric,
          to: cell.to,
          value: cell.value,
          [analysisProps.KIND]: "matrix-connector",
          [analysisProps.WIDTH]: matrixLineWidth(cell.value, min, max),
        },
        type: "Feature",
      } satisfies Feature,
    ];
  });

  const points: Feature[] = input.locations.map((location, index) => ({
    geometry: point(location),
    properties: {
      [analysisProps.INDEX]: index,
      [analysisProps.KIND]: "matrix-location",
    },
    type: "Feature",
  }));

  return collection([...connectors, ...points]);
};
