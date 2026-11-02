/**
 * Reads against the Data API: the questions answered from the server rather than from what the
 * map has drawn.
 *
 * One namespace per module, assembled in {@link studioToolContracts}. The split is not filing: a
 * namespace is the unit a consumer adopts and the unit a reviewer reads, and a single table of
 * every verb in the studio is neither.
 *
 * Every verb here is a read, and every one of them answers about ground the map has never
 * rendered. That is the whole distinction from the `studio.terrain.*` samplers, which read the
 * DEM the browser already holds and are therefore blind outside the viewport.
 */

import * as z from "zod";

import type {
  DataSchema,
  GeocodeResult,
  PoisResult,
  ReverseGeocodeResult,
  SearchResult,
} from "@mountaya/client";

import {
  boundingBoxSchema,
  dataLanguageSchema,
  limitSchema,
  lngLatSchema,
} from "../../bus/contracts/shared.js";

/**
 * poiCategories is every POI category the Data API declares, each keyed by itself.
 *
 * The `satisfies` clause ties it to the generated `PoiCategory` in both directions: a category
 * the contract adds leaves a missing key, and a key the contract does not declare is an excess
 * property of the literal, so `tsc` fails either way. Each value is typed by its own key, so none
 * can name another category in place of its own, which `Record<PoiCategory, PoiCategory>` would
 * allow. A list tied by `satisfies z.ZodType<…>` alone proves only that its members are
 * categories, and says nothing of one it lacks.
 */
const poiCategories = {
  ACCOMMODATION: "ACCOMMODATION",
  AIRPORT: "AIRPORT",
  BUS_STATION: "BUS_STATION",
  CABLE_CAR: "CABLE_CAR",
  CAFE: "CAFE",
  CAMPSITE: "CAMPSITE",
  CARAVAN_SITE: "CARAVAN_SITE",
  HOSPITAL: "HOSPITAL",
  HUT: "HUT",
  PARKING: "PARKING",
  PASS: "PASS",
  PEAK: "PEAK",
  PHARMACY: "PHARMACY",
  RESTAURANT: "RESTAURANT",
  SHELTER: "SHELTER",
  SUPERMARKET: "SUPERMARKET",
  TOILETS: "TOILETS",
  TRAIN_STATION: "TRAIN_STATION",
  VIEWPOINT: "VIEWPOINT",
  WATER_SOURCE: "WATER_SOURCE",
} as const satisfies { [K in DataSchema.PoiCategory]: K };

/**
 * poiCategorySchema is the one POI category vocabulary of the studio: every member of
 * {@link poiCategories}. The pois and search queries take it, and so does a search result's
 * highlight, whose category is one the Data API answered.
 *
 * The named categories are how a prompt maps onto a query: water becomes WATER_SOURCE, a refuge
 * becomes HUT or SHELTER, a campsite CAMPSITE.
 */
export const poiCategorySchema = z.enum(poiCategories);

/**
 * placeCategories is every place category the Data API declares, each keyed by itself, and tied
 * to the generated `PlaceCategory` in both directions for the reason {@link poiCategories} gives.
 */
const placeCategories = {
  ADDRESS: "ADDRESS",
  ADMINISTRATIVE_AREA: "ADMINISTRATIVE_AREA",
  AMENITY: "AMENITY",
  COUNTRY: "COUNTRY",
  NATURAL_FEATURE: "NATURAL_FEATURE",
  OTHER: "OTHER",
  POPULATED_PLACE: "POPULATED_PLACE",
  TRANSIT_STATION: "TRANSIT_STATION",
} as const satisfies { [K in DataSchema.PlaceCategory]: K };

/**
 * placeCategorySchema is the place-category vocabulary geocoding output can be filtered by:
 * every member of {@link placeCategories}.
 */
const placeCategorySchema = z.enum(placeCategories);

const POI_CATEGORY_MIN = 1;
const POI_CATEGORY_MAX = 10;
const BUFFER_METERS_MIN = 1;
const BUFFER_METERS_MAX = 5000;
const RADIUS_METERS_MIN = 1;
const RADIUS_METERS_MAX = 5000;

/** LINE_MIN_POSITIONS is the fewest positions a buffered line carries: a start and an end. */
const LINE_MIN_POSITIONS = 2;

/**
 * QUERY_TEXT_MAX is the most characters a Data API query text carries once trimmed: the
 * geocode's ceiling and the search's.
 */
export const QUERY_TEXT_MAX = 200;

/** categoriesSchema enforces the Data API's 1–10 POI category window at the boundary. */
const categoriesSchema = z.array(poiCategorySchema).min(POI_CATEGORY_MIN).max(POI_CATEGORY_MAX);

/** A geocode's free text: trimmed, then at least one character and at most {@link QUERY_TEXT_MAX}. */
const queryTextSchema = z.string().trim().min(1).max(QUERY_TEXT_MAX);

/**
 * requiresSearchText reports whether a search over these targets needs query text once trimmed.
 *
 * Every target does but pois: the pois target alone lists the POIs of the requested categories
 * with no text, and a search that asks for any other target beside it needs text for that one.
 * The Data API refuses an empty query on those targets, so the tools refuse it first.
 */
