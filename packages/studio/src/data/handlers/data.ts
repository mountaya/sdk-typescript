import type { LineString, Point } from "geojson";

import type { DataSchema } from "@mountaya/client";

import type { StudioToolInputs } from "../../bus/contracts/studioTools.js";
import type { StudioToolDefinition } from "../../viewer/rules/context.js";
import { requireData } from "./graphql.js";

/**
 * dataPois lists points of interest matching 1–10 categories inside a bbox or a
 * buffered geometry, via the data-API pois query. On a buffered area (a point or a
 * line expanded by a radius) each POI carries its distance to the geometry and the
 * list is distance-ranked: the headless precision path behind "the nearest water
 * to the first third" / "the best refuge along the segment". It needs the api seam
 * ({@link requireData}). ctx is the first positional parameter.
 */
export const dataPois: StudioToolDefinition<"studio.data.pois"> = {
  handler: async (ctx, input) => {
    const resolved = requireData(ctx);
    if ("ok" in resolved) {
      return resolved;
    }

    const queryInput: DataSchema.PoisInput = {
      categories: input.categories,
      language: input.language,
      limit: input.limit,
      ...areaToPoisInput(input.area),
    };

    const result = await resolved.client.data.pois(queryInput);

    return {
      data: result,
      ok: true,
      summary: `Found ${result.count} POI${result.count === 1 ? "" : "s"}.`,
    };
  },
};

/**
 * areaToPoisInput maps the validated search-area union onto the PoisInput's
 * mutually exclusive bbox / buffered fields. A bbox area sets bbox; a buffered
 * point builds a GeoJSON Point spine, a buffered line a GeoJSON LineString spine,
 * each with the radial buffer, and the backend expands the spine and ranks by
 * distance to it.
 */
const areaToPoisInput = (
  area: StudioToolInputs["studio.data.pois"]["area"],
): Pick<DataSchema.PoisInput, "bbox" | "buffered"> => {
  if (area.kind === "bbox") {
    return { bbox: [...area.bbox] };
  }

  const geometry: Point | LineString =
    area.kind === "bufferedPoint"
      ? { coordinates: [...area.lngLat], type: "Point" }
      : { coordinates: area.coordinates.map((position) => [...position]), type: "LineString" };

  return { buffered: { bufferMeters: area.bufferMeters, geometry } };
};

/**
 * dataSearch runs the unified full-text search across the requested targets
 * (places and/or pois) via the data-API search query, returning each requested
 * section. It is the named-place / keyword-POI lookup the editor and agent reach
 * for ("find Chamonix", "the Refuge du Goûter"). A failed target surfaces in the
 * result's errors[] rather than aborting the others. It needs the api seam
 * ({@link requireData}). ctx is the first positional parameter.
 */
export const dataSearch: StudioToolDefinition<"studio.data.search"> = {
  handler: async (ctx, input) => {
    const resolved = requireData(ctx);
    if ("ok" in resolved) {
      return resolved;
    }

    const targets: DataSchema.SearchTargetsInput = {
      places: input.targets.includes("places"),
      pois: input.targets.includes("pois"),
    };

    const queryInput: DataSchema.SearchInput = {
      bbox: input.bbox ? [...input.bbox] : undefined,
      categories: input.placeCategories
        ? buildPlaceCategoryFilter(input.placeCategories)
        : undefined,
      focus: input.focus ? [...input.focus] : undefined,
      language: input.language,
      limit: input.limit,
      pois: input.poiCategories,
      query: input.query,
      targets,
    };

    const result = await resolved.client.data.search(queryInput);

    const placeCount = result.places?.count ?? 0;
    const poiCount = result.pois?.count ?? 0;

    return {
      data: result,
      ok: true,
      summary: `Search “${input.query}”: ${placeCount} place${
        placeCount === 1 ? "" : "s"
      }, ${poiCount} POI${poiCount === 1 ? "" : "s"}.`,
    };
  },
};

/**
 * buildPlaceCategoryFilter turns the requested place categories into the
 * boolean-per-category filter the data-API takes: every requested category is set
 * true and the rest stay false, so the search returns only those. The filter's
 * keys are the lowerCamelCase form of the PlaceCategory enum the schema expects.
 */
const buildPlaceCategoryFilter = (
  categories: DataSchema.PlaceCategory[],
): NonNullable<DataSchema.SearchInput["categories"]> => {
  const requested = new Set(categories);

  return {
    address: requested.has("ADDRESS"),
    administrativeArea: requested.has("ADMINISTRATIVE_AREA"),
    amenity: requested.has("AMENITY"),
    country: requested.has("COUNTRY"),
    naturalFeature: requested.has("NATURAL_FEATURE"),
    other: requested.has("OTHER"),
    populatedPlace: requested.has("POPULATED_PLACE"),
    transitStation: requested.has("TRANSIT_STATION"),
  };
};

/**
 * dataGeocode forward-geocodes free text into named places (cities, regions,
 * natural features, addresses) ranked by relevance, via the data-API geocode
 * query. It is the "where is X" lookup that turns a place name into coordinates.
 * It needs the api seam ({@link requireData}). ctx is the first positional parameter.
 */
export const dataGeocode: StudioToolDefinition<"studio.data.geocode"> = {
  handler: async (ctx, input) => {
    const resolved = requireData(ctx);
    if ("ok" in resolved) {
      return resolved;
    }

    const queryInput: DataSchema.GeocodeInput = {
      bbox: input.bbox ? [...input.bbox] : undefined,
      categories: input.categories ? buildPlaceCategoryFilter(input.categories) : undefined,
      focus: input.focus ? [...input.focus] : undefined,
      language: input.language,
      limit: input.limit,
      query: input.query,
    };

    const result = await resolved.client.data.geocode(queryInput);

    return {
      data: result,
      ok: true,
      summary: `Geocoded “${input.query}” to ${result.count} place${
        result.count === 1 ? "" : "s"
      }.`,
    };
  },
};

/**
 * dataReverseGeocode resolves a [lng, lat] point into the named places closest to
 * it (ranked by proximity then relevance), via the data-API reverseGeocode query.
 * It is the "what is at this coordinate" lookup: naming a clicked or computed
 * location. It needs the api seam ({@link requireData}). ctx is the first positional
 * parameter.
 */
export const dataReverseGeocode: StudioToolDefinition<"studio.data.reverseGeocode"> = {
  handler: async (ctx, input) => {
    const resolved = requireData(ctx);
    if ("ok" in resolved) {
      return resolved;
    }

    const queryInput: DataSchema.ReverseGeocodeInput = {
      categories: input.categories ? buildPlaceCategoryFilter(input.categories) : undefined,
      language: input.language,
      limit: input.limit,
      point: [...input.point],
      radiusMeters: input.radiusMeters,
    };

    const result = await resolved.client.data.reverseGeocode(queryInput);

    return {
      data: result,
      ok: true,
      summary: `Resolved the point to ${result.places.length} place${
        result.places.length === 1 ? "" : "s"
      }.`,
    };
  },
};