export const requiresSearchText = (targets: readonly string[]): boolean =>
  targets.some((target) => target !== "pois");

/**
 * isWireEntity reports whether a value is an object and not null, which is all an `output` here
 * asks of an entity the Data API answered.
 *
 * The entity's shape is the contract's, generated into `@mountaya/client` and typed where the
 * response was decoded. An `output` that stated it again as a Zod object would be a second
 * source for that shape, and one that falls behind the first with nothing failing. So each
 * output names the generated type through `z.custom` and holds the value to being an object:
 * what tells an answer from a handler that returned none.
 *
 * The type each names is the answer as `@mountaya/client` publishes it at its root, which is
 * the generated type under a name a declaration file can print.
 */
const isWireEntity = (value: unknown): boolean => typeof value === "object" && value !== null;

/**
 * searchResultSchema is the answer of the unified search, the Data API's `SearchResult`: the
 * sections of the targets that were asked for, with the failed ones under `errors`.
 *
 * One schema for every verb that answers it, `studio.data.search` here and
 * `studio.search.run` in the search topic, so a reader of either reads one type.
 */
export const searchResultSchema = z.custom<SearchResult>(isWireEntity);

/** Every `studio.data` verb a consumer can drive, keyed by the name the bus dispatches. */
export const dataToolContracts = {
  "studio.data.geocode": {
    capability: "authenticated",
    description:
      "Forward-geocode free text into named places (cities, regions, natural features, addresses) ranked by relevance, optionally biased by a focus point or constrained to a bounding box.",
    input: z.object({
      bbox: boundingBoxSchema.optional(),
      categories: z.array(placeCategorySchema).min(1).optional(),
      focus: lngLatSchema.optional(),
      language: dataLanguageSchema.optional(),
      limit: limitSchema.optional(),
      query: queryTextSchema,
    }),
    output: z.custom<GeocodeResult>(isWireEntity),
  },
  "studio.data.pois": {
    capability: "authenticated",
    description:
      "List points-of-interest matching 1–10 categories (e.g. WATER_SOURCE, HUT, SHELTER) inside a bounding box or a buffered area (a point or a line expanded by a radius). The buffered area ranks results by distance to the geometry and annotates each with that distance.",
    // The search area is a discriminated union on `kind`, which is what enforces the Data
    // API's bbox-XOR-buffered exclusivity at the boundary: a `bbox` box, a `bufferedPoint`
    // (a coordinate expanded by a radius, e.g. around the first third of a segment), or a
    // `bufferedLine` (a coordinate path expanded by a radius, e.g. along a whole segment).
    // Only the buffered shapes annotate each POI with its distance and rank by it.
    input: z.object({
      area: z.discriminatedUnion("kind", [
        z.object({ bbox: boundingBoxSchema, kind: z.literal("bbox") }),
        z.object({
          bufferMeters: z.number().min(BUFFER_METERS_MIN).max(BUFFER_METERS_MAX),
          kind: z.literal("bufferedPoint"),
          lngLat: lngLatSchema,
        }),
        z.object({
          bufferMeters: z.number().min(BUFFER_METERS_MIN).max(BUFFER_METERS_MAX),
          coordinates: z.array(lngLatSchema).min(LINE_MIN_POSITIONS),
          kind: z.literal("bufferedLine"),
        }),
      ]),
      categories: categoriesSchema,
      language: dataLanguageSchema.optional(),
      limit: limitSchema.optional(),
    }),
    output: z.custom<PoisResult>(isWireEntity),
  },
  "studio.data.reverseGeocode": {
    capability: "authenticated",
    description:
      "Resolve a [lng, lat] coordinate into the named places closest to it, ranked by proximity then relevance, optionally constrained by a radius in meters.",
    input: z.object({
      categories: z.array(placeCategorySchema).min(1).optional(),
      language: dataLanguageSchema.optional(),
      limit: limitSchema.optional(),
      point: lngLatSchema,
      radiusMeters: z.number().int().min(RADIUS_METERS_MIN).max(RADIUS_METERS_MAX).optional(),
    }),
    output: z.custom<ReverseGeocodeResult>(isWireEntity),
  },
  "studio.data.search": {
    capability: "authenticated",
    description:
      "Run a full-text search across places and/or points-of-interest, optionally biased by a focus point or constrained to a bounding box. Every target but pois takes query text; a search of pois alone takes an empty query and lists the points-of-interest of the requested categories. Returns the requested sections.",
    // `targets` takes at least one section, so a search that would do no work is refused at the
    // boundary rather than answered with an empty result. The query may be empty only when pois
    // is the one target, the Data API's own rule.
    input: z
      .object({
        bbox: boundingBoxSchema.optional(),
        focus: lngLatSchema.optional(),
        language: dataLanguageSchema.optional(),
        limit: limitSchema.optional(),
        placeCategories: z.array(placeCategorySchema).min(1).optional(),
        poiCategories: categoriesSchema.optional(),
        query: z.string().trim().max(QUERY_TEXT_MAX),
        targets: z.array(z.enum(["places", "pois"])).min(1),
      })
      .refine((input) => input.query.length > 0 || !requiresSearchText(input.targets), {
        message: "A query is required for every target but pois.",
        path: ["query"],
      }),
    output: searchResultSchema,
  },
} as const;
